"""
Schedules, the watchlist and the schedule assistant: the API routes.

A schedule plans one term. Its rows in `user_schedule_courses` name a section
by class number (`section_id`) and course id, and keep a copy of the section's
code, instructor, days, times, room and seats taken when it was added. A
section can be added only if it exists in the schedule's term, by the add
route and by "Apply changes" alike, and both copy it the same way.

The schedule assistant proposes changes and never makes them; the student
applies them with "Apply changes". A turn (and, for a new conversation, its
thread) is stored once the model has answered, and the request's database
connection goes back to the pool while the model runs.

Every route answers 503 when the database gives up on a lock or a statement
(the API's SET LOCAL timeouts, coursematch/database/connection.py).
"""

import json
import logging
import re
import time
from collections import defaultdict
from collections.abc import Callable, Coroutine, Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import TYPE_CHECKING, Annotated, Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from psycopg2 import errors as pg_errors
from pydantic import BaseModel, Field
from sqlalchemy import func, select, text, update
from sqlalchemy.exc import OperationalError, SQLAlchemyError
from sqlalchemy.orm import Session

from coursematch.api import courses, usage
from coursematch.api.deps import get_current_user, get_db
from coursematch.api.uw_api_pool import Deadline
from coursematch.cache.redis_client import cache_delete, cache_get, cache_set
from coursematch.config.settings import settings
from coursematch.database.campus_graph import clock_minutes, get_schedule_commutes
from coursematch.database.models import AppUser, ChatMessage, ChatThread, UserSchedule
from coursematch.domain.days import in_week_order, parse_day_pattern
from coursematch.domain.sections import section_is_closed
from coursematch.domain.terms import (
    Term,
    UnknownTerm,
    all_terms,
    get_default_term,
    preferred_term,
    resolve_term,
)
from coursematch.rag import deadline as run_deadline
from coursematch.rag.deadline import (
    AGENT_ERROR_MESSAGE,
    AGENT_TIMEOUT_MESSAGE,
    AgentDeadlineExceeded,
    run_agent_with_deadline,
)

if TYPE_CHECKING:
    from coursematch.rag.tools import AgentContext

log = logging.getLogger(__name__)

CurrentUser = Annotated[AppUser, Depends(get_current_user)]
DbSession = Annotated[Session, Depends(get_db)]

DEFAULT_SCHEDULE_NAME = "My Schedule"
SCHEDULE_CACHE_TTL = 300  # seconds; only used when Redis is configured
MAX_WATCHLIST = 5  # watches per user and term
LOW_SEATS_SHARE = 0.9  # a watched section this full is "low"
MAX_CHANGES_PER_APPLY = 50
HISTORY_MESSAGES = 10  # earlier messages of a conversation the assistant is shown
HISTORY_SNIPPET_CHARS = 300

# The widths of the columns these values are stored in.
_SCHEDULE_NAME_CHARS = 200
_SCHEDULE_TERM_CHARS = 20
_WATCH_TERM_CHARS = 10
_COURSE_ID_CHARS = 20
_LOCATION_CHARS = 50  # user_schedule_courses.location; sections.room is twice as wide


# ── The database giving up ─────────────────────────────────────────
_DATABASE_GAVE_UP = (pg_errors.LockNotAvailable, pg_errors.QueryCanceled)
DATABASE_BUSY_DETAIL = {
    "error": "database_busy",
    "message": "The database is busy right now. Please try again in a moment.",
}
RETRY_AFTER_SECONDS = 5


def _database_gave_up(exc: SQLAlchemyError) -> bool:
    """A lock or statement timeout (SET LOCAL lock_timeout / statement_timeout), not a bug."""
    return isinstance(exc, OperationalError) and isinstance(exc.orig, _DATABASE_GAVE_UP)


class _DatabaseBusyRoute(APIRoute):
    """A route that answers 503 when the database gives up on a lock or a statement.

    The API's transactions run under SET LOCAL lock_timeout (5 s) and
    statement_timeout (15 s). When one expires, the transaction in progress is
    rolled back as get_db closes the session, and the student is told to try
    again rather than given a 500. A retried write meets what an earlier
    commit of the same request saved as a duplicate (409, or a refused change).
    """

    def get_route_handler(self) -> Callable[[Request], Coroutine[Any, Any, Response]]:
        handle = super().get_route_handler()

        async def handle_unless_the_database_gave_up(request: Request) -> Response:
            try:
                return await handle(request)
            except OperationalError as exc:
                if not _database_gave_up(exc):
                    raise
                log.warning("%s %s: the database gave up (%s); answered 503",
                            request.method, self.path, type(exc.orig).__name__)
                return JSONResponse(
                    status_code=503,
                    content={"detail": DATABASE_BUSY_DETAIL},
                    headers={"Retry-After": str(RETRY_AFTER_SECONDS)},
                )

        return handle_unless_the_database_gave_up


_BUSY_RESPONSE = {503: {"description": "The database gave up waiting for a lock or on a slow statement. "
                                       "Try again after Retry-After seconds."}}
schedule_router = APIRouter(
    prefix="/api/schedules", tags=["schedules"], route_class=_DatabaseBusyRoute, responses=_BUSY_RESPONSE,
)
watchlist_router = APIRouter(
    prefix="/api/watchlist", tags=["watchlist"], route_class=_DatabaseBusyRoute, responses=_BUSY_RESPONSE,
)


# ── Schemas ────────────────────────────────────────────────────────
class ScheduleCreate(BaseModel):
    name: str = Field(default=DEFAULT_SCHEDULE_NAME, max_length=_SCHEDULE_NAME_CHARS)
    term: str | None = Field(default=None, max_length=_SCHEDULE_TERM_CHARS)


class ScheduleUpdate(BaseModel):
    name: str | None = Field(default=None, max_length=_SCHEDULE_NAME_CHARS)
    term: str | None = Field(default=None, max_length=_SCHEDULE_TERM_CHARS)


class ScheduleCourseAdd(BaseModel):
    """The section to add. Everything stored about it is read from `sections` for the schedule's term."""

    section_id: int  # the class number
    course_id: str = Field(max_length=_COURSE_ID_CHARS)  # e.g. "CS 135"


class ScheduleSectionInfo(BaseModel):
    schedule_course_id: int
    section_id: int
    course_id: str
    course_title: str | None = None
    course_credits: float | None = None
    section_code: str | None = None
    professor: str | None = None
    day_pattern: str | None = None
    start_time: str | None = None
    end_time: str | None = None
    location: str | None = None
    seats_current: int = 0
    seats_capacity: int = 0
    date_start: str | None = None  # YYYY-MM-DD
    date_end: str | None = None    # YYYY-MM-DD


class CommuteInfo(BaseModel):
    from_course: str | None = None
    to_course: str | None = None
    from_bldg: str | None = None
    from_bldg_name: str | None = None
    to_bldg: str | None = None
    to_bldg_name: str | None = None
    minutes: float | None = None  # walking time; None when the pair of buildings is not known
    gap_minutes: int = 0
    day: str = ""
    warning: bool = False


class ScheduleResponse(BaseModel):
    id: int
    name: str
    term: str | None = None
    courses: list[ScheduleSectionInfo] = []
    # Credits of the courses on the schedule, each course once. Null when any of
    # them has no credits on record, because a partial sum is not the total.
    total_credits: float | None = 0.0
    conflicts: list[str] = []
    warnings: list[str] = []
    commutes: list[CommuteInfo] = []


class AddCourseResponse(BaseModel):
    added: bool
    warnings: list[str]


class Deleted(BaseModel):
    deleted: bool


class WatchlistAdd(BaseModel):
    section_id: int  # the class number
    course_id: str = Field(max_length=_COURSE_ID_CHARS)  # e.g. "CS 135"
    term_code: str | None = Field(default=None, max_length=_WATCH_TERM_CHARS)


class WatchlistAdded(BaseModel):
    added: bool


# "unknown": the section has no current data for the term (never synced, or UW no longer lists it).
WatchlistStatus = Literal["available", "low", "full", "unknown"]


class WatchlistItemResponse(BaseModel):
    id: int
    section_id: int
    course_id: str
    course_title: str | None = None
    section_code: str | None = None
    professor: str | None = None
    day_pattern: str | None = None
    start_time: str | None = None
    end_time: str | None = None
    location: str | None = None
    seats_current: int = 0
    seats_capacity: int = 0
    status: WatchlistStatus = "unknown"
    notify_enabled: bool = False
    last_notified_at: str | None = None


class AiAssistRequest(BaseModel):
    message: str
    schedule_names: list[str] = []  # all schedule names for context
    attachments: list[str] = []     # file context strings from uploaded files
    thread_id: int | None = None    # the conversation to continue; none starts a new one


