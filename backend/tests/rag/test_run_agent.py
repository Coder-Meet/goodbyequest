"""run_agent and the graph, driven by a scripted chat model through the real tools. No Vertex call.

Covers: a raising tool does not end the reply (B-15); the tool budget ends in a
forced answer, never LangGraph's stock sentence (B-40); the deadline (B-16);
the term reaches the tools from the server, is named in their results, and the
model can only switch to a term that exists (B-13); failures are reported in the
result, with every model call counted (B-17, B-38 agent half).
"""

import logging
import threading
import time
from typing import Any

import pytest
from google.api_core import exceptions as google_errors
from langchain_core.language_models.chat_models import BaseChatModel
from langchain_core.messages import (
    AIMessage,
    BaseMessage,
    HumanMessage,
    SystemMessage,
    ToolMessage,
)
from langchain_core.outputs import ChatResult
from sqlalchemy.exc import OperationalError

from coursematch.api import chat
from coursematch.domain.terms import UnknownTerm
from coursematch.rag import agent, deadline, tools
from coursematch.rag.prompts import FINAL_ANSWER_INSTRUCTION, TOOL_ROUNDS
from tests.fakes import reply, tool_call

WALK = {"from_building": "MC", "to_building": "DC"}


def answered(text: str, model: str, tokens_in: int, tokens_out: int) -> AIMessage:
    """A scripted answer that carries usage the way Vertex reports it."""
    return AIMessage(content=text, response_metadata={"model_name": model},
                     usage_metadata={"input_tokens": tokens_in, "output_tokens": tokens_out,
                                     "total_tokens": tokens_in + tokens_out})


def walk_call(call_id: str) -> AIMessage:
    return tool_call("get_walking_time", WALK, call_id=call_id)


