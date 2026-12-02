#!/usr/bin/env python3
"""Check a deployed API: ready on the expected commit, alive, on an active term, docs locked.

    python3 scripts/smoke.py <base URL> --expect-sha <commit> [--chat] [--wait 600] [--interval 10]

The deploy workflow runs it twice, on the CI runner's python3 (it uses only the standard
library): on the new revision's own tagged URL before any traffic moves to it, with --chat,
and on the service URL afterwards, without it.

The checks, in order; the first must pass before the others run:

1. GET /readyz answers 200 with `ready` true and `git_sha` equal to --expect-sha. It is polled
   for up to --wait seconds, because a new instance takes minutes to build its agent.
2. GET /livez answers 200.
3. GET /api/terms lists at least one active term, and `current_term` is one of them (B-12).
4. GET /docs and GET /openapi.json answer 404: the API docs exist only in development.
5. With --chat, once 1 to 4 passed: as the canary account (its token in $CANARY_BEARER_TOKEN,
   docs/RUNBOOK.md "The canary"), create a thread, ask the agent to repeat a random code,
   require the code in the reply, delete the thread (B-17). /readyz only says the agent object
   was built; this proves the model answers. It costs one Vertex call (D-30). Without the token
   it is skipped with a warning, and the exit status does not change.

Exit status: 0 when every check passed, 1 when one failed, 2 for bad arguments. The output
holds status codes, the readiness checks' own wording and the chat model's name, never a token,
a header or a whole body.
"""

import argparse
import http.client
import json
import os
import re
import secrets
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from dataclasses import dataclass
from urllib.parse import urlsplit

COMMIT = re.compile(r"^[0-9a-f]{7,40}$")
# Answers worth asking again: the instance may still be starting, or a request was refused
# while it was busy. A 4xx other than 429 is the service's real answer.
RETRY_STATUSES = frozenset({429, 500, 502, 503, 504})
ONE_SHOT_ATTEMPTS = 3

CHAT_TOKEN_VARIABLE = "CANARY_BEARER_TOKEN"
# Cloud Run ends a request at 60 s; the agent's own deadline is 45 s (coursematch/rag/deadline.py).
CHAT_TIMEOUT = 65.0
THREAD_TITLE = "Deploy smoke test"
PROMPT = "Automated deploy check. Reply with this code and nothing else: {code}"


@dataclass(frozen=True)
class Reply:
    status: int
    body: object  # the parsed JSON, or None when the body is not JSON


@dataclass(frozen=True)
class Result:
    ok: bool
    detail: str


class Unreachable(Exception):
    """No usable HTTP answer: refused, reset, timed out, not resolvable or not HTTP."""


class _NoRedirects(urllib.request.HTTPRedirectHandler):
    """A 3xx is the answer. Following it would send the bearer token on to wherever it points."""

    def redirect_request(self, *args: object, **kwargs: object) -> None:
        return None


_OPENER = urllib.request.build_opener(_NoRedirects)


def request(method: str, url: str, timeout: float, *, payload: object = None, token: str | None = None) -> Reply:
    headers = {"Accept": "application/json", "User-Agent": "coursematch-smoke"}
    data = None
    if payload is not None:
        data = json.dumps(payload).encode()
        headers["Content-Type"] = "application/json"
    if token is not None:
        headers["Authorization"] = f"Bearer {token}"
    prepared = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with _OPENER.open(prepared, timeout=timeout) as response:
            return Reply(response.status, _json(response.read()))
    except urllib.error.HTTPError as error:
        with error:
            return Reply(error.code, _json(error.read()))
    except (OSError, http.client.HTTPException) as error:  # URLError, timeouts, resets; a garbled reply
        reason = getattr(error, "reason", error)
        raise Unreachable(type(reason).__name__) from error


def get(url: str, timeout: float) -> Reply:
    return request("GET", url, timeout)


def _json(raw: bytes) -> object:
    try:
        return json.loads(raw)
    except ValueError:
        return None


# ── 1. Readiness ───────────────────────────────────────────────────
def readiness(base: str, expected_sha: str, timeout: float) -> Result:
    try:
        reply = get(f"{base}/readyz", timeout)
    except Unreachable as error:
        return Result(False, f"unreachable ({error})")
    body = reply.body if isinstance(reply.body, dict) else {}
    if reply.status == 200 and body.get("ready") is True:
        if body.get("git_sha") == expected_sha:
            return Result(True, f"ready on {expected_sha}")
        return Result(False, f"ready, but on commit {body.get('git_sha')!r}, not {expected_sha}")
    failing = _failing_checks(body.get("checks"))
    return Result(False, f"HTTP {reply.status}" + (f" ({failing})" if failing else ""))