class ScheduleChangeProposal(BaseModel):
    """A single proposed schedule change with full course details."""
    action: str  # "add", "remove", "swap"
    course_id: str
    course_title: str | None = None
    course_credits: float | None = None
    section_id: int | None = None
    section_code: str | None = None
    component: str | None = None
    professor: str | None = None
    day_pattern: str | None = None
    start_time: str | None = None
    end_time: str | None = None
    location: str | None = None
    seats_current: int = 0
    seats_capacity: int = 0
    old_section_id: int | None = None
    old_section_code: str | None = None
    old_professor: str | None = None
    old_day_pattern: str | None = None
    old_start_time: str | None = None
    old_end_time: str | None = None
    old_location: str | None = None
    reason: str | None = None


class AiAction(BaseModel):
    """Legacy mirror of a proposal for older clients."""
    type: str
    course_id: str | None = None
    section_id: int | None = None
    detail: str = ""


AssistantStatus = Literal["ok", "timeout", "error"]


class AiAssistResponse(BaseModel):
    response: str
    # "ok" when the model answered. "timeout" and "error" come with an apology
    # as `response`, no proposals, and the turn stored but not replayed to the model.
    status: AssistantStatus = "ok"
    actions: list[AiAction] = []
    proposed_changes: list[ScheduleChangeProposal] = []
    target_schedule_id: int | None = None
    target_schedule_name: str | None = None
    schedule: ScheduleResponse | None = None  # the schedule as it is; the assistant changes nothing
    thread_id: int | None = None
    is_locked: bool = False
    messages_remaining: int = -1


class ScheduleAiThreadSummary(BaseModel):
    id: int
    title: str | None = None
    schedule_id: int | None = None
    schedule_name: str | None = None
    created_at: str
    message_count: int
    is_locked: bool = False


class ScheduleAiMessage(BaseModel):
    id: int
    role: str  # "user" or "assistant"
    content: str
    created_at: str
    status: str  # how the turn ended: "ok", or "timeout" / "error" for a turn the model did not answer


class ScheduleAiMessages(BaseModel):
    thread_id: int
    title: str | None = None
    is_locked: bool
    messages_remaining: int
    messages: list[ScheduleAiMessage]


class ApplyChangesRequest(BaseModel):
    changes: list[ScheduleChangeProposal] = Field(max_length=MAX_CHANGES_PER_APPLY)


class AppliedChange(BaseModel):
    """What happened to one change, in request order. `error` and `code` only when it was not applied."""
    action: str
    course_id: str
    success: bool
    error: str | None = None  # a short sentence for the student
    code: str | None = None   # why, for clients and logs: see _ChangeRefused


class ApplyChangesResponse(BaseModel):
    applied: list[AppliedChange]
    schedule: ScheduleResponse


# ── Terms ──────────────────────────────────────────────────────────
def _unknown_term(term: str) -> HTTPException:
    return HTTPException(status_code=400, detail={
        "error": "unknown_term", "message": "That isn't a term this app offers.", "term": term,
    })


def _term_to_read(term: str | None, user: AppUser) -> str:
    """The term a list shows: the one asked for, finished terms included; else the user's preferred term."""
    if not term:
        return preferred_term(user.selected_term)
    try:
        return resolve_term(term).code
    except UnknownTerm:
        raise _unknown_term(term) from None


def _term_to_write(term: str) -> str:
    """A term a schedule can be created in or moved to: one the app offers that has not finished."""
    try:
        resolved = resolve_term(term)
    except UnknownTerm:
        raise _unknown_term(term) from None
    if not resolved.active:
        raise HTTPException(status_code=400, detail={
            "error": "term_inactive",
            "message": "That term has finished, so it can't be planned any more.",
            "term": resolved.code,
        })
    return resolved.code


def _schedule_term(sched: UserSchedule, user: AppUser) -> str:
    """The term a schedule plans: its own. A schedule saved without one takes the user's preferred term."""
    return sched.term or preferred_term(user.selected_term)


def _owned_schedule(db: Session, schedule_id: int, user: AppUser) -> UserSchedule:
    sched = db.query(UserSchedule).filter(
        UserSchedule.id == schedule_id, UserSchedule.user_id == user.id,
    ).first()
    if not sched:
        raise HTTPException(status_code=404, detail="Schedule not found")
    return sched


# ── Sections ───────────────────────────────────────────────────────
def _component_of(section_code: str | None) -> str | None:
    """'LEC 001' -> 'LEC'. None when the code does not start with a word of letters (a legacy '101').

    Every writer stores section_code as the component, a space and the section
    number (coursematch/domain/sections.py), so this is the `component` column's
    value wherever that column is filled.
    """
    words = (section_code or "").split()
    return words[0].upper() if words and words[0].isalpha() else None


def _hh_mm(value: object) -> str | None:
    """A stored time as "HH:MM"; None when there is none."""
    minutes = clock_minutes(value)
    return None if minutes is None else f"{minutes // 60:02d}:{minutes % 60:02d}"


@dataclass(frozen=True)
class _TermSection:
    """A section as `sections` holds it for one term: what a schedule row copies."""
    course_id: str
    class_number: int
    section_code: str | None
    instructor: str | None
    time_days: str | None
    time_start: str | None  # "HH:MM"
    time_end: str | None
    room: str | None
    enrolled: int
    capacity: int


def _section_in_term(db: Session, term_code: str, course_id: str, class_number: int) -> _TermSection | None:
    """The section `class_number` of `course_id` in `term_code`, or None when the term has no such section.

    A section UW no longer lists (removed_at set) counts as not in the term: it
    cannot be added, applied or watched.
    """
    row = db.execute(
        text("""
            SELECT course_id, class_number, section_code, instructor, time_days, time_start, time_end,
                   room, enrollment_total, enrollment_capacity
            FROM sections
            WHERE term_code = :tc AND course_id = :cid AND class_number = :cn AND removed_at IS NULL
        """),
        {"tc": term_code, "cid": course_id, "cn": class_number},
    ).fetchone()
    if row is None:
        return None
    return _TermSection(
        course_id=row.course_id, class_number=row.class_number, section_code=row.section_code,
        instructor=row.instructor, time_days=row.time_days,
        time_start=_hh_mm(row.time_start), time_end=_hh_mm(row.time_end),
        room=row.room[:_LOCATION_CHARS] if row.room else row.room,
        enrolled=row.enrollment_total or 0, capacity=row.enrollment_capacity or 0,
    )


def _insert_schedule_row(db: Session, schedule_id: int, section: _TermSection) -> bool:
    """Add `section` to a schedule. False when the schedule already holds that class number.

    A schedule holds a class number once (unique key on schedule_id,
    section_id), whatever course it was stored under; ON CONFLICT makes a
    double-clicked add a no-op instead of a failed statement.
    """
    inserted = db.execute(
        text("""
            INSERT INTO user_schedule_courses
              (schedule_id, section_id, course_id, section_code, professor,
               day_pattern, start_time, end_time, location, seats_current, seats_capacity)
            VALUES (:sid, :sec, :cid, :sc, :prof, :dp, :st, :et, :loc, :scur, :scap)
            ON CONFLICT DO NOTHING
        """),
        {
            "sid": schedule_id, "sec": section.class_number, "cid": section.course_id,
            "sc": section.section_code, "prof": section.instructor, "dp": section.time_days,
            "st": section.time_start, "et": section.time_end, "loc": section.room,
            "scur": section.enrolled, "scap": section.capacity,
        },
    ).rowcount
    return inserted == 1


def _uw_may_be_asked_about(term_code: str) -> bool:
    """UW is asked only about an active term; a finished or unknown one is served from the database (B-25).

    A process that has never managed to read supported_terms cannot tell, and
    asks UW about the one term it was given, as before the term rules (the
    hotfix tests run the lookup on SQLite without that table).
    """
    try:
        return resolve_term(term_code).active
    except UnknownTerm:
        return False
    except Exception:  # the term catalog unreadable: see the docstring
        log.warning("Section lookup: supported_terms could not be read; asking UW about term %s", term_code,
                    exc_info=True)
        return True


