"""
Startup waits for the chat agent.

Cloud Run throttles CPU once an instance has started, so an agent that is still
building when the port opens takes minutes to finish and chat answers "warming
up" meanwhile. These tests pin the order: on Cloud Run the agent is registered
before the lifespan yields (which is when uvicorn opens the port), the wait
never outlasts the startup probe, and a timeout or a failed build never stops
the app from starting.

Builds here are gated on threading.Event objects, not on sleeps, so the tests
do not depend on how fast the machine is.
"""

import asyncio
import threading
import time

import pytest

import main
from coursematch.api import chat

LONG = 60.0  # a wait that is never reached; only there so a broken test cannot hang


@pytest.fixture(autouse=True)
def restore_agent():
    before = chat._agent
    chat.set_agent(None)
    yield
    chat.set_agent(before)


class GatedBuild:
    """A build that reports when it starts and finishes only when released."""

    def __init__(self, result="agent"):
        self.result = result
        self.started = threading.Event()
        self.release = threading.Event()
        self.thread = None

    def __call__(self):
        self.thread = threading.current_thread()
        self.started.set()
        if not self.release.wait(LONG):
            raise RuntimeError("the test never released the build")
        return self.result


def instant(result="agent"):
    return lambda: result


# ── The wait itself ────────────────────────────────────────────────
def test_waiting_returns_only_after_the_agent_is_registered():
    build = GatedBuild("built")

    async def scenario():
        task = main._begin_agent_build(build)
        waiter = asyncio.create_task(main._wait_for_agent(task, LONG))
        await asyncio.to_thread(build.started.wait, LONG)
        await asyncio.sleep(0)
        still_waiting = not waiter.done()
        build.release.set()
        await waiter
        return still_waiting, chat._agent

    assert asyncio.run(scenario()) == (True, "built")


def test_a_timeout_does_not_cancel_the_build(caplog):
    build = GatedBuild("late")

    async def scenario():
        task = main._begin_agent_build(build)
        await main._wait_for_agent(task, 0.05)   # the build cannot finish: it is not released yet
        at_return, done_at_return = chat._agent, task.done()
        build.release.set()
        await task
        return at_return, done_at_return, chat._agent, task.cancelled()

    with caplog.at_level("WARNING", logger="main"):
        at_return, done_at_return, at_end, cancelled = asyncio.run(scenario())
    assert at_return is None and done_at_return is False   # the app starts without the agent ...
    assert at_end == "late" and cancelled is False          # ... and the build still registers it
    assert "Agent not ready after 0.05 s" in caplog.text


def test_zero_wait_returns_at_once_and_the_build_carries_on():
    build = GatedBuild("background")

    async def scenario():
        task = main._begin_agent_build(build)
        await main._wait_for_agent(task, 0)
        at_return = chat._agent
        build.release.set()
        await task
        return at_return, chat._agent

    assert asyncio.run(scenario()) == (None, "background")


def test_a_failed_build_does_not_stop_startup(caplog):
    def broken():
        raise RuntimeError("no credentials")

    async def scenario():
        task = main._begin_agent_build(broken)
        await main._wait_for_agent(task, LONG)
        return task.done(), task.exception()

    with caplog.at_level("ERROR", logger="main"):
        done, error = asyncio.run(scenario())
    assert done is True and error is None
    assert chat._agent is None
    assert "Agent build failed: no credentials" in caplog.text
    assert "RuntimeError" in caplog.text  # the traceback is logged, not only the message


def test_the_build_runs_off_the_event_loop():
    build = GatedBuild()

    async def scenario():
        task = main._begin_agent_build(build)
        # Only a free event loop can run this coroutine and release the build.
        # If the build held the loop, it would wait out its own timeout and raise.
        await asyncio.to_thread(build.started.wait, LONG)
        build.release.set()
        await task
        return threading.current_thread()

    loop_thread = asyncio.run(scenario())
    assert build.thread is not None and build.thread is not loop_thread
    assert chat._agent == "agent"


# ── How long startup may wait ──────────────────────────────────────
@pytest.mark.parametrize("on_cloud_run, raw, expected", [
    (True, None, main.AGENT_STARTUP_WAIT_CLOUD_RUN),
    (True, "", main.AGENT_STARTUP_WAIT_CLOUD_RUN),
    (True, "   ", main.AGENT_STARTUP_WAIT_CLOUD_RUN),
    (True, "abc", main.AGENT_STARTUP_WAIT_CLOUD_RUN),
    (True, "nan", main.AGENT_STARTUP_WAIT_CLOUD_RUN),
    (True, "inf", main.AGENT_STARTUP_WAIT_CLOUD_RUN),
    (True, "0", 0.0),
    (True, "-5", 0.0),
    (True, "30", 30.0),
    (True, " 12.5 ", 12.5),
    (True, "999", main.AGENT_STARTUP_WAIT_MAX),
    (True, "215", 215.0),
    # Off Cloud Run (local development) the default is not to wait.
    (False, None, 0.0),
    (False, "abc", 0.0),
    (False, "30", 30.0),
])
def test_wait_seconds_from_the_environment(monkeypatch, on_cloud_run, raw, expected):
    if on_cloud_run:
        monkeypatch.setenv("K_SERVICE", "coursematch-api")
    else:
        monkeypatch.delenv("K_SERVICE", raising=False)
    if raw is None:
        monkeypatch.delenv("AGENT_STARTUP_WAIT_SECONDS", raising=False)
    else:
        monkeypatch.setenv("AGENT_STARTUP_WAIT_SECONDS", raw)
    assert main._agent_startup_wait_seconds() == expected


