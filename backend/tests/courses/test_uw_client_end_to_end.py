"""The sections route through the real UW client, with UW played back at the HTTP level (B-08, B-28).

UW resolves a listing to its numeric course id and offer number through
/v3/Courses/{term}/{subject}, then lists the course id's classes, a
cross-listed sibling's included, at /v3/ClassSchedules/{term}/{courseId}.
The course lists here are built from the recorded classes' own ids and offer
numbers; the class lists are the recordings.
"""

from tests.courses.course_data import (
    CROSS_LISTED,
    CROSS_LISTED_OFFERS,
    TERM,
    add_course,
    ago,
    course_url,
    recorded_classes,
    store_classes,
    stored_sections,
)
from tests.uw_recordings import UW_BASE_URL, load_recording


def list_course(mock, listing: str, course_id: str, offer_number: int) -> None:
    subject, catalog = listing.split()
    mock.get(f"{UW_BASE_URL}/v3/Courses/{TERM}/{subject}",
             json=[{"courseId": course_id, "catalogNumber": catalog, "courseOfferNumber": offer_number}])


def class_schedules_url(course_id: str) -> str:
    return f"{UW_BASE_URL}/v3/ClassSchedules/{TERM}/{course_id}"


def sections_of(client, listing: str) -> dict:
    response = client.get(course_url(listing, "/sections"))
    assert response.status_code == 200, response.text
    return response.json()


def test_each_listing_of_a_cross_listed_course_gets_only_its_own_classes(api_client, app_database, uw_http):
    for listing, offer in CROSS_LISTED_OFFERS.items():
        add_course(app_database, listing)
        list_course(uw_http, listing, "000626", offer)
    schedule = uw_http.get(class_schedules_url("000626"), json=load_recording(CROSS_LISTED))

    by_listing = {listing: sections_of(api_client, listing) for listing in CROSS_LISTED_OFFERS}

    assert {listing: [s["id"] for s in body["sections"]] for listing, body in by_listing.items()} == {
        "CS 687": [5562], "CM 730": [5802]}
    assert {body["status"] for body in by_listing.values()} == {"current"}
    assert {number: row["course_offer_number"] for number, row in stored_sections(app_database, "CS 687").items()} \
        == {5562: 1}
    assert {number: row["course_offer_number"] for number, row in stored_sections(app_database, "CM 730").items()} \
        == {5802: 2}
    # CM 730 was answered from the client's cache of the shared class list, and still stored.
    assert schedule.call_count == 1


def test_a_404_from_uw_is_a_course_not_offered(api_client, app_database, uw_http):
    add_course(app_database, "CS 383")
    list_course(uw_http, "CS 383", "011384", 1)
    uw_http.get(class_schedules_url("011384"), status=404, json={"message": "no classes"})

    body = sections_of(api_client, "CS 383")

    assert (body["sections"], body["status"]) == ([], "current")


def test_a_course_missing_from_uws_course_list_is_not_offered(api_client, app_database, uw_http):
    add_course(app_database, "CS 383")
    list_course(uw_http, "CS 384", "011385", 1)  # UW's list for CS in the term has no CS 383

    body = sections_of(api_client, "CS 383")

    assert (body["sections"], body["status"]) == ([], "current")


def test_uw_failing_serves_the_stored_sections_as_stale(api_client, app_database, uw_http):
    add_course(app_database, "CS 135")
    store_classes(app_database, "CS 135", recorded_classes("CS 135"), fetched_at=ago(600))
    list_course(uw_http, "CS 135", "012040", 1)
    uw_http.get(class_schedules_url("012040"), status=503)

    body = sections_of(api_client, "CS 135")

    assert body["status"] == "stale"
    assert sorted(s["id"] for s in body["sections"]) == sorted(item["classNumber"] for item in recorded_classes("CS 135"))
