"""Start-up reports missing vector indexes and never builds one (B-46)."""

import logging

import schema_support as db

from coursematch.database.indexes import VECTOR_INDEXES, create_hnsw_indexes


def index_names(url: str) -> set[str]:
    with db.engine_for(url).connect() as conn:
        return set(conn.exec_driver_sql("SELECT indexname FROM pg_indexes WHERE schemaname = 'public'").scalars())


def test_nothing_is_reported_when_the_indexes_are_there(head_db, caplog):
    with caplog.at_level(logging.ERROR, logger="coursematch.database.indexes"):
        assert create_hnsw_indexes(db.engine_for(head_db)) == []
    assert caplog.records == []


def test_a_missing_search_index_is_reported_and_not_rebuilt(head_db, caplog):
    db.execute(head_db, "DROP INDEX idx_courses_embedding_hnsw")
    with caplog.at_level(logging.ERROR, logger="coursematch.database.indexes"):
        missing = create_hnsw_indexes(db.engine_for(head_db))
    assert [index.name for index in missing] == ["idx_courses_embedding_hnsw"]
    assert "idx_courses_embedding_hnsw" in caplog.records[0].getMessage()
    assert "idx_courses_embedding_hnsw" not in index_names(head_db)


def test_the_unused_review_index_is_never_asked_for_again(head_db):
    # B-46: idx_reviews_embedding_hnsw (273 MB in production) has never been scanned;
    # once D-68 drops it, no start-up may bring it back or complain about it.
    db.execute(head_db, "DROP INDEX idx_reviews_embedding_hnsw")
    assert create_hnsw_indexes(db.engine_for(head_db)) == []
    assert "idx_reviews_embedding_hnsw" not in index_names(head_db)
    assert "idx_reviews_embedding_hnsw" not in {index.name for index in VECTOR_INDEXES}
