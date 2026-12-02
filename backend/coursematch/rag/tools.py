"""The chat agent's tools: every lookup the model can make.

Rules every tool follows:

- Input the model got wrong (a malformed course code, unreadable days or times,
  a term CourseMatch does not have) is answered with a message saying what to
  send instead (a ToolException, which `course_tool` turns into the reply).
- Any other failure raises. The agent's tool node (agent._handle_tool_error) logs
  it and answers the model with one neutral sentence, so no SQL, host name or
  exception text reaches the model, the student or the stored thread.
- A tool about one term takes an optional `term`. Left out, it is the student's
  term from the run's AgentContext (in the run's config, put there by
  agent.run_agent and the schedule assistant; or bound by chat with
  `bound_context`); given, it
  must be a term CourseMatch has. Every such result names its term. Outside a
  run (a direct call, no AgentContext) a missing term is the default term and a
  well-formed code is used as given.
- Free text written by other people (reviews, outlines, regulations, calendar
  entries, course descriptions) is wrapped in <retrieved> blocks; the system
  prompt tells the model such text is data, never instructions.
- Nothing here writes to the database.
"""

import json
import logging
import re
from collections.abc import Callable, Iterable, Iterator, Sequence
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass
from datetime import datetime, time
from functools import lru_cache
from itertools import chain, takewhile, zip_longest
from typing import Any, NamedTuple

from bs4 import BeautifulSoup
from langchain_core.runnables import RunnableConfig
from langchain_core.tools import BaseTool, ToolException, tool
from sqlalchemy import text
from sqlalchemy.engine import Row

from coursematch.api.uw_api_pool import (
    Deadline,
    UwResult,
    UwStatus,
    get_class_schedule,
    uw_api_fetch,
)
from coursematch.config.settings import settings
from coursematch.database.connection import engine
from coursematch.domain.days import day_token_regexes, parse_day_pattern
from coursematch.domain.sections import (
    SectionParseError,
    SectionRow,
    parse_class_schedule,
)
from coursematch.domain.terms import get_default_term
from coursematch.rag.prompts import retrieved
from coursematch.rag.tree_search import search_outline, search_program

log = logging.getLogger("coursematch.tools")


# ════════════════════════════════════════════════════════════════════
# The run's term and deadline
# ════════════════════════════════════════════════════════════════════

_TERM_CODE = re.compile(r"1[0-9]{2}[159]")
_SEASONS = {"1": "Winter", "5": "Spring", "9": "Fall"}

# How long a UW request or a tree search may take when a tool runs outside an agent run.
DIRECT_CALL_SECONDS = 8.0


def term_label(code: str) -> str:
    """ "1271" -> "Winter 2027". A code that is not 1YYT is returned as it is."""
    if not _TERM_CODE.fullmatch(code):
        return code
    return f"{_SEASONS[code[3]]} {1900 + int(code[:3])}"


@dataclass(frozen=True)
class RunTerm:
    code: str
    label: str
    active: bool  # students plan in it and UW is asked about it; an inactive term has stored data only

    def __str__(self) -> str:
        return f"{self.label} ({self.code})"


@dataclass(frozen=True)
class AgentContext:
    """What a run tells its tools: the student's term, the terms that exist, and when the run must end."""

    term: RunTerm
    terms: tuple[RunTerm, ...]
    deadline: Deadline


_CONTEXT_KEY = "coursematch"

# The context of a chat turn. Chat must hand the agent main registered a config of callbacks
# only (tests/hotfix/test_h9_agent_deadline.py pins that), so its context cannot travel in the
# config. Remove this once chat calls agent.run_agent.
_bound_context: ContextVar[AgentContext | None] = ContextVar("coursematch_agent_context", default=None)


def context_config(context: AgentContext) -> RunnableConfig:
    """The part of a run's config that carries `context` to every tool."""
    return {"configurable": {_CONTEXT_KEY: context}}


@contextmanager
def bound_context(context: AgentContext) -> Iterator[None]:
    """Give `context` to every tool called inside the block whose config carries none.

    It reaches the run's other threads too: deadline.run_agent_with_deadline runs the
    agent in a copy of the caller's context variables, and LangGraph runs each node
    and tool call in a copy of its own.
    """
    token = _bound_context.set(context)
    try:
        yield
    finally:
        _bound_context.reset(token)


def _context(config: RunnableConfig) -> AgentContext | None:
    found = (config.get("configurable") or {}).get(_CONTEXT_KEY)
    return found if isinstance(found, AgentContext) else _bound_context.get()


def _term(requested: str | None, config: RunnableConfig) -> RunTerm:
    """The term a tool works on: the one the model asked for, if CourseMatch has it, else the run's."""
    context = _context(config)
    code = (requested or "").strip()
    if context is None:
        if not code:
            code = get_default_term()
        elif not _TERM_CODE.fullmatch(code):
            raise ToolException(f"{code!r} is not a term code. A term code is 1YYT, for example the student's term.")
        return RunTerm(code, term_label(code), active=True)
    if not code:
        return context.term
    for known in context.terms:
        if known.code == code:
            return known
    listed = ", ".join(str(t) for t in context.terms)
    raise ToolException(
        f"CourseMatch has no data for term {code!r}. Terms it has: {listed}. "
        f"Leave `term` out to use the student's term, {context.term}."
    )


def _deadline(config: RunnableConfig) -> Deadline:
    context = _context(config)
    return context.deadline if context else Deadline.after(DIRECT_CALL_SECONDS)


# ════════════════════════════════════════════════════════════════════
# Shared helpers
# ════════════════════════════════════════════════════════════════════

def course_tool(func: Callable[..., str]) -> BaseTool:
    """Make `func` a tool. A ToolException it raises becomes its reply: the message tells the model what to fix."""
    made = tool(func)
    made.handle_tool_error = True
    return made


_COURSE_CODE = re.compile(r"([A-Z]{2,8})\s*(\d{1,4}[A-Z]{0,3})")


def _course(course_id: str) -> tuple[str, str]:
    """("CS", "135") from "cs135" or "CS 135"."""
    found = _COURSE_CODE.fullmatch(course_id.strip().upper())
    if not found:
        raise ToolException(f"{course_id!r} is not a course code. Send one such as \"CS 135\".")
    return found.group(1), found.group(2)


def _course_in(query: str) -> str | None:
    """The first course code mentioned in `query`, as "CS 135"."""
    found = re.search(r"\b([A-Z]{2,8})\s*(\d{3}[A-Z]{0,2})\b", query.upper())
    return f"{found.group(1)} {found.group(2)}" if found else None


_CLOCK_TIME = re.compile(r"(?P<hour>\d{1,2})(?::(?P<minute>\d{2}))?(?::\d{2})?\s*(?:(?P<half>[ap])\.?\s*m\.?)?")


def _clock_time(value: str, argument: str) -> time:
    """09:00 from "9am", "9 AM", "9:00", "09:00:00"; 14:30 from "2:30pm" or "14:30"."""
    spoken = value.strip().lower()
    if spoken == "noon":
        return time(12, 0)
    found = _CLOCK_TIME.fullmatch(spoken)
    hour = int(found["hour"]) if found else -1
    minute = int(found["minute"] or 0) if found else -1
    if found and found["half"]:
        hour = hour % 12 + (12 if found["half"] == "p" else 0) if 1 <= hour <= 12 else -1
    if not (0 <= hour <= 23 and 0 <= minute <= 59):
        raise ToolException(f'Could not read {argument}="{value}". Send a time such as "09:00", "9am" or "14:30".')
    return time(hour, minute)


def _clamp(value: int, low: int, high: int) -> int:
    return max(low, min(int(value), high))


def _percent(value: float | None) -> str:
    return f"{value * 100:.0f}%" if value is not None else "?"


def _yes_no(value: object) -> str:
    """UWFlow's booleans are stored as text."""
    flag = str(value).strip().lower() if value is not None else ""
    if flag in ("1", "true", "t", "yes"):
        return "Yes"
    if flag in ("0", "false", "f", "no"):
        return "No"
    return "Unknown"


def _when(value: object) -> str:
    return value.isoformat() if isinstance(value, datetime) else str(value or "unknown")


def _uw_failure(result: UwResult[Any], what: str) -> str:
    """Why UW's answer about `what` cannot be shown, in words the model can pass on."""
    if result.status is UwStatus.NOT_FOUND:
        return f"UW has no {what}."
    if result.status is UwStatus.RATE_LIMITED:
        return f"UW's API is busy right now, so the live {what} could not be fetched. Use the stored data tools."
    return f"UW is unavailable right now, so the live {what} could not be fetched. Use the stored data tools."


# ════════════════════════════════════════════════════════════════════
# Embeddings (lazy: the client is built on first use)
# ════════════════════════════════════════════════════════════════════

_embeddings = None


def _get_embeddings():
    global _embeddings
    if _embeddings is None:
        from langchain_google_vertexai import VertexAIEmbeddings

        _embeddings = VertexAIEmbeddings(
            model_name=settings.embedding_model,
            project=settings.vertex_project_id,
            location=settings.vertex_location,
        )
    return _embeddings


@lru_cache(maxsize=512)
def _cached_embed(query: str) -> tuple[float, ...]:
    """The query's embedding; repeated queries are not embedded again."""
    return tuple(_get_embeddings().embed_query(query))


_has_tsvector: bool | None = None


def _check_tsvector() -> bool:
    """Whether courses.search_vector exists (read once per process)."""
    global _has_tsvector
    if _has_tsvector is None:
        with engine.connect() as conn:
            _has_tsvector = conn.execute(text(
                "SELECT 1 FROM information_schema.columns WHERE table_name = 'courses' AND column_name = 'search_vector'"
            )).fetchone() is not None
    return _has_tsvector


# ════════════════════════════════════════════════════════════════════
# Courses
# ════════════════════════════════════════════════════════════════════

_HYBRID_SEARCH = text("""
    WITH vector_search AS (
        SELECT course_id, ROW_NUMBER() OVER (ORDER BY description_embedding <=> :vec) AS rank_v
        FROM courses
        WHERE description_embedding IS NOT NULL AND course_id !~ '^\\d+$'
        ORDER BY description_embedding <=> :vec
        LIMIT 15
    ),
    keyword_search AS (
        SELECT course_id,
               ROW_NUMBER() OVER (ORDER BY ts_rank_cd(search_vector, plainto_tsquery('english', :q)) DESC) AS rank_k
        FROM courses
        WHERE search_vector @@ plainto_tsquery('english', :q)
        LIMIT 15
    )
    SELECT COALESCE(v.course_id, k.course_id) AS course_id,
           COALESCE(1.0 / (60 + v.rank_v), 0) + COALESCE(1.0 / (60 + k.rank_k), 0) AS rrf_score
    FROM vector_search v FULL OUTER JOIN keyword_search k ON v.course_id = k.course_id
    ORDER BY rrf_score DESC
    LIMIT 5
""")
_VECTOR_SEARCH = text("""
    SELECT course_id FROM courses
    WHERE description_embedding IS NOT NULL AND course_id !~ '^\\d+$'
    ORDER BY description_embedding <=> :vec
    LIMIT 3
""")
_COURSE_CARDS = text("""
    SELECT c.course_id, c.title, c.description, c.credits, cr.prereqs, cr.antireqs,
           cr.rating_liked, cr.rating_easy, cr.rating_useful, cr.filled_count
    FROM courses c LEFT JOIN course_ratings cr ON cr.course_id = c.course_id
    WHERE c.course_id = ANY(:ids)
""")


