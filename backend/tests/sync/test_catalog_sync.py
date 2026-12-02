"""catalog-sync: subjects, courses and their term listings, fetched first and written in one transaction (B-11, B-35).

The course lists below are CONSTRUCTED in UW's /v3/Courses/{term} shape (the
fields the sync reads); no recording of a whole term exists.
"""

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import DataError

from coursematch.pipeline import full_opendata_sync as opendata
from coursematch.pipeline.scrapers import opendataapi
from coursematch.pipeline.scrapers.opendataapi import SyncAborted, UwUnavailable
from tests.sync.support import REJECTED_BY_THE_DATABASE, FakeUw, serve_catalog
from tests.sync.support import catalog_course as course

START_YEAR = 2026  # 1261 to 1275 fall inside the window whatever this year is


def catalogue(engine: Engine) -> tuple[dict[str, dict[str, object]], set[tuple[str, str]], dict[str, str]]:
    with engine.connect() as conn:
        courses = {row["course_id"]: dict(row) for row in conn.execute(text("SELECT * FROM courses")).mappings()}
        listed = {(row.course_id, row.term_code) for row in conn.execute(text("SELECT * FROM course_availability"))}
        subjects = {row.code: row.name for row in conn.execute(text("SELECT code, name FROM subjects"))}
    return courses, listed, subjects


@pytest.fixture
def stored_cs135(sync_db: Engine) -> Engine:
    """CS 135 as the database holds it: credits from elsewhere, and a description UW no longer sends."""
    with sync_db.begin() as conn:
        conn.execute(text("INSERT INTO courses (course_id, subject_code, catalog_number, title, description, credits,"
                          " prereqs_text) VALUES ('CS 135', 'CS', '135', 'Old title', 'Old description', 0.5,"
                          " 'Old requirements')"))
    return sync_db


def test_each_course_comes_from_its_newest_listing_and_credits_are_never_overwritten(stored_cs135, uw: FakeUw):
    serve_catalog(uw, {
        "1265": [course("CS", "135", title="Spring title", description="Spring description"),
                 course("MATH", "999", title="Only in spring")],
        "1269": [course("CS", "135", title="Fall title")],
        "1271": [course("CS", "135", title="Winter title", requirementsDescription="Prereq: CS 115")],
        "1275": 404,
    })

    result = opendata.sync_catalog(start_year=START_YEAR)

    courses, listed, subjects = catalogue(stored_cs135)
    cs135 = courses["CS 135"]
    assert cs135["title"] == "Winter title" and cs135["prereqs_text"] == "Prereq: CS 115"
    assert cs135["description"] == "Old description", "a field UW leaves empty keeps its value"
    assert cs135["credits"] == 0.5, "credits are not in UW's lists and are never overwritten (B-35)"
    assert cs135["breadth_category"] == "Applied Science"
    assert courses["MATH 999"]["title"] == "Only in spring"
    assert listed == {("CS 135", "1265"), ("CS 135", "1269"), ("CS 135", "1271"), ("MATH 999", "1265")}
    assert subjects == {"CS": "Computer Science", "MATH": "Math"}
    assert result.terms_read == ["1271", "1269", "1265"] and result.terms_missing == ["1275"]
    assert result.written_courses == 2 and result.written_listings == 4


@pytest.mark.parametrize("problem", ["a term fails", "no course anywhere", "many unusable entries"])
def test_an_implausible_or_failed_fetch_writes_nothing(stored_cs135, uw: FakeUw, problem):
    good = [course("CS", "135", title="New title")] + [course("CS", str(200 + n)) for n in range(99)]
    if problem == "a term fails":
        lists = {"1271": good, "1269": 503}
        expected = UwUnavailable
    elif problem == "no course anywhere":
        lists = {"1271": [], "1269": 404}
        expected = SyncAborted
    else:
        lists = {"1271": good[:97] + [{"title": "no code"}, "not an object", course("CS", "")]}
        expected = SyncAborted
    serve_catalog(uw, lists)
    before = catalogue(stored_cs135)

    with pytest.raises(expected):
        opendata.sync_catalog(start_year=START_YEAR)

    assert catalogue(stored_cs135) == before


def test_a_dry_run_reads_and_checks_and_writes_nothing(stored_cs135, uw: FakeUw):
    serve_catalog(uw, {"1271": [course("CS", "135", title="New title"), course("CS", "136")]})
    before = catalogue(stored_cs135)

    result = opendata.sync_catalog(start_year=START_YEAR, dry_run=True)

    assert catalogue(stored_cs135) == before
    assert (result.courses, result.listings, result.changed) == (2, 2, 0)


def test_the_requirements_follow_the_newest_listing_even_when_it_has_none(stored_cs135, uw: FakeUw):
    """A dropped prerequisite must disappear; keeping the stored text would show a requirement UW removed."""
    serve_catalog(uw, {
        "1265": [course("CS", "135", requirementsDescription="Prereq: CS 115")],
        "1271": [course("CS", "135", requirementsDescription=None)],
    })

    opendata.sync_catalog(start_year=START_YEAR)

    courses, _, _ = catalogue(stored_cs135)
    assert courses["CS 135"]["prereqs_text"] is None


def test_a_write_that_fails_part_way_changes_nothing(stored_cs135, uw: FakeUw, monkeypatch):
    """Subjects, courses and their listings are one transaction: a failing listings write undoes the rest."""
    serve_catalog(uw, {"1271": [course("CS", "135", title="New title"), course("MATH", "135")]})
    monkeypatch.setattr(opendataapi, "_insert_listings", lambda _values: REJECTED_BY_THE_DATABASE)
    before = catalogue(stored_cs135)

    with pytest.raises(DataError):
        opendata.sync_catalog(start_year=START_YEAR)

    assert catalogue(stored_cs135) == before
