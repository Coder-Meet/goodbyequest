"""The app's engine: per-transaction timeouts, hidden parameters, no DDL."""

import time

import pytest
import schema_support as db
import sqlalchemy as sa
from psycopg2 import errors as pg_errors
from sqlalchemy.orm import sessionmaker

from coursematch.database import connection
from coursematch.database.connection import (
    DatabaseTimeouts,
    build_engine,
    timeouts_for_role,
)


def show_timeouts(conn) -> tuple[str, str]:
    return (
        conn.exec_driver_sql("SHOW statement_timeout").scalar_one(),
        conn.exec_driver_sql("SHOW lock_timeout").scalar_one(),
    )


@pytest.fixture
def api_engine(head_db):
    engine = build_engine(head_db, timeouts=timeouts_for_role("api"))
    yield engine
    engine.dispose()


def test_every_transaction_of_the_api_runs_under_its_timeouts(api_engine):
    with api_engine.connect() as conn:
        assert show_timeouts(conn) == ("15s", "5s")
        conn.commit()
        assert show_timeouts(conn) == ("15s", "5s"), "a second transaction on the same connection"
    with sessionmaker(bind=api_engine)() as session:
        assert session.execute(sa.text("SHOW statement_timeout")).scalar_one() == "15s"


def test_the_timeouts_end_with_the_transaction(api_engine):
    # What the next client of the same server connection sees once a transaction
    # has committed (behind Neon's pooler, that client may be someone else): the
    # server defaults. A session-level SET of either timeout would still show here.
    with api_engine.begin() as conn:
        assert show_timeouts(conn) == ("15s", "5s")
        used = conn.connection.dbapi_connection
    raw = api_engine.raw_connection()
    try:
        assert raw.dbapi_connection is used
        cursor = raw.cursor()
        seen = []
        for setting in ("statement_timeout", "lock_timeout"):
            cursor.execute(f"SHOW {setting}")
            seen.append(cursor.fetchone()[0])
        assert seen == ["0", "0"]
    finally:
        raw.close()


@pytest.mark.parametrize("role", ["worker", "all", ""])
def test_jobs_get_long_timeouts_so_a_sync_is_never_cut_short(head_db, role):
    engine = build_engine(head_db, timeouts=timeouts_for_role(role))
    try:
        with engine.connect() as conn:
            assert show_timeouts(conn) == ("10min", "1min")
    finally:
        engine.dispose()


def test_a_statement_that_runs_too_long_is_cancelled(head_db):
    engine = build_engine(head_db, timeouts=DatabaseTimeouts(statement_ms=200, lock_ms=200))
    started = time.monotonic()
    try:
        with pytest.raises(sa.exc.OperationalError) as caught, engine.connect() as conn:
            conn.exec_driver_sql("SELECT pg_sleep(30)")
    finally:
        engine.dispose()
    assert isinstance(caught.value.orig, pg_errors.QueryCanceled)
    # Without the timeout the sleep would finish after 30 s and nothing would be raised.
    assert time.monotonic() - started < 20


def test_a_statement_waiting_for_a_lock_gives_up(head_db):
    engine = build_engine(head_db, timeouts=DatabaseTimeouts(statement_ms=10_000, lock_ms=200))
    holder = db.engine_for(head_db).connect()
    try:
        holder.exec_driver_sql("SET idle_in_transaction_session_timeout = '10s'")  # fail, never hang
        holder.exec_driver_sql("LOCK TABLE supported_terms IN ACCESS EXCLUSIVE MODE")  # as a migration would
        started = time.monotonic()
        with pytest.raises(sa.exc.OperationalError) as caught, engine.connect() as conn:
            conn.exec_driver_sql("SELECT * FROM supported_terms")
        assert isinstance(caught.value.orig, pg_errors.LockNotAvailable)
        # The holder is cut off at 10 s; giving up well before that is the point.
        assert time.monotonic() - started < 8
    finally:
        holder.close()
        engine.dispose()


def test_errors_do_not_list_the_statement_parameters(api_engine):
    # hide_parameters drops SQLAlchemy's "[parameters: ...]" from errors and logs.
    # It cannot change PostgreSQL's own text: an error with a position (a bad
    # cast, say) still quotes the value, so tool errors must never be shown raw.
    with pytest.raises(sa.exc.DataError) as caught, api_engine.connect() as conn:
        conn.execute(sa.text("SELECT length(:value) / 0"), {"value": "student-typed SECRET-123"})
    assert "SECRET-123" not in str(caught.value)
    assert "parameters hidden" in str(caught.value)


def test_a_non_postgres_url_gets_a_plain_engine():
    engine = build_engine("sqlite://", timeouts=timeouts_for_role("api"))
    with engine.connect() as conn:
        assert conn.exec_driver_sql("SELECT 1").scalar_one() == 1


def test_the_connection_probe_reports_an_unreachable_database_without_raising(monkeypatch):
    monkeypatch.setattr(connection, "engine", build_engine(
        "postgresql://nobody:nothing@127.0.0.1:9/none", timeouts=timeouts_for_role("api"),
    ))
    assert connection.test_connection() is False
