"""One refresh per listing and term at a time (B-27): requests that arrive meanwhile wait for it.

The waiting is observed, not timed: the module's Future is replaced by one
that counts the callers waiting on it, and each test lets the running call
finish only once every caller it expects is waiting. Where a test needs two
calls running at once, each is held until the other has started. No outcome
depends on how fast the machine is.
"""

import threading
from collections.abc import Iterator
from concurrent.futures import Future, ThreadPoolExecutor
from typing import Any

import pytest
from sqlalchemy import text

from coursematch.api import courses
from coursematch.api.uw_api_pool import Deadline, UwResult
from coursematch.domain.terms import ResolvedTerm, resolve_term
from tests.courses.course_data import (
    TERM,
    add_course,
    ago,
    ok,
    recorded_classes,
    store_classes,
    stored_sections,
)

WAIT_S = 10.0  # generous: a test that waits this long has failed anyway
SPRING = "1275"  # known and inactive in the migrated database; the test that needs it active activates it


class Waiting:
    """How many callers have started waiting on a flight's result."""

    def __init__(self) -> None:
        self.count = 0
        self.changed = threading.Condition()

    def until(self, count: int) -> None:
        with self.changed:
            assert self.changed.wait_for(lambda: self.count >= count, timeout=WAIT_S), f"only {self.count} waiting"


@pytest.fixture
def waiting(monkeypatch: pytest.MonkeyPatch) -> Waiting:
    seen = Waiting()

    class CountedFuture(Future):
        def result(self, timeout: float | None = None) -> Any:
            with seen.changed:
                seen.count += 1
                seen.changed.notify_all()
            return super().result(timeout)

    monkeypatch.setattr(courses, "Future", CountedFuture)
    return seen


@pytest.fixture
def pool() -> Iterator[ThreadPoolExecutor]:
    with ThreadPoolExecutor(max_workers=8) as executor:
        yield executor


class Gate:
    """A call that runs until the test opens the gate, and counts its runs."""

    def __init__(self, outcome: object = "answer") -> None:
        self.outcome = outcome
        self.runs = 0
        self.started = threading.Event()
        self.open = threading.Event()

    def __call__(self) -> object:
        self.runs += 1
        self.started.set()
        assert self.open.wait(WAIT_S), "the test never opened the gate"
        if isinstance(self.outcome, Exception):
            raise self.outcome
        return self.outcome


def test_callers_that_arrive_while_a_call_runs_get_its_result(waiting, pool):
    flights: courses.SingleFlight[str, object] = courses.SingleFlight()
    gate = Gate()
    leader = pool.submit(flights.run, "CS 135", gate, wait_s=WAIT_S)
    assert gate.started.wait(WAIT_S)
    followers = [pool.submit(flights.run, "CS 135", gate, wait_s=WAIT_S) for _ in range(3)]
    waiting.until(3)

    gate.open.set()

    assert [call.result(WAIT_S) for call in (leader, *followers)] == ["answer"] * 4
    assert gate.runs == 1


def test_a_call_after_the_last_one_finished_runs_again():
    flights: courses.SingleFlight[str, int] = courses.SingleFlight()
    runs: list[int] = []

    def call() -> int:
        runs.append(1)
        return len(runs)

    assert [flights.run("CS 135", call, wait_s=WAIT_S) for _ in range(2)] == [1, 2]


def test_a_caller_that_may_not_wait_long_enough_gets_none_and_the_call_goes_on(pool):
    flights: courses.SingleFlight[str, object] = courses.SingleFlight()
    gate = Gate()
    leader = pool.submit(flights.run, "CS 135", gate, wait_s=WAIT_S)
    assert gate.started.wait(WAIT_S)

    assert flights.run("CS 135", gate, wait_s=0.01) is None

    gate.open.set()
    assert leader.result(WAIT_S) == "answer"
    assert gate.runs == 1


def test_the_callers_of_a_call_that_raises_get_its_exception_and_the_next_call_runs(waiting, pool):
    flights: courses.SingleFlight[str, object] = courses.SingleFlight()
    gate = Gate(outcome=ValueError("a bug in the refresh"))
    leader = pool.submit(flights.run, "CS 135", gate, wait_s=WAIT_S)
    assert gate.started.wait(WAIT_S)
    follower = pool.submit(flights.run, "CS 135", gate, wait_s=WAIT_S)
    waiting.until(1)

    gate.open.set()

    for caller in (leader, follower):
        with pytest.raises(ValueError, match="a bug in the refresh"):
            caller.result(WAIT_S)
    assert flights.run("CS 135", lambda: "after", wait_s=WAIT_S) == "after"


