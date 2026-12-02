"""UW OpenData v3: the reads the sync jobs make, and the steps that write what they read.

    OpenDataFetcher
      .sync_term(session, term, prune=...)       one term's sections (sync-sections, schedule-history)
      .history_terms()                           the past terms UW publishes schedules for
      .sync_schedule_history(session, ...)       past terms' sections, never pruned
      .sync_catalog(session, start_year=...)     subjects, courses and course_availability
      .sync_important_dates(session)             the important_dates table
    ListingIndex                                 which listing ("CS 135") a class belongs to

Every step works in the same order, so that a failed or odd fetch never
changes what is stored (B-11):

1. Fetch everything, with no database access.
2. Parse it, counting what cannot be parsed.
3. Refuse to write (SyncAborted, logged at ERROR, nothing written) when the
   result is implausible.
4. Write in ONE transaction on the session it is given, started clean and
   committed at the end; any error rolls it back and is raised.

Each step returns a result whose `changed` is the rows it wrote, for job_run.
`dry_run=True` stops before step 4.

Sections are parsed and written by coursematch.domain.sections, as by every
other writer (B-02). Rows are never deleted. A class UW stops listing is
marked removed, and only by the sync of an active term whose course fetches
all succeeded; past terms are the only offering history and are never pruned.

UW is read through the typed client (coursematch.api.uw_api_pool) with the
response cache bypassed. UW errors and rate limits are retried; a 404 is an
answer (UwNotFound), never retried (B-08).

The wave-0 bulk sync (sync_live_schedule) is kept unchanged at the end of the
class, with the two names run_full_sync calls: tests/hotfix pins them. The
crontab runs none of them.
"""

from __future__ import annotations

import concurrent.futures
import logging
import re
import time
from collections.abc import Callable, Hashable, Iterable, Iterator, Mapping, Sequence
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import closing
from dataclasses import dataclass, field
from datetime import UTC, date, datetime
from typing import Any, NoReturn, TypeVar

from sqlalchemy import bindparam, func, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import Connection
from sqlalchemy.orm import Session

from coursematch.api.uw_api_pool import (
    READ_TIMEOUT_S,
    UwStatus,
    get_pool_stats,
    uw_api_fetch,
)
from coursematch.database.models import (
    Course,
    CourseAvailability,
    ImportantDate,
    Subject,
)
from coursematch.domain.section_parser import (
    build_section_upsert_sql,
    parse_class_schedule_item,
    section_upsert_params,
)
from coursematch.domain.sections import (
    SectionParseError,
    SectionRow,
    mark_removed,
    parse_class_schedule,
    parse_schedule_date,
    upsert_sections,
)
from coursematch.ops.data_checks import DATES_WITH_START

# ── Limits ─────────────────────────────────────────────────────────
# More course fetches failing than this share: UW or the key pool is in trouble.
MAX_FETCH_FAILURE_SHARE = 0.05
# More classes or catalogue entries that cannot be parsed or filed: the payload changed shape.
MAX_SKIPPED_SHARE = 0.02
# Important dates are fewer and less uniform; a tenth unusable still means the shape changed.
MAX_SKIPPED_DATE_SHARE = 0.10
# Fewer dated rows than the job's content check accepts would replace the table and then fail the run.
MIN_DATED_SHARE = DATES_WITH_START.limit
# A term never shrinks this much between two nightly runs.
MIN_KEEP_RATIO = 0.8
# Threads for the per-course fetches. The client's rate budget (25 requests a
# second per process) is what bounds the speed; more threads only wait longer.
FETCH_WORKERS = 16
# The whole-term lists take longer than one course's classes to start arriving.
TERM_LIST_READ_TIMEOUT_S = 15.0
HISTORY_YEARS = 10
HISTORY_MAX_TERMS = 30
_WRITE_CHUNK = 1000
_LOGGED_PER_KIND = 5

# Widths of the columns the catalogue writes (alembic/versions/0001_baseline.py).
_MAX_LISTING = 20  # sections.course_id, course_availability.course_id
_MAX_SUBJECT = 10  # subjects.code
_MAX_CATEGORY = 50  # important_dates.category

_TERM_CODE = re.compile(r"1[0-9]{2}[159]")
# A numeric UW course id as it goes into a request path ("012040").
_UW_COURSE_ID = re.compile(r"[0-9A-Za-z]{1,12}")
_SEASONS = {"winter": "1", "spring": "5", "fall": "9"}

_BREADTH_BY_CATEGORY = {
    "Applied Science": (
        "ARCH", "BME", "CHE", "CIVE", "CO", "CS", "ECE", "ENVE", "ENVS", "ERS", "GENE", "GEOE", "GERON",
        "HEALTH", "KIN", "ME", "MTE", "NE", "PLAN", "SE", "SYDE",
    ),
    "Humanities": (
        "ARABIC", "ARTS", "ASL", "CHINA", "CLAS", "CMW", "COMMST", "CROAT", "DAC", "DUTCH", "EASIA", "ENGL",
        "FINE", "FR", "GER", "GRK", "HIST", "HUMSC", "ITAL", "ITALST", "JAPAN", "JS", "KOREA", "LAT", "MEDVL",
        "MOHAWK", "MUSIC", "PHIL", "PORT", "REES", "RS", "RUSS", "SI", "SPAN", "SPCOM", "THPERF", "VCULT",
    ),
    "Pure Science": (
        "ACTSC", "AMATH", "BIOL", "CHEM", "COMB", "EARTH", "MATH", "MNS", "PHYS", "PMATH", "SCI", "STAT",
    ),
    "Social Science": (
        "AFM", "ANTH", "APPLS", "ARBUS", "BET", "BUS", "COMM", "ECON", "ENBUS", "GEOG", "HRM", "INDENT",
        "INDEV", "INDG", "INTST", "LS", "MSCI", "PACS", "PSCI", "PSYCH", "REC", "SDS", "SMF", "SOC", "SOCWK",
        "STV", "WS",
    ),
}
BREADTH_CATEGORIES: dict[str, str] = {
    subject: category for category, subjects in _BREADTH_BY_CATEGORY.items() for subject in subjects
}


