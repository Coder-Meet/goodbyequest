"""Content checks: what each one counts, and what it does not (B-02, B-10, B-35, B-36)."""

import datetime as dt

import pytest
from sqlalchemy import event, text

from coursematch.ops import data_checks as checks
from coursematch.ops.data_checks import Snapshot
from tests.ops.ops_seed import (
    NOW,
    insert_courses,
    insert_dates,
    insert_rating,
    insert_sections,
)


def _evaluate(db, check, term=None):
    with db.connect() as conn:
        return check.evaluate(Snapshot(conn, NOW), term)


def test_the_three_section_checks_of_a_term_cost_one_query(db):
    insert_sections(db, "1271", [{}] * 3)
    statements = []
    with db.connect() as conn:
        event.listen(conn, "before_cursor_execute", lambda *args: statements.append(args[2]))
        snapshot = Snapshot(conn, NOW)
        for check in (checks.SECTIONS_PRESENT, checks.SECTIONS_DAYS_WITHOUT_TIME, checks.SECTIONS_WITHOUT_COMPONENT):
            check.evaluate(snapshot, "1271")

    assert len(statements) == 1


def test_sections_are_counted_per_term_and_removed_ones_are_left_out(db):
    insert_sections(db, "1271", [{}] * 4)
    insert_sections(db, "1271", [{"component": None}] * 1, first=100)
    insert_sections(db, "1271", [{"component": None, "removed": NOW}] * 5, first=200)
    insert_sections(db, "1265", [{"component": None}] * 7)

    result = _evaluate(db, checks.SECTIONS_WITHOUT_COMPONENT, "1271")

    assert result.value == pytest.approx(1 / 5)
    assert not result.ok
    assert result.summary == "term 1271: live sections without a component: 20.0% (limit: at most 2%)"


def test_a_section_with_no_days_and_no_time_is_not_a_missing_time(db):
    # Online and to-be-announced classes have neither; that is normal.
    insert_sections(db, "1271", [{"days": None, "start": None}, {"days": "  ", "start": None}, {}])

    result = _evaluate(db, checks.SECTIONS_DAYS_WITHOUT_TIME, "1271")

    assert (result.value, result.ok) == (0.0, True)


def test_a_term_without_sections_has_nothing_to_measure_and_fails(db):
    present = _evaluate(db, checks.SECTIONS_PRESENT, "1271")
    share = _evaluate(db, checks.SECTIONS_DAYS_WITHOUT_TIME, "1271")

    assert (present.value, present.ok) == (0, False)
    assert present.summary == "term 1271: live sections: 0 (limit: at least 1)"
    assert (share.value, share.ok) == (None, False)
    assert share.summary.endswith("nothing to measure (limit: at most 2%)")


def test_blank_titles_and_descriptions_count_as_missing(db):
    insert_courses(db, [{"title": "  ", "description": ""}, {"description": None}, {}, {}])

    with db.connect() as conn:
        snapshot = Snapshot(conn, NOW)
        title = checks.COURSES_WITHOUT_TITLE.evaluate(snapshot)
        description = checks.COURSES_WITHOUT_DESCRIPTION.evaluate(snapshot)

    assert title.value == pytest.approx(0.25)
    assert description.value == pytest.approx(0.5)


def test_missing_embeddings_are_a_share_of_the_courses_that_have_a_description(db):
    # A course with no description has nothing to embed and is not counted.
    insert_courses(db, [{"description": None, "embedded": False}] * 5 + [{"embedded": False}] + [{}] * 3)

    result = _evaluate(db, checks.COURSES_WITHOUT_EMBEDDING)

    assert result.value == pytest.approx(1 / 4)
    assert result.summary == "courses with a description but no embedding: 25.0% (limit: at most 1%)"


def test_credits_missing_on_every_course_fails(db):
    insert_courses(db, [{"credits": None}] * 3)

    result = _evaluate(db, checks.COURSES_WITHOUT_CREDITS)

    assert (result.value, result.ok) == (1.0, False)


def test_important_dates_need_a_start_date(db):
    insert_dates(db, [dt.date(2027, 1, 15)] * 9 + [None])

    assert _evaluate(db, checks.DATES_WITH_START).ok
    insert_dates(db, [None])
    result = _evaluate(db, checks.DATES_WITH_START)
    assert (result.value, result.ok) == (pytest.approx(9 / 11), False)


def test_no_important_dates_at_all_fails(db):
    assert _evaluate(db, checks.DATES_WITH_START).summary == (
        "important dates that have a start date: nothing to measure (limit: at least 90%)"
    )


def test_the_newest_rating_counts_not_the_oldest(db):
    insert_courses(db, [{}] * 2)
    insert_rating(db, "CS 100", NOW - dt.timedelta(days=300))
    insert_rating(db, "CS 101", NOW - dt.timedelta(days=61, hours=12))

    result = _evaluate(db, checks.RATINGS_AGE)

    assert (result.value, result.ok) == (pytest.approx(61.5), True)
    assert result.summary == "age of the newest course rating: 61.5 days (limit: at most 62 days)"


def test_a_rating_stamped_ahead_of_this_clock_is_zero_days_old(db):
    insert_courses(db, [{}])
    insert_rating(db, "CS 100", NOW + dt.timedelta(minutes=3))

    assert _evaluate(db, checks.RATINGS_AGE).value == 0.0


def test_no_ratings_at_all_fails(db):
    assert not _evaluate(db, checks.RATINGS_AGE).ok


def test_a_check_is_evaluated_with_a_term_exactly_when_it_is_per_term(db):
    with db.connect() as conn:
        snapshot = Snapshot(conn, NOW)
        with pytest.raises(ValueError, match="needs a term"):
            checks.SECTIONS_PRESENT.evaluate(snapshot)
        with pytest.raises(ValueError, match="takes no term"):
            checks.COURSES_WITHOUT_TITLE.evaluate(snapshot, "1271")


def test_a_snapshot_needs_an_aware_clock(db):
    with db.connect() as conn, pytest.raises(ValueError, match="timezone-aware"):
        Snapshot(conn, dt.datetime(2026, 11, 20, 12, 0))


def test_the_checks_read_only(db):
    insert_sections(db, "1271", [{}])
    with db.connect() as conn:
        conn.execute(text("SET TRANSACTION READ ONLY"))
        snapshot = Snapshot(conn, NOW)
        for check in (checks.SECTIONS_PRESENT, checks.SECTIONS_DAYS_WITHOUT_TIME, checks.SECTIONS_WITHOUT_COMPONENT):
            check.evaluate(snapshot, "1271")
        for check in (checks.DATES_WITH_START, checks.COURSES_WITHOUT_TITLE, checks.COURSES_WITHOUT_DESCRIPTION,
                      checks.COURSES_WITHOUT_CREDITS, checks.COURSES_WITHOUT_EMBEDDING, checks.RATINGS_AGE):
            check.evaluate(snapshot)