@course_tool
def vector_course_search(query: str) -> str:
    """Find courses by topic, keyword or course code, e.g. "machine learning" or "CS 486". Returns the best matches with ratings and prerequisites."""
    vector = str(list(_cached_embed(query)))
    with engine.connect() as conn:
        if _check_tsvector():
            ranked = conn.execute(_HYBRID_SEARCH, {"vec": vector, "q": query}).fetchall()
        else:
            ranked = conn.execute(_VECTOR_SEARCH, {"vec": vector}).fetchall()
        ids = [row.course_id for row in ranked]
        cards = {row.course_id: row for row in conn.execute(_COURSE_CARDS, {"ids": ids}).fetchall()} if ids else {}
    if not cards:
        return "No courses matched that search."
    parts = []
    for course_id in ids:
        row = cards.get(course_id)
        if row is None:
            continue
        credits = f" ({row.credits:g} units)" if row.credits is not None else ""
        parts.append(
            f"**{row.course_id}** — {row.title}{credits}\n"
            f"{retrieved('course description', row.description, 200)}\n"
            f"  Prerequisites: {row.prereqs or 'none listed'} · Antirequisites: {row.antireqs or 'none listed'}\n"
            f"  UWFlow ({row.filled_count or 0} ratings): liked {_percent(row.rating_liked)}, "
            f"easy {_percent(row.rating_easy)}, useful {_percent(row.rating_useful)}"
        )
    return "\n\n".join(parts)


_RATING_ORDER = (  # (words in the question, column, direction)
    (re.compile(r"\b(hard|hardest|difficult)\b"), "rating_easy", "ASC"),
    (re.compile(r"\b(easy|easiest|bird)\b"), "rating_easy", "DESC"),
    (re.compile(r"\b(useful|practical)\b"), "rating_useful", "DESC"),
    (re.compile(r"\b(liked|best|favou?rite|popular)\b"), "rating_liked", "DESC"),
)


def _rating_line(row: Row) -> str:
    return (f"- **{row.course_id}** — {row.title}: liked {_percent(row.rating_liked)}, easy {_percent(row.rating_easy)}, "
            f"useful {_percent(row.rating_useful)} ({row.filled_count or 0} ratings)")


@course_tool
def search_course_reviews(query: str) -> str:
    """Course ratings from UWFlow. Use for "easy courses", "bird courses", "how is CS 136 rated?". Input: the question in words."""
    columns = ("c.course_id, c.title, cr.rating_liked, cr.rating_easy, cr.rating_useful, cr.filled_count "
               "FROM courses c LEFT JOIN course_ratings cr ON cr.course_id = c.course_id")
    course_id = _course_in(query)
    with engine.connect() as conn:
        if course_id:
            row = conn.execute(text(f"SELECT {columns} WHERE c.course_id = :cid"), {"cid": course_id}).fetchone()
            if row is not None:
                return f"## UWFlow ratings for {row.course_id}\n{_rating_line(row)}"
        lowered = query.lower()
        for words, column, direction in _RATING_ORDER:
            if words.search(lowered):
                rows = conn.execute(text(
                    f"SELECT {columns} WHERE cr.filled_count >= 10 ORDER BY cr.{column} {direction} NULLS LAST LIMIT 8"
                )).fetchall()
                heading = f"Courses with at least 10 UWFlow ratings, by {column.removeprefix('rating_')} ({direction.lower()}):"
                return "\n".join([heading, *map(_rating_line, rows)]) if rows else "No rated courses found."
        rows = conn.execute(text(
            f"SELECT {columns} WHERE c.description_embedding IS NOT NULL "
            "ORDER BY c.description_embedding <=> :vec LIMIT 5"
        ), {"vec": str(list(_cached_embed(query)))}).fetchall()
    if not rows:
        return "No courses matched that search."
    return "\n".join([f"Courses matching {query!r}, with their UWFlow ratings:", *map(_rating_line, rows)])


@course_tool
def sql_course_lookup(course_id: str, config: RunnableConfig, term: str | None = None) -> str:
    """Everything stored about one course: description, official prerequisite, corequisite and antirequisite text, UWFlow ratings, and its instructors in the term. Args: course_id ("CS 135"), term (optional)."""
    subject, catalog = _course(course_id)
    cid = f"{subject} {catalog}"
    run_term = _term(term, config)
    with engine.connect() as conn:
        row = conn.execute(text("""
            SELECT c.course_id, c.title, c.description, c.credits, c.prereqs_text, c.coreqs_text, c.antireqs_text,
                   cr.prereqs AS uwflow_prereqs, cr.coreqs AS uwflow_coreqs, cr.antireqs AS uwflow_antireqs,
                   cr.uwflow_url, cr.leads_to, cr.last_updated AS uwflow_updated,
                   cr.rating_liked, cr.rating_easy, cr.rating_useful, cr.filled_count
            FROM courses c LEFT JOIN course_ratings cr ON cr.course_id = c.course_id
            WHERE c.course_id = :cid
        """), {"cid": cid}).fetchone()
        if row is None:
            return f"CourseMatch has no course {cid}."
        instructors = conn.execute(text("""
            SELECT DISTINCT s.instructor, p.rating_liked, p.rmp_rating
            FROM sections s LEFT JOIN professors p ON LOWER(p.name) = LOWER(s.instructor)
            WHERE s.course_id = :cid AND s.term_code = :term AND s.removed_at IS NULL
              AND s.instructor IS NOT NULL AND s.instructor NOT IN ('', 'TBA')
            ORDER BY s.instructor
            LIMIT 8
        """), {"cid": cid, "term": run_term.code}).fetchall()

    lines = [f"## {row.course_id} — {row.title}"]
    if row.credits is not None:
        lines.append(f"**Units:** {row.credits:g}")
    lines += [
        retrieved("course description", row.description or "No description stored.", 1500),
        f"**Prerequisites:** {row.prereqs_text or row.uwflow_prereqs or 'none listed'}",
        f"**Corequisites:** {row.coreqs_text or row.uwflow_coreqs or 'none listed'}",
        f"**Antirequisites:** {row.antireqs_text or row.uwflow_antireqs or 'none listed'}",
        (f"**UWFlow** ({row.filled_count or 0} ratings, refreshed {_when(row.uwflow_updated)}): liked "
         f"{_percent(row.rating_liked)}, easy {_percent(row.rating_easy)}, useful {_percent(row.rating_useful)}"),
        f"**UWFlow page:** {row.uwflow_url or 'none'} · **Leads to:** {row.leads_to or 'none listed'}",
    ]
    if instructors:
        lines.append(f"**Instructors in {run_term}:**")
        for teacher in instructors:
            ratings = [f"UWFlow {_percent(teacher.rating_liked)} liked" if teacher.rating_liked is not None else "",
                       f"RMP {teacher.rmp_rating:.1f}/5" if teacher.rmp_rating is not None else ""]
            detail = ", ".join(r for r in ratings if r)
            lines.append(f"  - {teacher.instructor}{f' ({detail})' if detail else ''}")
    else:
        lines.append(f"**Instructors in {run_term}:** none stored (no sections with an instructor that term).")
    return "\n".join(lines)


_BREADTH = {
    "HUMANITIES": "Humanities", "HUM": "Humanities",
    "SOCIAL SCIENCE": "Social Science", "SOCIAL SCIENCES": "Social Science", "SS": "Social Science",
    "PURE SCIENCE": "Pure Science", "PURE SCIENCES": "Pure Science", "PS": "Pure Science",
    "APPLIED SCIENCE": "Applied Science", "APPLIED SCIENCES": "Applied Science", "AS": "Applied Science",
}


def _breadth(category: str) -> str:
    return _BREADTH.get(category.strip().upper(), category.strip().title())


@course_tool
def breadth_category_search(category: str, limit: int = 8) -> str:
    """Courses that count for a breadth category: "Humanities", "Social Science", "Pure Science" or "Applied Science" (or HUM, SS, PS, AS). Returns the best-liked ones."""
    name = _breadth(category)
    with engine.connect() as conn:
        rows = conn.execute(text("""
            SELECT c.course_id, c.title, c.breadth_category, cr.rating_liked, cr.rating_easy, cr.filled_count
            FROM courses c LEFT JOIN course_ratings cr ON cr.course_id = c.course_id
            WHERE c.breadth_category ILIKE :category
            ORDER BY cr.rating_liked DESC NULLS LAST, c.course_id
            LIMIT :limit
        """), {"category": f"%{name}%", "limit": _clamp(limit, 1, 25)}).fetchall()
    if not rows:
        return f"No courses are stored with the breadth category {name!r}."
    lines = [f"**Courses counting for {name} breadth:**"]
    lines += [f"- **{r.course_id}** — {r.title} ({r.breadth_category}): liked {_percent(r.rating_liked)}, "
              f"easy {_percent(r.rating_easy)} ({r.filled_count or 0} ratings)" for r in rows]
    return "\n".join(lines)


_RELATIONSHIPS = (("prereq", "Prerequisites"), ("coreq", "Corequisites"), ("antireq", "Antirequisites"))


def _requirement_groups(rows: Sequence[Row]) -> dict[str, list[str]]:
    """Edges grouped the way the calendar states them: a group of several courses is "one of" them."""
    grouped: dict[tuple[str, object], list[Row]] = {}
    for row in rows:
        # An edge with no group stands alone: it is one requirement by itself.
        key = (row.relationship_type, row.group_id if row.group_id is not None else ("edge", row.source_course_id))
        grouped.setdefault(key, []).append(row)
    out: dict[str, list[str]] = {}
    for (relationship, _), members in grouped.items():
        courses = sorted({member.source_course_id for member in members})
        needed = members[0].min_required
        if len(courses) == 1:
            phrase = courses[0]
        elif needed and needed > 1:
            phrase = f"at least {needed} of {', '.join(courses)}"
        else:
            phrase = f"one of {', '.join(courses)}"
        out.setdefault(relationship, []).append(phrase)
    return out


