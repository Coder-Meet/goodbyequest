"""_lookup_section_meta on PostgreSQL (B-06, B-07): term-scoped, and a failed read never aborts the caller."""

import logging

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

from coursematch.api import courses, schedules
from tests.app_harness import add_user
from tests.schedules.seed import (
    ACTIVE_TERM,
    FINISHED_TERM,
    LATER_TERM,
    add_course,
    add_schedule,
    add_section,
    rows,
)


@pytest.fixture
def uw_lookups(monkeypatch) -> list[tuple]:
    """The lookup's last resort asks UW for one term's sections; record the asks and find nothing."""
    asked: list[tuple] = []
    monkeypatch.setattr(courses, "_fetch_live_sections", lambda *args: asked.append(args) or [])
    return asked


@pytest.fixture
def cs135(db_engine):
    add_course(db_engine, "CS 135", title="Designing Functional Programs", credits=0.5)
    add_section(db_engine, "CS 135", 5757, "LEC 001", days="TTh", start="11:30", end="12:50", room="UW U",
                enrolled=29, capacity=125)
    add_section(db_engine, "CS 135", 5757, "LEC 009", term=LATER_TERM, days="MWF", start="08:30", end="09:20")


def test_the_lookup_reads_the_given_term_and_without_one_the_newest(db_engine, cs135, uw_lookups):
    with Session(db_engine) as db:
        assert schedules._lookup_section_meta("CS 135", 5757, db, term_code=ACTIVE_TERM) == {
            "section_code": "LEC 001", "component": "LEC", "professor": None, "day_pattern": "TTh",
            "start_time": "11:30", "end_time": "12:50", "location": "UW U", "seats_current": 29,
            "seats_capacity": 125, "course_title": "Designing Functional Programs", "course_credits": 0.5,
        }
        assert schedules._lookup_section_meta("CS 135", 5757, db)["section_code"] == "LEC 009"
    assert uw_lookups == []


def test_a_row_uw_no_longer_lists_never_fills_a_proposal_card(app_database, cs135, uw_lookups):
    """In the given term a removed row counts as missing (so UW is asked); without a term the newest listed row wins."""
    add_section(app_database, "CS 135", 5758, "LEC 002", days="MWF", start="08:30", end="09:20", removed=True)
    with app_database.begin() as conn:
        conn.execute(text("UPDATE sections SET removed_at = now() WHERE class_number = 5757 AND term_code = :term"),
                     {"term": LATER_TERM})

    with Session(app_database) as db:
        assert schedules._lookup_section_meta("CS 135", 5758, db, term_code=ACTIVE_TERM) == {
            "course_title": "Designing Functional Programs", "course_credits": 0.5}
        assert schedules._lookup_section_meta("CS 135", 5757, db)["section_code"] == "LEC 001"
    assert uw_lookups == [("CS 135", ACTIVE_TERM)]


def test_uw_is_never_asked_without_a_term(db_engine, cs135, uw_lookups):
    with Session(db_engine) as db:
        assert schedules._lookup_section_meta("CS 135", 4242, db) == {
            "course_title": "Designing Functional Programs", "course_credits": 0.5}
    assert uw_lookups == []


@pytest.mark.parametrize("term, asked", [
    (ACTIVE_TERM, True), (LATER_TERM, False), (FINISHED_TERM, False), ("1999", False),
])
def test_uw_is_asked_only_about_an_active_term(app_database, cs135, uw_lookups, term, asked):
    """B-25: a finished or unknown term is served from the database alone (supported_terms is read)."""
    with Session(app_database) as db:
        assert schedules._lookup_section_meta("CS 135", 4242, db, term_code=term) == {
            "course_title": "Designing Functional Programs", "course_credits": 0.5}
    assert uw_lookups == ([("CS 135", term)] if asked else [])


def test_a_process_that_cannot_read_the_term_catalog_asks_uw_about_the_given_term(monkeypatch, caplog):
    def unreadable(term):
        raise RuntimeError("supported_terms is out of reach")

    monkeypatch.setattr(schedules, "resolve_term", unreadable)
    with caplog.at_level(logging.WARNING, logger=schedules.log.name):
        assert schedules._uw_may_be_asked_about(ACTIVE_TERM) is True
    assert "supported_terms could not be read" in caplog.text


def test_a_lookup_that_times_out_on_a_lock_leaves_the_callers_transaction_usable(
        app_database, cs135, uw_lookups, caplog):
    user_id = add_user(app_database, clerk_id="user_lookup", email="lookup@example.com")
    schedule_id = add_schedule(app_database, user_id)
    insert = text("INSERT INTO user_schedule_courses (schedule_id, section_id, course_id) VALUES (:sid, :sec, 'CS 135')")

    with app_database.connect() as holder, Session(app_database) as db:
        holder.execute(text("LOCK TABLE sections, courses IN ACCESS EXCLUSIVE MODE"))
        db.execute(text("SET LOCAL lock_timeout = '200ms'"))
        db.execute(insert, {"sid": schedule_id, "sec": 1})  # the caller's work before the lookup

        with caplog.at_level(logging.WARNING, logger=schedules.log.name):
            meta = schedules._lookup_section_meta("CS 135", 5757, db, term_code=ACTIVE_TERM)

        db.execute(insert, {"sid": schedule_id, "sec": 2})  # and after it
        db.commit()
        holder.rollback()

    assert meta == {}
    assert [r.getMessage().split(":")[0] for r in caplog.records if r.name == schedules.log.name] == [
        "DB section lookup failed for CS 135/5757", "Course title lookup failed for CS 135"]
    assert rows(app_database, "SELECT section_id FROM user_schedule_courses ORDER BY section_id") == [(1,), (2,)]
