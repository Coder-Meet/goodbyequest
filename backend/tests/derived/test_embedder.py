"""The change-driven embedder: changed text is embedded, unchanged text costs nothing, failures raise (B-24, B-10)."""

import pytest
from sqlalchemy import text

from coursematch.config.settings import settings
from coursematch.pipeline import embedder
from coursematch.pipeline.embedder import (
    EmbeddingFailed,
    course_embedding_text,
    embed_courses,
    embed_reviews,
    embedding_hash,
    run_embeddings_job,
)
from tests.derived.catalogue import add_course, job_runs
from tests.fakes import fake_vector


@pytest.fixture
def catalogue(app_database):
    add_course(app_database, "CS 135", title="Designing Functional Programs", description="Racket and recursion.")
    add_course(app_database, "CS 136", title="Algorithm Design", description="C and memory.")
    add_course(app_database, "CS 137", title="Programming Principles", description="   ")
    add_course(app_database, "CS 138", title="Data Abstraction", description=None)
    return app_database


def _vectors(engine) -> dict[str, tuple[str | None, list[float] | None]]:
    """Each course's (embedding_hash, vector); a plain query returns the vector as its text "[0.1,...]"."""
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT course_id, embedding_hash, description_embedding FROM courses")).all()
    return {row.course_id: (row.embedding_hash, None if row.description_embedding is None
                            else [float(v) for v in row.description_embedding.strip("[]").split(",")])
            for row in rows}


def _assert_embedded(engine, course_id, title, description):
    digest, vector = _vectors(engine)[course_id]
    expected_text = course_embedding_text(title, description)
    assert digest == embedding_hash(expected_text, settings.embedding_model)
    assert vector == pytest.approx(fake_vector(expected_text), abs=1e-6)


def test_the_first_run_embeds_every_described_course_and_records_the_text_behind_each_vector(
        catalogue, fake_embeddings):
    result = run_embeddings_job()

    assert fake_embeddings.texts == ["Designing Functional Programs — Racket and recursion.",
                                     "Algorithm Design — C and memory."]
    _assert_embedded(catalogue, "CS 135", "Designing Functional Programs", "Racket and recursion.")
    _assert_embedded(catalogue, "CS 136", "Algorithm Design", "C and memory.")
    assert _vectors(catalogue)["CS 137"] == (None, None) == _vectors(catalogue)["CS 138"]
    assert (result.courses.embedded, result.courses.cleared, result.reviews, result.rows) == (2, 0, 0, 2)
    assert [tuple(run) for run in job_runs(catalogue)] == [("embeddings", "succeeded", 2, None)]


def test_unchanged_text_is_not_embedded_again(catalogue, fake_embeddings):
    embed_courses()
    fake_embeddings.texts.clear()

    result = run_embeddings_job()

    assert fake_embeddings.texts == []
    assert (result.courses.embedded, result.rows) == (0, 0)
    assert [tuple(run) for run in job_runs(catalogue)] == [("embeddings", "succeeded", 0, None)]


def test_only_the_course_whose_text_changed_is_embedded_again(catalogue, fake_embeddings):
    embed_courses()
    fake_embeddings.texts.clear()
    with catalogue.begin() as conn:
        conn.execute(text("UPDATE courses SET description = 'C, memory and pointers.' WHERE course_id = 'CS 136'"))

    assert embed_courses().embedded == 1

    assert fake_embeddings.texts == ["Algorithm Design — C, memory and pointers."]
    _assert_embedded(catalogue, "CS 136", "Algorithm Design", "C, memory and pointers.")


def test_a_vector_whose_text_was_never_recorded_is_replaced(catalogue, fake_embeddings):
    """Every vector made before migration 0007 has no hash: the first run re-embeds it (decision D-32)."""
    with catalogue.begin() as conn:
        conn.execute(text("UPDATE courses SET description_embedding = :v WHERE course_id = 'CS 135'"),
                     {"v": str(fake_vector("some older text"))})

    assert embed_courses().embedded == 2

    _assert_embedded(catalogue, "CS 135", "Designing Functional Programs", "Racket and recursion.")


def test_a_course_whose_vector_was_removed_is_embedded_again(catalogue, fake_embeddings):
    embed_courses()
    with catalogue.begin() as conn:
        conn.execute(text("UPDATE courses SET description_embedding = NULL WHERE course_id = 'CS 136'"))

    assert embed_courses().embedded == 1

    _assert_embedded(catalogue, "CS 136", "Algorithm Design", "C and memory.")


def test_a_new_embedding_model_embeds_everything_again(catalogue, fake_embeddings, monkeypatch):
    embed_courses()
    monkeypatch.setattr(settings, "embedding_model", "text-embedding-999")

    assert embed_courses().embedded == 2


def test_a_course_that_lost_its_description_loses_its_vector(catalogue, fake_embeddings):
    embed_courses()
    with catalogue.begin() as conn:
        conn.execute(text("UPDATE courses SET description = '' WHERE course_id = 'CS 135'"))

    assert embed_courses() == embedder.CourseEmbeddings(embedded=0, cleared=1)

    assert _vectors(catalogue)["CS 135"] == (None, None)
    assert embed_courses() == embedder.CourseEmbeddings(embedded=0, cleared=0)


