"""Seat alerts: each armed watch is checked about once a minute, and its student is emailed once when the
class has room.

It runs on the worker VM (worker/main.py), never on Cloud Run. One cycle, `_check_and_notify()`:

1. Take the armed watches that are due (`notify_enabled`, not waiting out a failed send) from the
   WatchList: it reads them, and supported_terms, from the database at most every
   WATCH_LIST_REFRESH_SECONDS and right after a cycle that wrote anything, so the database
   (Neon, billed while awake, asleep after five idle minutes) can sleep between reads.
2. Judge each one before asking UW: a watch on no usable course code, or in a term supported_terms
   does not list as active, is switched off with the reason in `last_error`. If supported_terms cannot
   be read at all, or is empty, every watch is checked in the term it names, as before this check.
3. Ask UW once per course and term for every class of the course, fresh (no response cache) and
   without the offer-number filter: a watch matches its class number, which may belong to a
   cross-listed sibling listing.
4. For each watch whose class has room: build the email, claim the watch, send, record the outcome.
5. Record the heartbeat, `beat("watchlist-poller", ...)`, with the cycle's counts, in the cycles that
   used the database anyway (a read or a write): every WATCH_LIST_REFRESH_SECONDS at the least.

A bad row or an odd UW answer costs only its own watch or course: each is handled on its own and
logged by watch id, never by address. A cycle starts no UW request and no send after
CYCLE_BUDGET_SECONDS, so it ends well inside the five minutes after which the poller counts as stale.

The alert's state is the notify_* columns of user_watchlist (migration 0003):

    notify_enabled      armed
    notify_generation   moves on with every change of notify_enabled, made by the student
                        (coursematch/api/watchlist_notify.py) or by this poller, and after a send
                        Resend did not take when no earlier attempt under the key may have been taken
    notify_claimed_at   the lease taken before a send; a lease older than LEASE is void
    notify_attempts     failed sends in this arming that count toward MAX_SEND_ATTEMPTS
    next_attempt_at     no send before this time, after a failed one
    last_error          why this poller switched the alert off, or why the last send failed (LastError)
    not_found_count     consecutive cycles in which UW did not list the class
    last_notified_at    when the last alert email went out

At most one email per arming. The claim is committed before the send, and the send carries the
idempotency key "watchlist-alert-<id>-<generation>". Resend delivers one message per key: a later
request under it gets the first answer back, or a 409 that the email service reads as "already sent".
So the key stays while any attempt under it may have been taken: one whose outcome the poller never
learnt (a timeout, a 5xx, a 200 without a body), or one that left its lease behind (a write lost after
the send, a crash). last_error = email_unconfirmed marks such a key until the generation moves; a claim
that takes over an expired lease sets it. Only when no attempt under the key can have been taken does
a send Resend did not take (SendFailure.not_taken) move the generation on, so the retry is a new
request rather than the replay of a refused one. Every write after the send applies only while the
generation is the one claimed, so a student who switches the alert off or on meanwhile keeps that
choice. If the write after a successful send fails, the lease holds the watch for LEASE.

Keeping a key errs toward no second email: had the earlier attempt never arrived, and Resend stored a
refusal under the key, the retry would read as already sent. Resend keeps a key for 24 hours. Counted
attempts give up within about two hours, so a key outlives them; only a fault on our side lasting
longer than a day after an unconfirmed send could outlast it.

A failed send backs off and counts toward MAX_SEND_ATTEMPTS, after which the alert is switched off;
a refusal of this message for good switches it off at once. A fault on our side (no API key, a
refused key or sending domain, the account's quota) waits SETUP_RETRY and is never counted, so an
operator's mistake never switches a student's alert off.
"""

import datetime as dt
import enum
import logging
import re
import threading
import time
from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from typing import Any, Protocol

from pydantic import BaseModel
from sqlalchemy import Engine, TextClause, bindparam, text

