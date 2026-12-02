"""The schedule assistant on the disposable database, with its model scripted.

B-45: the request's connection is back in the pool while the model runs.
B-34: nothing is stored before the model answers, so a crash or a lost
answer leaves no thread behind; a failed turn is stored as failed, is never
shown to the model again, and records no usage.
B-13, B-06: the term is the schedule's own, and proposals show that term's sections.
"""

import logging

import pytest
from google.auth.exceptions import DefaultCredentialsError
from psycopg2 import errors as pg_errors
from sqlalchemy import text
from sqlalchemy.exc import OperationalError

from coursematch.api import chat, usage
from coursematch.rag import deadline
from tests.schedules.scripted_assistant import reply
from tests.schedules.seed import (
    FINISHED_TERM,
    LATER_TERM,
    add_course,
    add_schedule,
    add_schedule_row,
    add_section,
    rows,
)

MISSING_TUT = "CS 135: Missing required TUT section. Please add it to your schedule."


@pytest.fixture
def plan(app_database, signed_in_user) -> int:
    """A Winter 2027 schedule holding CS 135 LEC 001 (5757). Its tutorial 5758 is offered; LEC 002 is 5759.

    5757 and 5759 are also class numbers in Spring 2027, a later term, as UW reuses them.
    """
    add_course(app_database, "CS 135", title="Designing Functional Programs", credits=0.5)
    add_section(app_database, "CS 135", 5757, "LEC 001", days="TTh", start="11:30", end="12:50", room="UW U")
    add_section(app_database, "CS 135", 5758, "TUT 101", days="F", start="13:30", end="14:20", room="UW U")
    add_section(app_database, "CS 135", 5759, "LEC 002", days="MWF", start="09:30", end="10:20", room="UW U")
    add_section(app_database, "CS 135", 5757, "LEC 009", term=LATER_TERM, days="M", start="18:30", end="21:20")
    add_section(app_database, "CS 135", 5759, "LEC 019", term=LATER_TERM, days="W", start="18:30", end="21:20")
    schedule_id = add_schedule(app_database, signed_in_user)
    add_schedule_row(app_database, schedule_id, 5757, "CS 135", code="LEC 001", days="TTh", start="11:30", end="12:50")
    return schedule_id


def ask(api_client, schedule_id: int, message: str = "Add the CS 135 tutorial", thread_id: int | None = None):
    body = {"message": message, **({"thread_id": thread_id} if thread_id else {})}
    return api_client.post(f"/api/schedules/{schedule_id}/ai-assist", json=body)


def stored_messages(engine) -> list[tuple]:
    return rows(engine, "SELECT thread_id, role, content, status FROM chat_messages ORDER BY id")


def test_an_answer_is_stored_with_its_thread_and_usage_only_once_the_model_has_answered(
        api_client, app_database, signed_in_user, plan, assistant):
    assistant.will(reply("Add TUT 101.", {"action": "add", "course_id": "CS 135", "section_id": 5758,
                                          "reason": "the tutorial"}))
    response = ask(api_client, plan)

    body = response.json()
    assert (response.status_code, body["status"], body["response"]) == (200, "ok", "Add TUT 101.")
    assert assistant.rows_while_running == [(0, 0)], "no thread and no message before the model answered"
    assert assistant.connections_held == [0], "the request held a pooled connection through the model call"

    thread_id = body["thread_id"]
    assert rows(app_database, "SELECT id, user_id, title, thread_type, schedule_id, is_locked FROM chat_threads") == [
        (thread_id, signed_in_user, "Schedule AI — Winter plan", "schedule_ai", plan, False)]
    assert stored_messages(app_database) == [
        (thread_id, "user", "Add the CS 135 tutorial", "ok"), (thread_id, "assistant", "Add TUT 101.", "ok")]
    assert rows(app_database, "SELECT user_id, usage_type, input_tokens, output_tokens, thread_id FROM user_ai_usage") == [
        (signed_in_user, "schedule_ai", 1200, 40, thread_id)]
    assert (body["is_locked"], body["messages_remaining"]) == (False, usage.MAX_MESSAGES_PER_SCHEDULE - 1)


def test_the_response_carries_the_schedule_as_it_is_with_its_warnings(api_client, plan, assistant):
    assistant.will(reply("You still need a tutorial."))
    schedule = ask(api_client, plan).json()["schedule"]
    assert [course["section_id"] for course in schedule["courses"]] == [5757]
    assert (schedule["warnings"], schedule["conflicts"], schedule["total_credits"]) == ([MISSING_TUT], [], 0.5)


