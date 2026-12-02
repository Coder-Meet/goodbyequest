"""UW OpenData API client: key pool, response cache and typed fetch.

Typed interface, for new code:

    uw_api_fetch(path, *, deadline=None, skip_cache=False, read_timeout=4.0) -> UwResult
    resolve_course(subject, catalog, term, *, deadline=None) -> CourseRef | None
    get_class_schedule(subject, catalog, term, *, filter_offer=True, skip_cache=False,
                       deadline=None) -> UwResult
    pool_health() -> {"loaded", "live", "expected_min"}

`deadline` is a `Deadline` (`Deadline.after(seconds)`), never a number: one point in time that a
caller passes to every UW call it makes; anything else raises TypeError.

`UwResult.status` is one of ok / not_found / rate_limited / auth / error, so a caller can tell
"UW has no such course" from "UW is down". `fetched_at` is when UW produced the data, also for
an answer served from the in-memory cache (`cached=True`).

Legacy wrappers (`uw_api_get`, `get_schedule_by_course`, `resolve_numeric_course_id`,
`get_pool_stats`) keep their old contract, None on anything but "ok", until every caller has
moved to the typed interface.

How a call behaves:

- Every call has a time budget: the caller's `Deadline`, or else connect + read timeout + 2 s.
  Each attempt uses (2 s connect, 4 s read) timeouts, capped by what is left of the budget. A
  request is sent only with at least 0.5 s left, checked again after every wait. A wait (for the
  rate budget, or the pause before a retry) is cut short to leave 50 ms more than that, because
  a thread wakes late. The budget is a soft limit: see `Deadline`.
- Nothing that happens while sending or receiving makes a call raise: its result says what went
  wrong. Only a bad argument raises, before anything is sent: a path that is not UW's, or a
  deadline that is not a `Deadline`.
- Up to two attempts. Timeouts, connection errors and 5xx are retried; 429, 401 and 403 are
  retried with another key; nothing else is.
- Keys are used round robin. A key that gets a 429 cools down; a key that UW keeps rejecting
  while other keys work is retired. Each key is held to 115 requests a minute, and the process
  as a whole to a smooth rate budget. Waiting for that budget happens outside every lock and
  only within the call's time budget; when no key is free the call fails at once.
- 404s are remembered for a minute, successful bodies for `CACHE_STALE_SECONDS`.
  `skip_cache=True` neither reads nor writes either cache.
- After five consecutive upstream failures (5xx, connection errors, timeouts) the circuit opens
  for 30 s: calls that carry a deadline (interactive callers) are refused at once, calls without
  one (batch jobs) still try. A timeout is not counted when the caller's deadline left the phase
  that expired (connect or read) less than half its usual timeout. A probe whose result says
  nothing about UW (such a timeout, or a request that could not be made) records nothing, so
  the circuit stays open until the next probe 30 s later.
"""

from __future__ import annotations

import json
import logging
import re
import threading
import time
from collections import OrderedDict, deque
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime
from enum import Enum, StrEnum
from pathlib import Path
from typing import Any, Generic, Literal, TypeAlias, TypeVar

import requests

from coursematch.config.settings import settings

log = logging.getLogger(__name__)

UW_BASE_URL = "https://openapi.data.uwaterloo.ca"

# ── Time budget ────────────────────────────────────────────────────
CONNECT_TIMEOUT_S = 2.0
READ_TIMEOUT_S = 4.0
_RETRY_SLACK_S = 2.0  # room for one quick retry inside a call's default budget
# The least time left with which a request is sent. Checked before a key is booked and again
# after every wait, because a thread can wake later than it asked to.
_MIN_ATTEMPT_S = 0.5
# How late a sleeping thread is assumed to wake: a wait is cut to leave _MIN_ATTEMPT_S plus this.
# A wait planned to leave exactly the minimum leaves less on a real clock, so the thread would
# sleep for a request it then cannot send.
_WAKE_SLACK_S = 0.05
_MAX_ATTEMPTS = 2
_RETRY_PAUSE_S = 0.25

# ── Keys and the upstream budget ───────────────────────────────────
MAX_REQUESTS_PER_KEY = 115  # per key per window: under the 120 a minute assumed per UW key
KEY_WINDOW_S = 60.0
# Whole-process budget. Far above interactive use; it slows the nightly section sync
# (about 2,100 requests, 50 threads) from about 30 s to about 85 s.
UPSTREAM_RATE_PER_S = 25.0
UPSTREAM_BURST = 50
_RATE_LIMIT_COOLDOWN_S = 60.0
_MAX_RETRY_AFTER_S = 300.0
_REJECTED_KEY_COOLDOWN_S = 600.0
_RETIRE_AFTER_STRIKES = 3
EXPECTED_MIN_KEYS = 50  # the deploy gate's minimum (scripts/count_keys.py --min 50)

