"""The schedule routes on the disposable database: terms (B-25), ownership, adding sections, credits and warnings."""

import pytest
from sqlalchemy import text

from tests.schedules.seed import (
    ACTIVE_TERM,
    FINISHED_TERM,
    add_course,
    add_schedule,
    add_schedule_row,
    add_section,
    rows,
    schedule_rows,
)


def save_preferred_term(engine, user_id: int, term: str) -> None:
    with engine.begin() as conn:
        conn.execute(text("UPDATE app_users SET selected_term = :term WHERE id = :uid"), {"term": term, "uid": user_id})


# ── Terms ──────────────────────────────────────────────────────────
def test_a_schedule_is_made_in_the_term_asked_for_or_else_the_users_preferred_active_term(
        api_client, signed_in_user, app_database):
    save_preferred_term(app_database, signed_in_user, FINISHED_TERM)  # a choice from last year

    asked = api_client.post("/api/schedules", json={"name": "Plan A", "term": ACTIVE_TERM})
    unasked = api_client.post("/api/schedules", json={"name": "Plan B"})

    assert (asked.status_code, asked.json()["term"]) == (200, ACTIVE_TERM)
    assert (unasked.status_code, unasked.json()["term"]) == (200, ACTIVE_TERM)
    assert asked.json()["total_credits"] == 0.0 and asked.json()["courses"] == []


@pytest.mark.parametrize("term, error", [(FINISHED_TERM, "term_inactive"), ("1999", "unknown_term"),
                                         ("Spring 2026", "unknown_term")])
def test_a_schedule_cannot_be_made_in_or_moved_to_a_finished_or_unknown_term(
        api_client, signed_in_user, app_database, term, error):
    schedule_id = add_schedule(app_database, signed_in_user)

    created = api_client.post("/api/schedules", json={"name": "Plan", "term": term})
    moved = api_client.patch(f"/api/schedules/{schedule_id}", json={"term": term})

    for response in (created, moved):
        assert response.status_code == 400 and response.json()["detail"]["error"] == error
    assert rows(app_database, "SELECT id, term FROM user_schedules") == [(schedule_id, ACTIVE_TERM)]


def test_a_schedule_can_be_renamed_and_moved_to_an_active_term(api_client, signed_in_user, app_database):
    schedule_id = add_schedule(app_database, signed_in_user, term=None)
    response = api_client.patch(f"/api/schedules/{schedule_id}", json={"name": "Renamed", "term": ACTIVE_TERM})
    assert (response.status_code, response.json()["name"], response.json()["term"]) == (200, "Renamed", ACTIVE_TERM)


def test_a_name_longer_than_the_column_is_refused_before_the_database(api_client, signed_in_user):
    assert api_client.post("/api/schedules", json={"name": "x" * 201}).status_code == 422


def test_the_list_reads_any_known_term_and_refuses_an_unknown_one(api_client, signed_in_user, app_database):
    save_preferred_term(app_database, signed_in_user, FINISHED_TERM)
    old = add_schedule(app_database, signed_in_user, term=FINISHED_TERM, name="Last winter")
    current = add_schedule(app_database, signed_in_user, term=ACTIVE_TERM, name="This winter")

    assert [s["id"] for s in api_client.get("/api/schedules", params={"term": FINISHED_TERM}).json()] == [old]
    assert [s["id"] for s in api_client.get("/api/schedules").json()] == [current]  # preferred term is finished
    unknown = api_client.get("/api/schedules", params={"term": "1999"})
    assert unknown.status_code == 400 and unknown.json()["detail"] == {
        "error": "unknown_term", "message": "That isn't a term this app offers.", "term": "1999"}


# ── Ownership ──────────────────────────────────────────────────────
def test_the_list_shows_only_the_signed_in_students_schedules(api_client, signed_in_user, other_user, app_database):
    theirs = add_schedule(app_database, other_user, name="Theirs")
    add_schedule_row(app_database, theirs, 5757, "CS 135", code="LEC 001")
    mine = add_schedule(app_database, signed_in_user, name="Mine")

    for params in ({}, {"term": ACTIVE_TERM}):
        response = api_client.get("/api/schedules", params=params)
        assert (response.status_code, [s["id"] for s in response.json()]) == (200, [mine]), params


