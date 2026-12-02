"""Helpers for tests/db: the disposable server, Alembic in-process, and schema snapshots."""

import argparse
import io
import os
import re
import uuid
from contextlib import contextmanager
from pathlib import Path
from unittest import mock

import psycopg2
import pytest
from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, pool
from sqlalchemy.engine import Engine, make_url

REPO_ROOT = Path(__file__).resolve().parents[2]
ALEMBIC_INI = REPO_ROOT / "alembic.ini"
SCHEMA_DUMP = REPO_ROOT / "alembic" / "baseline" / "production-schema-2026-11-19.sql"
DATABASE_PREFIX = "wp12_"
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}

ADMIN_URL = make_url(os.environ.get("TEST_DATABASE_URL", "postgresql://test:test@127.0.0.1:54342/test"))
if ADMIN_URL.get_backend_name() != "postgresql" or ADMIN_URL.host not in _LOCAL_HOSTS:
    pytest.exit(
        f"TEST_DATABASE_URL must be a PostgreSQL server on this machine, not {ADMIN_URL.host!r}. "
        "tests/db create and drop databases on it.",
        returncode=2,
    )


# ── The server ─────────────────────────────────────────────────────
def database_url(name: str) -> str:
    return ADMIN_URL.set(database=name).render_as_string(hide_password=False)


def _admin_connection():
    conn = psycopg2.connect(database_url(ADMIN_URL.database), connect_timeout=5)
    conn.autocommit = True
    return conn


def require_server() -> None:
    try:
        conn = _admin_connection()
    except psycopg2.OperationalError as exc:
        pytest.fail(
            f"tests/db need a disposable PostgreSQL at {ADMIN_URL.host}:{ADMIN_URL.port} ({exc}). "
            "Start one as described in tests/db/conftest.py.",
            pytrace=False,
        )
    try:
        local_stack = is_local_stack(conn)
    finally:
        conn.close()
    if local_stack:
        pytest.exit(
            f"TEST_DATABASE_URL reaches the local stack's server ({ADMIN_URL.host}:{ADMIN_URL.port}), "
            "which holds the copy of production. tests/db create and drop databases; give them a "
            "disposable server of their own.",
            returncode=2,
        )


def is_local_stack(conn) -> bool:
    """True if any database on the server carries the local stack's gq.localstack marker.

    The host cannot tell the local stack's server from a disposable one: both
    are on 127.0.0.1. localstack/lib/common.sh marks its database with
    ALTER DATABASE … SET gq.localstack, and pg_db_role_setting is shared by
    every database of a server, so the marker is visible from any of them.
    """
    with conn.cursor() as cur:
        cur.execute(
            "SELECT EXISTS (SELECT 1 FROM pg_db_role_setting, unnest(setconfig) AS setting"
            " WHERE starts_with(setting, 'gq.localstack='))"
        )
        return cur.fetchone()[0]


# ── Which run owns which database ──────────────────────────────────
# Every database of a run is named wp12_r<run id>_…, and the run holds the
# advisory lock (_RUN_LOCK_CLASS, run id) on an open connection until it ends.
# A wp12_ database whose run holds no lock is a leftover of an interrupted run;
# one whose run still holds it belongs to a run in progress and is left alone.
_RUN_LOCK_CLASS = 0x57503132  # "WP12"
_RUN_ID = uuid.uuid4().int % (2**31 - 1) + 1
_RUN_PREFIX = f"{DATABASE_PREFIX}r{_RUN_ID}_"
_RUN_NAME = re.compile(rf"^{DATABASE_PREFIX}r([0-9]+)_")


def new_database_name(purpose: str) -> str:
    return f"{_RUN_PREFIX}{purpose}_{uuid.uuid4().hex[:8]}"


def claim_run():
    """Mark this run as alive until the returned connection is closed."""
    conn = _admin_connection()
    with conn.cursor() as cur:
        cur.execute("SELECT pg_advisory_lock(%s, %s)", (_RUN_LOCK_CLASS, _RUN_ID))
    return conn


def _test_databases_and_live_runs() -> tuple[list[str], set[int]]:
    conn = _admin_connection()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT datname FROM pg_database WHERE starts_with(datname, %s)", (DATABASE_PREFIX,))
            names = [row[0] for row in cur.fetchall()]
            cur.execute(
                "SELECT objid::bigint FROM pg_locks"
                " WHERE locktype = 'advisory' AND granted AND objsubid = 2 AND classid::bigint = %s",
                (_RUN_LOCK_CLASS,),
            )
            live = {row[0] for row in cur.fetchall()}
    finally:
        conn.close()
    return names, live


def drop_leftover_databases() -> None:
    """Drop the databases of runs that are no longer alive."""
    names, live = _test_databases_and_live_runs()
    for name in names:
        owner = _RUN_NAME.match(name)
        if owner is None or int(owner.group(1)) not in live:
            drop_database(name)


def drop_run_databases() -> None:
    """Drop every database this run created."""
    names, _ = _test_databases_and_live_runs()
    for name in names:
        if name.startswith(_RUN_PREFIX):
            drop_database(name)


def create_database(name: str, template: str | None = None) -> None:
    conn = _admin_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(f'CREATE DATABASE "{name}"' + (f' TEMPLATE "{template}"' if template else ""))
    finally:
        conn.close()


