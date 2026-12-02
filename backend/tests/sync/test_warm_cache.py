"""warm-cache: an active term refreshed course by course through the shared parser and upsert (B-37).

The old job ran a seat-only UPDATE and stamped `last_updated = NOW()`, so for
two minutes the API took a half-empty row as fresh; it never added a new class
or removed a cancelled one, failed fetches only lowered a count, and it exited
0. Now each answer writes complete rows stamped with UW's fetch time, a failed
fetch leaves the row and its timestamps alone, and a UW outage fails the job.
"""

import logging
from datetime import UTC, datetime

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import DataError

from coursematch.api import uw_api_pool
from coursematch.pipeline import full_opendata_sync as opendata
from tests.sync.support import (
    TERM,
    FakeUw,
    UwTerm,
    fail_in_the_database,
    recorded_term,
    section_rows,
    synthetic_term,
)

WAVE0_ROW = text(
    "INSERT INTO sections (course_id, term_code, class_number, section_code, time_days,"
    " enrollment_capacity, enrollment_total, last_updated, seats_updated_at)"
    " VALUES (:course_id, :term, :number, '1', 'TR', 10, 1, :stamp, :stamp)"
)
YESTERDAY = datetime(2026, 11, 18, 8, 30, tzinfo=UTC)


def add_rows(engine: Engine, course_id: str, *numbers: int) -> None:
    with engine.begin() as conn:
        for number in numbers:
            conn.execute(WAVE0_ROW, {"course_id": course_id, "term": TERM, "number": number, "stamp": YESTERDAY})


def test_each_course_gets_complete_rows_and_a_cancelled_class_is_marked_removed(sync_db, uw: FakeUw):
    uw_term = recorded_term()
    uw.serve(uw_term, by_subject=True)
    add_rows(sync_db, "CS 135", 5757, 5758, 9999)  # 9999: cancelled; 5759 and 5760: new since the nightly sync
    add_rows(sync_db, "CM 730", 5562, 5802)  # both classes of 000626 under one listing, as production holds them
    started = datetime.now(UTC)

    result = opendata.warm_cache(TERM)

    rows, shared = section_rows(sync_db, TERM), uw_term.shared_rows()
    for number in (5757, 5758, 5759, 5760, 5802):
        assert {column: rows[number][column] for column in shared[number]} == shared[number]
        assert rows[number]["last_updated"] >= started, "stamped with UW's fetch time: the row is complete"
        assert rows[number]["seats_updated_at"] == rows[number]["last_updated"]
    assert rows[9999]["removed_at"] is not None
    assert rows[5562]["removed_at"] is None and rows[5562]["section_code"] == "1", \
        "CS 687's class, filed under CM 730, is neither rewritten as CM 730's nor taken for a cancelled one"
    assert (result.refreshed, result.failures, result.marked_removed) == (2, 0, 1)


def test_a_failed_fetch_leaves_the_rows_and_their_timestamps_alone(sync_db, uw: FakeUw):
    uw_term = recorded_term()
    uw.serve(uw_term, by_subject=True)
    uw.answer(f"/v3/ClassSchedules/{TERM}/012040", status=500)  # CS 135
    add_rows(sync_db, "CS 135", 5757)
    add_rows(sync_db, "CS 341", 5607)
    before = section_rows(sync_db, TERM)[5757]

    result = opendata.warm_cache(TERM)

    assert section_rows(sync_db, TERM)[5757] == before
    assert result.failures == 1 and result.refreshed == 1


def test_a_course_uw_lists_no_classes_for_is_left_alone(sync_db, uw: FakeUw):
    uw.serve(recorded_term(), by_subject=True)
    uw.answer(f"/v3/ClassSchedules/{TERM}/012040", status=404)
    add_rows(sync_db, "CS 135", 5757)
    before = section_rows(sync_db, TERM)

    result = opendata.warm_cache(TERM)

    assert section_rows(sync_db, TERM) == before
    assert result.not_listed == 1


