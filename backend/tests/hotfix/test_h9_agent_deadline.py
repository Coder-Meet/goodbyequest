"""H9: both AI endpoints answer before Cloud Run's 60 s limit (audit B-16, the hotfix part).

- chat and the schedule assistant give the agent an overall deadline (45 s from the start of the
  request), then answer with an honest "took too long" message stored and counted exactly like an
  agent error;
- the abandoned run is told to stop at its next step, can never write through the request, and at
  most MAX_AGENT_RUNS runs can pile up;
- a new chat thread no longer runs a second full agent to invent a title;
- every Vertex model call has its own timeout.

Agents here are scripted fakes, or the real graph with a scripted chat model; nothing reaches Vertex.
Deadlines are shortened through the module constant so the suite stays fast.
"""

import json
import logging
import subprocess
import sys
import threading
import time

import pytest
from langchain_core.language_models.fake_chat_models import FakeMessagesListChatModel
from langchain_core.messages import AIMessage, BaseMessage
from sqlalchemy import text
from sqlalchemy.orm import Session

import coursematch.api.chat as chat
import coursematch.api.schedules as schedules
import coursematch.api.usage as usage
import coursematch.rag.agent as agent
import coursematch.rag.deadline as deadline
import coursematch.rag.tools as tools
from coursematch.config.settings import settings
from coursematch.database.models import AppUser, Base, ChatMessage, ChatThread, UserSchedule
from hotfix_helpers import REPO_ROOT, make_engine

LONG = 30.0      # a wait that is never reached; only there so a broken test cannot hang
SHORT = 0.5      # the deadline used in these tests instead of 45 s


# ── Fixtures ───────────────────────────────────────────────────────

@pytest.fixture
def engine():
    engine = make_engine()
    Base.metadata.create_all(engine, tables=[
        AppUser.__table__, UserSchedule.__table__, ChatThread.__table__, ChatMessage.__table__,
    ])
    with engine.begin() as conn:
        conn.execute(text(
            "CREATE TABLE user_schedule_courses (id INTEGER PRIMARY KEY AUTOINCREMENT,"
            " schedule_id INTEGER NOT NULL, section_id INTEGER NOT NULL, course_id VARCHAR(20),"
            " section_code VARCHAR(50), professor TEXT, day_pattern VARCHAR(20), start_time VARCHAR(10),"
            " end_time VARCHAR(10), location VARCHAR(50), seats_current INTEGER DEFAULT 0,"
            " seats_capacity INTEGER DEFAULT 0)"
        ))
        conn.execute(text("CREATE TABLE courses (course_id TEXT PRIMARY KEY, title TEXT, credits FLOAT,"
                          " antireqs_courses TEXT, coreqs_text TEXT)"))
    return engine


@pytest.fixture
def ids(engine):
    with Session(engine) as session:
        user = AppUser(email="student@example.test", clerk_id="user_test", selected_term="1271")
        session.add(user)
        session.flush()
        schedule = UserSchedule(user_id=user.id, name="Winter plan", term="1271")
        session.add(schedule)
        session.commit()
        return user.id, schedule.id


@pytest.fixture
def recorded_usage(monkeypatch):
    """Everything around the endpoints that needs PostgreSQL, Redis, UW or Vertex."""
    recorded = []

    def record(**kwargs):
        recorded.append(kwargs)
        return 0.0

    for module in (chat, usage):
        monkeypatch.setattr(module, "check_spending_limit", lambda user_id: None)
        monkeypatch.setattr(module, "check_thread_message_limit", lambda thread_id, thread_type="chat": None)
        monkeypatch.setattr(module, "check_thread_count_limit", lambda user_id, thread_type="chat": None)
        monkeypatch.setattr(module, "get_thread_message_count", lambda thread_id: 1)
        monkeypatch.setattr(module, "record_usage", record)
    monkeypatch.setattr(chat, "_lookup_referenced_courses", lambda course_ids: [])
    monkeypatch.setattr(schedules, "_detect_warnings", lambda items, db, term_code: [])
    import coursematch.api.terms as terms
    monkeypatch.setattr(terms, "_get_active_terms",
                        lambda: [terms.TermInfo(term_code="1271", label="Winter 2027", is_default=True)])
    return recorded