def _failing_checks(checks: object) -> str:
    """'agent: not built yet; database: ...' from /readyz's checks, or '' if they are not in its shape."""
    if not isinstance(checks, dict):
        return ""
    failing = [
        f"{name}: {check.get('detail')}"
        for name, check in sorted(checks.items())
        if isinstance(check, dict) and check.get("ok") is not True
    ]
    return "; ".join(failing)


def wait_until_ready(
    base: str,
    expected_sha: str,
    *,
    wait: float,
    interval: float,
    timeout: float,
    clock: Callable[[], float] = time.monotonic,
    sleep: Callable[[float], None] = time.sleep,
    say: Callable[[str], None] = print,
) -> Result:
    """Poll /readyz until it is ready on `expected_sha`, or until `wait` seconds have passed."""
    deadline = clock() + wait
    last_detail = None
    while True:
        result = readiness(base, expected_sha, timeout)
        if result.ok:
            return result
        if result.detail != last_detail:
            say(f"  not ready yet: {result.detail}")
            last_detail = result.detail
        if clock() + interval > deadline:
            return Result(False, f"not ready after {wait:g} s: {result.detail}")
        sleep(interval)


# ── 2 to 4. One request each ───────────────────────────────────────
def get_with_retries(url: str, timeout: float, pause: float) -> Reply:
    """GET, asking again after a pause on no answer or a passing server error (RETRY_STATUSES)."""
    attempt = 1
    while True:
        try:
            reply = get(url, timeout)
            if reply.status not in RETRY_STATUSES or attempt == ONE_SHOT_ATTEMPTS:
                return reply
        except Unreachable:
            if attempt == ONE_SHOT_ATTEMPTS:
                raise
        attempt += 1
        time.sleep(pause)


def liveness(base: str, timeout: float, pause: float) -> Result:
    reply = get_with_retries(f"{base}/livez", timeout, pause)
    if reply.status == 200 and reply.body == {"status": "ok"}:
        return Result(True, "alive")
    return Result(False, f"HTTP {reply.status}")


def terms(base: str, timeout: float, pause: float) -> Result:
    reply = get_with_retries(f"{base}/api/terms", timeout, pause)
    body = reply.body if isinstance(reply.body, dict) else {}
    listed = body.get("terms")
    if reply.status != 200 or not isinstance(listed, list):
        return Result(False, f"HTTP {reply.status}" + ("" if isinstance(listed, list) else ", no list of terms"))
    active = [term.get("term_code") for term in listed if isinstance(term, dict) and term.get("is_active") is True]
    current = body.get("current_term")
    if not active:
        return Result(False, "no active term is listed")
    if current not in active:
        return Result(False, f"current_term {current!r} is not one of the active terms {active}")
    return Result(True, f"current term {current} of active {active}")


def docs_locked(base: str, timeout: float, pause: float) -> Result:
    open_paths = []
    for path in ("/docs", "/openapi.json"):
        reply = get_with_retries(f"{base}{path}", timeout, pause)
        if reply.status != 404:
            open_paths.append(f"{path} answered {reply.status}")
    if open_paths:
        return Result(False, "; ".join(open_paths) + " (only development serves the API docs)")
    return Result(True, "/docs and /openapi.json answer 404")


ONE_SHOT_CHECKS: tuple[tuple[str, Callable[[str, float, float], Result]], ...] = (
    ("livez", liveness),
    ("terms", terms),
    ("docs", docs_locked),
)


# ── 5. One chat round trip ─────────────────────────────────────────
def chat_round_trip(base: str, token: str, code: str, timeout: float) -> Result:
    """Create a thread, ask the agent to repeat `code`, delete the thread.

    Each request is made once: the message costs a Vertex call, and creating a thread again
    could leave one behind. Every failure reply the API gives (the warming-up text, the
    apologies, a status other than ok) lacks the code, so only a real model answer passes.
    """
    def call(method: str, path: str, payload: object = None, limit: float = timeout) -> Reply:
        return request(method, f"{base}{path}", limit, payload=payload, token=token)

    try:
        created = call("POST", "/api/chat/threads", {"title": THREAD_TITLE})
    except Unreachable as error:
        return Result(False, f"create thread: unreachable ({error})")
    thread_id = created.body.get("id") if isinstance(created.body, dict) else None
    if created.status != 200 or not isinstance(thread_id, int) or isinstance(thread_id, bool):
        return Result(False, f"create thread: HTTP {created.status}, no thread id")

    try:
        answer = _check_answer(call("POST", "/api/chat/message",
                                    {"message": PROMPT.format(code=code), "thread_id": thread_id}, CHAT_TIMEOUT), code)
    except Unreachable as error:
        answer = Result(False, f"message: unreachable ({error})")
    problems = [] if answer.ok else [answer.detail]
    # Left behind, a thread per deploy would count towards the canary account's thread limit.
    try:
        deleted = call("DELETE", f"/api/chat/threads/{thread_id}")
        if deleted.status != 200:
            problems.append(f"delete thread {thread_id}: HTTP {deleted.status}")
    except Unreachable as error:
        problems.append(f"delete thread {thread_id}: unreachable ({error})")
    return Result(False, "; ".join(problems)) if problems else answer


