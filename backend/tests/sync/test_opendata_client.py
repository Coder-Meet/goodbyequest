"""How the sync reads UW: what is retried, how listings are told apart, and how fetches stop (B-08, B-28)."""

import threading
from datetime import UTC, datetime

import pytest

from coursematch.api.uw_api_pool import UwResult, UwStatus
from coursematch.pipeline.scrapers import opendataapi
from coursematch.pipeline.scrapers.opendataapi import (
    ListingIndex,
    OpenDataAPIError,
    OpenDataFetcher,
    UwNotFound,
    UwUnavailable,
    fetch_each,
    offer_number,
)


class ScriptedUw:
    """Stands in for uw_api_fetch: answers each call with the next status, and records the calls."""

    def __init__(self, *statuses: UwStatus):
        self.statuses, self.calls = list(statuses), []

    def __call__(self, path: str, *, skip_cache: bool, read_timeout: float) -> UwResult[object]:
        self.calls.append((path, skip_cache))
        status = self.statuses.pop(0)
        if status is UwStatus.OK:
            return UwResult(status, data=["012040"], fetched_at=datetime.now(UTC))
        return UwResult(status, detail="scripted")


@pytest.fixture
def fetcher(monkeypatch: pytest.MonkeyPatch) -> OpenDataFetcher:
    monkeypatch.setattr(OpenDataFetcher, "RETRY_PAUSES", (0.0, 0.0))
    return OpenDataFetcher()


def script(monkeypatch: pytest.MonkeyPatch, *statuses: UwStatus) -> ScriptedUw:
    uw = ScriptedUw(*statuses)
    monkeypatch.setattr(opendataapi, "uw_api_fetch", uw)
    return uw


def test_a_404_is_an_answer_and_never_retried(fetcher, monkeypatch):
    """The sync asked again for 2,997 not-found URLs three times each on 2026-11-18."""
    uw = script(monkeypatch, UwStatus.NOT_FOUND)
    with pytest.raises(UwNotFound):
        fetcher.fetch_scheduled_courses("1271")
    assert len(uw.calls) == 1


def test_rejected_keys_are_not_retried(fetcher, monkeypatch):
    uw = script(monkeypatch, UwStatus.AUTH)
    with pytest.raises(UwUnavailable) as raised:
        fetcher.fetch_scheduled_courses("1271")
    assert raised.value.status is UwStatus.AUTH and len(uw.calls) == 1


@pytest.mark.parametrize("failure", [UwStatus.ERROR, UwStatus.RATE_LIMITED])
def test_errors_and_rate_limits_are_retried_twice(fetcher, monkeypatch, failure):
    uw = script(monkeypatch, failure, failure, UwStatus.OK)
    assert fetcher.fetch_scheduled_courses("1271") == ["012040"]
    assert len(uw.calls) == 3

    uw = script(monkeypatch, failure, failure, failure, UwStatus.OK)
    with pytest.raises(UwUnavailable):
        fetcher.fetch_scheduled_courses("1271")
    assert len(uw.calls) == 3


def test_the_sync_reads_fresh_and_only_uw_paths(fetcher, monkeypatch):
    uw = script(monkeypatch, UwStatus.OK)
    fetcher.fetch_schedule_by_course_id("1271", "012040")
    assert uw.calls == [("/v3/ClassSchedules/1271/012040", True)], "never the response cache: data for writing"
    with pytest.raises(OpenDataAPIError):
        fetcher.fetch_schedule_by_course_id("1271", "../Terms")
    with pytest.raises(ValueError):
        fetcher.fetch_courses_by_term("Fall")


# ── Listings ───────────────────────────────────────────────────────
CROSS_LISTED = ListingIndex.from_courses([
    {"courseId": "000626", "courseOfferNumber": 1, "subjectCode": "CS", "catalogNumber": "687"},
    {"courseId": "000626", "courseOfferNumber": "2", "subjectCode": "cm", "catalogNumber": "730"},
    {"courseId": "012040", "courseOfferNumber": 1, "subjectCode": "CS", "catalogNumber": "135"},
    {"courseId": "999999", "courseOfferNumber": 1, "subjectCode": "", "catalogNumber": "1"},
    "not an object",
])


@pytest.mark.parametrize("course_id, offer, listing", [
    ("000626", 1, "CS 687"), ("000626", 2, "CM 730"), ("000626", "2", "CM 730"),
    ("000626", True, None), ("000626", None, None), ("000626", 3, None), ("000626", {"n": 1}, None),
    ("000626", [1], None), ("012040", None, "CS 135"), ("012040", 7, "CS 135"), ("999999", 1, None),
])
def test_a_class_goes_to_the_listing_of_its_own_offer_and_never_a_guessed_one(course_id, offer, listing):
    assert CROSS_LISTED.listing_for(course_id, offer) == listing


@pytest.mark.parametrize("value, number", [(2, 2), ("2", 2), (" 3 ", 3), (True, None), ("2a", None), (2.0, None)])
def test_an_offer_number_is_an_int_or_digits(value, number):
    assert offer_number(value) == number


# ── Concurrent fetches ─────────────────────────────────────────────
def test_fetches_report_their_errors_and_stop_when_the_reader_does():
    started: list[int] = []
    release = threading.Event()

    def fetch(key: int) -> int:
        started.append(key)
        if key == 1:
            raise UwNotFound("no such course")
        if key > 1:
            release.wait(5)
        return key * 10

    answers = fetch_each(range(100), fetch, workers=2)
    first = dict([next(answers), next(answers)])
    threading.Timer(0.2, release.set).start()  # the two running fetches end only after close() has cancelled
    answers.close()

    assert first == {0: 0, 1: first[1]} and isinstance(first[1], UwNotFound)
    assert set(started) <= {0, 1, 2, 3}, "the fetches not yet started are cancelled"


def test_an_error_that_is_not_uws_is_raised():
    def fetch(key: int) -> int:
        raise KeyError(key)

    with pytest.raises(KeyError):
        list(fetch_each([1], fetch, workers=1))
