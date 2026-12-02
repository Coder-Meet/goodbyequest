"""GET /health/data: 200 when everything is fresh, 503 naming what is not (B-10, B-11, B-30, B-35, B-36)."""

import datetime as dt
import inspect

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from freezegun import freeze_time
from sqlalchemy import create_engine, text

from coursematch.api.ops import make_ops_router
from coursematch.ops.registry import SCHEDULED_JOBS
from tests.ops.ops_seed import (
    NOW,
    fresh_everything,
    insert_courses,
    insert_dates,
    insert_rating,
    insert_run,
    insert_sections,
)


def _client(**router_options) -> TestClient:
    app = FastAPI()
    app.include_router(make_ops_router(cache_seconds=0, **router_options))
    return TestClient(app)


def _get(at: dt.datetime = NOW) -> tuple[int, dict]:
    with freeze_time(at):
        response = _client().get("/health/data")
    return response.status_code, response.json()


def _job(body: dict, job: str, term: str | None = None) -> dict:
    (report,) = [entry for entry in body["jobs"] if entry["job"] == job and entry["term"] == term]
    return report


def test_everything_fresh_and_plausible_is_200(db):
    fresh_everything(db)

    status, body = _get()

    assert status == 200, body["problems"]
    assert body["status"] == "ok" and body["problems"] == []
    assert body["checked_at"].startswith("2026-11-20T12:00:00")
    sections = _job(body, "sync-sections", "1271")
    assert sections["fresh"] and sections["age_seconds"] == 600 and sections["limit_seconds"] == 2 * 86400
    assert [check["check"] for check in sections["checks"]] == [
        "sections.live", "sections.days_without_time", "sections.without_component",
    ]


def test_every_scheduled_job_is_reported_once_per_active_term_and_inactive_terms_are_left_out(db):
    fresh_everything(db)

    _, body = _get()

    reported = {(entry["job"], entry["term"]) for entry in body["jobs"]}
    assert reported == {(job.name, "1271" if job.per_term else None) for job in SCHEDULED_JOBS}
    assert "1275" not in {entry["term"] for entry in body["jobs"]}


def test_a_dataset_past_twice_its_interval_is_503_and_named(db):
    fresh_everything(db)
    insert_run(db, "sync-sections", term="1271", finished_at=NOW - dt.timedelta(days=3))
    with db.begin() as conn:
        conn.execute(text("DELETE FROM job_runs WHERE job = 'sync-sections' AND finished_at > :cut"),
                     {"cut": NOW - dt.timedelta(days=1)})

    status, body = _get()

    assert status == 503 and body["status"] == "failing"
    assert body["problems"] == ["sections for term 1271: job sync-sections last succeeded 3 days ago (limit: 2 days)"]
    assert not _job(body, "sync-sections", "1271")["fresh"]


def test_time_passing_alone_makes_fresh_data_stale(db):
    fresh_everything(db)

    assert _get(NOW + dt.timedelta(minutes=4))[0] == 200
    status, body = _get(NOW + dt.timedelta(hours=19))

    assert status == 503
    assert body["problems"] == [
        "seats for term 1271: job warm-cache last succeeded 19 h 10 min ago (limit: 18 h)",
        "process watchlist-poller last completed a cycle 19 h ago (limit: 45 min)",
    ]


def test_a_job_that_never_succeeded_is_503(db):
    fresh_everything(db)
    with db.begin() as conn:
        conn.execute(text("DELETE FROM job_runs WHERE job = 'uwflow'"))
    insert_run(db, "uwflow", status="failed", finished_at=NOW - dt.timedelta(hours=1))

    status, body = _get()

    assert status == 503
    assert body["problems"] == ["ratings: job uwflow has never succeeded (limit: 62 days)"]
    report = _job(body, "uwflow")
    assert report["last_success_at"] is None and report["last_failure_at"] is not None


def test_failures_and_unfinished_runs_do_not_count_as_success(db):
    fresh_everything(db)
    with db.begin() as conn:
        conn.execute(text("DELETE FROM job_runs WHERE job = 'catalog-sync'"))
    insert_run(db, "catalog-sync", status="failed", finished_at=NOW - dt.timedelta(minutes=5))
    insert_run(db, "catalog-sync", status="running", finished_at=None, started_at=NOW - dt.timedelta(minutes=2))

    status, body = _get()

    assert status == 503
    report = _job(body, "catalog-sync")
    assert report["last_success_at"] is None
    assert report["last_failure_at"].startswith("2026-11-20T11:55:00")
    assert report["unfinished_run_started_at"].startswith("2026-11-20T11:58:00")


