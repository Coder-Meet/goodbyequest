"""The disposable PostgreSQL server database tests run on. Never production.

TEST_DATABASE_URL names the server (for example the container
docker-compose.test.yml starts, at COMPOSE_TEST_DATABASE_URL). It must be on
this machine, and it must not be the local stack's server (gq-pg), which holds
a copy of production: the harness creates and drops databases on it.

Once per session the harness builds a template database with the Alembic
migrations, the same `upgrade head` CI and the owner run. Each test that asks
for a database gets a fresh copy of the template (CREATE DATABASE ...
TEMPLATE), dropped afterwards, so the code under test may commit freely.

Databases are named gqt_r<run>_*. A run holds an advisory lock on its id
while it is alive. When a run starts it drops the databases of runs that no
longer hold theirs (interrupted runs) and leaves runs in progress alone.
"""

import io
import os
import re
import uuid
from pathlib import Path
from unittest import mock

import psycopg2
import psycopg2.extensions
from sqlalchemy.engine import URL

from tests.offline import require_local_postgres_url

REPO_ROOT = Path(__file__).resolve().parents[1]
ALEMBIC_INI = REPO_ROOT / "alembic.ini"

COMPOSE_TEST_DATABASE_URL = "postgresql://test:test@127.0.0.1:54342/test"
DATABASE_PREFIX = "gqt_"
_RUN_NAME = re.compile(rf"^{DATABASE_PREFIX}r([0-9]+)_")
RUN_LOCK_CLASS = 0x47515431  # "GQT1"; tests/db locks under its own class


class LocalStackRefused(RuntimeError):
    """TEST_DATABASE_URL reaches the server that holds the copy of production."""


class ServerUnreachable(RuntimeError):
    """No PostgreSQL server answers at TEST_DATABASE_URL."""


def holds_local_stack(cursor: psycopg2.extensions.cursor) -> bool:
    """True when the server `cursor` is on holds the local stack's database (gq-pg).

    localstack/lib/common.sh marks that database with ALTER DATABASE ... SET
    gq.localstack. pg_db_role_setting is shared by the whole server, so the
    marker is visible from any of its databases.
    """
    cursor.execute(
        "SELECT EXISTS (SELECT 1 FROM pg_db_role_setting, unnest(setconfig) AS setting"
        " WHERE starts_with(setting, 'gq.localstack='))"
    )
    row = cursor.fetchone()
    return bool(row and row[0])


def migrate_to_head(url: str) -> None:
    """`alembic upgrade head` on `url`, in this process, as the command line runs it."""
    # Alembic is a development requirement; the production image, which runs
    # tests/hotfix, does not have it, so it is imported only when needed.
    from alembic import command
    from alembic.config import Config

    config = Config(str(ALEMBIC_INI), stdout=io.StringIO())
    config.attributes["configure_logger"] = False
    with mock.patch.dict(os.environ, {"MIGRATION_DATABASE_URL": url}):
        command.upgrade(config, "head")


class DisposableServer:
    """The test server for one pytest session: its admin connection, run id and template."""

    def __init__(self, raw_url: str) -> None:
        self.admin_url: URL = require_local_postgres_url(raw_url, variable="TEST_DATABASE_URL")
        self.run_id = uuid.uuid4().int % (2**31 - 1) + 1
        try:
            self._admin = psycopg2.connect(self.url(self.admin_url.database or "postgres"), connect_timeout=5)
        except psycopg2.OperationalError as exc:
            raise ServerUnreachable(str(exc).strip()) from exc
        self._admin.autocommit = True
        # Outside the try below: its clean-up lists and drops databases, and on
        # the local stack's server nothing but the marker query may run.
        try:
            with self._admin.cursor() as cursor:
                on_local_stack = holds_local_stack(cursor)
        except BaseException:
            self._admin.close()
            raise
        if on_local_stack:
            self._admin.close()
            raise LocalStackRefused(
                f"TEST_DATABASE_URL reaches the local stack's server ({self.admin_url.host}:{self.admin_url.port}), "
                "which holds a copy of production. Give the tests a disposable server: "
                "docker compose -f docker-compose.test.yml up -d"
            )
        try:
            self._execute("SELECT pg_advisory_lock(%s, %s)", (RUN_LOCK_CLASS, self.run_id))
            self.drop_databases_of_ended_runs()
            self.template = self.create_database()
            migrate_to_head(self.url(self.template))
        except BaseException:
            self.close()
            raise

    def url(self, database: str) -> str:
        return self.admin_url.set(database=database).render_as_string(hide_password=False)

    def create_database(self, *, template: str | None = None) -> str:
        """A new, empty database (or a copy of `template`); returns its name."""
        name = f"{DATABASE_PREFIX}r{self.run_id}_{uuid.uuid4().hex[:12]}"
        self._execute(f'CREATE DATABASE "{name}"' + (f' TEMPLATE "{template}"' if template else ""))
        return name

    def drop_database(self, name: str) -> None:
        self._execute(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')

    def drop_databases_of_ended_runs(self) -> None:
        """Drop the databases of runs that no longer hold their lock: interrupted ones."""
        live_runs = {
            row[0] for row in self._execute(
                "SELECT objid::bigint FROM pg_locks"
                " WHERE locktype = 'advisory' AND granted AND objsubid = 2 AND classid::bigint = %s",
                (RUN_LOCK_CLASS,),
            )
        }
        for name in self._database_names():
            owner = _RUN_NAME.match(name)
            if owner is None or int(owner.group(1)) not in live_runs:
                self.drop_database(name)

    def close(self) -> None:
        """Drop every database of this run and release its lock."""
        if self._admin.closed:
            return
        try:
            for name in self._database_names():
                if name.startswith(f"{DATABASE_PREFIX}r{self.run_id}_"):
                    self.drop_database(name)
        finally:
            self._admin.close()

    def _execute(self, sql: str, params: tuple[object, ...] | None = None) -> list[tuple[object, ...]]:
        with self._admin.cursor() as cur:
            cur.execute(sql, params)
            return cur.fetchall() if cur.description else []

    def _database_names(self) -> list[str]:
        rows = self._execute("SELECT datname FROM pg_database WHERE starts_with(datname, %s)", (DATABASE_PREFIX,))
        return [str(row[0]) for row in rows]
