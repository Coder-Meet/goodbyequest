"""Rows for the chat tests, written straight into the disposable database.

The template database already holds supported_terms as production did on
2026-11-19: 1271 Winter 2027 (active, the default), and 1275 Spring 2027,
1265 and 1261 (not active).
"""

from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import Engine, text

ACTIVE_TERM = "1271"
LATER_TERM = "1275"     # known, not active unless a test makes it so
FINISHED_TERM = "1261"

_START = datetime(2026, 11, 20, 12, 0, tzinfo=UTC)

Turn = tuple[str, str, str]  # (question, answer, status)


def add_thread(engine: Engine, user_id: int, turns: Sequence[Turn] = (), *, title: str = "Planning",
               thread_type: str = "chat", locked: bool = False, updated_minutes: int = 0) -> int:
    """A conversation with the given turns, one minute apart, oldest first."""
    with engine.begin() as conn:
        thread_id = conn.execute(text(
            "INSERT INTO chat_threads (user_id, title, thread_type, is_locked, updated_at)"
            " VALUES (:uid, :title, :type, :locked, :updated) RETURNING id"
        ), {"uid": user_id, "title": title, "type": thread_type, "locked": locked,
            "updated": _START + timedelta(minutes=updated_minutes)}).scalar_one()
        for index, (question, answer, status) in enumerate(turns):
            asked = _START + timedelta(minutes=2 * index)
            for role, content, at in (("user", question, asked), ("assistant", answer, asked + timedelta(minutes=1))):
                conn.execute(text(
                    "INSERT INTO chat_messages (thread_id, role, content, status, created_at)"
                    " VALUES (:tid, :role, :content, :status, :at)"
                ), {"tid": thread_id, "role": role, "content": content, "status": status, "at": at})
    return thread_id


def add_spend(engine: Engine, user_id: int, cost_usd: float) -> None:
    with engine.begin() as conn:
        conn.execute(text(
            "INSERT INTO user_ai_usage (user_id, usage_type, model, input_tokens, output_tokens, cost_usd)"
            " VALUES (:uid, 'chat', 'gemini-3.1-flash-lite', 0, 0, :cost)"
        ), {"uid": user_id, "cost": cost_usd})


def add_course(engine: Engine, course_id: str, title: str) -> None:
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO courses (course_id, title) VALUES (:cid, :title)"),
                     {"cid": course_id, "title": title})


def add_section(engine: Engine, course_id: str, class_number: int, code: str, *, term: str = ACTIVE_TERM,
                days: str | None = None, start: str | None = None, end: str | None = None,
                instructor: str | None = None) -> None:
    with engine.begin() as conn:
        conn.execute(text(
            "INSERT INTO sections (course_id, term_code, class_number, section_code, time_days, time_start,"
            " time_end, instructor, enrollment_total, enrollment_capacity)"
            " VALUES (:cid, :term, :cn, :code, :days, :start, :end, :instructor, 10, 90)"
        ), {"cid": course_id, "term": term, "cn": class_number, "code": code, "days": days, "start": start,
            "end": end, "instructor": instructor})


def make_active(engine: Engine, term: str) -> None:
    with engine.begin() as conn:
        conn.execute(text("UPDATE supported_terms SET is_active = true WHERE term_code = :tc"), {"tc": term})


def rows(engine: Engine, sql: str, **params: Any) -> list[tuple]:
    with engine.connect() as conn:
        return [tuple(row) for row in conn.execute(text(sql), params)]


def stored_messages(engine: Engine) -> list[tuple]:
    """(thread_id, role, content, status) of every message, in the order they were written."""
    return rows(engine, "SELECT thread_id, role, content, status FROM chat_messages ORDER BY id")


def usage_rows(engine: Engine) -> list[tuple]:
    """(model, input_tokens, output_tokens, cost_usd, thread_id) of every usage row, in order."""
    return rows(engine, "SELECT model, input_tokens, output_tokens, cost_usd, thread_id FROM user_ai_usage ORDER BY id")