# ── Errors ─────────────────────────────────────────────────────────
class OpenDataAPIError(Exception):
    """UW OpenData gave no usable answer."""


class UwNotFound(OpenDataAPIError):
    """UW answered 404: it has no such resource (an unpublished term, an unknown course)."""


class UwUnavailable(OpenDataAPIError):
    """UW failed, rate-limited or rejected the request, after the retries."""

    def __init__(self, path: str, status: UwStatus, detail: str):
        self.status = status
        super().__init__(f"{path}: {status.value}: {detail}")

    @property
    def retryable(self) -> bool:
        return self.status in (UwStatus.ERROR, UwStatus.RATE_LIMITED)


class UwBadShape(OpenDataAPIError):
    """UW answered with a body of another shape than the endpoint's."""


class SyncAborted(Exception):
    """A step refused to write: what it fetched is not safe to store. Nothing was written.

    The one exception is the warm cache (full_opendata_sync.WarmCacheAborted), which writes
    course by course and keeps what it wrote before it stopped.
    """


class ScheduleSyncAborted(SyncAborted):
    """A sections sync refused to write."""


class TermNotPublished(ScheduleSyncAborted):
    """UW has no schedule for the term: no course list, or no scheduled course."""


class _Unusable(ValueError):
    """One entry of a UW list that cannot become a row; counted, never written."""


# ── Small parsers ──────────────────────────────────────────────────
def term_year(term_code: str) -> int:
    """'1271' -> 2027: the first three digits are the year minus 1900."""
    return 1900 + int(term_code[:3])


def is_term_code(value: object) -> bool:
    return isinstance(value, str) and _TERM_CODE.fullmatch(value) is not None


def term_code_from_name(name: object) -> str | None:
    """'Winter 2027' or '2027 Winter' -> '1271'; None for anything else."""
    if not isinstance(name, str):
        return None
    words = name.strip().lower().split()
    if len(words) != 2:
        return None
    season, year = words if words[0] in _SEASONS else reversed(words)
    if season not in _SEASONS or not (year.isascii() and year.isdigit() and len(year) == 4):
        return None
    offset = int(year) - 1900
    return f"{offset}{_SEASONS[season]}" if 100 <= offset <= 199 else None


def offer_number(value: object) -> int | None:
    """courseOfferNumber as an int: an int (a JSON true is not one) or a string of digits; else None."""
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str) and value.strip().isascii() and value.strip().isdigit():
        return int(value.strip())
    return None


def _required_text(value: object, name: str) -> str:
    if not isinstance(value, str) or not value.strip():
        raise _Unusable(f"{name} is missing or not text")
    return value.strip()


def _optional_text(value: object, name: str) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str):
        raise _Unusable(f"{name} is not text")
    return value.strip() or None


def listing_name(subject: object, catalog: object) -> str:
    """("CS", "135") -> "CS 135", the course id every table uses. Raises _Unusable."""
    name = f"{_required_text(subject, 'subjectCode').upper()} {_required_text(catalog, 'catalogNumber').upper()}"
    if len(name) > _MAX_LISTING:
        raise _Unusable(f"course code {name!r:.40} is longer than {_MAX_LISTING}")
    return name


@dataclass(frozen=True)
class ListingIndex:
    """One term's listings, from /v3/Courses/{term}: which "SUBJ CAT" a class is filed under.

    Cross-listed courses share one numeric courseId and differ by
    courseOfferNumber (CS 687 and CM 730 are offers 1 and 2 of 000626), so a
    class goes to the listing of its own offer number (B-28). Without a match
    it goes to the course id's only listing, and to none when there are
    several: guessing would file one listing's classes under the other.
    """

    by_offer: Mapping[tuple[str, int], str]
    by_course: Mapping[str, tuple[str, ...]]

    @classmethod
    def from_courses(cls, courses: Iterable[object]) -> ListingIndex:
        by_offer: dict[tuple[str, int], str] = {}
        by_course: dict[str, list[str]] = {}
        for item in courses:
            if not isinstance(item, dict) or not isinstance(item.get("courseId"), str):
                continue
            try:
                listing = listing_name(item.get("subjectCode"), item.get("catalogNumber"))
            except _Unusable:
                continue
            course_id = item["courseId"].strip()
            names = by_course.setdefault(course_id, [])
            if listing not in names:
                names.append(listing)
            number = offer_number(item.get("courseOfferNumber"))
            if number is not None:
                by_offer.setdefault((course_id, number), listing)
        return cls(by_offer, {course_id: tuple(names) for course_id, names in by_course.items()})

    def __len__(self) -> int:
        return len(self.by_course)

    def listing_for(self, course_id: str, offer: object) -> str | None:
        number = offer_number(offer)
        if number is not None and (course_id, number) in self.by_offer:
            return self.by_offer[course_id, number]
        names = self.by_course.get(course_id, ())
        return names[0] if len(names) == 1 else None


@dataclass(frozen=True)
class CourseRow:
    course_id: str
    subject_code: str
    catalog_number: str
    title: str | None
    description: str | None
    prereqs_text: str | None
    breadth_category: str | None


def parse_course(item: object) -> CourseRow:
    """One /v3/Courses/{term} entry. Credits are not read: UW's lists carry none (B-35)."""
    if not isinstance(item, dict):
        raise _Unusable("course entry is not an object")
    course_id = listing_name(item.get("subjectCode"), item.get("catalogNumber"))
    subject, catalog = course_id.split(" ", 1)
    return CourseRow(
        course_id=course_id,
        subject_code=subject,
        catalog_number=catalog,
        title=_optional_text(item.get("title"), "title"),
        description=_optional_text(item.get("description"), "description"),
        prereqs_text=_optional_text(item.get("requirementsDescription"), "requirementsDescription"),
        breadth_category=BREADTH_CATEGORIES.get(subject),
    )