# ── Circuit breaker ────────────────────────────────────────────────
BREAKER_THRESHOLD = 5
BREAKER_OPEN_S = 30.0
# A timeout counts as a failure only if the phase that expired had at least this share of its
# usual timeout. Any cut at all is too strict: time always passes between Deadline.after() and
# the attempt, so a 4 s deadline would never count. A deadline of 1 s, though, says nothing
# about UW when it runs out.
_COUNTED_TIMEOUT_SHARE = 0.5

# ── Caches ─────────────────────────────────────────────────────────
CACHE_STALE_SECONDS: int = settings.staleness_threshold_seconds
NOT_FOUND_TTL_S = 60.0
COURSE_LIST_TTL_S = 3600.0
_CACHE_MAX_ENTRIES = 512
_COURSE_LIST_MAX_ENTRIES = 1024

_CIRCUIT_OPEN = "UW API circuit open"


# ════════════════════════════════════════════════════════════════════
# Public types
# ════════════════════════════════════════════════════════════════════

class UwStatus(StrEnum):
    OK = "ok"
    NOT_FOUND = "not_found"
    RATE_LIMITED = "rate_limited"
    AUTH = "auth"
    ERROR = "error"


@dataclass(frozen=True)
class Deadline:
    """When a call should be done, as a point on the monotonic clock.

    A soft limit. No request is started with less than `_MIN_ATTEMPT_S` left, and a request's
    connect and read timeouts are each capped by what is left. They are capped separately,
    though, so connecting and then reading can take up to twice what was left, and `requests`
    applies the read timeout to each socket read, not to the whole body. A call can end after
    its deadline.
    """

    at: float

    @classmethod
    def after(cls, seconds: float) -> Deadline:
        return cls(time.monotonic() + seconds)

    def remaining(self) -> float:
        return max(0.0, self.at - time.monotonic())


Json: TypeAlias = list[Any] | dict[str, Any]
ClassList: TypeAlias = list[dict[str, Any]]
T = TypeVar("T")


@dataclass(frozen=True)
class UwResult(Generic[T]):
    """What one call to UW came to.

    `data` is set only when `status` is ok, and must be treated as read-only: a cached body is
    shared between callers. `fetched_at` (UTC) is when UW produced that data; `cached` says it
    came from this process's cache. `detail` is a short reason for logs.
    """

    status: UwStatus
    data: T | None = None
    fetched_at: datetime | None = None
    detail: str = ""
    cached: bool = False

    @property
    def ok(self) -> bool:
        return self.status is UwStatus.OK


@dataclass(frozen=True)
class CourseRef:
    """UW's numeric course id and offer number for one listing.

    Cross-listed courses share a course id (CS 687 and CM 730 are both 000626) and differ by
    offer number; ClassSchedules returns the classes of every listing under the shared id.
    """

    course_id: str
    offer_number: int | None


def _failure(status: UwStatus, detail: str) -> UwResult[Any]:
    return UwResult(status, detail=detail)


# ════════════════════════════════════════════════════════════════════
# Key file
# ════════════════════════════════════════════════════════════════════

_KEY_RE = re.compile(r"[A-Za-z0-9]{32}")
_KEY_PHRASE = "API key is"


@dataclass(frozen=True)
class KeyLoad:
    """The outcome of reading the keys, with counts only (never a key) in its repr."""

    keys: tuple[str, ...] = field(repr=False)
    file_status: Literal["read", "missing", "unreadable"]
    duplicates: int  # lines whose key was already loaded
    skipped: dict[str, int]  # reason -> number of lines

    @property
    def skipped_lines(self) -> int:
        return sum(self.skipped.values())


def _key_from_line(line: str) -> tuple[str | None, str]:
    """The key on one line of the key file, or None and the reason the line holds none.

    Each line is one raw key, or a line of UW's registration response,
    `email,{"message":"... your API key is KEY", ...}`, from which the key is taken. A line whose JSON lost its quotes (what `echo "$SECRET"` produced in CI) is
    skipped as invalid_json, not repaired: the deploy gate must see that the file is broken.
    """
    if "," in line:
        payload = line.split(",", 1)[1].strip()
        if not payload.startswith("{"):
            return None, "unrecognised"
        try:
            blob = json.loads(payload)
        except ValueError:
            return None, "invalid_json"
        message = blob.get("message") if isinstance(blob, dict) else None
        if not isinstance(message, str) or _KEY_PHRASE not in message:
            return None, "no_key_in_message"
        key = message.rsplit(_KEY_PHRASE, 1)[1].strip()
    else:
        key = line
    if not _KEY_RE.fullmatch(key):
        return None, "malformed_key"
    return key, ""