@pytest.fixture
def quick_walks(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    walks: list[dict[str, Any]] = []
    monkeypatch.setattr(tools.get_walking_time, "func", lambda **kwargs: walks.append(kwargs) or "4 minutes")
    return walks


def run(question: str = "How far is MC from DC?", **kwargs: Any) -> agent.AgentResult:
    return agent.run_agent([("user", question)], **{"term": "1271", "deadline_s": 10.0, **kwargs})


# ── One failing tool ───────────────────────────────────────────────
def test_a_raising_tool_does_not_end_the_reply(chat_model, known_terms, monkeypatch):
    def broken(**kwargs: Any) -> str:
        raise ConnectionError("could not reach ep-secret-host.neon.tech")

    monkeypatch.setattr(tools.get_walking_time, "func", broken)
    chat_model(walk_call("c1"), reply("I could not check the walk right now."))

    result = run()

    assert result.status == "ok" and result.text == "I could not check the walk right now."
    [call] = result.tool_calls
    assert call["name"] == "get_walking_time" and call["status"] == "error"
    assert call["output"] == agent.TOOL_ERROR_MESSAGE and "neon" not in call["output"]


def test_a_failed_offering_history_lookup_reaches_the_student_only_as_a_failed_lookup(chat_model, monkeypatch, caplog):
    """The tool raises; the tool node gives the model the fixed TOOL_ERROR_MESSAGE, and the chat response
    lists the lookup as failed with no snippet, so the exception stays in the log."""
    class Unreachable:
        def connect(self) -> None:
            raise ConnectionError("could not reach ep-secret-host.neon.tech")

    monkeypatch.setattr(tools, "engine", Unreachable())
    model = chat_model(tool_call("course_offering_pattern", {"course_id": "CS 135"}, call_id="o1"),
                       reply("I could not check how often CS 135 runs."))
    messages = [SystemMessage(content="[TERM CONTEXT] ..."), HumanMessage(content="How often is CS 135 offered?")]

    with caplog.at_level(logging.ERROR, logger=agent.log.name):
        turn = chat._run_turn(agent.build_agent(), messages, started_at=time.monotonic())

    assert (turn.status, turn.answer) == ("ok", "I could not check how often CS 135 runs.")
    assert [call.model_dump() for call in turn.tool_calls] == [
        {"tool_name": "course_offering_pattern", "status": "error", "snippet": None}]
    [answered_to_model] = [m for m in model.prompts[-1] if isinstance(m, ToolMessage)]
    assert (answered_to_model.status, answered_to_model.content) == ("error", agent.TOOL_ERROR_MESSAGE)
    [logged] = [record for record in caplog.records if record.exc_info]
    assert "ep-secret-host.neon.tech" in str(logged.exc_info[1]), "the exception is kept in the log"


# ── The tool budget ────────────────────────────────────────────────
def test_an_endless_tool_loop_ends_in_a_forced_final_answer(chat_model, known_terms, quick_walks):
    endless = [walk_call(f"c{i}") for i in range(TOOL_ROUNDS + 1)]
    model = chat_model(*endless, reply("From five walks: about 4 minutes. I could not check the rest."))

    result = run()

    assert result.status == "step_limit"
    assert result.text == "From five walks: about 4 minutes. I could not check the rest."
    assert "need more steps" not in result.text
    assert len(quick_walks) == TOOL_ROUNDS, "the call that asked past the budget never ran"
    assert [c["id"] for c in result.tool_calls] == [f"c{i}" for i in range(TOOL_ROUNDS)]
    assert len(model.prompts) == TOOL_ROUNDS + 2
    final_prompt = model.prompts[-1]
    assert isinstance(final_prompt[-1], HumanMessage) and final_prompt[-1].content == FINAL_ANSWER_INSTRUCTION
    assert isinstance(final_prompt[-2], ToolMessage), "the forced answer sees every tool result gathered"


def test_every_call_offers_all_tools_and_the_forced_answer_offers_none(binding_chat_model, known_terms, quick_walks):
    every_tool = [tool.name for tool in tools.ALL_TOOLS]
    model = binding_chat_model(*[walk_call(f"c{i}") for i in range(TOOL_ROUNDS + 1)], reply("About 4 minutes."))

    result = run()

    assert result.status == "step_limit" and len(every_tool) == 31
    *agent_calls, forced = model.bindings
    assert agent_calls == [{"tools": every_tool}] * (TOOL_ROUNDS + 1)
    # Without tool_choice="none" Gemini may answer with only a function call, which the graph drops: no answer.
    assert forced == {"tools": every_tool, "tool_choice": "none"}
    assert model.prompts[-1][-1].content == FINAL_ANSWER_INSTRUCTION


def test_the_last_round_within_the_budget_still_runs(chat_model, known_terms, quick_walks):
    chat_model(*[walk_call(f"c{i}") for i in range(TOOL_ROUNDS)], reply("About 4 minutes."))
    result = run()
    assert result.status == "ok" and len(quick_walks) == TOOL_ROUNDS


def test_a_forced_answer_that_asks_for_tools_again_runs_none(chat_model, known_terms, quick_walks):
    chat_model(*[walk_call(f"c{i}") for i in range(TOOL_ROUNDS + 2)])
    result = run()
    assert result.status == "error" and result.error_kind == "empty_reply" and result.text == ""
    assert len(quick_walks) == TOOL_ROUNDS


def test_the_graph_keeps_its_step_backstop_above_the_budget():
    assert agent.RECURSION_LIMIT == 2 * TOOL_ROUNDS + 2 == 12


def test_an_unreadable_term_table_is_reported_not_raised(chat_model, monkeypatch):
    def unreadable() -> None:
        raise OperationalError("SELECT ... FROM supported_terms", {}, ConnectionError("server closed the connection"))

    monkeypatch.setattr(agent, "all_terms", unreadable)
    model = chat_model()
    result = run()
    assert (result.status, result.error_kind, result.term, result.text) == ("error", "internal", "1271", "")
    assert result.usage["model_calls"] == 0 and model.prompts == []


# ── The deadline ───────────────────────────────────────────────────
def test_a_run_past_its_deadline_times_out_and_counts_what_was_spent(chat_model, known_terms, monkeypatch):
    gate = threading.Event()
    monkeypatch.setattr(tools.get_walking_time, "func", lambda **kwargs: gate.wait(30) and "4 minutes")
    chat_model(answered("", "gemini-3.1-flash-lite", 900, 20).model_copy(update={"tool_calls": walk_call("c1").tool_calls}),
               reply("never sent"))
    started = time.monotonic()
    try:
        result = run(deadline_s=0.5)
    finally:
        gate.set()
    assert 0.5 <= time.monotonic() - started < 2.0
    assert result.status == "timeout" and result.text == "" and result.tool_calls == ()
    assert result.usage["model_calls"] == 1 and result.usage["input_tokens"] == 900
    assert deadline.running_agent_runs() <= deadline.MAX_AGENT_RUNS


def test_the_runs_deadline_is_the_one_its_tools_get(chat_model, known_terms, monkeypatch):
    seen: list[float] = []
    monkeypatch.setattr(tools, "get_class_schedule",
                        lambda *args, deadline, **kwargs: seen.append(deadline.remaining()) or _not_found())
    chat_model(tool_call("live_api_lookup", {"course_id": "CS 135"}), reply("UW lists no classes."))
    run(deadline_s=9.0)
    assert len(seen) == 1 and 7.0 < seen[0] <= 9.0


def _not_found() -> Any:
    from coursematch.api.uw_api_pool import UwResult, UwStatus

    return UwResult(UwStatus.NOT_FOUND)


# ── The term ───────────────────────────────────────────────────────
def test_the_students_term_reaches_the_tools_without_the_model(chat_model, known_terms, recording_engine):
    model = chat_model(tool_call("sql_schedule_search", {"course_id": "CS 135"}), reply("No sections."))

    result = run("Which CS 135 sections are there?")

    [(_, params)] = recording_engine.calls
    assert params["term"] == "1271"
    assert result.tool_calls[0]["output"].startswith("No sections found in Winter 2027 (1271)")
    context = next(m for m in model.prompts[0] if isinstance(m, SystemMessage) and m.content.startswith("[TERM CONTEXT]"))
    assert "The student's term is Winter 2027 (1271)" in context.content
    assert "Winter 2026 (1261, past or not yet open: stored data only)" in context.content
    assert result.term == "1271"


def test_the_model_can_switch_to_another_term_the_app_has(chat_model, known_terms, recording_engine):
    chat_model(tool_call("sql_schedule_search", {"course_id": "CS 135", "term": "1261"}), reply("Last winter..."))
    result = run()
    assert recording_engine.calls[0][1]["term"] == "1261"
    assert "Winter 2026 (1261)" in result.tool_calls[0]["output"]


def test_a_term_the_app_does_not_have_is_refused_with_the_list(chat_model, known_terms, recording_engine):
    chat_model(tool_call("sql_schedule_search", {"course_id": "CS 135", "term": "1239"}), reply("No data."))
    result = run()
    [call] = result.tool_calls
    assert call["status"] == "error" and recording_engine.calls == []
    assert "no data for term '1239'" in call["output"] and "Winter 2027 (1271)" in call["output"]
    assert "Leave `term` out" in call["output"]


def test_a_run_for_an_unknown_term_raises_before_any_model_call(chat_model, known_terms):
    model = chat_model()
    with pytest.raises(UnknownTerm):
        agent.run_agent([("user", "hi")], term="1239", deadline_s=5.0)
    assert model.prompts == []


# ── Failures ───────────────────────────────────────────────────────
class FailingModel(BaseChatModel):
    error: Exception

    def _generate(self, messages: list[BaseMessage], stop: Any = None, run_manager: Any = None,
                  **kwargs: Any) -> ChatResult:
        raise self.error

    def bind_tools(self, tools: Any, **kwargs: Any) -> "FailingModel":
        return self

    @property
    def _llm_type(self) -> str:
        return "failing"


@pytest.mark.parametrize("error, kind", [
    (google_errors.ResourceExhausted("429 quota"), "rate_limited"),
    (google_errors.PermissionDenied("403 denied"), "model_unavailable"),
    (google_errors.NotFound("404 model not found"), "model_unavailable"),
    (RuntimeError("something else"), "internal"),
])
def test_a_model_failure_is_reported_not_raised(monkeypatch, known_terms, error, kind):
    monkeypatch.setattr(agent, "_build_llm", lambda **kwargs: FailingModel(error=error))
    monkeypatch.setattr(agent, "_cached_agents", {})
    result = run()
    assert (result.status, result.error_kind, result.text) == ("error", kind, "")


def test_an_empty_answer_is_a_failure(chat_model, known_terms):
    chat_model(reply("   "))
    result = run()
    assert result.status == "error" and result.error_kind == "empty_reply"


# ── What the result carries ────────────────────────────────────────
def test_usage_counts_every_model_call_by_the_model_that_answered(chat_model, known_terms, quick_walks):
    first = answered("", "gemini-3.1-flash-lite", 1000, 30).model_copy(update={"tool_calls": walk_call("c1").tool_calls})
    chat_model(first, answered("About 4 minutes.", "gemini-2.5-flash-lite", 1200, 40))

    usage = run().usage

    assert usage["model_calls"] == 2
    assert usage["by_model"] == {"gemini-3.1-flash-lite": {"input_tokens": 1000, "output_tokens": 30},
                                 "gemini-2.5-flash-lite": {"input_tokens": 1200, "output_tokens": 40}}
    assert (usage["input_tokens"], usage["output_tokens"]) == (2200, 70)
    assert usage["model"] == "gemini-2.5-flash-lite", "the fallback gave the answer"


def test_the_forced_answer_is_counted_too(chat_model, known_terms, quick_walks):
    calls = [answered("", "m", 10, 1).model_copy(update={"tool_calls": walk_call(f"c{i}").tool_calls})
             for i in range(TOOL_ROUNDS + 1)]
    chat_model(*calls, answered("Done.", "m", 10, 1))
    usage = run().usage
    assert usage["model_calls"] == TOOL_ROUNDS + 2 and usage["input_tokens"] == 10 * (TOOL_ROUNDS + 2)


def test_schedule_proposals_come_back_as_the_objects_the_model_sent(chat_model, known_terms):
    change = '[{"action": "add", "course_id": "CS 135", "section_id": 7002, "reason": "mornings free"}, {"bad": 1}]'
    chat_model(tool_call("propose_schedule_changes", {"changes": change}), reply("I proposed LEC 002."))
    result = run("Add a CS 135 lecture")
    assert result.schedule_proposals == ({"action": "add", "course_id": "CS 135", "section_id": 7002,
                                          "reason": "mornings free"},)
    assert result.tool_calls[0]["output"].startswith("Recorded 1 schedule change(s)")


def test_history_is_passed_on_before_the_question(chat_model, known_terms):
    model = chat_model(reply("Yes."))
    agent.run_agent([("user", "Is CS 135 hard?"), ("assistant", "Moderately."), ("user", "Should I take it?")],
                    term="1271", deadline_s=5.0)
    contents = [m.content for m in model.prompts[0] if not isinstance(m, SystemMessage)]
    assert contents == ["Is CS 135 hard?", "Moderately.", "Should I take it?"]


# ── The schedule assistant's older entry point ─────────────────────
def test_query_with_verification_asks_once_more_with_the_verdict(chat_model):
    model = chat_model(reply("Draft."), reply("NEEDS_IMPROVEMENT: no times given"), reply("Better, with times."))
    result = agent.query(None, "Plan my mornings", verify=True)
    assert result["answer"] == "Better, with times."
    retry = model.prompts[2][-1].content
    assert "Your answer: Draft." in retry and "no times given" in retry
    assert set(result) == {"answer", "model", "input_tokens", "output_tokens", "schedule_proposals_raw", "messages"}


def test_query_without_verification_makes_one_model_call(chat_model):
    model = chat_model(reply("Your schedule has no conflicts."))
    assert agent.query(None, "Any conflicts?", verify=False)["answer"] == "Your schedule has no conflicts."
    assert len(model.prompts) == 1


def test_a_run_with_no_time_left_starts_nothing(chat_model, known_terms):
    model = chat_model()
    result = run(deadline_s=0.0)
    assert result.status == "timeout" and model.prompts == []


def test_the_step_backstop_is_reported_as_a_failure_not_raised(chat_model, known_terms, quick_walks, monkeypatch, caplog):
    monkeypatch.setattr(agent, "TOOL_ROUNDS", 50)  # a budget the backstop cuts first
    monkeypatch.setattr(agent, "RECURSION_LIMIT", 4)
    chat_model(*[walk_call(f"c{i}") for i in range(10)])
    result = run()
    assert (result.status, result.error_kind) == ("error", "internal")
    assert any("step backstop" in r.getMessage() for r in caplog.records)