def test_a_uw_outage_stops_the_job_and_writes_nothing(sync_db, uw: FakeUw):
    uw_term = synthetic_term(30)
    uw.serve(uw_term, by_subject=True)
    for course_id in uw_term.classes:
        uw.answer(f"/v3/ClassSchedules/{TERM}/{course_id}", status=503)
    for index in range(30):
        add_rows(sync_db, f"SYN {100 + index}", 100_000 + index * 10)
    before = section_rows(sync_db, TERM)

    with pytest.raises(opendata.WarmCacheAborted, match="failed in a row"):
        opendata.warm_cache(TERM)

    assert section_rows(sync_db, TERM) == before


def test_a_dry_run_writes_nothing(sync_db, uw: FakeUw):
    uw.serve(recorded_term(), by_subject=True)
    add_rows(sync_db, "CS 135", 5757, 9999)
    before = section_rows(sync_db, TERM)

    result = opendata.warm_cache(TERM, dry_run=True)

    assert section_rows(sync_db, TERM) == before
    assert result.rows == 4 and result.changed == 0


def test_only_an_active_term_is_warmed(sync_db, uw: FakeUw):
    with pytest.raises(opendata.InactiveTerm):
        opendata.warm_cache("1265")
    assert uw.paths() == []


def serve_with_failures(uw: FakeUw, engine: Engine, failing: set[int], *, count: int = 10) -> UwTerm:
    """`count` synthetic courses, each with one stored row; the courses at the `failing` indexes answer 503."""
    uw_term = synthetic_term(count)
    uw.serve(uw_term, by_subject=True)
    for index, course_id in enumerate(uw_term.classes):
        add_rows(engine, f"SYN {100 + index}", 100_000 + index * 10)
        if index in failing:
            uw.answer(f"/v3/ClassSchedules/{TERM}/{course_id}", status=503)
    return uw_term


def test_most_courses_failing_fails_the_job_and_keeps_what_was_refreshed(sync_db, uw: FakeUw):
    """Six of ten courses failing, never 20 in a row, is still an outage: the more-than-half rule fails the run."""
    failing = {0, 2, 4, 6, 8, 9}
    uw_term = serve_with_failures(uw, sync_db, failing)
    before = section_rows(sync_db, TERM)

    with pytest.raises(opendata.WarmCacheAborted, match="6 of 10 courses failed") as aborted:
        opendata.warm_cache(TERM)

    rows, shared = section_rows(sync_db, TERM), uw_term.shared_rows()
    for index in range(10):
        number = 100_000 + index * 10
        if index in failing:
            assert rows[number] == before[number]
        else:
            assert {column: rows[number][column] for column in shared[number]} == shared[number]
    assert aborted.value.changed == 8, "the 4 refreshed courses' 8 rows stay written and are reported"


def test_a_database_error_costs_the_course_not_the_run(sync_db, uw: FakeUw, monkeypatch):
    """A lock or statement timeout in one course's transaction rolls that course back, and the run goes on."""
    uw_term = serve_with_failures(uw, sync_db, failing=set())
    mark_removed = opendata.mark_removed

    def times_out_for_syn_103(conn, term, course_id, seen, *, fetched_at):
        if course_id == "SYN 103":
            conn.execute(text("SET LOCAL statement_timeout = '10ms'"))
            conn.execute(text("SELECT pg_sleep(1)"))
        return mark_removed(conn, term, course_id, seen, fetched_at=fetched_at)

    monkeypatch.setattr(opendata, "mark_removed", times_out_for_syn_103)
    before = section_rows(sync_db, TERM)

    result = opendata.warm_cache(TERM)

    rows, shared = section_rows(sync_db, TERM), uw_term.shared_rows()
    assert rows[100_030] == before[100_030], "the course's upsert is rolled back with it"
    assert 100_031 not in rows
    assert {column: rows[100_040][column] for column in shared[100_040]} == shared[100_040]
    assert (result.failures, result.refreshed, result.written) == (1, 9, 18)