def load_keys(env_key: str, keys_file: Path) -> KeyLoad:
    """Read the UW API keys: `env_key` first (if set), then every usable line of `keys_file`."""
    keys: list[str] = []
    env_key = env_key.strip()
    if env_key:
        keys.append(env_key)
    skipped: dict[str, int] = {}
    duplicates = 0
    try:
        text = keys_file.read_text(encoding="utf-8-sig", errors="replace")
    except FileNotFoundError:
        return KeyLoad(tuple(keys), "missing", 0, skipped)
    except OSError:
        return KeyLoad(tuple(keys), "unreadable", 0, skipped)

    for raw in text.splitlines():
        line = raw.strip()
        if not line or line.split(",", 1)[0].strip().lower() == "email":
            continue  # blank, or the header row
        key, reason = _key_from_line(line)
        if key is None:
            skipped[reason] = skipped.get(reason, 0) + 1
        elif key in keys:
            duplicates += 1
        else:
            keys.append(key)
    return KeyLoad(tuple(keys), "read", duplicates, skipped)


def _log_key_load(load: KeyLoad, keys_file: Path) -> None:
    # WARNING and ERROR reach stderr even before logging is configured; INFO may not.
    if load.file_status != "read":
        log.warning("UW API key file %s is %s", keys_file, load.file_status)
    if load.skipped_lines:
        reasons = ", ".join(f"{count} {reason}" for reason, count in sorted(load.skipped.items()))
        log.warning("UW API key file: skipped %d line(s) that hold no usable key (%s)",
                    load.skipped_lines, reasons)
    # A repeated key adds nothing, so the file holds fewer keys than its line count suggests.
    repeats = f" ({load.duplicates} repeated line(s) ignored)" if load.duplicates else ""
    if not load.keys:
        log.error("No UW API keys loaded: every UW OpenData request will fail")
    elif len(load.keys) < EXPECTED_MIN_KEYS:
        log.warning("Only %d UW API key(s) loaded%s; expected at least %d",
                    len(load.keys), repeats, EXPECTED_MIN_KEYS)
    else:
        log.info("Loaded %d UW API keys%s", len(load.keys), repeats)


# ════════════════════════════════════════════════════════════════════
# Key pool
# ════════════════════════════════════════════════════════════════════

@dataclass(frozen=True)
class KeyLease:
    """One key reserved for one request, to be sent after `delay` seconds."""

    index: int
    key: str = field(repr=False)
    delay: float


@dataclass(frozen=True)
class KeyDenied:
    status: UwStatus  # AUTH when no key can be used at all, RATE_LIMITED when none is free now
    detail: str
    no_key_free: bool  # False when a key was free and only the upstream budget said no


class KeyPool:
    """Round-robin keys with per-key windows, cooldowns, retirement and a process-wide budget.

    Methods hold the lock for bookkeeping only; nothing here sleeps or does I/O. The budget is
    a GCRA limiter: `reserve` books the next free slot and returns how long to wait for it, so
    concurrent callers queue in order and each sleeps on its own, outside the lock.
    """

    def __init__(
        self,
        keys: Sequence[str],
        *,
        max_per_key: int = MAX_REQUESTS_PER_KEY,
        window_s: float = KEY_WINDOW_S,
        rate_per_s: float = UPSTREAM_RATE_PER_S,
        burst: int = UPSTREAM_BURST,
    ) -> None:
        self._keys = tuple(keys)
        count = len(self._keys)
        self._lock = threading.Lock()
        self._windows: list[deque[float]] = [deque() for _ in range(count)]
        self._cool_until = [0.0] * count
        self._strikes = [0] * count
        self._retired = [False] * count
        self._next = 0
        self._max_per_key = max_per_key
        self._window_s = window_s
        self._interval = 1.0 / rate_per_s
        self._tolerance = self._interval * (burst - 1)
        self._tat = 0.0  # GCRA "theoretical arrival time" of the next request

    def reserve(self, max_wait: float) -> KeyLease | KeyDenied:
        """Book a key and a budget slot no more than `max_wait` seconds away."""
        with self._lock:
            now = time.monotonic()
            index = self._free_key(now)
            if index is None:
                if not self._keys:
                    return KeyDenied(UwStatus.AUTH, "no UW API keys loaded", True)
                if all(self._retired):
                    return KeyDenied(UwStatus.AUTH, "every UW API key has been retired", True)
                return KeyDenied(UwStatus.RATE_LIMITED,
                                 "every UW API key is cooling down or at its rate limit", True)
            tat = max(self._tat, now)
            delay = max(0.0, tat - self._tolerance - now)
            if delay > max_wait:
                return KeyDenied(UwStatus.RATE_LIMITED,
                                 f"upstream budget: next slot in {delay:.2f}s", False)
            self._tat = tat + self._interval
            self._windows[index].append(now + delay)
            self._next = (index + 1) % len(self._keys)
            return KeyLease(index, self._keys[index], delay)

    def _free_key(self, now: float) -> int | None:
        count = len(self._keys)
        for step in range(count):
            index = (self._next + step) % count
            if self._retired[index] or self._cool_until[index] > now:
                continue
            window = self._windows[index]
            while window and window[0] <= now - self._window_s:
                window.popleft()
            if len(window) < self._max_per_key:
                return index
        return None

    def cool_down(self, index: int, seconds: float) -> None:
        with self._lock:
            self._cool_until[index] = max(self._cool_until[index], time.monotonic() + seconds)

    def record_accepted(self, index: int) -> None:
        with self._lock:
            self._strikes[index] = 0

    def record_rejected(self, index: int) -> bool:
        """Count a rejection that another key proved was the key's fault; True once retired."""
        with self._lock:
            self._strikes[index] += 1
            self._cool_until[index] = time.monotonic() + _REJECTED_KEY_COOLDOWN_S
            if self._strikes[index] >= _RETIRE_AFTER_STRIKES:
                self._retired[index] = True
            return self._retired[index]

    def counts(self) -> tuple[int, int]:
        """(loaded, live): live keys are the ones not retired."""
        with self._lock:
            return len(self._keys), self._retired.count(False)


