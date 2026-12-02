"""
Harness for the monitoring tests: a disposable PostgreSQL server, never production.

TEST_DATABASE_URL names the server (default: the WP-11 container on
127.0.0.1:54346). It must be on this machine, and it must not be the local
stack's server (gq-pg, the copy of production), which is recognised by the
gq.localstack marker it carries. Start a disposable one with:

    docker run -d --name gq-test-wp-11 -e POSTGRES_USER=test -e POSTGRES_PASSWORD=test \\
        -e POSTGRES_DB=test -p 127.0.0.1:54346:5432 pgvector/pgvector:pg16

A run creates one database, wp11_<random>, migrates it with the documented
command (`python -m alembic upgrade head`, MIGRATION_DATABASE_URL), and drops it
at the end. DATABASE_URL names it, for the subprocesses tests start. The app
in this process built its settings in tests/conftest.py, before this file
ran, so its engine and sessions are pointed at the database for each test
(`app_on_ops_database`); job_run, beat and the route then use the real engine
code against it. Each test starts from empty tables and two supported terms.

Nothing reaches the network: Python sockets may only connect to loopback, and
HTTP is faked with `responses`. The dead-man's-switch sender is a recorder.
"""

import atexit
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import uuid
from pathlib import Path

import psycopg2
import pytest
from sqlalchemy import create_engine, pool, text
from sqlalchemy.engine import Engine, make_url

from tests.app_harness import redirect_app_database

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

_LOCAL_HOSTS = frozenset({"localhost", "127.0.0.1", "::1"})

# ── 1. The database, before any coursematch import ─────────────────
SERVER_URL = make_url(os.environ.get("TEST_DATABASE_URL", "postgresql://test:test@127.0.0.1:54346/test"))
if SERVER_URL.get_backend_name() != "postgresql" or SERVER_URL.host not in _LOCAL_HOSTS:
    pytest.exit(f"TEST_DATABASE_URL must be a PostgreSQL server on this machine, not {SERVER_URL.host!r}",
                returncode=2)
DATABASE_NAME = f"wp11_{uuid.uuid4().hex[:12]}"
DATABASE_URL = SERVER_URL.set(database=DATABASE_NAME).render_as_string(hide_password=False)

# ── 2. No .env, and a fake environment ─────────────────────────────
_EMPTY_DIR = Path(tempfile.mkdtemp(prefix="wp11-ops-tests-"))
os.chdir(_EMPTY_DIR)
atexit.register(shutil.rmtree, _EMPTY_DIR, ignore_errors=True)
os.environ.update({
    "ENVIRONMENT": "test",
    "DEPLOYMENT_ROLE": "api",
    "DATABASE_URL": DATABASE_URL,
    "PROJECT_ROOT": str(_EMPTY_DIR),
    "RESEND_API_KEY": "",
    "REDIS_URL": "",
    "UW_API_KEY": "",
    "CLERK_ISSUER": "",
    "VERTEX_PROJECT_ID": "wp11-test-project",
    "OPS_PING_URL": "",
    "GIT_SHA": "",
})
for _name in ("MIGRATION_DATABASE_URL", "GOOGLE_APPLICATION_CREDENTIALS", "CANARY_ENABLED",
              "CANARY_API_URL", "CANARY_BEARER_TOKEN", "CANARY_COURSE"):
    os.environ.pop(_name, None)


# ── 3. Loopback only ───────────────────────────────────────────────
class NetworkBlocked(RuntimeError):
    pass


_real_connect = socket.socket.connect
_real_connect_ex = socket.socket.connect_ex
_real_getaddrinfo = socket.getaddrinfo


def _is_local(sock: socket.socket, address) -> bool:
    return sock.family == socket.AF_UNIX or (isinstance(address, tuple) and address[0] in _LOCAL_HOSTS)


def _local_connect(self, address):
    if not _is_local(self, address):
        raise NetworkBlocked(f"tests/ops are offline; refused a connection to {address!r}")
    return _real_connect(self, address)


def _local_connect_ex(self, address):
    if not _is_local(self, address):
        raise NetworkBlocked(f"tests/ops are offline; refused a connection to {address!r}")
    return _real_connect_ex(self, address)