def test_no_route_reaches_another_students_schedule(api_client, signed_in_user, other_user, app_database, assistant):
    add_course(app_database, "CS 135")
    add_section(app_database, "CS 135", 5757, "LEC 001", days="TTh", start="11:30", end="12:50")
    add_section(app_database, "CS 135", 5758, "LEC 002", days="MWF", start="09:30", end="10:20")
    theirs = add_schedule(app_database, other_user, name="Theirs")
    add_schedule_row(app_database, theirs, 5757, "CS 135", code="LEC 001")
    with app_database.begin() as conn:
        thread_id = conn.execute(text(
            "INSERT INTO chat_threads (user_id, title, thread_type, schedule_id)"
            " VALUES (:uid, 'Theirs', 'schedule_ai', :sid) RETURNING id"), {"uid": other_user, "sid": theirs}).scalar_one()
    before = rows(app_database, "SELECT * FROM user_schedule_courses"), rows(app_database, "SELECT id, name, term FROM user_schedules")

    attempts = [
        api_client.get(f"/api/schedules/{theirs}"),
        api_client.patch(f"/api/schedules/{theirs}", json={"name": "Mine now"}),
        api_client.post(f"/api/schedules/{theirs}/courses", json={"section_id": 5758, "course_id": "CS 135"}),
        api_client.delete(f"/api/schedules/{theirs}/courses/5757"),
        api_client.post(f"/api/schedules/{theirs}/apply-changes",
                        json={"changes": [{"action": "remove", "course_id": "CS 135", "section_id": 5757}]}),
        api_client.get(f"/api/schedules/{theirs}/ai-threads"),
        api_client.post(f"/api/schedules/{theirs}/ai-threads"),
        api_client.get(f"/api/schedules/{theirs}/ai-threads/{thread_id}/messages"),
        api_client.post(f"/api/schedules/{theirs}/ai-assist", json={"message": "Show me", "thread_id": thread_id}),
        api_client.delete(f"/api/schedules/{theirs}"),
    ]

    assert [response.status_code for response in attempts] == [404] * len(attempts)
    assert (rows(app_database, "SELECT * FROM user_schedule_courses"),
            rows(app_database, "SELECT id, name, term FROM user_schedules")) == before
    assert assistant.prompts == []


# ── Adding a section ───────────────────────────────────────────────
@pytest.fixture
def cs135(app_database):
    add_course(app_database, "CS 135", title="Designing Functional Programs", credits=0.5)
    add_section(app_database, "CS 135", 5757, "LEC 001", days="TTh", start="11:30", end="12:50", room="MC 4045",
                instructor="Ada Lovelace", enrolled=29, capacity=125)
    add_section(app_database, "CS 135", 4321, "LEC 003", term=FINISHED_TERM, days="MWF", start="08:30", end="09:20")


def test_an_added_section_is_copied_from_the_schedules_term_not_from_the_request(
        api_client, signed_in_user, app_database, cs135):
    schedule_id = add_schedule(app_database, signed_in_user)
    response = api_client.post(f"/api/schedules/{schedule_id}/courses", json={
        "section_id": 5757, "course_id": "CS 135", "professor": "Someone Else", "start_time": "01:00:00",
    })

    assert (response.status_code, response.json()) == (200, {"added": True, "warnings": []})
    assert schedule_rows(app_database, schedule_id) == [
        (5757, "CS 135", "LEC 001", "Ada Lovelace", "TTh", "11:30", "12:50", "MC 4045", 29, 125)]


def test_a_room_wider_than_the_schedules_column_is_cut_to_fit(api_client, signed_in_user, app_database):
    room = "ONLN - " + "Online, with a long description of where it meets " * 2
    add_section(app_database, "CS 135", 5757, "LEC 081", room=room[:100])
    schedule_id = add_schedule(app_database, signed_in_user)

    response = api_client.post(f"/api/schedules/{schedule_id}/courses", json={"section_id": 5757, "course_id": "CS 135"})

    assert response.status_code == 200, response.text
    assert [row[7] for row in schedule_rows(app_database, schedule_id)] == [room[:50]]


