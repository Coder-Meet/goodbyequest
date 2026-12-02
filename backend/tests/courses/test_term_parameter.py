"""The `term` of every course route: checked, defaulted, and read-only when it is not active (B-07, B-25)."""

import pytest
from sqlalchemy import text

from tests.courses.course_data import (
    OLD_TERM,
    TERM,
    UNKNOWN_TERM,
    add_course,
    ago,
    course_url,
    ok,
    recorded_classes,
    store_classes,
    stored_sections,
)

COURSE_ROUTES = ["", "/sections", "/seats", "/detail"]


def sections_and_status(route: str, body: dict) -> tuple[list[dict], str | None]:
    """The sections a route answered with, and the status it gave them (the base route gives none)."""
    if route == "/detail":
        return body["sections"], body["sections_status"]
    return body["sections"], body.get("status")


@pytest.mark.parametrize("term", [UNKNOWN_TERM, "abcd", "12710", "1272", ""])
@pytest.mark.parametrize("route", COURSE_ROUTES)
def test_a_term_this_app_does_not_offer_is_a_400(api_client, app_database, uw, route, term):
    add_course(app_database, "CS 135")

    response = api_client.get(course_url("CS 135", route), params={"term": term})

    assert response.status_code == 400
    assert response.json()["detail"].startswith("Unknown term")
    assert uw.calls == []


def test_search_with_a_term_this_app_does_not_offer_is_a_400(api_client, app_database):
    response = api_client.get("/api/courses/search", params={"q": "CS", "term": UNKNOWN_TERM})

    assert response.status_code == 400


@pytest.mark.parametrize("route", COURSE_ROUTES)
def test_a_term_that_is_not_active_is_served_from_the_database_and_never_refreshed(
        api_client, app_database, uw, route):
    add_course(app_database, "CS 135")
    store_classes(app_database, "CS 135", recorded_classes("CS 135", OLD_TERM), fetched_at=ago(200 * 86400),
                  term=OLD_TERM)
    before = stored_sections(app_database, "CS 135", OLD_TERM)

    response = api_client.get(course_url("CS 135", route), params={"term": OLD_TERM})

    assert response.status_code == 200, response.text
    sections, status = sections_and_status(route, response.json())
    assert len(sections) == len(before)
    assert status == (None if route == "" else "read_only")
    assert all(section.get("term", OLD_TERM) == OLD_TERM for section in sections)  # seats carry no term each
    assert uw.calls == []
    assert stored_sections(app_database, "CS 135", OLD_TERM) == before


@pytest.mark.parametrize("route", COURSE_ROUTES)
def test_without_a_term_the_default_term_is_served(api_client, app_database, uw, route):
    add_course(app_database, "CS 135")
    uw.answer("CS 135", ok(recorded_classes("CS 135")))

    response = api_client.get(course_url("CS 135", route))

    assert response.status_code == 200
    assert [call.term for call in uw.calls] == [TERM]
    sections, _ = sections_and_status(route, response.json())
    assert sections and all(section.get("term", TERM) == TERM for section in sections)


def test_without_a_default_term_only_a_request_without_a_term_fails(api_client, app_database, uw):
    add_course(app_database, "CS 135")
    with app_database.begin() as conn:
        conn.execute(text("UPDATE supported_terms SET is_default = FALSE"))

    assert api_client.get(course_url("CS 135", "/sections")).status_code == 503
    assert api_client.get(course_url("CS 135", "/sections"), params={"term": TERM}).status_code == 200