def test_failures_and_killed_runs_older_than_the_last_success_are_not_reported(db):
    fresh_everything(db)
    insert_run(db, "catalog-sync", status="failed", finished_at=NOW - dt.timedelta(days=1))
    insert_run(db, "catalog-sync", status="running", finished_at=None, started_at=NOW - dt.timedelta(days=2))

    _, body = _get()

    report = _job(body, "catalog-sync")
    assert report["last_failure_at"] is None and report["unfinished_run_started_at"] is None


def test_a_killed_run_older_than_the_last_failure_is_not_reported(db):
    # The failure that followed is the news; the old killed run is not a new crash to go looking for.
    fresh_everything(db)
    with db.begin() as conn:
        conn.execute(text("DELETE FROM job_runs WHERE job = 'catalog-sync'"))
    insert_run(db, "catalog-sync", status="running", finished_at=None, started_at=NOW - dt.timedelta(hours=1))
    insert_run(db, "catalog-sync", status="failed", finished_at=NOW - dt.timedelta(minutes=5))

    _, body = _get()

    report = _job(body, "catalog-sync")
    assert report["last_success_at"] is None
    assert report["last_failure_at"].startswith("2026-11-20T11:55:00")
    assert report["unfinished_run_started_at"] is None


def test_freshness_comes_from_job_runs_never_from_section_timestamps(db):
    # Warm-cache stamps last_updated on rows it does not repair (B-37), so a fresh
    # stamp proves nothing. Here every section was "updated" a minute ago, but the
    # sync last succeeded three days ago, and that is what counts.
    fresh_everything(db)
    with db.begin() as conn:
        conn.execute(text("UPDATE sections SET last_updated = :at"), {"at": NOW - dt.timedelta(minutes=1)})
        conn.execute(text("DELETE FROM job_runs WHERE job = 'sync-sections'"))
    insert_run(db, "sync-sections", term="1271", finished_at=NOW - dt.timedelta(days=3))

    status, body = _get()

    assert status == 503
    assert body["problems"] == ["sections for term 1271: job sync-sections last succeeded 3 days ago (limit: 2 days)"]


def test_the_stale_heartbeat_check_trips(db):
    fresh_everything(db)
    with db.begin() as conn:
        conn.execute(text("UPDATE heartbeats SET at = :at"), {"at": NOW - dt.timedelta(minutes=46)})

    status, body = _get()

    assert status == 503
    assert body["problems"] == ["process watchlist-poller last completed a cycle 46 min ago (limit: 45 min)"]
    (beat,) = body["heartbeats"]
    assert beat["name"] == "watchlist-poller" and not beat["fresh"] and beat["age_seconds"] == 2760


def test_a_poller_that_never_beat_is_503(db):
    fresh_everything(db)
    with db.begin() as conn:
        conn.execute(text("DELETE FROM heartbeats"))

    status, body = _get()

    assert status == 503
    assert body["problems"] == ["process watchlist-poller has never reported a completed cycle (limit: 45 min)"]


def test_fresh_jobs_with_implausible_data_are_503_naming_the_check(db):
    fresh_everything(db)
    insert_sections(db, "1271", [{"start": None}] * 90, first=1000)  # 90 of 100 live: days, no time

    status, body = _get()

    assert status == 503
    assert body["problems"] == [
        "term 1271: live sections with meeting days but no start time: 90.0% (limit: at most 2%)",
    ]


def test_removed_sections_are_not_judged(db):
    fresh_everything(db)
    insert_sections(db, "1271", [{"start": None, "removed": NOW}] * 50, first=1000)

    assert _get()[0] == 200


def test_an_active_term_with_no_sections_is_503(db):
    fresh_everything(db)
    with db.begin() as conn:
        conn.execute(text("UPDATE supported_terms SET is_active = TRUE WHERE term_code = '1275'"))
    insert_run(db, "sync-sections", term="1275", finished_at=NOW - dt.timedelta(minutes=5))
    insert_run(db, "warm-cache", term="1275", finished_at=NOW - dt.timedelta(minutes=5))

    status, body = _get()

    assert status == 503
    assert body["problems"] == [
        "term 1275: live sections: 0 (limit: at least 1)",
        "term 1275: live sections with meeting days but no start time: nothing to measure (limit: at most 2%)",
        "term 1275: live sections without a component: nothing to measure (limit: at most 2%)",
    ]


