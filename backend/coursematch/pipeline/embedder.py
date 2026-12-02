"""Embeddings for semantic course search, recomputed only when the text behind them changes.

Each course's vector is computed from `course_embedding_text(title,
description)`. The hash of that text, and of the model that embedded it, is
stored next to the vector in courses.embedding_hash. A course is embedded again
only when the hash of its current text differs, so the nightly run costs Vertex
calls for the catalogue's changes and nothing else (B-24). A course that lost
its description loses its vector too: semantic search must not find it by text
it no longer has.

Reviews have no hash column. Their text is not edited by any job here except
the UWFlow sync, which clears a review's vector when its comment changes, so
"no vector" is the whole test.

A failed Vertex call stops the run and raises; batches already written stay.

    python -m coursematch.pipeline.embedder --plan   # counts only: no Vertex call, no write
    python -m coursematch.pipeline.embedder          # the `embeddings` job, recorded in job_runs

The first run after migration 0007 re-embeds every described course, because
no hash records which text their current vectors came from (decision D-32);
`--plan` says how many.
"""

import argparse
import hashlib
import logging
import sys
from collections.abc import Sequence
from dataclasses import dataclass

from langchain_core.embeddings import Embeddings
from pgvector.sqlalchemy import Vector
from sqlalchemy import bindparam, text
from sqlalchemy.engine import Connection

from coursematch.config.settings import settings
from coursematch.database import connection
from coursematch.database.models import VECTOR_DIM
from coursematch.ops.job_runs import job_run

log = logging.getLogger(__name__)


class EmbeddingFailed(RuntimeError):
    """A batch could not be embedded; the batches before it were written."""


def _get_embeddings_client() -> Embeddings:
    """The Vertex AI embeddings model named in the settings, built on first use."""
    from langchain_google_vertexai import VertexAIEmbeddings

    return VertexAIEmbeddings(
        model_name=settings.embedding_model,
        project=settings.vertex_project_id,
        location=settings.vertex_location,
    )


def course_embedding_text(title: str | None, description: str | None) -> str:
    return f"{title or ''} — {description or ''}".strip()


def embedding_hash(embedded_text: str, model: str) -> str:
    """sha256 of the model and the text: a new model re-embeds everything, as it must."""
    return hashlib.sha256(f"{model}\n{embedded_text}".encode()).hexdigest()


def _described(description: str | None) -> bool:
    return bool(description and description.strip())


# ── What a run would do ────────────────────────────────────────────
@dataclass(frozen=True)
class PendingCourse:
    course_id: str
    text: str
    hash: str
    has_vector: bool


@dataclass(frozen=True)
class CoursePlan:
    described: int
    current: int
    pending: tuple[PendingCourse, ...]
    to_clear: tuple[str, ...]

    @property
    def never_embedded(self) -> int:
        return sum(not course.has_vector for course in self.pending)


def plan_courses(conn: Connection, model: str) -> CoursePlan:
    """Which courses need a vector, which have a current one, and which hold a vector they should not."""
    rows = conn.execute(text("""
        SELECT course_id, title, description, embedding_hash, description_embedding IS NOT NULL AS has_vector
        FROM courses ORDER BY course_id
    """)).all()
    pending: list[PendingCourse] = []
    to_clear: list[str] = []
    current = described = 0
    for row in rows:
        if not _described(row.description):
            if row.has_vector or row.embedding_hash is not None:
                to_clear.append(row.course_id)
            continue
        described += 1
        embedded_text = course_embedding_text(row.title, row.description)
        digest = embedding_hash(embedded_text, model)
        if row.has_vector and row.embedding_hash == digest:
            current += 1
        else:
            pending.append(PendingCourse(row.course_id, embedded_text, digest, row.has_vector))
    return CoursePlan(described, current, tuple(pending), tuple(to_clear))


_REVIEW_TEXT = "btrim(concat_ws(' ', course_comment, prof_comment))"


def count_pending_reviews(conn: Connection) -> int:
    return conn.execute(text(
        f"SELECT count(*) FROM reviews WHERE comment_embedding IS NULL AND {_REVIEW_TEXT} <> ''"
    )).scalar_one()


# ── Embedding ──────────────────────────────────────────────────────
def _embed(embeddings: Embeddings, texts: Sequence[str], label: str) -> list[list[float]]:
    try:
        vectors = embeddings.embed_documents(list(texts))
    except Exception as exc:
        raise EmbeddingFailed(f"{label}: the embeddings model failed: {type(exc).__name__}: {exc}") from exc
    if len(vectors) != len(texts) or any(len(vector) != VECTOR_DIM for vector in vectors):
        raise EmbeddingFailed(
            f"{label}: asked for {len(texts)} vectors of {VECTOR_DIM} values, "
            f"got {len(vectors)} of {sorted({len(vector) for vector in vectors})}"
        )
    return vectors


def _in_batches(count: int, size: int) -> range:
    if size < 1:
        raise ValueError(f"the batch size must be at least 1, not {size}")
    return range(0, count, size)


@dataclass(frozen=True)
class CourseEmbeddings:
    embedded: int
    cleared: int