@dataclass(frozen=True)
class DateRow:
    term_code: str
    category: str | None
    title: str
    description: str | None
    start_date: date | None
    end_date: date | None


@dataclass(frozen=True)
class ParsedDates:
    rows: tuple[DateRow, ...]
    entries: int  # details read, plus items that could not be read at all
    skipped: int


def parse_important_dates(items: Sequence[object]) -> ParsedDates:
    """/v3/ImportantDates, one row per date and term (B-35).

    Each item has a name, a description, an importantDateType and `details`, a
    list holding termName ("Winter 2027"), startDate and endDate for each term
    the date applies to. An item without a name or details, and a detail
    without a readable term or date, is skipped and counted. The type is only a
    label: one that is not text is stored as no category rather than costing
    the date.
    """
    rows: list[DateRow] = []
    entries = skipped = 0
    for item in items:
        try:
            if not isinstance(item, dict):
                raise _Unusable("important date is not an object")
            title = _required_text(item.get("name"), "name")
            description = _optional_text(item.get("description"), "description")
            details = item.get("details")
            if not isinstance(details, list) or not details:
                raise _Unusable("details is missing or not a list")
        except _Unusable:
            entries += 1
            skipped += 1
            continue
        kind = item.get("importantDateType")
        category = (kind.strip()[:_MAX_CATEGORY] or None) if isinstance(kind, str) else None
        for detail in details:
            entries += 1
            try:
                if not isinstance(detail, dict):
                    raise _Unusable("detail is not an object")
                term = term_code_from_name(detail.get("termName"))
                if term is None:
                    raise _Unusable("termName does not name a term")
                start, end = parse_schedule_date(detail.get("startDate")), parse_schedule_date(detail.get("endDate"))
            except (_Unusable, SectionParseError):
                skipped += 1
                continue
            rows.append(DateRow(term, category, title, description, start, end))
    return ParsedDates(tuple(rows), entries, skipped)


# ── Results ────────────────────────────────────────────────────────
@dataclass
class TermSync:
    """What one term's sections sync saw and did; filled in as it goes, so an abort can log it."""

    term: str
    prune: bool
    dry_run: bool
    courses_listed: int = 0
    fetch_failures: int = 0
    classes_seen: int = 0
    parse_failures: int = 0
    unfiled: int = 0
    duplicates: int = 0
    rows: int = 0
    live_before: int | None = None
    written: int = 0
    marked_removed: int = 0
    pruned: bool = False

    @property
    def changed(self) -> int:
        return self.written + self.marked_removed


@dataclass
class CatalogSync:
    start_year: int
    dry_run: bool
    terms_read: list[str] = field(default_factory=list)
    terms_missing: list[str] = field(default_factory=list)
    subjects: int = 0
    entries: int = 0
    skipped: int = 0
    courses: int = 0
    listings: int = 0
    written_subjects: int = 0
    written_courses: int = 0
    written_listings: int = 0

    @property
    def changed(self) -> int:
        return self.written_subjects + self.written_courses + self.written_listings


@dataclass
class DatesSync:
    dry_run: bool
    entries: int = 0
    skipped: int = 0
    rows: int = 0
    dated: int = 0
    replaced: int = 0
    written: int = 0

    @property
    def changed(self) -> int:
        return self.written


# ── Concurrency ────────────────────────────────────────────────────
K = TypeVar("K", bound=Hashable)
V = TypeVar("V")


def fetch_each(keys: Iterable[K], fetch: Callable[[K], V], *, workers: int) -> Iterator[tuple[K, V | OpenDataAPIError]]:
    """fetch(key) for every key on `workers` threads, yielded as each finishes.

    Yields the result, or the OpenDataAPIError the fetch raised; any other
    exception is raised. Closing the iterator early (contextlib.closing)
    cancels the fetches not yet started and waits for the running ones.
    """
    with ThreadPoolExecutor(max_workers=workers, thread_name_prefix="opendata") as pool:
        futures = {pool.submit(fetch, key): key for key in keys}
        try:
            for future in as_completed(futures):
                try:
                    value: V | OpenDataAPIError = future.result()
                except OpenDataAPIError as exc:
                    value = exc
                yield futures[future], value
        finally:
            for future in futures:
                future.cancel()


def _checked_term(term_code: object) -> str:
    if not is_term_code(term_code):
        raise ValueError(f"{term_code!r:.40} is not a term code (1YYT)")
    return str(term_code)


def _count_live_sections(conn: Connection, term: str) -> int:
    return conn.execute(
        text("SELECT count(*) FROM sections WHERE term_code = :term AND removed_at IS NULL"), {"term": term},
    ).scalar_one()


def _write_in_chunks(conn: Connection, rows: Sequence[dict[str, Any]], statement: Callable[[list[dict[str, Any]]], Any]) -> int:
    written = 0
    for start in range(0, len(rows), _WRITE_CHUNK):
        written += conn.execute(statement(list(rows[start:start + _WRITE_CHUNK]))).rowcount
    return written


def _upsert_subjects(values: list[dict[str, Any]]) -> Any:
    table = Subject.__table__
    statement = insert(table).values(values)
    return statement.on_conflict_do_update(
        index_elements=[table.c.code], set_={"name": func.coalesce(statement.excluded.name, table.c.name)},
    )


def _upsert_courses(values: list[dict[str, Any]]) -> Any:
    """UW's newest listing decides the requirements; a field it leaves empty keeps its stored value.

    Credits are not in the statement at all, so whatever holds them is never overwritten (B-35).
    """
    table = Course.__table__
    statement = insert(table).values(values)
    new, old = statement.excluded, table.c
    return statement.on_conflict_do_update(
        index_elements=[old.course_id],
        set_={
            "subject_code": new.subject_code,
            "catalog_number": new.catalog_number,
            "title": func.coalesce(new.title, old.title),
            "description": func.coalesce(new.description, old.description),
            "prereqs_text": new.prereqs_text,
            "breadth_category": func.coalesce(new.breadth_category, old.breadth_category),
            "last_updated": new.last_updated,
        },
    )


