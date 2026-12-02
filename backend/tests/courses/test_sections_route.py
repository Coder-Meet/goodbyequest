"""GET /api/courses/{course_id}/sections: one term, honest freshness, and UW asked only when it must be.

UW is the FakeUw of conftest.py; test_uw_client_end_to_end.py runs the same
route through the real UW client. The database is the disposable one,
migrated to head.
"""

import copy
import json
import logging
import time
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from freezegun import freeze_time
from sqlalchemy import text

from coursematch.api import courses
from coursematch.api.uw_api_pool import Deadline, UwStatus
from coursematch.domain.sections import parse_class_schedule
from coursematch.domain.terms import ResolvedTerm
from tests.courses.course_data import (
    OLD_TERM,
    TERM,
    add_course,
    ago,
    course_url,
    failed,
    ok,
    recorded_classes,
    store_classes,
    stored_sections,
)

NOT_OFFERED = json.loads((Path(__file__).parent / "fixtures" / "course-sections-not-offered-fr424a.json").read_text())
STALE_FOR = courses.FRESH_FOR_SECONDS + 60
CS_135 = sorted(item["classNumber"] for item in recorded_classes("CS 135"))


def sections_of(client, listing: str, **params: str) -> dict:
    response = client.get(course_url(listing, "/sections"), params=params)
    assert response.status_code == 200, response.text
    return response.json()


def served(body: dict) -> list[int]:
    return sorted(section["id"] for section in body["sections"])


# ── When UW is asked ───────────────────────────────────────────────

def test_sections_uw_produced_within_the_window_are_served_without_asking_uw(api_client, app_database, uw):
    add_course(app_database, "CS 135")
    store_classes(app_database, "CS 135", recorded_classes("CS 135"), fetched_at=ago(30))

    body = sections_of(api_client, "CS 135")

    assert uw.calls == []
    assert (body["status"], body["term"], served(body)) == ("current", TERM, CS_135)
    assert 30 <= body["data_age_seconds"] < 60


def test_older_sections_are_refreshed_with_exactly_one_upstream_call(api_client, app_database, uw):
    add_course(app_database, "CS 135")
    store_classes(app_database, "CS 135", recorded_classes("CS 135"), fetched_at=ago(STALE_FOR))
    uw.answer("CS 135", ok(recorded_classes("CS 135")))

    first = sections_of(api_client, "CS 135")
    second = sections_of(api_client, "CS 135")

    assert [(call.listing, call.term) for call in uw.calls] == [("CS 135", TERM)]
    assert first["status"] == second["status"] == "current"
    assert first["data_age_seconds"] < 30


def test_every_upstream_call_gets_the_requests_four_second_budget_and_the_offer_filter(api_client, app_database, uw):
    """B-08: a slow UW once held a course page for up to 56 s, past the frontend's 30 s."""
    add_course(app_database, "CS 135")
    uw.answer("CS 135", ok(recorded_classes("CS 135")))

    before = time.monotonic()
    sections_of(api_client, "CS 135")
    after = time.monotonic()

    (call,) = uw.calls
    assert isinstance(call.deadline, Deadline)
    # The deadline is 4 s after a moment during the request, whatever the machine's speed.
    assert before + 4.0 <= call.deadline.at <= after + 4.0
    assert call.filter_offer is True


@pytest.mark.parametrize(("past_the_window", "asks_uw"), [(0, False), (1, True)])
def test_sections_exactly_as_old_as_the_window_are_still_current(app_database, uw, past_the_window, asks_uw):
    add_course(app_database, "CS 135")
    now = datetime.now(UTC)
    produced = now - timedelta(seconds=courses.FRESH_FOR_SECONDS + past_the_window)
    store_classes(app_database, "CS 135", recorded_classes("CS 135"), fetched_at=produced)
    uw.answer("CS 135", ok(recorded_classes("CS 135"), fetched_at=now))

    with freeze_time(now):
        view = courses.load_sections("CS 135", ResolvedTerm(TERM, active=True), Deadline.after(4.0))

    assert view.status is courses.SectionsStatus.CURRENT
    assert len(uw.calls) == int(asks_uw)


