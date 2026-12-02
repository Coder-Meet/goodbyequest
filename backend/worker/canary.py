"""Daily canary: one freshness read and one chat round trip against production.

    CANARY_ENABLED=1 python -m worker.canary

It does what a student does, over the public API, from the worker VM:

1. GET /api/terms: the current term must be one of the active terms listed.
2. GET /api/courses/<CANARY_COURSE>/sections?term=<current term>: sections are
   returned, and they are at most MAX_SECTION_AGE_SECONDS old. The request
   itself triggers the on-demand refresh from the UW API, so this fails when the
   key pool or the refresh is broken, not only when a job is late.
3. Chat, as the canary account (CANARY_BEARER_TOKEN): create a thread, ask the
   agent to repeat a random code, check the reply contains it, delete the
   thread. Every failure reply the API has ever given (the "warming up" text,
   the apologies, an error status) lacks the code, so nothing short of a real
   model answer passes.

The outcome is a success or failure signal on the check "canary" of the
dead-man's-switch service (coursematch.ops.alerts): a failure alerts at once,
and a canary that stops running alerts by its silence. Exit status: 0 passed,
1 a check failed, 2 not enabled or not configured.

It refuses to run unless CANARY_ENABLED is 1, true or yes in the process
environment, deliberately not read from .env: it calls production, and each run
costs one Vertex call (decision D-30). The cron line sets it. Its other settings
come from the environment or /app/.env (docs/RUNBOOK.md, "Canary").
"""

import logging
import os
import secrets
import sys
from collections.abc import Mapping
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import quote

import requests
from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

from coursematch.ops.alerts import AlertSender, Outcome, Signal, get_alert_sender
from coursematch.ops.logging_setup import setup_logging

log = logging.getLogger("coursematch.canary")

CHECK = "canary"
ENABLE_VARIABLE = "CANARY_ENABLED"
# The API refreshes sections older than 120 s on request; data older than twice
# that after a request means the refresh failed.
MAX_SECTION_AGE_SECONDS = 240.0
READ_TIMEOUT = (5.0, 20.0)
# Cloud Run ends a request at 60 s.
CHAT_TIMEOUT = (5.0, 65.0)
THREAD_TITLE = "Monitoring canary"


class CanarySettings(BaseSettings):
    model_config = SettingsConfigDict(env_file=(".env", ".env.local"), env_file_encoding="utf-8", extra="ignore")

    api_url: str = Field(default="", alias="CANARY_API_URL")
    bearer_token: SecretStr = Field(default=SecretStr(""), alias="CANARY_BEARER_TOKEN")
    course: str = Field(default="CS 135", alias="CANARY_COURSE")


@dataclass
class CanaryReport:
    failures: list[str] = field(default_factory=list)

    @property
    def ok(self) -> bool:
        return not self.failures


class _StepFailed(Exception):
    """One step of the canary failed; the message says how, without secrets or response text."""


def is_enabled(environ: Mapping[str, str]) -> bool:
    return environ.get(ENABLE_VARIABLE, "").strip().lower() in ("1", "true", "yes")


def run_canary(settings: CanarySettings, *, session: requests.Session, code: str) -> CanaryReport:
    """Run every step against settings.api_url; a step that fails does not stop the others."""
    report = CanaryReport()
    base = settings.api_url.rstrip("/")
    try:
        term = _current_term(session, base)
        _fresh_sections(session, base, settings.course, term)
    except _StepFailed as exc:
        report.failures.append(str(exc))
    try:
        report.failures.extend(_chat_round_trip(session, base, settings.bearer_token.get_secret_value(), code))
    except _StepFailed as exc:
        report.failures.append(str(exc))
    return report


def _request(session: requests.Session, step: str, method: str, url: str, **kwargs: Any) -> requests.Response:
    try:
        response = session.request(method, url, **kwargs)
    except requests.RequestException as exc:
        raise _StepFailed(f"{step}: {type(exc).__name__}") from None
    if response.status_code != 200:
        raise _StepFailed(f"{step}: HTTP {response.status_code}")
    return response


def _json_object(response: requests.Response, step: str) -> dict[str, Any]:
    try:
        body = response.json()
    except ValueError:
        raise _StepFailed(f"{step}: the response is not JSON") from None
    if not isinstance(body, dict):
        raise _StepFailed(f"{step}: the response is not a JSON object")
    return body