def drop_database(name: str) -> None:
    conn = _admin_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
    finally:
        conn.close()


def engine_for(url: str) -> Engine:
    """A plain engine (no app settings, no pooling) for looking at a test database."""
    return create_engine(url, poolclass=pool.NullPool)


def execute(url: str, *statements: str) -> None:
    """Run statements in one transaction."""
    with engine_for(url).begin() as conn:
        for statement in statements:
            conn.exec_driver_sql(statement)


def load_schema_dump(url: str) -> None:
    """Run the recorded production dump as psql would: everything but psql's own backslash commands."""
    sql = "\n".join(
        line for line in SCHEMA_DUMP.read_text(encoding="utf-8").splitlines() if not line.startswith("\\")
    )
    conn = psycopg2.connect(url, connect_timeout=5)
    try:
        with conn, conn.cursor() as cur:
            cur.execute(sql)
    finally:
        conn.close()


# ── Alembic, in-process, exactly as the command line runs it ───────
@contextmanager
def _migration_env(url: str | None):
    values = {} if url is None else {"MIGRATION_DATABASE_URL": url}
    with mock.patch.dict(os.environ, values):
        if url is None:
            os.environ.pop("MIGRATION_DATABASE_URL", None)
        yield


def _config(x: tuple[str, ...], output: io.StringIO | None = None) -> Config:
    config = Config(str(ALEMBIC_INI), output_buffer=output, stdout=output or io.StringIO())
    config.attributes["configure_logger"] = False
    config.cmd_opts = argparse.Namespace(x=list(x))
    return config


def upgrade(url: str | None, revision: str, *, x: tuple[str, ...] = (), sql: bool = False) -> str:
    """`alembic upgrade`; with sql=True returns the SQL offline mode prints."""
    output = io.StringIO()
    with _migration_env(url):
        command.upgrade(_config(x, output), revision, sql=sql)
    return output.getvalue()


def downgrade(url: str, revision: str) -> None:
    with _migration_env(url):
        command.downgrade(_config(()), revision)


def stamp(url: str, revision: str) -> None:
    with _migration_env(url):
        command.stamp(_config(()), revision)


def revisions_in_order() -> list[str]:
    """Every revision id, oldest first."""
    from alembic.script import ScriptDirectory

    script = ScriptDirectory.from_config(_config(()))
    return [rev.revision for rev in reversed(list(script.walk_revisions()))]


def current_revision(url: str) -> str | None:
    with engine_for(url).connect() as conn:
        exists = conn.exec_driver_sql("SELECT to_regclass('public.alembic_version') IS NOT NULL").scalar()
        if not exists:
            return None
        return conn.exec_driver_sql("SELECT version_num FROM alembic_version").scalar()


# ── Schema snapshots ───────────────────────────────────────────────
_SNAPSHOT_QUERIES = {
    "extensions": "SELECT extname FROM pg_extension",
    "columns": """
        SELECT c.relname, a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull,
               pg_get_expr(d.adbin, d.adrelid)
        FROM pg_attribute a
        JOIN pg_class c ON c.oid = a.attrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
        WHERE n.nspname = 'public' AND c.relkind = 'r' AND a.attnum > 0 AND NOT a.attisdropped
          AND c.relname <> 'alembic_version'
    """,
    "constraints": """
        SELECT c.relname, con.conname, con.contype, pg_get_constraintdef(con.oid)
        FROM pg_constraint con
        JOIN pg_class c ON c.oid = con.conrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public' AND c.relname <> 'alembic_version'
    """,
    "indexes": """
        SELECT tablename, indexname, indexdef FROM pg_indexes
        WHERE schemaname = 'public' AND tablename <> 'alembic_version'
    """,
    "sequences": """
        SELECT s.relname, format_type(seq.seqtypid, NULL), seq.seqstart, seq.seqincrement,
               t.relname, a.attname
        FROM pg_sequence seq
        JOIN pg_class s ON s.oid = seq.seqrelid
        JOIN pg_namespace n ON n.oid = s.relnamespace
        LEFT JOIN pg_depend d ON d.objid = s.oid AND d.classid = 'pg_class'::regclass AND d.deptype = 'a'
        LEFT JOIN pg_class t ON t.oid = d.refobjid
        LEFT JOIN pg_attribute a ON a.attrelid = d.refobjid AND a.attnum = d.refobjsubid
        WHERE n.nspname = 'public'
    """,
}

Snapshot = dict[str, frozenset[tuple]]


def schema_snapshot(url: str) -> Snapshot:
    """Everything that makes up the schema of `public`, as comparable sets (column order aside)."""
    with engine_for(url).connect() as conn:
        return {
            kind: frozenset(tuple(row) for row in conn.exec_driver_sql(query))
            for kind, query in _SNAPSHOT_QUERIES.items()
        }


def schema_differences(actual: Snapshot, expected: Snapshot) -> list[str]:
    """Readable differences between two snapshots; empty when they are the same schema."""
    lines = []
    for kind in _SNAPSHOT_QUERIES:
        for row in sorted(actual[kind] - expected[kind], key=repr):
            lines.append(f"{kind}: unexpected {row}")
        for row in sorted(expected[kind] - actual[kind], key=repr):
            lines.append(f"{kind}: missing    {row}")
    return lines
