"""scripts/smoke.py, the deploy's gate: traffic moves only to a revision that answers ready on the
pushed commit, is alive, serves an active term, keeps its docs closed and, with the canary
token, gets a real answer from the model (B-19, B-12, B-17, B-48).

The script runs as the workflow runs it, a separate process, against a scripted API on
127.0.0.1. The deadline logic is also driven with a fake clock, so no test waits for it.
"""

import importlib.util
import os
import re
import socket
import subprocess
import sys
import threading
from types import ModuleType

import pytest

from tests.deploy.scripted_api import (
    CHAT_MODEL,
    THREAD_ID,
    Answer,
    Redirect,
    ScriptedApi,
    chat_routes,
    closed_port_url,
    healthy_routes,
    readiness,
    repeat_the_code,
    terms_body,
)
from tests.deploy.support import COMMIT, SMOKE

FAST = ["--interval", "0.02", "--request-timeout", "2"]
TOKEN = "canary-test-token"


def smoke(url: str, *args: str, wait: str = "0.5", env: dict[str, str] | None = None
          ) -> subprocess.CompletedProcess[str]:
    """The script as a process, with neither the canary token nor GitHub's marker unless `env` sets them."""
    clean = {name: value for name, value in os.environ.items() if name not in ("CANARY_BEARER_TOKEN", "GITHUB_ACTIONS")}
    return subprocess.run([sys.executable, str(SMOKE), url, *args, "--wait", wait, *FAST], check=False,
                          capture_output=True, text=True, timeout=60, env={**clean, **(env or {})})


def load_smoke() -> ModuleType:
    spec = importlib.util.spec_from_file_location("smoke_under_test", SMOKE)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


# ── The whole run ──────────────────────────────────────────────────
def test_a_revision_that_becomes_ready_on_the_commit_passes_every_check():
    routes = healthy_routes(COMMIT)
    routes["/readyz"] = [(503, readiness(None, ready=False, failing={"agent": "not built yet"}))] * 2 + routes["/readyz"]
    with ScriptedApi(routes) as api:
        result = smoke(api.url, "--expect-sha", COMMIT)

    assert result.returncode == 0, result.stdout + result.stderr
    assert api.count("/readyz") == 3
    assert result.stdout.count("not ready yet: HTTP 503 (agent: not built yet)") == 1, "a reason is printed once"
    for line in ("ok   readyz: ready on " + COMMIT, "ok   livez: alive", "ok   terms: current term 1271",
                 "ok   docs: /docs and /openapi.json answer 404"):
        assert line in result.stdout
    assert {"/docs", "/openapi.json"} <= set(api.requests)


def test_a_revision_on_another_commit_never_passes():
    """B-48: the run fails when what answers is not the pushed commit."""
    routes = healthy_routes("fedcba9876543210fedcba9876543210fedcba98")
    with ScriptedApi(routes) as api:
        result = smoke(api.url, "--expect-sha", COMMIT)

    assert result.returncode == 1
    assert "FAIL readyz: not ready after 0.5 s: ready, but on commit 'fedcba98" in result.stdout
    assert api.count("/readyz") > 1, "it kept asking until the deadline"
    assert api.count("/livez") == api.count("/api/terms") == 0, "nothing else runs before readiness passes"


@pytest.mark.parametrize("failing, shown", [
    ({"agent": "2 build attempt(s) failed in a row (last: NotFound); retrying"}, "agent: 2 build attempt(s) failed"),
    ({"database": "schema at 0007, behind 0010: apply the migrations first"}, "database: schema at 0007, behind 0010"),
    ({"uw_keys": "1 of 1 keys usable, at least 50 needed"}, "uw_keys: 1 of 1 keys usable"),
])
def test_a_revision_that_stays_unready_fails_with_the_reason(failing, shown):
    """B-17, B-03, the schema: whatever /readyz reports missing keeps traffic where it is."""
    routes = healthy_routes(COMMIT)
    routes["/readyz"] = [(503, readiness(COMMIT, ready=False, failing=failing))]
    with ScriptedApi(routes) as api:
        result = smoke(api.url, "--expect-sha", COMMIT)

    assert result.returncode == 1
    assert "FAIL readyz: not ready after" in result.stdout and shown in result.stdout


def test_an_address_where_nothing_answers_fails():
    result = smoke(closed_port_url(), "--expect-sha", COMMIT, wait="0.2")
    assert result.returncode == 1
    assert "FAIL readyz: not ready after 0.2 s: unreachable (ConnectionRefusedError)" in result.stdout


