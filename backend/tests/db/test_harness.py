"""The harness keeps to its own databases on its own server."""

import pytest
import schema_support as db


def database_names() -> set[str]:
    with db.engine_for(db.database_url(db.ADMIN_URL.database)).connect() as conn:
        return set(conn.exec_driver_sql("SELECT datname FROM pg_database").scalars())


def test_leftovers_of_ended_runs_are_dropped_and_a_run_in_progress_keeps_its_databases(server):
    other_run, ended_run = [n for n in (1, 2, 3) if n != db._RUN_ID][:2]
    mine = db.new_database_name("t")
    in_progress = f"{db.DATABASE_PREFIX}r{other_run}_t_harness"
    ended = f"{db.DATABASE_PREFIX}r{ended_run}_t_harness"
    unowned = f"{db.DATABASE_PREFIX}t_harness"  # named before databases carried a run id
    other = db._admin_connection()
    try:
        with other.cursor() as cur:
            cur.execute("SELECT pg_advisory_lock(%s, %s)", (db._RUN_LOCK_CLASS, other_run))
        for name in (mine, in_progress, ended, unowned):
            db.create_database(name)

        db.drop_leftover_databases()

        names = database_names()
        assert {mine, in_progress} <= names
        assert not {ended, unowned} & names
    finally:
        other.close()
        for name in (mine, in_progress, ended, unowned):
            db.drop_database(name)


def test_a_server_that_holds_the_local_stack_is_refused(server):
    marked = db.new_database_name("t")
    db.create_database(marked)
    try:
        db.require_server()  # the disposable server: accepted
        db.execute(db.database_url(db.ADMIN_URL.database),
                   f"ALTER DATABASE \"{marked}\" SET gq.localstack = 'gq-pg'")

        with pytest.raises(pytest.exit.Exception, match="local stack"):
            db.require_server()
    finally:
        db.drop_database(marked)
    db.require_server()
