"""
Tree Builder for CourseMatch — PageIndex-style tree generation.

Transforms course outline HTML and program records into hierarchical
tree structures optimized for LLM-guided reasoning-based retrieval.

Two builders:
  - build_outline_tree(html, course_id)  → tree dict from outline HTML
  - build_program_tree(program_row)      → tree dict from Program record
"""

import json
import logging
import re
from typing import Any

from bs4 import BeautifulSoup, NavigableString

log = logging.getLogger("coursematch.tree_builder")

# ── Node ID counter ────────────────────────────────────────────────
_node_counter = 0


def _next_node_id() -> str:
    """Generate sequential node IDs like '0001', '0002', etc."""
    global _node_counter
    _node_counter += 1
    return f"{_node_counter:04d}"


def _reset_node_counter():
    """Reset for a new tree."""
    global _node_counter
    _node_counter = 0


# ── Gemini summarizer (lazy-loaded) ────────────────────────────────
_summarizer_llm = None


def _get_summarizer():
    """The summarizer model, built on first use through the agent's factory (timeout and fallbacks)."""
    global _summarizer_llm
    if _summarizer_llm is None:
        from coursematch.rag.agent import build_llm

        _summarizer_llm = build_llm("summarizer")
    return _summarizer_llm


def _summarize_batch(nodes: list[dict[str, str]]) -> list[str]:
    """Generate concise summaries for a batch of nodes using one LLM call.

    Args:
        nodes: List of dicts with 'title' and 'content' keys.

    Returns:
        List of summary strings (same order as input).
    """
    if not nodes:
        return []

    # Build a single prompt asking for all summaries at once
    prompt_parts = [
        ("You are a document indexer. For each section below, write a 1-2 sentence "
         "summary that captures what a student would find in this section. "
         "Return ONLY a JSON array of strings, one summary per section, in order.\n\n"),
    ]

    for i, node in enumerate(nodes):
        content_preview = (node.get("content") or "")[:1500]
        prompt_parts.append(
            f"### Section {i + 1}: {node['title']}\n{content_preview}\n\n"
        )

    prompt_parts.append(
        "Return a JSON array of summary strings. Example: "
        '["Summary of section 1", "Summary of section 2"]'
    )

    try:
        from coursematch.rag.agent import message_text

        response = _get_summarizer().invoke("".join(prompt_parts))
        text = message_text(response.content).strip()

        # Extract JSON array from response
        # Handle markdown code blocks
        if "```" in text:
            text = re.sub(r"```\w*\n?", "", text).strip()

        summaries = json.loads(text)
        if isinstance(summaries, list) and len(summaries) == len(nodes):
            return [str(s) for s in summaries]

        log.warning(f"Summary count mismatch: got {len(summaries)}, expected {len(nodes)}")
        # Pad or truncate
        result = [str(s) for s in summaries[:len(nodes)]]
        while len(result) < len(nodes):
            result.append(f"Section about {nodes[len(result)]['title']}")
        return result

    except Exception:
        # Summaries only guide the tree search; titles are a usable stand-in.
        log.warning("Batch summarization failed; using the section titles", exc_info=True)
        return [f"Section about {n['title']}" for n in nodes]


# ════════════════════════════════════════════════════════════════════
# Outline Tree Builder (HTML → Tree)
# ════════════════════════════════════════════════════════════════════

def _extract_text_between(start_tag, heading_names: set) -> str:
    """Extract all text between a heading tag and the next heading of same/higher level."""
    parts = []
    for sib in start_tag.next_siblings:
        if isinstance(sib, NavigableString):
            text = str(sib).strip()
            if text:
                parts.append(text)
        elif hasattr(sib, "name"):
            if sib.name in heading_names:
                break
            parts.append(sib.get_text(separator="\n", strip=True))
    return "\n".join(p for p in parts if p)