def test_proposals_show_the_sections_of_the_schedules_term_and_unusable_ones_are_left_out(api_client, plan, assistant):
    assistant.will(reply(
        "Swap to LEC 002.",
        {"action": "swap", "course_id": "CS 135", "section_id": "5759", "old_section_id": 5757, "reason": "mornings"},
        {"action": "add", "course_id": "CS 135", "section_id": "TUT 101"},  # a code, not a class number
        {"action": "info", "course_id": "CS 135", "section_id": 5758},
    ))
    body = ask(api_client, plan).json()

    (card,) = body["proposed_changes"]
    assert (card["action"], card["section_id"], card["old_section_id"], card["reason"]) == ("swap", 5759, 5757, "mornings")
    # The same class numbers in Spring 2027 hold LEC 019 and LEC 009: the schedule's term wins, not the newest.
    assert (card["section_code"], card["day_pattern"], card["start_time"]) == ("LEC 002", "MWF", "09:30")
    assert (card["old_section_code"], card["old_day_pattern"]) == ("LEC 001", "TTh")
    assert card["course_title"] == "Designing Functional Programs"
    assert body["actions"] == [{"type": "swap", "course_id": "CS 135", "section_id": 5759, "detail": "mornings"}]


def test_only_a_swap_carries_the_section_it_replaces(api_client, plan, assistant):
    assistant.will(reply("Add the tutorial.",
                         {"action": "add", "course_id": "CS 135", "section_id": 5758, "old_section_id": 5757}))
    (card,) = ask(api_client, plan).json()["proposed_changes"]
    assert (card["action"], card["section_id"], card["section_code"]) == ("add", 5758, "TUT 101")
    assert (card["old_section_id"], card["old_section_code"], card["old_day_pattern"]) == (None, None, None)


def test_changes_the_model_wrote_into_its_message_become_cards_not_text(api_client, app_database, plan, assistant):
    assistant.will(reply(
        'Add the tutorial.\n\n```schedule_changes\n[{"action": "add", "course_id": "CS 135", "section_id": 5758}]\n```'
    ))
    body = ask(api_client, plan).json()

    assert body["response"] == "Add the tutorial."
    assert [(c["action"], c["section_id"], c["section_code"]) for c in body["proposed_changes"]] == [
        ("add", 5758, "TUT 101")]
    assert [content for _, role, content, _ in stored_messages(app_database) if role == "assistant"] == [
        "Add the tutorial."]


def test_a_tool_call_wins_over_changes_the_model_also_wrote_into_its_message(api_client, plan, assistant):
    assistant.will(reply(
        'Swap to LEC 002. {"schedule_changes": [{"action": "add", "course_id": "CS 135", "section_id": 5758}]}',
        {"action": "swap", "course_id": "CS 135", "section_id": 5759, "old_section_id": 5757},
    ))
    body = ask(api_client, plan).json()
    assert body["response"] == "Swap to LEC 002."
    assert [(c["action"], c["section_id"]) for c in body["proposed_changes"]] == [("swap", 5759)]


def test_the_prompt_names_the_schedules_term_and_what_is_on_it(api_client, plan, assistant):
    assistant.will(reply("Noted."))
    ask(api_client, plan, message="Is my schedule complete?")

    (prompt,) = assistant.prompts
    assert "This schedule's term is Winter 2027 (code: 1271)." in prompt
    assert "CS 135 (LEC 001, TTh 11:30-12:50" in prompt and f"Warnings:\n  - {MISSING_TUT}" in prompt
    assert prompt.endswith("User request: Is my schedule complete?")


def test_a_schedule_in_a_finished_term_is_planned_in_that_term(api_client, app_database, signed_in_user, assistant):
    schedule_id = add_schedule(app_database, signed_in_user, term=FINISHED_TERM, name="Last winter")
    assistant.will(reply("That term has finished."))
    ask(api_client, schedule_id)
    assert "This schedule's term is Winter 2026 (code: 1261), a term that has finished." in assistant.prompts[0]


# What Vertex raised in the release rehearsal (rehearsal/state3/net/0082), which the old reply showed the student.
NO_CREDENTIALS = ("Your default credentials were not found. To set up Application Default Credentials, see "
                  "https://cloud.google.com/docs/authentication/external/set-up-adc for more information.")