def _lookup_section_meta(
    course_id: str, section_id: int, db: Session, term_code: str | None = None,
) -> dict[str, Any]:
    """What a proposal card shows about a section, and its course's title and credits.

    Each read runs in a savepoint, so a failed lookup can never abort (and so
    silently roll back) the caller's transaction; failures are logged at
    WARNING and leave the fields out. With `term_code` only that term's row is
    used, and a section missing from the database is looked up live from UW
    for that term if the term is active. Without it the newest term's row wins
    (class numbers are reused between terms) and UW is not asked. A row UW no
    longer lists (removed_at set) is never used.
    """
    meta: dict[str, Any] = {}

    try:
        params: dict[str, Any] = {"sid": section_id, "cid": course_id}
        term_filter = ""
        if term_code:
            term_filter = "AND term_code = :tc"
            params["tc"] = term_code
        with db.begin_nested():
            row = db.execute(
                text(
                    f"""
                    SELECT section_code, instructor, time_days,
                           time_start, time_end, room,
                           enrollment_total, enrollment_capacity
                    FROM sections
                    WHERE class_number = :sid AND course_id = :cid AND removed_at IS NULL {term_filter}
                    ORDER BY term_code DESC
                    LIMIT 1
                    """
                ),
                params,
            ).fetchone()
        if row:
            meta = {
                "section_code": row.section_code,
                "component": _component_of(row.section_code),
                "professor": row.instructor,
                "day_pattern": row.time_days,
                "start_time": _hh_mm(row.time_start),
                "end_time": _hh_mm(row.time_end),
                "location": row.room,
                "seats_current": row.enrollment_total or 0,
                "seats_capacity": row.enrollment_capacity or 0,
            }
    except Exception as exc:  # noqa: BLE001  a failed read leaves the card without these fields
        log.warning(f"DB section lookup failed for {course_id}/{section_id}: {exc}")

    if not meta and term_code and _uw_may_be_asked_about(term_code):
        try:
            live = next((s for s in courses._fetch_live_sections(course_id, term_code) if s.id == section_id), None)
            if live:
                meta = {
                    "section_code": live.section_code,
                    "component": live.component,
                    "professor": live.professor,
                    "day_pattern": live.day_pattern,
                    "start_time": live.start_time,
                    "end_time": live.end_time,
                    "location": live.location,
                    "seats_current": live.seats_current,
                    "seats_capacity": live.seats_capacity,
                }
        except Exception as exc:  # noqa: BLE001  UW being down leaves the card without these fields
            log.warning(f"Schedule meta lookup (live) failed for section {section_id}: {exc}")

    try:
        with db.begin_nested():
            crow = db.execute(
                text("SELECT title, credits FROM courses WHERE course_id = :cid LIMIT 1"),
                {"cid": course_id},
            ).fetchone()
        if crow:
            meta["course_title"] = crow.title
            meta["course_credits"] = float(crow.credits) if crow.credits is not None else None
    except Exception as exc:  # noqa: BLE001  as above
        log.warning(f"Course title lookup failed for {course_id}: {exc}")

    return meta


# ── Schedule summary: items, conflicts, warnings, commutes ─────────
# A campus and no room, as UW gives most classes ("UW U", "WLU L"); see keep_real_room_sql.
_CAMPUS_ONLY = re.compile(r"[A-Za-z0-9]+ [A-Za-z]")


def _is_real_room(room: str | None) -> bool:
    return bool(room) and room != "TBA" and not _CAMPUS_ONLY.fullmatch(room) and not room.startswith("ONLN")


def _build_schedule_items(schedule_id: int, db: Session) -> list[ScheduleSectionInfo]:
    """The schedule's rows, with the course's title and credits and the section's dates in the schedule's term.

    Instructor, room and seats come from the section as it is now, while UW still lists it: the
    copy a row took when it was added goes stale (instructors and rooms merged from Quest later,
    seats that change every day). A row whose section is gone keeps its copy. A campus with no
    room ("UW U") never replaces a real room the copy holds, as in the section upserts.
    """
    rows = db.execute(
        text("""
            SELECT usc.id AS sc_id, usc.section_id, usc.course_id,
                   c.title, c.credits,
                   usc.section_code, usc.professor, usc.day_pattern,
                   usc.start_time, usc.end_time, usc.location,
                   usc.seats_current, usc.seats_capacity,
                   s.date_start, s.date_end,
                   s.class_number AS live_class, s.removed_at AS live_removed_at,
                   s.instructor AS live_professor, s.room AS live_room,
                   s.enrollment_total AS live_enrolled, s.enrollment_capacity AS live_capacity
            FROM user_schedule_courses usc
            JOIN user_schedules us ON us.id = usc.schedule_id
            LEFT JOIN courses c ON c.course_id = usc.course_id
            LEFT JOIN sections s ON s.class_number = usc.section_id
                                AND s.course_id = usc.course_id
                                AND s.term_code = us.term
            WHERE usc.schedule_id = :sid
            ORDER BY usc.course_id, usc.id
        """),
        {"sid": schedule_id},
    ).fetchall()

    def live(r) -> bool:
        return r.live_class is not None and r.live_removed_at is None

    def location(r) -> str:
        if live(r) and r.live_room and not (_CAMPUS_ONLY.fullmatch(r.live_room) and _is_real_room(r.location)):
            return r.live_room
        return r.location or "TBA"

    return [
        ScheduleSectionInfo(
            schedule_course_id=r.sc_id,
            section_id=r.section_id,
            course_id=r.course_id or "",
            course_title=r.title,
            course_credits=float(r.credits) if r.credits is not None else None,
            section_code=r.section_code,
            professor=(r.live_professor if live(r) and r.live_professor else r.professor) or "TBA",
            day_pattern=r.day_pattern,
            start_time=r.start_time,
            end_time=r.end_time,
            location=location(r),
            seats_current=(r.live_enrolled if live(r) else r.seats_current) or 0,
            seats_capacity=(r.live_capacity if live(r) else r.seats_capacity) or 0,
            date_start=str(r.date_start) if r.date_start else None,
            date_end=str(r.date_end) if r.date_end else None,
        )
        for r in rows
    ]


def _iso_date(value: str | None) -> date | None:
    try:
        return date.fromisoformat(value) if value else None
    except ValueError:
        return None


@dataclass(frozen=True)
class _Meeting:
    """A schedule row's weekly meeting, read for the conflict check."""
    label: str
    days: frozenset[str]
    start: int  # minutes after midnight
    end: int
    first_day: date | None
    last_day: date | None

    def overlaps(self, other: "_Meeting") -> bool:
        if not (self.days & other.days and self.start < other.end and other.start < self.end):
            return False
        if None in (self.first_day, self.last_day, other.first_day, other.last_day):
            return True  # dates unknown: they may meet in the same weeks
        return self.first_day <= other.last_day and other.first_day <= self.last_day


def _meeting(item: ScheduleSectionInfo) -> _Meeting | None:
    """None when the row has no readable days or times: it is not placed on the week."""
    days = parse_day_pattern(item.day_pattern)
    start, end = clock_minutes(item.start_time), clock_minutes(item.end_time)
    if not days or start is None or end is None or end <= start:
        return None
    component = _component_of(item.section_code)
    return _Meeting(
        label=f"{item.course_id} ({component})" if component else item.course_id,
        days=days, start=start, end=end,
        first_day=_iso_date(item.date_start), last_day=_iso_date(item.date_end),
    )


def _detect_conflicts(items: list[ScheduleSectionInfo]) -> list[str]:
    """One line per pair of rows that meet on a shared day at overlapping times, in schedule order.

    Days are compared as whole days ("T" and "Th" share none), and two
    sections whose date ranges do not overlap (two halves of a term) never clash.
    """
    meetings = [m for m in map(_meeting, items) if m is not None]
    conflicts: list[str] = []
    for i, a in enumerate(meetings):
        for b in meetings[i + 1:]:
            if not a.overlaps(b):
                continue
            line = f"{a.label} conflicts with {b.label} on {','.join(in_week_order(a.days & b.days))}"
            if line not in conflicts:
                conflicts.append(line)
    return conflicts


# The components a student picks a section of. Not TST: Quest enrols students in a course's test
# slot itself, so a schedule without one is complete.
REQUIRED_COMPONENTS = ("TUT", "LAB", "LEC")
_COURSE_CODE_RE = re.compile(r"\b([A-Z]{2,6})\s*(\d{3}[A-Z]?)\b")