from coursematch.api.email_service import (
    AlertResponse,
    CourseOpeningAlert,
    SeatCount,
    SendFailure,
    get_email_service,
)
from coursematch.api.uw_api_pool import ClassList, UwStatus, get_class_schedule
from coursematch.database.connection import engine
from coursematch.domain.accounts import is_placeholder_email
from coursematch.domain.terms import Term, all_terms
from coursematch.ops.heartbeat import beat
from coursematch.ops.registry import WATCHLIST_POLLER

log = logging.getLogger("coursematch.watchlist_poller")

POLL_INTERVAL_SECONDS = 60
CYCLE_BUDGET_SECONDS = 120
# How long a read of the armed watches is used. A watch added since is first checked at the next read.
WATCH_LIST_REFRESH_SECONDS = 15 * 60
# worker/main.py restarts the poller when no cycle has completed for this long.
STALL_LIMIT = dt.timedelta(minutes=5)
LEASE = dt.timedelta(minutes=10)
MAX_SEND_ATTEMPTS = 8
FIRST_RETRY = dt.timedelta(minutes=1)
LONGEST_RETRY = dt.timedelta(hours=1)
SETUP_RETRY = dt.timedelta(minutes=10)

_COURSE_PART = re.compile(r"[A-Z0-9]{1,12}")

# Watch ids already reported, so the log says each of these once per process, not every minute.
_no_address_reported: set[int] = set()
_seats_unknown_reported: set[int] = set()


class LastError(enum.StrEnum):
    """What user_watchlist.last_error holds: a code the app can show, never error text."""

    TERM_FINISHED = "term_finished"
    TERM_UNKNOWN = "term_unknown"
    COURSE_UNKNOWN = "course_unknown"
    EMAIL_FAILED = "email_failed"  # still armed: the next send waits for next_attempt_at
    EMAIL_UNCONFIRMED = "email_unconfirmed"  # as EMAIL_FAILED, and the key may have been taken: it stays
    EMAIL_REJECTED = "email_rejected"
    EMAIL_GAVE_UP = "email_gave_up"


class Skip(enum.StrEnum):
    """Why a watch was not judged or not emailed in a cycle. Counted and logged, not stored."""

    NOT_FOUND = "not_found"
    UW_UNAVAILABLE = "uw_unavailable"
    SEATS_UNKNOWN = "seats_unknown"
    NO_TERM = "no_term"
    NO_ADDRESS = "no_address"
    CLAIMED = "claimed"
    CYCLE_BUDGET = "cycle_budget"
    ERROR = "error"


@dataclass
class CycleReport:
    armed: int = 0
    checked: int = 0
    sent: int = 0
    failed: int = 0
    stopped: int = 0
    skipped: Counter[Skip] = field(default_factory=Counter)
    read_database: bool = False  # this cycle read the watches from the database, not the WatchList's copy
    wrote: bool = False  # this cycle wrote (or tried to write) a watch, so the copy may be out of date

    def skip(self, reason: Skip, count: int = 1) -> None:
        self.skipped[reason] += count

    def counts(self) -> dict[str, int]:
        """The heartbeat's detail: counts only."""
        return {"armed": self.armed, "checked": self.checked, "skipped": sum(self.skipped.values()),
                "sent": self.sent, "failed": self.failed, "stopped": self.stopped}


@dataclass(frozen=True)
class Watch:
    id: int
    section_id: int
    course_id: str | None
    term_code: str | None
    generation: int
    attempts: int
    not_found_count: int
    email: str | None
    name: str | None
    next_attempt_at: dt.datetime | None = None

    @property
    def idempotency_key(self) -> str:
        return f"watchlist-alert-{self.id}-{self.generation}"


@dataclass(frozen=True)
class ClassSeats:
    enrolled: int
    capacity: int
    label: str  # component and section, e.g. "LEC 1"

    @property
    def has_room(self) -> bool:
        return self.enrolled < self.capacity