@pytest.mark.parametrize("seconds_since_start, expected", [
    (0, 215.0),      # 240 s probe less the 25 s margin
    (15, 200.0),
    (100, 115.0),
    (215, 0.0),
    (500, 0.0),      # never negative
])
def test_startup_time_left_counts_from_process_start(monkeypatch, seconds_since_start, expected):
    # The clock value is whatever the machine's uptime happens to be, so this
    # is float arithmetic on an arbitrary number: compare with a tolerance.
    # (An exact comparison passed on one machine and failed in the build.)
    for process_start in (0.0, 219.248037686, 86_400.1, 1_234_567.891):
        monkeypatch.setattr(main, "_PROCESS_START", process_start)
        left = main._startup_seconds_left(now=process_start + seconds_since_start)
        assert left == pytest.approx(expected, abs=1e-6), process_start
        assert left >= 0.0


def test_the_process_start_is_taken_before_the_heavy_imports():
    source = open(main.__file__).read()
    assert source.index("_PROCESS_START = time.monotonic()") < source.index("import anyio")
    assert source.index("_PROCESS_START = time.monotonic()") < source.index("from fastapi import")


def test_the_configured_wait_is_capped_by_the_startup_probe():
    assert main.STARTUP_PROBE_SECONDS == 240.0  # the TCP startup probe on the Cloud Run service
    assert main.AGENT_STARTUP_WAIT_MAX == main.STARTUP_PROBE_SECONDS - main.STARTUP_PROBE_MARGIN_SECONDS
    assert 0 < main.AGENT_STARTUP_WAIT_CLOUD_RUN <= main.AGENT_STARTUP_WAIT_MAX


# ── The lifespan: the agent is there when the port opens ───────────
def run_lifespan(monkeypatch, build, *, cloud_run=True, wait=None, before_yield=None, started_ago=0.0):
    monkeypatch.setattr(main, "_import_and_build_agent", build)
    # The real value is when this test process imported main, which can be
    # minutes ago in a long run; pin it so the probe budget is what the test says.
    monkeypatch.setattr(main, "_PROCESS_START", time.monotonic() - started_ago)
    if cloud_run:
        monkeypatch.setenv("K_SERVICE", "coursematch-api")
    else:
        monkeypatch.delenv("K_SERVICE", raising=False)
    if wait is None:
        monkeypatch.delenv("AGENT_STARTUP_WAIT_SECONDS", raising=False)
    else:
        monkeypatch.setenv("AGENT_STARTUP_WAIT_SECONDS", wait)

    async def scenario():
        if before_yield is not None:
            asyncio.get_running_loop().call_later(0.2, before_yield)
        async with main.lifespan(main.app):
            # uvicorn opens the port at this point
            at_yield = chat._agent
            if isinstance(build, GatedBuild):
                build.release.set()
            await main.app.state.agent_task
        return at_yield, chat._agent

    return asyncio.run(scenario())


def test_on_cloud_run_the_lifespan_yields_with_the_agent_ready(monkeypatch):
    build = GatedBuild("ready")
    # Released a moment after startup begins: the lifespan must still be waiting then.
    assert run_lifespan(monkeypatch, build, before_yield=build.release.set) == ("ready", "ready")


def test_off_cloud_run_the_lifespan_does_not_wait(monkeypatch):
    assert run_lifespan(monkeypatch, GatedBuild("ready"), cloud_run=False) == (None, "ready")


def test_the_lifespan_can_be_told_not_to_wait(monkeypatch):
    assert run_lifespan(monkeypatch, GatedBuild("ready"), wait="0") == (None, "ready")


def test_the_lifespan_does_not_wait_when_the_probe_time_is_used_up(monkeypatch):
    assert run_lifespan(monkeypatch, GatedBuild("ready"), started_ago=230) == (None, "ready")


def test_the_lifespan_starts_when_the_build_fails(monkeypatch):
    def broken():
        raise RuntimeError("boom")

    assert run_lifespan(monkeypatch, broken) == (None, None)


def test_the_build_starts_before_the_database_check(monkeypatch):
    # An unreachable database takes 10 s or more to give up. The build must
    # already be running by then, not queued behind the check.
    build = GatedBuild("ready")
    seen = {}

    def slow_database_check():
        seen["build_running"] = build.started.wait(20)
        seen["thread"] = threading.current_thread()
        return False

    monkeypatch.setattr(main, "test_connection", slow_database_check)
    result = run_lifespan(monkeypatch, build, wait="0")
    assert result == (None, "ready")
    assert seen["build_running"] is True
    assert seen["thread"] is not threading.main_thread()  # the check is off the event loop