def _detect_warnings(items: list[ScheduleSectionInfo], db: Session, *, term_code: str) -> list[str]:
    """Missing components, antirequisite pairs and missing corequisites, in course order.

    A component of REQUIRED_COMPONENTS is missing when the course has a section
    of it in the term (one UW still lists) and the schedule has none. Each row's
    component is read from the section's current code in `sections` (a schedule
    row may hold an older copy); a course with a row whose component cannot be
    read is not judged, rather than told it lacks what it may have.
    """
    if not items:
        return []
    course_ids = sorted({item.course_id for item in items})

    offered = db.execute(
        text("""
            SELECT course_id, class_number, section_code, removed_at IS NULL AS listed
            FROM sections
            WHERE term_code = :tc AND course_id = ANY(:cids)
        """),
        {"tc": term_code, "cids": course_ids},
    ).fetchall()
    current_code = {(row.course_id, row.class_number): row.section_code for row in offered}
    offered_components: dict[str, set[str]] = defaultdict(set)
    for row in offered:
        component = _component_of(row.section_code)
        if row.listed and component:
            offered_components[row.course_id].add(component)

    taken: dict[str, set[str]] = defaultdict(set)
    unreadable: set[str] = set()
    for item in items:
        component = _component_of(current_code.get((item.course_id, item.section_id), item.section_code))
        if component:
            taken[item.course_id].add(component)
        else:
            unreadable.add(item.course_id)

    warnings: list[str] = []
    for course_id in course_ids:
        if course_id in unreadable:
            continue
        for component in REQUIRED_COMPONENTS:
            if component in offered_components[course_id] and component not in taken[course_id]:
                warnings.append(f"{course_id}: Missing required {component} section. Please add it to your schedule.")

    requisites = db.execute(
        text("""
            SELECT course_id, antireqs_courses, coreqs_text FROM courses
            WHERE course_id = ANY(:cids) ORDER BY course_id
        """),
        {"cids": course_ids},
    ).fetchall()
    on_schedule = set(course_ids)
    for row in requisites:
        for other in (part.strip() for part in (row.antireqs_courses or "").split(",")):
            if other in on_schedule and other != row.course_id:
                first, second = sorted((row.course_id, other))
                warnings.append(f"{first} and {second} are antirequisites.")
        for subject, number in _COURSE_CODE_RE.findall(row.coreqs_text or ""):
            coreq = f"{subject} {number}"
            if coreq not in on_schedule and coreq != row.course_id:
                warnings.append(f"{coreq} is a corequisite for {row.course_id}, but it is not on your schedule.")

    return list(dict.fromkeys(warnings))


def _compute_commutes(items: list[ScheduleSectionInfo]) -> list[CommuteInfo]:
    """Walking times between back-to-back rows in different buildings."""
    sections = (
        {"course_id": it.course_id, "room": it.location, "time_days": it.day_pattern,
         "time_start": it.start_time, "time_end": it.end_time}
        for it in items
    )
    return [CommuteInfo(**commute) for commute in get_schedule_commutes(sections)]


def _total_credits(items: Iterable[ScheduleSectionInfo]) -> float | None:
    """Each course's credits once (a lecture and its tutorial are one course). None if any is unknown."""
    per_course: dict[str, float | None] = {}
    for item in items:
        per_course.setdefault(item.course_id, item.course_credits)
    if any(credits is None for credits in per_course.values()):
        return None
    return round(sum(credit for credit in per_course.values() if credit is not None), 2)


def _summarize(sched: UserSchedule, term_code: str, items: list[ScheduleSectionInfo], db: Session) -> ScheduleResponse:
    return ScheduleResponse(
        id=sched.id,
        name=sched.name or DEFAULT_SCHEDULE_NAME,
        term=sched.term,
        courses=items,
        total_credits=_total_credits(items),
        conflicts=_detect_conflicts(items),
        warnings=_detect_warnings(items, db, term_code=term_code),
        commutes=_compute_commutes(items),
    )


def _get_schedule_response(
    sched: UserSchedule, user: AppUser, db: Session, *, skip_cache: bool = False,
) -> ScheduleResponse:
    """The schedule's summary, from Redis when it is configured and holds one (cleared on every change)."""
    cache_key = f"schedule:{sched.id}:summary"
    if not skip_cache:
        cached = cache_get(cache_key)
        if cached is not None:
            return ScheduleResponse(**cached)

    response = _summarize(sched, _schedule_term(sched, user), _build_schedule_items(sched.id, db), db)
    cache_set(cache_key, response.model_dump(), ttl=SCHEDULE_CACHE_TTL)
    return response


def _invalidate_schedule_cache(schedule_id: int) -> None:
    cache_delete(f"schedule:{schedule_id}:summary")


# ════════════════════════════════════════════════════════════════════
# Schedule routes
# ════════════════════════════════════════════════════════════════════

@schedule_router.get("", response_model=list[ScheduleResponse])
def list_schedules(user: CurrentUser, db: DbSession, term: str | None = None) -> list[ScheduleResponse]:
    """The user's schedules for `term` (any term the app knows, finished ones included), newest first."""
    term_code = _term_to_read(term, user)
    schedules = db.query(UserSchedule).filter(
        UserSchedule.user_id == user.id, UserSchedule.term == term_code,
    ).order_by(UserSchedule.created_at.desc(), UserSchedule.id.desc()).all()
    return [_get_schedule_response(sched, user, db) for sched in schedules]


@schedule_router.post("", response_model=ScheduleResponse)
def create_schedule(req: ScheduleCreate, user: CurrentUser, db: DbSession) -> ScheduleResponse:
    """A new, empty schedule. Its term must be one the app offers that has not finished."""
    term_code = _term_to_write(req.term) if req.term else preferred_term(user.selected_term)
    sched = UserSchedule(user_id=user.id, name=req.name, term=term_code)
    db.add(sched)
    db.commit()
    db.refresh(sched)
    log.info(f"Schedule {sched.id} created in term {sched.term} for user {user.id}")
    return ScheduleResponse(id=sched.id, name=sched.name or DEFAULT_SCHEDULE_NAME, term=sched.term)


@schedule_router.get("/{schedule_id}", response_model=ScheduleResponse)
def get_schedule(schedule_id: int, user: CurrentUser, db: DbSession) -> ScheduleResponse:
    return _get_schedule_response(_owned_schedule(db, schedule_id, user), user, db)


@schedule_router.patch("/{schedule_id}", response_model=ScheduleResponse)
def update_schedule(schedule_id: int, req: ScheduleUpdate, user: CurrentUser, db: DbSession) -> ScheduleResponse:
    """Rename a schedule, or move it to another term the app offers that has not finished."""
    sched = _owned_schedule(db, schedule_id, user)
    if req.name is not None:
        sched.name = req.name
    if req.term is not None:
        sched.term = _term_to_write(req.term)
    db.commit()
    db.refresh(sched)
    log.info(f"Schedule {schedule_id} updated for user {user.id}")

    _invalidate_schedule_cache(schedule_id)
    return _get_schedule_response(sched, user, db, skip_cache=True)


@schedule_router.post("/{schedule_id}/courses", response_model=AddCourseResponse)
def add_course_to_schedule(
    schedule_id: int, req: ScheduleCourseAdd, user: CurrentUser, db: DbSession,
) -> AddCourseResponse:
    """Add a section of the schedule's term. What is stored about it comes from `sections`, not the request."""
    sched = _owned_schedule(db, schedule_id, user)
    term_code = _schedule_term(sched, user)
    section = _section_in_term(db, term_code, req.course_id, req.section_id)
    if section is None:
        raise HTTPException(
            status_code=400,
            detail={
                "error": "term_mismatch",
                "message": f"That section doesn't belong to this schedule's term ({term_code}).",
                "schedule_term": term_code,
                "course_id": req.course_id,
                "section_id": req.section_id,
            },
        )
    if not _insert_schedule_row(db, schedule_id, section):
        raise HTTPException(status_code=409, detail="Already in schedule")
    db.commit()
    _invalidate_schedule_cache(schedule_id)

    items = _build_schedule_items(schedule_id, db)
    return AddCourseResponse(added=True, warnings=_detect_warnings(items, db, term_code=term_code))


@schedule_router.delete("/{schedule_id}/courses/{section_id}", response_model=Deleted)
def remove_course_from_schedule(schedule_id: int, section_id: int, user: CurrentUser, db: DbSession) -> Deleted:
    _owned_schedule(db, schedule_id, user)
    deleted = db.execute(
        text("DELETE FROM user_schedule_courses WHERE schedule_id = :sid AND section_id = :sec"),
        {"sid": schedule_id, "sec": section_id},
    ).rowcount
    if not deleted:
        raise HTTPException(status_code=404, detail="Course not in schedule")
    db.commit()
    _invalidate_schedule_cache(schedule_id)
    log.info(f"Section {section_id} removed from schedule {schedule_id} for user {user.id}")
    return Deleted(deleted=True)


@schedule_router.delete("/{schedule_id}", response_model=Deleted)
def delete_schedule(schedule_id: int, user: CurrentUser, db: DbSession) -> Deleted:
    sched = _owned_schedule(db, schedule_id, user)
    db.execute(text("DELETE FROM user_schedule_courses WHERE schedule_id = :sid"), {"sid": schedule_id})
    db.delete(sched)
    db.commit()
    _invalidate_schedule_cache(schedule_id)
    log.info(f"Schedule {schedule_id} deleted for user {user.id}")
    return Deleted(deleted=True)


