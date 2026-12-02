"""A stand-in for the compiled chat agent, and the messages a real run leaves in its state."""

import threading
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from typing import Any

from langchain_core.messages import AIMessage, BaseMessage, ToolMessage
from langchain_core.outputs import ChatGeneration, LLMResult
from sqlalchemy import Engine, text

LONG = 30.0  # a wait that is never reached; only there so a broken test cannot hang


@dataclass(frozen=True)
class Reports:
    """An outcome that first reports finished model calls to the run's callbacks, as a real run's
    models do, and then ends as `then`."""

    calls: tuple[AIMessage, ...]
    then: "Outcome"


Outcome = dict[str, Any] | BaseException | Callable[[], dict[str, Any]] | Reports


def _report(config: dict[str, Any], message: AIMessage) -> None:
    """What LangChain does when one model call of the run finishes: every callback hears of it."""
    result = LLMResult(generations=[[ChatGeneration(message=message)]])
    for handler in config.get("callbacks") or []:
        handler.on_llm_end(result, run_id=uuid.uuid4())


def reply(content: str, *, input_tokens: int = 1_000, output_tokens: int = 50, reasoning: int = 0,
          model: str | None = "gemini-3.1-flash-lite") -> AIMessage:
    """A model's answer, with the usage and model name Vertex reports on it."""
    usage: dict[str, Any] = {"input_tokens": input_tokens, "output_tokens": output_tokens,
                             "total_tokens": input_tokens + output_tokens + reasoning}
    if reasoning:
        usage["output_token_details"] = {"reasoning": reasoning}
    return AIMessage(content=content, usage_metadata=usage,
                     response_metadata={"model_name": model} if model else {})


def calls(name: str, args: dict[str, Any], call_id: str) -> AIMessage:
    """A model turn that asks for one tool call."""
    return AIMessage(content="", tool_calls=[{"name": name, "args": args, "id": call_id, "type": "tool_call"}])


def tool_result(name: str, content: str, call_id: str, *, failed: bool = False) -> ToolMessage:
    return ToolMessage(content=content, name=name, tool_call_id=call_id, status="error" if failed else "success")


def finished(*messages: BaseMessage, **extra: Any) -> dict[str, Any]:
    """The state a finished run returns: the conversation it was given is left out, as it does not matter here."""
    return {"messages": list(messages), **extra}


class ScriptedAgent:
    """Each run takes the next outcome of the script: a state to return, an exception to raise,
    a function to call (to wait, for example), or model calls to report before one of those.

    While a run is in progress it records what it was given, how many pooled
    connections the app holds, and how many chat threads and messages exist.
    """

    def __init__(self, engine: Engine):
        self._engine = engine
        self._script: list[Outcome] = []
        self.runs: list[list[BaseMessage]] = []
        self.configs: list[dict[str, Any]] = []
        self.connections_held: list[int] = []
        self.rows_while_running: list[tuple[int, int]] = []  # (chat_threads, chat_messages)
        self.started = threading.Event()

    def will(self, *outcomes: Outcome) -> None:
        self._script.extend(outcomes)

    def invoke(self, payload: dict[str, Any], config: dict[str, Any] | None = None) -> dict[str, Any]:
        self.runs.append(list(payload["messages"]))
        self.configs.append(config or {})
        self.connections_held.append(self._engine.pool.checkedout())
        with self._engine.connect() as conn:
            threads, messages = conn.execute(text(
                "SELECT (SELECT COUNT(*) FROM chat_threads), (SELECT COUNT(*) FROM chat_messages)"
            )).one()
        self.rows_while_running.append((threads, messages))
        self.started.set()
        outcome = self._script.pop(0)
        if isinstance(outcome, Reports):
            for message in outcome.calls:
                _report(config or {}, message)
            outcome = outcome.then
        if isinstance(outcome, BaseException):
            raise outcome
        if callable(outcome):
            return outcome()
        return outcome


class Gates:
    """Outcomes that wait until released; every one is released when the test ends."""

    def __init__(self) -> None:
        self._events: list[threading.Event] = []

    def held(self, state: dict[str, Any]) -> tuple[threading.Event, Callable[[], dict[str, Any]]]:
        """An outcome that returns `state` once its event is set, and the event."""
        event = threading.Event()
        self._events.append(event)

        def wait() -> dict[str, Any]:
            event.wait(LONG)
            return state

        return event, wait

    def release_all(self) -> None:
        for event in self._events:
            event.set()