# ════════════════════════════════════════════════════════════════════
# Circuit breaker
# ════════════════════════════════════════════════════════════════════

class Admission(Enum):
    CLOSED = "closed"  # the circuit is closed: send
    PROBE = "probe"  # the circuit is half open and this call is its one probe: send
    REFUSED = "refused"  # the circuit is open: do not send


class CircuitBreaker:
    """Opens after `threshold` consecutive upstream failures; once `open_s` has passed it admits
    one probe, and a success closes it."""

    def __init__(self, threshold: int = BREAKER_THRESHOLD, open_s: float = BREAKER_OPEN_S) -> None:
        self._lock = threading.Lock()
        self._threshold = threshold
        self._open_s = open_s
        self._failures = 0
        self._open_until = 0.0
        self._probe_out = False  # a probe was admitted and nothing has been recorded since

    def admit(self) -> Admission:
        with self._lock:
            if self._failures < self._threshold:
                return Admission.CLOSED
            now = time.monotonic()
            if now < self._open_until:
                return Admission.REFUSED
            # Re-arm first, so a probe that never reports back cannot leave the circuit half
            # open for good.
            self._open_until = now + self._open_s
            self._probe_out = True
            return Admission.PROBE

    def return_probe(self) -> None:
        """Give back a probe that was admitted but never sent, so the next caller can probe."""
        with self._lock:
            # A result recorded since then is fresher evidence than the probe would have been.
            if self._probe_out:
                self._probe_out = False
                self._open_until = 0.0

    def record_success(self) -> None:
        with self._lock:
            was_open = self._failures >= self._threshold
            self._failures = 0
            self._open_until = 0.0
            self._probe_out = False
        if was_open:
            log.warning("UW API circuit closed: UW answered again")

    def record_failure(self) -> None:
        with self._lock:
            self._failures += 1
            self._probe_out = False
            opened = self._failures == self._threshold
            if self._failures >= self._threshold:
                self._open_until = time.monotonic() + self._open_s
        if opened:
            log.error("UW API circuit open after %d consecutive failures; calls with a "
                      "deadline are refused for %.0fs", self._threshold, self._open_s)


# ════════════════════════════════════════════════════════════════════
# Caches
# ════════════════════════════════════════════════════════════════════

K = TypeVar("K")
V = TypeVar("V")


class TtlCache(Generic[K, V]):
    """A thread-safe map whose entries expire, holding at most `max_entries` (oldest out first)."""

    def __init__(self, max_entries: int) -> None:
        self._lock = threading.Lock()
        self._max_entries = max_entries
        self._entries: OrderedDict[K, tuple[float, V]] = OrderedDict()

    def get(self, key: K) -> V | None:
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                return None
            expires_at, value = entry
            if expires_at <= time.monotonic():
                del self._entries[key]
                return None
            return value

    def put(self, key: K, value: V, ttl_s: float) -> None:
        with self._lock:
            now = time.monotonic()
            self._entries[key] = (now + ttl_s, value)
            self._entries.move_to_end(key)
            if len(self._entries) > self._max_entries:
                for stale in [k for k, (expires_at, _) in self._entries.items() if expires_at <= now]:
                    del self._entries[stale]
                while len(self._entries) > self._max_entries:
                    self._entries.popitem(last=False)

    def __len__(self) -> int:
        with self._lock:
            return len(self._entries)


@dataclass(frozen=True)
class _Cached:
    status: UwStatus  # OK or NOT_FOUND
    data: Json | None
    fetched_at: datetime | None


# ════════════════════════════════════════════════════════════════════
# HTTP
# ════════════════════════════════════════════════════════════════════

Shape: TypeAlias = Callable[[Any], str | None]  # what is wrong with a body, or None