# Plain SQL, not the ORM's update: that would also move courses.last_updated,
# which records the catalogue sync.
_STORE_COURSE = text(
    "UPDATE courses SET description_embedding = :vector, embedding_hash = :digest WHERE course_id = :cid"
).bindparams(bindparam("vector", type_=Vector(VECTOR_DIM)))
_CLEAR_COURSES = text("""
    UPDATE courses SET description_embedding = NULL, embedding_hash = NULL
    WHERE course_id = ANY(CAST(:ids AS text[]))
""")


def embed_courses(*, batch_size: int | None = None) -> CourseEmbeddings:
    """Embed every course whose text changed since its vector was made; clear vectors of undescribed courses."""
    model = settings.embedding_model
    size = settings.embedding_batch_size if batch_size is None else batch_size
    with connection.engine.connect() as conn:
        plan = plan_courses(conn, model)
    log.info("Courses: %d described, %d current, %d to embed (%d never embedded), %d vectors to clear",
             plan.described, plan.current, len(plan.pending), plan.never_embedded, len(plan.to_clear))
    if plan.to_clear:
        with connection.engine.begin() as conn:
            conn.execute(_CLEAR_COURSES, {"ids": list(plan.to_clear)})
    client: Embeddings | None = None
    embedded = 0
    for start in _in_batches(len(plan.pending), size):
        batch = plan.pending[start:start + size]
        if client is None:
            client = _get_embeddings_client()
        vectors = _embed(client, [course.text for course in batch],
                         f"courses {start + 1}-{start + len(batch)} of {len(plan.pending)}")
        with connection.engine.begin() as conn:
            conn.execute(_STORE_COURSE, [
                {"cid": course.course_id, "vector": vector, "digest": course.hash}
                for course, vector in zip(batch, vectors, strict=True)
            ])
        embedded += len(batch)
    return CourseEmbeddings(embedded=embedded, cleared=len(plan.to_clear))


_STORE_REVIEW = text("UPDATE reviews SET comment_embedding = :vector WHERE id = :rid").bindparams(
    bindparam("vector", type_=Vector(VECTOR_DIM)))


def embed_reviews(*, batch_size: int | None = None) -> int:
    """Embed every review with comment text and no vector; returns how many."""
    size = settings.embedding_batch_size if batch_size is None else batch_size
    with connection.engine.connect() as conn:
        rows = conn.execute(text(
            f"SELECT id, {_REVIEW_TEXT} AS comment FROM reviews "
            f"WHERE comment_embedding IS NULL AND {_REVIEW_TEXT} <> '' ORDER BY id"
        )).all()
    log.info("Reviews: %d to embed", len(rows))
    client: Embeddings | None = None
    for start in _in_batches(len(rows), size):
        batch = rows[start:start + size]
        if client is None:
            client = _get_embeddings_client()
        vectors = _embed(client, [row.comment for row in batch],
                         f"reviews {start + 1}-{start + len(batch)} of {len(rows)}")
        with connection.engine.begin() as conn:
            conn.execute(_STORE_REVIEW, [
                {"rid": row.id, "vector": vector} for row, vector in zip(batch, vectors, strict=True)
            ])
    return len(rows)


@dataclass(frozen=True)
class EmbeddingRun:
    courses: CourseEmbeddings
    reviews: int

    @property
    def rows(self) -> int:
        return self.courses.embedded + self.courses.cleared + self.reviews


def run_embeddings_job(*, batch_size: int | None = None) -> EmbeddingRun:
    """The `embeddings` job: courses, then reviews, recorded in job_runs. Runs after the catalogue sync."""
    with job_run("embeddings") as run:
        result = EmbeddingRun(courses=embed_courses(batch_size=batch_size), reviews=embed_reviews(batch_size=batch_size))
        run.rows = result.rows
    return result


# ── Command line ───────────────────────────────────────────────────
def describe_plan(plan: CoursePlan, reviews: int) -> str:
    replaced = len(plan.pending) - plan.never_embedded
    return (
        f"{plan.described} courses have a description; {plan.current} have a vector made from their current text.\n"
        f"A run would embed {len(plan.pending)} courses: {plan.never_embedded} that have no vector and "
        f"{replaced} whose vector was made from other text or is not recorded.\n"
        f"It would clear {len(plan.to_clear)} vectors of courses without a description, "
        f"and embed {reviews} reviews."
    )


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--plan", action="store_true", help="count what a run would do; no Vertex call, no write")
    args = parser.parse_args(argv)
    try:
        if args.plan:
            with connection.engine.connect() as conn:
                print(describe_plan(plan_courses(conn, settings.embedding_model), count_pending_reviews(conn)))
            return 0
        result = run_embeddings_job()
    except Exception:
        log.exception("Embedding run failed")
        return 1
    log.info("Embedded %d courses, cleared %d, embedded %d reviews",
             result.courses.embedded, result.courses.cleared, result.reviews)
    return 0


if __name__ == "__main__":
    from coursematch.ops.logging_setup import setup_logging

    setup_logging()
    sys.exit(main())