def test_dates_without_dates_ratings_frozen_and_missing_credits_are_each_named(db):
    # The state of 2026-11-19 (B-35, B-36): no important date has a date, ratings
    # last updated in March, credits empty on every course.
    fresh_everything(db)
    with db.begin() as conn:
        conn.execute(text("TRUNCATE important_dates, course_ratings"))
        conn.execute(text("UPDATE courses SET credits = NULL"))
    insert_dates(db, [None] * 4)
    insert_rating(db, "CS 100", dt.datetime(2026, 3, 19, 3, 45, tzinfo=dt.UTC))

    status, body = _get()

    assert status == 503
    assert body["problems"] == [
        "important dates that have a start date: 0.0% (limit: at least 90%)",
        "age of the newest course rating: 246.3 days (limit: at most 62 days)",
        "courses without credits: 100.0% (limit: at most 10%)",
    ]
    assert body["checks"][0]["check"] == "courses.without_credits"


def test_described_courses_without_embeddings_are_named(db):
    fresh_everything(db)
    insert_courses(db, [{"embedded": False}], first=500)  # 1 of 21 described courses

    status, body = _get()

    assert status == 503
    assert body["problems"] == ["courses with a description but no embedding: 4.8% (limit: at most 1%)"]


def test_no_active_term_is_a_problem(db):
    fresh_everything(db)
    with db.begin() as conn:
        conn.execute(text("UPDATE supported_terms SET is_active = FALSE"))

    status, body = _get()

    assert status == 503
    assert body["problems"][0] == "supported_terms has no active term"


def test_the_report_never_contains_job_error_text(db):
    fresh_everything(db)
    with db.begin() as conn:
        conn.execute(text("""
            INSERT INTO job_runs (job, term, started_at, finished_at, status, error)
            VALUES ('uwflow', NULL, :at, :at, 'failed', 'OperationalError: password=hunter2 host=ep-x.neon.tech')
        """), {"at": NOW})

    _, body = _get()

    assert "hunter2" not in str(body) and "neon" not in str(body)


def test_an_unreachable_database_is_503_unavailable():
    closed_port = create_engine("postgresql+psycopg2://nobody:nothing@127.0.0.1:9/none")

    with freeze_time(NOW):
        response = _client(bind=closed_port).get("/health/data")

    assert response.status_code == 503
    assert response.json()["status"] == "unavailable"
    assert response.json()["problems"] == ["the database could not be read"]


def test_the_response_is_never_cached_by_clients(db):
    fresh_everything(db)
    with freeze_time(NOW):
        response = _client().get("/health/data")

    assert response.headers["cache-control"] == "no-store"


def test_the_report_is_built_at_most_once_per_cache_period(db):
    fresh_everything(db)
    clock = [100.0]
    app = FastAPI()
    app.include_router(make_ops_router(cache_seconds=30, clock=lambda: clock[0]))
    client = TestClient(app)

    with freeze_time(NOW):
        assert client.get("/health/data").status_code == 200
        with db.begin() as conn:
            conn.execute(text("DELETE FROM heartbeats"))
        clock[0] = 129.0
        assert client.get("/health/data").status_code == 200
        clock[0] = 130.0
        assert client.get("/health/data").status_code == 503


def test_the_route_is_documented_with_both_answers():
    schema = _client().get("/openapi.json").json()

    responses = schema["paths"]["/health/data"]["get"]["responses"]
    assert set(responses) >= {"200", "503"}


@pytest.mark.parametrize("path", ["/readyz", "/livez", "/health"])
def test_the_ops_router_adds_no_probe_routes(path):
    # Stale data must never fail a probe or the deploy gate: those routes belong to the app shell.
    assert _client().get(path).status_code == 404


def test_the_route_runs_in_the_thread_pool_so_a_slow_database_never_holds_the_event_loop():
    # B-30: the old /health ran a blocking query inside `async def`.
    (route,) = [route for route in make_ops_router().routes if route.path == "/health/data"]

    assert not inspect.iscoroutinefunction(route.endpoint)
