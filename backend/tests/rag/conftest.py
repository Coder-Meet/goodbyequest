"""Fixtures for the agent, tool and prompt tests. Nothing here reaches Vertex, UW or production.

The chat model is the shared `chat_model` fixture (tests/conftest.py), UW is
played back with `responses`, and the database tests seed the disposable
PostgreSQL through `catalogue`.
"""

from collections.abc import Callable, Iterator, Sequence
from types import ModuleType
from typing import Any, Self

import pytest
from langchain_core.callbacks import CallbackManagerForLLMRun
from langchain_core.messages import BaseMessage
from langchain_core.outputs import ChatResult
from langchain_core.runnables import Runnable
from langchain_core.tools import BaseTool
from pydantic import Field
from sqlalchemy import Engine, text

from coursematch.api.uw_api_pool import Deadline
from coursematch.domain.terms import Term, clear_term_cache
from coursematch.rag.tools import AgentContext, RunTerm, context_config
from tests.fakes import ScriptedChatModel

# supported_terms as the baseline migration seeds it.
TERMS = (
    Term(code="1271", label="Winter 2027", is_active=True, is_default=True),
    Term(code="1275", label="Spring 2027", is_active=False, is_default=False),
    Term(code="1265", label="Spring 2026", is_active=False, is_default=False),
    Term(code="1261", label="Winter 2026", is_active=False, is_default=False),
)
RUN_TERMS = tuple(RunTerm(t.code, t.label, t.is_active) for t in TERMS)


def run_config(term: str = "1271", seconds: float = 30.0) -> dict[str, Any]:
    """The config an agent run gives its tools, for calling a tool directly."""
    current = next(t for t in RUN_TERMS if t.code == term)
    return context_config(AgentContext(term=current, terms=RUN_TERMS, deadline=Deadline.after(seconds)))


@pytest.fixture
def known_terms(monkeypatch: pytest.MonkeyPatch) -> tuple[Term, ...]:
    """run_agent reads supported_terms through all_terms(); here it gets TERMS without a database."""
    from coursematch.rag import agent

    monkeypatch.setattr(agent, "all_terms", lambda: TERMS)
    return TERMS


@pytest.fixture
def fresh_uw(monkeypatch: pytest.MonkeyPatch) -> ModuleType:
    """The UW client with three fake keys, a closed breaker and empty caches, so no state leaks between tests."""
    from coursematch.api import uw_api_pool

    keys = tuple(f"FAKEKEY{i:025d}" for i in range(3))  # 32 characters, not real keys
    monkeypatch.setattr(uw_api_pool, "_pool", uw_api_pool.KeyPool(keys, rate_per_s=1e6, burst=10**6))
    monkeypatch.setattr(uw_api_pool, "_breaker", uw_api_pool.CircuitBreaker())
    monkeypatch.setattr(uw_api_pool, "_cache", uw_api_pool.TtlCache(512))
    monkeypatch.setattr(uw_api_pool, "_course_lists", uw_api_pool.TtlCache(1024))
    return uw_api_pool


class BindingRecorder(ScriptedChatModel):
    """A ScriptedChatModel that keeps, for every call, the tool names and options it was bound with.

    bind_tools binds what it is given, as a real chat model does, so each call's
    entry in `bindings` shows what that call offered the model: {} when nothing was bound.
    """

    bindings: list[dict[str, Any]] = Field(default_factory=list)

    def bind_tools(self, tools: Sequence[BaseTool], **kwargs: Any) -> Runnable:  # type: ignore[override]
        return self.bind(tools=[tool.name for tool in tools], **kwargs)

    def _generate(self, messages: list[BaseMessage], stop: list[str] | None = None,
                  run_manager: CallbackManagerForLLMRun | None = None, **kwargs: Any) -> ChatResult:
        self.bindings.append(kwargs)
        return super()._generate(messages, stop, run_manager)


@pytest.fixture
def binding_chat_model(monkeypatch: pytest.MonkeyPatch) -> Callable[..., BindingRecorder]:
    """Like the shared `chat_model` fixture, with a model that records how each call was bound."""
    from coursematch.rag import agent

    def script(*replies: BaseMessage) -> BindingRecorder:
        model = BindingRecorder(replies=list(replies))
        monkeypatch.setattr(agent, "_build_llm", lambda *args, **kwargs: model)
        monkeypatch.setattr(agent, "_cached_agents", {})
        return model

    return script


class RecordingEngine:
    """Stands in for the database: records each statement and its parameters, and returns `rows`."""

    def __init__(self, rows: list[Any] | None = None) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []
        self.rows = rows or []

    def connect(self) -> Self:
        return self

    def __enter__(self) -> Self:
        return self

    def __exit__(self, *exc: object) -> bool:
        return False

    def execute(self, statement: object, params: dict[str, Any] | None = None) -> Self:
        self.calls.append((str(statement), dict(params or {})))
        return self

    def fetchall(self) -> list[Any]:
        return self.rows


@pytest.fixture
def recording_engine(monkeypatch: pytest.MonkeyPatch) -> RecordingEngine:
    from coursematch.rag import tools

    engine = RecordingEngine()
    monkeypatch.setattr(tools, "engine", engine)
    return engine