def test_any_other_database_error_stops_the_run(sync_db, uw: FakeUw, monkeypatch):
    """Only an OperationalError (a timeout, a deadlock, a lost connection) is weather; a data error is a bug."""
    serve_with_failures(uw, sync_db, failing=set())
    mark_removed = opendata.mark_removed

    def rejected_for_syn_103(conn, term, course_id, seen, *, fetched_at):
        if course_id == "SYN 103":
            return fail_in_the_database(conn)
        return mark_removed(conn, term, course_id, seen, fetched_at=fetched_at)

    monkeypatch.setattr(opendata, "mark_removed", rejected_for_syn_103)
    before = section_rows(sync_db, TERM)

    with pytest.raises(DataError):
        opendata.warm_cache(TERM)

    rows = section_rows(sync_db, TERM)
    assert rows[100_030] == before[100_030] and 100_031 not in rows, "the course's upsert is rolled back with it"


def test_a_brief_uw_blip_costs_only_the_courses_it_hit(sync_db, uw: FakeUw, monkeypatch, caplog):
    """Three courses in a row failing open the client's circuit breaker; the batch job rides it out.

    With a deadline, the warm cache would be an interactive caller: every
    course queued behind the blip would be refused for the breaker's 30 s,
    and the run would stop at 20 failures in a row with 37 of 40 courses fine.
    One thread makes the order of the requests, and so the opening, certain.
    """
    monkeypatch.setattr(opendata, "WARM_WORKERS", 1)
    failing = {5, 6, 7}
    uw_term = serve_with_failures(uw, sync_db, failing, count=40)
    before = section_rows(sync_db, TERM)

    with caplog.at_level(logging.ERROR, logger=uw_api_pool.__name__):
        result = opendata.warm_cache(TERM)

    assert any("circuit open" in record.getMessage() for record in caplog.records), \
        "the blip is long enough to open the circuit: the case this test is about"
    assert (result.refreshed, result.failures) == (37, 3)
    rows, shared = section_rows(sync_db, TERM), uw_term.shared_rows()
    for index in range(40):
        number = 100_000 + index * 10
        if index in failing:
            assert rows[number] == before[number]
        else:
            assert {column: rows[number][column] for column in shared[number]} == shared[number]


def test_a_class_without_an_offer_number_is_never_moved_between_cross_listed_listings(sync_db, uw: FakeUw):
    """000626 is CS 687 (offer 1) and CM 730 (offer 2): a class with no offer number could be either's."""
    uw_term = recorded_term()
    (unmarked,) = [item for item in uw_term.classes["000626"] if item["classNumber"] == 5562]
    del unmarked["courseOfferNumber"]
    uw.serve(uw_term, by_subject=True)
    add_rows(sync_db, "CS 687", 5562)
    add_rows(sync_db, "CM 730", 5802)
    before = section_rows(sync_db, TERM)[5562]

    result = opendata.warm_cache(TERM)

    rows = section_rows(sync_db, TERM)
    assert rows[5562] == before, "neither listing's refresh rewrites it, and neither takes it for a removed class"
    assert rows[5802]["section_code"] != "1", "CM 730's own class is refreshed"
    assert result.unfiled == 2 and result.marked_removed == 0


def test_classes_of_a_listing_whose_own_offer_is_unknown_are_left_for_the_nightly_sync(sync_db, uw: FakeUw):
    """UW's course list gives CM 730 no offer number: none of 000626's classes is certainly CM 730's (B-28)."""
    uw_term = recorded_term()
    (cm_730,) = [c for c in uw_term.courses if (c["subjectCode"], c["catalogNumber"]) == ("CM", "730")]
    del cm_730["courseOfferNumber"]
    uw.serve(uw_term, by_subject=True)
    add_rows(sync_db, "CS 687", 5562)
    add_rows(sync_db, "CM 730", 5802)
    before = section_rows(sync_db, TERM)

    result = opendata.warm_cache(TERM)

    rows = section_rows(sync_db, TERM)
    assert rows[5802] == before[5802], "CM 730's refresh writes nothing and marks nothing removed"
    assert rows[5562]["course_id"] == "CS 687" and rows[5562]["section_code"] != "1", \
        "CS 687, whose offer is known, refreshes its own class, and only that one"
    assert (result.refreshed, result.written, result.unfiled, result.marked_removed) == (2, 1, 2, 0)