def build_outline_tree(
    html: str,
    course_id: str,
    generate_summaries: bool = True,
) -> dict[str, Any]:
    """Build a hierarchical tree from course outline HTML.

    Parses h1–h4 headings to create a tree structure, then optionally
    generates LLM summaries for each node.

    Args:
        html: Raw HTML of the course outline.
        course_id: Course identifier (e.g., "CS 341").
        generate_summaries: Whether to call Gemini for node summaries.

    Returns:
        Tree dict with structure:
        {
            "title": "CS 341 Outline",
            "node_id": "0001",
            "summary": "...",
            "children": [...]
        }
    """
    _reset_node_counter()

    if not html or len(html.strip()) < 50:
        return _make_empty_tree(course_id)

    soup = BeautifulSoup(html, "html.parser")

    # Find all headings h1–h4
    heading_tags = {"h1", "h2", "h3", "h4"}
    headings = soup.find_all(heading_tags)

    if not headings:
        # No headings — try to extract text and create a flat tree
        return _build_flat_tree(soup, course_id, generate_summaries)

    # Build hierarchy from headings
    all_nodes = []
    h1_count = 0
    h1_title = None
    h1_content = None

    for tag in headings:
        level = int(tag.name[1])  # h1=1, h2=2, etc.
        title = tag.get_text(strip=True)
        if not title or len(title) < 2:
            continue

        # Collect content until the next heading of same or higher level
        same_or_higher = {f"h{i}" for i in range(1, level + 1)}
        content = _extract_text_between(tag, same_or_higher)

        if level == 1:
            h1_count += 1
            h1_title = title
            h1_content = content
            # If there's exactly 1 h1, we'll absorb it into root
            # For now, still collect it as a node
            if h1_count == 1:
                continue  # Skip h1, will absorb into root

        node = {
            "title": title,
            "node_id": _next_node_id(),
            "level": level,
            "content": (content or title)[:5000],  # Fallback: use title if body is empty
            "summary": None,
            "children": [],
        }
        all_nodes.append(node)

    if not all_nodes:
        return _make_empty_tree(course_id)

    # Build tree from flat list using level-based nesting
    #
    # If there was exactly 1 h1, absorb it into the root title and
    # treat h2s as direct children (level effectively shifted down by 1).
    root_title = f"{course_id} Outline"
    if h1_count == 1 and h1_title:
        root_title = f"{course_id} — {h1_title}"

    root = {
        "title": root_title,
        "node_id": _next_node_id(),
        "level": 0,
        "content": h1_content[:5000] if (h1_count == 1 and h1_content) else "",
        "summary": f"Course outline for {course_id}",
        "children": [],
    }

    # When single h1 was absorbed, shift levels: h2→1, h3→2, h4→3
    # so they nest directly under root (level 0)
    if h1_count == 1:
        for node in all_nodes:
            node["level"] = max(1, node["level"] - 1)

    stack = [(0, root)]  # (level, node)

    for node in all_nodes:
        # Pop stack until we find a parent at a lower level
        while stack and stack[-1][0] >= node["level"]:
            stack.pop()

        if stack:
            stack[-1][1]["children"].append(node)
        else:
            root["children"].append(node)
            stack = [(0, root)]

        stack.append((node["level"], node))

    # Generate summaries
    if generate_summaries:
        _generate_summaries_for_tree(root)

    # Compute metadata
    node_count, max_depth = _count_tree(root)

    return {
        "tree": root,
        "node_count": node_count,
        "max_depth": max_depth,
    }


