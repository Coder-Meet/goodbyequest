"""The UWFlow job on the disposable database: it writes what the readers read and fails loudly (B-36, B-10)."""

import datetime as dt

import pytest
import requests
import responses
from sqlalchemy import text

from coursematch.pipeline import full_uwflow_sync as sync
from coursematch.pipeline.full_uwflow_sync import (
    UWFlowSyncFailed,
    run_uwflow_job,
    sync_uwflow,
)
from coursematch.pipeline.scrapers.uwflow import UWFlowClient
from tests.derived import uwflow_answers as uw
from tests.derived.catalogue import add_courses, job_runs

TEACHING = uw.prof(7243, "trevor_brown", "Trevor Brown")
VISITING = uw.prof(11983, "pat_lee", "Pat Lee", rated=False)


@pytest.fixture
def uwflow(monkeypatch):
    monkeypatch.setattr(sync, "DELAY_SECONDS", 0.0)
    with responses.RequestsMock(assert_all_requests_are_fired=False) as mock:
        yield mock


@pytest.fixture
def catalogue(app_database):
    add_courses(app_database, "CS 341", "CS 486", "000381")
    return app_database


def _cs_341(**changes):
    return uw.answer(uw.course(
        "cs341", 1424, profs=[TEACHING], postrequisites=("cs486", "cm434"),
        reviews=[uw.review(5, prof_entry=TEACHING, **changes), uw.review(6, prof_entry=VISITING, liked=0, easy=None),
                 uw.review(7, created_at="2026-03-17T22:09:50Z")],
    ))


def _rows(engine, sql):
    with engine.connect() as conn:
        return [tuple(row) for row in conn.execute(text(sql))]


def test_a_run_stores_what_the_course_page_and_the_chat_tools_read(catalogue, uwflow):
    asked = uw.serve(uwflow, {"cs341": _cs_341(), "cs486": uw.answer(uw.course("cs486", 1500))})

    result = run_uwflow_job()

    assert asked == ["cs341", "cs486"], "only codes UWFlow can know are looked up"
    assert (result.found, result.ratings, result.reviews, result.professors, result.rows) == (2, 2, 3, 2, 5)
    assert _rows(catalogue, """
        SELECT course_id, uwflow_id, uwflow_url, rating_liked, filled_count, comment_count, prereqs, antireqs, leads_to
        FROM course_ratings ORDER BY course_id""") == [
        ("CS 341", 1424, "https://uwflow.com/course/cs341", 0.87, 737, 120, "CS240 or CS240E", "CS231", "cs486, cm434"),
        ("CS 486", 1500, "https://uwflow.com/course/cs486", 0.87, 737, 120, "CS240 or CS240E", "CS231", None),
    ]
    assert _rows(catalogue, """
        SELECT id, course_id, uwflow_course_id, professor_id, liked, course_easy, course_useful, prof_clear,
               prof_engaging, course_comment, created_at, updated_at
        FROM reviews ORDER BY id""") == [
        (5, "CS 341", 1424, "7243", "1", "2", "3", "4", "0", "Fair.", "2026-03-18 18:53:52.45698",
         "2026-03-18 18:53:52.45698"),
        (6, "CS 341", 1424, "11983", "0", None, "3", "4", "0", "Fair.", "2026-03-18 18:53:52.45698",
         "2026-03-18 18:53:52.45698"),
        (7, "CS 341", 1424, None, "1", "2", "3", "4", "0", "Fair.", "2026-03-17 22:09:50", "2026-03-17 22:09:50"),
    ]
    assert _rows(catalogue, """
        SELECT id, code, name, uwflow_url, picture_url, rating_clear, filled_count FROM professors ORDER BY id""") == [
        (7243, "trevor_brown", "Trevor Brown", "https://uwflow.com/professor/trevor_brown",
         "https://example.invalid/trevor_brown.jpg", 0.5, 8),
        (11983, "pat_lee", "Pat Lee", "https://uwflow.com/professor/pat_lee", None, None, 0),
    ]
    assert _rows(catalogue, "SELECT course_id, professor_id FROM course_professors") == [("CS 341", 7243)]
    assert [tuple(run) for run in job_runs(catalogue)] == [("uwflow", "succeeded", 5, None)]