def _json_container(body: Any) -> str | None:
    if isinstance(body, (list, dict)):
        return None
    return f"expected a JSON list or object, got {type(body).__name__}"


def _list_of_objects(body: Any) -> str | None:
    if not isinstance(body, list):
        return f"expected a JSON list, got {type(body).__name__}"
    if not all(isinstance(item, dict) for item in body):
        return "expected a JSON list of objects"
    return None


def _session() -> requests.Session:
    # One session per thread: connections are reused, and no Session is shared across threads.
    session: requests.Session | None = getattr(_local, "session", None)
    if session is None:
        session = requests.Session()
        _local.session = session
    return session


def _url(path: str) -> str:
    if path.startswith(UW_BASE_URL + "/"):
        return path
    if path.startswith("/"):
        return UW_BASE_URL + path
    raise ValueError(f"not a UW OpenData API path: {path!r}")  # keys go to UW only


def _is_number(text: str) -> bool:
    # str.isdigit alone also accepts characters such as "²", which int() and float() reject.
    return text.isascii() and text.isdigit()


def _retry_after(response: requests.Response) -> float:
    value = response.headers.get("Retry-After", "").strip()
    if not _is_number(value):
        return _RATE_LIMIT_COOLDOWN_S
    return min(max(float(value), 1.0), _MAX_RETRY_AFTER_S)


class _Kind(Enum):
    ACCEPTED = "accepted"  # 200 or 404: UW took the key and answered; stop
    REFUSED = "refused"  # other 3xx/4xx, or the request could not be made: final, not the key
    REJECTED = "rejected"  # 401/403: try another key
    THROTTLED = "throttled"  # 429: the key cools down; try another
    TIMED_OUT = "timed_out"  # retry at once
    FAILED = "failed"  # 5xx or connection error: retry after a short pause


Timeouts: TypeAlias = tuple[float, float]  # (connect, read) in seconds


def _timeout_counts(exc: requests.Timeout, given: Timeouts, usual: Timeouts) -> bool:
    """Whether UW had enough time in the phase that expired for the timeout to say it is slow."""
    phase = 0 if isinstance(exc, requests.ConnectTimeout) else 1
    return given[phase] >= usual[phase] * _COUNTED_TIMEOUT_SHARE


def _attempt(url: str, lease: KeyLease, timeout: Timeouts, usual: Timeouts,
             shape: Shape) -> tuple[UwResult[Any], _Kind]:
    """One request. `timeout` is what this attempt was given, `usual` what it would have had
    without the caller's deadline. Never raises: every caller relies on getting a result."""
    try:
        # No redirects: following one would send the key to wherever it points.
        response = _session().get(url, headers={"x-api-key": lease.key}, timeout=timeout,
                                  allow_redirects=False)
    except requests.Timeout as exc:
        if _timeout_counts(exc, timeout, usual):
            _breaker.record_failure()
        detail = f"timeout ({timeout[0]:.1f}s connect, {timeout[1]:.1f}s read)"
        return _failure(UwStatus.ERROR, detail), _Kind.TIMED_OUT
    except requests.RequestException as exc:
        _breaker.record_failure()
        return _failure(UwStatus.ERROR, f"connection error ({type(exc).__name__})"), _Kind.FAILED
    except Exception as exc:  # noqa: BLE001 - callers rely on a result, never an exception
        # Not a network failure, so it says nothing about UW: a bug, or the library refusing its
        # arguments (requests raises a plain ValueError for a zero timeout). Only the type is
        # logged (no exc_info), because a message can quote the request headers, and so the key.
        log.error("UW API request to %s raised %s", url, type(exc).__name__)
        return _failure(UwStatus.ERROR, f"request failed ({type(exc).__name__})"), _Kind.REFUSED

    code = response.status_code
    if code >= 500:
        _breaker.record_failure()
        return _failure(UwStatus.ERROR, f"HTTP {code}"), _Kind.FAILED
    _breaker.record_success()
    if code == 429:
        _pool.cool_down(lease.index, _retry_after(response))
        log.warning("UW API key #%d was rate limited (HTTP 429)", lease.index)
        return _failure(UwStatus.RATE_LIMITED, "HTTP 429"), _Kind.THROTTLED
    if code in (401, 403):
        log.warning("UW API rejected key #%d (HTTP %d)", lease.index, code)
        return _failure(UwStatus.AUTH, f"HTTP {code}"), _Kind.REJECTED
    if code not in (200, 404):
        return _failure(UwStatus.ERROR, f"HTTP {code}"), _Kind.REFUSED

    _pool.record_accepted(lease.index)
    if code == 404:
        return _failure(UwStatus.NOT_FOUND, "HTTP 404"), _Kind.ACCEPTED
    try:
        body = response.json()
    except ValueError:
        return _failure(UwStatus.ERROR, "response body is not JSON"), _Kind.ACCEPTED
    except RecursionError:  # what the json module raises for arrays nested thousands deep
        return _failure(UwStatus.ERROR, "response body is nested too deeply"), _Kind.ACCEPTED
    problem = shape(body)
    if problem:
        return _failure(UwStatus.ERROR, problem), _Kind.ACCEPTED
    return UwResult(UwStatus.OK, body, datetime.now(UTC)), _Kind.ACCEPTED


