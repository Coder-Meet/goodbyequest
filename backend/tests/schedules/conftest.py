"""Fixtures for the schedule, watchlist and schedule-assistant tests.

The routes are called through `api_client` (main.app on the disposable
database, as `signed_in_user`). The schedule assistant's model is the
`assistant` fixture: a script standing in for coursematch.rag.agent.query, so
the real deadline handling, storage and usage accounting run around it.
"""

import threading
import time
from collections.abc import Callable, Iterator
from typing import Any

import pytest
from sqlalchemy import Engine

from coursematch.domain.terms import clear_term_cache
from tests.app_harness import add_user
from tests.schedules.scripted_assistant import ScriptedAssistant, reply


@pytest.fixture(autouse=True)
def fresh_term_catalog() -> Iterator[None]:
    """The app keeps supported_terms for a minute; each test reads its own database's."""
    clear_term_cache()
    yield
    clear_term_cache()


@pytest.fixture
def other_user(app_database: Engine) -> int:
    """A second student, whose rows the signed-in one must not reach."""
    return add_user(app_database, clerk_id="user_test_other", email="other@example.com", name="Other Student")


@pytest.fixture
def assistant(app_database: Engine, monkeypatch: pytest.MonkeyPatch) -> ScriptedAssistant:
    from coursematch.rag import agent

    scripted = ScriptedAssistant(app_database)
    monkeypatch.setattr(agent, "query", scripted)
    return scripted


@pytest.fixture
def held_runs() -> Iterator[Callable[[], Callable[[], dict[str, Any]]]]:
    """Outcomes that wait until the test ends, for runs that must outlive their deadline.

    Every one is released at the end and the abandoned runs are waited for,
    so no run outlives its test.
    """
    from coursematch.rag import deadline

    gates: list[threading.Event] = []

    def held() -> Callable[[], dict[str, Any]]:
        gate = threading.Event()
        gates.append(gate)

        def wait() -> dict[str, Any]:
            gate.wait(30)
            return reply("An answer nobody waited for.")

        return wait

    yield held
    for gate in gates:
        gate.set()
    give_up = time.monotonic() + 5
    while deadline.running_agent_runs() and time.monotonic() < give_up:
        time.sleep(0.01)
    assert deadline.running_agent_runs() == 0, "an abandoned assistant run outlived its test"
