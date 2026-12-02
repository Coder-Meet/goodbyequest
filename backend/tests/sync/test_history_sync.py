"""schedule-history: past terms' sections for offering history, never pruned (B-11, B-14).

Before, the history sync parsed classes its own way, wrote the broken format
over good rows, and logged a failed course at debug. Now every term goes
through the same fetch, checks and shared upsert as the nightly sync, minus
the pruning: past terms are the only offering history.
"""

import logging
from datetime import UTC, datetime

import pytest
from sqlalchemy import text

from coursematch.pipeline import full_opendata_sync as opendata
from coursematch.pipeline.scrapers.opendataapi import (
    OpenDataFetcher,
    ScheduleSyncAborted,
    UwNotFound,
)
from tests.sync.support import FakeUw, UwTerm, section_rows, synthetic_term
from tests.uw_recordings import load_recording

PAST = "1261"


def recorded_past_term() -> UwTerm:
    items = load_recording("1261_CS_135")
    uw_term = UwTerm(PAST)
    uw_term.add(str(items[0]["courseId"]), items, {1: "CS 135"})
    return uw_term


def test_a_past_term_is_upserted_in_the_shared_form_and_nothing_is_marked_removed(sync_db, uw: FakeUw):
    uw_term = recorded_past_term()
    uw.serve(uw_term)
    with sync_db.begin() as conn:  # a class UW no longer lists for that term: history keeps it
        conn.execute(text("INSERT INTO sections (course_id, term_code, class_number, section_code)"
                          " VALUES ('CS 135', :term, 9999, 'LEC 009')"), {"term": PAST})

    result = opendata.sync_history(PAST)

    rows = section_rows(sync_db, PAST)
    shared = uw_term.shared_rows()
    assert {number: {column: rows[number][column] for column in shared[number]} for number in shared} == shared
    assert rows[9999]["removed_at"] is None and not result.pruned and result.marked_removed == 0
    assert result.written == len(shared)


def test_a_past_term_whose_fetches_mostly_fail_writes_nothing(sync_db, uw: FakeUw):
    uw_term = synthetic_term(10, term=PAST)
    uw.serve(uw_term)
    for course_id in list(uw_term.classes)[:5]:
        uw.answer(f"/v3/ClassSchedules/{PAST}/{course_id}", status=503)

    with pytest.raises(ScheduleSyncAborted, match="course fetches failed"):
        opendata.sync_history(PAST)

    assert section_rows(sync_db, PAST) == {}


# ── Which terms the history covers ─────────────────────────────────
class PlannedFetcher(OpenDataFetcher):
    """UW's term list and schedules, without the network."""

    def __init__(self, current: str, terms: list[object], published: set[str]):
        self.logger = logging.getLogger("OpenDataFetcher")
        self.current, self.terms, self.published, self.probed = current, terms, published, []

    def fetch_current_term(self):
        return {"termCode": self.current}

    def fetch_terms(self):
        return self.terms

    def fetch_scheduled_courses(self, term_code):
        self.probed.append(term_code)
        if term_code not in self.published:
            raise UwNotFound(f"/v3/ClassSchedules/{term_code}: UW has no such resource")
        return ["012040"]


def test_the_history_is_every_past_term_uw_has_a_schedule_for_newest_first():
    year = datetime.now(UTC).year
    old = f"{year - 1900 - 11}9"  # outside the ten-year window
    recent = [f"{year - 1900 - 1}{season}" for season in "159"]
    future = f"{year - 1900 + 1}1"
    current = recent[-1]
    unpublished = recent[0]
    terms = [{"termCode": code} for code in [old, *recent, future]] + [{"termCode": "Fall"}, "1259", {}]
    fetcher = PlannedFetcher(current, terms, published={old, *recent, future} - {unpublished})

    planned = fetcher.history_terms()

    assert planned == [current, recent[1]], "newest first; no future term, none outside the window, none unpublished"
    assert old not in fetcher.probed and future not in fetcher.probed


def test_the_history_stops_at_the_term_limit():
    year = datetime.now(UTC).year
    codes = [f"{year - 1900 - back}{season}" for back in range(3) for season in "159"]
    fetcher = PlannedFetcher(max(codes), [{"termCode": code} for code in codes], published=set(codes))
    assert fetcher.history_terms(max_terms=4) == sorted(codes, reverse=True)[:4]