@pytest.fixture
def gates():
    """Events that hold fake agents; all released at the end so no run outlives its test."""
    made = []

    def gate():
        event = threading.Event()
        made.append(event)
        return event

    assert wait_until_no_runs(), "a previous test left agent runs alive"
    yield gate
    for event in made:
        event.set()
    assert wait_until_no_runs(), "agent runs still alive after the test"


@pytest.fixture
def short_deadline(monkeypatch):
    monkeypatch.setattr(deadline, "AGENT_DEADLINE_SECONDS", SHORT)


@pytest.fixture(autouse=True)
def restore_agent():
    before = chat._agent
    yield
    chat.set_agent(before)


def wait_until_no_runs(limit: float = LONG) -> bool:
    end = time.monotonic() + limit
    while time.monotonic() < end:
        if deadline.running_agent_runs() == 0:
            return True
        time.sleep(0.01)
    return False


class FakeAgent:
    """Stands in for the compiled graph: records each call, optionally waits on a gate or raises."""

    def __init__(self, reply="CS 135 is a good first course.", gate=None, error=None):
        self.reply, self.gate, self.error = reply, gate, error
        self.calls = []
        self.returned = threading.Event()

    def invoke(self, payload, config=None):
        self.calls.append({"payload": payload, "config": config, "thread": threading.current_thread()})
        try:
            if self.gate is not None and not self.gate.wait(LONG):
                raise RuntimeError("the test never released this agent")
            if self.error is not None:
                raise self.error
            return {"messages": [AIMessage(
                content=self.reply,
                usage_metadata={"input_tokens": 900, "output_tokens": 30, "total_tokens": 930},
            )]}
        finally:
            self.returned.set()


def send(engine, user_id, message="Which first-year CS course should I take?", thread_id=None):
    with Session(engine) as db:
        user = db.get(AppUser, user_id)
        started = time.monotonic()
        response = chat.send_message(chat.ChatRequest(message=message, thread_id=thread_id), user=user, db=db)
        return response, time.monotonic() - started


def assist(engine, user_id, schedule_id, message="Add CS 135 please"):
    with Session(engine) as db:
        user = db.get(AppUser, user_id)
        started = time.monotonic()
        response = schedules.ai_schedule_assist(
            schedule_id, schedules.AiAssistRequest(message=message), user=user, db=db,
        )
        return response, time.monotonic() - started


def database_rows(engine):
    with engine.connect() as conn:
        return {
            "threads": [tuple(r) for r in conn.execute(text(
                "SELECT id, user_id, title, thread_type, is_locked, schedule_id FROM chat_threads ORDER BY id"))],
            "messages": [tuple(r) for r in conn.execute(text(
                "SELECT id, thread_id, role, content, tool_calls_json, attachments_json FROM chat_messages ORDER BY id"))],
        }


# ── The numbers ────────────────────────────────────────────────────

def test_the_deadline_and_the_model_timeout_are_what_the_code_says():
    assert deadline.AGENT_DEADLINE_SECONDS == 45.0
    assert 60.0 - deadline.AGENT_DEADLINE_SECONDS >= 10.0, "room for the work around the agent before Cloud Run's 60 s"
    assert deadline.MAX_AGENT_RUNS == 8
    assert agent.MODEL_CALL_TIMEOUT_SECONDS == 20.0
    # One hung call cannot use the whole budget, and a timed-out primary leaves room for one fallback attempt.
    assert 2 * agent.MODEL_CALL_TIMEOUT_SECONDS <= deadline.AGENT_DEADLINE_SECONDS


