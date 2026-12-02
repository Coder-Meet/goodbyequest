"""
Parse downloaded course outline HTML files into structured DB rows.

Extracts:
  - Metadata (subject, catalog, term, title, sections, published date)
  - Class schedule meetings (component, section, days, time, location, instructor)
  - Text sections (description, learning outcomes, assessments, late policy, GenAI policy)
    Skips: boilerplate University Policy, mental health, territorial acknowledgement

Idempotent: skips outlines already in DB by outline_id.
"""
import os
import sys
import re
import json
import logging
from typing import Optional
from bs4 import BeautifulSoup, Tag

sys.path.insert(0, os.getcwd())

from coursematch.database.connection import SessionLocal
from coursematch.database.models import CourseOutlineMeeting, CourseOutlineTextSection
from coursematch.pipeline.embedder import _get_embeddings_client

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')
log = logging.getLogger("OutlineParser")

OUT_DIR = os.path.join(os.getcwd(), "outlines_html")
METADATA_FILE = os.path.join(OUT_DIR, "index_metadata.json")

# Sections to extract (id attribute -> section_type label)
SECTION_MAP = {
    "course_description": "DESCRIPTION",
    "learning_outcomes": "LEARNING_OUTCOMES",
    "assessments_amp_activities": "ASSESSMENTS",
    "late_missed_content": "LATE_POLICY",
    "generative_ai": "GENAI_POLICY",
    "administrative_policy": "ADMIN_POLICY",
    "tentative_class_plan": "CLASS_PLAN",
}

# Sections to SKIP (boilerplate)
SKIP_SECTIONS = {"university_policy"}

TERM_MAP = {
    "Winter": "1",
    "Spring": "5",
    "Fall": "9",
}


def term_label_to_code(term_label: str) -> str:
    """Convert 'Winter 2026' to '1261'."""
    parts = term_label.strip().split()
    if len(parts) != 2:
        return ""
    season, year = parts[0], parts[1]
    if not year.isdigit():
        return ""
    suffix = TERM_MAP.get(season, "")
    if not suffix:
        return ""
    # UW term code: 1YYS where YY = last 2 digits of year
    return f"1{year[2:]}{suffix}"


def parse_schedule(soup: BeautifulSoup, outline_id: str, subject: str, catalog: str, term_code: str):
    """Parse the Class Schedule table into meeting rows."""
    meetings = []
    schedule = soup.find("figure", class_="schedule-info")
    if not schedule:
        return meetings

    rows = schedule.find_all("tr")
    current_section_info = None
    current_instructor = None

    for row in rows:
        th = row.find("th")
        if th and th.get("rowspan"):
            # New section row
            text = th.get_text(" ", strip=True)
            # Parse: "CS 136 001 [LEC]"
            match = re.match(r'.*?(\d{3})\s*\[(\w+)\]', text)
            if match:
                current_section_info = {
                    "section": match.group(1),
                    "component": match.group(2),
                }
            # Check for instructor in the same row
            instr_div = row.find("div", class_="instructor-info")
            if instr_div:
                name_span = instr_div.find("span")
                email_a = instr_div.find("a")
                current_instructor = {
                    "name": name_span.get_text(strip=True) if name_span else None,
                    "email": email_a.get("href", "").replace("mailto:", "") if email_a else None,
                }
            else:
                current_instructor = {"name": None, "email": None}

        if not current_section_info:
            continue

        # Extract meeting days
        days_td = row.find("td", class_="meet-days")
        if not days_td:
            continue

        days_div = days_td.find("div", class_="days-visual")
        day_text = days_div.get_text(" ", strip=True) if days_div else ""
        # Normalize days
        day_list = []
        for d in ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]:
            if d.lower() in day_text.lower() or d + "day" in day_text or d + "days" in day_text or d + "nesdays" in day_text or d + "sdays" in day_text:
                day_list.append(d)
        if "Monday" in day_text: day_list = [x for x in day_list if x != "Mon"] + ["Mon"]
        if "Tuesday" in day_text and "Tue" not in day_list: day_list.append("Tue")
        if "Wednesday" in day_text and "Wed" not in day_list: day_list.append("Wed")
        if "Thursday" in day_text and "Thu" not in day_list: day_list.append("Thu")
        if "Friday" in day_text and "Fri" not in day_list: day_list.append("Fri")
        day_list = list(dict.fromkeys(day_list))  # dedupe keeping order

        # Date range
        date_div = days_td.find("div", class_="date-range")
        date_text = date_div.get_text(strip=True) if date_div else ""
        start_date, end_date = "", ""
        if " - " in date_text:
            parts = date_text.split(" - ")
            start_date = parts[0].strip()
            end_date = parts[1].strip() if len(parts) > 1 else ""

        # Time
        tds = row.find_all("td")
        time_text = ""
        location = ""
        for td in tds:
            if td.get("class") and "meet-days" in td.get("class", []):
                continue
            t = td.get_text(strip=True)
            if re.match(r'\d{1,2}:\d{2}[AP]M', t):
                time_text = t
            elif t and not time_text:
                continue
            elif t and time_text and not location:
                location = t

        start_time, end_time = "", ""
        if " - " in time_text:
            parts = time_text.split(" - ")
            start_time = parts[0].strip()
            end_time = parts[1].strip()

        meetings.append(CourseOutlineMeeting(
            outline_id=outline_id,
            subject=subject,
            catalog_number=catalog,
            term_code=term_code,
            component=current_section_info["component"],
            section=current_section_info["section"],
            meeting_days=json.dumps(day_list),
            start_time=start_time,
            end_time=end_time,
            start_date=start_date,
            end_date=end_date,
            location=location,
            instructor_name=current_instructor.get("name") if current_instructor else None,
            instructor_email=current_instructor.get("email") if current_instructor else None,
        ))

    return meetings