# ── The catalogue on the disposable database ───────────────────────
COURSES = [
    # course_id, title, description, breadth, prereqs, coreqs, antireqs
    ("CS 135", "Designing Functional Programs", "Functional programming in Racket.", "Pure Science", None, None,
     "CS 115, 145"),
    ("CS 136", "Elementary Algorithm Design and Data Abstraction", "Imperative programming in C.", "Pure Science",
     "CS 135 or 145", None, None),
    ("CS 240", "Data Structures and Data Management", "Data structures.", "Pure Science", "CS 136", None, None),
    ("CS 240E", "Data Structures and Data Management (Enriched)", "Enriched data structures.", "Pure Science",
     "CS 136", None, None),
    ("CS 245", "Logic and Computation", "Logic.", "Pure Science", None, None, None),
    ("CS 245E", "Logic and Computation (Enriched)", "Enriched logic.", "Pure Science", None, None, None),
    ("SE 212", "Logic and Computation", "Logic for software engineers.", "Applied Science", None, None, None),
    ("CS 341", "Algorithms", "Algorithm design and analysis.", "Pure Science",
     "CS 240 or 240E; one of CS 245, 245E, SE 212", None, "CS 231"),
    ("PHIL 145", "Critical Thinking", "Reasoning and argument.", "Humanities", None, None, None),
    ("ENGL 109", "Introduction to Academic Writing", "Academic writing.", "Humanities", None, None, None),
]
# course_id, term, class_number, section_code, days, start, end, room, instructor, enrolled, capacity, removed
SECTIONS = [
    ("CS 135", "1261", 5001, "LEC 001", "MWF", "08:30", "09:20", "MC 2065", "Ada Lovelace", 80, 90, False),
    ("CS 135", "1265", 6001, "LEC 001", "TTh", "10:00", "11:20", "MC 2065", "Ada Lovelace", 40, 90, False),
    ("CS 135", "1271", 7001, "LEC 001", "MWF", "08:30", "09:20", "MC 2065", "Grace Hopper", 90, 90, False),
    ("CS 135", "1271", 7002, "LEC 002", "MWF", "10:30", "11:20", "DC 1350", "Grace Hopper", 50, 90, False),
    ("CS 135", "1271", 7003, "TUT 101", "Th", "14:30", "15:20", "MC 4020", None, 20, 30, False),
    ("CS 135", "1271", 7004, "LEC 003", "MWF", "13:30", "14:20", "MC 2066", "Removed Person", 0, 90, True),
    ("PHIL 145", "1271", 7101, "LEC 001", "TTh", "11:30", "12:50", "HH 1101", "Iris Murdoch", 30, 100, False),
]


def _seed(conn: Any) -> None:
    conn.execute(text(
        "INSERT INTO courses (course_id, title, description, breadth_category, prereqs_text, coreqs_text, antireqs_text)"
        " VALUES (:id, :title, :about, :breadth, :pre, :co, :anti)"
    ), [dict(zip(("id", "title", "about", "breadth", "pre", "co", "anti"), row, strict=True)) for row in COURSES])
    conn.execute(text(
        "INSERT INTO sections (course_id, term_code, class_number, section_code, time_days, time_start, time_end, room,"
        " instructor, enrollment_total, enrollment_capacity, is_closed, removed_at)"
        " VALUES (:course, :term, :number, :code, :days, CAST(:start AS time), CAST(:end AS time), :room, :teacher,"
        " :enrolled, :capacity, :enrolled >= :capacity, CASE WHEN :removed THEN now() END)"
    ), [dict(zip(("course", "term", "number", "code", "days", "start", "end", "room", "teacher", "enrolled",
                  "capacity", "removed"), row, strict=True)) for row in SECTIONS])
    conn.execute(text("""
        INSERT INTO course_ratings (course_id, rating_liked, rating_easy, rating_useful, filled_count, uwflow_url)
        VALUES ('CS 135', 0.82, 0.45, 0.80, 1285, 'https://uwflow.com/course/cs135'),
               ('PHIL 145', 0.75, 0.88, 0.60, 140, 'https://uwflow.com/course/phil145'),
               ('ENGL 109', 0.40, 0.70, 0.55, 300, NULL),
               ('CS 341', 0.70, 0.20, 0.90, 900, NULL),
               ('SE 212', 0.50, 0.95, 0.50, 3, NULL)
    """))
    conn.execute(text("""
        INSERT INTO course_graph (source_course_id, target_course_id, relationship_type, logic_type, group_id)
        VALUES ('CS 240', 'CS 341', 'prereq', 'OR', 1), ('CS 240E', 'CS 341', 'prereq', 'OR', 1),
               ('CS 245', 'CS 341', 'prereq', 'OR', 2), ('CS 245E', 'CS 341', 'prereq', 'OR', 2),
               ('SE 212', 'CS 341', 'prereq', 'OR', 2), ('CS 231', 'CS 341', 'antireq', 'AND', NULL),
               ('CS 136', 'CS 240', 'prereq', 'AND', NULL)
    """))


@pytest.fixture
def catalogue(app_database: Engine) -> Iterator[Engine]:
    """The app's database, holding COURSES and SECTIONS, their ratings and requirement edges."""
    clear_term_cache()
    with app_database.begin() as conn:
        _seed(conn)
    try:
        yield app_database
    finally:
        clear_term_cache()
