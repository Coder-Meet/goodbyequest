"""Rows for the monitoring tests, written straight to the test database."""

import datetime as dt
from collections.abc import Iterable

from sqlalchemy import text
from sqlalchemy.engine import Engine

UTC = dt.UTC
NOW = dt.datetime(2026, 11, 20, 12, 0, tzinfo=UTC)


def insert_run(
    db: Engine,
    job: str,
    *,
    term: str | None = None,
    status: str = "succeeded",
    finished_at: dt.datetime | None,
    started_at: dt.datetime | None = None,
    rows: int | None = 1,
) -> None:
    started = started_at or (finished_at - dt.timedelta(minutes=5) if finished_at else NOW)
    with db.begin() as conn:
        conn.execute(text("""
            INSERT INTO job_runs (job, term, started_at, finished_at, status, rows_changed)
            VALUES (:job, :term, :started, :finished, :status, :rows)
        """), {"job": job, "term": term, "started": started, "finished": finished_at,
               "status": status, "rows": rows})


def insert_sections(db: Engine, term: str, rows: Iterable[dict], *, first: int = 1) -> None:
    """Sections of `term`, class numbers from `first`; each dict may set days, start, component and removed."""
    with db.begin() as conn:
        for number, row in enumerate(rows, start=first):
            conn.execute(text("""
                INSERT INTO sections (course_id, term_code, class_number, section_code, time_days,
                                      time_start, component, removed_at)
                VALUES ('CS 135', :term, :number, 'LEC 001', :days, :start, :component, :removed)
            """), {
                "term": term, "number": number,
                "days": row.get("days", "MWF"), "start": row.get("start", dt.time(10, 30)),
                "component": row.get("component", "LEC"), "removed": row.get("removed"),
            })


def good_sections(count: int = 10) -> list[dict]:
    return [{} for _ in range(count)]


def insert_courses(db: Engine, rows: Iterable[dict], *, first: int = 100) -> None:
    """Courses CS <first>, CS <first + 1>, ...; each dict may set title, description, credits and embedded."""
    with db.begin() as conn:
        for number, row in enumerate(rows, start=first):
            embedded = row.get("embedded", True)
            conn.execute(text("""
                INSERT INTO courses (course_id, title, description, credits, description_embedding)
                VALUES (:course_id, :title, :description, :credits,
                        CASE WHEN :embedded THEN array_fill(0.1, ARRAY[768])::vector ELSE NULL END)
            """), {
                "course_id": f"CS {number}", "title": row.get("title", "Designing Functional Programs"),
                "description": row.get("description", "An introduction to programming."),
                "credits": row.get("credits", 0.5), "embedded": embedded,
            })


def good_courses(count: int = 20) -> list[dict]:
    return [{} for _ in range(count)]


def insert_dates(db: Engine, start_dates: Iterable[dt.date | None]) -> None:
    with db.begin() as conn:
        for start in start_dates:
            conn.execute(text("""
                INSERT INTO important_dates (term_code, category, title, start_date)
                VALUES ('1271', 'Deadline', 'Last day to drop', :start)
            """), {"start": start})


def insert_rating(db: Engine, course_id: str, last_updated: dt.datetime) -> None:
    with db.begin() as conn:
        conn.execute(text("""
            INSERT INTO course_ratings (course_id, rating_liked, last_updated)
            VALUES (:course_id, 0.8, :last_updated)
        """), {"course_id": course_id, "last_updated": last_updated})


def insert_beat(db: Engine, name: str, at: dt.datetime) -> None:
    with db.begin() as conn:
        conn.execute(text("INSERT INTO heartbeats (name, at, detail) VALUES (:name, :at, '{}')"),
                     {"name": name, "at": at})


def fresh_everything(db: Engine, now: dt.datetime = NOW) -> None:
    """Data that passes every check, and a recent success for every scheduled job and beat."""
    from coursematch.ops.registry import PROCESSES, SCHEDULED_JOBS

    insert_sections(db, "1271", good_sections())
    insert_courses(db, good_courses())
    insert_dates(db, [dt.date(2027, 1, 15)] * 5)
    insert_rating(db, "CS 100", now - dt.timedelta(days=3))
    for job in SCHEDULED_JOBS:
        insert_run(db, job.name, term="1271" if job.per_term else None,
                   finished_at=now - dt.timedelta(minutes=10))
    for name in PROCESSES:
        insert_beat(db, name, now - dt.timedelta(seconds=30))