@course_tool
def prerequisite_path_search(query: str) -> str:
    """Prerequisites of a course, the chain leading to it, or what it unlocks. Input: a question naming a course, e.g. "path to CS 486", "what does CS 241 unlock?"."""
    from coursematch.database.graph import get_prerequisite_path, get_unlocked_courses

    course_id = _course_in(query)
    if course_id is None:
        raise ToolException("Name a course in the query, for example \"what do I need for CS 486?\".")
    with engine.connect() as conn:
        official = conn.execute(text(
            "SELECT prereqs_text, coreqs_text, antireqs_text FROM courses WHERE course_id = :cid"
        ), {"cid": course_id}).fetchone()
        edges = conn.execute(text("""
            SELECT source_course_id, relationship_type, group_id, min_required
            FROM course_graph WHERE target_course_id = :cid
            ORDER BY relationship_type, group_id NULLS LAST, source_course_id
        """), {"cid": course_id}).fetchall()

    lines = [f"## Requirements for {course_id}"]
    if official is None:
        lines.append(f"CourseMatch has no course {course_id}.")
    else:
        lines.append("Official text (UW calendar; this is the rule):")
        lines += [f"- {label}: {getattr(official, column + 's_text') or 'none listed'}" for column, label in _RELATIONSHIPS]
    groups = _requirement_groups(edges)
    if groups:
        lines.append("Parsed from that text (each item is required; \"one of\" means any one):")
        lines += [f"- {label}: " + "; ".join(groups[column]) for column, label in _RELATIONSHIPS if column in groups]

    lowered = query.lower()
    if re.search(r"\b(unlock|unlocks|leads? to|opens?|after)\b", lowered):
        lines += ["", "Courses that list it as a requirement (from the parsed graph):", get_unlocked_courses(course_id)]
    elif re.search(r"\b(path|chain|sequence|before|get to|reach|route)\b", lowered):
        lines += ["", "Chain of prerequisites (from the parsed graph; check each step against the official text):",
                  get_prerequisite_path(course_id)]
    return "\n".join(lines)


# How many terms of schedule data are needed before a pattern is named at all.
MIN_TERMS_FOR_PATTERN = 6


@course_tool
def course_offering_pattern(course_id: str, max_terms: int = 18) -> str:
    """Show which recent terms a course had sections in. Only terms with schedule data are known; any other term is reported as unknown, which does NOT mean "not offered". Args: course_id (e.g. "CS 350"), max_terms (how far back to look, cap 60)."""
    cid = course_id.upper().strip()
    lim = _clamp(max_terms, 1, 60)

    with engine.connect() as conn:
        # The terms the sections table holds are the only ones this tool
        # knows anything about. A term without rows there was never
        # synced; it says nothing about whether the course ran. A class UW
        # stopped listing still shows its term was synced, but it is not
        # counted as offered.
        covered = sorted(
            r.term_code for r in conn.execute(text("SELECT DISTINCT term_code FROM sections")) if r.term_code
        )
        counts = {
            r.term_code: r.n for r in conn.execute(
                text("SELECT term_code, COUNT(*) AS n FROM sections"
                     " WHERE course_id = :cid AND removed_at IS NULL GROUP BY term_code"),
                {"cid": cid},
            )
        }
        listed = {
            r.term_code for r in conn.execute(
                text("SELECT term_code FROM course_availability WHERE course_id = :cid"), {"cid": cid},
            )
        }

    if not covered:
        return "No schedule data is loaded for any term, so offering history is unknown."

    covered_names = ", ".join(term_label(t) for t in covered)
    lines = [
        f"### Offering history for {cid}",
        f"Schedule data exists for {len(covered)} term(s) only: {covered_names}.",
    ]
    for term in sorted(covered, reverse=True)[:lim]:
        n = counts.get(term, 0)
        status = f"{n} section(s)" if n else "no sections (not offered that term)"
        lines.append(f"- **{term_label(term)}** ({term}): {status}")

    lines.append(f"**Pattern:** {_offering_pattern(covered, counts)}")

    earlier = sorted((t for t in listed if t < covered[0]), reverse=True)[:lim]
    unknown_note = (
        f"Terms before {term_label(covered[0])}: no schedule data. "
        "That means unknown, not \"not offered\"."
    )
    if earlier:
        unknown_note += (
            f" The course was listed in the academic calendar in {len(earlier)} earlier term(s) "
            f"({term_label(earlier[-1])} to {term_label(earlier[0])}); "
            "a calendar listing does not show that it ran."
        )
    lines.append(unknown_note)

    if not counts and not listed:
        lines.append(f"Nothing is on record for **{cid}** at all: check the course code.")
    return "\n".join(lines)


def _offering_pattern(covered: list[str], counts: dict) -> str:
    """A pattern in words, from the covered terms only, and only when there are enough of them."""
    if len(covered) < MIN_TERMS_FOR_PATTERN:
        return (
            f"not enough history to tell ({len(covered)} term(s) of schedule data). "
            "Do not describe this course as rarely offered, always offered or limited to one season."
        )
    offered = [t for t in covered if counts.get(t)]
    scope = f"in the {len(covered)} terms with schedule data"
    if not offered:
        return f"no sections {scope}"
    if len(offered) == len(covered):
        return f"offered every term {scope}"
    seasons_offered = {t[-1] for t in offered}
    always = [
        digit for digit in _SEASONS
        if any(t[-1] == digit for t in covered) and all(counts.get(t) for t in covered if t[-1] == digit)
    ]
    if len(seasons_offered) == 1 and always == list(seasons_offered):
        return f"{_SEASONS[always[0]]} only {scope}"
    return f"offered in {len(offered)} of {len(covered)} terms {scope}, with no clear seasonal pattern"


_FUTURE_STATUS = {"C": "on campus", "O": "online", "?": "pending (not decided yet)"}


@course_tool
def get_future_offerings(subject: str, catalog_number: str) -> str:
    """Planned offering status of a course in upcoming terms: on campus, online, pending, or not offered. Use for "when is CS 136 offered next?" or "is MATH 135 online in the spring?"."""
    subject, catalog = subject.strip().upper(), catalog_number.strip().upper()
    with engine.connect() as conn:
        rows = conn.execute(text("""
            SELECT term_code, offering_status FROM course_future_offerings
            WHERE subject = :subject AND catalog_number = :catalog ORDER BY term_code
        """), {"subject": subject, "catalog": catalog}).fetchall()
    if not rows:
        return f"No planned offerings are stored for {subject} {catalog}."
    lines = [f"### Planned offerings of {subject} {catalog}"]
    lines += [f"- {term_label(r.term_code)} ({r.term_code}): "
              f"{_FUTURE_STATUS.get((r.offering_status or '').strip(), 'not offered')}" for r in rows]
    return "\n".join(lines)


# ════════════════════════════════════════════════════════════════════
# Reviews and professors
# ════════════════════════════════════════════════════════════════════

def _review(row: Row, heading: str) -> str:
    return "\n".join([
        (f"- **{_when(row.ts)}** | {heading} | liked: {_yes_no(row.liked)} | easy: {row.course_easy or '?'} | "
         f"useful: {row.course_useful or '?'} | engaging: {row.prof_engaging or '?'}"),
        retrieved("review of the course", row.course_comment or "(no comment)", 300),
        retrieved("review of the professor", row.prof_comment or "(no comment)", 300),
    ])


_REVIEW_COLUMNS = ("r.course_id, COALESCE(r.updated_at, r.created_at) AS ts, r.liked, r.course_easy, r.course_useful, "
                   "r.course_comment, r.prof_engaging, r.prof_comment")


@course_tool
def sql_uwflow_course_reviews(course_id: str, limit: int = 5) -> str:
    """The most recent UWFlow reviews of one course, with the professor each one is about. Args: course_id ("CS 135"), limit (up to 20)."""
    subject, catalog = _course(course_id)
    cid = f"{subject} {catalog}"
    with engine.connect() as conn:
        link = conn.execute(text("SELECT uwflow_url FROM course_ratings WHERE course_id = :cid LIMIT 1"),
                            {"cid": cid}).scalar()
        rows = conn.execute(text(f"""
            SELECT {_REVIEW_COLUMNS}, p.name AS prof_name
            FROM reviews r LEFT JOIN professors p ON p.id::text = r.professor_id
            WHERE r.course_id = :cid AND r.uwflow_course_id IS NOT NULL
            ORDER BY COALESCE(r.updated_at, r.created_at) DESC NULLS LAST, r.id DESC
            LIMIT :limit
        """), {"cid": cid, "limit": _clamp(limit, 1, 20)}).fetchall()
    if not rows:
        return f"No UWFlow reviews are stored for {cid}."
    lines = [f"### UWFlow reviews of {cid} (page: {link or 'none'})"]
    lines += [_review(row, f"professor: {row.prof_name or 'not named'}") for row in rows]
    return "\n".join(lines)


@course_tool
def sql_uwflow_prof_reviews(prof_name_or_code: str, limit: int = 5) -> str:
    """The most recent UWFlow reviews that name one professor. Args: prof_name_or_code (part of the name is enough), limit (up to 20)."""
    with engine.connect() as conn:
        prof = conn.execute(text("""
            SELECT id, name, uwflow_url FROM professors
            WHERE code ILIKE :q OR name ILIKE :q ORDER BY filled_count DESC NULLS LAST LIMIT 1
        """), {"q": f"%{prof_name_or_code.strip()}%"}).fetchone()
        if prof is None:
            return f"No professor matches {prof_name_or_code!r}."
        rows = conn.execute(text(f"""
            SELECT {_REVIEW_COLUMNS}, c.title
            FROM reviews r JOIN courses c ON c.course_id = r.course_id
            WHERE r.professor_id = :pid AND r.uwflow_course_id IS NOT NULL
            ORDER BY COALESCE(r.updated_at, r.created_at) DESC NULLS LAST, r.id DESC
            LIMIT :limit
        """), {"pid": str(prof.id), "limit": _clamp(limit, 1, 20)}).fetchall()
    if not rows:
        return f"No UWFlow reviews are stored for {prof.name}."
    lines = [f"### UWFlow reviews naming {prof.name} (page: {prof.uwflow_url or 'none'})"]
    lines += [_review(row, f"course: {row.course_id} — {row.title}") for row in rows]
    return "\n".join(lines)


_PROFESSOR_CARD = """
    SELECT p.name, p.rating_liked, p.rating_clear, p.rating_engaging, p.filled_count, p.uwflow_url,
           p.last_updated, p.rmp_rating, p.rmp_difficulty, p.rmp_would_take_again,
           ARRAY_REMOVE(ARRAY_AGG(DISTINCT cp.course_id), NULL) AS courses
    FROM professors p
"""