class Claim(enum.Enum):
    """A watch claimed for a send, and what its idempotency key may already carry."""

    KEY_UNUSED = "no attempt under the key can have been delivered"
    KEY_MAYBE_USED = "an attempt under the key may have been delivered"


class Mailer(Protocol):
    def send_course_opening(self, alert: CourseOpeningAlert) -> AlertResponse: ...


Fetch = Callable[[str, str, str], ClassList]


# ── UW ─────────────────────────────────────────────────────────────
class ClassesUnavailable(Exception):
    """UW did not answer a class-schedule request with the course's classes."""

    def __init__(self, status: UwStatus, detail: str):
        super().__init__(f"{status}: {detail}")
        self.status = status


def get_schedule_by_course(subject: str, catalog: str, term: str) -> ClassList:
    """Every class UW lists under the course in `term`, asked now: no response cache, no offer filter.

    Raises ClassesUnavailable with UW's status when the answer is not ok. (It keeps the name of the
    untyped wrapper it replaced, under which tests/hotfix/test_account_email.py stands in for UW.)
    """
    result = get_class_schedule(subject, catalog, term, filter_offer=False, skip_cache=True)
    if not result.ok:
        raise ClassesUnavailable(result.status, result.detail)
    return result.data or []


def _seat_count(value: Any) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def _seats_by_class(classes: ClassList) -> dict[int, ClassSeats | None]:
    """Seats per class number; None for a listed class whose counts cannot be used."""
    seats: dict[int, ClassSeats | None] = {}
    for item in classes:
        number = item.get("classNumber")
        if not isinstance(number, int) or isinstance(number, bool):
            continue
        enrolled = _seat_count(item.get("enrolledStudents"))
        capacity = _seat_count(item.get("maxEnrollmentCapacity"))
        component = str(item.get("courseComponent") or "").strip()
        section = item.get("classSection")
        label = f"{component} {section}" if component and section is not None else component
        seats[number] = None if enrolled is None or capacity is None else ClassSeats(enrolled, capacity, label)
    return seats


# ── Judging a watch before UW ──────────────────────────────────────
def _course_parts(course_id: str | None) -> tuple[str, str] | None:
    parts = (course_id or "").strip().upper().split()
    if len(parts) == 2 and all(_COURSE_PART.fullmatch(part) for part in parts):
        return parts[0], parts[1]
    return None


def _read_terms() -> dict[str, Term] | None:
    """supported_terms by code; None when it cannot be read, or is empty."""
    try:
        terms = {term.code: term for term in all_terms()}
    except Exception as exc:  # noqa: BLE001  the cycle goes on without the term check, and says so
        problem = f"could not be read ({type(exc).__name__})"
    else:
        if terms:
            return terms
        # An emptied table is a broken rollover, not a reason to switch every alert off.
        problem = "is empty"
    log.warning("supported_terms %s; this cycle checks every watch in the term it names", problem)
    return None


def _target(watch: Watch, terms: dict[str, Term] | None) -> tuple[str, str, str] | LastError | Skip:
    """The (subject, catalog, term) to ask UW about; or why the watch can never be checked as it stands
    (LastError); or why it cannot be this cycle (Skip)."""
    parts = _course_parts(watch.course_id)
    if parts is None:
        return LastError.COURSE_UNKNOWN
    code = (watch.term_code or "").strip()  # stripped as resolve_term strips it for the toggle
    if terms is not None:
        term = terms.get(code)
        if term is None:
            return LastError.TERM_UNKNOWN
        if not term.is_active:
            return LastError.TERM_FINISHED
    if not code:  # possible only while supported_terms cannot be read
        return Skip.NO_TERM
    return parts[0], parts[1], code


