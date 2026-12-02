"""The UWFlow client: every failure is raised and typed, never an empty result (B-36). No network: `responses`."""

import datetime as dt
import json

import pytest
import requests
import responses

from coursematch.pipeline.scrapers.uwflow import (
    COURSE_QUERY,
    REVIEW_LIMIT,
    UWFlowClient,
    UWFlowError,
    UWFlowQueryError,
    UWFlowShapeError,
    uwflow_code,
)
from tests.derived import uwflow_answers as uw


@pytest.fixture
def uwflow():
    with responses.RequestsMock(assert_all_requests_are_fired=False) as mock:
        yield mock


def test_a_course_is_read_with_its_rating_professors_reviews_and_postrequisites(uwflow):
    teaching = uw.prof(7243, "trevor_brown", "Trevor Brown")
    visiting = uw.prof(11983, "pat_lee", "Pat Lee", rated=False)
    asked = uw.serve(uwflow, {"cs341": uw.answer(uw.course(
        "cs341", 1424, profs=[teaching, teaching],
        reviews=[uw.review(5, prof_entry=teaching), uw.review(6, prof_entry=visiting, liked=0, easy=None),
                 uw.review(7, created_at="2026-03-17T22:09:50.306448")],
        postrequisites=("cs486", "cm434"),
    ))})

    found = UWFlowClient().fetch_course("CS 341")

    assert asked == ["cs341"]
    assert (found.id, found.code, found.url) == (1424, "cs341", "https://uwflow.com/course/cs341")
    assert (found.prereqs, found.coreqs, found.antireqs) == ("CS240 or CS240E", None, "CS231")
    assert (found.rating.liked, found.rating.filled_count, found.rating.comment_count) == (0.87, 737, 120)
    assert found.postrequisites == ("cs486", "cm434")
    assert [prof.id for prof in found.profs_teaching] == [7243], "a professor listed twice is kept once"
    assert found.profs_teaching[0].rating.clear == 0.5
    assert found.profs_teaching[0].url == "https://uwflow.com/professor/trevor_brown"
    assert [(prof.id, prof.rating) for prof in found.review_profs] == [(11983, None)]
    first, second, third = found.reviews
    assert (first.id, first.prof_id, first.liked, first.course_easy, first.course_comment) == (5, 7243, 1.0, 2.0, "Fair.")
    assert (second.liked, second.course_easy) == (0.0, None)
    assert first.created_at == dt.datetime(2026, 3, 18, 18, 53, 52, 456980, tzinfo=dt.UTC)
    assert third.created_at == dt.datetime(2026, 3, 17, 22, 9, 50, 306448, tzinfo=dt.UTC), "no offset is UTC"
    assert third.prof_id is None


def test_the_request_asks_for_the_newest_reviews_with_a_comment_up_to_the_limit(uwflow):
    uwflow.add(responses.POST, uw.GRAPHQL_URL, json=uw.answer())

    UWFlowClient().fetch_course("MATH 136L")

    sent = json.loads(uwflow.calls[0].request.body)
    assert sent["variables"] == {"code": "math136l", "reviews": REVIEW_LIMIT}
    assert sent["query"] == COURSE_QUERY
    compact = " ".join(COURSE_QUERY.split())
    assert 'reviews( where: {_or: [{course_comment: {_neq: ""}}, {prof_comment: {_neq: ""}}]}' in compact
    assert "order_by: {created_at: desc} limit: $reviews )" in compact
    assert uwflow_code("CS 341") == "cs341"


def test_a_course_uwflow_does_not_have_is_none(uwflow):
    uw.serve(uwflow, {})
    assert UWFlowClient().fetch_course("CS 999") is None


def test_graphql_errors_are_raised_not_logged_at_debug(uwflow):
    uwflow.add(responses.POST, uw.GRAPHQL_URL, json={
        "errors": [{"message": "field 'postrequisites' not found in type: 'course'"}, "second"]})

    with pytest.raises(UWFlowQueryError, match="CS 341: field 'postrequisites' not found in type: 'course'; second"):
        UWFlowClient().fetch_course("CS 341")


@pytest.mark.parametrize(("reply", "error", "message"), [
    ({"status": 502, "body": "Bad gateway"}, UWFlowError, "CS 341: HTTP 502"),
    ({"status": 200, "body": "<html>maintenance</html>"}, UWFlowError, "CS 341: the answer is not JSON"),
    ({"status": 200, "json": ["a", "list"]}, UWFlowShapeError, "the answer is a list, not an object"),
    ({"status": 200, "json": {"data": None}}, UWFlowShapeError, "data is NoneType, not an object"),
    ({"status": 200, "json": {"data": {"course": "cs341"}}}, UWFlowShapeError, "course is 'cs341'"),
    ({"status": 200, "body": requests.ConnectionError("refused")}, UWFlowError, "CS 341: ConnectionError"),
    ({"status": 200, "body": requests.Timeout("slow")}, UWFlowError, "CS 341: Timeout"),
])
def test_a_failed_lookup_raises_a_typed_error(uwflow, reply, error, message):
    uwflow.add(responses.POST, uw.GRAPHQL_URL, **reply)

    with pytest.raises(error, match=message):
        UWFlowClient().fetch_course("CS 341")


@pytest.mark.parametrize(("change", "message"), [
    (lambda c: c.update(id="1424"), "CS 341: id is '1424'"),
    (lambda c: c["rating"].update(liked=True), "liked is True"),
    (lambda c: c["reviews"][0].update(created_at="yesterday"), "created_at is 'yesterday'"),
    (lambda c: c["reviews"][0].update(course_comment=7), "course_comment is 7"),
    (lambda c: c.update(reviews=None), "reviews is None"),
    (lambda c: c["profs_teaching"].append({"prof": "x"}), "prof is str, not an object"),
])
def test_a_course_of_an_unexpected_shape_is_a_shape_error(uwflow, change, message):
    body = uw.course("cs341", 1424, reviews=[uw.review(5)], profs=[uw.prof(1, "a", "A")])
    change(body)
    uw.serve(uwflow, {"cs341": uw.answer(body)})

    with pytest.raises(UWFlowShapeError, match=message):
        UWFlowClient().fetch_course("CS 341")


def test_a_missing_rating_and_a_teaching_entry_without_a_professor_are_accepted(uwflow):
    body = uw.course("cs341", 1424, profs=[uw.prof(1, "a", "A")])
    body["rating"] = None
    body["profs_teaching"].append({"prof": None})
    uw.serve(uwflow, {"cs341": uw.answer(body)})

    found = UWFlowClient().fetch_course("CS 341")

    assert (found.rating.liked, found.rating.filled_count) == (None, 0)
    assert [prof.id for prof in found.profs_teaching] == [1]