def _local_getaddrinfo(host, *args, **kwargs):
    if host not in (None, "", *_LOCAL_HOSTS):
        raise NetworkBlocked(f"tests/ops are offline; refused a DNS lookup of {host!r}")
    return _real_getaddrinfo(host, *args, **kwargs)


socket.socket.connect = _local_connect
socket.socket.connect_ex = _local_connect_ex
socket.getaddrinfo = _local_getaddrinfo


# ── 4. Create, migrate and drop the database ───────────────────────
def _admin_connection():
    conn = psycopg2.connect(SERVER_URL.render_as_string(hide_password=False), connect_timeout=5)
    conn.autocommit = True
    return conn


def _is_local_stack(conn) -> bool:
    with conn.cursor() as cur:
        cur.execute("SELECT EXISTS (SELECT 1 FROM pg_db_role_setting, unnest(setconfig) AS setting"
                    " WHERE starts_with(setting, 'gq.localstack='))")
        return cur.fetchone()[0]


def _drop_database() -> None:
    conn = _admin_connection()
    try:
        with conn.cursor() as cur:
            cur.execute(f'DROP DATABASE IF EXISTS "{DATABASE_NAME}" WITH (FORCE)')
    finally:
        conn.close()


@pytest.fixture(scope="session", autouse=True)
def ops_database():
    try:
        conn = _admin_connection()
    except psycopg2.OperationalError as exc:
        pytest.exit(f"tests/ops need a disposable PostgreSQL at {SERVER_URL.host}:{SERVER_URL.port} ({exc}). "
                    "Start one as described in tests/ops/conftest.py.", returncode=2)
    try:
        if _is_local_stack(conn):
            pytest.exit("TEST_DATABASE_URL reaches the local stack's server, which holds the copy of "
                        "production. Give tests/ops a disposable server.", returncode=2)
        with conn.cursor() as cur:
            cur.execute(f'CREATE DATABASE "{DATABASE_NAME}"')
    finally:
        conn.close()
    try:
        migrate = subprocess.run(
            [sys.executable, "-m", "alembic", "upgrade", "head"],
            cwd=REPO_ROOT, env={**os.environ, "MIGRATION_DATABASE_URL": DATABASE_URL},
            capture_output=True, text=True, timeout=300, check=False,
        )
        if migrate.returncode != 0:
            pytest.exit(f"alembic upgrade head failed:\n{migrate.stdout}\n{migrate.stderr}", returncode=2)
        yield
    finally:
        _drop_database()


@pytest.fixture(scope="session")
def ops_app_engine(ops_database) -> Engine:
    """The engine the app builds from this folder's DATABASE_URL (role api)."""
    from coursematch.database.connection import API_TIMEOUTS, build_engine

    engine = build_engine(DATABASE_URL, timeouts=API_TIMEOUTS)
    yield engine
    engine.dispose()


@pytest.fixture(autouse=True)
def app_on_ops_database(ops_app_engine):
    """The app's engine and sessions on the test database, for this test only."""
    restore = redirect_app_database(ops_app_engine)
    yield
    restore()


@pytest.fixture(scope="session")
def db() -> Engine:
    """A plain engine on the test database: a connection of its own, apart from the app's pool."""
    engine = create_engine(DATABASE_URL, poolclass=pool.NullPool)
    yield engine
    engine.dispose()


_TABLES = ("job_runs", "heartbeats", "sections", "courses", "important_dates", "course_ratings")


@pytest.fixture(autouse=True)
def clean_database(db):
    """Empty tables, and supported_terms holding one active default term and one inactive term."""
    with db.begin() as conn:
        conn.execute(text(f"TRUNCATE {', '.join(_TABLES)} RESTART IDENTITY CASCADE"))
        conn.execute(text("DELETE FROM supported_terms"))
        conn.execute(text("""
            INSERT INTO supported_terms (term_code, label, is_default, is_active, sort_order) VALUES
                ('1271', 'Winter 2027', TRUE, TRUE, 1),
                ('1275', 'Spring 2027', FALSE, FALSE, 2)
        """))


@pytest.fixture(autouse=True)
def signals():
    """Every dead-man's-switch signal sent during the test, in order."""
    from coursematch.ops.alerts import RecordingSender, set_alert_sender

    recorder = RecordingSender()
    set_alert_sender(recorder)
    yield recorder.signals
    set_alert_sender(None)
