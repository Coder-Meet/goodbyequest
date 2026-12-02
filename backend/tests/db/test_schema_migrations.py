"""The Alembic baseline and migration set A, on disposable databases.

Two starting points, as in real life: an empty database (tests, CI, a rebuild)
and a database that already has production's schema and data (production,
which is stamped at the baseline, never built by it).
"""

import importlib.util
import itertools
import re
import time

import pytest
import schema_support as db
import sqlalchemy as sa
from psycopg2 import errors as pg_errors

BASELINE = "0001_baseline"


def baseline_module():
    path = db.REPO_ROOT / "alembic" / "versions" / "0001_baseline.py"
    spec = importlib.util.spec_from_file_location("baseline_revision", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# ── The baseline is production's schema ────────────────────────────
def test_the_baseline_keeps_every_ddl_statement_of_the_dump_and_only_those():
    dump = db.SCHEMA_DUMP.read_text(encoding="utf-8")
    ddl_starts = re.findall(r"^(CREATE (?:EXTENSION|TABLE|SEQUENCE|INDEX|UNIQUE INDEX)|ALTER (?:TABLE|SEQUENCE)) ",
                            dump, flags=re.MULTILINE)
    statements = baseline_module().schema_statements(dump)
    assert len(statements) == len(ddl_starts) == 288
    assert not any(s.startswith(("SET ", "SELECT ", "COMMENT ")) for s in statements)


def test_the_baseline_refuses_a_dump_with_a_statement_it_does_not_know():
    with pytest.raises(ValueError, match="unexpected statement"):
        baseline_module().schema_statements("CREATE TABLE t (id int);\nCREATE FUNCTION f() RETURNS int AS 'x';\n")


def test_an_empty_database_at_the_baseline_has_production_schema(new_database, production_copy_template):
    url = new_database()
    db.upgrade(url, BASELINE)
    assert db.schema_differences(
        db.schema_snapshot(url), db.schema_snapshot(db.database_url(production_copy_template)),
    ) == []


def test_the_baseline_seeds_the_terms_production_had(head_db):
    with db.engine_for(head_db).connect() as conn:
        rows = conn.exec_driver_sql(
            "SELECT term_code, is_default, is_active FROM supported_terms ORDER BY sort_order"
        ).all()
    assert rows == [("1271", True, True), ("1275", False, False), ("1265", False, False), ("1261", False, False)]


def test_the_baseline_refuses_to_run_on_a_database_that_has_the_schema(production_copy):
    before = db.schema_snapshot(production_copy)
    with pytest.raises(RuntimeError, match="alembic stamp 0001_baseline"):
        db.upgrade(production_copy, "head")
    assert db.schema_differences(db.schema_snapshot(production_copy), before) == []
    assert db.current_revision(production_copy) is None


def test_downgrade_base_stops_at_the_baseline_with_its_tables_kept(head_db, new_database):
    # Each downgrade commits on its own, so the later revisions are undone
    # before the baseline refuses; alembic/README.md warns about exactly this.
    with pytest.raises(RuntimeError, match="cannot be downgraded"):
        db.downgrade(head_db, "base")
    assert db.current_revision(head_db) == BASELINE
    reference = new_database()
    db.upgrade(reference, BASELINE)
    assert db.schema_differences(db.schema_snapshot(head_db), db.schema_snapshot(reference)) == []


# ── Head, from either starting point ───────────────────────────────
def test_an_empty_database_upgrades_to_head(new_database):
    url = new_database()
    db.upgrade(url, "head")
    assert db.current_revision(url) == db.revisions_in_order()[-1]
    with db.engine_for(url).connect() as conn:
        tables = set(sa.inspect(conn).get_table_names())
    assert {"job_runs", "heartbeats", "chat_uploads", "sections", "supported_terms"} <= tables
    assert len(tables) == 48  # 44 from production, 3 new, alembic_version


def test_a_copy_of_production_stamped_and_upgraded_matches_a_fresh_head(production_copy, head_db):
    db.stamp(production_copy, BASELINE)
    db.upgrade(production_copy, "head")
    assert db.current_revision(production_copy) == db.revisions_in_order()[-1]
    assert db.schema_differences(db.schema_snapshot(production_copy), db.schema_snapshot(head_db)) == []


def test_upgrading_a_copy_of_production_keeps_its_rows_and_fills_the_new_columns(production_copy):
    db.execute(
        production_copy,
        "INSERT INTO supported_terms VALUES ('1271', 'Winter 2027', true, true, 1), ('1261', 'Winter 2026', false, false, 2)",
        "INSERT INTO app_users (email, clerk_id) VALUES ('student@example.test', 'user_1')",
        "INSERT INTO sections (course_id, term_code, class_number, section_code, time_days, enrollment_capacity)"
        " VALUES ('CS 135', '1271', 5757, 'LEC 001', 'TTh', 125)",
        "INSERT INTO user_watchlist (user_id, section_id, course_id, term_code, notify_enabled)"
        " VALUES (1, 1, 'CS 135', '1271', true)",
        "INSERT INTO chat_threads (user_id) VALUES (1)",
        "INSERT INTO chat_messages (thread_id, role, content) VALUES (1, 'assistant', 'hello')",
        "INSERT INTO course_graph (source_course_id, target_course_id, relationship_type) VALUES ('CS 341', 'CS 240', 'prereq')",
    )
    db.stamp(production_copy, BASELINE)
    db.upgrade(production_copy, "head")
    with db.engine_for(production_copy).connect() as conn:
        section = conn.exec_driver_sql(
            "SELECT section_code, time_days, enrollment_capacity, component, meetings, removed_at FROM sections"
        ).one()
        watch = conn.exec_driver_sql(
            "SELECT notify_enabled, notify_attempts, notify_generation, not_found_count, notify_claimed_at"
            " FROM user_watchlist"
        ).one()
        message_status = conn.exec_driver_sql("SELECT status FROM chat_messages").scalar_one()
        email = conn.exec_driver_sql("SELECT email FROM app_users").scalar_one()
        edges = conn.exec_driver_sql("SELECT count(*) FROM course_graph").scalar_one()
    assert section == ("LEC 001", "TTh", 125, None, None, None)
    assert watch == (True, 0, 0, 0, None)
    assert message_status == "ok"
    assert email == "student@example.test"
    assert edges == 1


# ── Every migration of set A is reversible ─────────────────────────
def test_each_migration_downgrades_to_exactly_the_schema_before_it(new_database):
    url = new_database()
    revisions = db.revisions_in_order()
    assert revisions[0] == BASELINE
    db.upgrade(url, BASELINE)
    for previous, revision in itertools.pairwise(revisions):
        before = db.schema_snapshot(url)
        db.upgrade(url, revision)
        after = db.schema_snapshot(url)
        assert after != before, f"{revision} changed nothing"
        db.downgrade(url, previous)
        assert db.schema_differences(db.schema_snapshot(url), before) == [], f"downgrade of {revision}"
        db.upgrade(url, revision)
        assert db.schema_differences(db.schema_snapshot(url), after) == [], f"re-upgrade of {revision}"


# ── How migrations are run ─────────────────────────────────────────
def test_a_migration_that_cannot_get_its_lock_gives_up_and_rolls_back(new_database):
    url = new_database()
    db.upgrade(url, BASELINE)
    holder = db.engine_for(url).connect()
    try:
        # Should the migration ever wait regardless, the holder is cut off after
        # 10 s, the lock goes, and the test fails instead of hanging.
        holder.exec_driver_sql("SET idle_in_transaction_session_timeout = '10s'")
        holder.exec_driver_sql("LOCK TABLE sections IN ACCESS SHARE MODE")  # as a long read would
        started = time.monotonic()
        with pytest.raises(sa.exc.OperationalError) as caught:
            db.upgrade(url, "head", x=("lock_timeout=300ms",))
        assert isinstance(caught.value.orig, pg_errors.LockNotAvailable)
        assert time.monotonic() - started < 8
    finally:
        holder.close()
    assert db.current_revision(url) == BASELINE
    with db.engine_for(url).connect() as conn:
        assert "component" not in {c["name"] for c in sa.inspect(conn).get_columns("sections")}


def test_each_migration_commits_on_its_own_so_a_late_failure_keeps_the_earlier_ones(new_database):
    # Run as one transaction, `upgrade head` would hold every table's lock until
    # the end and a failure in 0009 would undo 0002 to 0008 as well.
    url = new_database()
    db.upgrade(url, BASELINE)
    db.execute(url, "UPDATE supported_terms SET is_default = true WHERE term_code = '1265'")
    with pytest.raises(RuntimeError, match="2 default terms"):
        db.upgrade(url, "head")
    assert db.current_revision(url) == "0008_course_graph_group_key"
    reference = new_database()
    db.upgrade(reference, "0008_course_graph_group_key")
    assert db.schema_differences(db.schema_snapshot(url), db.schema_snapshot(reference)) == []


def test_offline_mode_prints_the_sql_with_a_lock_timeout_and_one_transaction_per_migration():
    sql = db.upgrade("postgresql://owner@127.0.0.1:1/never_contacted", "0001_baseline:0003_watchlist_notify_state",
                     sql=True)
    assert "SET lock_timeout = '5s'" in sql
    assert "ALTER TABLE sections ADD COLUMN component VARCHAR(10)" in sql
    assert "ALTER TABLE user_watchlist ADD COLUMN notify_attempts INTEGER DEFAULT 0 NOT NULL" in sql
    assert sql.count("BEGIN;") == sql.count("COMMIT;") == 2


@pytest.mark.parametrize("url, message", [
    (None, "MIGRATION_DATABASE_URL is not set"),
    ("sqlite:///somewhere.db", "must be a PostgreSQL URL"),
    # A reserved name (RFC 2606) shaped like Neon's pooled host: should the check
    # ever regress, libpq's own lookup fails instead of reaching a real proxy.
    ("postgresql://u:p@ep-x-pooler.example.invalid/neondb", "Use the direct endpoint"),
])
def test_migrations_refuse_to_start_without_a_safe_explicit_url(url, message):
    with pytest.raises(RuntimeError, match=message):
        db.upgrade(url, "head")


def test_migrations_refuse_a_lock_timeout_that_is_not_a_duration(new_database):
    with pytest.raises(RuntimeError, match="not a duration"):
        db.upgrade(new_database(), "head", x=("lock_timeout=5s; DROP TABLE sections",))


def test_the_documented_command_line_migrates(new_database):
    import os
    import subprocess
    import sys

    url = new_database()
    result = subprocess.run(
        [sys.executable, "-m", "alembic", "upgrade", "head"],
        cwd=db.REPO_ROOT, env={**os.environ, "MIGRATION_DATABASE_URL": url}, check=False,
        capture_output=True, text=True, timeout=120,
    )
    assert result.returncode == 0, result.stderr
    assert db.current_revision(url) == db.revisions_in_order()[-1]


# ── What set A guarantees to the packages that use it ──────────────
def test_only_one_term_can_be_the_default(head_db):
    db.execute(head_db, "INSERT INTO supported_terms VALUES ('1279', 'Fall 2027', false, false, 5)")
    with pytest.raises(sa.exc.IntegrityError):
        db.execute(head_db, "UPDATE supported_terms SET is_default = true WHERE term_code = '1279'")


def test_the_default_term_migration_names_the_terms_when_there_are_two(new_database):
    url = new_database()
    db.upgrade(url, "0008_course_graph_group_key")
    db.execute(url, "UPDATE supported_terms SET is_default = true WHERE term_code = '1265'")
    with pytest.raises(RuntimeError, match=r"2 default terms \(1265, 1271\)"):
        db.upgrade(url, "head")
    assert db.current_revision(url) == "0008_course_graph_group_key"


def test_the_graph_key_allows_one_edge_in_two_groups_but_no_duplicate(head_db):
    edge = "INSERT INTO course_graph (source_course_id, target_course_id, relationship_type, group_id) VALUES "
    db.execute(head_db, edge + "('CS 341', 'CS 240', 'prereq', 1), ('CS 341', 'CS 240', 'prereq', 2)")
    db.execute(head_db, edge + "('CS 341', 'MATH 239', 'prereq', NULL)")
    with pytest.raises(sa.exc.IntegrityError):
        db.execute(head_db, edge + "('CS 341', 'MATH 239', 'prereq', NULL)")
    # The upsert writers will use: conflict on the new key, ungrouped edges included.
    db.execute(head_db, edge + "('CS 341', 'MATH 239', 'prereq', NULL) ON CONFLICT"
               " (source_course_id, target_course_id, relationship_type, group_id) DO NOTHING")


@pytest.mark.parametrize("values", [
    "('nightly', 'running', now())",
    "('nightly', 'succeeded', NULL)",
    "('nightly', 'done', now())",
])
def test_a_job_run_is_running_until_it_finishes_with_an_outcome(head_db, values):
    with pytest.raises(sa.exc.IntegrityError):
        db.execute(head_db, f"INSERT INTO job_runs (job, status, finished_at) VALUES {values}")


def test_a_job_run_lifecycle_and_a_heartbeat_upsert(head_db):
    db.execute(
        head_db,
        "INSERT INTO job_runs (job, term) VALUES ('sync-sections', '1271')",
        "UPDATE job_runs SET status = 'succeeded', finished_at = now(), rows_changed = 4386",
        "INSERT INTO heartbeats (name, detail) VALUES ('poller', '{\"checked\": 3}')",
        "INSERT INTO heartbeats (name, detail) VALUES ('poller', '{\"checked\": 4}')"
        " ON CONFLICT (name) DO UPDATE SET at = now(), detail = excluded.detail",
    )
    with db.engine_for(head_db).connect() as conn:
        assert conn.exec_driver_sql("SELECT status, rows_changed FROM job_runs").one() == ("succeeded", 4386)
        assert conn.exec_driver_sql("SELECT detail FROM heartbeats").scalar_one() == {"checked": 4}


def test_section_meetings_must_be_a_list(head_db):
    insert = ("INSERT INTO sections (course_id, term_code, class_number, meetings) VALUES ('CS 135', '1271', {n}, "
              "'{meetings}')")
    db.execute(head_db, insert.format(n=1, meetings='[{"days": "TTh"}]'))
    with pytest.raises(sa.exc.IntegrityError):
        db.execute(head_db, insert.format(n=2, meetings='{"days": "TTh"}'))


def test_a_chat_message_is_ok_unless_told_otherwise_and_only_takes_known_statuses(head_db):
    db.execute(
        head_db,
        "INSERT INTO app_users (email) VALUES ('a@example.test')",
        "INSERT INTO chat_threads (user_id) VALUES (1)",
        "INSERT INTO chat_messages (thread_id, role, content) VALUES (1, 'user', 'hi')",
        "INSERT INTO chat_messages (thread_id, role, content, status) VALUES (1, 'assistant', '', 'timeout')",
    )
    with db.engine_for(head_db).connect() as conn:
        assert conn.exec_driver_sql("SELECT status FROM chat_messages ORDER BY id").scalars().all() == ["ok", "timeout"]
    with pytest.raises(sa.exc.IntegrityError):
        db.execute(head_db, "INSERT INTO chat_messages (thread_id, role, content, status) VALUES (1, 'assistant', '', 'failed')")


def test_users_may_have_no_email_but_an_email_stays_unique(head_db):
    db.execute(head_db, "INSERT INTO app_users (clerk_id) VALUES ('user_a'), ('user_b')")
    db.execute(head_db, "INSERT INTO app_users (clerk_id, email) VALUES ('user_c', 'c@example.test')")
    with pytest.raises(sa.exc.IntegrityError):
        db.execute(head_db, "INSERT INTO app_users (clerk_id, email) VALUES ('user_d', 'c@example.test')")


def test_an_upload_belongs_to_its_user_and_goes_with_them(head_db):
    db.execute(
        head_db,
        "INSERT INTO app_users (email) VALUES ('a@example.test')",
        "INSERT INTO chat_uploads (user_id, filename, media_type, size_bytes, expires_at)"
        " VALUES (1, 'transcript.pdf', 'application/pdf', 583, now() + interval '1 day')",
    )
    with db.engine_for(head_db).connect() as conn:
        upload_id = conn.exec_driver_sql("SELECT id FROM chat_uploads").scalar_one()
    assert len(str(upload_id)) == 36
    with pytest.raises(sa.exc.IntegrityError):
        db.execute(head_db, "INSERT INTO chat_uploads (user_id, filename, media_type, size_bytes, expires_at)"
                            " VALUES (1, 'x', 'text/plain', -1, now())")
    db.execute(head_db, "DELETE FROM app_users")
    with db.engine_for(head_db).connect() as conn:
        assert conn.exec_driver_sql("SELECT count(*) FROM chat_uploads").scalar_one() == 0