def test_a_review_listed_twice_in_one_answer_is_stored_once(catalogue, uwflow):
    """One multi-row upsert cannot write the same id twice ("cannot affect row a second time")."""
    uw.serve(uwflow, {"cs341": uw.answer(uw.course("cs341", 1424, reviews=[uw.review(5), uw.review(5)])),
                      "cs486": uw.answer(uw.course("cs486", 1500))})

    result = sync_uwflow(UWFlowClient())

    assert (result.failed, result.reviews) == (0, 1)
    assert _rows(catalogue, "SELECT id, course_id FROM reviews") == [(5, "CS 341")]


def test_a_second_run_updates_in_place_and_clears_the_vector_of_an_edited_comment(catalogue, uwflow):
    comment = {"now": "Fair."}
    uw.serve(uwflow, {"cs341": lambda: _cs_341(course_comment=comment["now"]),
                      "cs486": lambda: uw.answer(uw.course("cs486", 1500))})
    sync_uwflow(UWFlowClient())
    comment["now"] = "Edited."
    with catalogue.begin() as conn:
        conn.execute(text("UPDATE reviews SET comment_embedding = :v"), {"v": str([0.1] * 768)})
        conn.execute(text("UPDATE course_ratings SET last_updated = '2026-03-19T00:00:00Z'"))
        conn.execute(text("UPDATE professors SET rmp_rating = 4.5 WHERE id = 11983"))

    sync_uwflow(UWFlowClient())

    assert _rows(catalogue, "SELECT id, course_comment, comment_embedding IS NULL FROM reviews ORDER BY id") == [
        (5, "Edited.", True), (6, "Fair.", False), (7, "Fair.", False)]
    (refreshed,) = _rows(catalogue, "SELECT min(last_updated) FROM course_ratings")
    assert refreshed[0] > dt.datetime(2026, 3, 19, tzinfo=dt.UTC)
    assert _rows(catalogue, "SELECT count(*) FROM course_professors") == [(1,)]
    assert _rows(catalogue, "SELECT rmp_rating FROM professors WHERE id = 11983") == [(4.5,)], \
        "columns another sync owns are left alone"


def test_an_empty_catalogue_fails_before_asking_anything(app_database, uwflow):
    asked = uw.serve(uwflow, {})

    with pytest.raises(UWFlowSyncFailed, match="the catalogue has no course to look up"):
        run_uwflow_job()

    assert asked == []
    assert [(run.job, run.status) for run in job_runs(app_database)] == [("uwflow", "failed")]


def test_a_graphql_error_fails_the_run_but_keeps_the_courses_that_were_written(catalogue, uwflow):
    uw.serve(uwflow, {"cs341": _cs_341(), "cs486": {"errors": [{"message": "field 'x' not found"}]}})

    with pytest.raises(UWFlowSyncFailed, match="1 lookups had GraphQL errors"):
        run_uwflow_job()

    assert _rows(catalogue, "SELECT course_id FROM course_ratings") == [("CS 341",)]
    (run,) = job_runs(catalogue)
    assert (run.status, run.rows_changed) == ("failed", None)
    assert "GraphQL errors" in run.error


def test_more_than_five_percent_failed_lookups_fail_the_run(app_database, uwflow):
    codes = [f"CS {number}" for number in range(100, 140)]
    add_courses(app_database, *codes)
    uw.serve(uwflow, lambda code: 503 if code in {"cs100", "cs110", "cs120"} else uw.answer(uw.course(code, 1)))

    with pytest.raises(UWFlowSyncFailed, match="3 lookups failed, more than 5%"):
        sync_uwflow(UWFlowClient())


def test_up_to_five_percent_failed_lookups_still_succeed(app_database, uwflow):
    add_courses(app_database, *[f"CS {number}" for number in range(100, 140)])
    uw.serve(uwflow, lambda code: 503 if code in {"cs100", "cs110"} else uw.answer(uw.course(code, 1)))

    result = sync_uwflow(UWFlowClient())

    assert (result.looked_up, result.found, result.failed) == (40, 38, 2)