# ════════════════════════════════════════════════════════════════════
# Apply changes: what the student approved from the assistant's proposals
# ════════════════════════════════════════════════════════════════════

APPLY_ACTIONS = ("add", "remove", "swap")


class _ChangeRefused(Exception):
    """A change that was not applied. `message` is shown to the student as is:
    a short plain sentence (the frontend replaces long or technical text with a
    generic one). `code` is for logs, tests and later clients."""

    def __init__(self, code: str, message: str):
        super().__init__(message)
        self.code = code
        self.message = message


def _already_in_schedule(action: str) -> _ChangeRefused:
    return _ChangeRefused(
        "already_in_schedule",
        "Already in this schedule." if action == "add" else "The new section is already in this schedule.",
    )


def _not_in_schedule(action: str) -> _ChangeRefused:
    return _ChangeRefused(
        "not_in_schedule",
        "Not in this schedule." if action == "remove" else "The section to replace is not in this schedule.",
    )


def _course_key(course_id: str | None) -> str:
    """'CS 135', 'cs135' and ' CS  135 ' name the same course."""
    return "".join((course_id or "").split()).upper()


def _check_change(
    change: ScheduleChangeProposal, on_schedule: dict[int, str], term_code: str, db: Session,
) -> _TermSection | None:
    """The section a change adds (None for a remove). Raises _ChangeRefused when it cannot be applied. Reads only.

    `on_schedule` maps section id to course key for the schedule as it will be
    once the changes before this one are applied (a schedule holds a section
    id once). Only an added section is checked against the term: a stale row
    from another term can always be removed or replaced.
    """
    action = change.action
    if action not in APPLY_ACTIONS:
        raise _ChangeRefused("unknown_action", "Unknown change type. Only add, remove and swap can be applied.")

    if action == "remove":
        if not change.section_id:
            raise _ChangeRefused("missing_section", "No section was given to remove.")
        if change.section_id not in on_schedule:
            raise _not_in_schedule(action)
        stored_course = on_schedule[change.section_id]
        if stored_course and stored_course != _course_key(change.course_id):
            raise _ChangeRefused("not_in_schedule", "That section is in this schedule under a different course.")
        return None

    # add, or swap (which adds `section_id` in place of `old_section_id`)
    if not change.section_id:
        raise _ChangeRefused(
            "missing_section",
            "No section was given to add." if action == "add" else "No new section was given for this swap.",
        )
    if action == "swap":
        if not change.old_section_id:
            raise _ChangeRefused("missing_section", "No section to replace was given for this swap.")
        if change.old_section_id not in on_schedule:
            raise _not_in_schedule(action)
        # A swap replaces one section of a course with another section of the
        # same course. Without this check a proposal that names another
        # course's class number as the old section would delete that course,
        # which the proposal card never showed the student.
        replaced_course = on_schedule[change.old_section_id]
        if replaced_course and replaced_course != _course_key(change.course_id):
            raise _ChangeRefused(
                "not_in_schedule", "The section to replace belongs to a different course in this schedule.",
            )
    if change.section_id in on_schedule:
        raise _already_in_schedule(action)
    section = _section_in_term(db, term_code, change.course_id, change.section_id)
    if section is None:
        raise _ChangeRefused("term_mismatch", "This section isn't offered in this schedule's term.")
    return section


def _apply_change(
    change: ScheduleChangeProposal, section: _TermSection | None, schedule_id: int, db: Session,
) -> None:
    """Write one checked change. The caller runs this inside a savepoint.

    A swap inserts the new section before it deletes the old one. Both writes
    are verified (the new section really inserted; the old row really
    deleted), so if the schedule is not as the check expected (an earlier
    change failed to save, or another request changed it), this raises
    _ChangeRefused and the savepoint undoes this change.
    """
    action = change.action
    if section is not None:
        if not _insert_schedule_row(db, schedule_id, section):
            raise _already_in_schedule(action)
        log.info(f"Applied ADD {section.course_id} section {section.class_number} to schedule {schedule_id}")

    if action in ("remove", "swap"):
        remove_sid = change.old_section_id if action == "swap" else change.section_id
        deleted = db.execute(
            text("DELETE FROM user_schedule_courses WHERE schedule_id = :sid AND section_id = :sec"),
            {"sid": schedule_id, "sec": remove_sid},
        ).rowcount
        if not deleted:
            raise _not_in_schedule(action)
        log.info(f"Applied REMOVE section {remove_sid} from schedule {schedule_id}")


@schedule_router.post("/{schedule_id}/apply-changes", response_model=ApplyChangesResponse)
def apply_schedule_changes(
    schedule_id: int, req: ApplyChangesRequest, user: CurrentUser, db: DbSession,
) -> dict[str, Any]:
    """Make the changes the student approved, and say for each whether it was made.

    Answers 200 with one row per change, in request order: `success` true only
    when the change was written; otherwise `error` says why, `code` names the
    reason, and that change wrote nothing. Every change is checked before
    anything is written; the changes that pass are written in one transaction,
    each in its own savepoint, and committed once. A lock or statement timeout
    answers 503 with nothing written.
    """
    sched = _owned_schedule(db, schedule_id, user)
    term_code = _schedule_term(sched, user)
    applied: list[dict[str, Any]] = [{} for _ in req.changes]

    def refused_row(change: ScheduleChangeProposal, refusal: _ChangeRefused) -> dict[str, Any]:
        return {
            "action": change.action, "course_id": change.course_id, "success": False,
            "error": refusal.message, "code": refusal.code,
        }

    # 1. Check every change before writing anything. Reads only: a database
    #    failure here answers 500 (or 503) with nothing written.
    current = db.execute(
        text("SELECT section_id, course_id FROM user_schedule_courses WHERE schedule_id = :sid"),
        {"sid": schedule_id},
    ).fetchall()
    on_schedule = {row.section_id: _course_key(row.course_id) for row in current}
    to_apply: list[tuple[int, ScheduleChangeProposal, _TermSection | None]] = []
    for index, change in enumerate(req.changes):
        try:
            section = _check_change(change, on_schedule, term_code, db)
        except _ChangeRefused as refusal:
            log.info(f"Apply change {index} refused for schedule {schedule_id}: {refusal.code}")
            applied[index] = refused_row(change, refusal)
            continue
        to_apply.append((index, change, section))
        if change.action in ("add", "swap"):
            on_schedule[change.section_id] = _course_key(change.course_id)
        if change.action == "remove":
            on_schedule.pop(change.section_id, None)
        elif change.action == "swap":
            on_schedule.pop(change.old_section_id, None)

    # 2. Write the checked changes. A failure rolls back only its own savepoint.
    for index, change, section in to_apply:
        try:
            with db.begin_nested():
                _apply_change(change, section, schedule_id, db)
        except _ChangeRefused as refusal:
            log.warning(f"Apply change {index} not applied for schedule {schedule_id}: {refusal.code}")
            applied[index] = refused_row(change, refusal)
        except SQLAlchemyError as exc:
            if _database_gave_up(exc):
                # Each change could wait out the lock timeout in turn, past the
                # request's limit: give up on the whole request, which answers
                # 503 and writes nothing (get_db rolls the transaction back).
                raise
            log.exception(f"Apply change {index} failed to save for schedule {schedule_id}")
            applied[index] = refused_row(
                change, _ChangeRefused("not_saved", "This change could not be saved. Please try again."),
            )
        else:
            applied[index] = {"action": change.action, "course_id": change.course_id, "success": True}

    db.commit()
    _invalidate_schedule_cache(schedule_id)

    summary = _summarize(sched, term_code, _build_schedule_items(schedule_id, db), db)
    return {"applied": applied, "schedule": summary.model_dump()}


# ════════════════════════════════════════════════════════════════════
# Schedule assistant: proposes changes, never makes them
# ════════════════════════════════════════════════════════════════════

@schedule_router.get("/{schedule_id}/ai-threads", response_model=list[ScheduleAiThreadSummary])
def list_schedule_ai_threads(schedule_id: int, user: CurrentUser, db: DbSession) -> list[ScheduleAiThreadSummary]:
    """The schedule's assistant conversations, most recently used first."""
    sched = _owned_schedule(db, schedule_id, user)
    threads = db.query(ChatThread).filter(
        ChatThread.user_id == user.id,
        ChatThread.thread_type == "schedule_ai",
        ChatThread.schedule_id == schedule_id,
    ).order_by(ChatThread.updated_at.desc(), ChatThread.id.desc()).all()
    counts = dict(db.execute(
        select(ChatMessage.thread_id, func.count())
        .where(ChatMessage.thread_id.in_([t.id for t in threads]))
        .group_by(ChatMessage.thread_id)
    ).all())
    return [
        ScheduleAiThreadSummary(
            id=t.id, title=t.title, schedule_id=schedule_id, schedule_name=sched.name,
            created_at=str(t.created_at), message_count=counts.get(t.id, 0), is_locked=bool(t.is_locked),
        )
        for t in threads
    ]