def _current_term(session: requests.Session, base: str) -> str:
    step = "terms"
    body = _json_object(_request(session, step, "GET", f"{base}/api/terms", timeout=READ_TIMEOUT), step)
    current = body.get("current_term")
    listed = body.get("terms")
    terms = listed if isinstance(listed, list) else []
    active = {term.get("term_code") for term in terms if isinstance(term, dict) and term.get("is_active")}
    if not isinstance(current, str) or current not in active:
        raise _StepFailed(f"{step}: the current term {current!r:.20} is not one of the active terms listed")
    return current


def _fresh_sections(session: requests.Session, base: str, course: str, term: str) -> None:
    step = f"sections of {course} in {term}"
    url = f"{base}/api/courses/{quote(course, safe='')}/sections"
    body = _json_object(_request(session, step, "GET", url, params={"term": term}, timeout=READ_TIMEOUT), step)
    sections = body.get("sections")
    if not isinstance(sections, list) or not sections:
        raise _StepFailed(f"{step}: no sections returned")
    age = body.get("data_age_seconds")
    if not isinstance(age, (int, float)) or isinstance(age, bool):
        raise _StepFailed(f"{step}: the response does not say how old the data is")
    if age > MAX_SECTION_AGE_SECONDS:
        raise _StepFailed(f"{step}: the data is {age:.0f} s old (limit {MAX_SECTION_AGE_SECONDS:.0f} s)")


def _chat_round_trip(session: requests.Session, base: str, token: str, code: str) -> list[str]:
    """Create a thread, send the message, delete the thread. Returns the failures after the thread exists."""
    headers = {"Authorization": f"Bearer {token}"}
    step = "chat: create thread"
    created = _json_object(_request(
        session, step, "POST", f"{base}/api/chat/threads",
        json={"title": THREAD_TITLE}, headers=headers, timeout=READ_TIMEOUT,
    ), step)
    thread_id = created.get("id")
    if not isinstance(thread_id, int) or isinstance(thread_id, bool):
        raise _StepFailed(f"{step}: no thread id in the response")

    failures = []
    step = "chat: message"
    try:
        reply = _json_object(_request(
            session, step, "POST", f"{base}/api/chat/message",
            json={"message": f"Automated health check. Reply with this code and nothing else: {code}",
                  "thread_id": thread_id},
            headers=headers, timeout=CHAT_TIMEOUT,
        ), step)
        _check_reply(reply, code)
    except _StepFailed as exc:
        failures.append(str(exc))
    # Each run makes a thread. Left behind, they would reach the account's
    # thread limit within a month and fail every later run.
    try:
        _request(session, "chat: delete thread", "DELETE", f"{base}/api/chat/threads/{thread_id}",
                 headers=headers, timeout=READ_TIMEOUT)
    except _StepFailed as exc:
        failures.append(str(exc))
    return failures


def _check_reply(reply: dict[str, Any], code: str) -> None:
    # Today's API has no status field; WP-09 adds one (ok, timeout, step_limit, error).
    status = reply.get("status", "ok")
    if status != "ok":
        raise _StepFailed(f"chat: message: the reply has status {status!r:.20}")
    answer = reply.get("ai_response")
    if not isinstance(answer, str) or code not in answer:
        raise _StepFailed(f"chat: message: the reply (model {reply.get('model')!r:.40}) does not contain the code")


def _settings_problem(settings: CanarySettings) -> str | None:
    missing = [name for name, value in (
        ("CANARY_API_URL", settings.api_url.strip()),
        ("CANARY_BEARER_TOKEN", settings.bearer_token.get_secret_value().strip()),
    ) if not value]
    if missing:
        return "not configured: " + ", ".join(missing) + " missing"
    if not settings.api_url.startswith("https://"):
        return "not configured: CANARY_API_URL must be an https:// URL"
    return None


def main(environ: Mapping[str, str] = os.environ, *, sender: AlertSender | None = None) -> int:
    setup_logging()
    if not is_enabled(environ):
        log.error("The canary is disabled: it calls production and costs a Vertex call per run. "
                  "Set %s=1 in the process environment to run it.", ENABLE_VARIABLE)
        return 2
    sender = sender or get_alert_sender()
    settings = CanarySettings()
    problem = _settings_problem(settings)
    if problem:
        log.error("Canary %s", problem)
        sender.send(Signal(CHECK, Outcome.FAIL, problem))
        return 2
    with requests.Session() as session:
        report = run_canary(settings, session=session, code=secrets.token_hex(4).upper())
    if report.ok:
        log.info("Canary passed")
        sender.send(Signal(CHECK, Outcome.SUCCESS))
        return 0
    log.error("Canary failed: %s", "; ".join(report.failures))
    sender.send(Signal(CHECK, Outcome.FAIL, "\n".join(report.failures)))
    return 1


if __name__ == "__main__":
    sys.exit(main())