def test_an_answer_that_is_not_http_is_retried_like_no_answer():
    with socket.socket() as server:
        server.bind(("127.0.0.1", 0))
        server.listen()
        url = f"http://127.0.0.1:{server.getsockname()[1]}"

        def answer_garbage() -> None:
            server.settimeout(5)
            for _ in range(2):
                try:
                    connection, _ = server.accept()
                except OSError:
                    return
                with connection:
                    connection.recv(1024)
                    connection.sendall(b"not http at all\r\n\r\n")

        thread = threading.Thread(target=answer_garbage, daemon=True)
        thread.start()
        result = smoke(url, "--expect-sha", COMMIT, wait="0.03")  # at most two attempts: at 0 s and after 0.02 s
    thread.join(timeout=10)
    assert result.returncode == 1
    assert "FAIL readyz: not ready after 0.03 s: unreachable (BadStatusLine)" in result.stdout
    assert "Traceback" not in result.stderr


def test_a_ready_body_without_a_200_is_not_ready():
    routes = healthy_routes(COMMIT)
    routes["/readyz"] = [(503, readiness(COMMIT, ready=True))]
    with ScriptedApi(routes) as api:
        result = smoke(api.url, "--expect-sha", COMMIT, wait="0.1")
    assert result.returncode == 1 and "FAIL readyz: not ready after 0.1 s: HTTP 503" in result.stdout


def test_a_200_that_is_not_the_readiness_body_is_not_ready():
    routes = healthy_routes(COMMIT)
    routes["/readyz"] = [(200, b"<html>maintenance</html>")]
    with ScriptedApi(routes) as api:
        result = smoke(api.url, "--expect-sha", COMMIT, wait="0.1")
    assert result.returncode == 1 and "FAIL readyz: not ready after 0.1 s: HTTP 200" in result.stdout


# ── The checks after readiness ─────────────────────────────────────
def test_a_current_term_that_is_not_active_fails():
    """B-12: the post-deploy check that the default term is one the API offers."""
    routes = healthy_routes(COMMIT)
    routes["/api/terms"] = [(200, terms_body(current="1265", active=["1271"]))]
    with ScriptedApi(routes) as api:
        result = smoke(api.url, "--expect-sha", COMMIT)
    assert result.returncode == 1
    assert "FAIL terms: current_term '1265' is not one of the active terms ['1271']" in result.stdout
    assert "ok   livez" in result.stdout, "every check runs and reports"


def test_a_listed_term_counts_only_when_it_is_active():
    """B-12: a current term the API lists, but as inactive, is not one it offers."""
    routes = healthy_routes(COMMIT)
    routes["/api/terms"] = [(200, terms_body(current="1265", active=["1271"], inactive=["1265"]))]
    with ScriptedApi(routes) as api:
        result = smoke(api.url, "--expect-sha", COMMIT)
    assert result.returncode == 1
    assert "FAIL terms: current_term '1265' is not one of the active terms ['1271']" in result.stdout


def test_no_active_term_fails():
    routes = healthy_routes(COMMIT)
    routes["/api/terms"] = [(200, terms_body(current="1271", active=[], inactive=["1271"]))]
    with ScriptedApi(routes) as api:
        result = smoke(api.url, "--expect-sha", COMMIT)
    assert result.returncode == 1 and "FAIL terms: no active term is listed" in result.stdout


def test_open_api_docs_fail():
    """Only ENVIRONMENT=development serves the docs; a production revision that does is misconfigured."""
    routes = healthy_routes(COMMIT)
    routes["/openapi.json"] = [(200, {"openapi": "3.1.0"})]
    with ScriptedApi(routes) as api:
        result = smoke(api.url, "--expect-sha", COMMIT)
    assert result.returncode == 1
    assert "FAIL docs: /openapi.json answered 200 (only development serves the API docs)" in result.stdout


def test_a_dead_liveness_route_fails():
    routes = healthy_routes(COMMIT)
    routes["/livez"] = [(500, {"detail": "boom"})]
    with ScriptedApi(routes) as api:
        result = smoke(api.url, "--expect-sha", COMMIT)
    assert result.returncode == 1 and "FAIL livez: HTTP 500" in result.stdout
    assert api.count("/livez") == 3, "a server error is asked again twice before it counts"


def test_a_passing_server_error_is_asked_again():
    routes = healthy_routes(COMMIT)
    routes["/api/terms"] = [(502, b"Bad Gateway"), (200, terms_body())]
    with ScriptedApi(routes) as api:
        result = smoke(api.url, "--expect-sha", COMMIT)
    assert result.returncode == 0, result.stdout
    assert api.count("/api/terms") == 2


def test_a_client_error_is_not_asked_again():
    routes = healthy_routes(COMMIT)
    routes["/api/terms"] = [(400, {"detail": "bad"}), (200, terms_body())]
    with ScriptedApi(routes) as api:
        result = smoke(api.url, "--expect-sha", COMMIT)
    assert result.returncode == 1 and "FAIL terms: HTTP 400" in result.stdout
    assert api.count("/api/terms") == 1