def test_a_failed_run_is_answered_with_a_fixed_sentence_and_stored_as_a_failed_turn_without_usage(
        api_client, app_database, plan, assistant, caplog):
    assistant.will(DefaultCredentialsError(NO_CREDENTIALS))
    with caplog.at_level(logging.ERROR, logger="coursematch.api.schedules"):
        response = ask(api_client, plan)

    body = response.json()
    assert (response.status_code, body["status"], body["proposed_changes"]) == (200, "error", [])
    assert body["response"] == deadline.AGENT_ERROR_MESSAGE == chat.ERROR_REPLY
    assert [(role, content, status) for _, role, content, status in stored_messages(app_database)] == [
        ("user", "Add the CS 135 tutorial", "error"), ("assistant", deadline.AGENT_ERROR_MESSAGE, "error")]
    assert rows(app_database, "SELECT COUNT(*) FROM user_ai_usage") == [(0,)]
    [logged] = [record for record in caplog.records if record.exc_info]
    assert logged.getMessage().startswith("Schedule assistant failed") and logged.exc_info[1].args == (NO_CREDENTIALS,)


def test_a_run_past_its_deadline_is_answered_and_stored_as_a_timeout(
        api_client, app_database, plan, assistant, held_runs, monkeypatch):
    monkeypatch.setattr(deadline, "AGENT_DEADLINE_SECONDS", 0.5)
    assistant.will(held_runs())
    body = ask(api_client, plan).json()

    assert (body["status"], body["response"], body["proposed_changes"]) == ("timeout", deadline.AGENT_TIMEOUT_MESSAGE, [])
    assert [(role, status) for _, role, _, status in stored_messages(app_database)] == [
        ("user", "timeout"), ("assistant", "timeout")]
    assert rows(app_database, "SELECT COUNT(*) FROM user_ai_usage") == [(0,)]


def test_the_model_is_shown_only_the_answered_turns_of_a_conversation(api_client, plan, assistant):
    assistant.will(RuntimeError("the model is down"), reply("CS 135 fits on Fridays."), reply("Done."))

    thread_id = ask(api_client, plan, message="First question").json()["thread_id"]
    ask(api_client, plan, message="Second question", thread_id=thread_id)
    ask(api_client, plan, message="Third question", thread_id=thread_id)

    after_failure, after_answer = assistant.prompts[1], assistant.prompts[2]
    assert "Conversation history" not in after_failure
    assert "User: Second question\nAI: CS 135 fits on Fridays.\n" in after_answer
    assert "First question" not in after_answer and "the model is down" not in after_answer


def test_the_messages_route_returns_every_turn_in_order_with_its_status(api_client, plan, assistant):
    assistant.will(RuntimeError("the model is down"), reply("CS 135 fits."))
    thread_id = ask(api_client, plan, message="First").json()["thread_id"]
    ask(api_client, plan, message="Second", thread_id=thread_id)

    body = api_client.get(f"/api/schedules/{plan}/ai-threads/{thread_id}/messages").json()
    assert [(m["role"], m["status"]) for m in body["messages"]] == [
        ("user", "error"), ("assistant", "error"), ("user", "ok"), ("assistant", "ok")]
    assert [m["content"] for m in body["messages"]][2:] == ["Second", "CS 135 fits."]
    stamps = [m["created_at"] for m in body["messages"]]
    assert stamps == sorted(stamps) and len(set(stamps)) == 4, "a question is stamped before its answer"


def test_a_conversation_locks_once_its_messages_are_used_up(api_client, app_database, signed_in_user, plan, assistant):
    with app_database.begin() as conn:
        thread_id = conn.execute(text(
            "INSERT INTO chat_threads (user_id, title, thread_type, schedule_id) VALUES (:uid, 't', 'schedule_ai', :sid)"
            " RETURNING id"), {"uid": signed_in_user, "sid": plan}).scalar_one()
        for n in range(usage.MAX_MESSAGES_PER_SCHEDULE - 1):
            conn.execute(text("INSERT INTO chat_messages (thread_id, role, content) VALUES (:tid, 'user', :q)"),
                         {"tid": thread_id, "q": f"question {n}"})
    assistant.will(reply("The last answer."))

    last = ask(api_client, plan, thread_id=thread_id).json()
    refused = ask(api_client, plan, thread_id=thread_id)

    assert (last["is_locked"], last["messages_remaining"]) == (True, 0)
    assert rows(app_database, "SELECT is_locked FROM chat_threads") == [(True,)]
    assert refused.status_code == 429 and refused.json()["detail"]["error"] == "thread_locked"
    assert len(assistant.prompts) == 1