def _build_flat_tree(
    soup: BeautifulSoup,
    course_id: str,
    generate_summaries: bool,
) -> dict[str, Any]:
    """Fallback: build a tree from paragraphs when no headings exist."""
    _reset_node_counter()

    text = soup.get_text(separator="\n", strip=True)
    if not text:
        return _make_empty_tree(course_id)

    # Split into chunks of ~1000 chars
    chunks = []
    current = []
    current_len = 0
    for line in text.split("\n"):
        line = line.strip()
        if not line:
            continue
        current.append(line)
        current_len += len(line)
        if current_len > 1000:
            chunks.append("\n".join(current))
            current = []
            current_len = 0
    if current:
        chunks.append("\n".join(current))

    root = {
        "title": f"{course_id} Outline",
        "node_id": _next_node_id(),
        "level": 0,
        "content": "",
        "summary": f"Course outline for {course_id}",
        "children": [],
    }

    for i, chunk in enumerate(chunks[:20]):  # Cap at 20 sections
        first_line = chunk.split("\n")[0][:60]
        child = {
            "title": first_line or f"Section {i + 1}",
            "node_id": _next_node_id(),
            "level": 1,
            "content": chunk[:3000],
            "summary": None,
            "children": [],
        }
        root["children"].append(child)

    if generate_summaries:
        _generate_summaries_for_tree(root)

    node_count, max_depth = _count_tree(root)
    return {"tree": root, "node_count": node_count, "max_depth": max_depth}


def _make_empty_tree(course_id: str) -> dict[str, Any]:
    """Return a minimal single-node tree."""
    _reset_node_counter()
    return {
        "tree": {
            "title": f"{course_id} Outline",
            "node_id": _next_node_id(),
            "level": 0,
            "content": "",
            "summary": f"No outline content available for {course_id}",
            "children": [],
        },
        "node_count": 1,
        "max_depth": 0,
    }


# ════════════════════════════════════════════════════════════════════
# Program Tree Builder (DB Record → Tree)
# ════════════════════════════════════════════════════════════════════

def build_program_tree(
    program: Any,
    generate_summaries: bool = True,
) -> dict[str, Any]:
    """Build a tree from a Program database record.

    Creates a structured tree:
      Root (Program Title)
        ├── Admission Requirements
        ├── Required Courses
        ├── Elective Courses
        ├── Specializations
        ├── Graduation Requirements
        └── Co-op Information

    Args:
        program: A Program ORM object or dict-like with program fields.
        generate_summaries: Whether to call Gemini for node summaries.

    Returns:
        Tree dict with same structure as outline trees.
    """
    _reset_node_counter()

    title = getattr(program, "title", None) or "Unknown Program"
    code = getattr(program, "code", None) or ""

    root = {
        "title": f"{title} ({code})" if code else title,
        "node_id": _next_node_id(),
        "level": 0,
        "content": "",
        "summary": None,
        "children": [],
    }

    # ── Admission ──────────────────────────────────────────────────
    admission_text = (
        getattr(program, "admission_summary", None)
        or _html_to_text(getattr(program, "admission_html", None))
        or ""
    )
    if admission_text.strip():
        root["children"].append({
            "title": "Admission Requirements",
            "node_id": _next_node_id(),
            "level": 1,
            "content": admission_text[:5000],
            "summary": None,
            "children": [],
        })

    # ── Required Courses ───────────────────────────────────────────
    req_text = (
        getattr(program, "required_courses", None)
        or _parse_json_field(getattr(program, "required_courses_json", None))
        or _html_to_text(getattr(program, "course_requirements_html", None))
        or ""
    )
    if req_text.strip():
        root["children"].append({
            "title": "Required Courses",
            "node_id": _next_node_id(),
            "level": 1,
            "content": req_text[:5000],
            "summary": None,
            "children": [],
        })

    # ── Electives ──────────────────────────────────────────────────
    elective_text = getattr(program, "elective_courses", None) or ""
    if elective_text.strip():
        root["children"].append({
            "title": "Elective Courses",
            "node_id": _next_node_id(),
            "level": 1,
            "content": elective_text[:5000],
            "summary": None,
            "children": [],
        })

    # ── Specializations ────────────────────────────────────────────
    spec_text = (
        getattr(program, "specializations", None)
        or _html_to_text(getattr(program, "specializations_html", None))
        or ""
    )
    if spec_text.strip():
        root["children"].append({
            "title": "Specializations",
            "node_id": _next_node_id(),
            "level": 1,
            "content": spec_text[:5000],
            "summary": None,
            "children": [],
        })

    # ── Graduation ─────────────────────────────────────────────────
    grad_text = (
        getattr(program, "graduation_summary", None)
        or _html_to_text(getattr(program, "graduation_html", None))
        or ""
    )
    if grad_text.strip():
        root["children"].append({
            "title": "Graduation Requirements",
            "node_id": _next_node_id(),
            "level": 1,
            "content": grad_text[:5000],
            "summary": None,
            "children": [],
        })

    # ── Co-op ──────────────────────────────────────────────────────
    coop_text = (
        getattr(program, "coop_summary", None)
        or _html_to_text(getattr(program, "coop_html", None))
        or ""
    )
    if coop_text.strip():
        root["children"].append({
            "title": "Co-op Information",
            "node_id": _next_node_id(),
            "level": 1,
            "content": coop_text[:5000],
            "summary": None,
            "children": [],
        })

    # ── Additional Notes ───────────────────────────────────────────
    notes_text = _html_to_text(getattr(program, "additional_notes_html", None)) or ""
    if notes_text.strip():
        root["children"].append({
            "title": "Additional Notes",
            "node_id": _next_node_id(),
            "level": 1,
            "content": notes_text[:5000],
            "summary": None,
            "children": [],
        })

    # Generate summaries
    if generate_summaries and root["children"]:
        _generate_summaries_for_tree(root)

    # Set root summary
    if not root["summary"]:
        parts = [title]
        if getattr(program, "credential_type", None):
            parts.append(f"({program.credential_type})")
        if getattr(program, "faculty", None):
            parts.append(f"in {program.faculty}")
        root["summary"] = " ".join(parts)

    node_count, max_depth = _count_tree(root)
    return {"tree": root, "node_count": node_count, "max_depth": max_depth}


