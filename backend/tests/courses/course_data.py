"""Seeds for the course route tests, and a stand-in for the UW client's get_class_schedule.

The migrated test database holds the four supported_terms rows production had
(alembic/versions/0001_baseline.py): Winter 2027 (1271) active and the
default, 1275, 1265 and 1261 inactive. Courses, sections, professors and
reviews are added per test. Sections are written with the shared writer
(coursematch.domain.sections), as UW's recorded answers would be.
"""

from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import quote

from sqlalchemy import Engine, text

from coursematch.api.uw_api_pool import Deadline, UwResult, UwStatus
from coursematch.domain.sections import (
    SectionRow,
    parse_class_schedule,
    upsert_sections,
)
from tests.uw_recordings import load_class_schedule, load_recording

TERM = "1271"  # active, the default
OLD_TERM = "1261"  # known, not active
UNKNOWN_TERM = "1269"  # well formed, not in supported_terms

# How the recorded classes of a listing are filed (tests/fixtures/uw_class_schedules).
CROSS_LISTED = "1271_000626_CS687_CM730"
CROSS_LISTED_OFFERS = {"CS 687": 1, "CM 730": 2}


def ago(seconds: float) -> datetime:
    return datetime.now(UTC) - timedelta(seconds=seconds)


def course_url(listing: str, route: str = "") -> str:
    """'/api/courses/CS%20135/sections' for course_url('CS 135', '/sections')."""
    return f"/api/courses/{quote(listing)}{route}"


def recorded_classes(listing: str, term: str = TERM) -> list[dict[str, Any]]:
    """UW's recorded answer for one listing; for CS 687 and CM 730, only that listing's own class."""
    if listing in CROSS_LISTED_OFFERS:
        return [item for item in load_recording(CROSS_LISTED)
                if item["courseOfferNumber"] == CROSS_LISTED_OFFERS[listing]]
    subject, catalog = listing.split()
    return load_class_schedule(term, subject, catalog)


def add_course(engine: Engine, course_id: str, *, title: str | None = None, description: str | None = None,
               rating_liked: float | None = None) -> None:
    subject, catalog = course_id.split()
    title = title or f"Course {course_id}"
    with engine.begin() as conn:
        conn.execute(text("""
            INSERT INTO courses (course_id, subject_code, catalog_number, title, description, search_vector)
            VALUES (:cid, :subject, :catalog, :title, :description,
                    to_tsvector('english', :cid || ' ' || :title || ' ' || coalesce(:description, '')))
        """), {"cid": course_id, "subject": subject, "catalog": catalog, "title": title, "description": description})
        if rating_liked is not None:
            conn.execute(text("""
                INSERT INTO course_ratings (course_id, rating_liked, filled_count) VALUES (:cid, :liked, 12)
            """), {"cid": course_id, "liked": rating_liked})


def store_classes(engine: Engine, listing: str, classes: list[dict[str, Any]], *, fetched_at: datetime,
                  term: str = TERM) -> list[SectionRow]:
    """Write `classes` as `listing`'s sections in `term`, stamped `fetched_at`, with the shared writer."""
    rows = [parse_class_schedule(item, term, listing) for item in classes]
    with engine.begin() as conn:
        upsert_sections(conn, rows, fetched_at=fetched_at)
    return rows


def stored_sections(engine: Engine, listing: str, term: str = TERM) -> dict[int, dict[str, Any]]:
    """Every stored row of a listing in a term, removed ones included, by class number."""
    with engine.connect() as conn:
        rows = conn.execute(
            text("SELECT * FROM sections WHERE course_id = :listing AND term_code = :term"),
            {"listing": listing, "term": term},
        ).mappings()
        return {row["class_number"]: dict(row) for row in rows}


def ok(classes: list[dict[str, Any]], *, fetched_at: datetime | None = None, cached: bool = False) -> UwResult:
    return UwResult(UwStatus.OK, classes, fetched_at or datetime.now(UTC), cached=cached)


def failed(status: UwStatus, detail: str = "scripted failure") -> UwResult:
    return UwResult(status, detail=detail)


@dataclass(frozen=True)
class UwCall:
    listing: str
    term: str
    deadline: Deadline | None
    filter_offer: bool


@dataclass
class FakeUw:
    """Stands in for get_class_schedule: one scripted answer per listing, and every call made.

    A listing with no answer gets not_found, as UW answers for a course with no
    classes in the term.
    """

    answers: dict[str, UwResult] = field(default_factory=dict)
    calls: list[UwCall] = field(default_factory=list)

    def answer(self, listing: str, result: UwResult) -> None:
        self.answers[listing] = result

    def __call__(self, subject: str, catalog: str, term: str, *, filter_offer: bool = True,
                 skip_cache: bool = False, deadline: Deadline | None = None) -> UwResult:
        listing = f"{subject} {catalog}"
        self.calls.append(UwCall(listing, term, deadline, filter_offer))
        return self.answers.get(listing, failed(UwStatus.NOT_FOUND, "no classes scripted"))
