"""The derived-data jobs as the worker's cron command runs them: one job_runs row per run, with the job's rows.

worker/cron_jobs.py opens the job_run; the modules' own entry points open one
too, so the command must call their unrecorded steps (merge of WP-14 and WP-15).
"""

import pytest
import responses

from coursematch.pipeline import full_uwflow_sync
from tests.derived import uwflow_answers as uw
from tests.derived.catalogue import CS_341, CS_486, add_course, add_courses, job_runs
from worker import cron_jobs


@pytest.fixture
def requirements_catalogue(app_database):
    add_courses(app_database, "CS 240", "CS 240E", "CS 245", "CS 245E", "SE 212", "MATH 239", "MATH 249",
                "STAT 206", "STAT 230", "STAT 231", "STAT 240", "STAT 241", "CS 231", "ECE 406", "SYDE 522")
    add_course(app_database, "CS 341", requirements=CS_341)
    add_course(app_database, "CS 486", requirements=CS_486)
    return app_database


def test_the_course_graph_job_is_recorded_once_with_the_edges_it_wrote(requirements_catalogue):
    assert cron_jobs.run_job("course-graph") is True
    assert [tuple(run) for run in job_runs(requirements_catalogue)] == [("course-graph", "succeeded", 17, None)]


def test_a_refused_course_graph_rebuild_is_recorded_once_as_failed(app_database):
    assert cron_jobs.run_job("course-graph") is False
    [run] = job_runs(app_database)
    assert (run.job, run.status, run.rows_changed) == ("course-graph", "failed", None)
    assert "GraphRebuildRefused" in run.error


def test_the_search_vectors_job_is_recorded_once_with_the_vectors_it_refreshed(app_database):
    add_courses(app_database, "CS 135", "CS 136")

    assert cron_jobs.run_job("search-vectors") is True
    assert cron_jobs.run_job("search-vectors") is True
    assert [tuple(run) for run in job_runs(app_database)] == [
        ("search-vectors", "succeeded", 2, None), ("search-vectors", "succeeded", 0, None)]


def test_the_embeddings_job_is_recorded_once_with_the_courses_it_embedded(app_database, fake_embeddings):
    add_course(app_database, "CS 135", title="Designing Functional Programs", description="Racket and recursion.")
    add_course(app_database, "CS 136", title="Algorithm Design", description="C and memory.")
    add_course(app_database, "CS 138", title="Data Abstraction", description=None)

    assert cron_jobs.run_job("embeddings") is True
    assert len(fake_embeddings.texts) == 2
    assert [tuple(run) for run in job_runs(app_database)] == [("embeddings", "succeeded", 2, None)]


def test_the_uwflow_job_is_recorded_once_with_the_ratings_and_reviews_it_wrote(app_database, monkeypatch):
    add_courses(app_database, "CS 341", "CS 486")
    monkeypatch.setattr(full_uwflow_sync, "DELAY_SECONDS", 0.0)
    teaching = uw.prof(7243, "trevor_brown", "Trevor Brown")
    with responses.RequestsMock(assert_all_requests_are_fired=False) as mock:
        uw.serve(mock, {
            "cs341": uw.answer(uw.course("cs341", 1424, profs=[teaching], reviews=[uw.review(5, prof_entry=teaching)])),
            "cs486": uw.answer(uw.course("cs486", 1500)),
        })
        assert cron_jobs.run_job("uwflow") is True

    assert [tuple(run) for run in job_runs(app_database)] == [("uwflow", "succeeded", 3, None)]
