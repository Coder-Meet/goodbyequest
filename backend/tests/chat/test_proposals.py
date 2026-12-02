"""Schedule proposals in chat replies (B-06, chat half).

The reply is stored before any card is looked up, the lookups read the chat's
term, and a lookup that fails gives a card without its details: the request
still answers 200 with the turn stored.
"""

import json

from sqlalchemy import text

from coursematch.api import chat
from tests.chat.scripted_agent import calls, finished, reply, tool_result
from tests.chat.seed import (
    ACTIVE_TERM,
    LATER_TERM,
    add_course,
    add_section,
    stored_messages,
)


def proposing(*changes: dict, answer: str = "Here is a plan.", failed: bool = False) -> dict:
    """A run that called propose_schedule_changes with `changes`, then answered."""
    return finished(
        calls("propose_schedule_changes", {"changes": json.dumps(list(changes))}, "p1"),
        tool_result("propose_schedule_changes", "Proposed.", "p1", failed=failed),
        reply(answer),
    )


def seed_cs135(engine) -> None:
    """CS 135 LEC 001 is class 5757 in Winter 2027; UW reused 5757 for an evening lecture in Spring 2027."""
    add_course(engine, "CS 135", "Designing Functional Programs")
    add_section(engine, "CS 135", 5757, "LEC 001", days="TTh", start="11:30", end="12:50", instructor="Ada Lovelace")
    add_section(engine, "CS 135", 5759, "LEC 002", days="MWF", start="09:30", end="10:20")
    add_section(engine, "CS 135", 5757, "LEC 009", term=LATER_TERM, days="M", start="18:30", end="21:20")


def test_proposals_show_the_sections_of_the_chats_term(api_client, app_database, signed_in_user, agent):
    seed_cs135(app_database)
    agent.will(proposing(
        {"action": "add", "course_id": "CS 135", "section_id": 5757, "reason": "fits your mornings"},
        {"action": "swap", "course_id": "CS 135", "section_id": 5759, "old_section_id": 5757},
    ))

    body = api_client.post("/api/chat/message", json={"message": "Plan CS 135"}).json()

    assert body["term"] == ACTIVE_TERM
    add, swap = body["schedule_proposals"]
    assert (add["section_code"], add["day_pattern"], add["start_time"], add["professor"]) == \
           ("LEC 001", "TTh", "11:30", "Ada Lovelace")
    assert (add["course_title"], add["component"], add["reason"]) == ("Designing Functional Programs", "LEC",
                                                                       "fits your mornings")
    assert add["old_section_id"] is None, "only a swap carries the section it replaces"
    assert (swap["section_code"], swap["old_section_id"], swap["old_section_code"]) == ("LEC 002", 5757, "LEC 001")


def test_a_proposal_that_could_never_be_applied_is_left_out_not_a_500(
        api_client, app_database, signed_in_user, agent):
    seed_cs135(app_database)
    agent.will(proposing(
        {"action": "add", "course_id": "CS 135", "section_id": "five"},
        {"action": "add", "course_id": "CS 135"},
        {"action": "enrol", "course_id": "CS 135", "section_id": 5757},
        {"action": "swap", "course_id": "CS 135", "section_id": 5759},
        "not an object",
        {"action": "add", "course_id": "CS 135", "section_id": "5759"},
    ))

    response = api_client.post("/api/chat/message", json={"message": "Plan CS 135"})

    assert response.status_code == 200
    assert [(p["action"], p["section_id"]) for p in response.json()["schedule_proposals"]] == [("add", 5759)]


def test_changes_written_into_the_answer_become_cards_and_leave_the_text(
        api_client, app_database, signed_in_user, agent):
    seed_cs135(app_database)
    leaked = 'Add this lecture:\n```schedule_changes\n[{"action": "add", "course_id": "CS 135", "section_id": 5757,' \
             ' "reason": "a [morning] slot"}]\n```\nGood luck!'
    agent.will(finished(reply(leaked)))

    body = api_client.post("/api/chat/message", json={"message": "Plan CS 135"}).json()

    assert body["ai_response"] == "Add this lecture:\n\nGood luck!"
    assert [(p["section_id"], p["reason"]) for p in body["schedule_proposals"]] == [(5757, "a [morning] slot")]
    assert stored_messages(app_database)[1][2] == "Add this lecture:\n\nGood luck!"


def test_a_change_from_a_failed_proposal_call_is_not_shown(api_client, app_database, signed_in_user, agent):
    seed_cs135(app_database)
    agent.will(proposing({"action": "add", "course_id": "CS 135", "section_id": 5757}, failed=True))

    body = api_client.post("/api/chat/message", json={"message": "Plan CS 135"}).json()

    assert body["schedule_proposals"] == []
    assert body["tool_calls"] == [{"tool_name": "propose_schedule_changes", "status": "error", "snippet": None}]


def test_a_card_that_cannot_be_built_is_left_out_and_the_rest_are_shown(
        api_client, app_database, signed_in_user, agent, monkeypatch):
    class CardBug(Exception):
        """An error of no type the endpoint could expect, so only a catch-all contains it."""

    seed_cs135(app_database)
    build_card = chat._proposal

    def fails_for_5759(change, db, term_code):
        if change["section_id"] == 5759:
            raise CardBug("a bug in card building")
        return build_card(change, db, term_code)

    monkeypatch.setattr(chat, "_proposal", fails_for_5759)
    agent.will(proposing({"action": "add", "course_id": "CS 135", "section_id": 5759},
                         {"action": "add", "course_id": "CS 135", "section_id": 5757}))

    response = api_client.post("/api/chat/message", json={"message": "Plan CS 135"})

    assert response.status_code == 200
    assert [card["section_id"] for card in response.json()["schedule_proposals"]] == [5757]
    assert [status for _, _, _, status in stored_messages(app_database)] == ["ok", "ok"]


def test_lookups_that_fail_still_answer_with_the_turn_stored(
        api_client, app_database, signed_in_user, agent, monkeypatch):
    """The B-06 scenario: the section lookup names a column the table does not have, UW is down, and the
    course cards' lookup fails too."""
    from coursematch.api import courses

    def uw_down(*args, **kwargs):
        raise ConnectionError("UW is down")

    seed_cs135(app_database)
    monkeypatch.setattr(courses, "_fetch_live_sections", uw_down)
    with app_database.begin() as conn:
        conn.execute(text("ALTER TABLE sections RENAME COLUMN instructor TO instructor_renamed"))
        conn.execute(text("ALTER TABLE course_ratings RENAME TO course_ratings_renamed"))
    agent.will(proposing({"action": "add", "course_id": "CS 135", "section_id": 5757},
                         answer="Take CS 135 LEC 001."))

    response = api_client.post("/api/chat/message", json={"message": "Plan CS 135"})

    assert response.status_code == 200
    body = response.json()
    (card,) = body["schedule_proposals"]
    assert (card["section_id"], card["section_code"], card["course_title"]) == \
           (5757, None, "Designing Functional Programs")
    assert body["referenced_courses"] == []
    assert [(role, content, status) for _, role, content, status in stored_messages(app_database)] == [
        ("user", "Plan CS 135", "ok"), ("assistant", "Take CS 135 LEC 001.", "ok"),
    ]