def test_a_course_that_is_not_in_the_catalogue_asks_uw_nothing(api_client, app_database, uw):
    body = sections_of(api_client, "FAKE 999")

    assert uw.calls == []
    assert (body["sections"], body["status"]) == ([], "current")


# ── What a refresh stores (B-02, B-31, B-49) ───────────────────────

def test_a_refresh_writes_the_shared_row_of_every_class(api_client, app_database, uw):
    add_course(app_database, "ECE 124")
    uw.answer("ECE 124", ok(recorded_classes("ECE 124")))

    sections_of(api_client, "ECE 124")

    stored = stored_sections(app_database, "ECE 124")
    expected = {row.class_number: row.columns()
                for row in (parse_class_schedule(item, TERM, "ECE 124") for item in recorded_classes("ECE 124"))}
    assert stored.keys() == expected.keys()
    for number, columns in expected.items():
        assert {column: stored[number][column] for column in columns} == columns, f"class {number}"


def test_a_refresh_stamps_the_rows_with_when_uw_produced_the_answer(api_client, app_database, uw):
    add_course(app_database, "CS 135")
    produced = ago(45)
    uw.answer("CS 135", ok(recorded_classes("CS 135"), fetched_at=produced))

    body = sections_of(api_client, "CS 135")

    stored = stored_sections(app_database, "CS 135").values()
    assert {row["last_updated"] for row in stored} == {produced}
    assert {row["seats_updated_at"] for row in stored} == {produced}
    assert body["last_refreshed"] == produced.isoformat()
    assert 45 <= body["data_age_seconds"] < 75


def test_an_answer_from_the_uw_clients_cache_is_stored_with_its_own_time(api_client, app_database, uw):
    """A cross-listed sibling shares the cached answer, so it must be written; it never counts as newer."""
    add_course(app_database, "CS 135")
    produced = ago(100)
    uw.answer("CS 135", ok(recorded_classes("CS 135"), fetched_at=produced, cached=True))

    body = sections_of(api_client, "CS 135")

    assert {row["last_updated"] for row in stored_sections(app_database, "CS 135").values()} == {produced}
    assert body["status"] == "current" and body["data_age_seconds"] >= 100


def test_sections_stamped_by_a_clock_slightly_ahead_are_zero_seconds_old(api_client, app_database, uw):
    """Another instance's clock can run ahead (the writer allows 5 minutes); an age is never negative."""
    add_course(app_database, "CS 135")
    store_classes(app_database, "CS 135", recorded_classes("CS 135"), fetched_at=ago(-60))

    body = sections_of(api_client, "CS 135")

    assert (body["status"], body["data_age_seconds"]) == ("current", 0.0)
    assert uw.calls == []


def test_an_older_answer_never_overwrites_newer_stored_sections(api_client, app_database, uw):
    add_course(app_database, "CS 135")
    newer = ago(STALE_FOR)
    store_classes(app_database, "CS 135", recorded_classes("CS 135"), fetched_at=newer)
    changed = recorded_classes("CS 135")
    changed[0]["enrolledStudents"] = 0
    uw.answer("CS 135", ok(changed, fetched_at=ago(STALE_FOR + 60)))

    body = sections_of(api_client, "CS 135")

    stored = stored_sections(app_database, "CS 135")
    assert {row["last_updated"] for row in stored.values()} == {newer}
    assert stored[changed[0]["classNumber"]]["enrollment_total"] == recorded_classes("CS 135")[0]["enrolledStudents"]
    assert body["status"] == "stale"