@course_tool
def professor_lookup(name: str) -> str:
    """A professor's UWFlow and RateMyProfessors ratings and the courses they teach. Input: a name (part is enough). A topic such as "machine learning" finds professors of matching courses."""
    query = name.strip()
    with engine.connect() as conn:
        rows = conn.execute(text(_PROFESSOR_CARD + """
            LEFT JOIN course_professors cp ON cp.professor_id = p.id
            WHERE p.name ILIKE :q GROUP BY p.id ORDER BY p.filled_count DESC NULLS LAST LIMIT 3
        """), {"q": f"%{query}%"}).fetchall()
        by_topic = not rows
        if by_topic:
            rows = conn.execute(text(_PROFESSOR_CARD + """
                JOIN course_professors cp ON cp.professor_id = p.id
                JOIN (SELECT course_id FROM courses WHERE title ILIKE :q OR description ILIKE :q LIMIT 50) tc
                  ON tc.course_id = cp.course_id
                GROUP BY p.id ORDER BY p.filled_count DESC NULLS LAST LIMIT 3
            """), {"q": f"%{query}%"}).fetchall()
    if not rows:
        return f"No professor matches {name!r}, by name or by the courses they teach."
    parts = [f"No professor is named {name!r}; these teach courses about it:"] if by_topic else []
    for r in rows:
        would = f"{r.rmp_would_take_again:.0f}%" if r.rmp_would_take_again is not None else "?"
        rmp = (f"quality {r.rmp_rating:.1f}/5, difficulty {r.rmp_difficulty:.1f}/5, would take again {would}"
               if r.rmp_rating is not None and r.rmp_difficulty is not None else "no ratings stored")
        parts.append(
            f"### {r.name}\n"
            f"**UWFlow** ({r.filled_count or 0} ratings, refreshed {_when(r.last_updated)}): liked "
            f"{_percent(r.rating_liked)}, clear {_percent(r.rating_clear)}, engaging {_percent(r.rating_engaging)}\n"
            f"**RateMyProfessors:** {rmp}\n"
            f"**UWFlow page:** {r.uwflow_url or 'none'}\n"
            f"**Courses:** {', '.join(list(r.courses or [])[:10]) or 'none stored'}"
        )
    return "\n\n".join(parts)


# ════════════════════════════════════════════════════════════════════
# Sections and exams
# ════════════════════════════════════════════════════════════════════

def _seats(capacity: int | None, enrolled: int | None, closed: bool | None) -> str:
    cap, total = capacity or 0, enrolled or 0
    if cap == 0 and total == 0:
        return "seats not known"
    state = "full" if closed or total >= cap else f"{cap - total} open"
    return f"{total}/{cap} enrolled, {state}"


def _clock(value: time | None) -> str:
    return value.strftime("%H:%M") if value else "?"


@course_tool
def sql_schedule_search(
    config: RunnableConfig,
    course_id: str | None = None,
    days: str | None = None,
    start_after: str | None = None,
    end_before: str | None = None,
    instructor: str | None = None,
    building: str | None = None,
    open_only: bool = False,
    term: str | None = None,
    limit: int = 12,
) -> str:
    """Search the stored sections of a term. Args: course_id ("CS 135", or a subject such as "MATH"), days (sections meeting on all these days; letters M T W Th F S Su, e.g. "TTh" or "MWF"), start_after / end_before (times such as "09:00" or "9am"), instructor, building ("MC"), open_only, term (optional), limit."""
    run_term = _term(term, config)
    conditions = ["term_code = :term", "removed_at IS NULL"]
    params: dict[str, Any] = {"term": run_term.code}
    if course_id:
        cid = course_id.strip().upper()
        conditions.append("course_id ILIKE :cid")
        # A subject alone ("MATH") matches every course of that subject.
        params["cid"] = f"{cid} %" if re.fullmatch(r"[A-Z]{2,8}", cid) else " ".join(_course(cid))
    if days:
        wanted = parse_day_pattern(days)
        if not wanted:
            raise ToolException(
                f'Could not read days "{days}". Use the day letters M, T, W, Th, F, S, Su, for example "TTh" or "MWF".'
            )
        # A section matches when it meets on every requested day. Whole day tokens:
        # a Tuesday search must not return Thursday-only sections ("Th" contains a "T").
        for i, pattern in enumerate(day_token_regexes(wanted)):
            conditions.append(f"time_days ~ :day_{i}")
            params[f"day_{i}"] = pattern
    if start_after:
        conditions.append("time_start >= :start")
        params["start"] = _clock_time(start_after, "start_after")
    if end_before:
        conditions.append("time_end <= :end")
        params["end"] = _clock_time(end_before, "end_before")
    if instructor:
        conditions.append("instructor ILIKE :instructor")
        params["instructor"] = f"%{instructor.strip()}%"
    if building:
        conditions.append("split_part(room, ' ', 1) = :building")  # "MC" from "MC 4020"
        params["building"] = building.strip().upper()
    if open_only:
        conditions.append("enrollment_total < enrollment_capacity AND NOT COALESCE(is_closed, FALSE)")
    params["limit"] = _clamp(limit, 1, 30)

    with engine.connect() as conn:
        rows = conn.execute(text(f"""
            SELECT course_id, section_code, class_number, time_days, time_start, time_end, room, instructor,
                   enrollment_total, enrollment_capacity, is_closed
            FROM sections
            WHERE {' AND '.join(conditions)}
            ORDER BY course_id, class_number
            LIMIT :limit
        """), params).fetchall()

    if not rows:
        asked = [f"{name}={value}" for name, value in (("course", course_id), ("days", days), ("start_after", start_after),
                 ("end_before", end_before), ("instructor", instructor), ("building", building)) if value]
        asked += ["open_only"] if open_only else []
        return f"No sections found in {run_term}" + (f" with {', '.join(asked)}." if asked else ".")
    lines = [f"**Found {len(rows)} section(s) in {run_term}:**"]
    for r in rows:
        lines.append(
            f"- **{r.course_id} {r.section_code or '?'}** (section_id={r.class_number}): {r.time_days or '?'} "
            f"{_clock(r.time_start)}-{_clock(r.time_end)} | {r.room or 'room not set'} | {r.instructor or 'TBA'} | "
            f"{_seats(r.enrollment_capacity, r.enrollment_total, r.is_closed)}"
        )
    return "\n".join(lines)


@course_tool
def sql_quest_sections_for_course(course_id: str, config: RunnableConfig, term: str | None = None,
                                  limit: int = 20) -> str:
    """Section details scraped from Quest for one course: instructor, campus, room, day and time, meeting dates. Use to compare sections by instructor, place and timing. Args: course_id ("MATH 136"), term (optional), limit."""
    subject, catalog = _course(course_id)
    cid = f"{subject} {catalog}"
    run_term = _term(term, config)
    with engine.connect() as conn:
        rows = conn.execute(text("""
            SELECT DISTINCT class_number, section_label_full, section_code, campus, room, instructor,
                   day_time, meeting_dates, MAX(course_title) OVER () AS course_title
            FROM quest_sections_raw
            WHERE term_code = :term AND (course_id = :cid OR course_id_text = :cid)
            ORDER BY class_number
            LIMIT :limit
        """), {"term": run_term.code, "cid": cid, "limit": _clamp(limit, 1, 40)}).fetchall()
    if not rows:
        return f"No Quest section details are stored for {cid} in {run_term}."
    lines = [f"**Quest sections of {cid}{f' ({rows[0].course_title})' if rows[0].course_title else ''} in {run_term}:**"]
    for r in rows:
        lines.append(
            f"- Class {r.class_number}, {r.section_label_full or r.section_code or '?'}: {r.day_time or 'time not set'} | "
            f"{r.room or 'room not set'} ({r.campus or 'campus not set'}) | {r.instructor or 'to be announced'} | "
            f"meets {r.meeting_dates or 'dates not set'}"
        )
    return "\n".join(lines)


def _meeting_line(row: SectionRow) -> str:
    meetings = row.meetings or ()
    if not meetings:
        return "no meeting time"
    return "; ".join(
        f"{m.day_pattern or 'days not set'} {_clock(m.start)}-{_clock(m.end)} {m.location or 'room not set'}"
        for m in meetings
    )


@course_tool
def live_api_lookup(course_id: str, config: RunnableConfig, term: str | None = None) -> str:
    """UW's live classes for one course in an active term: every section with its meetings, instructor and current enrolment. Use for the freshest seat counts. Args: course_id ("CS 135"), term (optional)."""
    subject, catalog = _course(course_id)
    cid = f"{subject} {catalog}"
    run_term = _term(term, config)
    if not run_term.active:
        return (f"{run_term} is not an active term, so CourseMatch does not ask UW about it. "
                "Use sql_schedule_search for the sections stored for that term.")
    result = get_class_schedule(subject, catalog, run_term.code, deadline=_deadline(config))
    if not result.ok:
        return _uw_failure(result, f"classes for {cid} in {run_term} (not offered that term, or not a UW course code)"
                           if result.status is UwStatus.NOT_FOUND else f"classes for {cid} in {run_term}")
    sections: list[SectionRow] = []
    unreadable = 0
    for item in result.data or []:
        try:
            sections.append(parse_class_schedule(item, run_term.code, cid))
        except SectionParseError as exc:
            unreadable += 1
            log.warning("live_api_lookup: skipped a class of %s in %s: %s", cid, run_term.code, exc)
    fetched = result.fetched_at.strftime("%H:%M UTC") if result.fetched_at else "just now"
    if not sections:
        return f"UW lists no classes for {cid} in {run_term} (live data, fetched {fetched})."
    lines = [f"## {cid} in {run_term}: {len(sections)} class(es), live from UW (fetched {fetched})"]
    for row in sorted(sections, key=lambda r: (r.component, r.section_number)):
        lines.append(
            f"- **{row.section_code}** (section_id={row.class_number}): {_meeting_line(row)} | "
            f"{row.instructor or 'TBA'} | {_seats(row.enrollment_capacity, row.enrollment_total, row.is_closed)}"
        )
    if unreadable:
        lines.append(f"({unreadable} class(es) UW listed could not be read and are not shown.)")
    return "\n".join(lines)


def _course_filter(course_id: str | None, subject: str | None) -> tuple[str, str] | None:
    """("CS", "135") for a course, ("CS", "") for a whole subject, None for everything."""
    selector = (course_id or subject or "").strip().upper()
    if not selector:
        return None
    if re.fullmatch(r"[A-Z]{2,8}", selector):
        return selector, ""
    return _course(selector)


@course_tool
def sql_exam_schedule_search(config: RunnableConfig, course_id: str | None = None, term: str | None = None,
                             subject: str | None = None, limit: int = 20) -> str:
    """Stored final exam dates, times and rooms. Args: course_id ("CS 135") or subject ("CS"), term (optional), limit."""
    run_term = _term(term, config)
    selected = _course_filter(course_id, subject)
    conditions, params = ["term_code = :term"], {"term": run_term.code, "limit": _clamp(limit, 1, 50)}
    if selected and selected[1]:
        conditions.append("course_id = :cid")
        params["cid"] = f"{selected[0]} {selected[1]}"
    elif selected:
        conditions.append("course_id LIKE :prefix")
        params["prefix"] = f"{selected[0]} %"
    with engine.connect() as conn:
        rows = conn.execute(text(f"""
            SELECT course_id, section_code, day, date, start_time, end_time, location, notes
            FROM exam_schedules WHERE {' AND '.join(conditions)}
            ORDER BY date NULLS LAST, start_time NULLS LAST, course_id
            LIMIT :limit
        """), params).fetchall()
    if not rows:
        return (f"No exam schedule is stored for {' '.join(selected).strip() if selected else 'any course'} "
                f"in {run_term}. Try live_exam_api_lookup.")
    lines = [f"**Exams in {run_term}:**"]
    for r in rows:
        when = f"{r.day or ''} {r.date.isoformat() if r.date else 'date not set'} {_clock(r.start_time)}-{_clock(r.end_time)}"
        notes = f" | notes: {r.notes[:120]}" if r.notes else ""
        lines.append(f"- {r.course_id} (section {r.section_code or 'all'}): {when.strip()} @ {r.location or 'room not set'}{notes}")
    return "\n".join(lines)