def test_every_vertex_model_gets_the_timeout_and_keeps_its_retries(monkeypatch):
    built = []
    monkeypatch.setattr(agent, "ChatVertexAI", lambda **kwargs: built.append(kwargs) or FakeMessagesListChatModel(responses=[]))
    agent._build_llm(model_name=settings.llm_fast)
    assert [kw["model_name"] for kw in built] == ["gemini-3.1-flash-lite", "gemini-2.5-flash-lite", "gemini-2.5-flash"]
    assert [kw["timeout"] for kw in built] == [20.0, 20.0, 20.0]
    assert [kw["max_retries"] for kw in built] == [1, 3, 3], "retry counts unchanged"


def test_timeout_is_a_real_chatvertexai_field_not_an_ignored_keyword():
    from langchain_google_vertexai import ChatVertexAI
    assert "timeout" in ChatVertexAI.model_fields
    assert "max_retries" in ChatVertexAI.model_fields


def test_the_new_modules_keep_the_llm_stack_off_the_startup_path():
    """main imports chat at startup; the agent stack must load only in the background build."""
    probe = (
        "import sys\n"
        f"sys.path.insert(0, {str(REPO_ROOT)!r})\n"
        "import coursematch.rag.deadline, coursematch.api.pdf_extract\n"
        "heavy = sorted(m for m in sys.modules if m.split('.')[0] in ('langchain_core', 'langgraph', 'PyPDF2', 'vertexai'))\n"
        "print(heavy)\n"
    )
    result = subprocess.run([sys.executable, "-I", "-c", probe], capture_output=True, text=True, timeout=LONG)
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == "[]"


# ── The helper ─────────────────────────────────────────────────────

def test_a_fast_run_returns_its_result_and_runs_off_the_calling_thread(gates):
    seen = {}

    def call(config):
        seen["thread"], seen["config"] = threading.current_thread(), config
        return "answer"

    assert deadline.run_agent_with_deadline(call, started_at=time.monotonic()) == "answer"
    assert seen["thread"] is not threading.current_thread()
    assert [type(h).__name__ for h in seen["config"]["callbacks"]] == ["StopWhenAbandoned"]


def test_an_agent_error_is_re_raised_unchanged(gates):
    error = ValueError("429 RESOURCE_EXHAUSTED")

    def call(config):
        raise error

    with pytest.raises(ValueError) as caught:
        deadline.run_agent_with_deadline(call, started_at=time.monotonic())
    assert caught.value is error


def test_a_worker_that_dies_without_an_exception_is_an_error_not_a_none(gates, monkeypatch):
    monkeypatch.setattr(threading, "excepthook", lambda args: None)  # the dying thread is the point

    def call(config):
        raise SystemExit(3)  # not an Exception: the worker thread ends without storing anything

    with pytest.raises(RuntimeError, match="ended without a result"):
        deadline.run_agent_with_deadline(call, started_at=time.monotonic())
    assert wait_until_no_runs()


def test_the_deadline_counts_from_the_start_of_the_request(gates):
    calls = []
    started = time.monotonic()
    with pytest.raises(deadline.AgentDeadlineExceeded):
        deadline.run_agent_with_deadline(calls.append, started_at=time.monotonic() - 100)
    assert calls == [] and time.monotonic() - started < 1.0, "a request already past its deadline starts no run"


def test_the_stop_handler_does_nothing_until_the_run_is_abandoned():
    event = threading.Event()
    handler = deadline._stop_handler(event)
    assert handler.raise_error is True
    for hook in ("on_chain_start", "on_chat_model_start", "on_llm_start", "on_tool_start", "on_retry"):
        getattr(handler, hook)({}, [], run_id="x")  # no-op while the request still waits
    event.set()
    for hook in ("on_chain_start", "on_chat_model_start", "on_llm_start", "on_tool_start", "on_retry"):
        with pytest.raises(deadline.AgentRunAbandoned):
            getattr(handler, hook)({}, [], run_id="x")


def test_a_tool_error_handler_never_feeds_the_stop_signal_to_the_model():
    with pytest.raises(deadline.AgentRunAbandoned):
        agent._handle_tool_error(deadline.AgentRunAbandoned("stop"))
    assert agent._handle_tool_error(ValueError("x")) == agent.TOOL_ERROR_MESSAGE


