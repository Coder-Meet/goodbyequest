"""
Harness for the schema, migration and connection tests: a disposable
PostgreSQL server, never production.

The server is named by TEST_DATABASE_URL (default: the WP-12 test container on
127.0.0.1:54342). It must be local; anything else stops the run before a
connection is made. The local stack's server (gq-pg, which holds the copy of
production) is local too, and is refused by the marker it carries
(schema_support.is_local_stack). Start one with:

    docker run -d --name gq-test-wp-12 -e POSTGRES_USER=test -e POSTGRES_PASSWORD=test \\
        -e POSTGRES_DB=test -p 127.0.0.1:54342:5432 pgvector/pgvector:pg16

Each test gets databases of its own, cloned from templates built once per run
and dropped afterwards. Databases this harness creates are named "wp12_r<run>_*";
leftovers of an interrupted run are dropped when a later run starts, and the
databases of a run still in progress are left alone (schema_support.claim_run).

Nothing here reaches the network, because TEST_DATABASE_URL must be local and
every other host the tests name is local or reserved (RFC 2606). The DNS
guard below only covers Python's own lookups; libpq resolves names itself.

Run on its own (`pytest tests/db`): tests/hotfix/conftest.py disables
psycopg2 for the whole session, so the two folders cannot share one run.
"""

import atexit
import os
import shutil
import socket
import sys
import tempfile
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parents[2]
for _path in (REPO_ROOT, Path(__file__).resolve().parent):
    if str(_path) not in sys.path:
        sys.path.insert(0, str(_path))

# No `.env` may be read: work from an empty directory, and give the app's own
# engine a database that nothing listens on, so any accidental use fails.
_EMPTY_DIR = Path(tempfile.mkdtemp(prefix="wp12-db-tests-"))
os.chdir(_EMPTY_DIR)
atexit.register(shutil.rmtree, _EMPTY_DIR, ignore_errors=True)
os.environ.update({
    "ENVIRONMENT": "test",
    "DEPLOYMENT_ROLE": "api",
    "DATABASE_URL": "postgresql://wp12:wp12@127.0.0.1:9/wp12",
    "PROJECT_ROOT": str(_EMPTY_DIR),
    "RESEND_API_KEY": "",
    "REDIS_URL": "",
    "UW_API_KEY": "",
    "CLERK_ISSUER": "",
    "VERTEX_PROJECT_ID": "wp12-test-project",
})
os.environ.pop("MIGRATION_DATABASE_URL", None)
os.environ.pop("GOOGLE_APPLICATION_CREDENTIALS", None)

_real_getaddrinfo = socket.getaddrinfo


def _local_only_getaddrinfo(host, *args, **kwargs):
    if host not in (None, "", "localhost", "127.0.0.1", "::1"):
        raise RuntimeError(f"tests/db only talk to the local test server; refused DNS lookup of {host!r}")
    return _real_getaddrinfo(host, *args, **kwargs)


socket.getaddrinfo = _local_only_getaddrinfo

import schema_support as db


@pytest.fixture(scope="session")
def server():
    """The disposable server, reachable and cleared of leftovers from interrupted runs."""
    db.require_server()
    run = db.claim_run()
    try:
        db.drop_leftover_databases()
        yield
        db.drop_run_databases()
    finally:
        run.close()


@pytest.fixture(scope="session")
def head_template(server):
    """An empty database migrated to head."""
    name = db.new_database_name("head_template")
    db.create_database(name)
    db.upgrade(db.database_url(name), "head")
    return name


@pytest.fixture(scope="session")
def production_copy_template(server):
    """A database built as production was: the recorded schema dump run as is, no alembic_version."""
    name = db.new_database_name("prod_template")
    db.create_database(name)
    db.load_schema_dump(db.database_url(name))
    return name


@pytest.fixture
def new_database(server):
    """Factory: a new database (optionally cloned from a template), dropped after the test."""
    created = []

    def make(template: str | None = None) -> str:
        name = db.new_database_name("t")
        db.create_database(name, template=template)
        created.append(name)
        return db.database_url(name)

    yield make
    for name in created:
        db.drop_database(name)


@pytest.fixture
def head_db(new_database, head_template) -> str:
    return new_database(head_template)


@pytest.fixture
def production_copy(new_database, production_copy_template) -> str:
    return new_database(production_copy_template)