# ── Database ───────────────────────────────────────────────────────
_DUE = text("""
    SELECT uw.id, uw.section_id, uw.course_id, uw.term_code, uw.notify_generation, uw.notify_attempts,
           uw.not_found_count, uw.next_attempt_at, u.email, u.name
    FROM user_watchlist uw
    JOIN app_users u ON u.id = uw.user_id
    WHERE uw.notify_enabled = TRUE
    ORDER BY uw.id
""")
# Every outcome clears the lease, so one still set is an attempt that never recorded its outcome.
_CLAIM = text("""
    UPDATE user_watchlist
    SET notify_claimed_at = :now,
        last_error = CASE WHEN notify_claimed_at IS NULL THEN last_error ELSE :unconfirmed END
    WHERE id = :id AND notify_enabled = TRUE AND notify_generation = :generation
      AND (notify_claimed_at IS NULL OR notify_claimed_at < :lease_start)
    RETURNING last_error
""")
_SENT = text("""
    UPDATE user_watchlist
    SET notify_enabled = FALSE, notify_generation = notify_generation + 1, last_notified_at = :now,
        notify_claimed_at = NULL, notify_attempts = 0, next_attempt_at = NULL, last_error = NULL
    WHERE id = :id AND notify_generation = :generation
""")
# The student changed the alert while it was being sent: their choice stands, the email is still recorded.
_SENT_AFTER_A_CHANGE = text("UPDATE user_watchlist SET last_notified_at = :now WHERE id = :id")
_END_ARMING = text("""
    UPDATE user_watchlist
    SET notify_enabled = FALSE, notify_generation = notify_generation + 1, last_error = :reason,
        notify_claimed_at = NULL, notify_attempts = 0, next_attempt_at = NULL
    WHERE id = :id AND notify_generation = :generation
""")
_BACK_OFF = text("""
    UPDATE user_watchlist
    SET notify_claimed_at = NULL, notify_attempts = :attempts, next_attempt_at = :retry_at, last_error = :reason,
        notify_generation = notify_generation + CASE WHEN :new_key THEN 1 ELSE 0 END
    WHERE id = :id AND notify_generation = :generation
""")
_MISSED = text("UPDATE user_watchlist SET not_found_count = not_found_count + 1 WHERE id IN :ids").bindparams(
    bindparam("ids", expanding=True))
_FOUND = text("UPDATE user_watchlist SET not_found_count = 0 WHERE id IN :ids").bindparams(
    bindparam("ids", expanding=True))


def _write(db: Engine, statement: TextClause, **params: object) -> int:
    """Run one statement in its own transaction; returns the rows it changed."""
    with db.begin() as conn:
        return conn.execute(statement, params).rowcount


def _armed_watches(db: Engine) -> list[Watch]:
    """Every armed watch, due or not: whether it is due is judged each cycle, against that cycle's time."""
    with db.connect() as conn:
        rows = conn.execute(_DUE).all()
    return [
        Watch(id=row.id, section_id=row.section_id, course_id=row.course_id, term_code=row.term_code,
              generation=row.notify_generation, attempts=row.notify_attempts,
              not_found_count=row.not_found_count, email=row.email, name=row.name,
              next_attempt_at=row.next_attempt_at)
        for row in rows
    ]


def _is_due(watch: Watch, now: dt.datetime) -> bool:
    return watch.next_attempt_at is None or watch.next_attempt_at <= now


class WatchList:
    """The armed watches and supported_terms as last read, so that most cycles ask only UW.

    Read every cycle, the database never slept: Neon stops its compute after five idle minutes and bills
    while it runs. This copy is read again once it is `refresh_seconds` old, and right after a cycle that
    wrote a watch (forget()). A watch added since the last read waits for the next one; a watch the student
    switched off is never sent for, because the claim checks its generation in the database.
    """

    def __init__(self, refresh_seconds: float = WATCH_LIST_REFRESH_SECONDS,
                 clock: Callable[[], float] = time.monotonic) -> None:
        self._refresh, self._clock = refresh_seconds, clock
        self._watches: list[Watch] | None = None
        self._terms: dict[str, Term] | None = None
        self._read_at = 0.0

    def read(self, db: Engine) -> tuple[list[Watch], dict[str, Term] | None, bool]:
        """The watches, the terms, and whether they were read from the database just now."""
        if self._watches is not None and self._clock() - self._read_at < self._refresh:
            return self._watches, self._terms, False
        watches = _armed_watches(db)
        self._watches, self._terms = watches, (_read_terms() if watches else None)
        self._read_at = self._clock()
        return self._watches, self._terms, True

    def forget(self) -> None:
        self._watches = None


