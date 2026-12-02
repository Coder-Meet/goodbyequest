"""B-25, B-28 and B-51, client half: the course-id map is kept per term and subject, the
resolver returns the offer number, a cross-listed listing gets only its own classes, and a
caller is told why there is no data."""

from __future__ import annotations

import json
import logging

import pytest
import responses
from freezegun import freeze_time

from tests.uw_client.conftest import NOW, UW, class_schedules, fixture_json

CROSS_LISTED = "1271_000626_CS687_CM730.json"  # class 5562 is CS 687 (offer 1), 5802 is CM 730 (offer 2)


def courses_url(term: str, subject: str) -> str:
    return f"{UW}/v3/Courses/{term}/{subject}"


def schedules_url(term: str, course_id: str) -> str:
    return f"{UW}/v3/ClassSchedules/{term}/{course_id}"


@pytest.fixture
def catalogue(uw_mock):
    uw_mock.add(responses.GET, courses_url("1271", "CS"), json=fixture_json("courses_1271_CS.json"))
    uw_mock.add(responses.GET, courses_url("1271", "CM"), json=fixture_json("courses_1271_CM.json"))
    uw_mock.add(responses.GET, courses_url("1261", "CS"), json=fixture_json("courses_1261_CS.json"))
    uw_mock.add(responses.GET, schedules_url("1271", "000626"), json=class_schedules(CROSS_LISTED))
    uw_mock.add(responses.GET, schedules_url("1271", "012040"), json=class_schedules("1271_CS_135.json"))
    return uw_mock


def urls(uw_mock) -> list[str]:
    return [call.request.url for call in uw_mock.calls]


def class_numbers(result) -> set[int]:
    return {c["classNumber"] for c in result.data}


def test_the_resolver_returns_the_course_id_and_the_offer_number(uw, catalogue):
    assert uw.resolve_course("CM", "730", "1271") == uw.CourseRef("000626", 2)
    assert uw.resolve_course(" cs ", "687 ", "1271") == uw.CourseRef("000626", 1)
    assert uw.resolve_course("CS", "999", "1271") is None


def test_a_cross_listed_listing_gets_only_its_own_classes(uw, catalogue):
    """Before: CS 687 and CM 730 both showed all of 000626's classes."""
    cm_730 = uw.get_class_schedule("CM", "730", "1271")
    cs_687 = uw.get_class_schedule("CS", "687", "1271")

    assert cm_730.ok and class_numbers(cm_730) == {5802}
    assert cs_687.ok and class_numbers(cs_687) == {5562}


def test_without_the_offer_filter_every_class_under_the_id_comes_back(uw, catalogue):
    """The poller matches watches by class number, and a watch may point at a sibling's class."""
    assert class_numbers(uw.get_class_schedule("CM", "730", "1271", filter_offer=False)) == {5562, 5802}


def test_the_filter_never_changes_the_cached_body(uw, catalogue):
    uw.get_class_schedule("CM", "730", "1271")
    assert class_numbers(uw.get_class_schedule("CS", "687", "1271")) == {5562}
    assert class_numbers(uw.get_class_schedule("CS", "687", "1271", filter_offer=False)) == {5562, 5802}
    assert urls(catalogue).count(schedules_url("1271", "000626")) == 1


def test_a_repeated_catalog_number_resolves_as_the_old_resolver_did(uw, uw_mock):
    """The old resolver let the last entry win. No recorded course list shows which entry is
    right, so that choice is kept rather than changed silently."""
    uw_mock.add(responses.GET, courses_url("1271", "CS"), json=[
        {"courseId": "000001", "courseOfferNumber": 1, "catalogNumber": "135"},
        {"courseId": "012040", "courseOfferNumber": 1, "catalogNumber": "135"},
    ])
    assert uw.resolve_course("CS", "135", "1271") == uw.CourseRef("012040", 1)


