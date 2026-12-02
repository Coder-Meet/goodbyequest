"""POST /api/chat/message on the disposable database, with the agent scripted.

B-45: the request's connection is back in the pool while the agent runs, and
nothing is written before it answers. B-16: one deadline, and a run that
outlives it changes nothing. B-17, B-40: a turn that timed out, failed, came
back empty or ran out of steps says so in `status`, is stored as such, is
never shown to the agent again and costs no message of the allowance. B-53:
no exception text reaches the student. B-13: the agent is told an active term
the student chose. B-38: every model that answered is charged at its price,
one turn at a time per student.
"""

import threading
import time

import pytest
from langchain_core.messages import AIMessage, HumanMessage, SystemMessage
from langgraph.errors import GraphRecursionError
from sqlalchemy import text

from coursematch.api import chat, usage
from coursematch.api import terms as terms_api
from coursematch.config.settings import settings
from coursematch.domain.terms import clear_term_cache
from coursematch.rag import deadline
from tests.app_harness import add_user
from tests.chat.scripted_agent import LONG, Reports, calls, finished, reply, tool_result
from tests.chat.seed import (
    ACTIVE_TERM,
    FINISHED_TERM,
    LATER_TERM,
    add_spend,
    add_thread,
    make_active,
    rows,
    stored_messages,
    usage_rows,
)


def ask(api_client, message: str = "Which CS 135 lecture has room?", thread_id: int | None = None, **extra):
    body = {"message": message, **({"thread_id": thread_id} if thread_id else {}), **extra}
    return api_client.post("/api/chat/message", json=body)


def wait_until_no_runs() -> bool:
    give_up = time.monotonic() + LONG
    while deadline.running_agent_runs() and time.monotonic() < give_up:
        time.sleep(0.01)
    return deadline.running_agent_runs() == 0


# ── An answered turn ───────────────────────────────────────────────

def test_an_answer_is_stored_with_its_status_only_once_the_agent_has_answered(
        api_client, app_database, signed_in_user, agent):
    agent.will(finished(reply("CS 135 LEC 001 has 80 seats left.", input_tokens=1_200, output_tokens=60)))

    response = ask(api_client)

    assert response.status_code == 200
    body = response.json()
    assert (body["status"], body["term"], body["ai_response"]) == ("ok", ACTIVE_TERM, "CS 135 LEC 001 has 80 seats left.")
    assert agent.connections_held == [0], "the request's pooled connection went back while the agent ran"
    assert agent.rows_while_running == [(0, 0)], "no thread and no message existed before the agent answered"
    thread_id = body["thread_id"]
    assert stored_messages(app_database) == [
        (thread_id, "user", "Which CS 135 lecture has room?", "ok"),
        (thread_id, "assistant", "CS 135 LEC 001 has 80 seats left.", "ok"),
    ]
    (asked_at, _), (answered_at, reply_id) = rows(app_database, "SELECT created_at, id FROM chat_messages ORDER BY id")
    assert asked_at < answered_at and body["message_id"] == reply_id
    assert rows(app_database, "SELECT title FROM chat_threads") == [("Which CS 135 lecture has room?",)]
    assert usage_rows(app_database) == [
        ("gemini-3.1-flash-lite", 1_200, 60, pytest.approx(1_200 * 0.25e-6 + 60 * 1.50e-6), thread_id),
    ]
    assert (body["model"], body["messages_remaining"], body["is_locked"]) == ("gemini-3.1-flash-lite", 14, False)


def test_each_model_that_answered_is_charged_at_its_own_price(api_client, app_database, signed_in_user, agent):
    asked_for_lookup = AIMessage(
        content="", tool_calls=[{"name": "sql_course_lookup", "args": {"course_code": "CS 135"}, "id": "c1",
                                 "type": "tool_call"}],
        usage_metadata={"input_tokens": 2_000, "output_tokens": 30, "total_tokens": 2_030},
        response_metadata={"model_name": "gemini-3.1-flash-lite"},
    )
    agent.will(finished(
        asked_for_lookup,
        tool_result("sql_course_lookup", "CS 135: Designing Functional Programs", "c1"),
        reply("CS 135 is the first course.", input_tokens=2_500, output_tokens=100, reasoning=400,
              model="gemini-2.5-flash"),  # the fallback answered the second call
    ))

    body = ask(api_client).json()

    assert usage_rows(app_database) == [
        ("gemini-3.1-flash-lite", 2_000, 30, pytest.approx(2_000 * 0.25e-6 + 30 * 1.50e-6), body["thread_id"]),
        ("gemini-2.5-flash", 2_500, 500, pytest.approx(2_500 * 0.30e-6 + 500 * 2.50e-6), body["thread_id"]),
    ]
    assert body["model"] == "gemini-2.5-flash"