def test_no_more_than_max_runs_can_pile_up(monkeypatch, short_deadline, gates):
    monkeypatch.setattr(deadline, "MAX_AGENT_RUNS", 2)
    held = [FakeAgent(gate=gates()) for _ in range(2)]
    for fake in held:
        with pytest.raises(deadline.AgentDeadlineExceeded):
            deadline.run_agent_with_deadline(lambda config, f=fake: f.invoke({}, config), started_at=time.monotonic())
    assert deadline.running_agent_runs() == 2, "both abandoned runs are still alive, holding their slots"

    third = FakeAgent()
    started = time.monotonic()
    with pytest.raises(deadline.AgentDeadlineExceeded, match="no free agent slot"):
        deadline.run_agent_with_deadline(lambda config: third.invoke({}, config), started_at=time.monotonic())
    assert third.calls == [], "no slot: the third run never started"
    assert time.monotonic() - started < SHORT + 1.0

    for fake in held:
        fake.gate.set()
    assert wait_until_no_runs()
    fourth = FakeAgent()
    deadline.run_agent_with_deadline(lambda config: fourth.invoke({}, config), started_at=time.monotonic())
    assert len(fourth.calls) == 1, "slots come back when the abandoned runs end"


# ── The real graph: an abandoned run stops at its next step ────────

class ScriptedModel(FakeMessagesListChatModel):
    def bind_tools(self, tools, **kwargs):
        return self


def tool_call(name, args, call_id="call_1"):
    return AIMessage(content="", tool_calls=[{"name": name, "args": args, "id": call_id, "type": "tool_call"}])


def test_the_real_graph_still_answers_normally_with_the_stop_handler_attached(monkeypatch, gates):
    model = ScriptedModel(responses=[tool_call("get_walking_time", {"from_building": "MC", "to_building": "DC"}),
                                     AIMessage(content="About 4 minutes.")])
    monkeypatch.setattr(agent, "_build_llm", lambda **kwargs: model)
    monkeypatch.setattr(tools.get_walking_time, "func", lambda *a, **k: "4 minutes")
    graph = agent.build_agent()
    result = deadline.run_agent_with_deadline(
        lambda config: graph.invoke({"messages": [("user", "MC to DC?")]}, config=config), started_at=time.monotonic())
    assert result["messages"][-1].content == "About 4 minutes."
    assert graph.config["recursion_limit"] == 12, "the step limit is still applied with the extra config"


def test_an_abandoned_real_run_stops_before_its_next_model_call(monkeypatch, short_deadline, gates, caplog):
    tool_gate = gates()
    model = ScriptedModel(responses=[
        tool_call("get_walking_time", {"from_building": "MC", "to_building": "DC"}),
        tool_call("get_walking_time", {"from_building": "DC", "to_building": "E7"}, call_id="call_2"),
        AIMessage(content="never sent"),
    ])
    walks = []

    def slow_walk(*args, **kwargs):
        walks.append(args or kwargs)
        tool_gate.wait(LONG)
        return "4 minutes"

    monkeypatch.setattr(agent, "_build_llm", lambda **kwargs: model)
    monkeypatch.setattr(tools.get_walking_time, "func", slow_walk)
    graph = agent.build_agent()

    with caplog.at_level(logging.WARNING, logger=deadline.log.name):
        with pytest.raises(deadline.AgentDeadlineExceeded):
            deadline.run_agent_with_deadline(
                lambda config: graph.invoke({"messages": [("user", "walk?")]}, config=config),
                started_at=time.monotonic(), label="test")
        assert model.i == 1 and len(walks) == 1, "deadline passed while the first tool was running"
        tool_gate.set()          # the tool finishes; the graph would now call the model again
        assert wait_until_no_runs()

    assert model.i == 1, "the abandoned run made no further model call"
    assert len(walks) == 1, "and ran no further tool"
    ended = [r.getMessage() for r in caplog.records if "Abandoned test run ended" in r.getMessage()]
    assert len(ended) == 1 and "AgentRunAbandoned" in ended[0]


