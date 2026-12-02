"""tools.bound_context: the AgentContext of a run whose agent is invoked with a config that cannot carry it.

Chat runs the agent main registered with a config of callbacks only
(tests/hotfix pins that), so it binds the run's context instead (B-13). These
tests drive the tools directly and through the real graph on a scripted model,
on deadline.py's worker thread. No database, UW or Vertex.
"""

import threading
import time

import pytest
from langchain_core.messages import AIMessage

from coursematch.api.uw_api_pool import Deadline
from coursematch.rag import agent, deadline, tools
from tests.fakes import reply, tool_call
from tests.rag.conftest import RUN_TERMS, RecordingEngine, run_config

SPRING = next(term for term in RUN_TERMS if term.code == "1275")


def spring_context(seconds: float = 30.0) -> tools.AgentContext:
    """A run on Spring 2027, which is not the default term."""
    return tools.AgentContext(term=SPRING, terms=RUN_TERMS, deadline=Deadline.after(seconds))


@pytest.fixture
def default_term(monkeypatch: pytest.MonkeyPatch) -> str:
    """What a tool falls back to without a context (get_default_term reads supported_terms)."""
    monkeypatch.setattr(tools, "get_default_term", lambda: "1271")
    return "1271"


def searched_terms(engine: RecordingEngine) -> list[str]:
    return [params["term"] for _, params in engine.calls]


def test_a_tool_whose_config_has_no_context_uses_the_bound_one(recording_engine, default_term):
    with tools.bound_context(spring_context()):
        output = tools.sql_schedule_search.invoke({"course_id": "CS 135"})

    assert searched_terms(recording_engine) == ["1275"]
    assert output.startswith("No sections found in Spring 2027 (1275)")


def test_the_binding_ends_with_its_block(recording_engine, default_term):
    with tools.bound_context(spring_context()):
        pass
    tools.sql_schedule_search.invoke({"course_id": "CS 135"})
    assert searched_terms(recording_engine) == [default_term]


def test_a_context_in_the_config_wins_over_the_bound_one(recording_engine, default_term):
    with tools.bound_context(spring_context()):
        tools.sql_schedule_search.invoke({"course_id": "CS 135"}, config=run_config("1261"))
    assert searched_terms(recording_engine) == ["1261"]


def test_a_term_the_bound_context_does_not_list_is_refused(recording_engine, default_term):
    only_spring = tools.AgentContext(term=SPRING, terms=(SPRING,), deadline=Deadline.after(30.0))
    with tools.bound_context(only_spring):
        output = tools.sql_schedule_search.invoke({"course_id": "CS 135", "term": "1271"})
    assert recording_engine.calls == []
    assert "no data for term '1271'" in output and "Leave `term` out to use the student's term, Spring 2027 (1275)" in output


class ThreadRecordingEngine(RecordingEngine):
    """A RecordingEngine that also notes the thread each statement ran on."""

    def __init__(self) -> None:
        super().__init__()
        self.threads: list[threading.Thread] = []

    def connect(self) -> "ThreadRecordingEngine":
        self.threads.append(threading.current_thread())
        return self


def test_parallel_tool_calls_of_a_run_on_the_deadline_worker_all_get_the_bound_context(
        chat_model, default_term, monkeypatch):
    engine = ThreadRecordingEngine()
    monkeypatch.setattr(tools, "engine", engine)
    both = AIMessage(content="", tool_calls=[
        {"name": "sql_schedule_search", "args": {"course_id": course}, "id": f"s{i}", "type": "tool_call"}
        for i, course in enumerate(("CS 135", "PHIL 145"))
    ])
    chat_model(both, reply("Neither has sections in the spring."))
    graph = agent.build_agent()

    with tools.bound_context(spring_context()):
        state = deadline.run_agent_with_deadline(
            lambda config: graph.invoke({"messages": [("user", "CS 135 or PHIL 145?")]}, config=config),
            started_at=time.monotonic(), label="test")

    assert state["messages"][-1].content == "Neither has sections in the spring."
    assert searched_terms(engine) == ["1275", "1275"]
    assert threading.current_thread() not in engine.threads, "the tools ran on the run's own threads"


def test_the_bound_deadline_is_the_one_the_tools_get(chat_model, monkeypatch):
    seen: list[float] = []
    monkeypatch.setattr(tools, "get_class_schedule",
                        lambda *args, deadline, **kwargs: seen.append(deadline.remaining()) or _not_found())
    chat_model(tool_call("live_api_lookup", {"course_id": "CS 135"}), reply("UW lists no classes."))
    graph = agent.build_agent()

    with tools.bound_context(tools.AgentContext(term=RUN_TERMS[0], terms=RUN_TERMS, deadline=Deadline.after(20.0))):
        graph.invoke({"messages": [("user", "CS 135 seats?")]})

    assert len(seen) == 1 and tools.DIRECT_CALL_SECONDS < seen[0] <= 20.0


def _not_found() -> object:
    from coursematch.api.uw_api_pool import UwResult, UwStatus

    return UwResult(UwStatus.NOT_FOUND)
