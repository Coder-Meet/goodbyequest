"""
Harness for the shared section and term rules: offline, and a disposable
PostgreSQL for the writers and the term resolver. Never production.

Before any project module is imported:

- the working directory is an empty temp directory, so no `.env` is read, and
  every setting that could reach a real service gets a dead or empty value
  (the app's own engine points at a port nothing listens on). Google
  credentials are removed; VERTEX_PROJECT_ID is left to tests/hotfix, which
  checks its value, since nothing here calls Vertex;
- Python sockets may only reach this machine (libpq connects on its own, which
  is why TEST_DATABASE_URL must be local too).

The database tests need a disposable server named by TEST_DATABASE_URL
(tests/conftest.py skips these tests when it is unset, and so does this file
when it runs without that harness). Start one with:

    docker run -d --name gq-test-wp-03 -e POSTGRES_USER=test -e POSTGRES_PASSWORD=test \\
        -e POSTGRES_DB=test -p 127.0.0.1:54345:5432 pgvector/pgvector:pg16
    TEST_DATABASE_URL=postgresql://test:test@127.0.0.1:54345/test python -m pytest tests/domain

A run creates one database, migrates it to head with the repo's Alembic
migrations, runs each test in a transaction that is rolled back, and drops the
database at the end. Those tests are marked `db`, so `-m "not db"` leaves them
out. The local stack's server (gq-pg, the copy of production) is refused by the
marker it carries.

This folder runs in the same session as every other folder.
"""

import atexit
import io
import os
import shutil
import socket
import sys
import tempfile
import uuid
from pathlib import Path

import pytest
from database_guard import LOCAL_HOSTS, ROUTING_ENVIRONMENT, why_not_local
from sqlalchemy import text
from sqlalchemy.engine import URL, make_url
from sqlalchemy.exc import ArgumentError

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

_EMPTY_DIR = Path(tempfile.mkdtemp(prefix="wp03-domain-tests-"))
os.chdir(_EMPTY_DIR)
atexit.register(shutil.rmtree, _EMPTY_DIR, ignore_errors=True)
os.environ.update({
    "ENVIRONMENT": "test",
    "DEPLOYMENT_ROLE": "api",
    "DATABASE_URL": "postgresql://wp03:wp03@127.0.0.1:9/wp03",
    "PROJECT_ROOT": str(_EMPTY_DIR),
    "RESEND_API_KEY": "",
    "REDIS_URL": "",
    "UW_API_KEY": "",
    "CLERK_ISSUER": "",
})
for _name in ("MIGRATION_DATABASE_URL", "GOOGLE_APPLICATION_CREDENTIALS", *ROUTING_ENVIRONMENT):
    os.environ.pop(_name, None)

_real_getaddrinfo = socket.getaddrinfo
_real_connect = socket.socket.connect


def _local_only_getaddrinfo(host, *args, **kwargs):
    if host not in (None, "") and host not in LOCAL_HOSTS:
        raise RuntimeError(f"tests/domain are offline; refused DNS lookup of {host!r}")
    return _real_getaddrinfo(host, *args, **kwargs)


def _refuse_remote(sock, address) -> None:
    if sock.family in (socket.AF_INET, socket.AF_INET6) and address[0] not in LOCAL_HOSTS:
        raise RuntimeError(f"tests/domain are offline; refused connection to {address!r}")


def _local_only_connect(self, address, *args, **kwargs):
    _refuse_remote(self, address)
    return _real_connect(self, address, *args, **kwargs)


def _local_only_connect_ex(self, address, *args, **kwargs):
    _refuse_remote(self, address)
    return _real_connect_ex(self, address, *args, **kwargs)


_real_connect_ex = socket.socket.connect_ex
socket.getaddrinfo = _local_only_getaddrinfo
socket.socket.connect = _local_only_connect
socket.socket.connect_ex = _local_only_connect_ex