@schedule_router.post("/{schedule_id}/ai-threads", response_model=ScheduleAiThreadSummary)
def create_schedule_ai_thread(schedule_id: int, user: CurrentUser, db: DbSession) -> ScheduleAiThreadSummary:
    """Start an empty assistant conversation for a schedule."""
    sched = _owned_schedule(db, schedule_id, user)
    usage.check_thread_count_limit(user.id, "schedule_ai")
    usage.check_spending_limit(user.id)

    thread = ChatThread(
        user_id=user.id, title=f"Schedule AI — {sched.name}", thread_type="schedule_ai", schedule_id=schedule_id,
    )
    db.add(thread)
    db.commit()
    db.refresh(thread)
    return ScheduleAiThreadSummary(
        id=thread.id, title=thread.title, schedule_id=schedule_id, schedule_name=sched.name,
        created_at=str(thread.created_at), message_count=0, is_locked=False,
    )


@schedule_router.get("/{schedule_id}/ai-threads/{thread_id}/messages", response_model=ScheduleAiMessages)
def get_schedule_ai_messages(schedule_id: int, thread_id: int, user: CurrentUser, db: DbSession) -> ScheduleAiMessages:
    """Every message of a conversation, oldest first, failed turns included."""
    thread = db.query(ChatThread).filter(
        ChatThread.id == thread_id, ChatThread.user_id == user.id, ChatThread.schedule_id == schedule_id,
    ).first()
    if not thread:
        raise HTTPException(status_code=404, detail="Thread not found")

    messages = db.query(ChatMessage).filter(
        ChatMessage.thread_id == thread_id,
    ).order_by(ChatMessage.created_at, ChatMessage.id).all()
    asked = usage.get_thread_message_count(thread_id)
    return ScheduleAiMessages(
        thread_id=thread.id,
        title=thread.title,
        is_locked=bool(thread.is_locked),
        messages_remaining=max(0, usage.MAX_MESSAGES_PER_SCHEDULE - asked),
        messages=[
            ScheduleAiMessage(id=m.id, role=m.role, content=m.content, created_at=str(m.created_at), status=m.status)
            for m in messages
        ],
    )


def _conversation_to_continue(db: Session, requested: int | None, schedule_id: int, user_id: int) -> int | None:
    """The id of the conversation the request continues, or None for a new one. Raises when it may not go on."""
    if not requested:
        usage.check_thread_count_limit(user_id, "schedule_ai")
        return None
    thread = db.query(ChatThread).filter(
        ChatThread.id == requested, ChatThread.user_id == user_id, ChatThread.schedule_id == schedule_id,
    ).first()
    if not thread:
        raise HTTPException(status_code=404, detail="AI thread not found")
    if thread.is_locked:
        raise HTTPException(
            status_code=429,
            detail={
                "error": "thread_locked",
                "message": f"This conversation has reached its {usage.MAX_MESSAGES_PER_SCHEDULE}-message limit. "
                           f"Please start a new AI chat.",
            },
        )
    usage.check_thread_message_limit(thread.id, "schedule_ai")
    return thread.id


def _replayable_history(db: Session, thread_id: int | None) -> list[tuple[str, str]]:
    """(role, content) of the conversation's last answered messages, oldest first. Failed turns are left out."""
    if thread_id is None:
        return []
    rows = db.execute(
        select(ChatMessage.role, ChatMessage.content)
        .where(ChatMessage.thread_id == thread_id, ChatMessage.status == "ok")
        .order_by(ChatMessage.created_at.desc(), ChatMessage.id.desc())
        .limit(HISTORY_MESSAGES)
    ).all()
    return [(row.role, row.content) for row in reversed(rows)]


def _known_terms() -> tuple[Term, ...]:
    """supported_terms, for the prompt; empty when it cannot be read (the prompt then names the term by code)."""
    try:
        return all_terms()
    except Exception:  # the labels only decorate the prompt; the student still gets an answer
        log.warning("Schedule assistant: supported_terms could not be read; the prompt names the term by code only",
                    exc_info=True)
        return ()


def _term_lines(term_code: str, terms: Sequence[Term]) -> str:
    known = {term.code: term for term in terms}
    planned = known.get(term_code)
    named = f"{planned.label} (code: {term_code})" if planned else f"code {term_code}"
    if planned and not planned.is_active:
        named += ", a term that has finished"
    lines = [
        "## Term Context",
        f"This schedule's term is {named}.",
        ("Default to this term for all queries. If the user asks about a different term, "
         "use `live_api_lookup` with that term's code."),
    ]
    others = [f"{term.label} ({term.code})" for term in terms if term.is_active and term.code != term_code]
    if others:
        lines.append(f"Other terms students can plan: {', '.join(others)}.")
    return "\n".join(lines)


def _agent_context(term_code: str, terms: Sequence[Term], *, started_at: float) -> "AgentContext":
    """What the assistant's tools get: the schedule's term, the other active terms, and the run's deadline.

    The terms are the ones _term_lines names; a tool refuses any other. A
    schedule term the catalogue does not list (or a catalogue that could not be
    read) is served from the database only, never asked about at UW. The
    deadline is the one rag/deadline.py stops the run at.
    """
    # Imported here, not at the top: the LLM stack stays off the startup path.
    from coursematch.rag.tools import AgentContext, RunTerm, term_label

    planned = next((term for term in terms if term.code == term_code), None)
    schedule_term = (RunTerm(term_code, planned.label, planned.is_active) if planned
                     else RunTerm(term_code, term_label(term_code), active=False))
    others = tuple(RunTerm(term.code, term.label, active=True)
                   for term in terms if term.is_active and term.code != term_code)
    return AgentContext(term=schedule_term, terms=(schedule_term, *others),
                        deadline=Deadline(started_at + run_deadline.AGENT_DEADLINE_SECONDS))


@dataclass(frozen=True)
class _PromptContext:
    summary: ScheduleResponse  # the schedule as it is
    schedule_names: Sequence[str]
    history: Sequence[tuple[str, str]]
    term_lines: str
    attachments: Sequence[str]
    message: str


def _bullets(lines: Iterable[str], empty: str) -> str:
    return "\n".join(f"  - {line}" for line in lines) or f"  {empty}"


def _assistant_prompt(context: _PromptContext) -> str:
    """The whole query the agent gets: the schedule as it is, the conversation so far, the rules, the request."""
    summary = context.summary
    credits = f" ({summary.total_credits:.1f} credits)" if summary.courses and summary.total_credits is not None else ""
    courses = _bullets(
        (f"{it.course_id} ({it.section_code}, {it.day_pattern} {it.start_time}-{it.end_time}, "
         f"Prof: {it.professor}, section_id={it.section_id})" for it in summary.courses),
        "(empty)",
    )
    commutes = _bullets(
        (f"{c.day}: {c.from_course}→{c.to_course} {c.minutes}min walk, {c.gap_minutes}min gap"
         + (" (TIGHT!)" if c.warning else "") for c in summary.commutes),
        "None",
    )
    history = ""
    if context.history:
        history = "\nConversation history:\n" + "\n".join(
            f"{'User' if role == 'user' else 'AI'}: {content[:HISTORY_SNIPPET_CHARS]}" for role, content in context.history
        ) + "\n"
    attachments = ""
    if context.attachments:
        attachments = "\nUploaded files:\n" + _bullets(context.attachments, "") + "\n"

    return (
        f"You are the schedule assistant of CourseMatch. You propose changes to a schedule; only the student "
        f"can make them. The user is working on schedule \"{summary.name}\"{credits}.\n"
        f"Current courses:\n{courses}\n"
        f"Conflicts:\n{_bullets(summary.conflicts, 'None')}\n"
        f"Warnings:\n{_bullets(summary.warnings, 'None')}\n"
        f"Commutes:\n{commutes}\n\n"
        f"All schedules: {', '.join(context.schedule_names) or summary.name}\n"
        f"{history}\n"
        f"{context.term_lines}\n"
        f"*** CRITICAL: CONFLICT AWARENESS ***\n"
        f"- Before suggesting ANY addition, cross-check its day/time against EVERY section already on the schedule.\n"
        f"- Day letters: M = Monday, T = Tuesday, W = Wednesday, Th = Thursday, F = Friday, S = Saturday, "
        f"Su = Sunday. \"TTh\" is Tuesday and Thursday; \"T\" and \"Th\" are different days.\n"
        f"- NEVER suggest a section that overlaps with an existing section "
        f"(overlap = startA < endB AND startB < endA on the same day).\n"
        f"- When resolving a conflict, suggest an alternative section of the SAME course that does NOT clash "
        f"with the rest of the schedule.\n"
        f"- If no conflict-free section exists, say so explicitly rather than proposing a conflicting one.\n\n"
        f"*** SCHEDULE CHANGES ***\n"
        f"When proposing changes, call the `propose_schedule_changes` tool with a JSON array. "
        f"Never output JSON in your message.\n"
        f"- Use tools to get section IDs first, then call propose_schedule_changes with "
        f"[{{\"action\":\"add\",\"course_id\":\"CS 135\",\"section_id\":1234,\"reason\":\"...\"}}]\n"
        f"- The tool changes nothing: the student sees each change as a proposal and presses Apply to make it. "
        f"Word every change as a proposal (\"I propose adding TUT 101; press Apply to add it\"), never as done "
        f"(\"I have added\", \"I removed\", \"I swapped\").\n"
        f"- When adding a course, bundle its LEC with the TUT and LAB it needs. A TST is a test slot Quest enrols "
        f"students in itself: propose one only when the student asks for it.\n"
        f"- If no changes to propose, respond in plain text only.\n"
        f"If TIGHT commute warning, suggest alternatives.\n"
        f"Be concise. Use markdown.\n"
        f"{attachments}"
        f"\n\nUser request: {context.message}"
    )


