"""The schedule assistant's tools work on the schedule's term, not the default one (B-13).

POST /api/schedules/{id}/ai-assist runs the real agent.query on a scripted
model, and the real tools on the disposable database. Spring 2027 is made
active next to Winter 2027, the default (and the signed-in student's term),
and class 5757 is CS 135 LEC 001 in Winter and LEC 009 in Spring, so a tool
that searched the wrong term answers with the wrong section.
"""

import pytest
from langchain_core.messages import ToolMessage
from sqlalchemy import Engine, text

from coursematch.api import schedules
from coursematch.api.uw_api_pool import Deadline, UwResult, UwStatus
from coursematch.domain.terms import Term
from coursematch.rag import deadline, tools
from coursematch.rag.tools import RunTerm
from tests.fakes import ScriptedChatModel, reply, tool_call
from tests.schedules.seed import (
    ACTIVE_TERM,
    FINISHED_TERM,
    LATER_TERM,
    add_schedule,
    add_section,
)

WINTER_FOUND = "**Found 1 section(s) in Winter 2027 (1271):**\n- **CS 135 LEC 001** (section_id=5757)"
SPRING_FOUND = "**Found 1 section(s) in Spring 2027 (1275):**\n- **CS 135 LEC 009** (section_id=5757)"


@pytest.fixture
def two_active_terms(app_database: Engine) -> None:
    with app_database.begin() as conn:
        conn.execute(text("UPDATE supported_terms SET is_active = true WHERE term_code = :tc"), {"tc": LATER_TERM})
    add_section(app_database, "CS 135", 5757, "LEC 001", term=ACTIVE_TERM)
    add_section(app_database, "CS 135", 5757, "LEC 009", term=LATER_TERM)


def ask(api_client, schedule_id: int) -> dict:
    response = api_client.post(f"/api/schedules/{schedule_id}/ai-assist",
                               json={"message": "Which CS 135 sections are there?"})
    assert response.status_code == 200, response.text
    return response.json()


def tool_output(model: ScriptedChatModel) -> ToolMessage:
    """What the one tool call of the run answered, as the model was shown it."""
    shown = model.prompts[1][-1]
    assert isinstance(shown, ToolMessage)
    return shown


@pytest.mark.parametrize(("tool_args", "found"), [
    pytest.param({}, SPRING_FOUND, id="the-schedules-term-left-out"),
    pytest.param({"term": ACTIVE_TERM}, WINTER_FOUND, id="the-model-names-the-other-term"),
])
def test_a_tool_searches_the_schedules_term_unless_the_model_names_another(
        api_client, app_database, signed_in_user, two_active_terms, chat_model, tool_args, found):
    schedule_id = add_schedule(app_database, signed_in_user, term=LATER_TERM, name="Spring plan")
    model = chat_model(tool_call("sql_schedule_search", {"course_id": "CS 135", **tool_args}), reply("Here they are."))

    body = ask(api_client, schedule_id)

    assert (body["status"], body["response"]) == ("ok", "Here they are.")
    assert tool_output(model).content.startswith(found)


def test_a_term_the_assistant_does_not_name_is_refused_with_the_terms_it_does(
        api_client, app_database, signed_in_user, two_active_terms, chat_model):
    schedule_id = add_schedule(app_database, signed_in_user, term=LATER_TERM, name="Spring plan")
    model = chat_model(tool_call("sql_schedule_search", {"course_id": "CS 135", "term": FINISHED_TERM}),
                       reply("I can only look at Spring and Winter 2027."))

    ask(api_client, schedule_id)

    refusal = tool_output(model)
    assert refusal.status == "error"
    assert refusal.content == (
        "CourseMatch has no data for term '1261'. Terms it has: Spring 2027 (1275), Winter 2027 (1271). "
        "Leave `term` out to use the student's term, Spring 2027 (1275)."
    )


def no_uw(*args: object, **kwargs: object) -> UwResult:
    raise AssertionError("UW was asked about a term it must not be asked about")


def test_uw_is_asked_about_the_schedules_term_within_the_turns_deadline(
        api_client, app_database, signed_in_user, two_active_terms, chat_model, monkeypatch: pytest.MonkeyPatch):
    schedule_id = add_schedule(app_database, signed_in_user, term=LATER_TERM, name="Spring plan")
    asked: list[tuple[str, float]] = []

    def get_class_schedule(subject: str, catalog: str, term: str, *, deadline: Deadline) -> UwResult:
        asked.append((term, deadline.remaining()))
        return UwResult(UwStatus.NOT_FOUND)

    monkeypatch.setattr(tools, "get_class_schedule", get_class_schedule)
    monkeypatch.setattr(deadline, "AGENT_DEADLINE_SECONDS", 20.0)
    chat_model(tool_call("live_api_lookup", {"course_id": "CS 135"}), reply("UW lists no CS 135 classes."))

    assert ask(api_client, schedule_id)["status"] == "ok"

    [(term, seconds_left)] = asked
    assert term == LATER_TERM
    assert tools.DIRECT_CALL_SECONDS < seconds_left <= 20.0, "the turn's deadline, not a direct call's"


def test_a_finished_schedules_term_is_served_from_the_database_only(
        api_client, app_database, signed_in_user, two_active_terms, chat_model, monkeypatch: pytest.MonkeyPatch):
    schedule_id = add_schedule(app_database, signed_in_user, term=FINISHED_TERM, name="Old plan")
    monkeypatch.setattr(tools, "get_class_schedule", no_uw)
    model = chat_model(tool_call("live_api_lookup", {"course_id": "CS 135"}), reply("That term has finished."))

    ask(api_client, schedule_id)

    assert tool_output(model).content.startswith(
        "Winter 2026 (1261) is not an active term, so CourseMatch does not ask UW about it.")


# ── The context, from what the endpoint read ───────────────────────
CATALOGUE = (
    Term(code=ACTIVE_TERM, label="Winter 2027", is_active=True, is_default=True),
    Term(code=LATER_TERM, label="Spring 2027", is_active=True, is_default=False),
    Term(code=FINISHED_TERM, label="Winter 2026", is_active=False, is_default=False),
)
WINTER = RunTerm(ACTIVE_TERM, "Winter 2027", active=True)
SPRING = RunTerm(LATER_TERM, "Spring 2027", active=True)


@pytest.mark.parametrize(("term_code", "known", "expected_term", "expected_terms"), [
    pytest.param(LATER_TERM, CATALOGUE, SPRING, (SPRING, WINTER), id="active"),
    pytest.param(FINISHED_TERM, CATALOGUE, RunTerm(FINISHED_TERM, "Winter 2026", active=False),
                 (RunTerm(FINISHED_TERM, "Winter 2026", active=False), WINTER, SPRING), id="finished"),
    pytest.param("1279", CATALOGUE, RunTerm("1279", "Fall 2027", active=False),
                 (RunTerm("1279", "Fall 2027", active=False), WINTER, SPRING), id="not-in-the-catalogue"),
    pytest.param(LATER_TERM, (), RunTerm(LATER_TERM, "Spring 2027", active=False),
                 (RunTerm(LATER_TERM, "Spring 2027", active=False),), id="catalogue-unreadable"),
])
def test_the_context_holds_the_schedules_term_first_then_the_other_active_terms(
        term_code, known, expected_term, expected_terms):
    context = schedules._agent_context(term_code, known, started_at=100.0)

    assert (context.term, context.terms) == (expected_term, expected_terms)
    assert context.deadline == Deadline(100.0 + deadline.AGENT_DEADLINE_SECONDS)
