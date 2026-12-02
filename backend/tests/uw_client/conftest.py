"""Offline harness for the UW client tests.

Run from the repo root:  python -m pytest tests/uw_client -q -p no:cacheprovider

- Before anything from `coursematch` is imported, the environment points the project root at a
  folder with no key file, clears the UW and Resend keys and names a database on a closed local
  port, so no `.env` value and no real key file can be used. Test modules import the client only
  inside the `uw` fixture, which first moves into that folder: settings read `.env` from the
  working directory, and the folder holds none. So a combined run with tests/hotfix keeps that
  suite's own environment, and a run started next to a real `.env` never reads it.
- Sockets are disabled for every test here; UW is faked with `responses` at the adapter level.
- Each test gets a fresh key pool, breaker and caches, so no state leaks between tests.
- The client never really sleeps in a test that uses `sleeps`: each sleep moves the frozen clock
  on instead, so time spent waiting is taken from the caller's deadline as it would be.
"""

from __future__ import annotations

import json
import os
import threading
import time
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from types import ModuleType
from typing import Any

import pytest
import pytest_socket
import responses
from freezegun import freeze_time
from freezegun.api import FrozenDateTimeFactory

FIXTURES = Path(__file__).parent / "fixtures"
CLASS_SCHEDULES = Path(__file__).parents[1] / "fixtures" / "uw_class_schedules"
UW = "https://openapi.data.uwaterloo.ca"
FAKE_KEYS = tuple(f"FAKEKEY{i:025d}" for i in range(3))  # 32 characters, not real keys
NOW = datetime(2026, 11, 19, 15, 0, tzinfo=UTC)

# A folder in the tree rather than a temporary one, so an interrupted run leaves nothing behind.
_KEYLESS_ROOT = FIXTURES / "project_root"
for _name in ("api_keys.txt", ".env", ".env.local"):
    if (_KEYLESS_ROOT / _name).exists():
        raise RuntimeError(f"{_KEYLESS_ROOT} must not hold a {_name}")
os.environ.update({
    "PROJECT_ROOT": str(_KEYLESS_ROOT),
    "UW_API_KEY": "",
    "RESEND_API_KEY": "",
    "DATABASE_URL": "postgresql://uw_client_test:unused@127.0.0.1:9/unused",
    "ENVIRONMENT": "test",
    "DEPLOYMENT_ROLE": "api",
})


def fixture_json(name: str) -> Any:
    return json.loads((FIXTURES / name).read_text())


def class_schedules(name: str) -> list[dict[str, Any]]:
    return json.loads((CLASS_SCHEDULES / name).read_text())


@pytest.fixture(autouse=True)
def _no_sockets() -> Iterator[None]:
    pytest_socket.disable_socket(allow_unix_socket=True)
    yield
    pytest_socket.enable_socket()


@pytest.fixture
def uw(monkeypatch: pytest.MonkeyPatch) -> ModuleType:
    """The client module with fresh state: three fake keys and a budget too large to bind."""
    monkeypatch.chdir(_KEYLESS_ROOT)  # before the first import, which reads the settings
    from coursematch.api import uw_api_pool

    monkeypatch.setattr(uw_api_pool, "_pool", uw_api_pool.KeyPool(FAKE_KEYS, rate_per_s=1e6, burst=10**6))
    monkeypatch.setattr(uw_api_pool, "_breaker", uw_api_pool.CircuitBreaker())
    monkeypatch.setattr(uw_api_pool, "_cache", uw_api_pool.TtlCache(512))
    monkeypatch.setattr(uw_api_pool, "_course_lists", uw_api_pool.TtlCache(1024))
    return uw_api_pool


@pytest.fixture
def use_pool(uw: ModuleType, monkeypatch: pytest.MonkeyPatch) -> Callable[..., Any]:
    """Replace the pool: use_pool(keys, max_per_key=..., rate_per_s=..., burst=...)."""

    def install(keys: tuple[str, ...] = FAKE_KEYS, **options: Any) -> Any:
        options.setdefault("rate_per_s", 1e6)
        options.setdefault("burst", 10**6)
        pool = uw.KeyPool(keys, **options)
        monkeypatch.setattr(uw, "_pool", pool)
        return pool

    return install


@pytest.fixture
def uw_mock() -> Iterator[responses.RequestsMock]:
    with responses.RequestsMock(assert_all_requests_are_fired=False) as mock:
        yield mock


def keys_sent(mock: responses.RequestsMock) -> list[str]:
    return [call.request.headers["x-api-key"] for call in mock.calls]


@pytest.fixture
def clock() -> Iterator[FrozenDateTimeFactory]:
    """Time frozen at NOW; only `clock.tick()` and the client's sleeps (with `sleeps`) move it."""
    with freeze_time(NOW) as frozen:
        yield frozen


@dataclass(frozen=True)
class Sleep:
    seconds: float
    locks_held: tuple[str, ...]


@dataclass
class Sleeps:
    """Every time.sleep the client made. Each one moves the clock on by the time asked for plus
    `late_by`: how much later than asked a thread wakes (a GC pause, CPU steal)."""

    calls: list[Sleep] = field(default_factory=list)
    late_by: float = 0.0


@pytest.fixture
def sleeps(uw: ModuleType, clock: FrozenDateTimeFactory, monkeypatch: pytest.MonkeyPatch) -> Sleeps:
    """Record each time.sleep the client makes, with the client's locks held at that moment, and
    move the frozen clock on instead of waiting.

    A test that uses this takes its time from `clock` and must not call freeze_time itself: the
    inner freeze would hide every move of this clock, so a sleep under one fails the test.
    """
    recorded = Sleeps()
    guard = threading.Lock()

    def sleep(seconds: float) -> None:
        held = tuple(name for name, lock in (
            ("pool", uw._pool._lock), ("breaker", uw._breaker._lock),
            ("cache", uw._cache._lock), ("course_lists", uw._course_lists._lock),
        ) if lock.locked())
        with guard:
            recorded.calls.append(Sleep(seconds, held))
            before = time.monotonic()
            clock.tick(seconds + recorded.late_by)
            moved = time.monotonic() - before
            assert moved == pytest.approx(seconds + recorded.late_by, abs=1e-6), (
                "the clock did not move: take time from the `clock` fixture, not freeze_time")

    monkeypatch.setattr(time, "sleep", sleep)
    return recorded