def _claim(db: Engine, watch: Watch, now: dt.datetime) -> Claim | None:
    """None when the watch changed since it was read, or another poller's lease holds it."""
    with db.begin() as conn:
        claimed = conn.execute(_CLAIM, {"id": watch.id, "generation": watch.generation, "now": now,
                                        "lease_start": now - LEASE,
                                        "unconfirmed": LastError.EMAIL_UNCONFIRMED.value}).first()
    if claimed is None:
        return None
    return Claim.KEY_MAYBE_USED if claimed.last_error == LastError.EMAIL_UNCONFIRMED else Claim.KEY_UNUSED


def _record_sent(db: Engine, watch: Watch, now: dt.datetime) -> None:
    with db.begin() as conn:
        if conn.execute(_SENT, {"id": watch.id, "generation": watch.generation, "now": now}).rowcount == 0:
            conn.execute(_SENT_AFTER_A_CHANGE, {"id": watch.id, "now": now})


def _end_arming(db: Engine, watch: Watch, reason: LastError) -> None:
    _write(db, _END_ARMING, id=watch.id, generation=watch.generation, reason=reason.value)


def _count_misses(db: Engine, watches: Sequence[Watch], found: bool) -> None:
    """Bookkeeping only: a failed write is logged and the cycle goes on."""
    if not watches:
        return
    try:
        _write(db, _FOUND if found else _MISSED, ids=[watch.id for watch in watches])
    except Exception as exc:  # noqa: BLE001
        log.warning("Could not record the not-found count of watch(es) %s (%s)",
                    ", ".join(str(watch.id) for watch in watches), type(exc).__name__)


# ── One cycle ──────────────────────────────────────────────────────
def _retry_delay(attempts: int) -> dt.timedelta:
    return min(FIRST_RETRY * 2 ** (attempts - 1), LONGEST_RETRY)


def _record_failure(db: Engine, watch: Watch, claim: Claim, result: AlertResponse, now: dt.datetime) -> None:
    failure = result.failure or SendFailure.UNCONFIRMED
    if failure is SendFailure.REJECTED:
        _end_arming(db, watch, LastError.EMAIL_REJECTED)
        log.error("Watch %d: Resend refused the seat alert (%s); the alert is switched off", watch.id, result.message)
        return
    ours = failure in (SendFailure.NOT_CONFIGURED, SendFailure.SETUP)
    attempts = watch.attempts if ours else watch.attempts + 1
    if attempts >= MAX_SEND_ATTEMPTS:
        _end_arming(db, watch, LastError.EMAIL_GAVE_UP)
        log.error("Watch %d: seat alert not sent after %d attempts (%s); the alert is switched off",
                  watch.id, MAX_SEND_ATTEMPTS, result.message)
        return
    retry_at = now + (SETUP_RETRY if ours else _retry_delay(attempts))
    # A new key while an attempt under this one may have been delivered would let Resend deliver again.
    maybe_used = claim is Claim.KEY_MAYBE_USED or failure is SendFailure.UNCONFIRMED
    reason = LastError.EMAIL_UNCONFIRMED if maybe_used else LastError.EMAIL_FAILED
    _write(db, _BACK_OFF, id=watch.id, generation=watch.generation, attempts=attempts, retry_at=retry_at,
           reason=reason.value, new_key=failure.not_taken and not maybe_used)
    retry = retry_at.isoformat(timespec="seconds")
    if ours:
        log.error("Watch %d: seat alert not sent (%s); the alert stays armed and is tried again after %s, "
                  "not counted as an attempt", watch.id, result.message, retry)
    else:
        log.warning("Watch %d: seat alert not sent (%s); attempt %d of %d, next one after %s",
                    watch.id, result.message, attempts, MAX_SEND_ATTEMPTS, retry)


