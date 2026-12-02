"""Baseline: production's schema as of 2026-11-19.

Taken read-only with `pg_dump --schema-only --no-owner --no-privileges` from
the local copy of production in the gq-pg container (decision D-60). The dump
is kept unedited in alembic/baseline/; this revision runs its DDL and adds the
rows of `supported_terms` that production held that day.

This revision builds a database from nothing. A database that already has the
schema (production) must record it instead of running it:

    alembic stamp 0001_baseline

It refuses to run on a database that already has tables, and it cannot be
downgraded: reversing it would mean dropping every table.
"""

from pathlib import Path

import sqlalchemy as sa
from alembic import context, op

revision = "0001_baseline"
down_revision = None
branch_labels = None
depends_on = None

SCHEMA_DUMP = Path(__file__).resolve().parent.parent / "baseline" / "production-schema-2026-11-19.sql"

# Statements of the dump that build the schema. Everything else in it is a
# session setting for pg_dump's own restore (one of them empties search_path
# for the rest of the session, another sets lock_timeout to 0) and is dropped.
_SCHEMA_PREFIXES = (
    "CREATE EXTENSION ",
    "CREATE TABLE ",
    "CREATE SEQUENCE ",
    "ALTER SEQUENCE ",
    "ALTER TABLE ",
    "CREATE INDEX ",
    "CREATE UNIQUE INDEX ",
)
_SESSION_PREFIXES = ("SET ", "SELECT pg_catalog.set_config(", "COMMENT ON EXTENSION ")

# supported_terms in production on 2026-11-19. Later terms are added by the
# term rollover procedure, not by migrations.
SUPPORTED_TERMS = (
    ("1271", "Winter 2027", True, True, 1),
    ("1275", "Spring 2027", False, False, 2),
    ("1265", "Spring 2026", False, False, 3),
    ("1261", "Winter 2026", False, False, 4),
)


def schema_statements(dump: str) -> list[str]:
    """The DDL statements of a pg_dump schema dump, in order.

    Fails on any statement it does not recognise, so a regenerated dump with
    something new in it cannot be applied half-understood.
    """
    lines = [
        line
        for line in dump.splitlines()
        if line.strip() and not line.startswith("--") and not line.startswith("\\")
    ]
    statements = [part.strip() for part in "\n".join(lines).split(";\n")]
    statements[-1] = statements[-1].removesuffix(";").strip()
    kept = []
    for statement in filter(None, statements):
        if statement.startswith(_SCHEMA_PREFIXES):
            kept.append(statement)
        elif not statement.startswith(_SESSION_PREFIXES):
            raise ValueError(f"unexpected statement in the schema dump: {statement[:80]!r}")
    return kept


def _refuse_existing_schema() -> None:
    tables = op.get_bind().execute(sa.text(
        "SELECT table_name FROM information_schema.tables"
        " WHERE table_schema = 'public' AND table_name <> 'alembic_version'"
        " ORDER BY table_name LIMIT 3"
    )).scalars().all()
    if tables:
        raise RuntimeError(
            f"This database already has tables ({', '.join(tables)}, ...). The baseline only builds a "
            "database from nothing. If this database already has the production schema, record the "
            "baseline instead of running it: alembic stamp 0001_baseline"
        )


def upgrade() -> None:
    if not context.is_offline_mode():
        _refuse_existing_schema()
    for statement in schema_statements(SCHEMA_DUMP.read_text(encoding="utf-8")):
        op.execute(statement)
    supported_terms = sa.table(
        "supported_terms",
        sa.column("term_code", sa.String),
        sa.column("label", sa.String),
        sa.column("is_default", sa.Boolean),
        sa.column("is_active", sa.Boolean),
        sa.column("sort_order", sa.Integer),
    )
    op.bulk_insert(supported_terms, [
        {"term_code": code, "label": label, "is_default": is_default, "is_active": is_active, "sort_order": order}
        for code, label, is_default, is_active, order in SUPPORTED_TERMS
    ])


def downgrade() -> None:
    raise RuntimeError(
        "The baseline cannot be downgraded: it would drop every table. Downgrade to 0001_baseline at the lowest."
    )
