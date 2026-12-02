"""H3: get_program_details works, and a tool that raises no longer ends the whole reply.

The graph is the real one from build_agent() (real ToolNode, all real tools);
only the chat model is a scripted fake, so nothing is sent to Vertex.
"""

import logging

import pytest
from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage, ToolMessage
from sqlalchemy import create_engine, text
from sqlalchemy.pool import StaticPool

import coursematch.rag.agent as agent
import coursematch.rag.tools as tools

SECRET_LOOKING = 'FATAL: password authentication failed for user "neondb_owner" at ep-secret-host.neon.tech'


class ScriptedModel(FakeMessagesListChatModel):
    """Returns the given messages in order; accepts tool binding like a real chat model."""

    def bind_tools(self, tools, **kwargs):
        return self


def tool_call(name, args, call_id="call_1"):
    return AIMessage(content="", tool_calls=[{"name": name, "args": args, "id": call_id, "type": "tool_call"}])


def build_graph(monkeypatch, *responses):
    monkeypatch.setattr(agent, "_build_llm", lambda **kwargs: ScriptedModel(responses=list(responses)))
    return agent.build_agent()


class BrokenEngine:
    def connect(self):
        raise RuntimeError(SECRET_LOOKING)


@pytest.fixture
def programs_db(monkeypatch):
    """The four tables get_program_details reads, with production's column names."""
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE programs (program_id TEXT, code TEXT, title TEXT, faculty TEXT, is_coop TEXT, pid VARCHAR)"))
        conn.execute(text("CREATE TABLE requirement_groups (id INTEGER PRIMARY KEY, program_id VARCHAR, label TEXT,"
                          " selection_type VARCHAR, selection_n INTEGER, order_index INTEGER)"))
        conn.execute(text("CREATE TABLE requirement_courses (id INTEGER PRIMARY KEY, group_id INTEGER, subject VARCHAR,"
                          " catalog_number VARCHAR, title TEXT)"))
        conn.execute(text("CREATE TABLE study_work_sequences (id INTEGER PRIMARY KEY, program_id VARCHAR,"
                          " sequence_number INTEGER, position_index INTEGER, season VARCHAR, code VARCHAR)"))
        conn.execute(text("INSERT INTO programs VALUES"
                          " ('SykqVPcop', 'CS', 'Computer Science (Honours)', 'Mathematics', 'true', 'SykqVPcop'),"
                          " ('B14Ay10Cs3', 'PARKS', 'Parks Minor', 'Health', 'false', 'B14Ay10Cs3')"))
        conn.execute(text("INSERT INTO requirement_groups VALUES (1, 'SykqVPcop', 'Core', 'all', NULL, 1),"
                          " (2, 'B14Ay10Cs3', 'Parks core', 'choose', 2, 1)"))
        conn.execute(text("INSERT INTO requirement_courses VALUES (1, 1, 'CS', '135', 'Designing Functional Programs'),"
                          " (2, 2, 'REC', '100', 'Introduction to Recreation')"))
        conn.execute(text("INSERT INTO study_work_sequences VALUES (1, 'SykqVPcop', 1, 0, 'F', '1A'),"
                          " (2, 'SykqVPcop', 1, 1, 'W', '1B'), (3, 'B14Ay10Cs3', 1, 0, 'F', 'XX')"))
    monkeypatch.setattr(tools, "engine", engine)
    return engine


# ── get_program_details ────────────────────────────────────────────

def test_get_program_details_no_longer_raises_when_it_finds_a_program(programs_db):
    """It read `prog.pid`, which the SELECT never returned: AttributeError on every hit."""
    output = tools.get_program_details.invoke({"program_code": "cs"})
    assert "## Computer Science (Honours) (CS)" in output
    assert "Faculty: Mathematics" in output
    assert "**Core**" in output and "- CS 135: Designing Functional Programs" in output
    assert "Parks" not in output, "requirements are looked up by this program's own id"


def test_is_coop_is_read_as_text_not_truthiness(programs_db):
    coop = tools.get_program_details.invoke({"program_code": "CS"})
    assert "Co-op: Yes" in coop and "Sequence 1: F(1A) -> W(1B)" in coop

    not_coop = tools.get_program_details.invoke({"program_code": "PARKS"})
    assert "Co-op: No" in not_coop, "'false' is a non-empty string; it used to print Yes"
    assert "Study/Work Sequence" not in not_coop