def test_one_terms_course_list_never_answers_for_another(uw, catalogue):
    """B-25: the map was keyed by subject alone, so the first term asked decided it for an hour."""
    assert uw.resolve_course("CS", "135", "1261") == uw.CourseRef("012040", 1)
    assert uw.resolve_course("CS", "687", "1271") == uw.CourseRef("000626", 1)
    assert uw.resolve_course("CS", "687", "1261") is None
    assert urls(catalogue) == [courses_url("1261", "CS"), courses_url("1271", "CS")]


def test_a_course_list_is_kept_for_an_hour(uw, catalogue):
    with freeze_time(NOW) as clock:
        uw.resolve_course("CS", "135", "1271")
        clock.tick(3599)
        uw.resolve_course("CS", "341", "1271")
        assert len(catalogue.calls) == 1
        clock.tick(1)
        uw.resolve_course("CS", "135", "1271")
    assert len(catalogue.calls) == 2


def test_an_empty_course_list_is_a_short_not_found_never_an_hour_of_it(uw, uw_mock):
    uw_mock.add(responses.GET, courses_url("1271", "NEW"), json=[])
    with freeze_time(NOW) as clock:
        result = uw.get_class_schedule("NEW", "101", "1271")
        assert result.status == "not_found"
        clock.tick(59)
        uw.get_class_schedule("NEW", "101", "1271")
        assert len(uw_mock.calls) == 1
        clock.tick(1)
        uw.get_class_schedule("NEW", "101", "1271")
    assert len(uw_mock.calls) == 2


def test_a_course_missing_from_the_list_is_not_found_and_its_classes_are_not_asked_for(uw, catalogue):
    result = uw.get_class_schedule("CS", "999", "1271")
    assert result.status == "not_found"
    assert result.detail == "CS 999 is not in UW's course list for term 1271"
    assert urls(catalogue) == [courses_url("1271", "CS")]


def test_when_the_course_list_cannot_be_fetched_the_caller_is_told_it_is_an_error(uw, uw_mock, sleeps):
    """B-51: "UW is down" is no longer the same answer as "no such course"."""
    uw_mock.add(responses.GET, courses_url("1271", "CS"), status=503)
    result = uw.get_class_schedule("CS", "135", "1271")
    assert (result.status, result.detail) == ("error", "HTTP 503")
    assert uw.get_schedule_by_course("CS", "135", "1271") is None


def test_a_rate_limited_course_list_says_so(uw, uw_mock):
    uw_mock.add(responses.GET, courses_url("1271", "CS"), status=429)
    assert uw.get_class_schedule("CS", "135", "1271").status == "rate_limited"


@pytest.mark.parametrize("body", [{"classNumber": 5562}, [1, 2], "text"])
def test_a_class_list_of_the_wrong_shape_is_an_error_not_a_crash(uw, catalogue, body):
    catalogue.replace(responses.GET, schedules_url("1271", "000626"), json=body)
    result = uw.get_class_schedule("CS", "687", "1271")
    assert result.status == "error" and result.detail.startswith("expected a JSON list")
    assert uw.get_schedule_by_course("CS", "687", "1271") is None


def test_a_course_list_of_the_wrong_shape_is_not_cached(uw, uw_mock):
    uw_mock.add(responses.GET, courses_url("1271", "CS"), json={"courses": []})
    uw_mock.add(responses.GET, courses_url("1271", "CS"), json=fixture_json("courses_1271_CS.json"))
    assert uw.resolve_course("CS", "135", "1271") is None
    assert uw.resolve_course("CS", "135", "1271") == uw.CourseRef("012040", 1)


@pytest.mark.parametrize(("subject", "catalog", "term"), [
    ("C/S", "135", "1271"), ("CS", "../Terms", "1271"), ("CS", "135", "12a1"),
    ("CS", "", "1271"), ("CS", "135?x=1", "1271"), ("CS", "135", "1271/x"),
])
def test_a_code_that_is_not_a_plain_path_segment_sends_nothing(uw, uw_mock, subject, catalog, term):
    result = uw.get_class_schedule(subject, catalog, term)
    assert (result.status, result.detail) == ("not_found", "not a valid course code and term")
    assert uw.resolve_course(subject, catalog, term) is None
    assert len(uw_mock.calls) == 0