def test_a_section_of_another_term_is_refused(api_client, signed_in_user, app_database, cs135):
    schedule_id = add_schedule(app_database, signed_in_user)
    response = api_client.post(f"/api/schedules/{schedule_id}/courses", json={"section_id": 4321, "course_id": "CS 135"})
    assert response.status_code == 400 and response.json()["detail"]["error"] == "term_mismatch"
    assert schedule_rows(app_database, schedule_id) == []


def test_a_section_uw_no_longer_lists_cannot_be_added_and_a_listed_one_still_can(
        api_client, signed_in_user, app_database):
    add_section(app_database, "CS 135", 5757, "LEC 001", days="TTh", start="11:30", end="12:50", removed=True)
    add_section(app_database, "CS 135", 5758, "LEC 002", days="MWF", start="08:30", end="09:20")
    schedule_id = add_schedule(app_database, signed_in_user)

    dropped = api_client.post(f"/api/schedules/{schedule_id}/courses", json={"section_id": 5757, "course_id": "CS 135"})
    listed = api_client.post(f"/api/schedules/{schedule_id}/courses", json={"section_id": 5758, "course_id": "CS 135"})

    assert dropped.status_code == 400 and dropped.json()["detail"]["error"] == "term_mismatch"
    assert listed.status_code == 200 and listed.json()["added"] is True
    assert [row[:3] for row in schedule_rows(app_database, schedule_id)] == [(5758, "CS 135", "LEC 002")]


def test_a_class_number_already_on_the_schedule_is_409_even_when_stored_under_another_course(
        api_client, signed_in_user, app_database):
    """6001 was saved as CS 136 before the sync filed it under its cross-listing CM 136 (B-28)."""
    add_section(app_database, "CM 136", 6001, "LEC 001", days="MWF", start="10:30", end="11:20")
    schedule_id = add_schedule(app_database, signed_in_user)
    add_schedule_row(app_database, schedule_id, 6001, "CS 136", code="LEC 001")

    response = api_client.post(f"/api/schedules/{schedule_id}/courses", json={"section_id": 6001, "course_id": "CM 136"})

    assert (response.status_code, response.json()) == (409, {"detail": "Already in schedule"})
    assert [row[:2] for row in schedule_rows(app_database, schedule_id)] == [(6001, "CS 136")]


def test_removing_a_section_that_is_not_on_the_schedule_is_404(api_client, signed_in_user, app_database, cs135):
    schedule_id = add_schedule(app_database, signed_in_user)
    add_schedule_row(app_database, schedule_id, 5757, "CS 135", code="LEC 001")

    assert api_client.delete(f"/api/schedules/{schedule_id}/courses/9999").status_code == 404
    assert api_client.delete(f"/api/schedules/{schedule_id}/courses/5757").json() == {"deleted": True}
    assert schedule_rows(app_database, schedule_id) == []


def test_deleting_a_schedule_deletes_its_sections(api_client, signed_in_user, app_database, cs135):
    schedule_id = add_schedule(app_database, signed_in_user)
    add_schedule_row(app_database, schedule_id, 5757, "CS 135", code="LEC 001")
    assert api_client.delete(f"/api/schedules/{schedule_id}").json() == {"deleted": True}
    assert rows(app_database, "SELECT COUNT(*) FROM user_schedule_courses") == [(0,)]
    assert api_client.get(f"/api/schedules/{schedule_id}").status_code == 404


# ── The summary: credits, conflicts, warnings ──────────────────────
def test_total_credits_count_each_course_once_and_are_null_while_any_is_unknown(api_client, signed_in_user, app_database):
    add_course(app_database, "CS 135", credits=0.5)
    add_course(app_database, "CS 136")  # no credits on record, as for every course in production today
    schedule_id = add_schedule(app_database, signed_in_user)
    add_schedule_row(app_database, schedule_id, 5757, "CS 135", code="LEC 001")
    add_schedule_row(app_database, schedule_id, 5800, "CS 135", code="TUT 101")
    assert api_client.get(f"/api/schedules/{schedule_id}").json()["total_credits"] == 0.5

    add_schedule_row(app_database, schedule_id, 6001, "CS 136", code="LEC 001")
    assert api_client.get(f"/api/schedules/{schedule_id}").json()["total_credits"] is None