def test_a_failed_last_question_leaves_the_conversation_open_for_another_try(
        api_client, app_database, signed_in_user, plan, assistant):
    with app_database.begin() as conn:
        thread_id = conn.execute(text(
            "INSERT INTO chat_threads (user_id, title, thread_type, schedule_id) VALUES (:uid, 't', 'schedule_ai', :sid)"
            " RETURNING id"), {"uid": signed_in_user, "sid": plan}).scalar_one()
        for n in range(usage.MAX_MESSAGES_PER_SCHEDULE - 1):
            conn.execute(text("INSERT INTO chat_messages (thread_id, role, content) VALUES (:tid, 'user', :q)"),
                         {"tid": thread_id, "q": f"question {n}"})
    assistant.will(RuntimeError("the model is down"), reply("The last answer."))

    failed = ask(api_client, plan, thread_id=thread_id).json()
    assert (failed["status"], failed["is_locked"], failed["messages_remaining"]) == ("error", False, 1)
    assert rows(app_database, "SELECT is_locked FROM chat_threads") == [(False,)]

    retried = ask(api_client, plan, thread_id=thread_id).json()
    assert (retried["status"], retried["is_locked"], retried["messages_remaining"]) == ("ok", True, 0)
    assert rows(app_database, "SELECT is_locked FROM chat_threads") == [(True,)]


def test_a_student_over_the_spending_cap_is_refused_before_anything_runs(
        api_client, app_database, signed_in_user, plan, assistant):
    with app_database.begin() as conn:
        conn.execute(text(
            "INSERT INTO user_ai_usage (user_id, usage_type, model, input_tokens, output_tokens, cost_usd)"
            " VALUES (:uid, 'chat', 'gemini-3.1-flash-lite', 0, 0, :cost)"), {"uid": signed_in_user,
                                                                             "cost": usage.MAX_AI_SPEND_USD})
    response = ask(api_client, plan)

    assert (response.status_code, response.json()["detail"]["error"]) == (429, "ai_spending_limit")
    assert assistant.prompts == []
    assert rows(app_database, "SELECT COUNT(*) FROM chat_threads") == [(0,)] and stored_messages(app_database) == []
    assert rows(app_database, "SELECT COUNT(*) FROM user_ai_usage") == [(1,)]


def test_a_turn_whose_usage_cannot_be_recorded_still_answers_with_its_thread(
        api_client, app_database, plan, assistant, monkeypatch):
    def database_gives_up(**_usage):
        raise OperationalError("INSERT INTO user_ai_usage ...", {}, pg_errors.QueryCanceled())

    monkeypatch.setattr(usage, "record_usage", database_gives_up)
    assistant.will(reply("Add TUT 101.", {"action": "add", "course_id": "CS 135", "section_id": 5758}))
    response = ask(api_client, plan)

    body = response.json()
    assert (response.status_code, body["status"], body["response"]) == (200, "ok", "Add TUT 101.")
    assert [card["section_id"] for card in body["proposed_changes"]] == [5758]
    assert rows(app_database, "SELECT id FROM chat_threads") == [(body["thread_id"],)]
    assert [role for _, role, _, _ in stored_messages(app_database)] == ["user", "assistant"]


def test_the_conversation_used_last_is_listed_first(api_client, app_database, signed_in_user, plan, assistant):
    def thread(title: str, last_used: str) -> int:
        with app_database.begin() as conn:
            return conn.execute(text(
                "INSERT INTO chat_threads (user_id, title, thread_type, schedule_id, created_at, updated_at)"
                " VALUES (:uid, :title, 'schedule_ai', :sid, :at, :at) RETURNING id"),
                {"uid": signed_in_user, "title": title, "sid": plan, "at": last_used}).scalar_one()

    older, newer = thread("older", "2026-11-01T10:00:00+00"), thread("newer", "2026-11-02T10:00:00+00")

    def listed() -> list[tuple[int, int]]:
        return [(t["id"], t["message_count"]) for t in api_client.get(f"/api/schedules/{plan}/ai-threads").json()]

    assert listed() == [(newer, 0), (older, 0)]
    assistant.will(reply("Sure."))
    ask(api_client, plan, thread_id=older)
    assert listed() == [(older, 2), (newer, 0)]


def test_another_students_conversation_cannot_be_continued(api_client, app_database, other_user, plan, assistant):
    with app_database.begin() as conn:
        theirs = conn.execute(text(
            "INSERT INTO chat_threads (user_id, title, thread_type, schedule_id) VALUES (:uid, 't', 'schedule_ai', :sid)"
            " RETURNING id"), {"uid": other_user, "sid": plan}).scalar_one()
    response = ask(api_client, plan, thread_id=theirs)
    assert (response.status_code, response.json()) == (404, {"detail": "AI thread not found"})
    assert assistant.prompts == [] and stored_messages(app_database) == []
