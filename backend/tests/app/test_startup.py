"""Start-up serves the API and nothing else, keeps building a failed agent, and logs from the first line (B-10, B-17, B-26, B-30).

tests/hotfix/test_startup_agent.py covers the start-up wait for the agent on Cloud Run.
"""

import asyncio
import json
import logging
import os
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path
from typing import TypeVar

import pytest
from fastapi.testclient import TestClient

import main
from coursematch.api import chat
from coursematch.config.settings import REPO_ROOT
from tests.app.support import production_settings

WAIT = 10.0  # bounds a wait that should end at once, so a broken test fails instead of hanging
T = TypeVar("T")


def wait_until(read: Callable[[], T], done: Callable[[T], bool]) -> T:
    """Read until `done` accepts the value; fail after WAIT seconds."""
    deadline = time.monotonic() + WAIT
    while True:
        value = read()
        if done(value):
            return value
        if time.monotonic() > deadline:
            pytest.fail(f"still {value!r} after {WAIT:g} s")
        time.sleep(0.01)


# ── Nothing but the API ────────────────────────────────────────────
@pytest.fixture
def started_elsewhere(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """What the API's start-up used to run besides serving; each call is recorded here."""
    from coursematch.api import watchlist_poller
    from coursematch.database import connection, graph, indexes

    called: list[str] = []
    for module, name in [(watchlist_poller, "start_poller"), (connection, "init_db"),
                         (indexes, "create_hnsw_indexes"), (graph, "populate_search_vectors"),
                         (graph, "populate_course_graph")]:
        monkeypatch.setattr(module, name, lambda *args, _name=name, **kwargs: called.append(_name))
    return called


@pytest.mark.parametrize("role", ["all", "worker", "api"])
def test_starting_the_api_starts_no_poller_and_changes_no_database_whatever_the_role(
    role, scripted_build, started_elsewhere,
):
    """Role "all", the default, used to start a second alert poller and run the schema "migrations"."""
    scripted_build("agent")
    with TestClient(main.create_app(production_settings(DEPLOYMENT_ROLE=role))) as client:
        assert client.get("/livez").status_code == 200
        wait_until(lambda: chat._agent, lambda agent: agent == "agent")
    assert started_elsewhere == []


# ── Building the agent again after a failure ───────────────────────
def test_a_failed_build_is_built_again_until_it_succeeds(scripted_build, caplog):
    build = scripted_build(RuntimeError("no credentials"), RuntimeError("quota"), "agent")
    status = main.AgentBuildStatus()

    async def scenario() -> None:
        await main._retry_agent_build(main._begin_agent_build(), status, delays=(0.0,))

    with caplog.at_level(logging.WARNING, logger="main"):
        asyncio.run(scenario())

    assert build.calls == 3 and chat._agent == "agent"
    assert (status.failures, status.last_error) == (0, None)
    assert caplog.text.count("Agent build failed") == 2


def test_the_pause_before_each_new_build_grows_and_then_stays(scripted_build, caplog):
    scripted_build(*[RuntimeError("down")] * 4, "agent")

    async def scenario() -> None:
        await main._retry_agent_build(main._begin_agent_build(), main.AgentBuildStatus(), delays=(0.001, 0.002, 0.003))

    with caplog.at_level(logging.WARNING, logger="main"):
        asyncio.run(scenario())

    pauses = [record.args[0] for record in caplog.records if record.getMessage().startswith("Building the agent again")]
    assert pauses == [0.001, 0.002, 0.003, 0.003]


def test_status_follows_the_failures_and_clears_on_success():
    status = main.AgentBuildStatus()
    status.record(RuntimeError())
    status.record(TimeoutError())
    assert (status.failures, status.last_error) == (2, "TimeoutError")
    status.record(None)
    assert (status.failures, status.last_error) == (0, None)


def test_stopping_the_retries_leaves_the_first_build_running(no_agent):
    started, release = threading.Event(), threading.Event()

    def build() -> str:
        started.set()
        if not release.wait(WAIT):
            raise RuntimeError("the test never released the build")
        return "agent"

    async def scenario() -> tuple[object, bool]:
        first = main._begin_agent_build(build)
        retries = asyncio.create_task(main._retry_agent_build(first, main.AgentBuildStatus(), delays=(0.0,)))
        await asyncio.to_thread(started.wait, WAIT)
        retries.cancel()
        await asyncio.wait({retries})
        release.set()
        return await first, first.cancelled()

    assert asyncio.run(scenario()) == (None, False)
    assert chat._agent == "agent"


def test_start_up_keeps_building_after_a_failure_and_readyz_follows(scripted_build, monkeypatch):
    build = scripted_build(RuntimeError("no credentials"), "agent")
    monkeypatch.setattr(main, "AGENT_BUILD_RETRY_SECONDS", (0.0,))
    app = main.create_app(production_settings())

    with TestClient(app) as client:
        agent = wait_until(lambda: client.get("/readyz").json()["checks"]["agent"], lambda check: check["ok"])

    assert agent == {"ok": True, "detail": "built"}
    assert build.calls == 2 and app.state.agent_build.failures == 0


def test_shutting_down_stops_the_retries_at_once(scripted_build, monkeypatch):
    scripted_build(RuntimeError("down"))
    monkeypatch.setattr(main, "AGENT_BUILD_RETRY_SECONDS", (3600.0,))
    app = main.create_app(production_settings())

    async def failed_once() -> None:
        while app.state.agent_build.failures < 1:
            await asyncio.sleep(0.01)

    async def scenario() -> None:
        lifespan = main.lifespan(app)
        await asyncio.wait_for(lifespan.__aenter__(), WAIT)
        await asyncio.wait_for(failed_once(), WAIT)
        # Bounded, so a shutdown that waits out the hour-long pause fails here instead of hanging.
        await asyncio.wait_for(lifespan.__aexit__(None, None, None), WAIT)

    asyncio.run(scenario())
    assert app.state.agent_retry_task.cancelled()


# ── Logging ────────────────────────────────────────────────────────
def test_logging_is_set_up_before_the_key_pool_reports(tmp_path: Path):
    """The key pool logs how many keys it loaded when it is imported; without a handler that INFO line was lost."""
    (tmp_path / "api_keys.txt").write_text("".join(f"K{i:031d}\n" for i in range(60)))
    environment = {**os.environ, "PYTHONPATH": str(REPO_ROOT), "PROJECT_ROOT": str(tmp_path)}

    result = subprocess.run([sys.executable, "-c", "import main"], check=False, cwd=tmp_path, env=environment,
                            capture_output=True, text=True, timeout=120)

    assert result.returncode == 0, result.stderr[-3000:]
    lines = [json.loads(line) for line in result.stderr.splitlines() if line.startswith("{")]
    pool = [line for line in lines if line["logger"] == "coursematch.api.uw_api_pool"]
    assert pool and (pool[0]["severity"], pool[0]["message"]) == ("INFO", "Loaded 60 UW API keys")


def test_a_process_that_set_up_logging_keeps_it():
    root = logging.getLogger()
    before = list(root.handlers)
    assert before, "pytest captures logs through handlers on the root logger"
    main._configure_logging()
    assert root.handlers == before