def _confirm_rejections(rejected: list[int], accepted_index: int) -> None:
    # A 401/403 counts against a key only once another key has worked for the same request:
    # if every key is refused, the request (or UW) is at fault, and striking keys for it would
    # let anyone who can make us send such a request switch the whole pool off.
    for index in rejected:
        if index != accepted_index and _pool.record_rejected(index):
            log.error("UW API key #%d retired after %d confirmed rejections",
                      index, _RETIRE_AFTER_STRIKES)


@dataclass(frozen=True)
class _Outcome:
    result: UwResult[Any]
    sent: int = 0  # requests sent to UW; 0 when the call was refused here
    rejected: tuple[int, ...] = ()  # the key index of each request UW answered with 401/403
    no_key_free: bool = False  # refused here because the pool had no usable key


@dataclass(frozen=True)
class _Ready:
    """A key whose budget slot has come, and the timeouts its request may use."""

    lease: KeyLease
    timeout: Timeouts


def _deadline_exceeded() -> _Outcome:
    return _Outcome(_failure(UwStatus.ERROR, "deadline exceeded"))


def _longest_wait(remaining: float) -> float:
    """The longest sleep after which a thread that wakes up to _WAKE_SLACK_S late still has
    _MIN_ATTEMPT_S left; 0 when there is no room to wait at all."""
    return max(0.0, remaining - _MIN_ATTEMPT_S - _WAKE_SLACK_S)


def _next_attempt(budget: Deadline, gated: bool, usual: Timeouts) -> _Ready | _Outcome:
    """Book a key, wait for its slot and check the deadline again; or the refusal that means
    no request is sent."""
    remaining = budget.remaining()
    if remaining < _MIN_ATTEMPT_S:
        return _deadline_exceeded()
    admission = _breaker.admit() if gated else Admission.CLOSED
    if admission is Admission.REFUSED:
        return _Outcome(_failure(UwStatus.ERROR, _CIRCUIT_OPEN))
    grant = _pool.reserve(max_wait=_longest_wait(remaining))
    if isinstance(grant, KeyDenied):
        refusal = _Outcome(_failure(grant.status, grant.detail), no_key_free=grant.no_key_free)
    else:
        if grant.delay > 0:
            time.sleep(grant.delay)
        # A thread can wake later than _WAKE_SLACK_S allows for. A slot not used is not given
        # back: its moment has passed.
        remaining = budget.remaining()
        if remaining >= _MIN_ATTEMPT_S:
            return _Ready(grant, (min(usual[0], remaining), min(usual[1], remaining)))
        refusal = _deadline_exceeded()
    if admission is Admission.PROBE:
        _breaker.return_probe()  # it was never sent; otherwise no probe goes out for 30 s
    return refusal


def _request(url: str, budget: Deadline, *, gated: bool, read_timeout: float,
             shape: Shape) -> _Outcome:
    usual = (CONNECT_TIMEOUT_S, read_timeout)
    ready = _next_attempt(budget, gated, usual)
    if isinstance(ready, _Outcome):
        return ready
    sent = 0
    rejected: list[int] = []
    while True:
        result, kind = _attempt(url, ready.lease, ready.timeout, usual, shape)
        sent += 1
        if kind is _Kind.ACCEPTED:
            _confirm_rejections(rejected, ready.lease.index)
            break
        if kind is _Kind.REFUSED:
            break
        if kind is _Kind.REJECTED:
            rejected.append(ready.lease.index)
        if sent == _MAX_ATTEMPTS:
            break
        if kind is _Kind.FAILED:
            # Cut to fit the deadline; with no room for any pause the retry goes at once.
            pause = min(_RETRY_PAUSE_S, _longest_wait(budget.remaining()))
            if pause > 0:
                time.sleep(pause)
        retry = _next_attempt(budget, gated, usual)
        if isinstance(retry, _Outcome):
            break  # a retry that cannot be sent: report what the last request got
        ready = retry
    return _Outcome(result, sent, tuple(rejected))