def _greeting_name(name: str | None, email: str) -> str:
    return (name or "").strip() or email.split("@")[0].strip() or "there"


def _alert_student(db: Engine, mailer: Mailer, watch: Watch, course: str, seats: ClassSeats, term_label: str | None,
                   now: dt.datetime, report: CycleReport) -> None:
    if watch.email is None or is_placeholder_email(watch.email):
        # Sending would bounce and spend the one-time alert, so it stays armed until the
        # account has a real address (coursematch/domain/accounts.py).
        if watch.id not in _no_address_reported:
            _no_address_reported.add(watch.id)
            log.warning("Watch %d: a seat is open in %s, but the account has no real email address yet; "
                        "the alert stays armed", watch.id, course)
        report.skip(Skip.NO_ADDRESS)
        return
    alert = CourseOpeningAlert(
        student_name=_greeting_name(watch.name, watch.email),
        student_email=watch.email,
        course_code=f"{course} {seats.label}".rstrip(),
        class_number=watch.section_id,
        term_label=term_label,
        seats=SeatCount(available=seats.capacity - seats.enrolled, capacity=seats.capacity),
        checked_at=now,
        idempotency_key=watch.idempotency_key,
    )
    report.wrote = True  # from the claim on, the watch in the database may differ from the kept copy
    claim = _claim(db, watch, now)
    if claim is None:
        log.info("Watch %d: changed or claimed elsewhere since it was read; not sent this cycle", watch.id)
        report.skip(Skip.CLAIMED)
        return
    result = mailer.send_course_opening(alert)
    if not result.success:
        report.failed += 1
        _record_failure(db, watch, claim, result, now)
        return
    report.sent += 1
    try:
        _record_sent(db, watch, now)
    except Exception:
        log.exception("Watch %d: the seat alert was sent (Resend id %s) but could not be recorded; the lease "
                      "holds the watch until %s, and the next attempt reuses the idempotency key",
                      watch.id, result.resend_id, (now + LEASE).isoformat(timespec="seconds"))
        return
    log.info("Watch %d: seat alert sent (Resend id %s)", watch.id, result.resend_id)


def _check_course(db: Engine, fetch: Fetch, mailer: Mailer, course: tuple[str, str, str], watches: list[Watch],
                  term_label: str | None, now: dt.datetime, out_of_time: Callable[[], bool],
                  report: CycleReport) -> None:
    subject, catalog, term_code = course
    ids = ", ".join(str(watch.id) for watch in watches)
    try:
        seats = _seats_by_class(fetch(subject, catalog, term_code))
    except ClassesUnavailable as exc:
        if exc.status is not UwStatus.NOT_FOUND:
            log.warning("UW did not answer for %s %s in term %s (%s); watch(es) %s wait for the next cycle",
                        subject, catalog, term_code, exc, ids)
            report.skip(Skip.UW_UNAVAILABLE, len(watches))
            return
        seats = {}  # UW does not list the course in this term: no class of it is found
    except Exception:
        log.exception("The classes of %s %s in term %s could not be read; watch(es) %s wait for the next cycle",
                      subject, catalog, term_code, ids)
        report.skip(Skip.ERROR, len(watches))
        return

    found = [watch for watch in watches if watch.section_id in seats]
    missing = [watch for watch in watches if watch.section_id not in seats]
    for watch in missing:
        report.skip(Skip.NOT_FOUND)
        if watch.not_found_count == 0:
            log.warning("Watch %d: UW does not list class %d under %s %s in term %s; it is checked again every cycle",
                        watch.id, watch.section_id, subject, catalog, term_code)
    recovered = [watch for watch in found if watch.not_found_count]
    if missing or recovered:
        report.wrote = True
    _count_misses(db, missing, found=False)
    _count_misses(db, recovered, found=True)

    for watch in found:
        class_seats = seats[watch.section_id]
        try:
            if class_seats is None:
                if watch.id not in _seats_unknown_reported:
                    _seats_unknown_reported.add(watch.id)
                    log.warning("Watch %d: UW gives no usable seat counts for class %d; it is checked again "
                                "every cycle", watch.id, watch.section_id)
                report.skip(Skip.SEATS_UNKNOWN)
                continue
            report.checked += 1
            if not class_seats.has_room:
                continue
            if out_of_time():
                # A send can take Resend's whole 30 s timeout; the next cycle sends what is left.
                report.skip(Skip.CYCLE_BUDGET)
                continue
            _alert_student(db, mailer, watch, f"{subject} {catalog}", class_seats, term_label, now, report)
        except Exception:
            log.exception("Watch %d could not be checked", watch.id)
            report.skip(Skip.ERROR)


