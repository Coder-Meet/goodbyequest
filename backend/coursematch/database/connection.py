"""
Database engine and sessions.

Nothing here changes the schema. The schema is created and changed only by the
Alembic migrations in alembic/, run as a deliberate step (alembic/README.md);
init_db() only checks that the database is at the revision this code expects.

Every transaction on PostgreSQL starts with SET LOCAL statement_timeout and
lock_timeout. SET LOCAL ends with the transaction, which is what Neon's pooler
(PgBouncer in transaction mode) allows: a session SET or a startup option would
stay on the server connection and reach whichever client gets it next, and an
ALTER ROLE on the shared role would cancel the worker's long jobs as well.
"""

import logging
from collections.abc import Generator
from contextlib import contextmanager
from dataclasses import dataclass

from sqlalchemy import Engine, create_engine, event, inspect, text
from sqlalchemy.engine import Connection, make_url
from sqlalchemy.orm import Session, sessionmaker

from coursematch.config.settings import settings

log = logging.getLogger(__name__)

# Every migration in alembic/versions, oldest first; the code is written
# against the last one. tests/db fails when a migration is added and this is
# not updated.
SCHEMA_REVISIONS = (
    "0001_baseline",
    "0002_sections_columns",
    "0003_watchlist_notify_state",
    "0004_job_runs_and_heartbeats",
    "0005_chat_uploads",
    "0006_chat_messages_status",
    "0007_courses_embedding_hash",
    "0008_course_graph_group_key",
    "0009_one_default_term",
    "0010_app_users_email_nullable",
)
SCHEMA_REVISION = SCHEMA_REVISIONS[-1]


@dataclass(frozen=True)
class DatabaseTimeouts:
    statement_ms: int
    lock_ms: int


# The API answers people: a statement still running after 15 s is a bug or an
# outage, and no request should queue for more than 5 s behind a lock.
API_TIMEOUTS = DatabaseTimeouts(statement_ms=15_000, lock_ms=5_000)
# Jobs write whole terms and rebuild derived tables; the limit only stops a
# runaway statement.
JOB_TIMEOUTS = DatabaseTimeouts(statement_ms=600_000, lock_ms=60_000)


def timeouts_for_role(role: str) -> DatabaseTimeouts:
    """API_TIMEOUTS for DEPLOYMENT_ROLE=api, JOB_TIMEOUTS for any other role.

    "all" gets the job timeouts on purpose: it is the default, and cron jobs
    run under it until the worker VM sets DEPLOYMENT_ROLE explicitly.
    """
    return API_TIMEOUTS if role == "api" else JOB_TIMEOUTS


# Pool per process, sized for an API instance that serves at most 20 requests
# at once. That limit is the deploy workflow's job (--concurrency=20); until it
# sets it, Cloud Run's default of 80 applies and requests beyond 40 connections
# wait for one. A request can hold two connections (its session and a helper's
# own engine.connect()), so 40 at most; waiting longer than 10 s for one means
# the instance is saturated, and failing then beats holding the request until
# the platform's 60 s limit.
POOL_SIZE = 20
MAX_OVERFLOW = 20
POOL_TIMEOUT_SECONDS = 10
# Neon closes idle connections; recycle well before it does.
POOL_RECYCLE_SECONDS = 300
CONNECT_TIMEOUT_SECONDS = 10


def build_engine(url: str, *, timeouts: DatabaseTimeouts) -> Engine:
    """An engine for `url`. On PostgreSQL every transaction gets `timeouts`.

    Statement parameters are kept out of logs and error messages: they hold
    user input, and errors reach logs and, through the chat tools, the model.
    """
    if make_url(url).get_backend_name() != "postgresql":
        return create_engine(url, hide_parameters=True)
    engine = create_engine(
        url,
        pool_size=POOL_SIZE,
        max_overflow=MAX_OVERFLOW,
        pool_timeout=POOL_TIMEOUT_SECONDS,
        pool_recycle=POOL_RECYCLE_SECONDS,
        pool_pre_ping=True,
        hide_parameters=True,
        connect_args={"connect_timeout": CONNECT_TIMEOUT_SECONDS},
    )
    set_local = (
        f"SET LOCAL statement_timeout = {int(timeouts.statement_ms)}; "
        f"SET LOCAL lock_timeout = {int(timeouts.lock_ms)}"
    )

    @event.listens_for(engine, "begin")
    def _set_local_timeouts(conn: Connection) -> None:
        conn.exec_driver_sql(set_local)

    return engine


engine = build_engine(settings.pg_url, timeouts=timeouts_for_role(settings.deployment_role))

SessionLocal = sessionmaker(bind=engine, autoflush=False)


# ── Session helpers ────────────────────────────────────────────────
@contextmanager
def get_session() -> Generator[Session, None, None]:
    """A session that commits on success, rolls back on error and always closes."""
    session = SessionLocal()
    try:
        yield session
        session.commit()
    except Exception:
        session.rollback()
        raise
    finally:
        session.close()


def get_db() -> Generator[Session, None, None]:
    """FastAPI dependency: one session per request, closed afterwards."""
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()


# ── Schema state ───────────────────────────────────────────────────
@dataclass(frozen=True)
class SchemaState:
    """The revision recorded in the database, against the ones this code knows.

    `current` is None for a database that was never migrated or stamped. A
    revision this code does not know is taken to be newer: migrations are
    applied before the code that needs them, so a database ahead of the code
    is the normal state during a release.

    A database behind the code is not: the models map columns that only exist
    after the newest migrations, and every query on those tables fails until
    they are applied. Deploys must refuse while `is_behind` is true
    (alembic/README.md, "Release order").
    """

    current: str | None

    @property
    def is_current(self) -> bool:
        return self.current == SCHEMA_REVISION

    @property
    def is_behind(self) -> bool:
        """True when the database lacks a migration this code relies on."""
        return self.current is None or (
            self.current in SCHEMA_REVISIONS and self.current != SCHEMA_REVISION
        )


def read_schema_state(bind: Engine | None = None) -> SchemaState:
    """Read the revision recorded in alembic_version. Raises if the database cannot be reached."""
    with (bind or engine).connect() as conn:
        if not inspect(conn).has_table("alembic_version"):
            return SchemaState(current=None)
        revisions = conn.execute(text("SELECT version_num FROM alembic_version")).scalars().all()
    return SchemaState(current=", ".join(sorted(revisions)) or None)


def init_db() -> None:
    """Check that the schema has what this code needs. Creates and changes nothing.

    Kept under this name for the start-up paths that call it. It never raises:
    a schema that is behind, or a database that cannot be reached, is logged
    at ERROR and start-up carries on.
    """
    try:
        state = read_schema_state()
    except Exception as exc:  # noqa: BLE001  start-up must go on; the log line is the signal
        log.error("Schema check skipped: the database could not be reached: %s", exc)
        return
    if state.is_behind:
        log.error(
            "Database schema is at %s, but this code needs %s. Nothing was changed; "
            "apply the migrations as described in alembic/README.md.",
            state.current or "no recorded revision", SCHEMA_REVISION,
        )
    elif state.is_current:
        log.info("Database schema is at %s.", state.current)
    else:
        log.info("Database schema is at %s, newer than this code's %s.", state.current, SCHEMA_REVISION)


def test_connection() -> bool:
    """True if a trivial query succeeds."""
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return True
    except Exception as exc:  # noqa: BLE001  a probe: any failure means "not connected"
        log.error("DB connection failed: %s", exc)
        return False
