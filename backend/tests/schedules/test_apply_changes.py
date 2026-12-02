"""Apply changes on PostgreSQL (B-33, B-06): checked first, one savepoint per change, honest per-change rows."""

import pytest

from tests.schedules.seed import (
    FINISHED_TERM,
    add_course,
    add_schedule,
    add_schedule_row,
    add_section,
    schedule_rows,
)


@pytest.fixture
def plan(app_database, signed_in_user) -> int:
    """A term-1271 schedule holding CS 136 LEC 001 (6001)."""
    add_course(app_database, "CS 135", credits=0.5)
    add_course(app_database, "CS 136", credits=0.5)
    add_section(app_database, "CS 135", 5757, "LEC 001", days="TTh", start="11:30", end="12:50", room="UW U",
                enrolled=29, capacity=125)
    add_section(app_database, "CS 135", 4321, "LEC 003", term=FINISHED_TERM, days="MWF", start="08:30", end="09:20")
    add_section(app_database, "CS 136", 6001, "LEC 001", days="MWF", start="10:30", end="11:20")
    schedule_id = add_schedule(app_database, signed_in_user)
    add_schedule_row(app_database, schedule_id, 6001, "CS 136", code="LEC 001", days="MWF", start="10:30", end="11:20")
    return schedule_id


def apply(api_client, schedule_id: int, *changes: dict):
    return api_client.post(f"/api/schedules/{schedule_id}/apply-changes", json={"changes": list(changes)})


def test_a_remove_and_an_add_in_one_request_both_apply(api_client, app_database, plan):
    response = apply(api_client, plan, {"action": "remove", "course_id": "CS 136", "section_id": 6001},
                     {"action": "add", "course_id": "CS 135", "section_id": 5757})

    assert response.status_code == 200
    assert [(row["action"], row["success"]) for row in response.json()["applied"]] == [("remove", True), ("add", True)]
    assert schedule_rows(app_database, plan) == [(5757, "CS 135", "LEC 001", None, "TTh", "11:30", "12:50", "UW U", 29, 125)]
    assert [course["section_id"] for course in response.json()["schedule"]["courses"]] == [5757]
    assert response.json()["schedule"]["total_credits"] == 0.5


def test_a_swap_to_another_terms_section_is_refused_with_its_reason_and_changes_nothing(api_client, app_database, plan):
    before = schedule_rows(app_database, plan)
    response = apply(api_client, plan, {"action": "swap", "course_id": "CS 136", "section_id": 4321, "old_section_id": 6001})

    assert response.status_code == 200
    assert response.json()["applied"] == [{
        "action": "swap", "course_id": "CS 136", "success": False,
        "error": "This section isn't offered in this schedule's term.", "code": "term_mismatch",
    }]
    assert schedule_rows(app_database, plan) == before


def test_a_section_uw_no_longer_lists_is_refused_while_a_listed_one_still_applies(api_client, app_database, plan):
    add_section(app_database, "CS 135", 5758, "LEC 002", days="MWF", start="08:30", end="09:20", removed=True)
    add_section(app_database, "CS 136", 6002, "LEC 002", days="TTh", start="16:00", end="17:20", removed=True)
    add_section(app_database, "CS 136", 6003, "LEC 003", days="TTh", start="10:00", end="11:20")

    response = apply(api_client, plan,
                     {"action": "add", "course_id": "CS 135", "section_id": 5758},
                     {"action": "swap", "course_id": "CS 136", "section_id": 6002, "old_section_id": 6001},
                     {"action": "add", "course_id": "CS 135", "section_id": 5757},
                     {"action": "swap", "course_id": "CS 136", "section_id": 6003, "old_section_id": 6001})

    assert response.status_code == 200
    assert [(row["action"], row["success"], row["code"]) for row in response.json()["applied"]] == [
        ("add", False, "term_mismatch"), ("swap", False, "term_mismatch"), ("add", True, None), ("swap", True, None)]
    assert [row[:3] for row in schedule_rows(app_database, plan)] == [(5757, "CS 135", "LEC 001"),
                                                                      (6003, "CS 136", "LEC 003")]


def test_an_applied_change_says_so_without_a_reason(api_client, plan):
    response = apply(api_client, plan, {"action": "add", "course_id": "CS 135", "section_id": 5757})
    assert response.json()["applied"] == [
        {"action": "add", "course_id": "CS 135", "success": True, "error": None, "code": None}]


def test_the_contract_declares_the_reason_code(api_client):
    # The app's schema, not the /openapi.json route: WP-07 serves that only with ENVIRONMENT=development.
    schema = api_client.app.openapi()["components"]["schemas"]["AppliedChange"]
    assert {"action", "course_id", "success", "error", "code"} == set(schema["properties"])


def test_more_than_fifty_changes_are_refused_whole(api_client, app_database, plan):
    change = {"action": "add", "course_id": "CS 135", "section_id": 5757}
    assert apply(api_client, plan, *[change] * 51).status_code == 422
    assert [row[0] for row in schedule_rows(app_database, plan)] == [6001]