def test_a_failed_run_is_charged_for_the_model_calls_it_made(
        api_client, app_database, signed_in_user, chat_model, monkeypatch):
    """The real graph: its first call is metered; the second fails. The row is that call, not an estimate."""
    from coursematch.rag import agent as rag_agent
    from coursematch.rag import tools

    first_call = AIMessage(
        content="", tool_calls=[{"name": "get_walking_time", "args": {"from_building": "MC", "to_building": "DC"},
                                 "id": "w1", "type": "tool_call"}],
        usage_metadata={"input_tokens": 3_000, "output_tokens": 20, "total_tokens": 3_020},
        response_metadata={"model_name": "gemini-3.1-flash-lite"},
    )
    chat_model(first_call)  # only one reply: the second model call fails
    monkeypatch.setattr(tools.get_walking_time, "func", lambda *args, **kwargs: "4 minutes")
    monkeypatch.setattr(chat, "_agent", rag_agent.build_agent())

    body = ask(api_client, "How far is MC from DC?").json()

    assert (body["status"], body["ai_response"]) == ("error", chat.ERROR_REPLY)
    assert usage_rows(app_database) == [
        ("gemini-3.1-flash-lite", 3_000, 20, pytest.approx(3_000 * 0.25e-6 + 20 * 1.50e-6), body["thread_id"]),
    ]


def test_a_run_that_times_out_is_charged_for_the_model_calls_it_made(
        api_client, app_database, signed_in_user, agent, gates, short_deadline):
    release, wait = gates.held(finished(reply("A late answer nobody waits for.")))
    agent.will(Reports((reply("", input_tokens=3_000, output_tokens=20),), then=wait))

    body = ask(api_client, "Plan my winter term").json()

    assert (body["status"], body["ai_response"]) == ("timeout", deadline.AGENT_TIMEOUT_MESSAGE)
    charged = [("gemini-3.1-flash-lite", 3_000, 20, pytest.approx(3_000 * 0.25e-6 + 20 * 1.50e-6), body["thread_id"])]
    assert usage_rows(app_database) == charged, "the call the meter counted, not the estimate"
    release.set()
    assert wait_until_no_runs()
    assert usage_rows(app_database) == charged


def test_model_calls_that_report_no_tokens_are_charged_the_estimate(api_client, app_database, signed_in_user, agent):
    no_usage = AIMessage(content="", response_metadata={"model_name": "gemini-2.5-flash"})
    agent.will(Reports((no_usage,), then=RuntimeError("boom")))

    body = ask(api_client).json()

    question_tokens, answer_tokens = len("Which CS 135 lecture has room?") // 4, len(chat.ERROR_REPLY) // 4
    assert usage_rows(app_database) == [
        ("gemini-2.5-flash", question_tokens, answer_tokens,
         pytest.approx(usage.calculate_cost(question_tokens, answer_tokens, "gemini-2.5-flash")), body["thread_id"]),
    ], "a call the meter saw without tokens still costs the turn its estimate, at that model's price"


@pytest.mark.parametrize("conversation", ["new", "continued"])
def test_usage_is_recorded_when_storing_the_turn_fails(
        api_client, app_database, signed_in_user, agent, monkeypatch, conversation):
    thread_id = add_thread(app_database, signed_in_user, [("What is CS 135?", "A course.", "ok")]) \
        if conversation == "continued" else None
    agent.will(finished(reply("CS 135 LEC 001 has room.", input_tokens=700, output_tokens=9)))

    def insert_fails(*args, **kwargs):
        raise RuntimeError("the insert failed")

    monkeypatch.setattr(chat, "_store_turn", insert_fails)

    with pytest.raises(RuntimeError, match="the insert failed"):
        ask(api_client, thread_id=thread_id)

    assert usage_rows(app_database) == [
        ("gemini-3.1-flash-lite", 700, 9, pytest.approx(700 * 0.25e-6 + 9 * 1.50e-6), thread_id),
    ], "the model was paid for, so the turn is charged although it was not stored"


# ── Turns that did not end in an answer ────────────────────────────

