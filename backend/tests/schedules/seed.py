"""Rows for the schedule tests, written straight into the disposable database.

The template database already holds supported_terms as production did on
2026-11-19: 1271 Winter 2027 (active, the default), and 1275, 1265 and 1261
(not active).
"""

from typing import Any

from sqlalchemy import Engine, text

ACTIVE_TERM = "1271"
FINISHED_TERM = "1261"
LATER_TERM = "1275"  # known, not active, and newer than ACTIVE_TERM


def add_course(engine: Engine, course_id: str, *, title: str | None = None, credits: float | None = None,
               antireqs: str | None = None, coreqs: str | None = None) -> None:
    with engine.begin() as conn:
        conn.execute(text(
            "INSERT INTO courses (course_id, title, credits, antireqs_courses, coreqs_text)"
            " VALUES (:cid, :title, :credits, :antireqs, :coreqs)"
        ), {"cid": course_id, "title": title or course_id, "credits": credits, "antireqs": antireqs, "coreqs": coreqs})


def add_section(engine: Engine, course_id: str, class_number: int, code: str, *, term: str = ACTIVE_TERM,
                days: str | None = None, start: str | None = None, end: str | None = None,
                room: str | None = None, instructor: str | None = None, enrolled: int = 0, capacity: int = 0,
                date_start: str | None = None, date_end: str | None = None, removed: bool = False) -> None:
    with engine.begin() as conn:
        conn.execute(text(
            "INSERT INTO sections (course_id, term_code, class_number, section_code, time_days, time_start,"
            " time_end, room, instructor, enrollment_total, enrollment_capacity, date_start, date_end, removed_at)"
            " VALUES (:cid, :term, :cn, :code, :days, :start, :end, :room, :instructor, :enrolled, :capacity,"
            " :date_start, :date_end, CASE WHEN :removed THEN now() END)"
        ), {
            "cid": course_id, "term": term, "cn": class_number, "code": code, "days": days, "start": start,
            "end": end, "room": room, "instructor": instructor, "enrolled": enrolled, "capacity": capacity,
            "date_start": date_start, "date_end": date_end, "removed": removed,
        })


def add_schedule(engine: Engine, user_id: int, *, term: str | None = ACTIVE_TERM, name: str = "Winter plan") -> int:
    with engine.begin() as conn:
        return conn.execute(text(
            "INSERT INTO user_schedules (user_id, name, term) VALUES (:uid, :name, :term) RETURNING id"
        ), {"uid": user_id, "name": name, "term": term}).scalar_one()


def add_schedule_row(engine: Engine, schedule_id: int, section_id: int, course_id: str, *,
                     code: str | None = None, days: str | None = None, start: str | None = None,
                     end: str | None = None, room: str | None = None) -> None:
    with engine.begin() as conn:
        conn.execute(text(
            "INSERT INTO user_schedule_courses (schedule_id, section_id, course_id, section_code, day_pattern,"
            " start_time, end_time, location) VALUES (:sid, :sec, :cid, :code, :days, :start, :end, :room)"
        ), {"sid": schedule_id, "sec": section_id, "cid": course_id, "code": code, "days": days,
            "start": start, "end": end, "room": room})


def add_watch(engine: Engine, user_id: int, course_id: str, section_id: int, *, term: str = ACTIVE_TERM) -> int:
    with engine.begin() as conn:
        return conn.execute(text(
            "INSERT INTO user_watchlist (user_id, section_id, course_id, term_code)"
            " VALUES (:uid, :sec, :cid, :term) RETURNING id"
        ), {"uid": user_id, "sec": section_id, "cid": course_id, "term": term}).scalar_one()


def rows(engine: Engine, sql: str, **params: Any) -> list[tuple]:
    with engine.connect() as conn:
        return [tuple(row) for row in conn.execute(text(sql), params)]


def schedule_rows(engine: Engine, schedule_id: int) -> list[tuple]:
    """(section_id, course_id, section_code, professor, day_pattern, start_time, end_time, location,
    seats_current, seats_capacity) of a schedule, by class number."""
    return rows(engine, (
        "SELECT section_id, course_id, section_code, professor, day_pattern, start_time, end_time, location,"
        " seats_current, seats_capacity FROM user_schedule_courses WHERE schedule_id = :sid ORDER BY section_id"
    ), sid=schedule_id)