def test_writing_a_vector_does_not_move_the_catalogue_sync_timestamp(catalogue, fake_embeddings):
    with catalogue.begin() as conn:
        conn.execute(text("UPDATE courses SET last_updated = '2026-01-01T00:00:00Z'"))

    embed_courses()

    with catalogue.connect() as conn:
        assert conn.execute(text("SELECT count(*) FROM courses WHERE last_updated <> '2026-01-01T00:00:00Z'")
                            ).scalar_one() == 0


def test_a_failed_batch_raises_after_keeping_the_batches_before_it(catalogue, fake_embeddings, monkeypatch):
    add_course(catalogue, "CS 139", title="Extra", description="Third course.")
    real = fake_embeddings.embed_documents
    calls = []

    def second_batch_fails(texts):
        calls.append(list(texts))
        if len(calls) == 2:
            raise TimeoutError("deadline exceeded")
        return real(texts)

    monkeypatch.setattr(fake_embeddings, "embed_documents", second_batch_fails)

    with pytest.raises(EmbeddingFailed, match=r"courses 3-3 of 3: the embeddings model failed: TimeoutError"):
        run_embeddings_job(batch_size=2)

    vectors = _vectors(catalogue)
    assert vectors["CS 135"][0] is not None and vectors["CS 136"][0] is not None
    assert vectors["CS 139"] == (None, None)
    (run,) = job_runs(catalogue)
    assert (run.job, run.status, run.error.split(":")[0]) == ("embeddings", "failed", "EmbeddingFailed")


@pytest.mark.parametrize(("answer", "problem"), [
    (lambda texts: [fake_vector(t) for t in texts][:-1], r"asked for 2 vectors of 768 values, got 1 of \[768\]"),
    (lambda texts: [fake_vector(t)[:10] for t in texts], r"asked for 2 vectors of 768 values, got 2 of \[10\]"),
])
def test_an_answer_of_the_wrong_size_raises_and_writes_nothing(catalogue, fake_embeddings, monkeypatch, answer,
                                                               problem):
    monkeypatch.setattr(fake_embeddings, "embed_documents", answer)

    with pytest.raises(EmbeddingFailed, match=problem):
        embed_courses()

    assert all(value == (None, None) for value in _vectors(catalogue).values())


def test_nothing_to_embed_builds_no_client(catalogue, fake_embeddings, monkeypatch):
    embed_courses()

    def no_client():
        raise AssertionError("the embeddings client was built with nothing to embed")

    monkeypatch.setattr(embedder, "_get_embeddings_client", no_client)
    assert run_embeddings_job().rows == 0


def test_a_batch_size_below_one_is_refused(catalogue, fake_embeddings):
    with pytest.raises(ValueError, match="at least 1"):
        embed_courses(batch_size=0)


# ── Reviews ────────────────────────────────────────────────────────
def _add_review(engine, review_id, course_comment, prof_comment=None, embedded=False):
    with engine.begin() as conn:
        conn.execute(text("""
            INSERT INTO reviews (id, course_id, course_comment, prof_comment, comment_embedding)
            VALUES (:id, 'CS 135', :c, :p, :v)
        """), {"id": review_id, "c": course_comment, "p": prof_comment,
               "v": str(fake_vector("old")) if embedded else None})


def test_reviews_with_text_and_no_vector_are_embedded(catalogue, fake_embeddings):
    _add_review(catalogue, 1, "Great course.", "Clear lectures.")
    _add_review(catalogue, 2, None, "Helpful prof.")
    _add_review(catalogue, 3, "Already done.", embedded=True)
    _add_review(catalogue, 4, "  ", "")

    assert embed_reviews() == 2

    assert fake_embeddings.texts == ["Great course. Clear lectures.", "Helpful prof."]
    with catalogue.connect() as conn:
        missing = conn.execute(text("SELECT id FROM reviews WHERE comment_embedding IS NULL ORDER BY id")).scalars()
        assert list(missing) == [4]
    assert embed_reviews() == 0


# ── The plan ───────────────────────────────────────────────────────
def test_the_plan_counts_what_a_first_run_would_embed_without_embedding_or_writing(catalogue, monkeypatch, capsys):
    with catalogue.begin() as conn:
        conn.execute(text("UPDATE courses SET description_embedding = :v WHERE course_id IN ('CS 135', 'CS 138')"),
                     {"v": str(fake_vector("old"))})
    _add_review(catalogue, 1, "Great course.")
    monkeypatch.setattr(embedder, "_get_embeddings_client", lambda: pytest.fail("--plan built a client"))
    before = _vectors(catalogue)

    assert embedder.main(["--plan"]) == 0

    assert capsys.readouterr().out.splitlines() == [
        "2 courses have a description; 0 have a vector made from their current text.",
        ("A run would embed 2 courses: 1 that have no vector and 1 whose vector was made from other text "
         "or is not recorded."),
        "It would clear 1 vectors of courses without a description, and embed 1 reviews.",
    ]
    assert _vectors(catalogue) == before
    assert job_runs(catalogue) == []


def test_the_command_runs_the_job_and_exits_1_when_it_fails(catalogue, fake_embeddings, monkeypatch):
    assert embedder.main([]) == 0
    assert [run.status for run in job_runs(catalogue)] == ["succeeded"]

    with catalogue.begin() as conn:
        conn.execute(text("UPDATE courses SET description = 'changed' WHERE course_id = 'CS 135'"))
    monkeypatch.setattr(fake_embeddings, "embed_documents", lambda texts: 1 / 0)
    assert embedder.main([]) == 1
    assert [run.status for run in job_runs(catalogue)] == ["succeeded", "failed"]