def _hh_mm(value: object) -> str:
    raw = str(value or "").strip()
    return ":".join(raw.split("T")[-1].split(":")[:2]) if raw else "?"


@course_tool
def live_exam_api_lookup(config: RunnableConfig, course_id: str | None = None, term: str | None = None,
                         limit: int = 20) -> str:
    """UW's live final exam schedule for an active term. Args: course_id ("CS 135", or a subject such as "CS"), term (optional), limit."""
    run_term = _term(term, config)
    if not run_term.active:
        return (f"{run_term} is not an active term, so CourseMatch does not ask UW about it. "
                "Use sql_exam_schedule_search for what is stored.")
    selected = _course_filter(course_id, None)
    # The whole term's list takes longer than one course's to start arriving.
    result = uw_api_fetch(f"/v3/ExamSchedules/{run_term.code}", deadline=_deadline(config), read_timeout=15.0)
    if not result.ok:
        return _uw_failure(result, f"exam schedule for {run_term}")
    exams = result.data if isinstance(result.data, list) else [result.data]
    matched = []
    for exam in exams:
        if not isinstance(exam, dict):
            continue
        exam_subject = str(exam.get("subjectCode") or "").strip().upper()
        exam_catalog = str(exam.get("catalogNumber") or "").strip().upper()
        if selected and (exam_subject != selected[0] or (selected[1] and exam_catalog != selected[1])):
            continue
        matched.append((exam_subject, exam_catalog, exam))
        if len(matched) >= _clamp(limit, 1, 50):
            break
    if not matched:
        return f"UW's live exam schedule for {run_term} has no entry for {' '.join(selected or ()) or 'any course'}."
    lines = [f"**Live exam schedule from UW, {run_term}:**"]
    for exam_subject, exam_catalog, exam in matched:
        date = str(exam.get("date") or "").split("T")[0] or "date not set"
        notes = str(exam.get("examNotes") or "").strip()
        lines.append(
            f"- {exam_subject} {exam_catalog} (section {exam.get('section') or exam.get('sectionCode') or 'all'}): "
            f"{exam.get('day') or ''} {date} {_hh_mm(exam.get('startTime'))}-{_hh_mm(exam.get('endTime'))} @ "
            f"{exam.get('location') or 'room not set'}{f' | notes: {notes[:120]}' if notes else ''}"
        )
    return "\n".join(lines)


# Live checks of breadth candidates per call, and the least time one check needs.
BREADTH_LIVE_CHECKS = 3
_LIVE_CHECK_SECONDS = 2.0


@course_tool
def find_breadth_course_offered(breadth_category: str, config: RunnableConfig, term: str | None = None) -> str:
    """Find one course of a breadth category that runs in a term: from the stored sections first, then UW's live data for a few candidates. Args: breadth_category ("Humanities", "SS"...), term (optional)."""
    category = _breadth(breadth_category)
    run_term = _term(term, config)
    with engine.connect() as conn:
        rows = conn.execute(text("""
            SELECT c.course_id,
                   EXISTS (SELECT 1 FROM sections s WHERE s.course_id = c.course_id AND s.term_code = :term
                           AND s.removed_at IS NULL) AS has_sections
            FROM courses c
            WHERE c.breadth_category ILIKE :category
            ORDER BY has_sections DESC, c.course_id
            LIMIT 50
        """), {"category": f"%{category}%", "term": run_term.code}).fetchall()
    answer: dict[str, Any] = {"term": run_term.code, "term_label": run_term.label, "breadth_category": category}
    if not rows:
        return json.dumps({**answer, "error": "no courses are stored with this breadth category"})
    if rows[0].has_sections:
        return json.dumps({**answer, "course_id": rows[0].course_id, "source": "stored sections"})
    if not run_term.active:
        return json.dumps({**answer, "error": "no stored sections in this term, and it is not active, so UW is not asked"})

    deadline, tried = _deadline(config), []
    for row in rows[:BREADTH_LIVE_CHECKS]:
        if deadline.remaining() < _LIVE_CHECK_SECONDS:
            break
        tried.append(row.course_id)
        subject, catalog = row.course_id.split(" ", 1)
        if get_class_schedule(subject, catalog, run_term.code, deadline=deadline).data:
            return json.dumps({**answer, "course_id": row.course_id, "source": "UW live data", "checked": tried})
    return json.dumps({**answer, "error": "no course of this category was confirmed to run in this term",
                       "checked_live": tried})


# ════════════════════════════════════════════════════════════════════
# Outlines
# ════════════════════════════════════════════════════════════════════

@course_tool
def outline_tree_search(course_id: str, query: str, config: RunnableConfig) -> str:
    """Search a course outline (syllabus) for grading, topics, textbooks or assessments. Args: course_id ("CS 341"), query ("how is it graded?")."""
    subject, catalog = _course(course_id)
    cid = f"{subject} {catalog}"
    found = search_outline(cid, query, deadline=_deadline(config), config=config)
    if found is None:
        return f"No outline is stored for {cid}. Try get_course_outline or sql_course_lookup."
    return found


_OUTLINE_SECTION_NAMES = {
    "DESCRIPTION": "Description", "LEARNING_OUTCOMES": "Learning outcomes", "ASSESSMENTS": "Assessments",
    "LATE_POLICY": "Late policy", "GENAI_POLICY": "Generative AI policy", "ADMIN_POLICY": "Administrative policy",
    "CLASS_PLAN": "Class plan",
}


@course_tool
def get_course_outline(subject: str, catalog_number: str, term_code: str = "") -> str:
    """A course's parsed outline: instructors, lecture meetings, assessments and weights, learning outcomes, policies. Args: subject ("CS"), catalog_number ("136"), term_code (optional; without it, the newest outline)."""
    subject, catalog = subject.strip().upper(), catalog_number.strip().upper()
    params = {"subject": subject, "catalog": catalog, "term": term_code.strip()}
    term_filter = "AND term_code = :term" if params["term"] else ""
    with engine.connect() as conn:
        outlines = conn.execute(text(f"""
            SELECT outline_id, term_code FROM (
                SELECT outline_id, term_code FROM course_outline_meetings
                WHERE subject = :subject AND catalog_number = :catalog {term_filter}
                UNION
                SELECT outline_id, term_code FROM course_outline_text_sections
                WHERE subject = :subject AND catalog_number = :catalog {term_filter}
            ) outlines
            ORDER BY term_code DESC
            LIMIT 3
        """), params).fetchall()
        if not outlines:
            return f"No parsed outline is stored for {subject} {catalog}" + (f" in {term_label(params['term'])}." if params["term"] else ".")
        latest = outlines[0]
        meetings = conn.execute(text("""
            SELECT DISTINCT component, section, meeting_days, start_time, end_time, location, instructor_name
            FROM course_outline_meetings WHERE outline_id = :outline
            ORDER BY component, section LIMIT 12
        """), {"outline": latest.outline_id}).fetchall()
        sections = conn.execute(text(
            "SELECT section_type, text FROM course_outline_text_sections WHERE outline_id = :outline ORDER BY section_type"
        ), {"outline": latest.outline_id}).fetchall()

    lines = [f"## Outline of {subject} {catalog}, {term_label(latest.term_code)} ({latest.term_code})"]
    if len(outlines) > 1:
        lines.append("Other outlines stored: " + ", ".join(term_label(o.term_code) for o in outlines[1:]))
    instructors = sorted({m.instructor_name for m in meetings if m.instructor_name})
    lines.append(f"**Instructors:** {', '.join(instructors) or 'not listed'}")
    for m in meetings:
        lines.append(f"- {m.component} {m.section}: {m.meeting_days or 'days not set'} {m.start_time or '?'}-"
                     f"{m.end_time or '?'} {m.location or ''}".rstrip())
    for section in sections:
        name = _OUTLINE_SECTION_NAMES.get(section.section_type, section.section_type.replace("_", " ").title())
        lines += [f"**{name}:**", retrieved("course outline", section.text, 2000)]
    return "\n".join(lines)


@course_tool
def search_outline_policies(query: str, subject: str = "", catalog_number: str = "", section_type: str = "") -> str:
    """Search the text of course outlines by meaning: GenAI rules, late policies, assessment structures. Args: query, subject ("CS"), catalog_number ("136"), section_type (DESCRIPTION, LEARNING_OUTCOMES, ASSESSMENTS, LATE_POLICY, GENAI_POLICY, ADMIN_POLICY); all filters optional."""
    filters, params = ["content_embedding IS NOT NULL"], {"vec": str(list(_cached_embed(query)))}
    for value, column in ((subject, "subject"), (catalog_number, "catalog_number"), (section_type, "section_type")):
        if value.strip():
            filters.append(f"{column} = :{column}")
            params[column] = value.strip().upper()
    with engine.connect() as conn:
        rows = conn.execute(text(f"""
            SELECT subject, catalog_number, term_code, section_type, text,
                   1 - (content_embedding <=> CAST(:vec AS vector)) AS similarity
            FROM course_outline_text_sections
            WHERE {' AND '.join(filters)}
            ORDER BY content_embedding <=> CAST(:vec AS vector)
            LIMIT 5
        """), params).fetchall()
    if not rows:
        return "No outline text matched."
    return "\n".join(
        f"- **{r.subject} {r.catalog_number}**, {term_label(r.term_code)}, {r.section_type} (match {r.similarity:.2f}):\n"
        + retrieved("course outline", r.text, 1500)
        for r in rows
    )


# ════════════════════════════════════════════════════════════════════
# Programs
# ════════════════════════════════════════════════════════════════════

# Acronyms students use for a program, and the field_of_study names they stand for.
_PROGRAM_ACRONYMS = {
    "AFM": ("Accounting and Financial Management",),
    "CFM": ("Computing and Financial Management",),
    "CS": ("Computer Science",),
    "DS": ("Data Science",),
    "SE": ("Software Engineering",),
    "ECE": ("Electrical Engineering", "Computer Engineering"),
    "EE": ("Electrical Engineering",),
    "CE": ("Computer Engineering",),
    "SYDE": ("Systems Design Engineering",),
    "MECH": ("Mechanical Engineering",),
    "ACTSC": ("Actuarial Science",),
    "STAT": ("Statistics",),
    "PMATH": ("Pure Mathematics",),
    "CO": ("Combinatorics and Optimization",),
}
# The plan a field's name stands for when its majors would otherwise tie: the system prompt tells the model that
# "I'm in CS" is the honours BCS major. Any other tie is put to the student, never settled by an arbitrary column.
_DEFAULT_PLAN = {"computer science": "H-Computer Science (BCS)"}
_FILLER = frozenset({"i", "i'm", "im", "am", "in", "a", "an", "the", "my", "major", "program", "programme", "student",
                     "studying", "study", "year", "first", "second", "third", "fourth", "fifth", "co-op", "coop",
                     "regular", "at", "uw", "waterloo", "honours", "honors", "degree", "of", "and", "doing", "cohort"})