def test_get_program_details_through_the_agent(programs_db, monkeypatch):
    graph = build_graph(monkeypatch, tool_call("get_program_details", {"program_code": "CS"}),
                        AIMessage(content="You need CS 135."))
    result = graph.invoke({"messages": [("user", "what does my program require?")]})
    tool_message = next(m for m in result["messages"] if isinstance(m, ToolMessage))
    assert tool_message.status == "success" and "CS 135" in tool_message.content
    assert result["messages"][-1].content == "You need CS 135."


# ── a tool that raises ─────────────────────────────────────────────

def test_a_raising_tool_comes_back_as_a_generic_error_and_the_reply_continues(monkeypatch, caplog):
    monkeypatch.setattr(tools, "engine", BrokenEngine())
    graph = build_graph(monkeypatch, tool_call("get_program_details", {"program_code": "CS"}),
                        AIMessage(content="I could not check your program right now."))

    with caplog.at_level(logging.ERROR, logger="coursematch.agent"):
        result = graph.invoke({"messages": [("user", "what does my program require?")]})  # must not raise

    tool_message = next(m for m in result["messages"] if isinstance(m, ToolMessage))
    assert tool_message.status == "error"
    assert tool_message.name == "get_program_details"
    assert tool_message.content == agent.TOOL_ERROR_MESSAGE
    assert result["messages"][-1].content == "I could not check your program right now."

    # Nothing internal reaches the model, and so nothing can reach the student.
    for message in result["messages"]:
        for leaked in ("neondb_owner", "neon.tech", "password", "RuntimeError", "Traceback"):
            assert leaked not in str(message.content)

    # The detail is in the server log, with the traceback.
    failures = [r for r in caplog.records if "Tool call failed" in r.getMessage()]
    assert len(failures) == 1 and failures[0].levelno == logging.ERROR
    assert failures[0].exc_info and SECRET_LOOKING in str(failures[0].exc_info[1])


def test_the_generic_message_is_short_and_says_nothing_about_internals():
    message = agent.TOOL_ERROR_MESSAGE
    assert 20 < len(message) < 300
    for word in ("sql", "database", "exception", "traceback", "postgres", "vertex", "{", "%"):
        assert word not in message.lower()
    assert agent._handle_tool_error(ValueError("secret detail")) == message


def test_one_failing_tool_does_not_discard_what_another_tool_found(programs_db, monkeypatch):
    def broken_walk(*args, **kwargs):
        raise TimeoutError("upstream took too long: https://internal.example/api?key=abc123")

    monkeypatch.setattr(tools.get_walking_time, "func", broken_walk)
    two_calls = AIMessage(content="", tool_calls=[
        {"name": "get_program_details", "args": {"program_code": "CS"}, "id": "call_a", "type": "tool_call"},
        {"name": "get_walking_time", "args": {"from_building": "MC", "to_building": "DC"}, "id": "call_b", "type": "tool_call"},
    ])
    graph = build_graph(monkeypatch, two_calls, AIMessage(content="Here is your program; walking time is unknown."))

    result = graph.invoke({"messages": [("user", "program and walk?")]})

    by_id = {m.tool_call_id: m for m in result["messages"] if isinstance(m, ToolMessage)}
    assert by_id["call_a"].status == "success" and "Computer Science" in by_id["call_a"].content
    assert by_id["call_b"].status == "error" and by_id["call_b"].content == agent.TOOL_ERROR_MESSAGE
    assert "abc123" not in by_id["call_b"].content


def test_bad_arguments_still_get_a_message_the_model_can_act_on(monkeypatch):
    """Unchanged langgraph behaviour, kept on purpose: the text describes only the model's own arguments."""
    graph = build_graph(monkeypatch, tool_call("get_program_details", {"wrong_name": 1}),
                        AIMessage(content="done"))
    result = graph.invoke({"messages": [("user", "program?")]})
    tool_message = next(m for m in result["messages"] if isinstance(m, ToolMessage))
    assert tool_message.status == "error"
    assert tool_message.content != agent.TOOL_ERROR_MESSAGE
    assert "program_code" in tool_message.content


def test_the_agent_still_has_every_tool_and_the_step_limit(monkeypatch):
    graph = build_graph(monkeypatch, AIMessage(content="hello"))
    assert graph.config["recursion_limit"] == 12
    tool_node = graph.get_graph().nodes["tools"].data
    assert set(tool_node.tools_by_name) == {tool.name for tool in tools.ALL_TOOLS}
    assert graph.invoke({"messages": [("user", "hi")]})["messages"][-1].content == "hello"
