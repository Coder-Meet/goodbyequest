"""init_db checks the schema and changes nothing; start-up never fails because of it."""

import logging

import pytest
import schema_support as db
from sqlalchemy import event

from coursematch.database import connection
from coursematch.database.connection import SchemaState, build_engine, timeouts_for_role

_WRITES = ("CREATE", "ALTER", "DROP", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "DO ")


@pytest.fixture
def app_engine_on(monkeypatch):
    """Point the app's engine at a URL and record every statement it sends."""
    statements: list[str] = []

    def point(url: str):
        engine = build_engine(url, timeouts=timeouts_for_role("worker"))
        event.listen(engine, "before_cursor_execute", lambda conn, cursor, sql, *rest: statements.append(sql))
        monkeypatch.setattr(connection, "engine", engine)
        return statements

    yield point


def test_the_code_knows_every_migration_in_order():
    assert db.revisions_in_order() == list(connection.SCHEMA_REVISIONS)
    assert connection.SCHEMA_REVISIONS[-1] == connection.SCHEMA_REVISION


def test_on_an_empty_database_start_up_goes_on_and_nothing_is_created(new_database, app_engine_on, caplog):
    url = new_database()
    statements = app_engine_on(url)
    with caplog.at_level(logging.INFO, logger="coursematch.database.connection"):
        connection.init_db()
    errors = [r.getMessage() for r in caplog.records if r.levelno == logging.ERROR]
    assert len(errors) == 1 and "no recorded revision" in errors[0] and connection.SCHEMA_REVISION in errors[0]
    assert not [s for s in statements if s.lstrip().upper().startswith(_WRITES)]
    with db.engine_for(url).connect() as conn:
        assert conn.exec_driver_sql(
            "SELECT count(*) FROM information_schema.tables WHERE table_schema = 'public'"
        ).scalar_one() == 0


def test_on_a_migrated_database_it_reports_the_revision_and_writes_nothing(head_db, app_engine_on, caplog):
    statements = app_engine_on(head_db)
    with caplog.at_level(logging.INFO, logger="coursematch.database.connection"):
        connection.init_db()
    assert [r.levelno for r in caplog.records] == [logging.INFO]
    assert connection.SCHEMA_REVISION in caplog.records[0].getMessage()
    assert not [s for s in statements if s.lstrip().upper().startswith(_WRITES)]
    # The old init_db stamped every watchlist row with the deploy-time term; nothing may touch it now.
    assert not [s for s in statements if "user_watchlist" in s or "supported_terms" in s]


def test_a_database_behind_the_code_is_reported_with_both_revisions(new_database, app_engine_on, caplog):
    url = new_database()
    db.upgrade(url, "0005_chat_uploads")
    app_engine_on(url)
    with caplog.at_level(logging.ERROR, logger="coursematch.database.connection"):
        connection.init_db()
    message = caplog.records[0].getMessage()
    assert "0005_chat_uploads" in message and connection.SCHEMA_REVISION in message
    assert db.current_revision(url) == "0005_chat_uploads"


def test_a_database_ahead_of_the_code_is_normal_during_a_release(head_db, app_engine_on, caplog):
    # Migrations go out before the code that needs them; the old code keeps running meanwhile.
    db.execute(head_db, "UPDATE alembic_version SET version_num = '0011_from_the_next_release'")
    app_engine_on(head_db)
    with caplog.at_level(logging.INFO, logger="coursematch.database.connection"):
        connection.init_db()
    assert [r.levelno for r in caplog.records] == [logging.INFO]
    assert "newer than this code" in caplog.records[0].getMessage()


def test_an_unreachable_database_is_logged_and_start_up_goes_on(app_engine_on, caplog):
    app_engine_on("postgresql://nobody:nothing@127.0.0.1:9/none")
    with caplog.at_level(logging.ERROR, logger="coursematch.database.connection"):
        connection.init_db()
    assert "could not be reached" in caplog.records[0].getMessage()


def test_read_schema_state(new_database, head_db):
    empty = connection.read_schema_state(db.engine_for(new_database()))
    assert empty == SchemaState(current=None) and empty.is_behind
    head = connection.read_schema_state(db.engine_for(head_db))
    assert head.current == connection.SCHEMA_REVISION and head.is_current and not head.is_behind
    assert SchemaState(current="0009_one_default_term").is_behind
    newer = SchemaState(current="0011_from_the_next_release")
    assert not newer.is_current and not newer.is_behind