# Filler on their own ("first year of CS", "I'm in AFM"), part of the name between two of its words ("Accounting
# and Financial Management", "Bachelor of Mathematics", "Studies in Islamic and Arab Cultures").
_CONNECTIVES = frozenset({"and", "of", "in"})
_YEAR = re.compile(r"(?:19|20)\d{2}")  # "CS 2025 cohort": no program name holds a year
# A token keeps its hyphens and apostrophes, so "CO" in "CO-OP" and "CS" in "CS341" or "CS-AI" are not acronyms.
_WORD = re.compile(r"[A-Za-z0-9][A-Za-z0-9'-]*")
# "CS" in "CS 341" is a course's subject, not the program; "CS 2025" is not a course.
_CATALOG_NUMBER = re.compile(r"\s*\d{3}(?!\d)")


class _ProgramName(NamedTuple):
    """What to look a program up by: lower-case letters and digits in single spaces, as _sql_words gives columns."""

    words: str  # matched against the field of study, and as whole words of the title or the code
    field: str | None  # the field of study an acronym fixed when other words name the program within it


# One program a mention names: the names it may go by, tried in order (an acronym's fields, as for ECE).
_Mention = tuple[_ProgramName, ...]


def _sql_words(column: str) -> str:
    """SQL for `column` in the form of _ProgramName.words.

    NULL becomes '': a NULL comparison would sort first under ORDER BY ... DESC.
    """
    return f"BTRIM(regexp_replace(LOWER(COALESCE({column}, '')), '[^a-z0-9]+', ' ', 'g'))"


# Names are matched as whole words, never as letters inside a word ("cs" is not in "physics"), and sorted by
# _rank: the field of study itself, then a title that is the name followed by its degree ("Computer Science
# (Bachelor of Computer Science - Honours)", not "Data Science (Bachelor of Computer Science - Honours)"), honours
# plans, majors before minors, specializations, options, diplomas and certificates (which tie with each other:
# "Gerontology" is a diploma or a minor, and the lookup never guesses which), then the name's _DEFAULT_PLAN. Title
# and id only make the order stable, so the programs that tie on _rank always come first, in an order no rank
# depends on.
_PROGRAM_SEARCH = text(f"""
    SELECT * FROM (
        SELECT program_id, pid, code, title, faculty, is_coop, catalog_activation_date, credential_type,
               {_sql_words("field_of_study")} = :name AS field_named,
               {_sql_words("split_part(title, '(', 1)")} = :name AS title_named,
               COALESCE(code, '') LIKE 'H-%' AS honours,
               (LOWER(COALESCE(title, '')) LIKE '%specialization%' OR LOWER(COALESCE(title, '')) LIKE '%minor%'
                OR LOWER(COALESCE(title, '')) LIKE '%option%' OR LOWER(COALESCE(title, '')) LIKE '%diploma%'
                OR LOWER(COALESCE(title, '')) LIKE '%certificate%') AS secondary,
               COALESCE(code = CAST(:default_plan AS text), false) AS default_plan
        FROM programs
        WHERE (CAST(:field AS text) IS NULL OR {_sql_words("field_of_study")} = :field)
          AND ({_sql_words("field_of_study")} = :name
               OR ' ' || {_sql_words("title")} || ' ' LIKE :words
               OR ' ' || {_sql_words("code")} || ' ' LIKE :words)
    ) matched
    ORDER BY field_named DESC, title_named DESC, honours DESC, secondary ASC, default_plan DESC, title, program_id
    LIMIT :limit
""")
# Ids are case-sensitive ("SJPJkCAih") and matched as given; a code may come in any case. Ids and codes are unique.
_PROGRAM_ROW = text("""
    SELECT program_id, pid, code, title, faculty, is_coop FROM programs
    WHERE pid = :given OR program_id = :given OR LOWER(code) = LOWER(:given)
    ORDER BY program_id
    LIMIT 1
""")
# A title may be shared by programs of different fields ("Business Specialization").
_PROGRAMS_TITLED = text("""
    SELECT program_id, pid, code, title, faculty, is_coop FROM programs
    WHERE LOWER(title) = LOWER(:given)
    ORDER BY program_id
    LIMIT :limit
""")
_CANDIDATES = 6  # programs listed when a name matches several


def _program_kind(row: Row) -> str:
    """MAJOR, MINOR, SPECIALIZATION, OPTION...: the calendar's credential type, else read from the title."""
    if row.credential_type:
        return row.credential_type.strip().upper()
    words = f"{row.title or ''} {row.code or ''}".lower()
    return next((kind.upper() for kind in ("specialization", "minor", "option", "major") if kind in words), "OTHER")


def _name_words(words: list[str]) -> str:
    """The words that name a program: no filler, except a connective between two words of the name."""
    named = [word not in _FILLER and not _YEAR.fullmatch(word) for word in words]
    kept = [word for i, word in enumerate(words)
            if named[i] or (word in _CONNECTIVES and 0 < i < len(words) - 1 and named[i - 1] and named[i + 1])]
    return " ".join(re.sub(r"[^a-z0-9]+", " ", " ".join(kept)).split())


def _program_mentions(mention: str) -> list[_Mention]:
    """The programs a mention names, each with the names to look it up by.

    An acronym counts in capitals that stand alone, or in any case when it is all the mention says ("cs", "I'm in
    se"). Each acronym is one program, looked for in each field it stands for in turn (ECE: Electrical, then Computer
    Engineering). With one acronym, the other words, kept whole ("CS Business Specialization"), name the program
    within its field. With several ("CS major, STAT minor") nothing says which acronym a word belongs to, so each
    acronym is its field alone. A mention without an acronym is one program named by its words.
    """
    spelled = mention.replace("\u2019", "'")
    acronyms: list[str] = []
    words: list[str] = []
    for token in _WORD.finditer(spelled):
        if token.group() in _PROGRAM_ACRONYMS and not _CATALOG_NUMBER.match(spelled, token.end()):
            acronyms.append(token.group())
        else:
            words.append(token.group().lower())
    rest = _name_words(words)
    if not acronyms and rest.upper() in _PROGRAM_ACRONYMS:
        acronyms, rest = [rest.upper()], ""
    if not acronyms:
        return [(_ProgramName(rest, None),)] if rest else []
    distinct = list(dict.fromkeys(acronyms))
    if len(distinct) > 1:
        rest = ""
    return [tuple(_ProgramName(rest, field.lower()) if rest else _ProgramName(field.lower(), None)
                  for field in _PROGRAM_ACRONYMS[acronym])
            for acronym in distinct]


def _field_alone(name: _ProgramName) -> _ProgramName:
    """`name` without the words beside its acronym: the whole field of study."""
    return _ProgramName(name.field, None) if name.field else name


def _search_programs(name: _ProgramName, limit: int) -> list[Row]:
    """The programs `name` matches, best first."""
    with engine.connect() as conn:
        return conn.execute(_PROGRAM_SEARCH, {"name": name.words, "field": name.field, "words": f"% {name.words} %",
                                              "default_plan": _DEFAULT_PLAN.get(name.words), "limit": limit}).fetchall()


def _rank(row: Row) -> tuple[bool, ...]:
    """What makes one program the better match. Only a match on the field of study or the title name ranks: words
    of a title or a code ("Computer Science (BMath)" in H- and JH-Computer Science (BMath)) never make one program
    better than another, and rank as () so that _clear_pick never picks on them."""
    if not (row.field_named or row.title_named):
        return ()
    return row.field_named, row.title_named, row.honours, not row.secondary, row.default_plan


class _ProgramMatch(NamedTuple):
    program: Row | None  # the one program a mention names
    # When it names no single program: the programs that tie as the best match, or the one program it matches
    # only by words of a title or a code, which the student has to confirm.
    candidates: tuple[Row, ...] = ()


def _clear_pick(rows: Sequence[Row]) -> _ProgramMatch:
    """The program `rows` (from _PROGRAM_SEARCH, best first) name: the best, when it matched on its field of study
    or its title name and no other ties with it on _rank. Otherwise every program that ties with the best, even a
    single one: a match on words alone ("Life Sciences" in "Life Sciences Option") is never picked."""
    best = tuple(takewhile(lambda row: _rank(row) == _rank(rows[0]), rows))
    return _ProgramMatch(best[0]) if len(best) == 1 and _rank(best[0]) else _ProgramMatch(None, best)


def _one_of(rows: Sequence[Row]) -> _ProgramMatch:
    return _ProgramMatch(rows[0]) if len(rows) == 1 else _ProgramMatch(None, tuple(rows))


def _best_program(name: _ProgramName) -> _ProgramMatch:
    return _clear_pick(_search_programs(name, limit=_CANDIDATES))


def _first_match(mention: _Mention) -> _ProgramMatch:
    """The match of the first of a mention's names that matches any program."""
    for name in mention:
        match = _best_program(name)
        if match.program is not None or match.candidates:
            return match
    return _ProgramMatch(None)


def _match_mentions(mentions: Sequence[_Mention]) -> _ProgramMatch:
    """The one program `mentions` name, when every program they may mean is that one and a mention picks it: an
    unsure mention alone is never enough. Otherwise every program any of them may mean, mention by mention: an
    unsure mention brings all the programs it ties between."""
    matches = [_first_match(mention) for mention in mentions]
    meant: dict[str, Row] = {}
    for match in matches:
        for row in (match.program,) if match.program is not None else match.candidates:
            meant.setdefault(row.program_id, row)
    rows = tuple(meant.values())
    if len(rows) == 1 and any(match.program is not None for match in matches):
        return _ProgramMatch(rows[0])
    return _ProgramMatch(None, rows)


def _match_program(given: str) -> _ProgramMatch:
    """The program `given` names: its pid, id, code or title, else by the names in it."""
    with engine.connect() as conn:
        exact = conn.execute(_PROGRAM_ROW, {"given": given.strip()}).fetchone()
        titled = [] if exact else conn.execute(_PROGRAMS_TITLED, {"given": given.strip(), "limit": _CANDIDATES}).fetchall()
    if exact is not None:
        return _ProgramMatch(exact)
    if titled:
        return _one_of(titled)
    return _match_mentions(_program_mentions(given))


def _listed(rows: Iterable[Row]) -> str:
    return "; ".join(f"{row.title} ({row.code}), pid {row.pid or row.program_id}" for row in rows)


def _find_program(given: str) -> Row:
    """The one program `given` names; a ToolException saying none or several match otherwise."""
    match = _match_program(given)
    if match.program is not None:
        return match.program
    if not match.candidates:
        raise ToolException(f"No program matches {given!r}. Use resolve_program_identifier first.")
    if len(match.candidates) == 1:
        raise ToolException(f"{given!r} may mean {_listed(match.candidates)}. Ask the student whether that is their "
                            "program, then call again with its pid.")
    raise ToolException(f"{given!r} matches several programs: {_listed(match.candidates)}. Ask the student which "
                        "one they mean, then call again with its pid.")


