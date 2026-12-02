"""important-dates: UW's dates flattened from details[], replacing the table only when they read (B-35).

The old job read top-level keys the API does not return, truncated the table
first and stored 552 rows titled "Date" with no date. The payloads below are
CONSTRUCTED in the shape the audit's verifiers saw (audit/pipeline.md, finding
7): name, description, importantDateType, and details[] with termName,
startDate and endDate per term. No recording of /v3/ImportantDates exists;
a dry run against UW checks the shape first.
"""

from datetime import date

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import DataError

from coursematch.pipeline import full_opendata_sync as opendata
from coursematch.pipeline.scrapers import opendataapi
from coursematch.pipeline.scrapers.opendataapi import (
    SyncAborted,
    parse_important_dates,
    term_code_from_name,
)
from tests.sync.support import REJECTED_BY_THE_DATABASE, FakeUw

DROP_DEADLINE = {
    "name": "Last day to drop a course with no penalty",
    "description": "Courses dropped after this date appear on the transcript.",
    "importantDateType": "Academic",
    "details": [
        {"termName": "Winter 2027", "startDate": "2027-01-20T00:00:00", "endDate": None},
        {"termName": "Fall 2026", "startDate": "2026-09-23T00:00:00", "endDate": "2026-09-23T00:00:00"},
    ],
}
READING_WEEK = {
    "name": "Reading week", "description": None, "importantDateType": "Break",
    "details": [{"termName": "Winter 2027", "startDate": "2027-02-15", "endDate": "2027-02-19"}],
}


def stored_dates(engine: Engine) -> list[tuple[object, ...]]:
    with engine.connect() as conn:
        return [tuple(row) for row in conn.execute(text(
            "SELECT term_code, category, title, start_date, end_date FROM important_dates ORDER BY title, term_code"))]


@pytest.fixture
def junk_dates(sync_db: Engine) -> Engine:
    """The table as production holds it: rows titled "Date", without a term or a date."""
    with sync_db.begin() as conn:
        conn.execute(text("INSERT INTO important_dates (term_code, title) VALUES ('', 'Date'), ('', 'Date')"))
    return sync_db


@pytest.mark.parametrize("name, code", [
    ("Winter 2027", "1271"), ("Spring 2026", "1265"), ("Fall 2026", "1269"), ("2027 winter", "1271"),
    ("  Fall   2026 ", "1269"), ("Fall 1999", None), ("Summer 2026", None), ("Winter", None), ("Winter 27", None),
    ("Winter 2027 term", None), (None, None), (1271, None),
])
def test_a_term_name_gives_its_code(name, code):
    assert term_code_from_name(name) == code


def test_each_detail_becomes_one_row_and_the_table_is_replaced(junk_dates, uw: FakeUw):
    uw.answer("/v3/ImportantDates", json=[DROP_DEADLINE, READING_WEEK])

    result = opendata.sync_important_dates()

    assert stored_dates(junk_dates) == [
        ("1269", "Academic", DROP_DEADLINE["name"], date(2026, 9, 23), date(2026, 9, 23)),
        ("1271", "Academic", DROP_DEADLINE["name"], date(2027, 1, 20), None),
        ("1271", "Break", "Reading week", date(2027, 2, 15), date(2027, 2, 19)),
    ]
    assert (result.replaced, result.written, result.dated) == (2, 3, 3)


@pytest.mark.parametrize("payload", [
    pytest.param([{"termCode": "1271", "importantIdShortDescription": "Drop", "startDate": "2027-01-20T00:00:00"}],
                 id="the shape the old job expected"),
    pytest.param([{**READING_WEEK, "details": [{"termName": "Winter 2027", "startDate": None}]}], id="no date"),
    pytest.param([DROP_DEADLINE, {**READING_WEEK, "details": [{"termName": "Winter 2027", "startDate": None}]}],
                 id="a third without a date, below the job's 90% check"),
    pytest.param([], id="nothing"),
    pytest.param([DROP_DEADLINE] + [{**READING_WEEK, "details": [{"termName": "Someday", "startDate": "2027-02-15"}]}],
                 id="a third unreadable"),
])
def test_dates_that_do_not_read_leave_the_table_as_it_was(junk_dates, uw: FakeUw, payload):
    uw.answer("/v3/ImportantDates", json=payload)
    before = stored_dates(junk_dates)

    with pytest.raises(SyncAborted):
        opendata.sync_important_dates()

    assert stored_dates(junk_dates) == before


def test_exactly_the_share_the_job_checks_for_is_written(junk_dates, uw: FakeUw):
    """9 of 10 dated is the 90% the job's content check accepts, so the sync must not refuse it first."""
    payload = [{**READING_WEEK, "name": f"Date {n}",
                "details": [{"termName": "Winter 2027", "startDate": "2027-02-15" if n < 9 else None}]}
               for n in range(10)]
    uw.answer("/v3/ImportantDates", json=payload)

    result = opendata.sync_important_dates()

    assert (result.rows, result.dated, result.written) == (10, 9, 10)
    assert len(stored_dates(junk_dates)) == 10


def test_an_unreadable_type_costs_the_label_not_the_date():
    parsed = parse_important_dates([{**READING_WEEK, "importantDateType": {"code": "BRK"}}])
    assert [(row.category, row.start_date) for row in parsed.rows] == [(None, date(2027, 2, 15))]
    assert parsed.skipped == 0


def test_an_insert_that_fails_keeps_every_old_row(junk_dates, uw: FakeUw, monkeypatch):
    """The DELETE and the INSERT are one transaction: the old job's TRUNCATE-first left the table empty (B-11)."""
    uw.answer("/v3/ImportantDates", json=[DROP_DEADLINE, READING_WEEK])
    monkeypatch.setattr(opendataapi, "_insert_dates", lambda _values: REJECTED_BY_THE_DATABASE)
    before = stored_dates(junk_dates)

    with pytest.raises(DataError):
        opendata.sync_important_dates()

    assert stored_dates(junk_dates) == before
