"""
Accounts take their real address from the sign-in token, and seat alerts are
never spent on the stand-in address.

7 of 11 accounts were created while the token carried no email claim, so they
hold "<clerk id>@clerk.dev". The address was set once, at creation, and never
again, and the poller "sent" alerts to it and switched them off.
"""

import logging
from types import SimpleNamespace

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

import coursematch.api.deps as deps
import coursematch.api.watchlist_poller as poller
from coursematch.database.models import AppUser, UserWatchlist
from coursematch.domain.accounts import is_placeholder_email, real_email_from_claims
from hotfix_helpers import make_engine

CLERK_ID = "user_2abcDEF"
STAND_IN = f"{CLERK_ID}@clerk.dev"


# ── The rule ───────────────────────────────────────────────────────
@pytest.mark.parametrize("email, expected", [
    (STAND_IN, True), ("USER_X@CLERK.DEV", True), (" user_x@clerk.dev ", True), (None, True), ("", True),
    ("not-an-address", True),
    ("ada.lovelace@uwaterloo.ca", False), ("someone@gmail.com", False), ("clerk.dev@uwaterloo.ca", False),
])
def test_what_counts_as_a_stand_in_address(email, expected):
    assert is_placeholder_email(email) is expected


@pytest.mark.parametrize("claims, expected", [
    ({"email": "a@uwaterloo.ca"}, "a@uwaterloo.ca"),
    ({"email_address": " b@uwaterloo.ca "}, "b@uwaterloo.ca"),
    ({"email": STAND_IN, "email_address": "c@uwaterloo.ca"}, "c@uwaterloo.ca"),
    ({"sub": CLERK_ID}, None), ({"email": ""}, None), ({"email": None}, None), ({"email": 42}, None),
    ({"email": STAND_IN}, None),
])
def test_the_address_a_token_carries(claims, expected):
    assert real_email_from_claims(claims) == expected


# ── Sign-in ────────────────────────────────────────────────────────
@pytest.fixture
def engine():
    engine = make_engine()
    AppUser.metadata.create_all(engine, tables=[AppUser.__table__, UserWatchlist.__table__])
    return engine


def sign_in(engine, monkeypatch, **claims):
    """One authenticated request with a token carrying `claims`; returns (id, email, name)."""
    monkeypatch.setattr(deps, "decode_clerk_token", lambda token: {"sub": CLERK_ID, **claims})
    with Session(engine) as db:
        user = deps.get_current_user(SimpleNamespace(credentials="token"), db)
        return user.id, user.email, user.name


def add_user(engine, **fields):
    with Session(engine) as db:
        user = AppUser(**fields)
        db.add(user)
        db.commit()
        return user.id


def stored(engine):
    with engine.connect() as conn:
        return [tuple(r) for r in conn.execute(text("SELECT id, email, clerk_id FROM app_users ORDER BY id"))]


def test_an_account_with_the_stand_in_address_takes_the_real_one_from_the_token(engine, monkeypatch):
    uid = add_user(engine, clerk_id=CLERK_ID, email=STAND_IN)
    assert sign_in(engine, monkeypatch, email="ada.lovelace@uwaterloo.ca", name="Ada Lovelace") == (
        uid, "ada.lovelace@uwaterloo.ca", "Ada Lovelace")
    assert stored(engine) == [(uid, "ada.lovelace@uwaterloo.ca", CLERK_ID)]


def test_without_an_email_in_the_token_the_account_is_left_alone(engine, monkeypatch):
    uid = add_user(engine, clerk_id=CLERK_ID, email=STAND_IN)
    assert sign_in(engine, monkeypatch) == (uid, STAND_IN, None)
    assert sign_in(engine, monkeypatch, email=STAND_IN) == (uid, STAND_IN, None)


def test_an_account_that_already_has_a_real_address_keeps_it(engine, monkeypatch):
    uid = add_user(engine, clerk_id=CLERK_ID, email="first@uwaterloo.ca", name="First Name")
    assert sign_in(engine, monkeypatch, email="other@uwaterloo.ca", name="Other") == (
        uid, "first@uwaterloo.ca", "First Name")


def test_an_address_held_by_another_account_is_not_taken(engine, monkeypatch, caplog):
    older = add_user(engine, email="Shared@uwaterloo.ca")           # a row from before Clerk
    uid = add_user(engine, clerk_id=CLERK_ID, email=STAND_IN)
    with caplog.at_level(logging.WARNING, logger="coursematch.api.deps"):
        assert sign_in(engine, monkeypatch, email="shared@uwaterloo.ca") == (uid, STAND_IN, None)
    assert stored(engine) == [(older, "Shared@uwaterloo.ca", None), (uid, STAND_IN, CLERK_ID)]
    assert "the two need merging" in caplog.text