_RESOLVED = 8  # programs resolve_program_identifier lists


@course_tool
def resolve_program_identifier(query: str) -> str:
    """Turn a student's mention of their program ("I'm in CS", "AFM", "honours physics") into program ids, best first. Call this before any other program tool. Returns a JSON array of {pid, code, title, faculty, catalog_activation_date, kind}."""
    per_mention: list[list[Row]] = []
    for mention in _program_mentions(query):
        # The program the words beside an acronym name, then the rest of its field.
        rows: dict[str, Row] = {}
        for name in dict.fromkeys(wider for named in mention for wider in (named, _field_alone(named))):
            for row in _search_programs(name, limit=_RESOLVED):
                rows.setdefault(row.program_id, row)
        per_mention.append(list(rows.values()))
    # The programs of each mention in turn, so a second program's major is not pushed out by the first one's minors.
    found: dict[str, Row] = {}
    for row in chain.from_iterable(zip_longest(*per_mention)):
        if row is not None:
            found.setdefault(row.program_id, row)
    return json.dumps([
        {"pid": row.pid or row.program_id, "code": row.code, "title": row.title, "faculty": row.faculty,
         "catalog_activation_date": row.catalog_activation_date.isoformat() if row.catalog_activation_date else None,
         "kind": _program_kind(row)}
        for row in list(found.values())[:_RESOLVED]
    ], ensure_ascii=False)


@course_tool
def get_program_details(program_code: str) -> str:
    """A program's requirement groups with their courses, and its co-op study/work sequences. Input: a program code or id from resolve_program_identifier."""
    prog = _find_program(program_code)
    # programs.is_coop is a text column holding 'true' / 'false'.
    is_coop = str(prog.is_coop or "").strip().lower() == "true"
    lines = [f"## {prog.title} ({prog.code})", f"pid: {prog.pid or prog.program_id}", f"Faculty: {prog.faculty}",
             f"Co-op: {'Yes' if is_coop else 'No'}\n"]
    with engine.connect() as conn:
        groups = conn.execute(text(
            "SELECT id, label, selection_type, selection_n FROM requirement_groups WHERE program_id = :pid ORDER BY order_index"
        ), {"pid": prog.program_id}).fetchall()
        if groups:
            lines.append("### Course Requirements")
        for group in groups:
            lines.append(f"**{group.label}** ({group.selection_type}{f' {group.selection_n}' if group.selection_n else ''}):")
            courses = conn.execute(text(
                "SELECT subject, catalog_number, title FROM requirement_courses WHERE group_id = :gid"
            ), {"gid": group.id}).fetchall()
            lines += [f"- {c.subject} {c.catalog_number}: {c.title}" for c in courses]
            lines.append("")
        if is_coop:
            steps = conn.execute(text(
                "SELECT sequence_number, season, code FROM study_work_sequences WHERE program_id = :pid"
                " ORDER BY sequence_number, position_index"
            ), {"pid": prog.program_id}).fetchall()
            sequences: dict[int, list[str]] = {}
            for step in steps:
                sequences.setdefault(step.sequence_number, []).append(f"{step.season}({step.code})")
            if sequences:
                lines.append("### Co-op Study/Work Sequence")
                lines += [f"Sequence {number}: {' -> '.join(seq)}" for number, seq in sequences.items()]
    return "\n".join(lines)


def _program_summary(prog: Row) -> dict[str, Any]:
    return {"pid": prog.pid or prog.program_id, "code": prog.code, "title": prog.title, "faculty": prog.faculty,
            "is_coop": str(prog.is_coop or "").strip().lower() == "true"}


def _requirement_lists(program_id: str) -> list[dict[str, Any]]:
    with engine.connect() as conn:
        groups = conn.execute(text("""
            SELECT id, label, selection_type, selection_n FROM requirement_groups
            WHERE program_id = :pid ORDER BY order_index, id
        """), {"pid": program_id}).fetchall()
        courses = conn.execute(text("""
            SELECT group_id, subject, catalog_number, title, units FROM requirement_courses
            WHERE group_id = ANY(:ids) ORDER BY subject, catalog_number
        """), {"ids": [g.id for g in groups]}).fetchall() if groups else []
    by_group: dict[int, list[dict[str, Any]]] = {}
    for c in courses:
        by_group.setdefault(c.group_id, []).append(
            {"course_id": f"{c.subject} {c.catalog_number}", "title": c.title, "units": c.units})
    return [{"label": g.label, "selection_type": g.selection_type, "selection_n": g.selection_n,
             "courses": by_group.get(g.id, [])} for g in groups]


@course_tool
def get_program_requirements(program_pid: str) -> str:
    """A program's requirement groups and the courses in each, as JSON. Input: a pid from resolve_program_identifier."""
    prog = _find_program(program_pid)
    groups = _requirement_lists(prog.program_id)
    return json.dumps({"program": _program_summary(prog), "groups": groups,
                       "course_count": sum(len(g["courses"]) for g in groups)}, ensure_ascii=False)


@course_tool
def get_program_progress(program_pid: str, completed_courses: str) -> str:
    """What remains of a program's requirements, given the courses a student has completed. Args: program_pid (from resolve_program_identifier), completed_courses ("CS 135, MATH 135, ...")."""
    prog = _find_program(program_pid)
    completed = {f"{s} {n}" for s, n in re.findall(r"\b([A-Z]{2,8})\s*(\d{3}[A-Z]{0,2})\b", completed_courses.upper())}
    remaining = []
    for group in _requirement_lists(prog.program_id):
        left = [c["course_id"] for c in group["courses"] if c["course_id"] not in completed]
        remaining.append({"label": group["label"], "selection_type": group["selection_type"],
                          "selection_n": group["selection_n"], "remaining_courses": left})
    return json.dumps({
        "program": _program_summary(prog),
        "completed": sorted(completed),
        "remaining": remaining,
        "remaining_course_count": sum(len(g["remaining_courses"]) for g in remaining),
    }, ensure_ascii=False)


Sequences = dict[int, list[tuple[str, str]]]  # sequence number -> [(season, code), ...] in calendar order


def _coop_from_html(html: str) -> tuple[list[tuple[str, str]], Sequences]:
    """The legend table (key, description) and the sequence grid of a program's co-op HTML."""
    legend: list[tuple[str, str]] = []
    sequences: Sequences = {}
    for table in BeautifulSoup(html, "html.parser").find_all("table"):
        rows = [[cell.get_text(" ", strip=True) for cell in row.find_all(["th", "td"])] for row in table.find_all("tr")]
        if not rows or not rows[0]:
            continue
        header = " ".join(rows[0]).lower()
        if "key" in header and "description" in header:
            legend += [(row[0], row[1]) for row in rows[1:] if len(row) >= 2 and row[0]]
        elif "sequence" in rows[0][0].lower():
            seasons = [cell[:1].upper() for cell in rows[0][1:]]
            for row in rows[1:]:
                number = re.search(r"\d+", row[0]) if row else None
                if number:
                    sequences[int(number.group())] = [(s, c) for s, c in zip(seasons, row[1:], strict=False) if c]
    return legend, sequences


def _coop_html_in(raw_json: str, program_id: str) -> str | None:
    """The co-op HTML in a program's stored calendar record; None when the record holds none."""
    try:
        raw = json.loads(raw_json)
    except json.JSONDecodeError:
        log.warning("programs.raw_json of %s is not JSON", program_id)
        return None
    if not isinstance(raw, dict):
        return None
    html = raw.get("coOperativeRequirementsUndergraduate") or raw.get("coOperativeWorkStudySequences")
    return html if isinstance(html, str) else None


def _coop_sequences(prog: Row) -> tuple[list[tuple[str, str]], Sequences]:
    """A program's co-op legend and sequences: the parsed tables, else its stored co-op HTML."""
    with engine.connect() as conn:
        legend = [(r.key, r.description) for r in conn.execute(text(
            "SELECT key, description FROM sequence_legend_entries WHERE program_id = :pid ORDER BY key"
        ), {"pid": prog.program_id})]
        steps = conn.execute(text("""
            SELECT sequence_number, season, code FROM study_work_sequences
            WHERE program_id = :pid ORDER BY sequence_number, position_index
        """), {"pid": prog.program_id}).fetchall()
    sequences: Sequences = {}
    for step in steps:
        sequences.setdefault(step.sequence_number, []).append((step.season, step.code))
    if sequences:
        return legend, sequences
    with engine.connect() as conn:
        stored = conn.execute(text("SELECT coop_html, raw_json FROM programs WHERE program_id = :pid"),
                              {"pid": prog.program_id}).one()
    html = stored.coop_html or (_coop_html_in(stored.raw_json, prog.program_id) if stored.raw_json else None)
    if not html:
        return legend, {}
    parsed_legend, parsed = _coop_from_html(html)
    return legend or parsed_legend, parsed


def _render_coop(title: str, legend: list[tuple[str, str]], sequences: Sequences, wanted: Iterable[int]) -> str:
    numbers = [n for n in wanted if n in sequences] or sorted(sequences)
    lines = [f"## Co-op sequences of {title}"]
    if legend:
        lines += ["Legend:", *[f"- {key}: {meaning}" for key, meaning in legend]]
    if not sequences:
        lines.append("No study/work sequence is stored for this program.")
    for number in numbers:
        lines.append(f"Sequence {number}: " + ", ".join(f"{season} {code}" for season, code in sequences[number]))
    return "\n".join(lines)


@course_tool
def get_program_coop_sequences(program_pid: str) -> str:
    """A program's co-op study/work sequences (which terms are school and which are work terms) and their legend. Input: a pid from resolve_program_identifier."""
    prog = _find_program(program_pid)
    legend, sequences = _coop_sequences(prog)
    return _render_coop(prog.title or prog.code or program_pid, legend, sequences, sorted(sequences))


# Whole words only: "what electives are offered" is not a co-op question.
_COOP_QUESTION = re.compile(
    r"\b(co-?op|work[- ]?terms?|wt\d*|study/work|sequences?|pd\s?\d+|professional development)\b", re.IGNORECASE
)


@course_tool
def program_tree_search(program_name: str, query: str, config: RunnableConfig) -> str:
    """Search a program's calendar page: admission, graduation, specializations, co-op rules and sequences. Args: program_name ("Computer Science" or a pid), query."""
    prog = _find_program(program_name)
    if _COOP_QUESTION.search(query):
        legend, sequences = _coop_sequences(prog)
        if sequences:
            wanted = [int(n) for n in re.findall(r"\bsequence\s*(\d+)", query, re.IGNORECASE)]
            return _render_coop(prog.title or prog.code, legend, sequences, wanted or sorted(sequences))
    page = _program_page(prog, query, config)
    return page if page is not None else f"No calendar page is stored for {prog.title} ({prog.code})."


def _program_page(prog: Row, query: str, config: RunnableConfig) -> str | None:
    """The parts of `prog`'s calendar page that answer `query`; None when its page is not stored."""
    return search_program(prog.pid or prog.program_id, f"{prog.title} ({prog.code})", query,
                          deadline=_deadline(config), config=config)