def test_a_class_uw_stops_listing_is_marked_removed_and_served_again_once_listed(api_client, app_database, uw):
    add_course(app_database, "CS 135")
    store_classes(app_database, "CS 135", recorded_classes("CS 135"), fetched_at=ago(STALE_FOR))
    dropped, *kept = recorded_classes("CS 135")
    produced = ago(5)
    uw.answer("CS 135", ok(kept, fetched_at=produced))

    body = sections_of(api_client, "CS 135")

    assert dropped["classNumber"] not in served(body)
    assert stored_sections(app_database, "CS 135")[dropped["classNumber"]]["removed_at"] == produced

    uw.answer("CS 135", ok(recorded_classes("CS 135")))
    assert courses.refresh_course_sections("CS 135", TERM) is courses.Refreshed.STORED
    assert served(sections_of(api_client, "CS 135")) == CS_135
    assert stored_sections(app_database, "CS 135")[dropped["classNumber"]]["removed_at"] is None


def test_a_class_that_does_not_parse_is_skipped_but_never_taken_for_removed(api_client, app_database, uw, caplog):
    add_course(app_database, "CS 135")
    store_classes(app_database, "CS 135", recorded_classes("CS 135"), fetched_at=ago(STALE_FOR))
    answer = recorded_classes("CS 135")
    answer[0]["scheduleData"][0]["classMeetingStartTime"] = "soon"
    uw.answer("CS 135", ok(answer))

    with caplog.at_level(logging.WARNING, logger=courses.log.name):
        body = sections_of(api_client, "CS 135")

    unparsed = stored_sections(app_database, "CS 135")[answer[0]["classNumber"]]
    assert unparsed["removed_at"] is None
    assert served(body) == CS_135
    # The unparsed class still holds the old answer, and the oldest section sets the status.
    assert body["status"] == "stale"
    assert any("skipped a class of CS 135" in record.getMessage() for record in caplog.records)


def test_a_class_uw_lists_twice_is_stored_and_served_once(api_client, app_database, uw):
    add_course(app_database, "CS 135")
    answer = recorded_classes("CS 135")
    uw.answer("CS 135", ok([*answer, copy.deepcopy(answer[0])]))

    body = sections_of(api_client, "CS 135")

    assert (body["status"], served(body)) == ("current", CS_135)
    assert sorted(stored_sections(app_database, "CS 135")) == CS_135


def test_an_empty_answer_from_uw_marks_nothing_removed(api_client, app_database, uw):
    """UW answers an empty list during outages too: it is no reason to drop what is stored."""
    add_course(app_database, "CS 135")
    store_classes(app_database, "CS 135", recorded_classes("CS 135"), fetched_at=ago(STALE_FOR))
    uw.answer("CS 135", ok([]))

    body = sections_of(api_client, "CS 135")

    assert served(body) == CS_135 and body["status"] == "stale"
    assert all(row["removed_at"] is None for row in stored_sections(app_database, "CS 135").values())


# ── What is served ─────────────────────────────────────────────────

def test_sections_carry_their_term_real_component_and_every_meeting(api_client, app_database, uw):
    add_course(app_database, "ECE 124")
    uw.answer("ECE 124", ok(recorded_classes("ECE 124")))

    body = sections_of(api_client, "ECE 124")

    parsed = {row.class_number: row for row in
              (parse_class_schedule(item, TERM, "ECE 124") for item in recorded_classes("ECE 124"))}
    lecture = next(section for section in body["sections"] if section["id"] == 4556)
    assert (lecture["term"], lecture["component"], lecture["section_number"], lecture["section_code"]) == (
        TERM, "LEC", 1, "LEC 001")
    assert lecture["meetings"] == parsed[4556].columns()["meetings"]
    assert len(lecture["meetings"]) == len(recorded_classes("ECE 124")[0]["scheduleData"])
    assert {section["component"] for section in body["sections"]} == {"LEC", "TUT", "LAB"}