def test_a_new_account_is_still_created_from_the_token(engine, monkeypatch):
    uid, email, name = sign_in(engine, monkeypatch, email="new@uwaterloo.ca", name="New Student")
    assert (email, name) == ("new@uwaterloo.ca", "New Student")
    assert sign_in(engine, monkeypatch, email="new@uwaterloo.ca")[0] == uid   # same row next time


def test_a_new_account_without_an_email_claim_gets_the_stand_in_and_heals_later(engine, monkeypatch):
    uid, email, _ = sign_in(engine, monkeypatch)
    assert email == STAND_IN
    assert sign_in(engine, monkeypatch, email="later@uwaterloo.ca") == (uid, "later@uwaterloo.ca", None)


# ── The poller ─────────────────────────────────────────────────────
class RecordingMail:
    def __init__(self):
        self.sent = []

    def send_course_opening(self, alert):
        self.sent.append((alert.student_email, alert.course_code, alert.class_number))
        return SimpleNamespace(success=True, resend_id="test", message="ok")


@pytest.fixture
def poll(engine, monkeypatch):
    mail = RecordingMail()
    monkeypatch.setattr(poller, "engine", engine)
    monkeypatch.setattr(poller, "get_email_service", lambda: mail)
    monkeypatch.setattr(poller, "_no_address_reported", set())
    # Every cycle reads the watches, as in wave 0; the poller's 15-minute copy is tested in tests/poller.
    monkeypatch.setattr(poller, "watch_list", poller.WatchList(refresh_seconds=0))
    monkeypatch.setattr(poller, "get_schedule_by_course", lambda subject, catalog, term: [
        {"classNumber": 6195, "enrolledStudents": 89, "maxEnrollmentCapacity": 90,
         "courseComponent": "LEC", "classSection": 1},
    ])

    def run():
        return poller._check_and_notify(), mail.sent
    return run


def watch(engine, user_id, enabled=True):
    with engine.begin() as conn:
        conn.execute(text("INSERT INTO user_watchlist (user_id, section_id, course_id, term_code, notify_enabled)"
                          f" VALUES ({user_id}, 6195, 'CS 341', '1271', {1 if enabled else 0})"))


def alerts_on(engine):
    with engine.connect() as conn:
        return [bool(r[0]) for r in conn.execute(text("SELECT notify_enabled FROM user_watchlist ORDER BY id"))]


def test_an_open_seat_emails_a_real_address_once_and_switches_the_alert_off(engine, poll):
    watch(engine, add_user(engine, clerk_id="user_real", email="student@uwaterloo.ca"))
    assert poll() == (1, [("student@uwaterloo.ca", "CS 341 LEC 1", 6195)])
    assert alerts_on(engine) == [False]
    assert poll()[0] == 0   # nothing left to notify


def test_an_open_seat_is_not_spent_on_the_stand_in_address(engine, poll, caplog):
    watch(engine, add_user(engine, clerk_id=CLERK_ID, email=STAND_IN))
    with caplog.at_level(logging.WARNING, logger="coursematch.watchlist_poller"):
        assert poll() == (0, [])
        assert poll() == (0, [])
    assert alerts_on(engine) == [True], "the alert stays armed"
    assert caplog.text.count("no real email address yet") == 1, "reported once, not every minute"


def test_the_held_alert_goes_out_once_the_account_has_its_address(engine, poll, monkeypatch):
    uid = add_user(engine, clerk_id=CLERK_ID, email=STAND_IN)
    watch(engine, uid)
    assert poll() == (0, [])
    sign_in(engine, monkeypatch, email="ada.lovelace@uwaterloo.ca")
    assert poll() == (1, [("ada.lovelace@uwaterloo.ca", "CS 341 LEC 1", 6195)])
    assert alerts_on(engine) == [False]


def test_one_account_without_an_address_does_not_hold_up_the_others(engine, poll):
    watch(engine, add_user(engine, clerk_id=CLERK_ID, email=STAND_IN))
    watch(engine, add_user(engine, clerk_id="user_real", email="student@uwaterloo.ca"))
    count, sent = poll()
    assert count == 1 and [address for address, _, _ in sent] == ["student@uwaterloo.ca"]
    assert alerts_on(engine) == [True, False]