# ════════════════════════════════════════════════════════════════════
# Campus
# ════════════════════════════════════════════════════════════════════

@course_tool
def campus_commute_check(building_a: str, building_b: str) -> str:
    """Walking time between two campus buildings and whether it fits between classes. Input: building codes or rooms ("MC", "DC 1350")."""
    from coursematch.database.campus_graph import (
        extract_building,
        get_all_buildings,
        get_building_name,
        get_commute_time,
    )

    a = extract_building(building_a.strip().upper()) or building_a.strip().upper()
    b = extract_building(building_b.strip().upper()) or building_b.strip().upper()
    minutes = get_commute_time(a, b)
    if minutes is None:
        known = ", ".join(building["code"] for building in get_all_buildings()[:20])
        raise ToolException(f"No walking time is known between {a} and {b}. Known buildings include {known}.")
    if minutes <= 5:
        verdict = "a short walk, easy between classes"
    elif minutes <= 10:
        verdict = "manageable in a 10-minute break"
    elif minutes <= 15:
        verdict = "tight: a 10-minute break may not be enough"
    else:
        verdict = "long: hard between back-to-back classes"
    return f"{a} ({get_building_name(a)}) to {b} ({get_building_name(b)}): about {minutes:.1f} minutes walking, {verdict}."


_BUILDING_ALIASES = {"MCC": "MC", "MATH": "MC", "COMPUTER": "MC", "DAVIS": "DC", "CENTRE": "DC"}


@course_tool
def get_walking_time(from_building: str, to_building: str) -> str:
    """Walking time in seconds between two campus buildings, from the stored walking matrix. Input: building codes ("MC", "DC", "STC", "QNC")."""
    from coursematch.database.campus_graph import (
        BUILDING_NAMES,
        WALKING_TIMES_JSON_PATH,
    )

    source = _BUILDING_ALIASES.get(from_building.strip().upper(), from_building.strip().upper())
    target = _BUILDING_ALIASES.get(to_building.strip().upper(), to_building.strip().upper())
    matrix = json.loads(WALKING_TIMES_JSON_PATH.read_text(encoding="utf-8"))
    if source not in matrix or target not in matrix[source]:
        unknown = source if source not in matrix else target
        raise ToolException(f"Building code {unknown!r} is not in the walking matrix. Use a code such as MC, DC or QNC.")
    seconds = int(matrix[source][target])
    return (f"Walking from **{BUILDING_NAMES.get(source, source)} ({source})** to "
            f"**{BUILDING_NAMES.get(target, target)} ({target})** takes about **{seconds} s** "
            f"(**{seconds / 60:.1f} min**).")


# ════════════════════════════════════════════════════════════════════
# Calendar and regulations
# ════════════════════════════════════════════════════════════════════

_DATE_QUESTION = re.compile(r"\b(date|dates|deadline|deadlines|when|last day|drop|add|withdraw|exam period|"
                            r"start|starts|end|ends|holiday|reading week|break)\b", re.IGNORECASE)
_TERM_IN_WORDS = re.compile(r"\b(winter|spring|fall)\s+(20[0-9]{2})\b", re.IGNORECASE)
_SEASON_DIGITS = {"winter": "1", "spring": "5", "fall": "9"}
# Words of a date question that say nothing about which date is meant.
_DATE_FILLER = frozenset({"when", "what", "which", "is", "are", "the", "for", "date", "dates", "deadline", "deadlines",
                          "day", "last", "term", "this", "next", "important", "does", "and", "of", "to", "in", "a",
                          "winter", "spring", "fall", "can", "i", "my", "do", "there"})


def _calendar_dates(query: str, run_term: RunTerm) -> str:
    """Dated calendar entries of one term that match the question's keywords."""
    named = _TERM_IN_WORDS.search(query)
    code = f"{int(named.group(2)) - 1900}{_SEASON_DIGITS[named.group(1).lower()]}" if named else run_term.code
    keywords = [w for w in re.findall(r"[a-z]{3,}", query.lower()) if w not in _DATE_FILLER][:6]
    params: dict[str, Any] = {"term": code}
    matches = []
    for i, word in enumerate(keywords):
        params[f"kw_{i}"] = f"%{word}%"
        matches.append(f"(CASE WHEN title ILIKE :kw_{i} OR description ILIKE :kw_{i} OR category ILIKE :kw_{i}"
                       " THEN 1 ELSE 0 END)")
    score = " + ".join(matches) or "0"
    with engine.connect() as conn:
        rows = conn.execute(text(f"""
            SELECT * FROM (
                SELECT category, title, description, start_date, end_date, {score} AS score
                FROM important_dates
                WHERE term_code = :term AND (start_date IS NOT NULL OR end_date IS NOT NULL)
            ) dated
            WHERE score > 0 OR :no_keywords
            ORDER BY score DESC, start_date NULLS LAST
            LIMIT 10
        """), {**params, "no_keywords": not keywords}).fetchall()
    label = f"{term_label(code)} ({code})"
    if not rows:
        return (f"No dated calendar entry for {label} matched {', '.join(keywords) or 'the question'}. "
                "CourseMatch may not have that term's important dates.")
    lines = [f"## Important dates, {label}"]
    for r in rows:
        if r.start_date and r.end_date and r.end_date != r.start_date:
            when = f"{r.start_date.isoformat()} to {r.end_date.isoformat()}"
        else:
            when = (r.start_date or r.end_date).isoformat()
        lines.append(f"- **{r.title}**{f' ({r.category})' if r.category else ''}: {when}")
        if r.description:
            lines.append(retrieved("academic calendar", r.description, 300))
    return "\n".join(lines)


@course_tool
def search_academic_calendar(query: str, config: RunnableConfig, term: str | None = None) -> str:
    """Search the undergraduate calendar: important dates and deadlines of a term (add, drop, withdraw, exams, holidays), or program pages. Args: query ("last day to drop", "AFM graduation requirements"), term (optional; a season and year in the query also works)."""
    if _DATE_QUESTION.search(query):
        return _calendar_dates(query, _term(term, config))
    # The program the question names by acronym ("AFM graduation requirements"), else the question as a name.
    mentions = [tuple(dict.fromkeys(map(_field_alone, mention))) for mention in _program_mentions(query)]
    # Several mentions name one program together. One mention may go by several names, tried in turn until one
    # names a program with a page (ECE: Electrical, then Computer Engineering); a name it is unsure of ends the search.
    matches: Iterable[_ProgramMatch] = [_match_mentions(mentions)] if len(mentions) > 1 else (
        _best_program(name) for name in chain.from_iterable(mentions))
    for match in matches:
        if len(match.candidates) > 1:
            return (f"The question matches several programs: {_listed(match.candidates)}. For one program's rules, "
                    "call program_tree_search with its pid.")
        if match.candidates:
            return (f"The question may mean {_listed(match.candidates)}. Ask the student whether that is their "
                    "program; for its rules, call program_tree_search with its pid.")
        if match.program is not None and (page := _program_page(match.program, query, config)) is not None:
            return page
    return "No program page matched. For one program's rules, call program_tree_search with its name or pid."


@course_tool
def search_regulations(query: str) -> str:
    """Search UW's academic regulations by meaning (the 50% rule, academic standing, absences, appeals). Input: the question in words."""
    with engine.connect() as conn:
        rows = conn.execute(text("""
            SELECT r.title, r.pid, rs.heading, rs.content
            FROM regulation_sections rs JOIN regulations r ON r.id = rs.regulation_id
            WHERE rs.content_embedding IS NOT NULL
            ORDER BY rs.content_embedding <=> :vec
            LIMIT 5
        """), {"vec": str(list(_cached_embed(query)))}).fetchall()
    if not rows:
        return "No regulation matched."
    return "\n\n".join(
        f"### {r.title}{f' — {r.heading}' if r.heading else ''} (id {r.pid})\n" + retrieved("regulation", r.content, 800)
        for r in rows
    )


@course_tool
def get_regulation(identifier: str) -> str:
    """The full text of one academic regulation, by its id or title (e.g. "50% Rule")."""
    ident = identifier.strip()
    with engine.connect() as conn:
        found = conn.execute(text(
            "SELECT title, grouping_name, body_text FROM regulations WHERE pid = :id OR id = :id LIMIT 1"
        ), {"id": ident}).fetchone() or conn.execute(text(
            "SELECT title, grouping_name, body_text FROM regulations WHERE title ILIKE :title ORDER BY LENGTH(title) LIMIT 1"
        ), {"title": f"%{ident}%"}).fetchone()
    if found is None:
        return f"No regulation matches {identifier!r}. Try search_regulations."
    return f"## {found.title}\nGroup: {found.grouping_name or 'none'}\n" + retrieved("regulation", found.body_text, 6000)


# ════════════════════════════════════════════════════════════════════
# Schedule proposals
# ════════════════════════════════════════════════════════════════════

@course_tool
def propose_schedule_changes(changes: str) -> str:
    """Propose schedule changes the student can apply with one click. Call it when the student picks sections to add, or to suggest adds, removes or swaps.

    Input: a JSON array of objects, each with action ("add", "remove" or "swap"), course_id ("CS 136"), section_id (the section_id from a section search), reason, and old_section_id for a swap.
    Example: [{"action":"add","course_id":"CS 136","section_id":12345,"reason":"fits your mornings"}]
    Add a course's LEC with the TUT or LAB it needs, in the same call; a TST only when the student asks (Quest enrols students in test slots itself).
    Nothing changes until the student presses Apply: describe these as proposals, never as done."""
    try:
        data = json.loads(changes)
    except json.JSONDecodeError as exc:
        raise ToolException(f"`changes` is not valid JSON ({exc.msg} at character {exc.pos}). Send a JSON array of "
                            "objects with action, course_id, section_id and reason.") from None
    items = data if isinstance(data, list) else [data]
    usable = sum(1 for item in items if isinstance(item, dict) and item.get("action") and item.get("course_id"))
    if not usable:
        raise ToolException("No change in `changes` has both an action and a course_id.")
    # This reply is also the snippet the chat shows the student under the answer.
    return (f"Recorded {usable} schedule change(s) as proposals. Nothing on the schedule changes until the "
            "student presses Apply.")


ALL_TOOLS: list[BaseTool] = [
    vector_course_search,
    search_course_reviews,
    sql_course_lookup,
    sql_uwflow_course_reviews,
    sql_schedule_search,
    sql_quest_sections_for_course,
    sql_exam_schedule_search,
    live_api_lookup,
    live_exam_api_lookup,
    professor_lookup,
    sql_uwflow_prof_reviews,
    breadth_category_search,
    course_offering_pattern,
    prerequisite_path_search,
    outline_tree_search,
    program_tree_search,
    campus_commute_check,
    get_walking_time,
    propose_schedule_changes,
    search_academic_calendar,
    get_program_details,
    resolve_program_identifier,
    get_program_requirements,
    get_program_progress,
    get_program_coop_sequences,
    find_breadth_course_offered,
    search_regulations,
    get_regulation,
    get_course_outline,
    search_outline_policies,
    get_future_offerings,
]
