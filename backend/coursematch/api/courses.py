"""Course routes: suggest, search, one course, its detail page, its sections, seats and professors.

Sections and seats are served from the `sections` table, refreshed from UW
first when they are too old:

- `term` is checked on every route that takes it (coursematch.domain.terms): a
  malformed or unknown code is a 400, and no code means the default term.
- A term that is not active is read only: what is stored for it is served and
  UW is never asked (B-25).
- In an active term, sections UW produced within the freshness window
  (settings.staleness_threshold_seconds) are served as they are. Older ones,
  or none, are refreshed first: UW is asked for the listing's own classes in
  that one term (never another term, B-07; never a cross-listed sibling's
  classes, B-28) within one time budget per request (B-08). Every class goes
  through the shared parser and upsert, stamped with when UW produced the
  answer (B-02, B-49), and the listing's classes UW no longer lists are marked
  removed (B-31). One refresh per listing and term runs at a time in a
  process; requests that arrive meanwhile wait for it (B-27).
- Every answer names its term and its status: `current` (UW's answer from
  within the window), `stale` (UW could not be asked or did not answer, or its
  answer could not be stored: the stored sections are served as they are) or
  `read_only` (an inactive term). `data_age_seconds` and `last_refreshed` say
  when UW produced the oldest section served.
- A course with no sections in a term gets an empty list, `current` once UW
  has said so.
"""

import logging
import re
import threading
from collections.abc import Callable, Hashable, Mapping, Sequence
from concurrent.futures import Future
from dataclasses import dataclass
from datetime import UTC, datetime
from enum import Enum, StrEnum
from typing import Annotated, Any, Generic, Literal, TypeVar

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel
from sqlalchemy import text
from sqlalchemy.engine import Connection, RowMapping
from sqlalchemy.exc import OperationalError

from coursematch.api.professors import five_point, rmp_score, rmp_would_take_again
from coursematch.api.uw_api_pool import (
    Deadline,
    UwStatus,
    get_class_schedule,
    get_schedule_by_course,
)
from coursematch.config.settings import settings
from coursematch.database.campus_graph import extract_building, get_building_name
from coursematch.database.connection import engine
from coursematch.domain.days import format_days, parse_day_pattern
from coursematch.domain.section_parser import (
    build_section_upsert_sql,
    section_upsert_params,
)
from coursematch.domain.sections import (
    SectionParseError,
    SectionRow,
    mark_removed,
    parse_class_schedule,
    section_is_closed,
    upsert_sections,
)
from coursematch.domain.terms import (
    NoDefaultTerm,
    ResolvedTerm,
    UnknownTerm,
    resolve_term,
)

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/courses", tags=["courses"])

# How long UW's answer about a course's sections is served without asking again.
FRESH_FOR_SECONDS = settings.staleness_threshold_seconds
# What one request may spend waiting for UW, every upstream call included.
UPSTREAM_BUDGET_SECONDS = 4.0


# ── Response schemas ───────────────────────────────────────────────
# Fields added since the recorded production responses (tests/fixtures/api)
# have defaults, so those responses still fit; this API always sets them.

class SectionsStatus(StrEnum):
    CURRENT = "current"
    STALE = "stale"
    READ_ONLY = "read_only"


class MeetingResponse(BaseModel):
    """One weekly pattern or one-off session of a class, as UW lists it."""

    day_pattern: str | None  # canonical days, Monday first: "TTh"
    start_time: str | None  # HH:MM
    end_time: str | None
    date_start: str | None  # YYYY-MM-DD; equal to date_end for a one-off session
    date_end: str | None
    location: str | None


class SectionResponse(BaseModel):
    id: int = 0  # the class number
    course_id: str
    section_code: str | None = None
    component: str | None = None  # LEC, TUT, TST, LAB...; null when unknown
    professor: str | None = None
    day_pattern: str | None = None  # the main meeting's days, canonical
    start_time: str | None = None
    end_time: str | None = None
    location: str | None = None
    seats_current: int = 0
    seats_capacity: int = 0
    is_closed: bool = False
    building: str | None = None
    building_name: str | None = None
    date_start: str | None = None
    date_end: str | None = None
    term: str | None = None
    section_number: int | None = None
    # Every meeting; null for a section stored before meetings were recorded,
    # whose main meeting is only in the fields above.
    meetings: list[MeetingResponse] | None = None


class CourseResponse(BaseModel):
    course_id: str
    title: str | None = None
    description: str | None = None
    credits: float | None = None
    faculty: str | None = None
    prerequisites: str | None = None
    antirequisites: str | None = None
    corequisites: str | None = None
    breadth_category: str | None = None
    # Ratings on 5-point scale
    rating_liked: float | None = None
    rating_easy: float | None = None
    rating_useful: float | None = None
    review_count: int = 0
    sections: list[SectionResponse] = []


