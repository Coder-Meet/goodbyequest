"""A chat turn's tools work on the student's term, not the default one (B-13).

POST /api/chat/message runs the real graph on a scripted model, and the real
tools on the disposable database. Spring 2027 is made active next to Winter
2027, the default, and class 5757 is CS 135 LEC 001 in Winter and LEC 009 in
Spring, so a tool that searched the wrong term answers with the wrong section.
"""

from collections.abc import Callable

import pytest
from langchain_core.messages import BaseMessage, ToolMessage
from sqlalchemy import Engine

from coursematch.api import chat
from coursematch.api.uw_api_pool import Deadline, UwResult, UwStatus
from coursematch.rag import deadline, tools
from coursematch.rag.tools import RunTerm
from tests.chat.seed import (
    ACTIVE_TERM,
    FINISHED_TERM,
    LATER_TERM,
    add_section,
    make_active,
)
from tests.fakes import ScriptedChatModel, reply, tool_call

WINTER_FOUND = "**Found 1 section(s) in Winter 2027 (1271):**\n- **CS 135 LEC 001** (section_id=5757)"
SPRING_FOUND = "**Found 1 section(s) in Spring 2027 (1275):**\n- **CS 135 LEC 009** (section_id=5757)"


@pytest.fixture
def two_active_terms(app_database: Engine) -> None:
    make_active(app_database, LATER_TERM)
    add_section(app_database, "CS 135", 5757, "LEC 001", term=ACTIVE_TERM)
    add_section(app_database, "CS 135", 5757, "LEC 009", term=LATER_TERM)


@pytest.fixture
def real_agent(api_client, chat_model, monkeypatch: pytest.MonkeyPatch) -> Callable[..., ScriptedChatModel]:
    """Chat serves the real graph on a model that answers with the given replies; returns that model.

    It replaces the stand-in agent `api_client` registers, so it comes after `api_client`.
    """
    from coursematch.rag import agent

    def script(*replies: BaseMessage) -> ScriptedChatModel:
        model = chat_model(*replies)
        monkeypatch.setattr(chat, "_agent", agent.build_agent())
        return model

    return script


def ask(api_client, selected_term: str | None) -> dict:
    body = {"message": "Which CS 135 sections are there?", **({"selected_term": selected_term} if selected_term else {})}
    response = api_client.post("/api/chat/message", json=body)
    assert response.status_code == 200, response.text
    return response.json()


@pytest.mark.parametrize(("selected_term", "tool_args", "term", "found"), [
    pytest.param(LATER_TERM, {}, LATER_TERM, SPRING_FOUND, id="the-students-term-left-out"),
    pytest.param(None, {}, ACTIVE_TERM, WINTER_FOUND, id="nothing-chosen-the-default"),
    pytest.param(LATER_TERM, {"term": ACTIVE_TERM}, LATER_TERM, WINTER_FOUND, id="the-model-names-the-other-term"),
])
def test_a_tool_searches_the_term_the_student_chose_unless_the_model_names_another(
        api_client, signed_in_user, two_active_terms, real_agent, selected_term, tool_args, term, found):
    real_agent(tool_call("sql_schedule_search", {"course_id": "CS 135", **tool_args}), reply("Here they are."))

    body = ask(api_client, selected_term)

    assert (body["status"], body["term"], body["ai_response"]) == ("ok", term, "Here they are.")
    [lookup] = body["tool_calls"]
    assert lookup["status"] == "complete" and lookup["snippet"].startswith(found)


def test_a_term_chat_does_not_name_is_refused_with_the_terms_it_does(
        api_client, signed_in_user, two_active_terms, real_agent):
    model = real_agent(tool_call("sql_schedule_search", {"course_id": "CS 135", "term": FINISHED_TERM}),
                       reply("I can only look at Spring and Winter 2027."))

    body = ask(api_client, LATER_TERM)

    assert body["tool_calls"] == [{"tool_name": "sql_schedule_search", "status": "error", "snippet": None}]
    refusal = model.prompts[1][-1]
    assert isinstance(refusal, ToolMessage)
    assert refusal.content == (
        "CourseMatch has no data for term '1261'. Terms it has: Spring 2027 (1275), Winter 2027 (1271). "
        "Leave `term` out to use the student's term, Spring 2027 (1275)."
    )


def test_uw_is_asked_about_the_students_term_within_the_turns_deadline(
        api_client, signed_in_user, two_active_terms, real_agent, monkeypatch: pytest.MonkeyPatch):
    asked: list[tuple[str, float]] = []

    def get_class_schedule(subject: str, catalog: str, term: str, *, deadline: Deadline) -> UwResult:
        asked.append((term, deadline.remaining()))
        return UwResult(UwStatus.NOT_FOUND)

    monkeypatch.setattr(tools, "get_class_schedule", get_class_schedule)
    monkeypatch.setattr(deadline, "AGENT_DEADLINE_SECONDS", 20.0)
    real_agent(tool_call("live_api_lookup", {"course_id": "CS 135"}), reply("UW lists no CS 135 classes."))

    body = ask(api_client, LATER_TERM)

    assert body["status"] == "ok"
    [(term, seconds_left)] = asked
    assert term == LATER_TERM
    assert tools.DIRECT_CALL_SECONDS < seconds_left <= 20.0, "the turn's deadline, not a direct call's"


def test_the_context_holds_the_students_term_first_then_the_other_active_terms():
    term = chat._ChatTerm(code=LATER_TERM, label="Spring 2027", others=((ACTIVE_TERM, "Winter 2027"),))

    context = chat._agent_context(term, started_at=100.0)

    spring, winter = RunTerm(LATER_TERM, "Spring 2027", active=True), RunTerm(ACTIVE_TERM, "Winter 2027", active=True)
    assert (context.term, context.terms) == (spring, (spring, winter))
    assert context.deadline == Deadline(100.0 + deadline.AGENT_DEADLINE_SECONDS)
    assert "Other terms CourseMatch has: Winter 2027 (1271)." in chat._term_message(term)
