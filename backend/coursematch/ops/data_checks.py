"""Content checks: is the stored data plausible, whatever the jobs say about themselves.

Each check measures one number from the database and compares it with a fixed
limit. A job is judged by its dataset's checks when it finishes (job_runs), and
GET /health/data shows every check's current result (data_health).

The numbers come from a Snapshot, which runs each query at most once, so the
three section checks of a term cost one query. Removed sections (removed_at
set) are not counted: they are kept as history, not served.

docs/RUNBOOK.md lists the limits, the values on 2026-11-20 and what to do when
a check fails.
"""

import datetime as dt
import enum
from collections.abc import Callable
from dataclasses import dataclass

from sqlalchemy import text
from sqlalchemy.engine import Connection


@dataclass(frozen=True)
class SectionCounts:
    live: int
    days_without_time: int
    without_component: int


@dataclass(frozen=True)
class CourseCounts:
    total: int
    without_title: int
    without_description: int
    without_credits: int
    described: int
    described_without_embedding: int


@dataclass(frozen=True)
class DateCounts:
    total: int
    with_start_date: int


class Snapshot:
    """The counts the checks read, each queried at most once, all on one connection."""

    def __init__(self, conn: Connection, now: dt.datetime):
        if now.tzinfo is None:
            raise ValueError("now must be timezone-aware")
        self.now = now
        self._conn = conn
        self._sections: dict[str, SectionCounts] = {}
        self._courses: CourseCounts | None = None
        self._dates: DateCounts | None = None
        self._ratings_read = False
        self._newest_rating: dt.datetime | None = None

    def sections(self, term: str) -> SectionCounts:
        if term not in self._sections:
            row = self._conn.execute(text("""
                SELECT count(*) AS live,
                       count(*) FILTER (WHERE btrim(coalesce(time_days, '')) <> ''
                                          AND time_start IS NULL) AS days_without_time,
                       count(*) FILTER (WHERE component IS NULL) AS without_component
                FROM sections
                WHERE term_code = :term AND removed_at IS NULL
            """), {"term": term}).one()
            self._sections[term] = SectionCounts(row.live, row.days_without_time, row.without_component)
        return self._sections[term]

    def courses(self) -> CourseCounts:
        if self._courses is None:
            row = self._conn.execute(text("""
                SELECT count(*) AS total,
                       count(*) FILTER (WHERE btrim(coalesce(title, '')) = '') AS without_title,
                       count(*) FILTER (WHERE btrim(coalesce(description, '')) = '') AS without_description,
                       count(*) FILTER (WHERE credits IS NULL) AS without_credits,
                       count(*) FILTER (WHERE btrim(coalesce(description, '')) <> '') AS described,
                       count(*) FILTER (WHERE btrim(coalesce(description, '')) <> ''
                                          AND description_embedding IS NULL) AS described_without_embedding
                FROM courses
            """)).one()
            self._courses = CourseCounts(
                row.total, row.without_title, row.without_description, row.without_credits,
                row.described, row.described_without_embedding,
            )
        return self._courses

    def important_dates(self) -> DateCounts:
        if self._dates is None:
            row = self._conn.execute(text("""
                SELECT count(*) AS total, count(*) FILTER (WHERE start_date IS NOT NULL) AS with_start_date
                FROM important_dates
            """)).one()
            self._dates = DateCounts(row.total, row.with_start_date)
        return self._dates

    def newest_rating(self) -> dt.datetime | None:
        if not self._ratings_read:
            self._newest_rating = self._conn.execute(text("SELECT max(last_updated) FROM course_ratings")).scalar()
            self._ratings_read = True
        return self._newest_rating


class Unit(enum.Enum):
    COUNT = "count"
    SHARE = "share"
    DAYS = "days"


@dataclass(frozen=True)
class CheckResult:
    check: str
    term: str | None
    value: float | None
    limit: float
    ok: bool
    summary: str


Measure = Callable[[Snapshot, str | None], float | None]


@dataclass(frozen=True)
class Check:
    """One measured number and its limit.

    `measure` returns None when there is nothing to measure (a share of zero
    rows, no ratings at all); that fails the check, because it cannot pass.
    """

    name: str
    description: str
    unit: Unit
    limit: float
    at_most: bool
    per_term: bool
    measure: Measure

    def evaluate(self, snapshot: Snapshot, term: str | None = None) -> CheckResult:
        if self.per_term != (term is not None):
            raise ValueError(f"check {self.name} {'needs a' if self.per_term else 'takes no'} term")
        value = self.measure(snapshot, term)
        ok = value is not None and (value <= self.limit if self.at_most else value >= self.limit)
        return CheckResult(self.name, term, value, self.limit, ok, self._summary(value, term))

    def _summary(self, value: float | None, term: str | None) -> str:
        where = f"term {term}: " if term is not None else ""
        bound = "at most" if self.at_most else "at least"
        if self.unit is Unit.SHARE:
            limit, shown = f"{self.limit:.0%}", None if value is None else f"{value:.1%}"
        elif self.unit is Unit.DAYS:
            limit, shown = f"{self.limit:g} days", None if value is None else f"{value:.1f} days"
        else:
            limit, shown = f"{self.limit:g}", None if value is None else f"{value:g}"
        return f"{where}{self.description}: {shown or 'nothing to measure'} (limit: {bound} {limit})"


