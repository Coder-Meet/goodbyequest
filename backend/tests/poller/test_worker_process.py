"""The worker's process and the poll loop (B-10): a poller that dies or stalls ends the process with a
non-zero exit, for systemd to restart it; a failed cycle does not end the loop.

The real cycle never runs here: `_check_and_notify`, the database check and the thread are stand-ins.
"""

import logging
import signal
import threading
import time
from collections.abc import Callable, Iterator
from typing import Any

import pytest

import worker.main as worker_main
from coursematch.api import watchlist_poller as poller
from coursematch.api.watchlist_poller import CycleReport


@pytest.fixture(autouse=True)
def quick_watchdog(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(worker_main, "WATCHDOG_INTERVAL_SECONDS", 0.01)


@pytest.fixture
def running_thread() -> Iterator[threading.Thread]:
    release = threading.Event()
    thread = threading.Thread(target=release.wait, name="stand-in poller", daemon=True)
    thread.start()
    yield thread
    release.set()
    thread.join(5)


GIVE_UP = 100


def ages(stop: threading.Event, *values: float) -> Callable[[], float]:
    """The poller's age at each check, then the last one; after GIVE_UP checks it sets `stop`, so a
    watchdog that missed what it should have seen ends with 0 instead of waiting for ever."""
    remaining, checks = list(values), [0]

    def age() -> float:
        checks[0] += 1
        if checks[0] >= GIVE_UP:
            stop.set()
        return remaining.pop(0) if len(remaining) > 1 else remaining[0]

    return age


# ── The watchdog ───────────────────────────────────────────────────
def test_a_poller_whose_cycles_stop_completing_ends_the_process_with_1(running_thread, caplog):
    stop = threading.Event()
    with caplog.at_level(logging.ERROR, logger="coursematch.worker"):
        code = worker_main.watch_poller(running_thread, stop, seconds_since_cycle=ages(stop, 10, 200, 300, 301),
                                        limit_seconds=300)
    assert code == 1
    assert "No watchlist poller cycle has completed in 301 s (limit 300 s)" in caplog.text


def test_a_poller_thread_that_ended_ends_the_process_with_1(caplog):
    finished = threading.Thread(target=lambda: None)
    finished.start()
    finished.join()
    stop = threading.Event()
    with caplog.at_level(logging.ERROR, logger="coursematch.worker"):
        assert worker_main.watch_poller(finished, stop, seconds_since_cycle=ages(stop, 0), limit_seconds=300) == 1
    assert "thread has ended" in caplog.text


def test_the_watchdog_waits_while_cycles_complete_and_ends_with_0_when_asked_to_stop(running_thread):
    stop = threading.Event()
    checks: list[float] = []

    def age() -> float:
        checks.append(30.0)
        if len(checks) == 5:
            stop.set()
        return 30.0

    assert worker_main.watch_poller(running_thread, stop, seconds_since_cycle=age, limit_seconds=300) == 0
    assert len(checks) == 5


# ── main() ─────────────────────────────────────────────────────────
class StandIns:
    """What main() reaches, recorded: logging set-up, the database check, the poller, the signals."""

    def __init__(self, monkeypatch: pytest.MonkeyPatch, thread: threading.Thread, *, database_up: bool = True,
                 age: float = 0.0):
        from coursematch.database import connection

        self.calls: list[str] = []
        self.handlers: dict[int, Callable[..., Any]] = {}
        monkeypatch.setattr(worker_main, "setup_logging", lambda: self.calls.append("setup_logging"))
        monkeypatch.setattr(connection, "test_connection", lambda: self.calls.append("test_connection") or database_up)
        monkeypatch.setattr(worker_main.signal, "signal", lambda signum, handler: self.handlers.update({signum: handler}))
        checks = [0]

        def poller_age() -> float:
            checks[0] += 1
            if checks[0] == GIVE_UP:  # SIGTERM, so that a watchdog which misses a stall still ends
                self.handlers[signal.SIGTERM](signal.SIGTERM, None)
            return age

        monkeypatch.setattr(poller.progress, "age_seconds", poller_age)

        def start() -> threading.Thread:
            self.calls.append("start_poller")
            if age == 0.0:  # a healthy poller: SIGTERM arrives while it runs
                self.handlers[signal.SIGTERM](signal.SIGTERM, None)
            return thread

        monkeypatch.setattr(poller, "start_poller", start)
        monkeypatch.setattr(poller, "stop_poller", lambda timeout: self.calls.append(f"stop_poller({timeout:g})") or True)


def test_main_sets_up_logging_first_and_stops_the_poller_on_sigterm(monkeypatch, running_thread):
    stand_ins = StandIns(monkeypatch, running_thread)

    assert worker_main.main() == 0
    assert stand_ins.calls == ["setup_logging", "test_connection", "start_poller", "stop_poller(30)"]
    assert set(stand_ins.handlers) == {signal.SIGTERM, signal.SIGINT}


def test_main_exits_1_without_starting_the_poller_when_the_database_is_unreachable(monkeypatch, running_thread):
    stand_ins = StandIns(monkeypatch, running_thread, database_up=False)

    assert worker_main.main() == 1
    assert stand_ins.calls == ["setup_logging", "test_connection"]


def test_main_exits_1_when_the_poller_stalls(monkeypatch, running_thread):
    stand_ins = StandIns(monkeypatch, running_thread, age=10_000.0)

    assert worker_main.main() == 1
    assert "stop_poller(30)" not in stand_ins.calls, "a stalled cycle is not waited for"


# ── The loop ───────────────────────────────────────────────────────
def test_a_failed_cycle_is_logged_and_the_next_one_runs(monkeypatch, caplog):
    monkeypatch.setattr(poller, "POLL_INTERVAL_SECONDS", 0.01)
    stop = threading.Event()
    cycles: list[int] = []

    def cycle() -> int:
        cycles.append(1)
        if len(cycles) == 1:
            raise RuntimeError("the database went away")
        stop.set()
        return 0

    monkeypatch.setattr(poller, "_check_and_notify", cycle)
    with caplog.at_level(logging.ERROR, logger="coursematch.watchlist_poller"):
        poller.run_forever(stop)

    assert len(cycles) == 2
    assert "Watchlist poll cycle failed" in caplog.text


def test_one_poller_thread_runs_until_it_is_stopped(monkeypatch):
    monkeypatch.setattr(poller, "POLL_INTERVAL_SECONDS", 0.01)
    cycled = threading.Event()
    monkeypatch.setattr(poller, "_check_and_notify", lambda: cycled.set() or 0)

    thread = poller.start_poller()
    try:
        assert poller.start_poller() is thread, "a second call while it runs starts nothing"
        assert cycled.wait(5)
    finally:
        assert poller.stop_poller(5)
    assert not thread.is_alive()


def test_only_a_cycle_whose_heartbeat_was_recorded_counts_as_completed(monkeypatch):
    monkeypatch.setattr(poller, "check_watchlist", lambda *args, **kwargs: CycleReport(sent=2, wrote=True))
    monkeypatch.setattr(poller.progress, "_at", time.monotonic() - 10_000)  # long ago, whatever the uptime

    def refused(name: str, **detail: int) -> None:
        raise ConnectionError("no database")

    monkeypatch.setattr(poller, "beat", refused)
    assert poller._check_and_notify() == 2
    assert poller.progress.age_seconds() > 1000

    recorded: list[dict[str, int]] = []
    monkeypatch.setattr(poller, "beat", lambda name, **detail: recorded.append({"name": name, **detail}))
    poller._check_and_notify()
    assert poller.progress.age_seconds() < 5
    assert recorded == [{"name": "watchlist-poller", "armed": 0, "checked": 0, "skipped": 0, "sent": 2, "failed": 0,
                         "stopped": 0}]


def test_a_cycle_on_the_kept_watch_list_completes_without_touching_the_database(monkeypatch):
    """Most cycles use the WatchList's copy: no heartbeat write, so the database can sleep, yet the cycle counts."""
    monkeypatch.setattr(poller, "check_watchlist", lambda *args, **kwargs: CycleReport(armed=1, checked=1))
    monkeypatch.setattr(poller.progress, "_at", time.monotonic() - 10_000)

    def no_database(name: str, **detail: int) -> None:
        raise AssertionError("a cycle on the kept copy must not write the heartbeat")

    monkeypatch.setattr(poller, "beat", no_database)
    assert poller._check_and_notify() == 0
    assert poller.progress.age_seconds() < 5