def test_a_run_of_failures_stops_the_job_at_once(app_database, uwflow):
    add_courses(app_database, *[f"CS {number}" for number in range(100, 200)])
    asked = uw.serve(uwflow, lambda code: requests.ConnectionError("down"))

    with pytest.raises(UWFlowSyncFailed, match="25 lookups in a row failed; stopped"):
        sync_uwflow(UWFlowClient())

    assert len(asked) == 25


def test_failures_that_are_not_in_a_row_do_not_stop_the_job_early(app_database, uwflow):
    add_courses(app_database, *[f"CS {number}" for number in range(100, 160)])
    asked = uw.serve(uwflow, lambda code: 503 if int(code[2:]) % 2 else uw.answer(uw.course(code, 1)))

    with pytest.raises(UWFlowSyncFailed, match="30 lookups failed, more than 5%"):
        sync_uwflow(UWFlowClient())

    assert len(asked) == 60


def test_a_database_error_counts_as_a_failed_course(catalogue, uwflow):
    clash = uw.prof(9, "trevor_brown", "Someone Else")  # professors.code is unique
    uw.serve(uwflow, {"cs341": _cs_341(), "cs486": uw.answer(uw.course("cs486", 1500, profs=[clash]))})

    with pytest.raises(UWFlowSyncFailed, match="1 lookups failed"):
        sync_uwflow(UWFlowClient())

    assert _rows(catalogue, "SELECT course_id FROM course_ratings") == [("CS 341",)], "the failed course left nothing"


def test_most_courses_missing_from_uwflow_fails_the_run(catalogue, uwflow):
    uw.serve(uwflow, {"cs341": _cs_341()})
    add_courses(catalogue, "CS 100", "CS 101")

    with pytest.raises(UWFlowSyncFailed, match="only 1 courses were found on UWFlow, fewer than 50%"):
        sync_uwflow(UWFlowClient())


def test_half_the_courses_found_is_enough(catalogue, uwflow):
    uw.serve(uwflow, {"cs341": _cs_341(), "cs486": uw.answer(uw.course("cs486", 1500))})
    add_courses(catalogue, "CS 100", "CS 101")

    result = sync_uwflow(UWFlowClient())

    assert (result.found, result.not_on_uwflow) == (2, 2)


def test_a_dry_run_asks_and_judges_but_writes_nothing(catalogue, uwflow, capsys):
    asked = uw.serve(uwflow, {"cs341": _cs_341(), "cs486": uw.answer(uw.course("cs486", 1500))})

    assert sync.main(["--dry-run", "--limit", "1"]) == 0

    assert asked == ["cs341"]
    assert capsys.readouterr().out.strip() == (
        "1 of 1 courses looked up: 1 found, 0 not on UWFlow, 0 failed, 0 GraphQL errors; "
        "wrote 0 ratings, 0 reviews, 0 professors")
    assert _rows(catalogue, "SELECT count(*) FROM course_ratings") == [(0,)]
    assert job_runs(catalogue) == []


def test_the_command_refuses_a_partial_real_run_and_exits_1_on_failure(catalogue, uwflow):
    with pytest.raises(SystemExit) as refused:
        sync.main(["--limit", "5"])
    assert refused.value.code == 2

    uw.serve(uwflow, {"cs341": {"errors": [{"message": "no"}]}})
    assert sync.main([]) == 1
    assert [(run.job, run.status) for run in job_runs(catalogue)] == [("uwflow", "failed")]


@pytest.mark.parametrize(("value", "stored"), [(1.0, "1"), (0.0, "0"), (2.5, "2.5"), (None, None)])
def test_scores_are_stored_as_the_text_the_readers_expect(value, stored):
    assert sync._score_text(value) == stored


@pytest.mark.parametrize(("value", "stored"), [
    (dt.datetime(2026, 3, 18, 18, 53, 52, 456980, tzinfo=dt.UTC), "2026-03-18 18:53:52.45698"),
    (dt.datetime(2026, 3, 18, 18, 53, 52, 500000, tzinfo=dt.UTC), "2026-03-18 18:53:52.5"),
    (dt.datetime(2026, 3, 18, 13, 53, 52, tzinfo=dt.timezone(dt.timedelta(hours=-5))), "2026-03-18 18:53:52"),
    (None, None),
])
def test_times_are_stored_in_utc_as_postgresql_writes_them(value, stored):
    assert sync._time_text(value) == stored