def _share(part: int, whole: int) -> float | None:
    return None if whole == 0 else part / whole


def _section_counts(snapshot: Snapshot, term: str | None) -> SectionCounts:
    if term is None:
        raise ValueError("section checks need a term")
    return snapshot.sections(term)


def _live_sections(snapshot: Snapshot, term: str | None) -> float:
    return _section_counts(snapshot, term).live


def _share_days_without_time(snapshot: Snapshot, term: str | None) -> float | None:
    counts = _section_counts(snapshot, term)
    return _share(counts.days_without_time, counts.live)


def _share_without_component(snapshot: Snapshot, term: str | None) -> float | None:
    counts = _section_counts(snapshot, term)
    return _share(counts.without_component, counts.live)


def _share_dated(snapshot: Snapshot, _: str | None) -> float | None:
    counts = snapshot.important_dates()
    return _share(counts.with_start_date, counts.total)


def _share_without_title(snapshot: Snapshot, _: str | None) -> float | None:
    counts = snapshot.courses()
    return _share(counts.without_title, counts.total)


def _share_without_description(snapshot: Snapshot, _: str | None) -> float | None:
    counts = snapshot.courses()
    return _share(counts.without_description, counts.total)


def _share_without_credits(snapshot: Snapshot, _: str | None) -> float | None:
    counts = snapshot.courses()
    return _share(counts.without_credits, counts.total)


def _share_described_without_embedding(snapshot: Snapshot, _: str | None) -> float | None:
    counts = snapshot.courses()
    return _share(counts.described_without_embedding, counts.described)


def _newest_rating_age_days(snapshot: Snapshot, _: str | None) -> float | None:
    newest = snapshot.newest_rating()
    if newest is None:
        return None
    return max((snapshot.now - newest).total_seconds(), 0.0) / 86_400


SECTIONS_PRESENT = Check(
    "sections.live", "live sections",
    Unit.COUNT, limit=1, at_most=False, per_term=True, measure=_live_sections,
)
# B-02: the bulk sync once stored every Winter 2027 section with its days and no time.
SECTIONS_DAYS_WITHOUT_TIME = Check(
    "sections.days_without_time", "live sections with meeting days but no start time",
    Unit.SHARE, limit=0.02, at_most=True, per_term=True, measure=_share_days_without_time,
)
# The schedule checks need the component (LEC, TUT, ...) to warn about a missing tutorial (B-23).
SECTIONS_WITHOUT_COMPONENT = Check(
    "sections.without_component", "live sections without a component",
    Unit.SHARE, limit=0.02, at_most=True, per_term=True, measure=_share_without_component,
)
# B-35: the sync stored 552 important dates, none of them with a date.
DATES_WITH_START = Check(
    "important_dates.with_start_date", "important dates that have a start date",
    Unit.SHARE, limit=0.9, at_most=False, per_term=False, measure=_share_dated,
)
COURSES_WITHOUT_TITLE = Check(
    "courses.without_title", "courses without a title",
    Unit.SHARE, limit=0.01, at_most=True, per_term=False, measure=_share_without_title,
)
# About a fifth of the catalogue has no description at UW. A sync that loses the
# field, as one lost credits (B-35), pushes this far past the limit.
COURSES_WITHOUT_DESCRIPTION = Check(
    "courses.without_description", "courses without a description",
    Unit.SHARE, limit=0.35, at_most=True, per_term=False, measure=_share_without_description,
)
# B-35: credits are NULL on every course, so schedule totals read 0.0.
COURSES_WITHOUT_CREDITS = Check(
    "courses.without_credits", "courses without credits",
    Unit.SHARE, limit=0.10, at_most=True, per_term=False, measure=_share_without_credits,
)
# B-10, B-24: 223 described courses had no embedding, so semantic search could not find them.
COURSES_WITHOUT_EMBEDDING = Check(
    "courses.described_without_embedding", "courses with a description but no embedding",
    Unit.SHARE, limit=0.01, at_most=True, per_term=False, measure=_share_described_without_embedding,
)
# B-36: ratings stopped updating on 2026-03-19 and nothing noticed. The UWFlow
# job runs monthly; the limit is twice that.
RATINGS_AGE = Check(
    "ratings.newest_age", "age of the newest course rating",
    Unit.DAYS, limit=62, at_most=True, per_term=False, measure=_newest_rating_age_days,
)
