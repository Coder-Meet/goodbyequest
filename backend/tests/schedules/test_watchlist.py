"""The watchlist routes on the disposable database: honest status (B-51), terms (B-25), ownership."""

import pytest
from sqlalchemy import text

from tests.schedules.seed import (
    ACTIVE_TERM,
    FINISHED_TERM,
    add_course,
    add_section,
    add_watch,
    rows,
)


def watchlist(api_client, **params) -> list[dict]:
    response = api_client.get("/api/watchlist", params=params)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize("enrolled, capacity, status", [
    (125, 125, "full"), (127, 125, "full"), (113, 125, "low"), (10, 125, "available"), (0, 0, "available"),
])
def test_a_watch_shows_the_status_of_the_stored_seats(api_client, app_database, signed_in_user, enrolled, capacity, status):
    add_course(app_database, "CS 341", title="Algorithms")
    add_section(app_database, "CS 341", 6195, "LEC 001", days="TTh", start="14:30", end="15:50", room="MC 4020",
                instructor="Ada Lovelace", enrolled=enrolled, capacity=capacity)
    watch_id = add_watch(app_database, signed_in_user, "CS 341", 6195)

    (item,) = watchlist(api_client)
    assert item == {
        "id": watch_id, "section_id": 6195, "course_id": "CS 341", "course_title": "Algorithms",
        "section_code": "LEC 001", "professor": "Ada Lovelace", "day_pattern": "TTh", "start_time": "14:30",
        "end_time": "15:50", "location": "MC 4020", "seats_current": enrolled, "seats_capacity": capacity,
        "status": status, "notify_enabled": False, "last_notified_at": None,
    }


def test_a_watch_without_section_data_is_unknown_not_available(api_client, app_database, signed_in_user):
    add_watch(app_database, signed_in_user, "CS 341", 6195)
    (item,) = watchlist(api_client)
    assert (item["status"], item["section_code"], item["seats_current"], item["seats_capacity"]) == ("unknown", None, 0, 0)


def test_a_watch_on_a_section_uw_no_longer_lists_is_unknown(api_client, app_database, signed_in_user):
    add_section(app_database, "CS 341", 6195, "LEC 001", enrolled=10, capacity=125, removed=True)
    add_watch(app_database, signed_in_user, "CS 341", 6195)
    assert watchlist(api_client)[0]["status"] == "unknown"


def test_the_watchlist_reads_any_known_term_and_refuses_an_unknown_one(api_client, app_database, signed_in_user):
    with app_database.begin() as conn:
        conn.execute(text("UPDATE app_users SET selected_term = :t WHERE id = :uid"),
                     {"t": FINISHED_TERM, "uid": signed_in_user})
    old = add_watch(app_database, signed_in_user, "CS 383", 4410, term=FINISHED_TERM)
    current = add_watch(app_database, signed_in_user, "CS 341", 6195, term=ACTIVE_TERM)

    assert [item["id"] for item in watchlist(api_client, term=FINISHED_TERM)] == [old]
    assert [item["id"] for item in watchlist(api_client)] == [current]  # the saved term has finished
    unknown = api_client.get("/api/watchlist", params={"term": "1999"})
    assert unknown.status_code == 400 and unknown.json()["detail"]["error"] == "unknown_term"


def test_watching_a_section_twice_is_409_and_stores_one_watch(api_client, app_database, signed_in_user):
    add_section(app_database, "CS 341", 6195, "LEC 001")
    first = api_client.post("/api/watchlist", json={"section_id": 6195, "course_id": "CS 341", "term_code": ACTIVE_TERM})
    second = api_client.post("/api/watchlist", json={"section_id": 6195, "course_id": "CS 341", "term_code": ACTIVE_TERM})

    assert (first.status_code, first.json()) == (200, {"added": True})
    assert (second.status_code, second.json()) == (409, {"detail": "Already in watchlist"})
    assert rows(app_database, "SELECT COUNT(*) FROM user_watchlist") == [(1,)]


def test_a_section_the_term_does_not_have_cannot_be_watched(api_client, app_database, signed_in_user):
    add_section(app_database, "CS 383", 4410, "STU 001", term=FINISHED_TERM)
    response = api_client.post("/api/watchlist", json={"section_id": 4410, "course_id": "CS 383", "term_code": ACTIVE_TERM})
    assert response.status_code == 400 and response.json()["detail"]["error"] == "term_mismatch"
    assert rows(app_database, "SELECT COUNT(*) FROM user_watchlist") == [(0,)]


def test_a_section_uw_no_longer_lists_cannot_be_watched_and_a_listed_one_still_can(
        api_client, app_database, signed_in_user):
    add_section(app_database, "CS 341", 6195, "LEC 001", removed=True)
    add_section(app_database, "CS 341", 6196, "LEC 002")

    dropped = api_client.post("/api/watchlist", json={"section_id": 6195, "course_id": "CS 341", "term_code": ACTIVE_TERM})
    listed = api_client.post("/api/watchlist", json={"section_id": 6196, "course_id": "CS 341", "term_code": ACTIVE_TERM})

    assert dropped.status_code == 400 and dropped.json()["detail"]["error"] == "term_mismatch"
    assert (listed.status_code, listed.json()) == (200, {"added": True})
    assert rows(app_database, "SELECT section_id FROM user_watchlist") == [(6196,)]


def test_the_watchlist_shows_only_the_signed_in_students_watches(api_client, app_database, signed_in_user, other_user):
    add_watch(app_database, other_user, "CS 341", 6195)
    mine = add_watch(app_database, signed_in_user, "CS 135", 5757)

    for params in ({}, {"term": ACTIVE_TERM}):
        assert [item["id"] for item in watchlist(api_client, **params)] == [mine], params


def test_another_students_watch_cannot_be_removed(api_client, app_database, signed_in_user, other_user):
    theirs = add_watch(app_database, other_user, "CS 341", 6195)
    mine = add_watch(app_database, signed_in_user, "CS 341", 6195)

    assert api_client.delete(f"/api/watchlist/{theirs}").status_code == 404
    assert api_client.delete(f"/api/watchlist/{mine}").json() == {"deleted": True}
    assert rows(app_database, "SELECT id FROM user_watchlist") == [(theirs,)]