def check_watchlist(db: Engine, fetch: Fetch, mailer: Mailer, *, now: dt.datetime,
                    clock: Callable[[], float] = time.monotonic, watch_list: WatchList | None = None) -> CycleReport:
    """Check once every armed watch that is due, as the module docstring describes. `now` is timezone-aware.

    Without `watch_list` the watches are read from the database, as by a WatchList that never keeps them.
    """
    started = clock()

    def out_of_time() -> bool:
        return clock() - started > CYCLE_BUDGET_SECONDS

    report = CycleReport()
    if watch_list is None:
        watch_list = WatchList(refresh_seconds=0)
    armed, terms, report.read_database = watch_list.read(db)
    watches = [watch for watch in armed if _is_due(watch, now)]
    report.armed = len(watches)
    if not watches:
        return report
    try:
        _check_watches(db, fetch, mailer, watches, terms, now, out_of_time, report)
    finally:
        if report.wrote:
            watch_list.forget()
    return report


def _check_watches(db: Engine, fetch: Fetch, mailer: Mailer, watches: list[Watch], terms: dict[str, Term] | None,
                   now: dt.datetime, out_of_time: Callable[[], bool], report: CycleReport) -> None:

    courses: dict[tuple[str, str, str], list[Watch]] = {}
    for watch in watches:
        target = _target(watch, terms)
        if isinstance(target, Skip):
            log.warning("Watch %d names no term, and supported_terms cannot be read to judge it; it waits for "
                        "the next cycle", watch.id)
            report.skip(target)
        elif isinstance(target, LastError):
            report.wrote = True
            try:
                _end_arming(db, watch, target)
            except Exception:
                log.exception("Watch %d: could not switch off its alert (%s)", watch.id, target.value)
                report.skip(Skip.ERROR)
                continue
            report.stopped += 1
            log.warning("Watch %d (course %r, term %r) cannot be checked: %s; its alert is switched off",
                        watch.id, watch.course_id, watch.term_code, target.value)
        else:
            courses.setdefault(target, []).append(watch)

    for course, group in courses.items():
        if out_of_time():
            report.skip(Skip.CYCLE_BUDGET, len(group))
            continue
        term = terms.get(course[2]) if terms is not None else None
        _check_course(db, fetch, mailer, course, group, term.label if term else None, now, out_of_time, report)
    if report.skipped[Skip.CYCLE_BUDGET]:
        log.warning("The cycle ran past %d s; %d watch(es) wait for the next one",
                    CYCLE_BUDGET_SECONDS, report.skipped[Skip.CYCLE_BUDGET])


# ── The running poller ─────────────────────────────────────────────
class Progress:
    """When the poller last completed a cycle and recorded its heartbeat, on the monotonic clock."""

    def __init__(self) -> None:
        self._at = time.monotonic()

    def mark(self) -> None:
        self._at = time.monotonic()

    def age_seconds(self) -> float:
        return time.monotonic() - self._at


progress = Progress()
watch_list = WatchList()