def test_calls_for_different_keys_run_side_by_side(pool):
    flights: courses.SingleFlight[str, object] = courses.SingleFlight()
    first, second = Gate("first"), Gate("second")
    calls = [pool.submit(flights.run, "CS 135", first, wait_s=WAIT_S),
             pool.submit(flights.run, "CS 136", second, wait_s=WAIT_S)]

    assert first.started.wait(WAIT_S) and second.started.wait(WAIT_S)  # both running at once

    first.open.set()
    second.open.set()
    assert [call.result(WAIT_S) for call in calls] == ["first", "second"]


@pytest.mark.parametrize("outcome", ["answer", ValueError("a bug in the refresh")], ids=["result", "exception"])
def test_a_caller_that_arrives_as_the_call_finishes_joins_it_instead_of_calling_again(outcome, monkeypatch):
    flights: courses.SingleFlight[str, object] = courses.SingleFlight()
    second_runs: list[int] = []
    arrivals: list[object] = []
    arrived = threading.Event()

    def arrive() -> None:
        if arrived.is_set():  # only at the leader's resolution, not at one a second call would make
            return
        arrived.set()
        try:
            arrivals.append(flights.run("CS 135", lambda: second_runs.append(1), wait_s=WAIT_S))
        except ValueError as exc:
            arrivals.append(exc)

    class ArrivalAtResolution(Future):
        """A caller arrives the moment the flight is resolved, before the leader returns."""

        def set_result(self, result: Any) -> None:
            super().set_result(result)
            arrive()

        def set_exception(self, exception: BaseException | None) -> None:
            super().set_exception(exception)
            arrive()

    monkeypatch.setattr(courses, "Future", ArrivalAtResolution)

    def call() -> object:
        if isinstance(outcome, Exception):
            raise outcome
        return outcome

    if isinstance(outcome, Exception):
        with pytest.raises(ValueError):
            flights.run("CS 135", call, wait_s=WAIT_S)
    else:
        assert flights.run("CS 135", call, wait_s=WAIT_S) == outcome
    assert arrivals == [outcome]
    assert second_runs == []


def test_concurrent_requests_for_one_stale_listing_ask_uw_once(app_database, uw, waiting, pool, monkeypatch):
    add_course(app_database, "CS 135")
    uw.answer("CS 135", ok(recorded_classes("CS 135")))
    asked, answer = threading.Event(), threading.Event()

    def held_upstream(*args: Any, **kwargs: Any) -> Any:
        asked.set()
        assert answer.wait(WAIT_S)
        return uw(*args, **kwargs)

    monkeypatch.setattr(courses, "get_class_schedule", held_upstream)

    def request() -> courses.SectionsView:
        return courses.load_sections("CS 135", ResolvedTerm(TERM, active=True), Deadline.after(WAIT_S))

    first = pool.submit(request)
    assert asked.wait(WAIT_S)
    others = [pool.submit(request) for _ in range(4)]
    waiting.until(4)

    answer.set()

    views = [call.result(WAIT_S) for call in (first, *others)]
    assert len(uw.calls) == 1
    assert {view.status for view in views} == {courses.SectionsStatus.CURRENT}
    assert {len(view.rows) for view in views} == {len(recorded_classes("CS 135"))}