def test_a_tuesday_class_and_a_thursday_class_at_the_same_hour_are_not_a_conflict(
        api_client, signed_in_user, app_database):
    schedule_id = add_schedule(app_database, signed_in_user)
    add_schedule_row(app_database, schedule_id, 5757, "CS 341", code="LEC 001", days="T", start="14:30", end="15:50")
    add_schedule_row(app_database, schedule_id, 6001, "ECE 457C", code="LEC 001", days="Th", start="14:30", end="15:50")
    add_schedule_row(app_database, schedule_id, 6002, "STAT 230", code="LEC 001", days="TTh", start="15:00", end="16:20")

    assert api_client.get(f"/api/schedules/{schedule_id}").json()["conflicts"] == [
        "CS 341 (LEC) conflicts with STAT 230 (LEC) on T",
        "ECE 457C (LEC) conflicts with STAT 230 (LEC) on Th",
    ]


@pytest.fixture
def cs135_with_tutorials(app_database):
    add_course(app_database, "CS 135")
    add_section(app_database, "CS 135", 5757, "LEC 001")
    add_section(app_database, "CS 135", 5800, "TUT 101")
    add_section(app_database, "CS 135", 5801, "TUT 102")


def warnings_of(api_client, schedule_id: int) -> list[str]:
    return api_client.get(f"/api/schedules/{schedule_id}").json()["warnings"]


MISSING_TUT = "CS 135: Missing required TUT section. Please add it to your schedule."


def test_a_missing_tutorial_is_found_from_the_sections_current_codes(
        api_client, signed_in_user, app_database, cs135_with_tutorials):
    """The schedule row kept the code "1" from before the re-sync; the section is now "LEC 001" (B-23)."""
    schedule_id = add_schedule(app_database, signed_in_user)
    add_schedule_row(app_database, schedule_id, 5757, "CS 135", code="1")
    assert warnings_of(api_client, schedule_id) == [MISSING_TUT]

    add_schedule_row(app_database, schedule_id, 5801, "CS 135", code="102")
    assert warnings_of(api_client, schedule_id) == []


@pytest.mark.parametrize("picked", ["TUT", "LAB"])
def test_a_test_slot_is_never_required_but_a_tutorial_or_a_lab_is(api_client, signed_in_user, app_database, picked):
    """Quest enrols students in a course's TST itself. The release rehearsal's CS 341 warned "Missing required
    TST section" on adding its lecture (rehearsal/state3/net/0035)."""
    add_course(app_database, "CS 341")
    add_section(app_database, "CS 341", 5607, "LEC 001", days="TTh", start="10:00", end="11:20")
    add_section(app_database, "CS 341", 5608, f"{picked} 101", days="F", start="10:30", end="11:20")
    add_section(app_database, "CS 341", 5912, "TST 201", days="M", start="18:00", end="19:50")
    schedule_id = add_schedule(app_database, signed_in_user)

    lecture = api_client.post(f"/api/schedules/{schedule_id}/courses", json={"section_id": 5607, "course_id": "CS 341"})
    assert (lecture.status_code, lecture.json()["warnings"]) == (
        200, [f"CS 341: Missing required {picked} section. Please add it to your schedule."])

    second = api_client.post(f"/api/schedules/{schedule_id}/courses", json={"section_id": 5608, "course_id": "CS 341"})
    assert (second.status_code, second.json()["warnings"]) == (200, [])
    assert warnings_of(api_client, schedule_id) == []


def test_a_tutorial_uw_no_longer_lists_is_not_required(api_client, signed_in_user, app_database):
    add_course(app_database, "CS 135")
    add_section(app_database, "CS 135", 5757, "LEC 001")
    add_section(app_database, "CS 135", 5800, "TUT 101", removed=True)
    schedule_id = add_schedule(app_database, signed_in_user)
    add_schedule_row(app_database, schedule_id, 5757, "CS 135", code="LEC 001")
    assert warnings_of(api_client, schedule_id) == []


