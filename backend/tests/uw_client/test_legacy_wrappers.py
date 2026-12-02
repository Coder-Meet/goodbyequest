"""The names the existing call sites import keep their contract: the data on success and None
on any failure (courses.py, watchlist_poller.py, rag/tools.py, opendataapi.py, cron_jobs.py,
main.py's /health and scripts/count_keys.py)."""

from __future__ import annotations

from pathlib import Path

import pytest
import requests
import responses

from tests.uw_client.conftest import FAKE_KEYS, UW, class_schedules, fixture_json

TERMS = f"{UW}/v3/Terms"


def test_every_name_a_caller_imports_still_exists(uw):
    from coursematch.api.uw_api_pool import (
        CACHE_STALE_SECONDS,
        get_pool_stats,
        get_schedule_by_course,
        resolve_numeric_course_id,
        uw_api_get,
    )

    assert all(map(callable, (get_pool_stats, get_schedule_by_course, resolve_numeric_course_id, uw_api_get)))
    assert CACHE_STALE_SECONDS == uw.settings.staleness_threshold_seconds, "one freshness window"


@pytest.mark.parametrize("reply", [[{"termCode": "1271"}], {"termCode": "1271"}])
def test_uw_api_get_returns_the_body_on_success(uw, uw_mock, reply):
    uw_mock.add(responses.GET, TERMS, json=reply)
    assert uw.uw_api_get("/v3/Terms") == reply


@pytest.mark.parametrize("reply", [
    {"status": 404}, {"status": 429}, {"status": 401}, {"status": 403}, {"status": 400},
    {"status": 500}, {"status": 503}, {"body": requests.exceptions.ReadTimeout()},
    {"body": requests.exceptions.ConnectionError()}, {"status": 200, "body": b"not json"},
    {"status": 200, "json": "a string"}, {"body": ValueError("not a requests error")},
])
def test_uw_api_get_returns_none_on_every_failure(uw, uw_mock, sleeps, reply):
    uw_mock.add(responses.GET, TERMS, **reply)
    assert uw.uw_api_get("/v3/Terms") is None


def test_uw_api_get_timeout_is_the_read_timeout(uw, uw_mock):
    uw_mock.add(responses.GET, TERMS, json=[])
    uw.uw_api_get("/v3/Terms", timeout=15, skip_cache=True)  # what the bulk sync passes
    uw.uw_api_get("/v3/Terms", skip_cache=True)
    assert [call.request.req_kwargs["timeout"] for call in uw_mock.calls] == [(2.0, 15), (2.0, 4.0)]


def test_uw_api_get_skip_cache_fetches_again(uw, uw_mock):
    uw_mock.add(responses.GET, TERMS, json=[])
    uw.uw_api_get("/v3/Terms")
    uw.uw_api_get("/v3/Terms")
    uw.uw_api_get("/v3/Terms", skip_cache=True)
    assert len(uw_mock.calls) == 2


@pytest.fixture
def cross_listed(uw_mock):
    uw_mock.add(responses.GET, f"{UW}/v3/Courses/1271/CM", json=fixture_json("courses_1271_CM.json"))
    uw_mock.add(responses.GET, f"{UW}/v3/ClassSchedules/1271/000626",
                json=class_schedules("1271_000626_CS687_CM730.json"))
    return uw_mock


def test_get_schedule_by_course_keeps_every_class_under_the_id(uw, cross_listed):
    """The poller matches by class number, and a watch may point at a sibling's class, so the
    legacy call never filters by offer number."""
    classes = uw.get_schedule_by_course("CM", "730", "1271")
    assert {c["classNumber"] for c in classes} == {5562, 5802}


@pytest.mark.parametrize(("courses", "schedules"), [
    ({"status": 503}, None),
    ({"body": ValueError("not a requests error")}, None),
    ({"json": []}, None),
    ({"json": fixture_json("courses_1271_CM.json")}, {"status": 404}),
    ({"json": fixture_json("courses_1271_CM.json")}, {"json": {"classNumber": 5802}}),
])
def test_get_schedule_by_course_returns_none_on_every_failure(uw, uw_mock, sleeps, courses, schedules):
    uw_mock.add(responses.GET, f"{UW}/v3/Courses/1271/CM", **courses)
    if schedules is not None:
        uw_mock.add(responses.GET, f"{UW}/v3/ClassSchedules/1271/000626", **schedules)
    assert uw.get_schedule_by_course("CM", "730", "1271") is None


def test_get_schedule_by_course_returns_an_empty_list_when_uw_lists_no_classes(uw, uw_mock):
    uw_mock.add(responses.GET, f"{UW}/v3/Courses/1271/CM", json=fixture_json("courses_1271_CM.json"))
    uw_mock.add(responses.GET, f"{UW}/v3/ClassSchedules/1271/000626", json=[])
    assert uw.get_schedule_by_course("CM", "730", "1271") == []


def test_resolve_numeric_course_id_returns_the_id_or_none(uw, cross_listed):
    assert uw.resolve_numeric_course_id("CM", "730", "1271") == "000626"
    assert uw.resolve_numeric_course_id("CM", "999", "1271") is None


def test_get_pool_stats_has_counts_and_no_per_key_detail(uw, uw_mock):
    uw_mock.add(responses.GET, TERMS, json=[])
    uw.uw_api_get("/v3/Terms")
    stats = uw.get_pool_stats()
    assert stats == {"total_keys": 3, "live_keys": 3, "cache_entries": 1,
                     "cache_stale_seconds": uw.CACHE_STALE_SECONDS}
    assert not any(key in repr(stats) for key in FAKE_KEYS)


def test_the_module_key_list_is_what_the_deploy_gate_counts(uw):
    """The pool serves exactly what load_keys reads, the loader scripts/count_keys.py counts the file with."""
    configured = uw.load_keys(uw.settings.uw_api_key, Path(uw.settings.project_root) / "api_keys.txt")
    assert uw._keys == list(configured.keys)