class CourseSearchResult(BaseModel):
    results: list[CourseResponse]
    total: int


class CourseSuggestion(BaseModel):
    course_id: str
    title: str | None = None
    faculty: str | None = None
    credits: float | None = None


class ProfessorResponse(BaseModel):
    id: int = 0
    name: str
    rating_liked: float | None = None
    rating_clear: float | None = None
    rating_engaging: float | None = None
    uwflow_count: int = 0
    rmp_rating: float | None = None
    rmp_difficulty: float | None = None
    rmp_would_take_again: float | None = None
    courses: list[str] = []


class SeatInfo(BaseModel):
    class_number: int
    enrolled: int = 0
    capacity: int = 0
    # UW publishes no waitlist numbers, so these are always null.
    waitlist: int | None = None
    waitlist_capacity: int | None = None
    is_closed: bool = False


class SeatsResponse(BaseModel):
    course_id: str
    sections: list[SeatInfo] = []
    source: Literal["live", "db"] = "db"  # "live" exactly when status is "current"
    data_age_seconds: float | None = None
    last_refreshed: str | None = None
    term: str | None = None
    status: SectionsStatus | None = None


class SectionsListResponse(BaseModel):
    sections: list[SectionResponse] = []
    data_age_seconds: float | None = None  # seconds since UW produced the oldest section served
    last_refreshed: str | None = None  # when it did (ISO 8601); both null without sections
    term: str | None = None
    status: SectionsStatus | None = None


class ReviewResponse(BaseModel):
    id: int
    professor_name: str | None = None
    course_comment: str | None = None
    prof_comment: str | None = None
    course_easy: int | None = None
    course_useful: int | None = None
    liked: int | None = None
    prof_clear: int | None = None
    prof_engaging: int | None = None
    created_at: str | None = None


class CourseDetailResponse(BaseModel):
    """Full course detail for the detail page."""

    course: CourseResponse
    professors: list[ProfessorResponse] = []
    reviews: list[ReviewResponse] = []
    related_courses: list[CourseResponse] = []
    sections: list[SectionResponse] = []
    term: str | None = None
    sections_status: SectionsStatus | None = None


# ── The term of a request ──────────────────────────────────────────

def requested_term(
    term: Annotated[str | None, Query(
        description="Term code 1YYT: the year minus 1900, then 1 (Winter), 5 (Spring) or 9 (Fall). "
                    "The default term when left out; 400 when it names no term this app offers.",
    )] = None,
) -> ResolvedTerm:
    """The `term` query parameter, checked against supported_terms."""
    try:
        return resolve_term(term)
    except UnknownTerm as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, detail=f"Unknown term: {exc}") from exc
    except NoDefaultTerm as exc:
        log.error("No term was asked for and none can be the default: %s", exc)
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, detail="No default term is set up") from exc


TermParam = Annotated[ResolvedTerm, Depends(requested_term)]


# ── Small helpers ──────────────────────────────────────────────────

# "biol130" -> "BIOL 130", "math239a" -> "MATH 239A"
_NOSPACE_RE = re.compile(r"^([A-Za-z]{2,6})(\d{3}[A-Za-z]?)$")
_COMPONENT_RE = re.compile(r"[A-Z]+")


def _normalize_query(q: str) -> str:
    """Insert the space between subject and number when it is missing."""
    stripped = q.strip()
    match = _NOSPACE_RE.match(stripped)
    if match:
        return f"{match.group(1).upper()} {match.group(2).upper()}"
    return stripped


def _listing(course_id: str) -> str:
    """'  cs   135 ' -> 'CS 135', the form course ids are stored in."""
    return " ".join(course_id.upper().split())


def _row_to_course(r: Any, sections: list[SectionResponse] | None = None) -> CourseResponse:
    return CourseResponse(
        course_id=r.course_id,
        title=r.title,
        description=r.description,
        credits=r.credits,
        faculty=r.subject_code,
        prerequisites=r.prereqs_text,
        antirequisites=r.antireqs_text,
        corequisites=r.coreqs_text,
        breadth_category=r.breadth_category,
        rating_liked=five_point(r.rating_liked),
        rating_easy=five_point(r.rating_easy),
        rating_useful=five_point(r.rating_useful),
        review_count=r.filled_count or 0,
        sections=sections or [],
    )


def _course_professor(r: Any, course_id: str) -> ProfessorResponse:
    return ProfessorResponse(
        id=r.id,
        name=r.name,
        rating_liked=five_point(r.rating_liked),
        rating_clear=five_point(r.rating_clear),
        rating_engaging=five_point(r.rating_engaging),
        uwflow_count=r.filled_count or 0,
        rmp_rating=rmp_score(r.rmp_rating, r.rmp_num_ratings),
        rmp_difficulty=rmp_score(r.rmp_difficulty, r.rmp_num_ratings),
        rmp_would_take_again=rmp_would_take_again(r.rmp_would_take_again, r.rmp_num_ratings),
        courses=[course_id],
    )