def test_the_poller_gets_fresh_classes_but_reuses_the_course_id(uw, catalogue):
    """B-51: the poller read through the 2-minute cache, so an opening took up to 2 minutes
    longer to notice."""
    uw.get_class_schedule("CS", "135", "1271")
    fresh = uw.get_class_schedule("CS", "135", "1271", filter_offer=False, skip_cache=True)
    assert fresh.ok and not fresh.cached
    assert urls(catalogue) == [courses_url("1271", "CS"), schedules_url("1271", "012040"),
                               schedules_url("1271", "012040")]


def test_a_class_without_an_offer_number_is_kept_and_reported_once(uw, catalogue, caplog):
    caplog.set_level(logging.WARNING, logger="coursematch.api.uw_api_pool")
    classes = class_schedules(CROSS_LISTED)
    unmarked = {**classes[0], "classNumber": 9999}
    del unmarked["courseOfferNumber"]
    catalogue.replace(responses.GET, schedules_url("1271", "000626"), json=[*classes, unmarked])

    assert class_numbers(uw.get_class_schedule("CM", "730", "1271")) == {5802, 9999}
    assert class_numbers(uw.get_class_schedule("CM", "730", "1271")) == {5802, 9999}
    assert [r.getMessage() for r in caplog.records] == [
        "1 class(es) of CM 730 (term 1271) carry no courseOfferNumber; kept unfiltered"]


@pytest.mark.parametrize("offer", ["missing", None, "A", "", True])
def test_a_listing_without_a_usable_offer_number_gets_every_class(uw, uw_mock, offer):
    """B-28 assumes the course list carries courseOfferNumber, and those fixtures are built, not
    recorded. If it is absent or odd, no class can be matched to the listing, so none is dropped:
    filtering on it would empty every course's sections."""
    listing = {"courseId": "000626", "subjectCode": "CS", "catalogNumber": "687"}
    if offer != "missing":
        listing["courseOfferNumber"] = offer
    uw_mock.add(responses.GET, courses_url("1271", "CS"), json=[listing])
    uw_mock.add(responses.GET, schedules_url("1271", "000626"), json=class_schedules(CROSS_LISTED))

    assert uw.resolve_course("CS", "687", "1271") == uw.CourseRef("000626", None)
    result = uw.get_class_schedule("CS", "687", "1271")
    assert result.ok and class_numbers(result) == {5562, 5802}


def test_an_offer_number_sent_as_a_digit_string_still_filters(uw, uw_mock):
    uw_mock.add(responses.GET, courses_url("1271", "CM"),
                json=[{"courseId": "000626", "courseOfferNumber": " 2 ", "catalogNumber": "730"}])
    uw_mock.add(responses.GET, schedules_url("1271", "000626"), json=class_schedules(CROSS_LISTED))

    assert uw.resolve_course("CM", "730", "1271") == uw.CourseRef("000626", 2)
    assert class_numbers(uw.get_class_schedule("CM", "730", "1271")) == {5802}


def test_one_deadline_covers_the_lookup_and_the_class_fetch(uw, uw_mock):
    with freeze_time(NOW) as clock:
        def slowly(body):
            def answer(request):
                clock.tick(1.5)
                return 200, {}, json.dumps(body)
            return answer

        uw_mock.add_callback(responses.GET, courses_url("1271", "CS"),
                             callback=slowly(fixture_json("courses_1271_CS.json")))
        uw_mock.add_callback(responses.GET, schedules_url("1271", "012040"), callback=slowly([]))
        assert uw.get_class_schedule("CS", "135", "1271", deadline=uw.Deadline.after(3.0)).ok
    assert [call.request.req_kwargs["timeout"] for call in uw_mock.calls] == [(2.0, 3.0), (1.5, 1.5)]