# ── The chat round trip (--chat) ───────────────────────────────────
def chat_api_routes(message: Answer = repeat_the_code) -> dict[str, list[Answer]]:
    return healthy_routes(COMMIT) | chat_routes(message)


CHAT_ROUTES = ["POST /api/chat/threads", "POST /api/chat/message", f"DELETE /api/chat/threads/{THREAD_ID}"]


def test_with_the_canary_token_the_model_must_repeat_a_fresh_code():
    """B-17: /readyz says the agent is built; only a model answer proves the model ID works."""
    codes = []
    for _ in range(2):
        with ScriptedApi(chat_api_routes()) as api:
            result = smoke(api.url, "--expect-sha", COMMIT, "--chat", env={"CANARY_BEARER_TOKEN": TOKEN})
        assert result.returncode == 0, result.stdout + result.stderr
        assert f"ok   chat: the model '{CHAT_MODEL}' repeated the code" in result.stdout
        chat = [request for request in api.received if request.route in CHAT_ROUTES]
        assert [request.route for request in chat] == CHAT_ROUTES, "created, asked once, deleted"
        assert {request.authorization for request in chat} == {f"Bearer {TOKEN}"}
        message = chat[1].body
        assert message["thread_id"] == THREAD_ID
        [code] = re.findall(r"Reply with this code and nothing else: ([0-9A-F]{8})$", message["message"])
        codes.append(code)
        assert TOKEN not in result.stdout + result.stderr
    assert codes[0] != codes[1], "a new code each run, so no cached or canned answer passes"


@pytest.mark.parametrize("message, shown", [
    ((200, {"thread_id": THREAD_ID, "message_id": 0, "model": "warming-up",
            "ai_response": "CourseMatch AI is warming up. Please send your message again in a moment!"}),
     "message: the reply (model 'warming-up') does not contain the code"),
    ((200, {"thread_id": THREAD_ID, "message_id": 8, "model": CHAT_MODEL,
            "ai_response": "Sorry, I ran into a problem answering that."}),
     f"message: the reply (model '{CHAT_MODEL}') does not contain the code"),
    (lambda body: (200, {**repeat_the_code(body)[1], "status": "timeout"}), "message: the reply has status 'timeout'"),
    ((500, {"detail": "Internal Server Error"}), "message: HTTP 500"),
    ((200, b"<html>error</html>"), "message: the reply is not a JSON object"),
], ids=["warming-up", "apology", "status", "server-error", "not-json"])
def test_a_reply_without_the_code_fails_and_the_thread_is_still_deleted(message, shown):
    with ScriptedApi(chat_api_routes(message=message)) as api:
        result = smoke(api.url, "--expect-sha", COMMIT, "--chat", env={"CANARY_BEARER_TOKEN": TOKEN})
    assert result.returncode == 1
    assert f"FAIL chat: {shown}" in result.stdout
    assert api.count("POST /api/chat/message") == 1, "never asked twice: each message costs a Vertex call"
    assert api.count(f"DELETE /api/chat/threads/{THREAD_ID}") == 1


@pytest.mark.parametrize("created", [(429, {"detail": "thread limit reached"}), (200, {"title": "no id"})])
def test_a_thread_that_cannot_be_created_fails_without_asking_the_model(created):
    routes = chat_api_routes()
    routes["POST /api/chat/threads"] = [created]
    with ScriptedApi(routes) as api:
        result = smoke(api.url, "--expect-sha", COMMIT, "--chat", env={"CANARY_BEARER_TOKEN": TOKEN})
    assert result.returncode == 1
    assert f"FAIL chat: create thread: HTTP {created[0]}, no thread id" in result.stdout
    assert api.count("POST /api/chat/message") == 0


def test_a_thread_left_behind_fails():
    """A thread per deploy would fill the canary account's thread limit and fail the daily canary."""
    routes = chat_api_routes()
    routes[f"DELETE /api/chat/threads/{THREAD_ID}"] = [(404, {"detail": "Thread not found"})]
    with ScriptedApi(routes) as api:
        result = smoke(api.url, "--expect-sha", COMMIT, "--chat", env={"CANARY_BEARER_TOKEN": TOKEN})
    assert result.returncode == 1 and f"FAIL chat: delete thread {THREAD_ID}: HTTP 404" in result.stdout


@pytest.mark.parametrize("status", [302, 307])
def test_a_redirect_is_the_answer_and_the_token_never_follows_it(status):
    with ScriptedApi(chat_api_routes()) as elsewhere:
        routes = chat_api_routes()
        routes["POST /api/chat/threads"] = [(status, Redirect(f"{elsewhere.url}/api/chat/threads"))]
        with ScriptedApi(routes) as api:
            result = smoke(api.url, "--expect-sha", COMMIT, "--chat", env={"CANARY_BEARER_TOKEN": TOKEN})
    assert result.returncode == 1 and f"FAIL chat: create thread: HTTP {status}, no thread id" in result.stdout
    assert elsewhere.received == []