def _clean_instructor(raw: str | None) -> str:
    """Deduplicate repeated names, replace 'To be Announced' with TBA."""
    if not raw or raw.strip() == "":
        return "TBA"
    cleaned = re.sub(r"To be Announced", "", raw, flags=re.IGNORECASE).strip()
    cleaned = re.sub(r"^[,\s]+|[,\s]+$", "", cleaned)
    if not cleaned:
        return "TBA"
    parts = [p.strip() for p in cleaned.split(",") if p.strip()]
    deduped = []
    for part in parts:
        words = part.split()
        for nw in range(2, min(5, len(words) // 2 + 1)):
            candidate = " ".join(words[:nw])
            if re.match(r"^(" + re.escape(candidate) + r"[\s]*)+$", part):
                part = candidate
                break
        if part not in deduped:
            deduped.append(part)
    return ", ".join(deduped) if deduped else "TBA"


# A time or a date as the API serves it, from the value PostgreSQL returns, or
# from the text SQLite returns to the hotfix tests' table.
def _hh_mm(value: object) -> str | None:
    return None if value is None else str(value)[:5]


def _iso_date(value: object) -> str | None:
    return None if value is None else str(value)


def _component(stored: str | None, section_code: str | None) -> str | None:
    """The stored component; for rows written before it had a column, the word that starts the code.

    A code such as "1" or "101" (Winter 2027 rows from the old sync) names no component.
    """
    if stored:
        return stored
    first = (section_code or "").split(" ", 1)[0]
    return first if _COMPONENT_RE.fullmatch(first) else None


def _canonical_days(stored: str | None) -> str | None:
    """Days in the one canonical form ("TR" and "TuTh" become "TTh"); None when no day is readable."""
    return format_days(parse_day_pattern(stored)) or None


def _section_response(row: Mapping[str, Any]) -> SectionResponse:
    """One section as the API returns it, from a stored row or a parsed UW class (SectionRow.columns())."""
    capacity = row["enrollment_capacity"] or 0
    enrolled = row["enrollment_total"] or 0
    building = extract_building(row["room"])
    meetings = row["meetings"]
    return SectionResponse(
        id=row["class_number"],
        course_id=row["course_id"],
        term=row["term_code"],
        section_code=row["section_code"],
        component=_component(row["component"], row["section_code"]),
        section_number=row["section_number"],
        professor=_clean_instructor(row["instructor"]),
        day_pattern=_canonical_days(row["time_days"]),
        start_time=_hh_mm(row["time_start"]),
        end_time=_hh_mm(row["time_end"]),
        location=row["room"] or "TBA",
        seats_current=enrolled,
        seats_capacity=capacity,
        is_closed=section_is_closed(capacity, enrolled),
        building=building,
        building_name=get_building_name(building) if building else None,
        date_start=_iso_date(row["date_start"]),
        date_end=_iso_date(row["date_end"]),
        meetings=None if meetings is None else [MeetingResponse(**meeting) for meeting in meetings],
    )


# ── Stored sections ────────────────────────────────────────────────

def _get_db_sections(conn: Connection, listing: str, term_code: str) -> list[RowMapping]:
    """The stored sections of one listing in one term, the ones UW no longer lists left out."""
    return list(conn.execute(
        text("""
            SELECT class_number, course_id, term_code, section_code, component, section_number, meetings,
                   time_days, time_start, time_end, date_start, date_end, instructor, room,
                   enrollment_capacity, enrollment_total, last_updated
            FROM sections
            WHERE course_id = :listing AND term_code = :term AND removed_at IS NULL
            ORDER BY section_code, class_number
        """),
        {"listing": listing, "term": term_code},
    ).mappings())


def _produced_at(rows: Sequence[Mapping[str, Any]]) -> datetime | None:
    """When UW produced the oldest of `rows`; None without rows, or when one has no time."""
    times = [row["last_updated"] for row in rows]
    if not times or any(produced is None for produced in times):
        return None
    return min(times)


def _get_section_age(produced: datetime, now: datetime) -> float:
    """Seconds from `produced` to `now`; 0 for a time ahead of this process's clock."""
    return max(0.0, (now - produced).total_seconds())


def _is_current(rows: Sequence[Mapping[str, Any]]) -> bool:
    produced = _produced_at(rows)
    return produced is not None and _get_section_age(produced, datetime.now(UTC)) <= FRESH_FOR_SECONDS


def _in_catalogue(conn: Connection, listing: str) -> bool:
    """Whether the course is in the catalogue. UW is only asked about courses that are."""
    found = conn.execute(text("SELECT 1 FROM courses WHERE course_id = :listing"), {"listing": listing})
    return found.first() is not None


# ── Refreshing from UW ─────────────────────────────────────────────

class Refreshed(Enum):
    """What one refresh of a listing's sections came to."""

    STORED = "stored"  # UW listed classes, and they are written
    NONE_LISTED = "none_listed"  # UW lists no class of this listing in this term
    FAILED = "failed"  # UW could not be asked or did not answer, or the answer could not be written


def _parse_classes(classes: Sequence[object], listing: str, term_code: str) -> tuple[list[SectionRow], list[int]]:
    """The rows of the classes that parse, and the class number of every class UW listed.

    A class that does not parse is skipped with a warning, but its number is
    still listed, so it is never taken for a class UW stopped listing.
    """
    rows: dict[int, SectionRow] = {}
    listed: list[int] = []
    for item in classes:
        number = item.get("classNumber") if isinstance(item, dict) else None
        if isinstance(number, int) and not isinstance(number, bool):
            listed.append(number)
        try:
            row = parse_class_schedule(item, term_code, listing)
        except SectionParseError as exc:
            log.warning("On-demand refresh skipped a class of %s in %s: %s", listing, term_code, exc)
            continue
        rows[row.class_number] = row
    return list(rows.values()), listed


def refresh_course_sections(listing: str, term_code: str, *, deadline: Deadline | None = None) -> Refreshed:
    """Ask UW for the classes of `listing` (e.g. "CS 135") in `term_code`, and store them.

    The term must be active. UW's answer is filtered to the listing's own offer
    number, so a cross-listed sibling's classes are neither stored under this
    listing nor taken for removed. Rows are written with when UW produced the
    answer, also for an answer from the UW client's cache: a cross-listed
    sibling shares that answer, and the upsert never lets it overwrite a newer
    row. A write that gives up (a lock held past the lock timeout, a statement
    past the statement timeout) is rolled back and reported as FAILED.
    """
    subject, _, catalog = listing.partition(" ")
    result = get_class_schedule(subject, catalog, term_code, filter_offer=True, deadline=deadline)
    if result.status is UwStatus.NOT_FOUND:
        return Refreshed.NONE_LISTED
    if not result.ok:
        log.info("Sections of %s in %s not refreshed: UW %s (%s)", listing, term_code, result.status, result.detail)
        return Refreshed.FAILED
    rows, listed = _parse_classes(result.data or [], listing, term_code)
    if not listed:
        return Refreshed.NONE_LISTED
    try:
        with engine.begin() as conn:
            written = upsert_sections(conn, rows, fetched_at=result.fetched_at)
            removed = mark_removed(conn, term_code, listing, listed, fetched_at=result.fetched_at)
    except OperationalError as exc:
        log.warning("Sections of %s in %s fetched but not stored (%s); serving the stored ones",
                    listing, term_code, type(exc.orig).__name__)
        return Refreshed.FAILED
    log.info("Refreshed %s in %s: %d of %d classes written, %d marked removed",
             listing, term_code, written, len(listed), removed)
    return Refreshed.STORED


K = TypeVar("K", bound=Hashable)
T = TypeVar("T")


class SingleFlight(Generic[K, T]):
    """At most one call per key at a time; callers that arrive while it runs wait for its result.

    A waiting caller gets the result (or the exception) of the call it joined,
    or None when it has waited `wait_s` without one. The lock is never held
    while a call runs.
    """

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._running: dict[K, Future[T]] = {}

    def run(self, key: K, call: Callable[[], T], *, wait_s: float) -> T | None:
        with self._lock:
            flight = self._running.get(key)
            leads = flight is None
            if flight is None:
                flight = self._running[key] = Future()
        if not leads:
            try:
                return flight.result(timeout=wait_s)
            except TimeoutError:
                return None
        # Each flight is resolved before it is unregistered, so a caller arriving
        # in between joins the finished flight instead of starting a second call.
        try:
            outcome = call()
        except BaseException as exc:
            # BaseException too: a flight left unresolved would hold every later caller for wait_s.
            flight.set_exception(exc)
            self._finish(key)
            raise
        flight.set_result(outcome)
        self._finish(key)
        return outcome

    def _finish(self, key: K) -> None:
        with self._lock:
            del self._running[key]


_refreshes: SingleFlight[tuple[str, str], Refreshed] = SingleFlight()


@dataclass(frozen=True)
class SectionsView:
    """The sections of one listing in one term, and what they are."""

    term: str
    status: SectionsStatus
    rows: Sequence[RowMapping]

    def sections(self) -> list[SectionResponse]:
        return [_section_response(row) for row in self.rows]

    def seats(self) -> list[SeatInfo]:
        return [
            SeatInfo(
                class_number=row["class_number"],
                enrolled=row["enrollment_total"] or 0,
                capacity=row["enrollment_capacity"] or 0,
                is_closed=section_is_closed(row["enrollment_capacity"] or 0, row["enrollment_total"] or 0),
            )
            for row in self.rows
        ]

    def freshness(self) -> tuple[float | None, str | None]:
        """(data_age_seconds, last_refreshed) of the oldest section; (None, None) without sections."""
        produced = _produced_at(self.rows)
        if produced is None:
            return None, None
        return round(_get_section_age(produced, datetime.now(UTC)), 1), produced.isoformat()


def load_sections(listing: str, term: ResolvedTerm, deadline: Deadline) -> SectionsView:
    """The sections of `listing` in `term`, refreshed from UW first when the stored ones are not current.

    `deadline` bounds the wait for UW, and the wait for a refresh another
    request already started. Nothing is ever taken from another term.
    """
    with engine.connect() as conn:
        stored = _get_db_sections(conn, listing, term.code)
        if not term.active:
            return SectionsView(term.code, SectionsStatus.READ_ONLY, stored)
        if _is_current(stored):
            return SectionsView(term.code, SectionsStatus.CURRENT, stored)
        in_catalogue = _in_catalogue(conn, listing)
    # The connection is back in the pool before UW is asked.
    if in_catalogue:
        outcome = _refreshes.run(
            (term.code, listing),
            lambda: refresh_course_sections(listing, term.code, deadline=deadline),
            wait_s=deadline.remaining(),
        )
    else:
        outcome = Refreshed.NONE_LISTED
    if outcome is Refreshed.STORED:
        with engine.connect() as conn:
            stored = _get_db_sections(conn, listing, term.code)
    if stored:
        current = _is_current(stored)
    else:
        current = outcome is Refreshed.NONE_LISTED
    return SectionsView(term.code, SectionsStatus.CURRENT if current else SectionsStatus.STALE, stored)


def _upstream_deadline() -> Deadline:
    return Deadline.after(UPSTREAM_BUDGET_SECONDS)


# ── Routes ─────────────────────────────────────────────────────────

_COURSE_COLUMNS = """
    c.course_id, c.title, c.description, c.credits,
    c.subject_code, c.breadth_category,
    c.prereqs_text, c.antireqs_text, c.coreqs_text,
    cr.rating_liked, cr.rating_easy, cr.rating_useful,
    cr.filled_count
"""


def _course_row(conn: Connection, listing: str) -> Any:
    row = conn.execute(
        text(f"""
            SELECT {_COURSE_COLUMNS}
            FROM courses c
            LEFT JOIN course_ratings cr ON cr.course_id = c.course_id
            WHERE c.course_id = :cid
        """),
        {"cid": listing},
    ).fetchone()
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"Course '{listing}' not found")
    return row


@router.get("/suggest", response_model=list[CourseSuggestion])
def suggest_courses(
    q: Annotated[str, Query(min_length=1, description="Prefix to match")] = "",
    limit: Annotated[int, Query(ge=1, le=20)] = 8,
) -> list[CourseSuggestion]:
    """Fast autocomplete — returns course_id + title only."""
    query = _normalize_query(q).upper()
    if not query:
        return []

    with engine.connect() as conn:
        rows = conn.execute(
            text("""
                SELECT course_id, title, subject_code, credits
                FROM courses
                WHERE (course_id ILIKE :q1 OR title ILIKE :q2)
                  AND course_id !~ '^\\d+$'
                ORDER BY
                  CASE WHEN course_id ILIKE :q1 THEN 0 ELSE 1 END,
                  course_id
                LIMIT :lim
            """),
            {"q1": f"{query}%", "q2": f"%{query}%", "lim": limit},
        ).fetchall()

    return [
        CourseSuggestion(course_id=r.course_id, title=r.title, faculty=r.subject_code, credits=r.credits)
        for r in rows
    ]


_SORTS = {
    "alpha": "c.title ASC NULLS LAST, c.course_id ASC",
    "code": "c.subject_code ASC, c.catalog_number ASC, c.course_id ASC",
    "alpha-desc": "c.title DESC NULLS LAST, c.course_id DESC",
    "rating": "cr.rating_liked DESC NULLS LAST, c.course_id ASC",
    "ease": "cr.rating_easy DESC NULLS LAST, c.course_id ASC",
    "useful": "cr.rating_useful DESC NULLS LAST, c.course_id ASC",
    "reviews": "cr.filled_count DESC NULLS LAST, c.course_id ASC",
}
_RATING_COLUMNS = {"liked": "cr.rating_liked", "easy": "cr.rating_easy", "useful": "cr.rating_useful"}


@router.get("/search", response_model=CourseSearchResult)
def search_courses(
    term: TermParam,
    q: Annotated[str, Query(description="Search query")] = "",
    faculty: Annotated[str | None, Query()] = None,
    breadth: Annotated[str | None, Query()] = None,
    professor: Annotated[str | None, Query(description="Filter by professor name")] = None,
    min_level: Annotated[int, Query(ge=0, description="Minimum course level (e.g. 200)")] = 0,
    min_rating: Annotated[float, Query(ge=0, le=5, description="Minimum rating (5-pt scale)")] = 0,
    rating_metric: Annotated[str, Query(
        description="Which rating to apply min_rating to: liked, easy, useful")] = "liked",
    sort_by: Annotated[str, Query(description="Sort: alpha, rating, ease, useful, reviews, code")] = "alpha",
    offered_term: Annotated[bool, Query(description="Only courses with sections in the term")] = False,
    limit: Annotated[int, Query(ge=1, le=100)] = 30,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> CourseSearchResult:
    """Search courses with pagination, server-side filtering, and sorting.

    `q` matches the course id or title as a substring, and the description by
    its words (the full-text search vector), so "cs" no longer matches every
    description that contains "physics".
    """
    q = _normalize_query(q) if q else q

    conditions = ["c.course_id !~ '^\\d+$'"]
    params: dict[str, Any] = {"lim": limit, "off": offset}
    if offered_term or professor:
        params["term"] = term.code

    if q:
        conditions.append(
            "(c.course_id ILIKE :q_like OR c.title ILIKE :q_like"
            " OR c.search_vector @@ plainto_tsquery('english', :q))"
        )
        params["q"] = q
        params["q_like"] = f"%{q}%"

    if faculty:
        conditions.append("c.subject_code ILIKE :fac")
        params["fac"] = f"{faculty}%"

    if breadth:
        conditions.append("c.breadth_category ILIKE :breadth")
        params["breadth"] = f"%{breadth}%"

    if min_level > 0:
        conditions.append(
            "CAST(NULLIF(regexp_replace(c.catalog_number, '[^0-9]', '', 'g'), '') AS INTEGER) >= :min_level"
        )
        params["min_level"] = min_level

    if min_rating > 0:
        column = _RATING_COLUMNS.get(rating_metric, _RATING_COLUMNS["liked"])
        conditions.append(f"{column} IS NOT NULL AND {column} >= :min_rating_01")
        params["min_rating_01"] = min_rating / 5.0

    if offered_term:
        conditions.append("""
            EXISTS (SELECT 1 FROM sections s
                    WHERE s.course_id = c.course_id AND s.term_code = :term AND s.removed_at IS NULL)
        """)

    if professor:
        conditions.append("""
            EXISTS (SELECT 1 FROM sections s
                    WHERE s.course_id = c.course_id AND s.term_code = :term AND s.removed_at IS NULL
                      AND s.instructor ILIKE :prof_q)
        """)
        params["prof_q"] = f"%{professor}%"

    where = " AND ".join(conditions)
    # With a query, courses whose id contains it come first.
    relevance = "CASE WHEN c.course_id ILIKE :q_like THEN 0 ELSE 1 END, " if q else ""
    order = relevance + _SORTS.get(sort_by, "c.course_id ASC")
    source = f"FROM courses c LEFT JOIN course_ratings cr ON cr.course_id = c.course_id WHERE {where}"

    with engine.connect() as conn:
        # One scan of `courses` gives both the page and the total.
        rows = conn.execute(
            text(f"SELECT {_COURSE_COLUMNS}, COUNT(*) OVER () AS total {source} ORDER BY {order} LIMIT :lim OFFSET :off"),
            params,
        ).fetchall()
        if rows:
            total = rows[0].total
        elif offset:
            # A page past the end has no row to carry the total.
            total = conn.execute(text(f"SELECT COUNT(*) {source}"), params).scalar_one()
        else:
            total = 0

    log.info("Course search: q=%r faculty=%r breadth=%r results=%d/%d", q, faculty, breadth, len(rows), total)
    return CourseSearchResult(results=[_row_to_course(r) for r in rows], total=total)


@router.get("/{course_id}", response_model=CourseResponse)
def get_course(course_id: str, term: TermParam) -> CourseResponse:
    """One course, with its sections in the term."""
    listing = _listing(course_id)
    with engine.connect() as conn:
        row = _course_row(conn, listing)
    view = load_sections(listing, term, _upstream_deadline())
    return _row_to_course(row, view.sections())


@router.get("/{course_id}/sections", response_model=SectionsListResponse)
def list_course_sections(course_id: str, term: TermParam) -> SectionsListResponse:
    """The course's sections in one term; an empty list when it has none there."""
    view = load_sections(_listing(course_id), term, _upstream_deadline())
    data_age, last_refreshed = view.freshness()
    return SectionsListResponse(
        sections=view.sections(),
        data_age_seconds=data_age,
        last_refreshed=last_refreshed,
        term=view.term,
        status=view.status,
    )


@router.get("/{course_id}/seats", response_model=SeatsResponse)
def get_course_seats(course_id: str, term: TermParam) -> SeatsResponse:
    """Seat counts of the course's sections in one term, as fresh as the sections."""
    listing = _listing(course_id)
    view = load_sections(listing, term, _upstream_deadline())
    data_age, last_refreshed = view.freshness()
    return SeatsResponse(
        course_id=listing,
        sections=view.seats(),
        source="live" if view.status is SectionsStatus.CURRENT else "db",
        data_age_seconds=data_age,
        last_refreshed=last_refreshed,
        term=view.term,
        status=view.status,
    )


@router.get("/{course_id}/professors", response_model=list[ProfessorResponse])
def get_course_professors(course_id: str) -> list[ProfessorResponse]:
    """Professors who teach a specific course, best rated first."""
    listing = _listing(course_id)
    with engine.connect() as conn:
        rows = conn.execute(
            text("""
                SELECT p.id, p.name, p.rating_liked, p.rating_clear, p.rating_engaging,
                       p.filled_count, p.rmp_rating, p.rmp_difficulty,
                       p.rmp_would_take_again, p.rmp_num_ratings
                FROM professors p
                JOIN course_professors cp ON cp.professor_id = p.id
                WHERE cp.course_id = :cid
                ORDER BY p.rating_liked DESC NULLS LAST
            """),
            {"cid": listing},
        ).fetchall()
    return [_course_professor(r, listing) for r in rows]


_LEADING_NUMBER_RE = re.compile(r"^[0-9]+")
# Related courses are within this many levels of the course (CS 341: CS 291 to CS 391).
_RELATED_LEVELS = 50


@router.get("/{course_id}/detail", response_model=CourseDetailResponse)
def get_course_detail(course_id: str, term: TermParam) -> CourseDetailResponse:
    """The course page: the course, its professors and reviews, related courses and its sections.

    Everything but the sections is in our own database, so it is served
    whatever UW does; the sections say whether they are current.
    """
    listing = _listing(course_id)
    subject, _, catalog = listing.partition(" ")
    level_match = _LEADING_NUMBER_RE.match(catalog)

    with engine.connect() as conn:
        row = _course_row(conn, listing)

        # From reviews, because course_professors is empty for many courses.
        prof_rows = conn.execute(
            text("""
                SELECT DISTINCT p.id, p.name, p.rating_liked, p.rating_clear, p.rating_engaging,
                       p.filled_count, p.rmp_rating, p.rmp_difficulty, p.rmp_would_take_again,
                       p.rmp_num_ratings
                FROM professors p
                JOIN reviews r ON r.professor_id = p.id::text
                WHERE r.course_id = :cid
                ORDER BY p.rating_liked DESC NULLS LAST
                LIMIT 20
            """),
            {"cid": listing},
        ).fetchall()

        rev_rows = conn.execute(
            text("""
                SELECT r.id, r.course_comment, r.prof_comment,
                       r.course_easy, r.course_useful, r.liked,
                       r.prof_clear, r.prof_engaging,
                       r.created_at,
                       p.name AS prof_name
                FROM reviews r
                LEFT JOIN professors p ON p.id::text = r.professor_id
                WHERE r.course_id = :cid
                  AND (r.course_comment IS NOT NULL OR r.prof_comment IS NOT NULL)
                ORDER BY r.created_at DESC NULLS LAST
                LIMIT 30
            """),
            {"cid": listing},
        ).fetchall()

        related_params: dict[str, Any] = {"subj": subject, "cid": listing}
        level_filter = ""
        closest_first = ""
        if level_match:
            level = int(level_match.group())
            level_filter = "AND CAST(substring(c.catalog_number FROM '^[0-9]+') AS INTEGER) BETWEEN :lo AND :hi"
            closest_first = "abs(CAST(substring(c.catalog_number FROM '^[0-9]+') AS INTEGER) - :level), "
            related_params.update(lo=level - _RELATED_LEVELS, hi=level + _RELATED_LEVELS, level=level)
        rel_rows = conn.execute(
            text(f"""
                SELECT {_COURSE_COLUMNS}
                FROM courses c
                LEFT JOIN course_ratings cr ON cr.course_id = c.course_id
                WHERE c.subject_code = :subj
                  AND c.course_id <> :cid
                  AND c.catalog_number ~ '^[0-9]+[A-Z]*$'
                  {level_filter}
                ORDER BY {closest_first}c.course_id
                LIMIT 8
            """),
            related_params,
        ).fetchall()

    view = load_sections(listing, term, _upstream_deadline())
    return CourseDetailResponse(
        course=_row_to_course(row),
        professors=[_course_professor(r, listing) for r in prof_rows],
        reviews=[
            ReviewResponse(
                id=r.id,
                professor_name=r.prof_name,
                course_comment=r.course_comment,
                prof_comment=r.prof_comment,
                course_easy=r.course_easy,
                course_useful=r.course_useful,
                liked=r.liked,
                prof_clear=r.prof_clear,
                prof_engaging=r.prof_engaging,
                created_at=str(r.created_at) if r.created_at else None,
            )
            for r in rev_rows
        ],
        related_courses=[_row_to_course(r) for r in rel_rows],
        sections=view.sections(),
        term=view.term,
        sections_status=view.status,
    )


# ── For other modules ──────────────────────────────────────────────

def _fetch_live_sections(course_id: str, term_override: str | None = None) -> list[SectionResponse]:
    """One term's sections of a course straight from UW, without writing.

    The schedule assistant's lookup (schedules.py) falls back to this when a
    class is not stored. It never looks in another term: a course with no
    classes in the term gives []. It returns every class under the course's UW
    id, a cross-listed sibling's included, filed under `course_id`, because
    that caller matches by class number. Without a term it uses the
    configured one (settings.term_code), which tests/hotfix relies on.
    """
    listing = _listing(course_id)
    subject, _, catalog = listing.partition(" ")
    if not subject or not catalog or " " in catalog:
        return []
    term = term_override or settings.term_code
    classes = get_schedule_by_course(subject, catalog, term)
    if not isinstance(classes, list):
        return []
    rows, _ = _parse_classes(classes, listing, term)
    return sorted((_section_response(row.columns()) for row in rows), key=lambda section: section.section_code or "")


def lookup_courses_by_ids(course_ids: list[str]) -> list[CourseResponse]:
    """The catalogue entries of several courses, for the chat endpoint's course cards."""
    if not course_ids:
        return []
    placeholders = ", ".join(f":c{i}" for i in range(len(course_ids)))
    params = {f"c{i}": _listing(cid) for i, cid in enumerate(course_ids)}

    with engine.connect() as conn:
        rows = conn.execute(
            text(f"""
                SELECT {_COURSE_COLUMNS}
                FROM courses c
                LEFT JOIN course_ratings cr ON cr.course_id = c.course_id
                WHERE c.course_id IN ({placeholders})
            """),
            params,
        ).fetchall()

    return [_row_to_course(r) for r in rows]


# ── The hotfix's refresh, for tests/hotfix only ────────────────────
# tests/hotfix/test_h5_on_demand_refresh.py and test_no_cross_term_sections.py,
# which stay as they are (owner's decision), call the three functions below by
# name. Nothing in the app calls them: the routes refresh through
# load_sections(). They write and read only the 16 columns `sections` had
# before migration set A, with the hotfix's statement, so they also run on
# those tests' SQLite table. Delete them with those two test modules.

def _read_db_sections(course_id: str, term_code: str) -> list[SectionResponse]:
    with engine.connect() as conn:
        rows = conn.execute(
            text("""
                SELECT class_number, course_id, term_code, section_code,
                       NULL AS component, NULL AS section_number, NULL AS meetings,
                       time_days, time_start, time_end, date_start, date_end, instructor, room,
                       enrollment_capacity, enrollment_total
                FROM sections
                WHERE course_id = :cid AND term_code = :tc
                ORDER BY section_code
            """),
            {"cid": course_id, "tc": term_code},
        ).fetchall()
    return [_section_response(row._mapping) for row in rows]


def _refresh_course_sections_inner(course_id: str, term_code: str) -> list[SectionResponse]:
    """The hotfix's refresh: every class under the course's UW id, written under `course_id`, then read back."""
    listing = _listing(course_id)
    subject, _, catalog = listing.partition(" ")
    classes = get_schedule_by_course(subject, catalog, term_code)
    if isinstance(classes, list) and classes:
        rows, _ = _parse_classes(classes, listing, term_code)
        if rows:
            # Class-number order, as in the bulk sync, so the two never deadlock on row locks.
            ordered = [row.columns() for row in sorted(rows, key=lambda row: row.class_number)]
            with engine.connect() as conn:
                conn.execute(text(build_section_upsert_sql(len(ordered))), section_upsert_params(ordered))
                conn.commit()
    return _read_db_sections(listing, term_code)


def get_course_sections(course_id: str, term: str | None = None) -> SectionsListResponse:
    """The hotfix's answer for a course with nothing stored: one term's sections, from UW."""
    return SectionsListResponse(sections=_fetch_live_sections(course_id, term_override=term))