def test_rows_the_old_writers_stored_are_served_in_the_canonical_form(api_client, app_database, uw):
    """Rows of the old sync (code "1", Thursday as R) and the hotfix ("LEC 1"), with no component or meetings."""
    add_course(app_database, "CS 135")
    with app_database.begin() as conn:
        conn.execute(text("""
            INSERT INTO sections (course_id, term_code, class_number, section_code, time_days,
                                  enrollment_capacity, enrollment_total, is_closed, last_updated)
            VALUES ('CS 135', :term, 9001, '1', 'TR', 0, 5, TRUE, now()),
                   ('CS 135', :term, 9002, 'LEC 1', 'MoWe', 10, 10, FALSE, now())
        """), {"term": TERM})

    by_id = {section["id"]: section for section in sections_of(api_client, "CS 135")["sections"]}

    assert uw.calls == []
    assert (by_id[9001]["component"], by_id[9001]["day_pattern"], by_id[9001]["meetings"]) == (None, "TTh", None)
    assert (by_id[9002]["component"], by_id[9002]["day_pattern"]) == ("LEC", "MW")
    # One rule for every row: a section without a capacity is never closed, a full one always is.
    assert (by_id[9001]["is_closed"], by_id[9002]["is_closed"]) == (False, True)


def test_a_course_not_offered_in_the_term_gets_none_of_another_terms_sections(api_client, app_database, uw):
    add_course(app_database, "CS 383")
    store_classes(app_database, "CS 383", recorded_classes("CS 135", OLD_TERM), fetched_at=ago(60), term=OLD_TERM)

    body = sections_of(api_client, "CS 383", term=TERM)

    assert {field: body[field] for field in NOT_OFFERED} == NOT_OFFERED
    assert (body["term"], body["status"]) == (TERM, "current")
    assert [(call.listing, call.term) for call in uw.calls] == [("CS 383", TERM)]


# ── When UW or the database fails (B-08, the 5 s lock timeout) ─────

@pytest.mark.parametrize("failure", [UwStatus.ERROR, UwStatus.RATE_LIMITED, UwStatus.AUTH])
def test_when_uw_fails_the_stored_sections_are_served_as_stale(api_client, app_database, uw, failure):
    add_course(app_database, "CS 135")
    store_classes(app_database, "CS 135", recorded_classes("CS 135"), fetched_at=ago(600))
    before = stored_sections(app_database, "CS 135")
    uw.answer("CS 135", failed(failure))

    body = sections_of(api_client, "CS 135")

    assert (body["status"], served(body)) == ("stale", CS_135)
    assert body["data_age_seconds"] >= 600
    assert stored_sections(app_database, "CS 135") == before


def test_when_uw_fails_with_nothing_stored_the_empty_list_is_stale_not_not_offered(api_client, app_database, uw):
    add_course(app_database, "CS 135")
    uw.answer("CS 135", failed(UwStatus.ERROR))

    body = sections_of(api_client, "CS 135")

    assert (body["sections"], body["status"], body["data_age_seconds"]) == ([], "stale", None)


def test_a_write_held_up_by_a_lock_serves_the_stored_sections_as_stale(api_client, app_database, uw):
    """The API gives up on a row lock after 5 s (WP-12); the sync holding it must not turn the page into a 500."""
    add_course(app_database, "CS 135")
    store_classes(app_database, "CS 135", recorded_classes("CS 135"), fetched_at=ago(STALE_FOR))
    before = stored_sections(app_database, "CS 135")
    uw.answer("CS 135", ok(recorded_classes("CS 135")))

    with app_database.connect() as sync:
        sync.execute(text("SELECT 1 FROM sections WHERE class_number = :cn FOR UPDATE"), {"cn": CS_135[0]})
        body = sections_of(api_client, "CS 135")
        sync.rollback()

    assert (body["status"], served(body)) == ("stale", CS_135)
    assert stored_sections(app_database, "CS 135") == before
