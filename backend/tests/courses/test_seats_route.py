"""GET /api/courses/{course_id}/seats: the seat counts of the sections served, as fresh as they are (B-08, B-31, B-49)."""

from coursematch.api.uw_api_pool import UwStatus
from tests.courses.course_data import (
    TERM,
    add_course,
    ago,
    course_url,
    failed,
    ok,
    recorded_classes,
    store_classes,
)

STALE = 600


def seats_of(client, listing: str) -> dict:
    response = client.get(course_url(listing, "/seats"))
    assert response.status_code == 200, response.text
    return response.json()


def test_seats_are_the_counts_uw_gave_for_each_class(api_client, app_database, uw):
    add_course(app_database, "CS 135")
    classes = recorded_classes("CS 135")
    uw.answer("CS 135", ok(classes))

    body = seats_of(api_client, "CS 135")

    assert (body["course_id"], body["term"], body["status"], body["source"]) == ("CS 135", TERM, "current", "live")
    assert {seat["class_number"]: (seat["enrolled"], seat["capacity"]) for seat in body["sections"]} == {
        item["classNumber"]: (item["enrolledStudents"], item["maxEnrollmentCapacity"]) for item in classes
    }
    # UW publishes no waitlist: unknown, not a real zero.
    assert {(seat["waitlist"], seat["waitlist_capacity"]) for seat in body["sections"]} == {(None, None)}
    assert body["data_age_seconds"] < 30


def test_a_section_is_closed_only_when_it_has_a_capacity_and_it_is_full(api_client, app_database, uw):
    add_course(app_database, "CS 135")
    classes = recorded_classes("CS 135")
    classes[0].update(maxEnrollmentCapacity=0, enrolledStudents=3)
    classes[1].update(maxEnrollmentCapacity=40, enrolledStudents=40)
    uw.answer("CS 135", ok(classes))

    closed = {seat["class_number"]: seat["is_closed"] for seat in seats_of(api_client, "CS 135")["sections"]}

    assert closed[classes[0]["classNumber"]] is False
    assert closed[classes[1]["classNumber"]] is True


def test_seats_after_the_sections_page_ask_uw_nothing_more(api_client, app_database, uw):
    add_course(app_database, "CS 135")
    uw.answer("CS 135", ok(recorded_classes("CS 135")))

    api_client.get(course_url("CS 135", "/sections"))
    body = seats_of(api_client, "CS 135")

    assert len(uw.calls) == 1
    assert body["source"] == "live"


def test_when_uw_fails_seats_come_from_the_database_without_a_second_attempt(api_client, app_database, uw):
    add_course(app_database, "CS 135")
    classes = recorded_classes("CS 135")
    store_classes(app_database, "CS 135", classes, fetched_at=ago(STALE))
    uw.answer("CS 135", failed(UwStatus.ERROR))

    body = seats_of(api_client, "CS 135")

    assert len(uw.calls) == 1
    assert (body["status"], body["source"]) == ("stale", "db")
    assert body["data_age_seconds"] >= STALE
    assert {seat["class_number"]: seat["enrolled"] for seat in body["sections"]} == {
        item["classNumber"]: item["enrolledStudents"] for item in classes
    }