# ── Chat ───────────────────────────────────────────────────────────

def test_chat_a_fast_reply_passes_through_unchanged(engine, ids, recorded_usage, gates):
    user_id, _ = ids
    fake = FakeAgent(reply="Take CS 135 in the fall.")
    chat.set_agent(fake)
    response, _ = send(engine, user_id)

    assert response.ai_response == "Take CS 135 in the fall."
    assert len(fake.calls) == 1
    assert fake.calls[0]["thread"] is not threading.current_thread()
    assert recorded_usage == [{"user_id": user_id, "usage_type": "chat", "input_tokens": 900, "output_tokens": 30,
                               "model": settings.llm_fast, "thread_id": response.thread_id}]
    stored = database_rows(engine)["messages"]
    assert [(m[2], m[3]) for m in stored] == [("user", "Which first-year CS course should I take?"),
                                             ("assistant", "Take CS 135 in the fall.")]


def test_chat_the_agent_sees_only_plain_messages_never_the_session(engine, ids, recorded_usage, gates):
    user_id, _ = ids
    fake = FakeAgent()
    chat.set_agent(fake)
    send(engine, user_id)
    payload = fake.calls[0]["payload"]
    assert set(payload) == {"messages"}
    for message in payload["messages"]:
        assert isinstance(message, (tuple, BaseMessage)), type(message)
        parts = message if isinstance(message, tuple) else (message.content,)
        assert all(isinstance(part, (str, list)) for part in parts)
    assert set(fake.calls[0]["config"]) == {"callbacks"}


def test_chat_a_slow_agent_gets_the_timeout_answer_inside_the_deadline(engine, ids, recorded_usage, short_deadline, gates):
    user_id, _ = ids
    chat.set_agent(FakeAgent(gate=gates()))
    response, elapsed = send(engine, user_id)

    assert response.ai_response == deadline.AGENT_TIMEOUT_MESSAGE
    assert "took too long" in response.ai_response
    assert SHORT <= elapsed < SHORT + 1.5, f"answered after {elapsed:.2f} s"
    assert response.thread_id > 0 and response.message_id > 0
    assert response.tool_calls == [] and response.schedule_proposals == []