def _insert_listings(values: list[dict[str, Any]]) -> Any:
    table = CourseAvailability.__table__
    return insert(table).values(values).on_conflict_do_nothing(index_elements=[table.c.course_id, table.c.term_code])


def _insert_dates(values: list[dict[str, Any]]) -> Any:
    return insert(ImportantDate.__table__).values(values)


# ── The client ─────────────────────────────────────────────────────
class OpenDataFetcher:
    """Reads UW OpenData v3 for the sync jobs, and writes what it reads (see the module doc)."""

    # Pauses before the second and third attempt at a request UW failed or rate-limited.
    RETRY_PAUSES: tuple[float, ...] = (2.0, 8.0)

    def __init__(self) -> None:
        self.logger = logging.getLogger("OpenDataFetcher")
        self.logger.info("OpenDataFetcher initialized. Key pool stats: %s keys tracked.",
                         get_pool_stats().get("total_keys"))

    # ── Reads ──────────────────────────────────────────────────────
    def _get(self, path: str, *, read_timeout: float = READ_TIMEOUT_S) -> Any:
        """The body of a fresh GET of `path`; raises UwNotFound, UwUnavailable."""
        retries = 0
        while True:
            result = uw_api_fetch(path, skip_cache=True, read_timeout=read_timeout)
            if result.ok:
                return result.data
            if result.status is UwStatus.NOT_FOUND:
                raise UwNotFound(f"{path}: UW has no such resource")
            failure = UwUnavailable(path, result.status, result.detail)
            if not failure.retryable or retries == len(self.RETRY_PAUSES):
                raise failure
            pause = self.RETRY_PAUSES[retries]
            retries += 1
            self.logger.info("Retrying %s in %.0f s: %s", path, pause, failure)
            time.sleep(pause)

    def _list(self, path: str, *, read_timeout: float = READ_TIMEOUT_S) -> list[Any]:
        body = self._get(path, read_timeout=read_timeout)
        if not isinstance(body, list):
            raise UwBadShape(f"{path}: expected a JSON list, got {type(body).__name__}")
        return body

    def fetch_terms(self) -> list[Any]:
        return self._list("/v3/Terms")

    def fetch_current_term(self) -> dict[str, Any]:
        body = self._get("/v3/Terms/current")
        if not isinstance(body, dict):
            raise UwBadShape(f"/v3/Terms/current: expected a JSON object, got {type(body).__name__}")
        return body

    def fetch_subjects(self) -> list[Any]:
        return self._list("/v3/Subjects")

    def fetch_courses_by_term(self, term_code: str) -> list[Any]:
        return self._list(f"/v3/Courses/{_checked_term(term_code)}", read_timeout=TERM_LIST_READ_TIMEOUT_S)

    def fetch_scheduled_courses(self, term_code: str) -> list[Any]:
        """The numeric course ids UW has classes for in the term."""
        return self._list(f"/v3/ClassSchedules/{_checked_term(term_code)}", read_timeout=TERM_LIST_READ_TIMEOUT_S)

    def fetch_schedule_by_course_id(self, term_code: str, course_id: str) -> list[Any]:
        if not _UW_COURSE_ID.fullmatch(course_id):
            raise UwBadShape(f"{course_id!r:.40} is not a UW course id")
        return self._list(f"/v3/ClassSchedules/{_checked_term(term_code)}/{course_id}")

    def fetch_important_dates(self) -> list[Any]:
        return self._list("/v3/ImportantDates", read_timeout=TERM_LIST_READ_TIMEOUT_S)

    def _abort(self, error: type[SyncAborted], what: str, reason: str, counts: object) -> NoReturn:
        self.logger.error("%s ABORTED, nothing written: %s | %s", what, reason, counts)
        raise error(f"{what}: {reason}")

    # ── Sections ───────────────────────────────────────────────────
    def sync_term(self, db_session: Session, term_code: str, *, prune: bool, dry_run: bool = False,
                  workers: int = FETCH_WORKERS) -> TermSync:
        """Write one term's sections as UW lists them now.

        Refuses to write when UW has no schedule for the term (TermNotPublished),
        when more than 5% of the course fetches fail, when nothing parses, and
        when more than 2% of the classes cannot be parsed or filed under a
        listing. Each class is filed under the listing of its own offer number.

        prune=True, for an active term: also refuses a result below 80% of the
        term's live rows, and marks removed the classes UW no longer lists,
        unless a course fetch failed (that course's classes are then unknown).
        prune=False, for past terms: upserts only.
        """
        term = _checked_term(term_code)
        started = datetime.now(UTC)  # the rows' fetch time: the oldest of the responses behind them
        result = TermSync(term=term, prune=prune, dry_run=dry_run)
        what = f"Sections sync for term {term}"
        self.logger.info("%s started%s", what, " (dry run)" if dry_run else "")

        try:
            listings = ListingIndex.from_courses(self.fetch_courses_by_term(term))
        except UwNotFound:
            self._abort(TermNotPublished, what, "UW has no course list for the term", result)
        if not listings:
            self._abort(ScheduleSyncAborted, what, "UW's course list for the term is empty", result)
        course_ids, bad_ids = self._scheduled_course_ids(term, what, result)
        payloads = self._fetch_classes(term, course_ids, bad_ids, workers, what, result)
        rows, seen = self._parse_classes(term, payloads, listings, result)

        if not rows:
            self._abort(ScheduleSyncAborted, what, "no sections parsed", result)
        skipped = result.parse_failures + result.unfiled
        if skipped > MAX_SKIPPED_SHARE * result.classes_seen:
            self._abort(ScheduleSyncAborted, what,
                        f"{skipped} of {result.classes_seen} classes could not be parsed or filed", result)
        return self._write_term(db_session, rows, seen, started, what, result)

    def _scheduled_course_ids(self, term: str, what: str, result: TermSync) -> tuple[list[str], int]:
        try:
            listed = self.fetch_scheduled_courses(term)
        except UwNotFound:
            self._abort(TermNotPublished, what, "UW lists no scheduled courses for the term", result)
        valid = [value.strip() for value in listed
                 if isinstance(value, str) and _UW_COURSE_ID.fullmatch(value.strip())]
        ids = list(dict.fromkeys(valid))
        result.courses_listed = len(ids)
        if not listed:
            self._abort(TermNotPublished, what, "UW lists no scheduled courses for the term", result)
        if not ids:
            self._abort(ScheduleSyncAborted, what,
                        f"none of the {len(listed)} entries UW lists as scheduled courses is a course id", result)
        # An entry that is not a course id is a course whose classes cannot be fetched: a failed fetch.
        return ids, len(listed) - len(valid)

    def _fetch_classes(self, term: str, course_ids: list[str], bad_ids: int, workers: int,
                       what: str, result: TermSync) -> dict[str, list[Any]]:
        attempted = len(course_ids) + bad_ids
        allowed = MAX_FETCH_FAILURE_SHARE * attempted
        result.fetch_failures = bad_ids
        payloads: dict[str, list[Any]] = {}
        answers = fetch_each(course_ids, lambda course_id: self.fetch_schedule_by_course_id(term, course_id),
                             workers=workers)
        with closing(answers):
            for done, (course_id, answer) in enumerate(answers, start=1):
                if isinstance(answer, OpenDataAPIError):
                    result.fetch_failures += 1
                    if result.fetch_failures <= _LOGGED_PER_KIND:
                        self.logger.warning("%s: fetching course %s failed: %s", what, course_id, answer)
                    if result.fetch_failures > allowed:
                        self._abort(ScheduleSyncAborted, what,
                                    f"{result.fetch_failures} of {attempted} course fetches failed "
                                    f"(the limit is {MAX_FETCH_FAILURE_SHARE:.0%})", result)
                else:
                    payloads[course_id] = answer
                if done % 500 == 0:
                    self.logger.info("%s: fetched %d of %d courses", what, done, len(course_ids))
        if result.fetch_failures:
            self.logger.warning("%s: %d of %d course fetches failed", what, result.fetch_failures, attempted)
        return payloads

    def _parse_classes(self, term: str, payloads: Mapping[str, list[Any]], listings: ListingIndex,
                       result: TermSync) -> tuple[list[SectionRow], set[int]]:
        rows: dict[int, SectionRow] = {}
        seen: set[int] = set()  # every class UW lists, parsed or not: never marked removed
        for course_id in sorted(payloads):  # a fixed order, so the first of two duplicates is always the same
            for item in payloads[course_id]:
                result.classes_seen += 1
                if not isinstance(item, dict):
                    self._count_parse_failure(term, course_id, "the class is not an object", result)
                    continue
                number = item.get("classNumber")
                if isinstance(number, int) and not isinstance(number, bool):
                    seen.add(number)
                own_id = item.get("courseId")
                listing = listings.listing_for(own_id.strip() if isinstance(own_id, str) else course_id,
                                               item.get("courseOfferNumber"))
                if listing is None:
                    result.unfiled += 1
                    if result.unfiled <= _LOGGED_PER_KIND:
                        self.logger.warning("Term %s: class %r of course %s matches no listing in the term's "
                                            "course list", term, number, course_id)
                    continue
                try:
                    row = parse_class_schedule(item, term, listing)
                except SectionParseError as exc:
                    self._count_parse_failure(term, course_id, str(exc), result)
                    continue
                if row.class_number in rows:
                    result.duplicates += 1
                    continue
                rows[row.class_number] = row
        result.rows = len(rows)
        if result.parse_failures or result.unfiled or result.duplicates:
            self.logger.warning("Term %s: of %d classes, %d could not be parsed, %d could not be filed under a "
                                "listing and %d were listed twice", term, result.classes_seen,
                                result.parse_failures, result.unfiled, result.duplicates)
        return list(rows.values()), seen

    def _count_parse_failure(self, term: str, course_id: str, reason: str, result: TermSync) -> None:
        result.parse_failures += 1
        if result.parse_failures <= _LOGGED_PER_KIND:
            self.logger.warning("Term %s: a class of course %s could not be parsed: %s", term, course_id, reason)

    def _write_term(self, db_session: Session, rows: list[SectionRow], seen: set[int], started: datetime,
                    what: str, result: TermSync) -> TermSync:
        db_session.rollback()  # the transaction holds this step's work only
        try:
            conn = db_session.connection()
            result.live_before = _count_live_sections(conn, result.term)
            if result.prune and len(rows) < MIN_KEEP_RATIO * result.live_before:
                self._abort(ScheduleSyncAborted, what,
                            f"only {len(rows)} sections fetched but the term has {result.live_before}", result)
            if result.dry_run:
                db_session.rollback()
                self.logger.info("%s, dry run: nothing written | %s", what, result)
                return result
            result.written = upsert_sections(conn, rows, fetched_at=started)
            if result.prune and not result.fetch_failures:
                result.marked_removed = mark_removed(conn, result.term, None, seen, fetched_at=started)
                result.pruned = True
            elif result.prune:
                self.logger.warning("%s: a course fetch failed, so no class was marked removed", what)
            db_session.commit()
        except BaseException:
            db_session.rollback()
            result.written = result.marked_removed = 0
            result.pruned = False
            raise
        self.logger.info("%s done: %d sections written, %d marked removed (%d live before) | %s",
                         what, result.written, result.marked_removed, result.live_before, result)
        return result

    def history_terms(self, *, years_back: int = HISTORY_YEARS, max_terms: int = HISTORY_MAX_TERMS) -> list[str]:
        """UW's terms from `years_back` years ago up to its current term that have a schedule, newest first."""
        current = self.fetch_current_term().get("termCode")
        if not is_term_code(current):
            raise UwBadShape(f"/v3/Terms/current: {current!r:.40} is not a term code")
        first_year = datetime.now(UTC).year - years_back
        candidates = sorted(
            {item["termCode"] for item in self.fetch_terms()
             if isinstance(item, dict) and is_term_code(item.get("termCode"))
             and first_year <= term_year(item["termCode"]) and item["termCode"] <= current},
            reverse=True,
        )
        published: list[str] = []
        for term in candidates:
            if len(published) == max_terms:
                break
            try:
                listed = bool(self.fetch_scheduled_courses(term))
            except UwNotFound:
                listed = False
            if listed:
                published.append(term)
            else:
                self.logger.info("Term %s has no schedule at UW; left out of the history", term)
        return published

    def sync_schedule_history(self, db_session: Session, *, terms: Sequence[str] | None = None,
                              years_back: int = HISTORY_YEARS, max_terms: int = HISTORY_MAX_TERMS,
                              max_workers: int = FETCH_WORKERS, dry_run: bool = False) -> dict[str, TermSync]:
        """Upsert past terms' sections for offering history (B-14); nothing is ever marked removed.

        `terms` defaults to history_terms(). Each term is written in its own
        transaction, and the first term that fails stops the run with its error
        (worker/cron_jobs.py passes one term at a time and records each).
        """
        planned = list(terms) if terms is not None else self.history_terms(years_back=years_back, max_terms=max_terms)
        return {term: self.sync_term(db_session, term, prune=False, dry_run=dry_run, workers=max_workers)
                for term in planned}

    # ── Catalogue ──────────────────────────────────────────────────
    def sync_catalog(self, db_session: Session, *, start_year: int, dry_run: bool = False) -> CatalogSync:
        """Subjects, courses and course_availability from UW, in one transaction.

        Reads every term UW lists from `start_year` to next year, newest first.
        A course's row comes from the newest term that lists it, and
        course_availability records each term that lists it. A field UW leaves
        empty keeps its stored value, except the requirements, which UW's newest
        listing decides; credits are never written (B-35). A term UW has no list
        for (404) is skipped. Any other failure, no subject, no course in any
        term, or more than 2% of the entries unusable writes nothing.
        """
        result = CatalogSync(start_year=start_year, dry_run=dry_run)
        what = f"Catalogue sync from {start_year}"
        subjects = self._parse_subjects(self.fetch_subjects())
        result.subjects = len(subjects)
        if not subjects:
            self._abort(SyncAborted, what, "UW listed no subjects", result)

        last_year = datetime.now(UTC).year + 1
        terms = sorted({item["termCode"] for item in self.fetch_terms()
                        if isinstance(item, dict) and is_term_code(item.get("termCode"))
                        and start_year <= term_year(item["termCode"]) <= last_year}, reverse=True)
        courses: dict[str, CourseRow] = {}
        listed: set[tuple[str, str]] = set()
        for term in terms:
            try:
                entries = self.fetch_courses_by_term(term)
            except UwNotFound:
                result.terms_missing.append(term)
                continue
            result.terms_read.append(term)
            for entry in entries:
                result.entries += 1
                try:
                    row = parse_course(entry)
                except _Unusable as exc:
                    result.skipped += 1
                    if result.skipped <= _LOGGED_PER_KIND:
                        self.logger.warning("%s: an entry of term %s is unusable: %s", what, term, exc)
                    continue
                courses.setdefault(row.course_id, row)  # newest term first: the first row is the newest
                listed.add((row.course_id, term))
        result.courses, result.listings = len(courses), len(listed)
        if not courses:
            self._abort(SyncAborted, what, f"UW listed no courses in any of the terms {terms}", result)
        if result.skipped > MAX_SKIPPED_SHARE * result.entries:
            self._abort(SyncAborted, what, f"{result.skipped} of {result.entries} course entries are unusable", result)
        if dry_run:
            self.logger.info("%s, dry run: nothing written | %s", what, result)
            return result

        now = datetime.now(UTC)
        course_values = [{**vars(row), "last_updated": now} for row in courses.values()]
        listing_values = [{"course_id": course_id, "term_code": term} for course_id, term in sorted(listed)]
        db_session.rollback()
        try:
            conn = db_session.connection()
            result.written_subjects = _write_in_chunks(conn, subjects, _upsert_subjects)
            result.written_courses = _write_in_chunks(conn, course_values, _upsert_courses)
            result.written_listings = _write_in_chunks(conn, listing_values, _insert_listings)
            db_session.commit()
        except BaseException:
            db_session.rollback()
            raise
        self.logger.info("%s done: %d subjects, %d courses and %d new term listings written | %s",
                         what, result.written_subjects, result.written_courses, result.written_listings, result)
        return result

    def _parse_subjects(self, items: Sequence[object]) -> list[dict[str, Any]]:
        subjects: dict[str, dict[str, Any]] = {}
        for item in items:
            try:
                if not isinstance(item, dict):
                    raise _Unusable("subject is not an object")
                code = _required_text(item.get("code"), "code").upper()
                if len(code) > _MAX_SUBJECT:
                    raise _Unusable(f"subject code {code!r:.40} is longer than {_MAX_SUBJECT}")
                name = _optional_text(item.get("name"), "name") or _optional_text(item.get("description"), "description")
            except _Unusable as exc:
                self.logger.warning("Catalogue sync: a subject is unusable: %s", exc)
                continue
            subjects.setdefault(code, {"code": code, "name": name})
        return list(subjects.values())

    # ── Important dates ────────────────────────────────────────────
    def sync_important_dates(self, db_session: Session, *, dry_run: bool = False) -> DatesSync:
        """Replace important_dates with UW's list, one row per date and term (B-35).

        The old rows are deleted and the new ones inserted in one transaction,
        and only when the parse is plausible: no row, fewer than the job's
        content check accepts with a start date (90%), or more than 10% of the
        entries unusable writes nothing (the old job truncated first and stored
        552 rows without a date).
        """
        what = "Important dates sync"
        parsed = parse_important_dates(self.fetch_important_dates())
        result = DatesSync(dry_run=dry_run, entries=parsed.entries, skipped=parsed.skipped, rows=len(parsed.rows),
                           dated=sum(1 for row in parsed.rows if row.start_date is not None))
        if not parsed.rows:
            self._abort(SyncAborted, what, "no important date could be read", result)
        if result.dated < MIN_DATED_SHARE * result.rows:
            self._abort(SyncAborted, what, f"only {result.dated} of {result.rows} important dates have a start date "
                        f"(at least {MIN_DATED_SHARE:.0%} must)", result)
        if parsed.skipped > MAX_SKIPPED_DATE_SHARE * parsed.entries:
            self._abort(SyncAborted, what, f"{parsed.skipped} of {parsed.entries} entries are unusable", result)
        if dry_run:
            self.logger.info("%s, dry run: nothing written | %s", what, result)
            return result

        now = datetime.now(UTC)
        values = [{**vars(row), "last_updated": now} for row in parsed.rows]
        db_session.rollback()
        try:
            conn = db_session.connection()
            result.replaced = conn.execute(ImportantDate.__table__.delete()).rowcount
            result.written = _write_in_chunks(conn, values, _insert_dates)
            db_session.commit()
        except BaseException:
            db_session.rollback()
            raise
        self.logger.info("%s done: %d rows replaced by %d | %s", what, result.replaced, result.written, result)
        return result

    # ── Wave 0, kept for tests/hotfix ──────────────────────────────
    # run_full_sync (coursematch/pipeline/full_opendata_sync.py) calls these
    # two names, and tests/hotfix/test_h7_worker_jobs.py stubs them.
    run_total_hydration = sync_important_dates
    fetch_complete_catalog = sync_catalog

    # sync_live_schedule is the wave-0 bulk sync, unchanged: tests/hotfix
    # (test_h5_sync_safety.py, test_h5_on_demand_refresh.py) pins its
    # statements, and tests/test_section_writers.py compares its rows as the
    # "bulk sync". It writes the 16 pre-set-A columns and deletes the classes
    # UW no longer lists. Only the wave-0 command
    # `python -m worker.cron_jobs sync-sections-all-terms` runs it; the crontab
    # runs `run sync-sections` (sync_term) instead. Delete it with those tests.

    # ── Safety limits for sync_live_schedule ──────────────────────────
    # More than this share of course fetches failing means UW or the key pool
    # is in trouble: write nothing.
    SCHEDULE_MAX_FETCH_FAILURE_SHARE = 0.05
    # More than this share of classes that cannot be parsed or filed means the
    # payload changed shape: write nothing.
    SCHEDULE_MAX_SKIPPED_SHARE = 0.02
    # A term never shrinks this much between two runs: write nothing.
    SCHEDULE_MIN_KEEP_RATIO = 0.8
    SCHEDULE_UPSERT_CHUNK = 500

    def sync_live_schedule(self, db_session, term_code: str | None = None, *, dry_run: bool = False) -> int:
        """Replace one term's rows in `sections` with what UW lists now.

        Order of work, so a failed or empty fetch can never empty a term:

        1. Fetch the term's course list, the scheduled course ids and every
           course's classes. No database access in this phase.
        2. Parse every class with the shared parser (coursematch.domain.section_parser).
        3. Refuse to write (raise ScheduleSyncAborted) when the result is
           implausible: no scheduled courses, no rows, too many failed fetches,
           too many classes that could not be parsed or filed, or far fewer
           rows than the term holds now.
        4. In ONE transaction: upsert every row on (term_code, class_number),
           then delete the term's rows for classes UW no longer lists. The
           delete is skipped when any course fetch failed, because the state of
           that course's classes is unknown. Any error rolls the whole
           transaction back and is re-raised.

        Returns the number of rows written. The full counts of the last run
        are in `self.last_schedule_sync`. `dry_run=True` does steps 1 to 3,
        reads the current row count, and writes nothing.
        """
        if not term_code:
            current = self.fetch_current_term()
            term_code = current.get("termCode")
        term_code = str(term_code or "").strip()
        if not term_code:
            raise ScheduleSyncAborted("no term code to sync")

        self.logger.info(f"Syncing live schedule for term {term_code}{' (dry run)' if dry_run else ''}...")
        stats = {
            "term_code": term_code, "dry_run": dry_run,
            "courses_listed": 0, "courses_fetched": 0, "fetch_failures": 0,
            "classes_seen": 0, "parse_failures": 0, "unfiled": 0, "duplicates": 0,
            "rows": 0, "existing_before": None, "written": 0, "deleted": 0, "pruned": False,
        }
        self.last_schedule_sync = stats

        def abort(reason: str):
            self.logger.error(f"Schedule sync for term {term_code} ABORTED, nothing written: {reason} | {stats}")
            raise ScheduleSyncAborted(f"term {term_code}: {reason}")

        # ── 1. Fetch everything first ─────────────────────────────────
        all_courses = self.fetch_courses_by_term(term_code)
        # A numeric courseId can be several listings (CS 687 and CM 730 share
        # 000626); the class's courseOfferNumber says which one it belongs to.
        by_offer, by_id = {}, {}
        for c in all_courses or []:
            if not isinstance(c, dict):
                continue
            cid, sub, cat = c.get("courseId"), c.get("subjectCode"), c.get("catalogNumber")
            if cid and sub and cat:
                by_id[str(cid)] = f"{sub} {cat}"
                by_offer[(str(cid), c.get("courseOfferNumber"))] = f"{sub} {cat}"

        scheduled_ids = self.fetch_scheduled_courses(term_code)
        if not isinstance(scheduled_ids, list):
            scheduled_ids = []
        scheduled_ids = list(dict.fromkeys(str(cid) for cid in scheduled_ids if cid))
        stats["courses_listed"] = len(scheduled_ids)
        self.logger.info(f"Found {len(scheduled_ids)} scheduled courses.")
        if not scheduled_ids:
            abort("UW listed no scheduled courses")

        def fetch_process_schedule(course_id):
            return self.fetch_schedule_by_course_id(term_code, course_id)

        payloads = {}
        failed_ids = []
        # Using 50 threads to blast through the schedule endpoints utilizing all 100 API keys
        with concurrent.futures.ThreadPoolExecutor(max_workers=50) as executor:
            future_to_cid = {executor.submit(fetch_process_schedule, cid): cid for cid in scheduled_ids}
            for i, future in enumerate(concurrent.futures.as_completed(future_to_cid)):
                if i > 0 and i % 100 == 0:
                    self.logger.info(f"Schedule Sync: Fetched {i}/{len(scheduled_ids)}...")
                cid = future_to_cid[future]
                try:
                    schedule = future.result()
                    if not isinstance(schedule, list):
                        raise OpenDataAPIError(f"unexpected payload type {type(schedule).__name__}")
                    payloads[cid] = schedule
                except OpenDataAPIError as e:
                    failed_ids.append(cid)
                    if len(failed_ids) <= 5:
                        self.logger.warning(f"Schedule fetch failed for course {cid} (term {term_code}): {e}")

        stats["courses_fetched"] = len(payloads)
        stats["fetch_failures"] = len(failed_ids)
        if failed_ids:
            self.logger.warning(
                f"Schedule sync term {term_code}: {len(failed_ids)} of {len(scheduled_ids)} course fetches failed."
            )
        if len(failed_ids) > self.SCHEDULE_MAX_FETCH_FAILURE_SHARE * len(scheduled_ids):
            abort(f"{len(failed_ids)} of {len(scheduled_ids)} course fetches failed")

        # ── 2. Parse ──────────────────────────────────────────────────
        rows_by_class = {}
        listed_class_numbers = set()  # every class UW still lists, parsed or not: never deleted
        for cid, schedule in payloads.items():
            for item in schedule:
                stats["classes_seen"] += 1
                class_num = item.get("classNumber") if isinstance(item, dict) else None
                if isinstance(class_num, int) and not isinstance(class_num, bool):
                    listed_class_numbers.add(class_num)
                course_id_display = None
                if isinstance(item, dict):
                    item_cid = str(item.get("courseId") or cid)
                    course_id_display = by_offer.get((item_cid, item.get("courseOfferNumber"))) or by_id.get(item_cid)
                if not course_id_display:
                    stats["unfiled"] += 1
                    if stats["unfiled"] <= 5:
                        self.logger.warning(f"Schedule sync term {term_code}: class {class_num} of course {cid} is not in the term's course list.")
                    continue
                try:
                    row = parse_class_schedule_item(item, term_code=term_code, course_id=course_id_display)
                except SectionParseError as e:
                    stats["parse_failures"] += 1
                    if stats["parse_failures"] <= 5:
                        self.logger.warning(f"Schedule sync term {term_code}: could not parse a class of {course_id_display}: {e}")
                    continue
                if row["class_number"] in rows_by_class:
                    stats["duplicates"] += 1
                rows_by_class[row["class_number"]] = row

        # Class-number order: the on-demand refresh writes in the same order, so the
        # two writers take row locks in one order and cannot deadlock each other.
        rows = sorted(rows_by_class.values(), key=lambda r: r["class_number"])
        stats["rows"] = len(rows)
        skipped = stats["parse_failures"] + stats["unfiled"]
        if skipped or stats["duplicates"]:
            self.logger.warning(
                f"Schedule sync term {term_code}: {stats['parse_failures']} classes failed to parse, "
                f"{stats['unfiled']} could not be filed under a course, {stats['duplicates']} were listed twice "
                f"(of {stats['classes_seen']})."
            )

        # ── 3. Refuse implausible results ─────────────────────────────
        if not rows:
            abort("no sections parsed")
        if skipped > self.SCHEDULE_MAX_SKIPPED_SHARE * stats["classes_seen"]:
            abort(f"{skipped} of {stats['classes_seen']} classes could not be parsed or filed")

        # ── 4. One transaction ────────────────────────────────────────
        # Start clean: this transaction must hold this step's work only.
        db_session.rollback()
        try:
            existing = db_session.execute(
                text("SELECT COUNT(*) FROM sections WHERE term_code = :tc"), {"tc": term_code}
            ).scalar() or 0
            stats["existing_before"] = existing
            if len(rows) < self.SCHEDULE_MIN_KEEP_RATIO * existing:
                abort(f"only {len(rows)} sections fetched but the term has {existing}")

            if dry_run:
                db_session.rollback()
                self.logger.info(f"Dry run for term {term_code}: nothing written. {stats}")
                return 0

            for start in range(0, len(rows), self.SCHEDULE_UPSERT_CHUNK):
                chunk = rows[start:start + self.SCHEDULE_UPSERT_CHUNK]
                db_session.execute(
                    text(build_section_upsert_sql(len(chunk), update_course_id=True)),
                    section_upsert_params(chunk),
                )
            stats["written"] = len(rows)

            if failed_ids:
                self.logger.warning(
                    f"Schedule sync term {term_code}: {len(failed_ids)} course fetches failed, "
                    f"so removed classes were NOT pruned this run."
                )
            else:
                result = db_session.execute(
                    text("DELETE FROM sections WHERE term_code = :tc AND class_number NOT IN :keep")
                    .bindparams(bindparam("keep", expanding=True)),
                    {"tc": term_code, "keep": sorted(listed_class_numbers)},
                )
                stats["deleted"] = max(result.rowcount or 0, 0)
                stats["pruned"] = True

            db_session.commit()
        except ScheduleSyncAborted:
            db_session.rollback()
            raise
        except Exception as e:
            db_session.rollback()
            stats["written"] = stats["deleted"] = 0
            stats["pruned"] = False
            self.logger.error(
                f"Schedule sync for term {term_code} FAILED and was rolled back, nothing changed: "
                f"{type(e).__name__}: {str(e)[:300]} | {stats}"
            )
            raise

        self.logger.info(
            f"✅ Synced {stats['written']} sections for term {term_code} "
            f"(had {existing}, removed {stats['deleted']}, fetch failures {stats['fetch_failures']}, "
            f"parse failures {stats['parse_failures']}, unfiled {stats['unfiled']})."
        )
        return stats["written"]
