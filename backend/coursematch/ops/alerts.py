"""Signals to the dead-man's-switch service: a check started, succeeded or failed.

Every job run and every completed poller cycle reports here, and so does the
daily canary. The service (decision D-19, docs/RUNBOOK.md) emails the owner
when a check reports a failure, and when a check that should have reported has
gone quiet. Silence is what catches a job that never started, a cron line that
was dropped and a poller that hangs.

HealthchecksSender speaks the Healthchecks.io ping API:

    POST <OPS_PING_URL>/<check>          success
    POST <OPS_PING_URL>/<check>/start    started
    POST <OPS_PING_URL>/<check>/fail     failed (the body is shown in the alert)

with OPS_PING_URL = https://hc-ping.com/<project ping key>. `?create=1` makes
the service create a check the first time it hears of it, so a new term's
section sync is never pinged into the void.

Sending never raises: a monitoring outage must not fail the work it watches.
It waits at most a few seconds. The ping URL holds the ping key, a secret, so
neither it nor a requests error message (which quotes the URL) is ever logged.
"""

import enum
import logging
import re
import threading
from dataclasses import dataclass
from typing import Protocol

import requests

from coursematch.ops.config import OpsSettings

log = logging.getLogger(__name__)

_CHECK_NAME = re.compile(r"^[a-z0-9][a-z0-9_-]*$")
# Healthchecks.io keeps the first 100 kB of a body; alerts only need the gist.
MAX_MESSAGE_BYTES = 10_000
PING_TIMEOUT_SECONDS = (3.05, 5.0)


class Outcome(enum.Enum):
    START = "start"
    SUCCESS = "success"
    FAIL = "fail"


_SUFFIX = {Outcome.START: "/start", Outcome.SUCCESS: "", Outcome.FAIL: "/fail"}


@dataclass(frozen=True)
class Signal:
    check: str
    outcome: Outcome
    message: str = ""

    def __post_init__(self) -> None:
        if not _CHECK_NAME.match(self.check):
            raise ValueError(f"{self.check!r} is not a check name (lowercase letters, digits, - and _)")


def check_name(job: str, term: str | None = None) -> str:
    """The check a job reports to: one per job, and one per job and term for per-term jobs."""
    return job if term is None else f"{job}-{term}"


class AlertSender(Protocol):
    def send(self, signal: Signal) -> None: ...


class HealthchecksSender:
    def __init__(self, ping_url: str):
        if not ping_url.startswith("https://"):
            raise ValueError("OPS_PING_URL must be an https:// URL")
        self._base = ping_url.rstrip("/")
        # One session per process: the poller signals every minute, over one kept-alive connection.
        self._session = requests.Session()

    def send(self, signal: Signal) -> None:
        url = f"{self._base}/{signal.check}{_SUFFIX[signal.outcome]}"
        body = signal.message.encode("utf-8")[:MAX_MESSAGE_BYTES]
        try:
            response = self._session.post(url, params={"create": "1"}, data=body, timeout=PING_TIMEOUT_SECONDS)
        except requests.RequestException as exc:
            log.warning("Could not send the %s signal of check %s (%s)",
                        signal.outcome.value, signal.check, type(exc).__name__)
            return
        if response.status_code not in (200, 201):
            log.warning("The monitoring service answered HTTP %d to the %s signal of check %s",
                        response.status_code, signal.outcome.value, signal.check)


class RecordingSender:
    """Keeps every signal instead of sending it. For tests."""

    def __init__(self) -> None:
        self.signals: list[Signal] = []

    def send(self, signal: Signal) -> None:
        self.signals.append(signal)


class NullSender:
    """Sends nothing: no OPS_PING_URL is configured."""

    def send(self, signal: Signal) -> None:
        pass


def sender_from_settings(settings: OpsSettings) -> AlertSender:
    """A HealthchecksSender for OPS_PING_URL; a NullSender when it is unset or unusable.

    An unusable URL is logged and the work goes on: the service then hears
    nothing, and its silence alert is what tells the owner.
    """
    ping_url = settings.ops_ping_url.get_secret_value().strip()
    if not ping_url:
        log.info("OPS_PING_URL is not set: monitoring signals are not sent")
        return NullSender()
    try:
        return HealthchecksSender(ping_url)
    except ValueError as exc:
        log.error("%s: monitoring signals are not sent", exc)
        return NullSender()


_sender: AlertSender | None = None
_sender_lock = threading.Lock()


def get_alert_sender() -> AlertSender:
    """The process's sender, built from the settings on first use."""
    global _sender
    with _sender_lock:
        if _sender is None:
            _sender = sender_from_settings(OpsSettings())
        return _sender


def set_alert_sender(sender: AlertSender | None) -> None:
    """Use `sender` from now on (tests pass a RecordingSender); None rebuilds it from the settings."""
    global _sender
    with _sender_lock:
        _sender = sender