def test_chat_a_timeout_is_stored_and_counted_exactly_like_an_agent_error(monkeypatch, engine, ids, recorded_usage, short_deadline, gates):
    user_id, _ = ids
    message = "Plan my winter term"

    def turn(fake):
        chat.set_agent(fake)
        before = len(database_rows(engine)["messages"])
        recorded_usage.clear()
        response, _ = send(engine, user_id, message=message)
        new_rows = database_rows(engine)["messages"][before:]
        return response, [(m[2], m[3], m[4], m[5]) for m in new_rows], list(recorded_usage)

    error_response, error_rows, error_usage = turn(FakeAgent(error=RuntimeError("boom")))
    timeout_response, timeout_rows, timeout_usage = turn(FakeAgent(gate=gates()))

    error_answer = "I'm sorry, I encountered an error processing your request. Please try again."
    assert error_rows == [("user", message, None, None), ("assistant", error_answer, None, None)]
    assert timeout_rows == [("user", message, None, None), ("assistant", deadline.AGENT_TIMEOUT_MESSAGE, None, None)]

    def without_ids(rows):
        return [{k: v for k, v in row.items() if k != "thread_id"} for row in rows]

    assert without_ids(error_usage) == [{"user_id": user_id, "usage_type": "chat", "input_tokens": len(message) // 4,
                                         "output_tokens": len(error_answer) // 4, "model": settings.llm_fast}]
    assert without_ids(timeout_usage) == [{"user_id": user_id, "usage_type": "chat", "input_tokens": len(message) // 4,
                                           "output_tokens": len(deadline.AGENT_TIMEOUT_MESSAGE) // 4,
                                           "model": settings.llm_fast}]
    assert (error_response.is_locked, error_response.messages_remaining) == \
           (timeout_response.is_locked, timeout_response.messages_remaining)


def test_chat_the_abandoned_run_finishing_later_changes_nothing(engine, ids, recorded_usage, short_deadline, gates):
    user_id, _ = ids
    late = FakeAgent(reply="A late answer about CS 135 and MATH 137 nobody will see.", gate=gates())
    chat.set_agent(late)
    response, _ = send(engine, user_id)
    assert response.ai_response == deadline.AGENT_TIMEOUT_MESSAGE

    rows_before, usage_before = database_rows(engine), [dict(u) for u in recorded_usage]
    late.gate.set()
    assert late.returned.wait(LONG) and wait_until_no_runs()

    assert database_rows(engine) == rows_before
    assert recorded_usage == usage_before
    assert "late answer" not in json.dumps(database_rows(engine))


def test_chat_the_existing_error_messages_still_apply(engine, ids, recorded_usage, gates):
    user_id, _ = ids
    chat.set_agent(FakeAgent(error=RuntimeError("429 RESOURCE_EXHAUSTED: quota")))
    assert send(engine, user_id)[0].ai_response == "The AI is experiencing high demand. Please wait a moment and try again."


def test_chat_with_no_free_slot_answers_with_the_timeout_and_starts_nothing(monkeypatch, engine, ids, recorded_usage, short_deadline, gates):
    user_id, _ = ids
    monkeypatch.setattr(deadline, "MAX_AGENT_RUNS", 1)
    chat.set_agent(FakeAgent(gate=gates()))
    send(engine, user_id)  # times out and leaves its run alive in the only slot
    waiting = FakeAgent()
    chat.set_agent(waiting)
    response, elapsed = send(engine, user_id)
    assert response.ai_response == deadline.AGENT_TIMEOUT_MESSAGE and waiting.calls == []
    assert elapsed < SHORT + 1.5


# ── Chat: the title of a new thread ────────────────────────────────

def test_a_new_thread_makes_exactly_one_agent_call(engine, ids, recorded_usage, gates):
    user_id, _ = ids
    fake = FakeAgent(reply="Sure.")
    chat.set_agent(fake)
    message = "I am in second year computer science and want an easy bird course for the winter term"
    response, _ = send(engine, user_id, message=message)

    assert len(fake.calls) == 1, "one run for the answer; none to invent a title"
    assert "Generate a highly concise" not in json.dumps(fake.calls[0]["payload"], default=str)
    threads = database_rows(engine)["threads"]
    assert [(t[0], t[2], t[3]) for t in threads] == [
        (response.thread_id, "I am in second year computer science and want an...", "chat")]


def test_an_existing_thread_also_makes_one_agent_call(engine, ids, recorded_usage, gates):
    user_id, _ = ids
    with Session(engine) as db:
        thread = ChatThread(user_id=user_id, title="Mine", thread_type="chat")
        db.add(thread)
        db.commit()
        thread_id = thread.id
    fake = FakeAgent()
    chat.set_agent(fake)
    send(engine, user_id, thread_id=thread_id)
    assert len(fake.calls) == 1
    assert database_rows(engine)["threads"][0][2] == "Mine"


@pytest.mark.parametrize("message, title", [
    ("What is CS 135?", "What is CS 135?"),
    ("  What   is\n CS 135?  ", "What is CS 135?"),
    ("", "New Chat"),
    ("   \n ", "New Chat"),
    ("x" * 50, "x" * 50),
    ("a" * 80, "a" * 50 + "..."),                      # no word boundary: hard cut
    ("Which courses can I take next term if I failed MATH 135 this fall?",
     "Which courses can I take next term if I failed..."),
    ("Exactly fifty characters long, ending at a word: yes more", "Exactly fifty characters long, ending at a word..."),
    ("a" * 20 + " " + "b" * 29 + " tail", "a" * 20 + " " + "b" * 29 + "..."),  # a space right after 50
])
def test_the_title_is_the_message_cut_at_a_word_boundary(message, title):
    assert chat._title_from_message(message) == title
    assert len(chat._title_from_message(message)) <= chat.TITLE_MAX_CHARS + 3


# ── The schedule assistant ─────────────────────────────────────────

def fake_query_factory(answer="Add LEC 001.", gate=None, error=None):
    calls = []

    def fake_query(_agent, prompt, verify=None, config=None):
        calls.append({"prompt": prompt, "verify": verify, "config": config, "thread": threading.current_thread()})
        if gate is not None and not gate.wait(LONG):
            raise RuntimeError("the test never released this agent")
        if error is not None:
            raise error
        return {"answer": answer, "model": "gemini-3.1-flash-lite", "input_tokens": 1200, "output_tokens": 40,
                "schedule_proposals_raw": []}

    return fake_query, calls


def test_assistant_a_fast_reply_passes_through_unchanged(monkeypatch, engine, ids, recorded_usage, gates):
    user_id, schedule_id = ids
    fake_query, calls = fake_query_factory(answer="Your schedule has no conflicts.")
    monkeypatch.setattr(agent, "query", fake_query)
    response, _ = assist(engine, user_id, schedule_id)

    assert response.response == "Your schedule has no conflicts."
    assert len(calls) == 1 and calls[0]["verify"] is False
    assert calls[0]["thread"] is not threading.current_thread()
    assert [type(h).__name__ for h in calls[0]["config"]["callbacks"]] == ["StopWhenAbandoned"]
    assert recorded_usage == [{"user_id": user_id, "usage_type": "schedule_ai", "input_tokens": 1200,
                               "output_tokens": 40, "model": "gemini-3.1-flash-lite", "thread_id": response.thread_id}]


def test_assistant_a_slow_agent_gets_the_timeout_answer_stored_like_an_error(monkeypatch, engine, ids, recorded_usage, short_deadline, gates):
    user_id, schedule_id = ids

    fake_error, _ = fake_query_factory(error=RuntimeError("boom"))
    monkeypatch.setattr(agent, "query", fake_error)
    error_response, _ = assist(engine, user_id, schedule_id)
    error_usage = list(recorded_usage)

    fake_slow, calls = fake_query_factory(gate=gates())
    monkeypatch.setattr(agent, "query", fake_slow)
    response, elapsed = assist(engine, user_id, schedule_id)

    assert response.response == deadline.AGENT_TIMEOUT_MESSAGE
    assert SHORT <= elapsed < SHORT + 1.5, f"answered after {elapsed:.2f} s"
    assert response.proposed_changes == [] and response.actions == []
    # An agent error records no usage and stores its reply; a timeout does the same.
    # The error reply is a fixed sentence: the exception ("boom") stays in the log.
    assert error_usage == [] and recorded_usage == []
    error_answer = "I'm sorry, I encountered an error processing your request. Please try again."
    stored = [(m[1], m[2], m[3]) for m in database_rows(engine)["messages"]]
    assert stored == [
        (error_response.thread_id, "user", "Add CS 135 please"),
        (error_response.thread_id, "assistant", error_answer),
        (response.thread_id, "user", "Add CS 135 please"),
        (response.thread_id, "assistant", deadline.AGENT_TIMEOUT_MESSAGE),
    ]


def test_assistant_the_abandoned_run_finishing_later_changes_nothing(monkeypatch, engine, ids, recorded_usage, short_deadline, gates):
    user_id, schedule_id = ids
    gate = gates()
    fake_slow, calls = fake_query_factory(answer="Late: add CS 136 LEC 001.", gate=gate)
    monkeypatch.setattr(agent, "query", fake_slow)
    response, _ = assist(engine, user_id, schedule_id)
    assert response.response == deadline.AGENT_TIMEOUT_MESSAGE

    rows_before = database_rows(engine)
    gate.set()
    assert wait_until_no_runs()
    assert database_rows(engine) == rows_before
    assert recorded_usage == []