def _check_and_notify() -> int:
    """One cycle on the app's database, UW and Resend, and the heartbeat when the cycle used the database.

    Returns the alerts sent.
    """
    report = check_watchlist(engine, get_schedule_by_course, get_email_service(), now=dt.datetime.now(dt.UTC),
                             watch_list=watch_list)
    counts = report.counts()
    if report.sent or report.failed or report.stopped:
        log.info("Watchlist cycle: %s", ", ".join(f"{count} {name}" for name, count in counts.items()))
    if not (report.read_database or report.wrote):
        progress.mark()  # a cycle on the kept copy: the database is left asleep
        return report.sent
    try:
        beat(WATCHLIST_POLLER.name, **counts)
    except Exception as exc:  # noqa: BLE001  a missing heartbeat is the signal; worker/main.py acts on it
        log.error("The poller's heartbeat could not be recorded (%s)", type(exc).__name__)
    else:
        progress.mark()
    return report.sent


def run_forever(stop: threading.Event) -> None:
    """A cycle every POLL_INTERVAL_SECONDS until `stop` is set. A failed cycle is logged; the next one runs."""
    log.info("Watchlist poller started: a cycle every %d s", POLL_INTERVAL_SECONDS)
    while not stop.is_set():
        try:
            _check_and_notify()
        except Exception:
            log.exception("Watchlist poll cycle failed")
        stop.wait(POLL_INTERVAL_SECONDS)
    log.info("Watchlist poller stopped")


_stop = threading.Event()
_thread: threading.Thread | None = None
_thread_lock = threading.Lock()


def start_poller() -> threading.Thread:
    """Run the poller in a daemon thread. While it runs, another call returns the same thread."""
    global _thread
    with _thread_lock:
        if _thread is None or not _thread.is_alive():
            _stop.clear()
            progress.mark()
            _thread = threading.Thread(target=run_forever, args=(_stop,), name="watchlist-poller", daemon=True)
            _thread.start()
        return _thread


def stop_poller(timeout: float) -> bool:
    """Ask the poller to stop after its current cycle; True once its thread has ended."""
    _stop.set()
    with _thread_lock:
        thread = _thread
    if thread is None:
        return True
    thread.join(timeout)
    return not thread.is_alive()


# ── Sample alerts (development only) ───────────────────────────────
class SampleAlert(BaseModel):
    watchlist_id: int
    course_id: str | None
    section_id: int
    success: bool
    message: str


class SampleAlertsSent(BaseModel):
    sent: int
    items: list[SampleAlert]


def test_send_notification(user_id: int) -> SampleAlertsSent:
    """Email the student a sample alert, marked as a test, for each of their armed watches.

    No watch changes, nothing is claimed, and an account without a real address gets nothing. Only the
    development route calls this (coursematch/api/watchlist_notify.py, `dev_router`).
    """
    with engine.connect() as conn:
        user = conn.execute(text("SELECT email, name FROM app_users WHERE id = :uid"), {"uid": user_id}).first()
        rows = conn.execute(text("""
            SELECT id, section_id, course_id, term_code FROM user_watchlist
            WHERE user_id = :uid AND notify_enabled = TRUE ORDER BY id
        """), {"uid": user_id}).all()
    if user is None or is_placeholder_email(user.email):
        return SampleAlertsSent(sent=0, items=[])
    terms = _read_terms() or {}
    mailer = get_email_service()
    items = []
    for row in rows:
        term = terms.get((row.term_code or "").strip())
        result = mailer.send_course_opening(CourseOpeningAlert(
            student_name=_greeting_name(user.name, user.email),
            student_email=user.email,
            course_code=(row.course_id or "").strip() or "your class",
            class_number=row.section_id,
            term_label=term.label if term else None,
            is_test=True,
        ))
        items.append(SampleAlert(watchlist_id=row.id, course_id=row.course_id, section_id=row.section_id,
                                 success=result.success, message=result.message))
    return SampleAlertsSent(sent=sum(item.success for item in items), items=items)
