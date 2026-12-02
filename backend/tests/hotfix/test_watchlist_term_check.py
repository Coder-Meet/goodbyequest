"""
A seat watch can only be set on a section that exists in the term.

Before, any class number was accepted. A watch on a section from another term
(the course page used to show those) was stored, counted against the limit of
five, and never alerted, because the poller found no such section.
"""

import pytest
from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.orm import Session

import coursematch.api.schedules as schedules
from coursematch.database.models import AppUser, UserWatchlist
from hotfix_helpers import make_engine


@pytest.fixture
def engine():
    engine = make_engine()  # `sections` with the production column list
    AppUser.metadata.create_all(engine, tables=[AppUser.__table__, UserWatchlist.__table__])
    with engine.begin() as conn:
        conn.execute(text(
            "INSERT INTO sections (course_id, term_code, class_number, section_code, time_days,"
            " enrollment_capacity, enrollment_total) VALUES"
            " ('CS 341', '1271', 6195, 'LEC 001', 'TTh', 90, 90),"
            " ('CS 383', '1261', 4410, 'STU 001', 'TTh', 30, 12),"
            " ('BET 210', '1271', 4904, 'LEC 081', NULL, 250, 250)"
        ))
    return engine


@pytest.fixture
def user_id(engine):
    with Session(engine) as session:
        user = AppUser(email="student@example.test", clerk_id="user_test", selected_term="1271")
        session.add(user)
        session.commit()
        return user.id


def add(engine, user_id, **request):
    with Session(engine) as db:
        return schedules.add_to_watchlist(schedules.WatchlistAdd(**request), user=db.get(AppUser, user_id), db=db)


def watched(engine):
    with engine.connect() as conn:
        return [tuple(r) for r in conn.execute(text(
            "SELECT course_id, section_id, term_code FROM user_watchlist ORDER BY id"))]


def test_a_section_in_the_term_can_be_watched(engine, user_id):
    assert add(engine, user_id, course_id="CS 341", section_id=6195, term_code="1271") == {"added": True}
    assert add(engine, user_id, course_id="BET 210", section_id=4904) == {"added": True}  # term from the profile
    assert watched(engine) == [("CS 341", 6195, "1271"), ("BET 210", 4904, "1271")]


@pytest.mark.parametrize("request_fields", [
    {"course_id": "CS 383", "section_id": 4410, "term_code": "1271"},   # exists, but in Winter 2026
    {"course_id": "CS 383", "section_id": 4410},                         # same, term from the profile
    {"course_id": "CS 341", "section_id": 999999, "term_code": "1271"},  # no such class number
    {"course_id": "CS 999", "section_id": 6195, "term_code": "1271"},    # class number of another course
])
def test_a_section_that_is_not_in_the_term_is_refused_and_nothing_is_stored(engine, user_id, request_fields):
    with pytest.raises(HTTPException) as refused:
        add(engine, user_id, **request_fields)
    assert refused.value.status_code == 400
    detail = refused.value.detail
    assert detail["error"] == "term_mismatch" and detail["term"] == "1271"
    assert "isn't offered in this term (1271)" in detail["message"]
    assert watched(engine) == []


def test_the_old_term_section_can_still_be_watched_in_its_own_term(engine, user_id):
    assert add(engine, user_id, course_id="CS 383", section_id=4410, term_code="1261") == {"added": True}


def test_a_refused_watch_does_not_use_up_the_limit(engine, user_id):
    for _ in range(6):
        with pytest.raises(HTTPException):
            add(engine, user_id, course_id="CS 383", section_id=4410, term_code="1271")
    assert add(engine, user_id, course_id="CS 341", section_id=6195, term_code="1271") == {"added": True}


def test_duplicates_and_the_limit_still_answer_as_before(engine, user_id):
    add(engine, user_id, course_id="CS 341", section_id=6195, term_code="1271")
    with pytest.raises(HTTPException) as duplicate:
        add(engine, user_id, course_id="CS 341", section_id=6195, term_code="1271")
    assert duplicate.value.status_code == 409
    with engine.begin() as conn:
        for n in range(4):
            conn.execute(text("INSERT INTO sections (course_id, term_code, class_number, section_code) VALUES"
                              f" ('MATH 135', '1271', {7000 + n}, 'LEC 00{n + 1}')"))
            conn.execute(text("INSERT INTO user_watchlist (user_id, section_id, course_id, term_code) VALUES"
                              f" ({user_id}, {7000 + n}, 'MATH 135', '1271')"))
    with pytest.raises(HTTPException) as full:
        add(engine, user_id, course_id="BET 210", section_id=4904, term_code="1271")
    assert full.value.status_code == 429
