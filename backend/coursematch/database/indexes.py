"""
Vector (HNSW) indexes that the app's searches depend on.

The indexes are built by the Alembic migrations (the baseline holds them).
Nothing here runs DDL: a start-up that builds or rebuilds a 270 MB index takes
locks on live tables and memory from a small worker, and that is a migration's
job. This module only reports a missing index.

    python -m coursematch.database.indexes
"""

import logging
from dataclasses import dataclass

from sqlalchemy import Connection, Engine, text

from coursematch.database import connection

log = logging.getLogger(__name__)


@dataclass(frozen=True)
class VectorIndex:
    name: str
    table: str
    column: str


# Only indexes that a query reads. The course search in rag/tools.py orders by
# courses.description_embedding. Review and document-tree embeddings are
# written but never searched, so their indexes are left out: nothing here may
# ever ask for idx_reviews_embedding_hnsw back once decision D-68 drops it.
VECTOR_INDEXES = (
    VectorIndex("idx_courses_embedding_hnsw", "courses", "description_embedding"),
)


def missing_vector_indexes(conn: Connection) -> list[VectorIndex]:
    present = set(conn.execute(
        text("SELECT indexname FROM pg_indexes WHERE schemaname = 'public' AND indexname = ANY(:names)"),
        {"names": [index.name for index in VECTOR_INDEXES]},
    ).scalars())
    return [index for index in VECTOR_INDEXES if index.name not in present]


def create_hnsw_indexes(bind: Engine | None = None) -> list[VectorIndex]:
    """Report vector indexes that are missing, at ERROR. Creates nothing.

    Kept under this name because the worker's start-up calls it. Returns the
    missing indexes.
    """
    with (bind or connection.engine).connect() as conn:
        missing = missing_vector_indexes(conn)
    for index in missing:
        log.error(
            "Vector index %s on %s(%s) is missing; searches on it scan the whole table. "
            "Indexes are created by migrations (alembic/README.md), never at start-up.",
            index.name, index.table, index.column,
        )
    return missing


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(levelname)s | %(message)s")
    raise SystemExit(1 if create_hnsw_indexes() else 0)