def test_a_request_that_joins_a_refresh_waits_no_longer_than_its_own_deadline(app_database, uw, pool, monkeypatch):
    add_course(app_database, "CS 135")
    store_classes(app_database, "CS 135", recorded_classes("CS 135"), fetched_at=ago(courses.FRESH_FOR_SECONDS + 60))
    uw.answer("CS 135", ok(recorded_classes("CS 135")))
    asked, answer = threading.Event(), threading.Event()

    def held_upstream(*args: Any, **kwargs: Any) -> Any:
        asked.set()
        assert answer.wait(WAIT_S)
        return uw(*args, **kwargs)

    monkeypatch.setattr(courses, "get_class_schedule", held_upstream)
    term = ResolvedTerm(TERM, active=True)
    leader = pool.submit(courses.load_sections, "CS 135", term, Deadline.after(WAIT_S))
    assert asked.wait(WAIT_S)

    try:
        # 0.2 s to wait for the leader's refresh, which is held until the follower has its answer.
        follower = pool.submit(courses.load_sections, "CS 135", term, Deadline.after(0.2)).result(WAIT_S / 2)
    finally:
        answer.set()

    assert follower.status is courses.SectionsStatus.STALE
    assert len(follower.rows) == len(recorded_classes("CS 135"))
    assert leader.result(WAIT_S).status is courses.SectionsStatus.CURRENT
    assert len(uw.calls) == 1


def test_one_listing_is_refreshed_separately_in_each_active_term(app_database, pool, monkeypatch):
    """A refresh of CS 135 in one term is no answer for CS 135 in another: UW is asked once per term."""
    add_course(app_database, "CS 135")
    with app_database.begin() as conn:
        conn.execute(text("UPDATE supported_terms SET is_active = TRUE WHERE term_code = :term"), {"term": SPRING})
    winter, spring = resolve_term(TERM), resolve_term(SPRING)
    assert winter.active and spring.active
    classes = recorded_classes("CS 135")
    answers = {TERM: ok(classes), SPRING: ok(classes[:2])}
    asked: list[str] = []
    both_asked = threading.Barrier(2, timeout=WAIT_S)

    def held_upstream(subject: str, catalog: str, term_code: str, **options: Any) -> UwResult:
        asked.append(term_code)
        both_asked.wait()  # each term's refresh is held until the other term's has asked UW too
        return answers[term_code]

    monkeypatch.setattr(courses, "get_class_schedule", held_upstream)

    calls = [pool.submit(courses.load_sections, "CS 135", term, Deadline.after(WAIT_S)) for term in (winter, spring)]
    views = {view.term: view for view in (call.result(WAIT_S) for call in calls)}

    assert sorted(asked) == [TERM, SPRING]
    assert {term: view.status for term, view in views.items()} == {
        TERM: courses.SectionsStatus.CURRENT, SPRING: courses.SectionsStatus.CURRENT}
    for term, served in ((TERM, classes), (SPRING, classes[:2])):
        numbers = sorted(item["classNumber"] for item in served)
        assert sorted(row["class_number"] for row in views[term].rows) == numbers
        assert sorted(stored_sections(app_database, "CS 135", term)) == numbers


def test_each_listing_is_refreshed_separately_in_one_term(app_database, pool, monkeypatch):
    """A refresh of CS 135 is no answer for CS 341 or MATH 135 in the same term: UW is asked once per listing.

    CS 341 shares CS 135's subject and MATH 135 its catalog number, so a flight
    keyed by the term, the subject or the number alone would join two of them.
    """
    listings = ("CS 135", "CS 341", "MATH 135")
    for listing in listings:
        add_course(app_database, listing)
    term = resolve_term(TERM)
    assert term.active
    answers = {listing: ok(recorded_classes(listing)) for listing in listings}
    asked: list[str] = []
    all_asked = threading.Barrier(len(listings), timeout=WAIT_S)

    def held_upstream(subject: str, catalog: str, term_code: str, **options: Any) -> UwResult:
        assert term_code == TERM
        listing = f"{subject} {catalog}"
        asked.append(listing)
        all_asked.wait()  # each listing's refresh is held until every other listing's has asked UW too
        return answers[listing]

    monkeypatch.setattr(courses, "get_class_schedule", held_upstream)

    calls = {listing: pool.submit(courses.load_sections, listing, term, Deadline.after(WAIT_S)) for listing in listings}
    views = {listing: call.result(WAIT_S) for listing, call in calls.items()}

    assert sorted(asked) == sorted(listings)
    for listing, view in views.items():
        numbers = sorted(item["classNumber"] for item in recorded_classes(listing))
        assert numbers, f"the recording of {listing} has no classes"
        assert view.status is courses.SectionsStatus.CURRENT
        assert sorted(row["class_number"] for row in view.rows) == numbers
        assert sorted(stored_sections(app_database, listing)) == numbers