def _log_failure(path: str, outcome: _Outcome) -> None:
    result = outcome.result
    if result.ok:
        return
    if result.status is UwStatus.NOT_FOUND or result.detail == _CIRCUIT_OPEN:
        # Expected, or already reported once by the breaker when it opened.
        log.debug("UW API %s: %s (%s)", path, result.status, result.detail)
    elif outcome.sent == 0 and outcome.no_key_free:
        log.warning("UW API %s not requested: %s", path, result.detail)
    elif outcome.sent == 0:
        # The caller's own deadline or the shared budget: load shedding, not a fault.
        log.info("UW API %s not requested: %s", path, result.detail)
    elif len(outcome.rejected) == outcome.sent:
        keys = ", ".join(f"#{index}" for index in sorted(set(outcome.rejected)))
        log.error("UW API %s: UW rejected all %d request(s); key(s) tried: %s (%s)",
                  path, outcome.sent, keys, result.detail)
    else:
        log.warning("UW API %s failed: %s (%s)", path, result.status, result.detail)


def _check_deadline(deadline: object) -> None:
    # A number of seconds would otherwise fail deep inside a request, and only on a cache miss.
    # A Deadline, unlike seconds, is one point in time shared by every call it is passed to.
    if deadline is not None and not isinstance(deadline, Deadline):
        raise TypeError(f"deadline must be a Deadline (Deadline.after(seconds)) or None, "
                        f"not {type(deadline).__name__}")


def _fetch(path: str, *, deadline: Deadline | None, skip_cache: bool, read_timeout: float,
           shape: Shape, store_ok: bool = True) -> UwResult[Any]:
    url = _url(path)
    if not skip_cache:
        hit = _cache.get(url)
        if hit is not None:
            return UwResult(hit.status, hit.data, hit.fetched_at, "from cache", cached=True)

    if deadline is None:
        budget = Deadline.after(CONNECT_TIMEOUT_S + read_timeout + _RETRY_SLACK_S)
    else:
        budget = deadline
    # Only callers that set a deadline are interactive; batch jobs ride out an open circuit.
    outcome = _request(url, budget, gated=deadline is not None, read_timeout=read_timeout,
                       shape=shape)
    result = outcome.result
    if not skip_cache:
        if result.ok and store_ok:
            _cache.put(url, _Cached(result.status, result.data, result.fetched_at),
                       CACHE_STALE_SECONDS)
        elif result.status is UwStatus.NOT_FOUND:
            _cache.put(url, _Cached(result.status, None, None), NOT_FOUND_TTL_S)
    _log_failure(path, outcome)
    return result


def uw_api_fetch(path: str, *, deadline: Deadline | None = None, skip_cache: bool = False,
                 read_timeout: float = READ_TIMEOUT_S) -> UwResult[Json]:
    """GET a UW OpenData path such as "/v3/Terms"; ok when the body is a JSON list or object.

    `read_timeout` is for the few whole-term lists that take longer to start arriving.
    """
    _check_deadline(deadline)
    return _fetch(path, deadline=deadline, skip_cache=skip_cache, read_timeout=read_timeout,
                  shape=_json_container)


# ════════════════════════════════════════════════════════════════════
# Course lookup
# ════════════════════════════════════════════════════════════════════

_CODE_RE = re.compile(r"[A-Z0-9]{1,12}")  # a safe path segment; UW codes are letters and digits
_TERM_RE = re.compile(r"[0-9]{4}")


def _offer_number(value: Any) -> int | None:
    if isinstance(value, int) and not isinstance(value, bool):
        return value
    if isinstance(value, str) and _is_number(value.strip()):
        return int(value)
    return None


def _normalise(subject: str, catalog: str, term: str) -> tuple[str, str, str] | None:
    subject, catalog, term = subject.strip().upper(), catalog.strip().upper(), str(term).strip()
    if _CODE_RE.fullmatch(subject) and _CODE_RE.fullmatch(catalog) and _TERM_RE.fullmatch(term):
        return subject, catalog, term
    return None


def _index_courses(items: ClassList) -> dict[str, CourseRef]:
    refs: dict[str, CourseRef] = {}
    for item in items:
        catalog = str(item.get("catalogNumber") or "").strip().upper()
        course_id = str(item.get("courseId") or "").strip()
        if catalog and course_id:
            # A repeated catalog number: the last entry wins, as in the resolver this replaced.
            # Nothing recorded shows which entry is right, so the old choice stands.
            refs[catalog] = CourseRef(course_id, _offer_number(item.get("courseOfferNumber")))
    return refs


def _lookup(subject: str, catalog: str, term: str,
            deadline: Deadline | None) -> CourseRef | UwResult[Any]:
    """The listing's CourseRef, or the failed result that explains why there is none."""
    key = (term, subject)
    refs = _course_lists.get(key)
    if refs is None:
        listed = _fetch(f"/v3/Courses/{term}/{subject}", deadline=deadline, skip_cache=False,
                        read_timeout=READ_TIMEOUT_S, shape=_list_of_objects, store_ok=False)
        if not listed.ok:
            return listed
        refs = _index_courses(listed.data or [])
        # An empty list is a short-lived "not found", never an hour of it.
        _course_lists.put(key, refs, COURSE_LIST_TTL_S if refs else NOT_FOUND_TTL_S)
    ref = refs.get(catalog)
    if ref is None:
        return _failure(UwStatus.NOT_FOUND,
                        f"{subject} {catalog} is not in UW's course list for term {term}")
    return ref