def parse_text_sections(soup: BeautifulSoup, outline_id: str, subject: str, catalog: str, term_code: str):
    """Extract targeted text sections, skipping boilerplate."""
    sections = []

    for html_id, section_type in SECTION_MAP.items():
        header = soup.find(id=html_id)
        if not header:
            continue

        # Collect content between this header and the next h2/h3
        content_parts = []
        sibling = header.find_next_sibling()
        while sibling:
            if isinstance(sibling, Tag) and sibling.name in ("h2", "h3"):
                # Check if it's a known skip section
                sib_id = sibling.get("id", "")
                if sib_id in SKIP_SECTIONS:
                    break
                if sib_id in SECTION_MAP:
                    break
                # Unknown h2/h3 — stop collecting
                break
            if isinstance(sibling, Tag):
                content_parts.append(str(sibling))
            sibling = sibling.find_next_sibling()

        if content_parts:
            html_content = "\n".join(content_parts)
            text_content = BeautifulSoup(html_content, "html.parser").get_text(" ", strip=True)

            # Skip tiny or empty sections
            if len(text_content) < 20:
                continue

            # Truncate massive sections (rare)
            if len(text_content) > 8000:
                text_content = text_content[:8000] + "..."

            sections.append(CourseOutlineTextSection(
                outline_id=outline_id,
                subject=subject,
                catalog_number=catalog,
                term_code=term_code,
                section_type=section_type,
                text=text_content,
                html=html_content[:10000],  # cap HTML storage
            ))

    return sections


def parse_outline_file(filepath: str, outline_id: str):
    """Parse a single outline HTML file."""
    with open(filepath, 'r', encoding='utf-8') as f:
        html = f.read()

    soup = BeautifulSoup(html, 'html.parser')

    # Extract metadata
    subject_span = soup.find("span", class_="outline-courses")
    term_span = soup.find("span", class_="outline-term")

    if not subject_span or not term_span:
        return None, [], []

    course_str = subject_span.get_text(strip=True)  # "CS 136" or "COMMST 235"
    term_label = term_span.get_text(strip=True)      # "Winter 2026"

    parts = course_str.split()
    if len(parts) < 2:
        return None, [], []

    subject = parts[0]
    catalog = parts[1]
    term_code = term_label_to_code(term_label)

    meetings = parse_schedule(soup, outline_id, subject, catalog, term_code)
    text_sections = parse_text_sections(soup, outline_id, subject, catalog, term_code)

    return {"subject": subject, "catalog": catalog, "term_code": term_code, "term_label": term_label}, meetings, text_sections


def main():
    # Load metadata index
    if not os.path.exists(METADATA_FILE):
        log.error("No index_metadata.json found. Run the scraper first.")
        return

    with open(METADATA_FILE, 'r') as f:
        metadata = json.load(f)

    db = SessionLocal()

    # Get already-processed outline_ids from both tables
    existing_ids = set(
        r[0] for r in db.query(CourseOutlineMeeting.outline_id).distinct().all()
    ) | set(
        r[0] for r in db.query(CourseOutlineTextSection.outline_id).distinct().all()
    )
    log.info(f"Already processed {len(existing_ids)} outlines. Skipping those.")

    total = len(metadata)
    processed = 0
    skipped = 0
    errors = 0

    for url, entry in metadata.items():
        local_file = entry.get("local_file")
        if not local_file:
            continue

        outline_id = url.split("/")[-1] if url else "unknown"

        if outline_id in existing_ids:
            skipped += 1
            continue

        filepath = os.path.join(OUT_DIR, local_file)
        if not os.path.exists(filepath):
            continue

        try:
            meta, meetings, text_sections = parse_outline_file(filepath, outline_id)
            if meta is None:
                continue

            for m in meetings:
                db.add(m)
            for s in text_sections:
                db.add(s)

            processed += 1

            if processed % 100 == 0:
                db.commit()
                log.info(f"Parsed {processed}/{total} outlines ({skipped} skipped, {errors} errors)")

        except Exception as e:
            db.rollback()
            errors += 1
            if errors < 10:
                log.error(f"Error parsing {local_file}: {e}")

    try:
        db.commit()
    except:
        db.rollback()
    log.info(f"Done. Parsed {processed} outlines, {skipped} skipped, {errors} errors.")

    # Now embed text sections
    log.info("Embedding text sections...")
    embed_outline_sections(db)

    db.close()


def embed_outline_sections(db):
    """Embed text sections that don't have embeddings yet."""
    emb = _get_embeddings_client()
    rows = db.query(CourseOutlineTextSection).filter(
        CourseOutlineTextSection.content_embedding.is_(None)
    ).all()

    log.info(f"Found {len(rows)} text sections needing embeddings.")
    batch_size = 50

    for i in range(0, len(rows), batch_size):
        batch = rows[i:i+batch_size]
        texts = [f"{s.subject} {s.catalog_number} — {s.section_type}: {s.text[:3000]}" for s in batch]

        try:
            vectors = emb.embed_documents(texts)
            for sec, vec in zip(batch, vectors):
                sec.content_embedding = vec
            db.commit()
            if (i // batch_size) % 10 == 0:
                log.info(f"Embedded {i+len(batch)}/{len(rows)} sections")
        except Exception as e:
            log.error(f"Embedding batch failed: {e}")
            db.rollback()

    log.info("Embedding complete.")


if __name__ == "__main__":
    main()
