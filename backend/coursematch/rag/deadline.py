"""
An overall deadline for one agent run, used by chat and by the schedule assistant.

Cloud Run ends a request at 60 s with a 504, and the frontend gives up at 75 s, but nothing in the
server knew either number: recursion_limit=12 bounds the agent's steps, not its time, so one slow
model call or tool could use the whole minute. The student then got a bare 504 while the run carried
on and saved a reply nobody saw.

run_agent_with_deadline(call, started_at=...) runs `call(config)` in a worker thread and waits until
started_at + AGENT_DEADLINE_SECONDS. If the run has not finished by then it raises
AgentDeadlineExceeded, and the endpoint answers with AGENT_TIMEOUT_MESSAGE through the path it already
uses when the agent raises (same storage, same counting). The deadline counts from when the endpoint
started, so the database work before and after the agent stays inside Cloud Run's 60 s.

What happens to an abandoned run. Python cannot stop a thread, so the run is not killed. Instead:
- It is told to stop. `config` carries a callback handler that raises AgentRunAbandoned at the run's
  next step boundary once the deadline has passed: the next graph node, model call, tool call or
  Vertex retry. A model call or tool already in progress finishes first (a model call is bounded by
  agent.MODEL_CALL_TIMEOUT_SECONDS; a slow tool is not bounded here).
- It cannot write anything the request owns. It is given only the messages and this config, never
  the request's database session, and its result goes nowhere: the endpoint has already stored and
  counted the turn. (A tool it is already running still does that tool's own work.)
- At most MAX_AGENT_RUNS runs exist at once on an instance, abandoned ones included. A request that
  finds every slot taken waits for one until its own deadline, then gets the timeout answer without
  starting a run.

This module imports nothing heavy at import time: main imports chat, and the LLM stack must stay off
the startup path (see main._import_and_build_agent).
"""

import contextvars
import logging
import threading
import time
from typing import Any, Callable

log = logging.getLogger(__name__)

# Cloud Run's request timeout is 60 s. 45 s for the agent leaves 15 s for the work around it.
AGENT_DEADLINE_SECONDS = 45.0

# Agent runs alive at once on one instance, counting runs whose request already gave up.
MAX_AGENT_RUNS = 8

AGENT_TIMEOUT_MESSAGE = (
    "Sorry, this took too long to answer, so I stopped. Please try again in a moment; "
    "a shorter or more specific question usually helps."
)

# What chat and the schedule assistant answer when the run itself fails. Fixed: the exception
# text (credentials, URLs, SQL) goes to the server log only, never to the student (B-53).
AGENT_ERROR_MESSAGE = "I'm sorry, I encountered an error processing your request. Please try again."


class AgentDeadlineExceeded(Exception):
    """The agent did not finish before the endpoint's deadline (or never got a slot to start)."""


class AgentRunAbandoned(Exception):
    """Raised inside an agent run whose request has already been answered, to end it early."""


_slot_lock = threading.Condition()
_running = 0


def running_agent_runs() -> int:
    """Agent runs alive now, including abandoned ones that have not reached a step boundary yet."""
    with _slot_lock:
        return _running


def _take_slot(timeout: float) -> bool:
    global _running
    with _slot_lock:
        if not _slot_lock.wait_for(lambda: _running < MAX_AGENT_RUNS, timeout=max(0.0, timeout)):
            return False
        _running += 1
        return True


def _give_back_slot() -> None:
    global _running
    with _slot_lock:
        _running -= 1
        _slot_lock.notify()


_stop_handler_class = None


def _stop_handler(abandoned: threading.Event):
    """A LangChain callback handler that ends the run at its next step once `abandoned` is set."""
    global _stop_handler_class
    if _stop_handler_class is None:
        from langchain_core.callbacks import BaseCallbackHandler  # imported on first use, not at startup

        class StopWhenAbandoned(BaseCallbackHandler):
            raise_error = True  # LangChain re-raises what this handler raises instead of logging it

            def __init__(self, event: threading.Event):
                self._abandoned = event

            def _check(self, *args: Any, **kwargs: Any) -> None:
                if self._abandoned.is_set():
                    raise AgentRunAbandoned("the request already answered; stopping this agent run")

            on_chain_start = _check
            on_chat_model_start = _check
            on_llm_start = _check
            on_tool_start = _check
            on_retry = _check

        _stop_handler_class = StopWhenAbandoned
    return _stop_handler_class(abandoned)


def run_agent_with_deadline(call: Callable[[dict], Any], *, started_at: float, label: str = "agent") -> Any:
    """Run `call(config)` in a worker thread and return its result, or re-raise what it raised.

    `config` is a LangChain RunnableConfig to pass to the agent's invoke(). Raises
    AgentDeadlineExceeded at time.monotonic() == started_at + AGENT_DEADLINE_SECONDS.
    """
    deadline = started_at + AGENT_DEADLINE_SECONDS
    if deadline - time.monotonic() <= 0:
        log.error("The request used its whole agent deadline before the agent started; %s not started", label)
        raise AgentDeadlineExceeded(f"{label}: the deadline passed before the agent started")
    if not _take_slot(deadline - time.monotonic()):
        log.error("No free agent slot before the deadline (%d runs alive); %s not started", running_agent_runs(), label)
        raise AgentDeadlineExceeded(f"{label}: no free agent slot before the deadline")

    abandoned = threading.Event()
    finished = threading.Event()
    outcome: dict = {}
    try:
        config = {"callbacks": [_stop_handler(abandoned)]}
    except BaseException:
        _give_back_slot()
        raise
    context = contextvars.copy_context()

    def work() -> None:
        try:
            outcome["result"] = context.run(call, config)
        except Exception as exc:
            outcome["error"] = exc
        finally:
            try:
                if abandoned.is_set():
                    error = outcome.get("error")
                    log.warning(
                        "Abandoned %s run ended %.1f s after its deadline (%s); its result was discarded",
                        label, time.monotonic() - deadline, type(error).__name__ if error else "finished",
                    )
            finally:
                _give_back_slot()
                finished.set()

    worker = threading.Thread(target=work, name=f"agent-run-{label}", daemon=True)
    try:
        worker.start()
    except BaseException:
        _give_back_slot()
        raise

    if not finished.wait(max(0.0, deadline - time.monotonic())):
        abandoned.set()
        raise AgentDeadlineExceeded(f"{label} did not finish within {AGENT_DEADLINE_SECONDS:g} s")
    if "error" in outcome:
        raise outcome["error"]
    if "result" not in outcome:  # the worker died of something that is not an Exception
        raise RuntimeError(f"{label} ended without a result")
    return outcome["result"]