def _test_database_url() -> URL | None:
    """TEST_DATABASE_URL, checked before any test runs; None when it is unset or empty.

    pytest ends a run whose conftest exits while it is imported with a usage error (4).
    """
    value = os.environ.get("TEST_DATABASE_URL", "")
    if not value:
        return None
    try:
        url = make_url(value)
    except ArgumentError:
        pytest.exit("TEST_DATABASE_URL is not a database URL", returncode=pytest.ExitCode.USAGE_ERROR)
    refusal = why_not_local(url)
    if refusal is not None:
        pytest.exit(f"TEST_DATABASE_URL must be a PostgreSQL server on this machine, but {refusal}",
                    returncode=pytest.ExitCode.USAGE_ERROR)
    return url


TEST_DATABASE_URL = _test_database_url()
NO_DATABASE = ("needs the disposable PostgreSQL server, and TEST_DATABASE_URL is not set: "
               "start one as described in tests/domain/conftest.py")


# ── The disposable database ────────────────────────────────────────
def _admin_engine(url: URL):
    from sqlalchemy import create_engine, pool

    return create_engine(url, poolclass=pool.NullPool, isolation_level="AUTOCOMMIT",
                         connect_args={"connect_timeout": 5})


def _refuse_the_local_stack(admin) -> None:
    # gq-pg marks its database with ALTER DATABASE ... SET gq.localstack, and
    # pg_db_role_setting is shared by every database of a server.
    with admin.connect() as conn:
        marked = conn.execute(text(
            "SELECT EXISTS (SELECT 1 FROM pg_db_role_setting, unnest(setconfig) AS setting"
            " WHERE starts_with(setting, 'gq.localstack='))"
        )).scalar()
    if marked:
        pytest.exit("TEST_DATABASE_URL reaches the local stack's server, which holds the copy of production; "
                    "use a disposable server", returncode=2)


def _migrate(url: str) -> None:
    # One statement: ruff sorts `alembic` as first-party when it sees the repo's
    # alembic/ folder and as third-party under WP-13's settings.
    from alembic import command, config

    alembic_config = config.Config(str(REPO_ROOT / "alembic.ini"), stdout=io.StringIO())
    alembic_config.attributes["configure_logger"] = False
    os.environ["MIGRATION_DATABASE_URL"] = url
    try:
        command.upgrade(alembic_config, "head")
    finally:
        os.environ.pop("MIGRATION_DATABASE_URL", None)


@pytest.fixture(scope="session")
def domain_engine():
    """An engine on a fresh database migrated to head, built as the API's engine is."""
    if TEST_DATABASE_URL is None:
        pytest.skip(NO_DATABASE)

    import sqlalchemy.exc

    from coursematch.database.connection import API_TIMEOUTS, build_engine

    admin = _admin_engine(TEST_DATABASE_URL)
    try:
        _refuse_the_local_stack(admin)
    except sqlalchemy.exc.OperationalError as exc:
        pytest.fail(f"tests/domain need a disposable PostgreSQL at {TEST_DATABASE_URL.host}:{TEST_DATABASE_URL.port} "
                    f"({exc.orig}). Start one as described in tests/domain/conftest.py.", pytrace=False)
    name = f"wp03_{uuid.uuid4().hex[:12]}"
    with admin.connect() as conn:
        conn.execute(text(f'CREATE DATABASE "{name}"'))
    url = TEST_DATABASE_URL.set(database=name).render_as_string(hide_password=False)
    engine = None
    try:
        _migrate(url)
        engine = build_engine(url, timeouts=API_TIMEOUTS)
        yield engine
    finally:
        if engine is not None:
            engine.dispose()
        with admin.connect() as conn:
            conn.execute(text(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)'))
        admin.dispose()


def pytest_configure(config):
    # The merged tree's pyproject.toml (WP-13) registers `db`; a tree without it needs it here.
    if not any(line.split(":", 1)[0].strip() == "db" for line in config.getini("markers")):
        config.addinivalue_line("markers", "db: needs the disposable PostgreSQL server (TEST_DATABASE_URL)")


def pytest_collection_modifyitems(items):
    """Mark `db` every test on the disposable database, so that `-m "not db"` leaves them out."""
    for item in items:
        if "domain_engine" in getattr(item, "fixturenames", ()):
            item.add_marker(pytest.mark.db)


@pytest.fixture
def db(domain_engine):
    """A connection inside a transaction that is rolled back after the test."""
    with domain_engine.connect() as conn:
        transaction = conn.begin()
        try:
            yield conn
        finally:
            transaction.rollback()
