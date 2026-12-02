"""Shared helpers for the hotfix tests: fixtures on disk and an in-memory database.

The in-memory database is SQLite with the `sections` table built from the real
production column list (tests/fixtures/schema/sections_columns.json: migration
set A's columns, removed_at among them, which production runs). SQLite
understands the same `INSERT ... ON CONFLICT ... DO UPDATE` and SAVEPOINT
syntax the code sends to PostgreSQL, so the statements are really executed.
It is not PostgreSQL: see HOTFIX-NOTES.md for what that leaves unverified.
"""

import datetime
import json
import sqlite3
from pathlib import Path

from sqlalchemy import create_engine, event, text
from sqlalchemy.pool import StaticPool

REPO_ROOT = Path(__file__).resolve().parents[2]
FIXTURES = REPO_ROOT / "tests" / "fixtures"
UW_FIXTURES = FIXTURES / "uw_class_schedules"

# sqlite3 has no built-in adapter for time, and its date adapter is deprecated.
sqlite3.register_adapter(datetime.time, lambda value: value.isoformat())
sqlite3.register_adapter(datetime.date, lambda value: value.isoformat())


def load_uw(name: str) -> list:
    """A recorded UW ClassSchedules response, e.g. load_uw('1271_CS_135')."""
    return json.loads((UW_FIXTURES / f"{name}.json").read_text())


def all_uw_fixture_names() -> list[str]:
    return sorted(path.stem for path in UW_FIXTURES.glob("*.json"))


def real_section_columns() -> list[dict]:
    return json.loads((FIXTURES / "schema" / "sections_columns.json").read_text())["columns"]


_SQLITE_TYPES = {
    "integer": "INTEGER", "text": "TEXT", "boolean": "BOOLEAN", "date": "DATE",
    "time without time zone": "TIME", "timestamp with time zone": "TIMESTAMP", "jsonb": "TEXT",
}
_DEFAULTS = {"enrollment_capacity": "0", "enrollment_total": "0",
             "waitlist_capacity": "0", "waitlist_total": "0", "is_closed": "0"}


def sections_ddl() -> str:
    """CREATE TABLE sections with exactly the production columns, so reads that filter removed_at run here too."""
    parts = []
    for column in real_section_columns():
        if column["name"] == "id":
            parts.append("id INTEGER PRIMARY KEY AUTOINCREMENT")
            continue
        sql_type = _SQLITE_TYPES.get(column["type"]) or f"VARCHAR({column['max_length']})"
        line = f"{column['name']} {sql_type}"
        if not column["nullable"]:
            line += " NOT NULL"
        if column["name"] in _DEFAULTS:
            line += f" DEFAULT {_DEFAULTS[column['name']]}"
        parts.append(line)
    parts.append("UNIQUE (term_code, class_number)")
    return "CREATE TABLE sections (\n  " + ",\n  ".join(parts) + "\n)"


def make_engine():
    """A fresh in-memory SQLite engine that behaves like one shared database."""
    engine = create_engine(
        "sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False},
    )

    @event.listens_for(engine, "connect")
    def _on_connect(dbapi_connection, _record):
        # Let SQLAlchemy drive transactions, so SAVEPOINT works as it does on PostgreSQL.
        dbapi_connection.isolation_level = None
        dbapi_connection.create_function(
            "NOW", 0, lambda: datetime.datetime.now(datetime.timezone.utc).isoformat(sep=" "),
        )

    @event.listens_for(engine, "begin")
    def _on_begin(connection):
        connection.exec_driver_sql("BEGIN")

    with engine.begin() as conn:
        conn.execute(text(sections_ddl()))
    return engine


def section_rows(engine, term_code: str) -> dict[int, dict]:
    """All rows of a term, keyed by class number."""
    with engine.connect() as conn:
        rows = conn.execute(
            text("SELECT * FROM sections WHERE term_code = :tc ORDER BY class_number"),
            {"tc": term_code},
        ).mappings().all()
    return {row["class_number"]: dict(row) for row in rows}