# ── Helpers ────────────────────────────────────────────────────────

def _html_to_text(html: str | None) -> str | None:
    """Convert HTML to plain text, or return None."""
    if not html:
        return None
    soup = BeautifulSoup(html, "html.parser")
    return soup.get_text(separator="\n", strip=True)


def _parse_json_field(json_str: str | None) -> str | None:
    """Try to parse a JSON field and return a readable text version."""
    if not json_str:
        return None
    try:
        data = json.loads(json_str)
        if isinstance(data, list):
            return "\n".join(str(item) for item in data)
        elif isinstance(data, dict):
            return json.dumps(data, indent=2)
        return str(data)
    except (json.JSONDecodeError, TypeError):
        return json_str


def _generate_summaries_for_tree(root: dict[str, Any]) -> None:
    """Walk the tree and generate summaries for all nodes that lack them."""
    nodes_needing_summary = []
    _collect_unsummarized(root, nodes_needing_summary)

    if not nodes_needing_summary:
        return

    # Process in batches of 15 (to avoid overwhelming context window)
    batch_size = 15
    for i in range(0, len(nodes_needing_summary), batch_size):
        batch = nodes_needing_summary[i:i + batch_size]
        summaries = _summarize_batch(batch)
        for node, summary in zip(batch, summaries):
            node["summary"] = summary


def _collect_unsummarized(node: dict, result: list[dict]) -> None:
    """Recursively collect nodes that need summaries."""
    if not node.get("summary") and node.get("content"):
        result.append(node)
    for child in node.get("children", []):
        _collect_unsummarized(child, result)


def _count_tree(node: dict, depth: int = 0) -> tuple:
    """Count total nodes and max depth of a tree."""
    count = 1
    max_d = depth
    for child in node.get("children", []):
        c, d = _count_tree(child, depth + 1)
        count += c
        max_d = max(max_d, d)
    return count, max_d
