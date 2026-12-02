"""Fixtures for the chat tests.

Routes are called through `api_client` (main.app on the disposable database,
as `signed_in_user`). The agent is `agent`, a scripted stand-in for the
compiled graph (tests/chat/scripted_agent.py), so the endpoint's own deadline
handling, storage, accounting and card building run around it. Tests of the
usage meter build the real graph on the shared `chat_model` instead.
"""

import time
from collections.abc import Iterator

import pytest
from sqlalchemy import Engine

from coursematch.domain.terms import clear_term_cache
from coursematch.rag import deadline
from tests.chat.scripted_agent import Gates, ScriptedAgent

SHORT_DEADLINE = 0.5  # seconds, instead of 45, for runs that must time out


@pytest.fixture(autouse=True)
def fresh_term_catalog() -> Iterator[None]:
    """The app keeps supported_terms for a minute; each test reads its own database's."""
    clear_term_cache()
    yield
    clear_term_cache()


@pytest.fixture
def agent(app_database: Engine) -> ScriptedAgent:
    return ScriptedAgent(app_database)


@pytest.fixture
def chat_agent(agent: ScriptedAgent) -> ScriptedAgent:
    """api_client serves chat with the scripted agent (overrides tests/conftest.py's)."""
    return agent


@pytest.fixture
def short_deadline(monkeypatch: pytest.MonkeyPatch) -> float:
    monkeypatch.setattr(deadline, "AGENT_DEADLINE_SECONDS", SHORT_DEADLINE)
    return SHORT_DEADLINE


@pytest.fixture
def gates() -> Iterator[Gates]:
    """Held outcomes, all released at the end; then no abandoned run may outlive the test."""
    held = Gates()
    yield held
    held.release_all()
    give_up = time.monotonic() + 5
    while deadline.running_agent_runs() and time.monotonic() < give_up:
        time.sleep(0.01)
    assert deadline.running_agent_runs() == 0, "an abandoned chat run outlived its test"
