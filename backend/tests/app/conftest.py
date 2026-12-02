"""Fixtures for the app shell's tests (main.py, settings, request limits).

Each test builds its own app with `main.create_app` from settings it chooses, so nothing depends on
how `main.app` was built for the rest of the session. A test that starts an app (runs its lifespan)
replaces the agent build first: the real one imports the whole LLM stack.
"""

import os
from collections.abc import Callable, Iterator

import pytest

import main
from coursematch.api import chat
from tests.app.support import ScriptedBuild

CREDENTIALS = "GOOGLE_APPLICATION_CREDENTIALS"


@pytest.fixture(autouse=True)
def restore_google_credentials() -> Iterator[None]:
    """Settings() sets or removes GOOGLE_APPLICATION_CREDENTIALS; the variable is put back as it was after each test.

    (monkeypatch.delenv of an unset variable records nothing, so it would not undo a later set.)
    """
    before = os.environ.get(CREDENTIALS)
    yield
    if before is None:
        os.environ.pop(CREDENTIALS, None)
    else:
        os.environ[CREDENTIALS] = before


@pytest.fixture
def no_agent(monkeypatch: pytest.MonkeyPatch) -> None:
    """Chat has no agent during the test; whatever it had is put back afterwards."""
    monkeypatch.setattr(chat, "_agent", None)


@pytest.fixture
def agent_ready(monkeypatch: pytest.MonkeyPatch) -> object:
    agent = object()
    monkeypatch.setattr(chat, "_agent", agent)
    return agent


@pytest.fixture
def scripted_build(monkeypatch: pytest.MonkeyPatch, no_agent: None) -> Callable[..., ScriptedBuild]:
    """Install a ScriptedBuild as the agent build: `scripted_build("agent")`, `scripted_build(RuntimeError(), "agent")`."""

    def install(*outcomes: object) -> ScriptedBuild:
        build = ScriptedBuild(*outcomes)
        monkeypatch.setattr(main, "_import_and_build_agent", build)
        return build

    return install