@pytest.mark.parametrize("github, prefix", [("", "WARN "), ("true", "::warning::")])
def test_without_the_token_the_chat_is_skipped_with_a_warning(github, prefix):
    with ScriptedApi(chat_api_routes()) as api:
        result = smoke(api.url, "--expect-sha", COMMIT, "--chat",
                       env={"CANARY_BEARER_TOKEN": " ", "GITHUB_ACTIONS": github})
    assert result.returncode == 0, result.stdout
    assert f"{prefix}chat: skipped, CANARY_BEARER_TOKEN is not set, so no model answer was checked" in result.stdout
    assert not any(route in api.requests for route in CHAT_ROUTES)


def test_the_chat_runs_only_when_asked_and_only_after_every_other_check_passed():
    with ScriptedApi(chat_api_routes()) as api:
        unasked = smoke(api.url, "--expect-sha", COMMIT, env={"CANARY_BEARER_TOKEN": TOKEN})
    assert unasked.returncode == 0 and "chat" not in unasked.stdout
    assert not any(route in api.requests for route in CHAT_ROUTES), "the check of the service URL spends no call"

    routes = chat_api_routes()
    routes["/api/terms"] = [(200, terms_body(current="1265"))]
    with ScriptedApi(routes) as api:
        failed = smoke(api.url, "--expect-sha", COMMIT, "--chat", env={"CANARY_BEARER_TOKEN": TOKEN})
    assert failed.returncode == 1
    assert "skip chat: not run, because a check above failed" in failed.stdout
    assert not any(route in api.requests for route in CHAT_ROUTES)


# ── Arguments ──────────────────────────────────────────────────────
@pytest.mark.parametrize("args", [
    ["http://127.0.0.1:9"],                                   # no commit
    ["http://127.0.0.1:9", "--expect-sha", ""],               # an empty $GITHUB_SHA
    ["http://127.0.0.1:9", "--expect-sha", "HEAD"],
    ["http://127.0.0.1:9", "--expect-sha", COMMIT.upper()],
    ["127.0.0.1:9", "--expect-sha", COMMIT],                  # no scheme
    ["", "--expect-sha", COMMIT],                             # an empty step output
    ["http://127.0.0.1:9/?x=1", "--expect-sha", COMMIT],
    ["http://127.0.0.1:9", "--expect-sha", COMMIT, "--wait", "nan"],
    ["http://127.0.0.1:9", "--expect-sha", COMMIT, "--interval", "0"],
])
def test_bad_arguments_exit_2_before_any_request(args):
    result = subprocess.run([sys.executable, str(SMOKE), *args], check=False,
                            capture_output=True, text=True, timeout=30)
    assert result.returncode == 2, result.stdout + result.stderr
    assert "Smoke test of" not in result.stdout


# ── The deadline, with a fake clock ────────────────────────────────
class FakeClock:
    def __init__(self) -> None:
        self.now = 1000.0
        self.slept: list[float] = []

    def __call__(self) -> float:
        return self.now

    def sleep(self, seconds: float) -> None:
        self.slept.append(seconds)
        self.now += seconds


def test_it_gives_up_when_the_next_attempt_would_pass_the_deadline(monkeypatch):
    smoke_module = load_smoke()
    answers = iter(["agent: not built yet"] * 3 + ["database: unreachable (OperationalError)"] * 10)
    monkeypatch.setattr(smoke_module, "readiness",
                        lambda base, sha, timeout: smoke_module.Result(False, next(answers)))
    clock, said = FakeClock(), []

    result = smoke_module.wait_until_ready("http://x.invalid", COMMIT, wait=55, interval=10, timeout=1,
                                           clock=clock, sleep=clock.sleep, say=said.append)

    assert result == smoke_module.Result(False, "not ready after 55 s: database: unreachable (OperationalError)")
    assert clock.slept == [10] * 5, "attempts at 0, 10, 20, 30, 40 and 50 s; a seventh would start after 55 s"
    assert said == ["  not ready yet: agent: not built yet", "  not ready yet: database: unreachable (OperationalError)"]


def test_it_stops_asking_as_soon_as_the_revision_is_ready(monkeypatch):
    smoke_module = load_smoke()
    answers = iter([smoke_module.Result(False, "HTTP 503"), smoke_module.Result(True, f"ready on {COMMIT}")])
    monkeypatch.setattr(smoke_module, "readiness", lambda base, sha, timeout: next(answers))
    clock = FakeClock()

    result = smoke_module.wait_until_ready("http://x.invalid", COMMIT, wait=600, interval=10, timeout=1,
                                           clock=clock, sleep=clock.sleep, say=lambda line: None)

    assert result.ok and clock.slept == [10]
