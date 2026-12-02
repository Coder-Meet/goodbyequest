"""How migrations reach the database.

Migrations are a deliberate step, never part of app start:

    MIGRATION_DATABASE_URL=postgresql://user:pass@host/db alembic upgrade +1

- The URL comes from MIGRATION_DATABASE_URL and nowhere else. The app's
  DATABASE_URL and `.env` are never read, so a shell or checkout that happens
  to hold production settings cannot migrate production by accident.
- On Neon the URL must be the direct endpoint. A pooled host ("-pooler") is
  refused: PgBouncer in transaction mode is no place for DDL.
- Each migration runs in its own transaction, under a lock_timeout (default
  5s, `-x lock_timeout=10s` to change it). While a migration waits for its
  lock, every later query on that table queues behind it; the lock_timeout
  bounds that stall, after which the migration fails and rolls back.
- `--sql` (offline mode) prints the SQL instead of running it.
"""

import os
import re
from logging.config import fileConfig

from alembic import context
from sqlalchemy import MetaData, create_engine, pool
from sqlalchemy.engine import URL, make_url

URL_VARIABLE = "MIGRATION_DATABASE_URL"
DEFAULT_LOCK_TIMEOUT = "5s"
_LOCK_TIMEOUT_FORMAT = re.compile(r"^[1-9][0-9]*(ms|s|min)$")

config = context.config
if config.config_file_name is not None and config.attributes.get("configure_logger", True):
    fileConfig(config.config_file_name, disable_existing_loggers=False)


class MigrationSetupError(RuntimeError):
    """The migration command was started without what it needs to run safely."""


def migration_url() -> URL:
    raw = os.environ.get(URL_VARIABLE, "").strip()
    if not raw:
        raise MigrationSetupError(
            f"{URL_VARIABLE} is not set. Migrations never read DATABASE_URL or .env; "
            f"set {URL_VARIABLE} to the database to migrate (on Neon: the direct endpoint)."
        )
    url = make_url(raw)
    if url.get_backend_name() != "postgresql":
        raise MigrationSetupError(f"{URL_VARIABLE} must be a PostgreSQL URL, not {url.get_backend_name()!r}.")
    if "-pooler." in (url.host or ""):
        raise MigrationSetupError(
            f"{URL_VARIABLE} points at Neon's pooler. Use the direct endpoint: the same host without '-pooler'."
        )
    return url.set(drivername="postgresql+psycopg2")


def lock_timeout() -> str:
    value = context.get_x_argument(as_dictionary=True).get("lock_timeout", DEFAULT_LOCK_TIMEOUT)
    if not _LOCK_TIMEOUT_FORMAT.match(value):
        raise MigrationSetupError(f"-x lock_timeout={value!r} is not a duration such as 500ms, 5s or 1min.")
    return value


def target_metadata() -> MetaData | None:
    # Only `alembic revision --autogenerate` needs the models. Importing them
    # also imports the app's settings, which nothing else here should do.
    if getattr(config.cmd_opts, "autogenerate", False):
        from coursematch.database.models import Base

        return Base.metadata
    return None


def run_migrations_offline() -> None:
    context.configure(
        url=migration_url(),
        literal_binds=True,
        transaction_per_migration=True,
        dialect_opts={"paramstyle": "named"},
    )
    context.execute(f"SET lock_timeout = '{lock_timeout()}'")
    with context.begin_transaction():
        context.run_migrations()


def run_migrations_online() -> None:
    timeout = lock_timeout()
    engine = create_engine(migration_url(), poolclass=pool.NullPool, connect_args={"connect_timeout": 10})
    with engine.connect() as connection:
        # A session-level SET is safe here: this is a direct connection of our
        # own, closed when the command ends, and it must cover every migration.
        connection.exec_driver_sql(f"SET lock_timeout = '{timeout}'")
        connection.commit()
        context.configure(
            connection=connection,
            target_metadata=target_metadata(),
            transaction_per_migration=True,
        )
        with context.begin_transaction():
            context.run_migrations()


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