def resolve_course(subject: str, catalog: str, term: str, *,
                   deadline: Deadline | None = None) -> CourseRef | None:
    """Map ("CS", "341", "1271") to UW's numeric course id and offer number."""
    _check_deadline(deadline)
    codes = _normalise(subject, catalog, term)
    if codes is None:
        return None
    found = _lookup(*codes, deadline)
    return found if isinstance(found, CourseRef) else None


def get_class_schedule(subject: str, catalog: str, term: str, *, filter_offer: bool = True,
                       skip_cache: bool = False,
                       deadline: Deadline | None = None) -> UwResult[ClassList]:
    """The course's classes in `term`, from /v3/ClassSchedules/{term}/{courseId}.

    With `filter_offer`, only the classes of this listing's offer number are kept (a cross-listed
    sibling's classes are dropped). The watchlist poller passes False: it matches by class
    number, and a watch may point at a sibling's class. `skip_cache` makes the class fetch fresh;
    the course-id lookup still uses its hour-long map.
    """
    _check_deadline(deadline)
    codes = _normalise(subject, catalog, term)
    if codes is None:
        return _failure(UwStatus.NOT_FOUND, "not a valid course code and term")
    found = _lookup(*codes, deadline)
    if isinstance(found, UwResult):
        return found
    result = _fetch(f"/v3/ClassSchedules/{codes[2]}/{found.course_id}", deadline=deadline,
                    skip_cache=skip_cache, read_timeout=READ_TIMEOUT_S, shape=_list_of_objects)
    if not result.ok or not filter_offer or found.offer_number is None:
        return result
    classes: ClassList = result.data or []
    # A class without an offer number cannot be attributed, so it is kept: hiding it would
    # empty every course's sections if UW ever dropped the field.
    kept = [c for c in classes
            if _offer_number(c.get("courseOfferNumber")) in (found.offer_number, None)]
    unmarked = sum(1 for c in kept if _offer_number(c.get("courseOfferNumber")) is None)
    if unmarked and not result.cached:
        log.warning("%d class(es) of %s %s (term %s) carry no courseOfferNumber; kept unfiltered",
                    unmarked, codes[0], codes[1], codes[2])
    return replace(result, data=kept)


# ════════════════════════════════════════════════════════════════════
# Health
# ════════════════════════════════════════════════════════════════════

def pool_health() -> dict[str, int]:
    """Key counts for readiness checks, without per-key detail."""
    loaded, live = _pool.counts()
    return {"loaded": loaded, "live": live, "expected_min": EXPECTED_MIN_KEYS}


# ════════════════════════════════════════════════════════════════════
# Legacy wrappers: None on anything but "ok"
# ════════════════════════════════════════════════════════════════════

def uw_api_get(path: str, *, timeout: float | None = None, skip_cache: bool = False) -> Json | None:
    """The parsed body, or None. `timeout` is the read timeout (default `READ_TIMEOUT_S`)."""
    result = uw_api_fetch(path, skip_cache=skip_cache,
                          read_timeout=READ_TIMEOUT_S if timeout is None else timeout)
    return result.data if result.ok else None


def get_schedule_by_course(subject: str, catalog: str, term_code: str) -> ClassList | None:
    """Every class under the course's numeric id (no offer filter), or None."""
    result = get_class_schedule(subject, catalog, term_code, filter_offer=False)
    return result.data if result.ok else None


def resolve_numeric_course_id(subject: str, catalog: str, term_code: str) -> str | None:
    ref = resolve_course(subject, catalog, term_code)
    return ref.course_id if ref else None


def get_pool_stats() -> dict[str, int]:
    """Counts for /health; no per-key detail."""
    loaded, live = _pool.counts()
    return {
        "total_keys": loaded,
        "live_keys": live,
        "cache_entries": len(_cache),
        "cache_stale_seconds": CACHE_STALE_SECONDS,
    }


# ════════════════════════════════════════════════════════════════════
# Process state
# ════════════════════════════════════════════════════════════════════

def _load_configured_keys() -> KeyLoad:
    keys_file = Path(settings.project_root) / "api_keys.txt"
    load = load_keys(settings.uw_api_key, keys_file)
    _log_key_load(load, keys_file)
    return load


_keys: list[str] = list(_load_configured_keys().keys)  # also read by scripts/count_keys.py
_pool = KeyPool(_keys)
_breaker = CircuitBreaker()
_cache: TtlCache[str, _Cached] = TtlCache(_CACHE_MAX_ENTRIES)
_course_lists: TtlCache[tuple[str, str], dict[str, CourseRef]] = TtlCache(_COURSE_LIST_MAX_ENTRIES)
_local = threading.local()