def _class_number(value: object) -> int | None:
    """A class number from a model's proposal: a positive int, or a string of digits. Anything else is None."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value if value > 0 else None
    if isinstance(value, str) and value.strip().isdigit():
        return int(value.strip()) or None
    return None


def _proposal(item: object, db: Session, term_code: str) -> ScheduleChangeProposal | None:
    """A proposal card for one change the model proposed, with the sections as they are in the schedule's term.

    None for a change that could never be applied: not an object, an action
    other than add, remove or swap, no course, or a missing or unreadable class
    number (a swap needs both).
    """
    if not isinstance(item, dict):
        return None
    action = str(item.get("action") or "").strip().lower()
    course_id = item.get("course_id")
    section_id = _class_number(item.get("section_id"))
    old_section_id = _class_number(item.get("old_section_id")) if action == "swap" else None
    if (action not in APPLY_ACTIONS or not isinstance(course_id, str) or not course_id.strip()
            or section_id is None or (action == "swap" and old_section_id is None)):
        log.warning("Schedule assistant: left out a proposal that could not be applied (action %r)", action[:20])
        return None
    reason = item.get("reason")

    meta = _lookup_section_meta(course_id, section_id, db, term_code=term_code)
    replaced: dict[str, Any] = {}
    if old_section_id is not None:
        old = _lookup_section_meta(course_id, old_section_id, db, term_code=term_code)
        replaced = {
            "old_section_id": old_section_id,
            "old_section_code": old.get("section_code"),
            "old_professor": old.get("professor"),
            "old_day_pattern": old.get("day_pattern"),
            "old_start_time": old.get("start_time"),
            "old_end_time": old.get("end_time"),
            "old_location": old.get("location"),
        }
    return ScheduleChangeProposal(
        action=action,
        course_id=course_id,
        reason=reason if isinstance(reason, str) else None,
        course_title=meta.get("course_title"),
        course_credits=meta.get("course_credits"),
        section_id=section_id,
        section_code=meta.get("section_code"),
        component=meta.get("component"),
        professor=meta.get("professor"),
        day_pattern=meta.get("day_pattern"),
        start_time=meta.get("start_time"),
        end_time=meta.get("end_time"),
        location=meta.get("location"),
        seats_current=meta.get("seats_current", 0),
        seats_capacity=meta.get("seats_capacity", 0),
        **replaced,
    )


_FENCED_BLOCK_RE = re.compile(r"```(schedule_changes|json)[ \t]*\n?(.*?)```", re.DOTALL)
_CHANGES_OBJECT_RE = re.compile(r'\{\s*"schedule_changes"\s*:')


def _changes_of(value: object) -> list[object] | None:
    """The changes in a {"schedule_changes": [...]} object; None for any other value."""
    if isinstance(value, dict) and isinstance(value.get("schedule_changes"), list):
        return value["schedule_changes"]
    return None


def _split_leaked_changes(answer: str) -> tuple[str, list[object]]:
    """The answer without the schedule changes the model wrote into it as JSON, and those changes.

    The prompt asks for changes through the `propose_schedule_changes` tool
    only, but a model still writes them into its message now and then: a
    ```schedule_changes block (an array, or one change), or a
    {"schedule_changes": [...]} object, bare or in a ```json block. Left in,
    the student reads raw JSON. Other JSON in the answer is kept.
    """
    found: list[object] = []

    def fenced(match: re.Match[str]) -> str:
        kind, body = match.group(1), match.group(2)
        try:
            value = json.loads(body)
        except ValueError:
            value = None
        changes = _changes_of(value)
        if kind == "json" and changes is None:
            return match.group(0)
        if changes is None:  # a ```schedule_changes block: always the model's machinery, never prose
            changes = value if isinstance(value, list) else [value] if isinstance(value, dict) else []
        found.extend(changes)
        return ""

    text_left = _FENCED_BLOCK_RE.sub(fenced, answer)
    decoder = json.JSONDecoder()
    kept: list[str] = []
    position = 0
    for match in _CHANGES_OBJECT_RE.finditer(text_left):
        if match.start() < position:
            continue
        try:
            value, end = decoder.raw_decode(text_left, match.start())
        except ValueError:
            continue
        changes = _changes_of(value)
        if changes is None:
            continue
        found.extend(changes)
        kept.append(text_left[position:match.start()])
        position = end
    kept.append(text_left[position:])
    return re.sub(r"\n{3,}", "\n\n", "".join(kept)).strip(), found


def _store_turn(
    db: Session, *, thread_id: int | None, user_id: int, schedule_id: int, schedule_name: str,
    question: str, answer: str, status: AssistantStatus, asked_at: datetime, answered_at: datetime, lock: bool,
) -> int:
    """Store a turn, and the thread of a new conversation, in one transaction. Returns the thread id.

    Both messages carry the turn's status, so a failed turn can be left out of
    the history the model is shown. Their times are set here: in one
    transaction the database's now() would give both the same time. `lock`
    locks the conversation in the same transaction, once it has used its messages.
    """
    if thread_id is None:
        thread = ChatThread(
            user_id=user_id, title=f"Schedule AI — {schedule_name}", thread_type="schedule_ai",
            schedule_id=schedule_id, updated_at=answered_at, is_locked=lock,
        )
        db.add(thread)
        db.flush()
        thread_id = thread.id
    else:
        values: dict[str, Any] = {"updated_at": answered_at}
        if lock:
            values["is_locked"] = True
        db.execute(update(ChatThread).where(ChatThread.id == thread_id).values(**values))
    db.add_all([
        ChatMessage(thread_id=thread_id, role="user", content=question, status=status, created_at=asked_at),
        ChatMessage(thread_id=thread_id, role="assistant", content=answer, status=status, created_at=answered_at),
    ])
    db.commit()
    return thread_id


@schedule_router.post("/{schedule_id}/ai-assist", response_model=AiAssistResponse)
def ai_schedule_assist(schedule_id: int, req: AiAssistRequest, user: CurrentUser, db: DbSession) -> AiAssistResponse:
    """Ask the assistant about a schedule. It proposes changes for the student to apply; it changes nothing.

    Nothing is written before the model has answered. The turn is then stored
    with its status; a timeout or an agent error is answered with an apology
    and stored as a failed turn, which the model is not shown again. After the
    turn is stored, a failure to record its usage is logged, not answered, so
    the student still gets the thread id to continue in.
    """
    started_at = time.monotonic()  # the agent's deadline counts from here (rag/deadline.py)

    # 1. Limits, the conversation and the schedule as it is. Reads only.
    usage.check_spending_limit(user.id)
    sched = _owned_schedule(db, schedule_id, user)
    thread_id = _conversation_to_continue(db, req.thread_id, schedule_id, user.id)
    # Answered questions so far. With this turn's outcome they decide the lock stored with it.
    answered_before = usage.get_thread_message_count(thread_id) if thread_id is not None else 0
    user_id = user.id
    term_code = _schedule_term(sched, user)
    summary = _summarize(sched, term_code, _build_schedule_items(schedule_id, db), db)
    known_terms = _known_terms()
    prompt = _assistant_prompt(_PromptContext(
        summary=summary,
        schedule_names=req.schedule_names,
        history=_replayable_history(db, thread_id),
        term_lines=_term_lines(term_code, known_terms),
        attachments=req.attachments,
        message=req.message,
    ))

    # 2. The model. Ending the read transaction gives its pooled connection back
    #    while the model runs; the run is handed only the text, never the session.
    #    Its config carries the schedule's term to the tools, as agent.run_agent's does.
    db.commit()
    # Imported here, not at the top: the LLM stack stays off the startup path.
    from coursematch.rag import agent as rag_agent
    from coursematch.rag.tools import context_config

    run_context = context_config(_agent_context(term_code, known_terms, started_at=started_at))
    asked_at = datetime.now(UTC)
    agent_started = time.perf_counter()
    result: dict[str, Any] | None = None
    status: AssistantStatus
    try:
        result = run_agent_with_deadline(
            lambda config: rag_agent.query(None, prompt, verify=False, config={**config, **run_context}),
            started_at=started_at,
            label="schedule-assistant",
        )
    except AgentDeadlineExceeded as exc:
        log.error(f"Schedule assistant deadline exceeded: user={user_id}, schedule={schedule_id}: {exc}")
        status, answer = "timeout", AGENT_TIMEOUT_MESSAGE
    except Exception:  # any agent failure is answered, and stored as a failed turn
        # The exception is logged here and never shown: its text can hold credentials
        # messages, URLs or SQL (B-53). The turn's status keeps the apology out of the
        # history the model is shown.
        log.exception(f"Schedule assistant failed: user={user_id}, schedule={schedule_id}")
        status, answer = "error", AGENT_ERROR_MESSAGE
    else:
        status, answer = "ok", str(result.get("answer") or "")
    log.info("Schedule assistant: agent run ended (%s) in %.2fs", status, time.perf_counter() - agent_started)
    answer, leaked = _split_leaked_changes(answer)

    # 3. Store the turn (locking a conversation that has used its messages),
    #    count it, and turn the proposals into cards. Only an answered question
    #    uses the allowance (usage.get_thread_message_count), so a failed last
    #    question leaves the conversation open for another try.
    asked = answered_before + (1 if status == "ok" else 0)
    locked = asked >= usage.MAX_MESSAGES_PER_SCHEDULE
    thread_id = _store_turn(
        db, thread_id=thread_id, user_id=user_id, schedule_id=schedule_id, schedule_name=summary.name,
        question=req.message, answer=answer, status=status, asked_at=asked_at, answered_at=datetime.now(UTC),
        lock=locked,
    )
    proposals: list[ScheduleChangeProposal] = []
    if result is not None:
        try:
            usage.record_usage(
                user_id=user_id,
                usage_type="schedule_ai",
                input_tokens=result.get("input_tokens", len(prompt) // 4),
                output_tokens=result.get("output_tokens", len(answer) // 4),
                model=result.get("model", settings.llm_fast),
                thread_id=thread_id,
            )
        except Exception:  # the answer is stored: an error now would cost the student the thread id
            log.exception(f"Schedule assistant: usage of a turn in thread {thread_id} was not recorded")
        raw_changes = result.get("schedule_proposals_raw") or leaked
        cards = (_proposal(item, db, term_code) for item in raw_changes)
        proposals = [card for card in cards if card is not None]

    return AiAssistResponse(
        response=answer,
        status=status,
        actions=[
            AiAction(type=p.action, course_id=p.course_id, section_id=p.section_id,
                     detail=p.reason or f"{p.action.title()} {p.course_id}")
            for p in proposals
        ],
        proposed_changes=proposals,
        target_schedule_id=schedule_id,
        target_schedule_name=summary.name,
        schedule=summary,
        thread_id=thread_id,
        is_locked=locked,
        messages_remaining=max(0, usage.MAX_MESSAGES_PER_SCHEDULE - asked),
    )


# ════════════════════════════════════════════════════════════════════
# Watchlist routes
# ════════════════════════════════════════════════════════════════════

def _watch_status(has_section: bool, enrolled: int, capacity: int) -> WatchlistStatus:
    if not has_section:
        return "unknown"
    if section_is_closed(capacity, enrolled):
        return "full"
    if capacity > 0 and enrolled >= LOW_SEATS_SHARE * capacity:
        return "low"
    return "available"


@watchlist_router.get("", response_model=list[WatchlistItemResponse])
def get_watchlist(user: CurrentUser, db: DbSession, term: str | None = None) -> list[WatchlistItemResponse]:
    """The user's watches for `term` (any term the app knows), newest first, with the section's stored seat counts."""
    term_code = _term_to_read(term, user)
    rows = db.execute(
        text("""
            SELECT uw.id, uw.section_id, uw.course_id,
                   c.title,
                   s.id IS NOT NULL AS has_section,
                   s.section_code, s.instructor, s.time_days,
                   s.time_start, s.time_end, s.room,
                   s.enrollment_total, s.enrollment_capacity,
                   uw.notify_enabled, uw.last_notified_at
            FROM user_watchlist uw
            LEFT JOIN courses c ON c.course_id = uw.course_id
            LEFT JOIN sections s ON s.class_number = uw.section_id
                                AND s.course_id = uw.course_id
                                AND s.term_code = uw.term_code
                                AND s.removed_at IS NULL
            WHERE uw.user_id = :uid
              AND uw.term_code = :term
            ORDER BY uw.created_at DESC, uw.id DESC
        """),
        {"uid": user.id, "term": term_code},
    ).fetchall()

    return [
        WatchlistItemResponse(
            id=r.id,
            section_id=r.section_id,
            course_id=r.course_id or "",
            course_title=r.title,
            section_code=r.section_code,
            professor=r.instructor or "TBA",
            day_pattern=r.time_days,
            start_time=_hh_mm(r.time_start),
            end_time=_hh_mm(r.time_end),
            location=r.room or "TBA",
            seats_current=r.enrollment_total or 0,
            seats_capacity=r.enrollment_capacity or 0,
            status=_watch_status(r.has_section, r.enrollment_total or 0, r.enrollment_capacity or 0),
            notify_enabled=bool(r.notify_enabled),
            last_notified_at=str(r.last_notified_at) if r.last_notified_at else None,
        )
        for r in rows
    ]


@watchlist_router.post("", response_model=WatchlistAdded)
def add_to_watchlist(req: WatchlistAdd, user: CurrentUser, db: DbSession) -> dict[str, bool]:
    """Watch a section of a term (the profile's term when none is given). It must exist in that term."""
    term_code = req.term_code or user.selected_term or get_default_term()

    # A watch on a class number that is not in this term can never alert: the
    # poller finds no such section and skips it for ever.
    if _section_in_term(db, term_code, req.course_id, req.section_id) is None:
        raise HTTPException(
            status_code=400,
            detail={
                "error": "term_mismatch",
                "message": f"That section isn't offered in this term ({term_code}), so it can't be watched.",
                "term": term_code,
                "course_id": req.course_id,
                "section_id": req.section_id,
            },
        )

    watched = db.execute(
        text("SELECT COUNT(*) FROM user_watchlist WHERE user_id = :uid AND term_code = :term"),
        {"uid": user.id, "term": term_code},
    ).scalar()
    if watched >= MAX_WATCHLIST:
        raise HTTPException(
            status_code=429,
            detail=f"Watchlist limit reached ({MAX_WATCHLIST} max). Remove an item first.",
        )

    # The unique index on (user, section, course, term) turns a second add,
    # however close to the first, into a no-op.
    inserted = db.execute(
        text("""
            INSERT INTO user_watchlist (user_id, section_id, course_id, term_code)
            VALUES (:uid, :sec, :cid, :term)
            ON CONFLICT DO NOTHING
        """),
        {"uid": user.id, "sec": req.section_id, "cid": req.course_id, "term": term_code},
    ).rowcount
    if not inserted:
        raise HTTPException(status_code=409, detail="Already in watchlist")
    db.commit()
    return {"added": True}


@watchlist_router.delete("/{item_id}", response_model=Deleted)
def remove_from_watchlist(item_id: int, user: CurrentUser, db: DbSession) -> Deleted:
    deleted = db.execute(
        text("DELETE FROM user_watchlist WHERE id = :id AND user_id = :uid"),
        {"id": item_id, "uid": user.id},
    ).rowcount
    if not deleted:
        raise HTTPException(status_code=404, detail="Item not found")
    db.commit()
    log.info(f"Watchlist item {item_id} removed for user {user.id}")
    return Deleted(deleted=True)