def test_a_course_with_a_row_whose_component_cannot_be_read_is_not_judged(
        api_client, signed_in_user, app_database, cs135_with_tutorials):
    schedule_id = add_schedule(app_database, signed_in_user)
    add_schedule_row(app_database, schedule_id, 4999, "CS 135", code="101")  # not in this term's sections
    assert warnings_of(api_client, schedule_id) == []


def test_requisite_warnings_come_once_each_whichever_course_lists_them(api_client, signed_in_user, app_database):
    add_course(app_database, "CS 135")
    add_course(app_database, "CS 145", antireqs="CS 135")  # listed on one side only
    add_course(app_database, "MATH 135", coreqs="Coreq: MATH 136 and MATH 146.")
    schedule_id = add_schedule(app_database, signed_in_user)
    for n, course in enumerate(("CS 135", "CS 145", "MATH 135")):
        add_schedule_row(app_database, schedule_id, 7000 + n, course, code="LEC 001")

    assert warnings_of(api_client, schedule_id) == [
        "CS 135 and CS 145 are antirequisites.",
        "MATH 136 is a corequisite for MATH 135, but it is not on your schedule.",
        "MATH 146 is a corequisite for MATH 135, but it is not on your schedule.",
    ]


# ── Live section details ───────────────────────────────────────────
def _course(api_client, schedule_id, section_id):
    response = api_client.get(f"/api/schedules/{schedule_id}")
    assert response.status_code == 200
    return next(c for c in response.json()["courses"] if c["section_id"] == section_id)


def test_a_schedule_shows_the_sections_instructor_room_and_seats_as_they_are_now(
        api_client, signed_in_user, app_database):
    """The copy taken when the row was added goes stale: Quest's instructors and rooms come later."""
    add_course(app_database, "CS 479")
    add_section(app_database, "CS 479", 6073, "LEC 001", days="MW", start="10:00", end="11:20",
                room="MC 4061", instructor="Jeff Orchard", enrolled=68, capacity=68)
    schedule_id = add_schedule(app_database, signed_in_user)
    add_schedule_row(app_database, schedule_id, 6073, "CS 479", code="LEC 001", days="MW",
                     start="10:00", end="11:20", room="UW U")   # copied before the room was known

    course = _course(api_client, schedule_id, 6073)
    assert (course["professor"], course["location"]) == ("Jeff Orchard", "MC 4061")
    assert (course["seats_current"], course["seats_capacity"]) == (68, 68)


def test_a_row_whose_section_uw_dropped_keeps_its_copy(api_client, signed_in_user, app_database):
    add_course(app_database, "CS 479")
    add_section(app_database, "CS 479", 6073, "LEC 001", room="MC 9999", instructor="Someone New",
                enrolled=1, capacity=2, removed=True)
    schedule_id = add_schedule(app_database, signed_in_user)
    add_schedule_row(app_database, schedule_id, 6073, "CS 479", code="LEC 001", room="MC 4061")

    course = _course(api_client, schedule_id, 6073)
    assert (course["professor"], course["location"]) == ("TBA", "MC 4061")


@pytest.mark.parametrize(("copied", "live", "shown"), [
    ("MC 4061", "UW U", "MC 4061"),        # a campus never replaces a real room
    ("UW U", "WLU L", "WLU L"),
    ("MC 4061", "ONLN ONLINE", "ONLN ONLINE"),
    ("MC 4061", "DC 1350", "DC 1350"),
    (None, None, "TBA"),
])
def test_the_room_shown_follows_the_section_unless_it_only_names_a_campus(
        api_client, signed_in_user, app_database, copied, live, shown):
    add_course(app_database, "CS 479")
    add_section(app_database, "CS 479", 6073, "LEC 001", room=live)
    schedule_id = add_schedule(app_database, signed_in_user)
    add_schedule_row(app_database, schedule_id, 6073, "CS 479", code="LEC 001", room=copied)
    assert _course(api_client, schedule_id, 6073)["location"] == shown