def _check_answer(reply: Reply, code: str) -> Result:
    if reply.status != 200:
        return Result(False, f"message: HTTP {reply.status}")
    if not isinstance(reply.body, dict):
        return Result(False, "message: the reply is not a JSON object")
    model = reply.body.get("model")
    status = reply.body.get("status", "ok")  # WP-09 adds the field; until then a 200 is an answer
    if status != "ok":
        return Result(False, f"message: the reply has status {status!r:.20}")
    text = reply.body.get("ai_response")
    if not isinstance(text, str) or code not in text:
        return Result(False, f"message: the reply (model {model!r:.40}) does not contain the code")
    return Result(True, f"the model {model!r:.40} repeated the code")


# ── Command line ───────────────────────────────────────────────────
def base_url(value: str) -> str:
    parts = urlsplit(value)
    if parts.scheme not in ("http", "https") or not parts.netloc or parts.query or parts.fragment:
        raise argparse.ArgumentTypeError(f"not an http(s) base URL: {value!r}")
    return value.rstrip("/")


def commit_id(value: str) -> str:
    if not COMMIT.match(value):
        raise argparse.ArgumentTypeError(f"not a commit id (7 to 40 lowercase hex characters): {value!r}")
    return value


def seconds(minimum: float) -> Callable[[str], float]:
    def parse(value: str) -> float:
        try:
            number = float(value)
        except ValueError:
            raise argparse.ArgumentTypeError(f"not a number of seconds: {value!r}") from None
        if not number >= minimum:  # also refuses nan
            raise argparse.ArgumentTypeError(f"must be at least {minimum:g}: {value!r}")
        return number
    return parse


def parse_args(argv: list[str] | None) -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("url", type=base_url, help="the service URL or a revision's tagged URL")
    parser.add_argument("--expect-sha", required=True, type=commit_id, help="the commit /readyz must report")
    parser.add_argument("--chat", action="store_true",
                        help=f"also make one chat round trip as the canary account (token in ${CHAT_TOKEN_VARIABLE})")
    parser.add_argument("--wait", type=seconds(0), default=600.0, help="how long to wait for /readyz (default 600)")
    parser.add_argument("--interval", type=seconds(0.01), default=10.0,
                        help="pause between attempts (default 10)")
    parser.add_argument("--request-timeout", type=seconds(0.1), default=30.0,
                        help="time limit of one request (default 30)")
    return parser.parse_args(argv)


def report(name: str, result: Result) -> None:
    print(f"{'ok  ' if result.ok else 'FAIL'} {name}: {result.detail}")


def warn(message: str) -> None:
    # An annotation on the run's summary page when GitHub Actions runs it.
    prefix = "::warning::" if os.environ.get("GITHUB_ACTIONS") == "true" else "WARN "
    print(prefix + message)


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    print(f"Smoke test of {args.url}, expecting commit {args.expect_sha}")
    ready = wait_until_ready(args.url, args.expect_sha, wait=args.wait, interval=args.interval,
                             timeout=args.request_timeout)
    report("readyz", ready)
    if not ready.ok:
        return 1
    passed = True
    for name, check in ONE_SHOT_CHECKS:
        try:
            result = check(args.url, args.request_timeout, args.interval)
        except Unreachable as error:
            result = Result(False, f"unreachable ({error})")
        report(name, result)
        passed = passed and result.ok
    if not args.chat:
        return 0 if passed else 1
    if not passed:
        print("skip chat: not run, because a check above failed (it costs a Vertex call)")
        return 1
    token = os.environ.get(CHAT_TOKEN_VARIABLE, "").strip()
    if not token:
        warn(f"chat: skipped, {CHAT_TOKEN_VARIABLE} is not set, so no model answer was checked")
        return 0
    chat = chat_round_trip(args.url, token, secrets.token_hex(4).upper(), args.request_timeout)
    report("chat", chat)
    return 0 if chat.ok else 1


if __name__ == "__main__":
    sys.exit(main())
