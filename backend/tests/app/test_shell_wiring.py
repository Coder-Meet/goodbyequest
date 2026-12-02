"""What main.py takes from the packages: WP-06's alert routes, WP-08's Clerk key warm-up, WP-09's agent readiness.

Each test fails if main.py goes back to what it had before: its own alert toggle and test-notify route,
no key warm-up (or one at import, or in a probe), or reading chat's private agent global.
"""

import importlib.util
import sys
import threading
from collections.abc import Callable

import pytest
from fastapi import FastAPI
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

import main
from coursematch.api import chat, deps, watchlist_notify
from coursematch.config.settings import REPO_ROOT, Settings
from coursematch.database.connection import SCHEMA_REVISION, SchemaState
from tests.app.support import ScriptedBuild, production_settings
from tests.app.test_app_factory import limit_of, requires_sign_in

WAIT = 10.0  # bounds a wait that should end at once, so a broken test fails instead of hanging
FAKE_KEYS = 3  # tests/offline.py loads three fake UW keys
ALERT_TOGGLE = ("POST", "/api/watchlist/{item_id}/notify")
SAMPLE_ALERTS = ("POST", "/api/watchlist/test-notify")


def served(app: FastAPI, method: str, path: str) -> list[APIRoute]:
    return [route for route in app.routes
            if isinstance(route, APIRoute) and route.path == path and method in route.methods]


# ── WP-06's alert routes ───────────────────────────────────────────
def test_the_alert_toggle_is_watchlist_notifys_and_carries_the_signed_in_limit():
    [route] = served(main.create_app(production_settings()), *ALERT_TOGGLE)
    assert route.endpoint is watchlist_notify.set_watch_alert
    assert (limit_of(route), requires_sign_in(route)) == ("limit_signed_in", True)
    assert not hasattr(main, "toggle_watchlist_notify"), "main.py's own toggle kept the generation (B-04)"


@pytest.mark.parametrize("environment, flag", [("staging", "1"), ("staging", "0"), ("production", "1")])
def test_the_sample_alert_route_is_watchlist_notifys_and_only_where_dev_routes_are(environment, flag):
    settings = Settings(ENVIRONMENT=environment, ENABLE_TEST_NOTIFY=flag)
    routes = served(main.create_app(settings), *SAMPLE_ALERTS)
    assert bool(routes) is settings.dev_routes_enabled
    for route in routes:
        assert route.endpoint is watchlist_notify.send_sample_alerts
        assert (limit_of(route), requires_sign_in(route)) == ("limit_signed_in", True)


# ── WP-08's Clerk keys ─────────────────────────────────────────────
@pytest.fixture
def clerk_down(monkeypatch: pytest.MonkeyPatch) -> None:
    """Clerk's keys could not be fetched once; deps' own store reports it."""

    def fetch() -> object:
        raise RuntimeError("clerk is down")

    store = deps.ClerkSigningKeys(fetch)
    monkeypatch.setattr(deps, "_signing_keys", store)
    with pytest.raises(deps.SigningKeysUnavailable):
        store.refresh()


@pytest.mark.usefixtures("clerk_down", "agent_ready")
def test_health_reports_clerks_keys_and_readiness_ignores_them():
    app = main.create_app(production_settings(UW_MIN_KEYS=str(FAKE_KEYS)))
    app.state.database_probe = main.DatabaseProbe(lambda: SchemaState(SCHEMA_REVISION), timeout=WAIT)
    client = TestClient(app)

    assert client.get("/health").json()["clerk_keys"] == {
        "loaded": False, "last_refresh": None, "last_error": "RuntimeError: clerk is down",
    }
    ready = client.get("/readyz")
    assert ready.status_code == 200, "Clerk being down must never keep a revision from traffic"
    assert "clerk" not in ready.text


@pytest.fixture
def warm_calls(monkeypatch: pytest.MonkeyPatch) -> tuple[list[tuple[str, bool]], threading.Event]:
    """Replaces the key warm-up main.py starts; records the thread each call ran in (its name, daemon or not)."""
    calls: list[tuple[str, bool]] = []
    called = threading.Event()

    def warm() -> None:
        thread = threading.current_thread()
        calls.append((thread.name, thread.daemon))
        called.set()

    monkeypatch.setattr(main, "warm_signing_keys", warm)
    return calls, called


def test_start_up_warms_clerks_keys_in_a_daemon_thread_of_its_own(
    scripted_build: Callable[..., ScriptedBuild], warm_calls: tuple[list[tuple[str, bool]], threading.Event],
):
    calls, called = warm_calls
    scripted_build("agent")
    app = main.create_app(production_settings())
    assert calls == [], "building the app starts nothing"

    with TestClient(app):
        assert called.wait(WAIT)

    assert calls == [("clerk-keys", True)]


def test_importing_main_neither_fetches_clerks_keys_nor_starts_their_thread(monkeypatch: pytest.MonkeyPatch):
    """main.py is executed afresh, as a module of its own name, with the warm-up recorded."""
    fetched: list[str] = []
    started: list[object] = []

    class RecordingThread(threading.Thread):
        def start(self) -> None:
            started.append(self._target)
            super().start()

    def warm() -> None:
        fetched.append(threading.current_thread().name)

    monkeypatch.setattr(deps, "warm_signing_keys", warm)
    monkeypatch.setattr(threading, "Thread", RecordingThread)
    spec = importlib.util.spec_from_file_location("main_import_probe", REPO_ROOT / "main.py")
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    monkeypatch.setitem(sys.modules, spec.name, module)
    spec.loader.exec_module(module)

    assert module.warm_signing_keys is warm, "the fresh import took the recorded warm-up"
    assert warm not in started and fetched == []


# ── WP-09's agent readiness ────────────────────────────────────────
@pytest.mark.parametrize("ready", [True, False])
def test_readiness_is_what_chat_says_whatever_its_private_global_holds(ready: bool, monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(chat, "_agent", None if ready else object())  # the opposite of what chat reports
    monkeypatch.setattr(chat, "agent_ready", lambda: ready)
    client = TestClient(main.create_app(production_settings()))

    assert main._agent_ready() is ready
    assert client.get("/health").json()["agent_ready"] is ready
    assert client.get("/readyz").json()["checks"]["agent"]["ok"] is ready
