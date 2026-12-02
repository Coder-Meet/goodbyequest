"""Rows for the poller tests, written straight to the test database, and the values they share."""

import datetime as dt
from typing import Any

from sqlalchemy import Engine, text

from tests.app_harness import add_user

NOW = dt.datetime(2026, 11, 25, 19, 5, tzinfo=dt.UTC)  # 2:05 pm EST in Waterloo
MINUTE = dt.timedelta(minutes=1)
# As the baseline migration seeds supported_terms: Winter 2027 is active, Winter 2026 finished.
ACTIVE_TERM, FINISHED_TERM = "1271", "1261"
ADA = "ada@uwaterloo.ca"


def add_student(db: Engine, email: str | None = ADA, name: str | None = "Ada Lovelace") -> int:
    return add_user(db, clerk_id=f"user_{email or 'without_address'}", email=email, name=name)


def add_watch(db: Engine, user_id: int, *, course_id: str | None = "CS 341", section_id: int = 5607,
              term_code: str | None = ACTIVE_TERM, enabled: bool = True, **columns: Any) -> int:
    """A user_watchlist row; `columns` sets any other column, such as the notify_* state."""
    values = {"user_id": user_id, "section_id": section_id, "course_id": course_id, "term_code": term_code,
              "notify_enabled": enabled, **columns}
    names = ", ".join(values)
    placeholders = ", ".join(f":{name}" for name in values)
    with db.begin() as conn:
        return conn.execute(text(f"INSERT INTO user_watchlist ({names}) VALUES ({placeholders}) RETURNING id"),
                            values).scalar_one()


def watch_state(db: Engine, watch_id: int) -> dict[str, Any]:
    """The alert's state columns of one watch."""
    with db.connect() as conn:
        row = conn.execute(text("""
            SELECT notify_enabled, notify_generation, notify_claimed_at, notify_attempts, next_attempt_at,
                   last_error, not_found_count, last_notified_at
            FROM user_watchlist WHERE id = :id
        """), {"id": watch_id}).mappings().one()
    return dict(row)


def set_columns(db: Engine, watch_id: int, **columns: Any) -> None:
    assignments = ", ".join(f"{name} = :{name}" for name in columns)
    with db.begin() as conn:
        conn.execute(text(f"UPDATE user_watchlist SET {assignments} WHERE id = :id"), {"id": watch_id, **columns})