def test_a_timeout_is_answered_stored_as_failed_and_a_late_run_changes_nothing(
        api_client, app_database, signed_in_user, agent, gates, short_deadline):
    release, wait = gates.held(finished(reply("A late answer about CS 136 nobody waits for.")))
    agent.will(wait)

    started = time.monotonic()
    response = ask(api_client, "Plan my winter term")
    elapsed = time.monotonic() - started

    body = response.json()
    assert response.status_code == 200 and short_deadline <= elapsed < short_deadline + 2.0
    assert (body["status"], body["ai_response"]) == ("timeout", deadline.AGENT_TIMEOUT_MESSAGE)
    assert (body["messages_remaining"], body["is_locked"]) == (15, False), "a timeout costs no message"
    thread_id = body["thread_id"]
    stored = [(thread_id, "user", "Plan my winter term", "timeout"),
              (thread_id, "assistant", deadline.AGENT_TIMEOUT_MESSAGE, "timeout")]
    assert stored_messages(app_database) == stored
    estimate = [(settings.llm_fast, len("Plan my winter term") // 4, len(deadline.AGENT_TIMEOUT_MESSAGE) // 4,
                 pytest.approx(usage.calculate_cost(len("Plan my winter term") // 4,
                                                    len(deadline.AGENT_TIMEOUT_MESSAGE) // 4)), thread_id)]
    assert usage_rows(app_database) == estimate, "a run nobody reported is charged an estimate, never nothing"

    release.set()
    assert wait_until_no_runs()
    assert stored_messages(app_database) == stored and usage_rows(app_database) == estimate


@pytest.mark.parametrize(("error", "status", "answer"), [
    (RuntimeError("could not connect to server at 10.1.2.3:5432; SELECT * FROM app_users"), "error", chat.ERROR_REPLY),
    (RuntimeError("429 RESOURCE_EXHAUSTED: quota for 10.1.2.3"), "error", chat.BUSY_REPLY),
    (RuntimeError("403 PERMISSION_DENIED on projects/10.1.2.3"), "error", chat.ACCESS_REPLY),
    (RuntimeError("504 Deadline Exceeded talking to 10.1.2.3"), "timeout", deadline.AGENT_TIMEOUT_MESSAGE),
])
def test_an_agent_failure_is_answered_without_its_error_text(
        api_client, app_database, signed_in_user, agent, error, status, answer):
    agent.will(error)

    response = ask(api_client)

    assert response.status_code == 200
    assert (response.json()["status"], response.json()["ai_response"]) == (status, answer)
    assert "10.1.2.3" not in response.text
    assert [content for _, _, content, _ in stored_messages(app_database)] == ["Which CS 135 lecture has room?", answer]


@pytest.mark.parametrize("result", [{"messages": ["not a message"]}, ["not", "a", "state"]])
def test_a_result_the_endpoint_cannot_read_is_a_stored_failure_not_a_500(
        api_client, app_database, signed_in_user, agent, result):
    agent.will(result)

    response = ask(api_client)

    assert response.status_code == 200
    assert (response.json()["status"], response.json()["ai_response"]) == ("error", chat.ERROR_REPLY)
    assert [status for _, _, _, status in stored_messages(app_database)] == ["error", "error"]
    assert len(usage_rows(app_database)) == 1, "the run was paid for"


@pytest.mark.parametrize("outcome", [
    pytest.param(finished(calls("sql_course_lookup", {"course_code": "CS 135"}, "c1"),
                          tool_result("sql_course_lookup", "CS 135: Designing Functional Programs", "c1"),
                          reply(chat.PREBUILT_STEP_LIMIT_TEXT)), id="langgraph-stock-sentence"),
    pytest.param(GraphRecursionError("Recursion limit of 12 reached without hitting a stop condition."),
                 id="recursion-error"),
])
def test_running_out_of_steps_is_reported_not_passed_off_as_an_answer(
        api_client, app_database, signed_in_user, agent, outcome):
    agent.will(outcome)

    body = ask(api_client).json()

    assert (body["status"], body["ai_response"]) == ("step_limit", chat.STEP_LIMIT_REPLY)
    assert body["messages_remaining"] == 15
    assert [status for _, _, _, status in stored_messages(app_database)] == ["step_limit", "step_limit"]
    assert chat.PREBUILT_STEP_LIMIT_TEXT not in [content for _, _, content, _ in stored_messages(app_database)]


def test_an_answer_written_at_the_step_limit_is_shown_and_costs_no_message(
        api_client, app_database, signed_in_user, agent):
    forced = "From the lookups so far: CS 135 has room. I could not check CS 136."
    agent.will(finished(reply(forced), step_limited=True))

    body = ask(api_client).json()

    assert (body["status"], body["ai_response"], body["messages_remaining"]) == ("step_limit", forced, 15)
    assert stored_messages(app_database)[1][2:] == (forced, "step_limit")


@pytest.mark.parametrize("final", [
    pytest.param(reply(""), id="empty"),
    pytest.param(reply("   \n"), id="blank"),
    pytest.param(AIMessage(content=[{"type": "thinking", "thinking": "Let me think about CS 135."}]), id="thinking-only"),
])
def test_an_empty_answer_is_a_failure(api_client, app_database, signed_in_user, agent, final):
    agent.will(finished(final))

    body = ask(api_client).json()

    assert (body["status"], body["ai_response"], body["messages_remaining"]) == ("error", chat.EMPTY_REPLY, 15)


def test_an_agent_that_is_not_built_yet_is_said_and_nothing_is_stored_or_charged(
        api_client, app_database, signed_in_user, monkeypatch):
    monkeypatch.setattr(chat, "_agent", None)

    body = ask(api_client, thread_id=41).json()

    assert (body["status"], body["model"], body["thread_id"], body["message_id"]) == ("not_ready", "warming-up", 41, 0)
    assert stored_messages(app_database) == [] and usage_rows(app_database) == []
    assert chat.agent_ready() is False


# ── History and the allowance ──────────────────────────────────────

def test_failed_turns_are_never_shown_to_the_agent_again(api_client, app_database, signed_in_user, agent):
    thread_id = add_thread(app_database, signed_in_user, [
        ("What is CS 135?", "An introduction to programming.", "ok"),
        ("And CS 136?", chat.ERROR_REPLY, "error"),
        ("Is MATH 135 hard?", chat.STEP_LIMIT_REPLY, "step_limit"),
        ("Who teaches CS 136?", "Professor Example.", "ok"),
        ("And in spring?", deadline.AGENT_TIMEOUT_MESSAGE, "timeout"),
    ])
    agent.will(finished(reply("You are welcome.")))

    ask(api_client, "Thanks!", thread_id=thread_id)

    (context, *history, question) = agent.runs[0]
    assert isinstance(context, SystemMessage) and isinstance(question, HumanMessage)
    assert [(type(m).__name__, m.content) for m in history] == [
        ("HumanMessage", "What is CS 135?"), ("AIMessage", "An introduction to programming."),
        ("HumanMessage", "Who teaches CS 136?"), ("AIMessage", "Professor Example."),
    ]
    assert "Thanks!" in question.content


def test_the_agent_is_shown_only_the_latest_answered_messages(api_client, app_database, signed_in_user, agent):
    thread_id = add_thread(app_database, signed_in_user, [(f"Question {n}", f"Answer {n}", "ok") for n in range(10)])
    agent.will(finished(reply("Noted.")))

    ask(api_client, "One more", thread_id=thread_id)

    (_, *history, _) = agent.runs[0]
    assert usage.MAX_CONTEXT_MESSAGES == 8
    assert [m.content for m in history] == [text for n in range(6, 10) for text in (f"Question {n}", f"Answer {n}")]


def test_only_answered_questions_use_the_allowance(api_client, app_database, signed_in_user, agent):
    answered = [(f"Question {n}", f"Answer {n}", "ok") for n in range(14)]
    thread_id = add_thread(app_database, signed_in_user, [*answered, *[("Lost", chat.ERROR_REPLY, "error")] * 3])
    agent.will(RuntimeError("boom"), finished(reply("The fifteenth answer.")))

    failed = ask(api_client, thread_id=thread_id).json()
    last = ask(api_client, thread_id=thread_id).json()
    refused = ask(api_client, thread_id=thread_id)

    assert (failed["status"], failed["messages_remaining"], failed["is_locked"]) == ("error", 1, False)
    assert (last["status"], last["messages_remaining"], last["is_locked"]) == ("ok", 0, True)
    assert refused.status_code == 429 and refused.json()["detail"]["error"] == "thread_locked"
    assert len(agent.runs) == 2
    assert rows(app_database, "SELECT is_locked FROM chat_threads") == [(True,)]


def test_a_conversation_with_its_allowance_used_is_refused_before_the_agent_runs(
        api_client, app_database, signed_in_user, agent):
    thread_id = add_thread(app_database, signed_in_user, [(f"Q{n}", f"A{n}", "ok") for n in range(15)])

    response = ask(api_client, thread_id=thread_id)

    assert response.status_code == 429 and response.json()["detail"]["error"] == "thread_message_limit"
    assert agent.runs == []


@pytest.mark.parametrize("owner_and_type", ["another student's chat", "my schedule assistant thread"])
def test_only_the_students_own_chat_conversation_can_be_continued(
        api_client, app_database, signed_in_user, agent, owner_and_type):
    if owner_and_type == "another student's chat":
        owner = add_user(app_database, clerk_id="user_test_other", email="other@example.com")
        thread_id = add_thread(app_database, owner, [("Mine", "Yours", "ok")])
    else:
        thread_id = add_thread(app_database, signed_in_user, [("Add CS 135", "Done", "ok")], thread_type="schedule_ai")

    response = ask(api_client, thread_id=thread_id)

    assert response.status_code == 404 and agent.runs == []
    agent.will(finished(reply("A new conversation.")))
    assert ask(api_client).status_code == 200, "a refused request does not keep the student's turn"


# ── Limits on spending and parallel turns ──────────────────────────

def test_a_student_over_the_spending_cap_is_refused_before_the_agent_runs(
        api_client, app_database, signed_in_user, agent):
    add_spend(app_database, signed_in_user, usage.MAX_AI_SPEND_USD)

    response = ask(api_client)

    assert response.status_code == 429 and response.json()["detail"]["error"] == "ai_spending_limit"
    assert agent.runs == [] and stored_messages(app_database) == []


def test_a_second_question_while_the_first_is_being_answered_is_refused(
        api_client, app_database, signed_in_user, agent, gates):
    release, wait = gates.held(finished(reply("The first answer.")))
    agent.will(wait)
    first: dict[str, object] = {}
    asking = threading.Thread(target=lambda: first.update(response=ask(api_client, "First question")))
    asking.start()
    assert agent.started.wait(LONG)

    second = ask(api_client, "Second question")
    release.set()
    asking.join(LONG)

    assert second.status_code == 429 and second.json()["detail"] == usage.TURN_IN_PROGRESS_DETAIL
    assert first["response"].status_code == 200 and len(agent.runs) == 1
    agent.will(finished(reply("The third answer.")))
    assert ask(api_client, "Third question").status_code == 200, "once answered, the student can ask again"


# ── The term ───────────────────────────────────────────────────────

@pytest.mark.parametrize(("on_screen", "saved", "expected"), [
    (None, None, ACTIVE_TERM),                 # nothing chosen: the default term
    (LATER_TERM, None, LATER_TERM),            # the term the student is looking at, active
    (None, LATER_TERM, LATER_TERM),            # the saved term, active
    (FINISHED_TERM, LATER_TERM, ACTIVE_TERM),  # a finished term on screen: the default, not last year's sections
    ("9999", None, ACTIVE_TERM),               # not a term the app has
])
def test_the_agent_is_told_an_active_term_the_student_chose(
        api_client, app_database, signed_in_user, agent, on_screen, saved, expected):
    make_active(app_database, LATER_TERM)
    with app_database.begin() as conn:
        conn.execute(text("UPDATE app_users SET selected_term = :term WHERE id = :uid"),
                     {"term": saved, "uid": signed_in_user})
    agent.will(finished(reply("Here you go.")))

    body = ask(api_client, **({"selected_term": on_screen} if on_screen else {})).json()

    assert body["term"] == expected
    context = agent.runs[0][0]
    assert isinstance(context, SystemMessage)
    assert f"(code: {expected})" in context.content and f'term="{expected}"' in context.content
    other = "Spring 2027 (1275)" if expected == ACTIVE_TERM else "Winter 2027 (1271)"
    assert f"Other terms CourseMatch has: {other}." in context.content, "the other active term is named"


@pytest.mark.parametrize("on_screen", [None, "9999", FINISHED_TERM])
def test_after_a_rollover_the_fallback_is_the_default_term_not_the_first_listed(
        api_client, app_database, signed_in_user, agent, on_screen):
    with app_database.begin() as conn:
        conn.execute(text("UPDATE supported_terms SET is_active = true, sort_order = 0 WHERE term_code = :tc"),
                     {"tc": LATER_TERM})
        conn.execute(text("UPDATE app_users SET selected_term = NULL WHERE id = :uid"), {"uid": signed_in_user})
    clear_term_cache()
    assert [term.term_code for term in terms_api._get_active_terms()] == [LATER_TERM, ACTIVE_TERM]
    agent.will(finished(reply("Here you go.")))

    body = ask(api_client, **({"selected_term": on_screen} if on_screen else {})).json()

    assert body["term"] == ACTIVE_TERM
    context = agent.runs[0][0].content
    assert "(code: 1271)" in context and "Other terms CourseMatch has: Spring 2027 (1275)." in context
