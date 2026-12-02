"""
Extends ProgramScraper to perform granular normalization into the new SQL schema.
Focuses on:
- RequirementGroup & RequirementCourse
- StudyWorkSequence & SequenceLegendEntry
- ProgramSpecializationLink
- ProgramTextSection
"""

import logging
import json
import re
from typing import Dict, Any, List, Optional
from bs4 import BeautifulSoup, Tag

from coursematch.database.models import (
    Program, RequirementGroup, RequirementCourse,
    StudyWorkSequence, SequenceLegendEntry,
    ProgramSpecializationLink, ProgramTextSection
)
from coursematch.database.connection import SessionLocal

class ProgramNormalizer:
    def __init__(self, db_session=None):
        self.logger = logging.getLogger("ProgramNormalizer")
        self.db = db_session or SessionLocal()

    def normalize_program(self, program_id: str, raw_details: Dict[str, Any]):
        """Perform deep normalization of a program JSON from Kuali."""
        try:
            # 1. Store/Update Program base info
            program = self.db.query(Program).filter_by(program_id=program_id).first()
            if not program:
                self.logger.warning(f"Program {program_id} not found in DB. Full scrape should run first.")
                return

            # 2. Extract Text Sections
            self._normalize_text_sections(program_id, raw_details)

            # 3. Extract Requirement Groups & Courses
            self._normalize_requirement_groups(program_id, raw_details)

            # 4. Extract Co-op Sequences
            self._normalize_sequences(program_id, raw_details)

            # 5. Extract Specialization Links
            self._normalize_specialization_links(program_id, raw_details)

            self.db.commit()
            self.logger.info(f"Normalized program: {program_id}")
        except Exception as e:
            self.logger.error(f"Error normalizing program {program_id}: {e}")
            self.db.rollback()

    def _normalize_text_sections(self, program_id: str, details: Dict[str, Any]):
        """Parse distinct HTML sections into program_text_sections."""
        # Clear existing sections for this program (or use idempotent logic)
        self.db.query(ProgramTextSection).filter_by(program_id=program_id).delete()

        section_map = {
            "ADMISSION": "admissionRequirements",
            "GRADUATION": "graduationRequirements",
            "MIN_AVERAGE": "minimumAverageRequirements",
            "COOP_REQS": "coOperativeRequirementsUndergraduate",
            "COOP_SEQUENCE_HTML": "coOperativeWorkStudySequences",
            "CONSTRAINTS": "constraints",
            "NOTES": "detailsAndNotes",
            "SPECIALIZATION_TEXT": "specializationsList",
            "COURSE_REQS_HTML": "courseRequirementsNoUnits"
        }

        for sec_type, field in section_map.items():
            html = details.get(field)
            if html:
                soup = BeautifulSoup(html, 'html.parser')
                text = soup.get_text(separator='\n', strip=True)
                section = ProgramTextSection(
                    program_id=program_id,
                    section_type=sec_type,
                    html=html,
                    text=text
                )
                self.db.add(section)

    def _normalize_requirement_groups(self, program_id: str, details: Dict[str, Any]):
        """Parse courseRequirements HTML into granular groups and courses."""
        # Clear existing
        existing_groups = self.db.query(RequirementGroup).filter_by(program_id=program_id).all()
        for g in existing_groups:
            self.db.query(RequirementCourse).filter_by(group_id=g.id).delete()
        self.db.query(RequirementGroup).filter_by(program_id=program_id).delete()

        req_html = details.get("courseRequirementsNoUnits") or details.get("courseRequirements")
        if not req_html:
            return

        soup = BeautifulSoup(req_html, 'html.parser')
        # Prefer Kuali's rule list items which are relatively stable.
        # Many program pages structure requirements as <li data-test="..."> rules.
        rule_items = soup.find_all("li", attrs={"data-test": True})

        def _parse_selection(header_text: str) -> tuple[str, Optional[int]]:
            ht = header_text.strip()
            # Common patterns: "Complete all of", "Complete 1 of", "Complete 2 of"
            if re.search(r"\\bcomplete\\s+all\\b", ht, flags=re.I):
                return ("ALL_OF", None)
            m = re.search(r"\\bcomplete\\s*(\\d+)\\s*of\\b", ht, flags=re.I)
            if m:
                return ("N_OF", int(m.group(1)))
            m = re.search(r"\\bcomplete\\s+at\\s+least\\s*(\\d+)\\b", ht, flags=re.I)
            if m:
                return ("AT_LEAST_N", int(m.group(1)))
            return ("ALL_OF", None)

        def _extract_courses(el: Tag) -> list[tuple[str, str, str]]:
            courses: list[tuple[str, str, str]] = []
            for link in el.find_all("a", href=True):
                if "/courses/" not in (link.get("href") or ""):
                    continue
                code = link.get_text(strip=True)
                m = re.match(r"^([A-Z]{2,6})(\\d{3}[A-Z]?)$", code)
                if not m:
                    continue
                subj, cat = m.group(1), m.group(2)
                title = (link.get("title") or "").strip()
                courses.append((subj, cat, title))
            # Fallback: many Kuali requirement rules embed course codes as plain text (no links).
            text_codes = re.findall(r"\b([A-Z]{2,6})\s*(\d{3}[A-Z]?)\b", el.get_text(" ", strip=True).upper())
            for subj, cat in text_codes:
                courses.append((subj, cat, ""))
            # de-dupe by (subj, cat)
            seen = set()
            out: list[tuple[str, str, str]] = []
            for subj, cat, title in courses:
                k = (subj, cat)
                if k in seen:
                    continue
                seen.add(k)
                out.append((subj, cat, title))
            return out

        order = 0
        if rule_items:
            for item in rule_items:
                header_text = item.get_text(" ", strip=True)
                sel_type, sel_n = _parse_selection(header_text)
                group = RequirementGroup(
                    program_id=program_id,
                    label=header_text[:300],
                    selection_type=sel_type,
                    selection_n=sel_n,
                    order_index=order,
                )
                self.db.add(group)
                self.db.flush()
                order += 1

                for subj, cat, title in _extract_courses(item):
                    self.db.add(
                        RequirementCourse(
                            group_id=group.id,
                            subject=subj,
                            catalog_number=cat,
                            title=title or "",
                        )
                    )
            return

        # Fallback: if the page doesn't use rule_items, group all course links
        # under a single umbrella group so we never lose coverage.
        group = RequirementGroup(
            program_id=program_id,
            label="General Requirements",
            selection_type="ALL_OF",
            selection_n=None,
            order_index=0,
        )
        self.db.add(group)
        self.db.flush()
        for subj, cat, title in _extract_courses(soup):
            self.db.add(
                RequirementCourse(
                    group_id=group.id,
                    subject=subj,
                    catalog_number=cat,
                    title=title or "",
                )
            )

    def _normalize_sequences(self, program_id: str, details: Dict[str, Any]):
        """Parse coOperativeWorkStudySequences HTML table."""
        # Clear existing
        self.db.query(StudyWorkSequence).filter_by(program_id=program_id).delete()
        self.db.query(SequenceLegendEntry).filter_by(program_id=program_id).delete()

        # Some program payloads expose the grid/legend inside coOperativeRequirementsUndergraduate
        # rather than a dedicated coOperativeWorkStudySequences field.
        seq_html = details.get("coOperativeWorkStudySequences") or details.get("coOperativeRequirementsUndergraduate")
        if not seq_html:
            return

        soup = BeautifulSoup(seq_html, 'html.parser')
        
        tables = soup.find_all("table")
        if not tables:
            return

        legend_table = None
        grid_table = None
        for t in tables:
            header_row = t.find("tr")
            if not header_row:
                continue
            header_text = header_row.get_text(" ", strip=True).lower()
            if "key" in header_text and "description" in header_text:
                legend_table = t
            if "sequence" in header_text and ("f" in header_text or "w" in header_text or "s" in header_text):
                grid_table = t

        # 1) Legend table (Key/Description)
        if legend_table:
            legend_rows = legend_table.find_all("tr")
            for r in legend_rows[1:]:
                cells = r.find_all(["td", "th"])
                if len(cells) < 2:
                    continue
                key = cells[0].get_text(" ", strip=True)
                desc = cells[1].get_text(" ", strip=True)
                if not key or not desc:
                    continue
                self.db.add(SequenceLegendEntry(program_id=program_id, key=key, description=desc))

        # 2) Sequence grid table (Sequence | F | W | S | ...)
        if not grid_table:
            return

        rows = grid_table.find_all("tr")
        if not rows:
            return

        header_cells = rows[0].find_all(["th", "td"])
        season_cells = header_cells[1:]
        seasons: list[str] = []
        for c in season_cells:
            txt = c.get_text(" ", strip=True).upper()
            seasons.append(txt[:1] if txt else "")

        for row in rows[1:]:
            cells = row.find_all(["td", "th"])
            if len(cells) < 2:
                continue
            seq_txt = cells[0].get_text(" ", strip=True)
            m = re.search(r"(\d+)", seq_txt)
            if not m:
                continue
            seq_num = int(m.group(1))

            for idx, cell in enumerate(cells[1:]):
                code = cell.get_text(" ", strip=True)
                if not code:
                    continue
                season = seasons[idx] if idx < len(seasons) else ""
                # Coarse flags used for progress summaries
                is_academic = bool(re.search(r"\b\d+[AB]?\b", code)) or ("A" in code and any(ch.isdigit() for ch in code))
                is_work = "WT" in code.upper()

                self.db.add(
                    StudyWorkSequence(
                        program_id=program_id,
                        sequence_number=seq_num,
                        position_index=idx,
                        season=season or "F",
                        code=code,
                        is_academic_term=is_academic,
                        is_work_term=is_work,
                    )
                )

    def _normalize_specialization_links(self, program_id: str, details: Dict[str, Any]):
        """Extract specialization program links."""
        self.db.query(ProgramSpecializationLink).filter_by(program_id=program_id).delete()
        
        specs_html = details.get("specializationsList")
        if not specs_html:
            return
            
        soup = BeautifulSoup(specs_html, 'html.parser')
        for link in soup.find_all('a', href=True):
            href = link.get('href', '')
            if '/programs/' in href:
                # Extract target program_id from href
                # e.g. /programs/663290e835aff7001cc62323/details/6632911b35aff7001cc63e7c
                parts = href.split('/')
                target_id = parts[-1]
                
                link_obj = ProgramSpecializationLink(
                    program_id=program_id,
                    specialization_program_id=target_id,
                    specialization_label=link.get_text(strip=True)
                )
                self.db.add(link_obj)

if __name__ == "__main__":
    # Test script
    import sys
    logging.basicConfig(level=logging.INFO)
    normalizer = ProgramNormalizer()
    # AFM test PID
    test_pid = "6632911b35aff7001cc63e7c" 
    # Realistically we need a details JSON. I'll mock one for structure testing if needed.
    print("Normalizer script created.")
