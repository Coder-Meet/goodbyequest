"""One poll cycle on the disposable database, with UW and Resend played back (B-09, B-32, B-51, B-25, B-04).

Each test runs `check_watchlist` (or `_check_and_notify`, which adds the heartbeat) once or a few times
at chosen moments, the way the poll loop would, through the real UW client and the real email service.
"""

import datetime as dt
import logging
import time
from typing import Any

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import OperationalError

from coursematch.api import watchlist_poller as poller
from coursematch.api.email_service import get_email_service
from coursematch.api.watchlist_poller import CycleReport, LastError, Skip
from tests.poller.fakes import FakeUw, recorded_classes
from tests.poller.watch_data import (
    ACTIVE_TERM,
    ADA,
    FINISHED_TERM,
    MINUTE,
    NOW,
    add_student,
    add_watch,
    set_columns,
    watch_state,
)

LEC_1, LEC_2, LEC_3 = 5607, 5845, 5891  # CS 341 in the recording 1271_CS_341
FULL, ONE_LEFT = (90, 90), (89, 90)
ARMED = {"notify_enabled": True, "notify_generation": 0, "notify_claimed_at": None, "notify_attempts": 0,
         "next_attempt_at": None, "last_error": None, "not_found_count": 0, "last_notified_at": None}


def poll(db: Engine, now: dt.datetime = NOW, **options: Any) -> CycleReport:
    return poller.check_watchlist(db, poller.get_schedule_by_course, get_email_service(), now=now, **options)


def offer_cs341(uw: FakeUw, seats: dict[int, tuple[int, int]]) -> None:
    uw.offer("CS", "341", ACTIVE_TERM, recorded_classes("1271_CS_341", seats))


def answer_cs341(uw: FakeUw, seats: dict[int, tuple[int, int]]) -> None:
    uw.answer_classes(ACTIVE_TERM, "004392", recorded_classes("1271_CS_341", seats))


# ── B-09: one email per arming, recorded ───────────────────────────
def test_a_class_that_goes_from_full_to_open_sends_one_email_and_records_it(app_database, uw, resend_api):
    watch = add_watch(app_database, add_student(app_database))
    offer_cs341(uw, {LEC_1: FULL})
    assert (poll(app_database).checked, resend_api.delivered) == (1, [])

    answer_cs341(uw, {LEC_1: ONE_LEFT})
    report = poll(app_database, NOW + MINUTE)

    assert report.sent == 1
    [email] = resend_api.delivered
    assert email["to"] == [ADA] and email["subject"] == "Seat open in CS 341 LEC 1 (Winter 2027)"
    assert "1 of 90 seats was open when we checked at 2:06 pm EST" in email["text"]
    assert resend_api.keys == [f"watchlist-alert-{watch}-0"]
    assert watch_state(app_database, watch) == {
        "notify_enabled": False, "notify_generation": 1, "notify_claimed_at": None, "notify_attempts": 0,
        "next_attempt_at": None, "last_error": None, "not_found_count": 0, "last_notified_at": NOW + MINUTE,
    }

    assert poll(app_database, NOW + 2 * MINUTE).armed == 0
    assert len(resend_api.delivered) == 1


def test_a_send_resend_did_not_take_waits_and_goes_again_as_a_new_request(app_database, uw, resend_api):
    watch = add_watch(app_database, add_student(app_database))
    offer_cs341(uw, {LEC_1: ONE_LEFT})
    resend_api.refuse(429, "rate_limit_exceeded")

    assert poll(app_database).failed == 1
    state = watch_state(app_database, watch)
    assert (state["notify_enabled"], state["notify_attempts"], state["last_error"]) == (True, 1, "email_failed")
    assert (state["next_attempt_at"], state["notify_claimed_at"], state["notify_generation"]) == (NOW + MINUTE, None, 1)

    assert poll(app_database, NOW + dt.timedelta(seconds=30)).armed == 0, "not due yet"
    assert poll(app_database, NOW + MINUTE).sent == 1
    assert len(resend_api.delivered) == 1
    # Resend said it did not take the first request, so the second is a new request under a new key.
    assert resend_api.keys == [f"watchlist-alert-{watch}-0", f"watchlist-alert-{watch}-1"]
    assert watch_state(app_database, watch)["notify_enabled"] is False


@pytest.mark.parametrize("lost", ["the answer timed out", "Resend answered without a body", "Resend failed (500)",
                                  "another request is in flight (409)"])
def test_a_send_whose_outcome_is_unknown_is_repeated_under_its_key_and_emails_once(app_database, uw, resend_api, lost):
    """B-09 through the real SDK: the first request may have been taken, so the retry must not be a new one."""
    watch = add_watch(app_database, add_student(app_database))
    offer_cs341(uw, {LEC_1: ONE_LEFT})
    if lost == "the answer timed out":
        resend_api.lose_the_answer()  # delivered, and then the read times out
    elif lost == "Resend answered without a body":
        resend_api.answer_without_a_body()  # delivered, and then the SDK raises NoContentError
    elif lost == "Resend failed (500)":
        resend_api.refuse(500, "application_error")
    else:
        resend_api.refuse(409, "concurrent_idempotent_requests")

    assert poll(app_database).failed == 1
    state = watch_state(app_database, watch)
    assert (state["notify_enabled"], state["notify_attempts"], state["notify_generation"]) == (True, 1, 0)
    assert state["last_error"] == "email_unconfirmed"

    assert poll(app_database, NOW + MINUTE).sent == 1
    assert resend_api.keys == [f"watchlist-alert-{watch}-0"] * 2
    assert len(resend_api.delivered) == 1
    state = watch_state(app_database, watch)
    assert (state["notify_enabled"], state["last_notified_at"], state["last_error"]) == (False, NOW + MINUTE, None)


def test_failed_sends_back_off_and_the_alert_gives_up_after_the_last_attempt(app_database, uw, resend_api):
    watch = add_watch(app_database, add_student(app_database), notify_attempts=poller.MAX_SEND_ATTEMPTS - 2)
    offer_cs341(uw, {LEC_1: ONE_LEFT})
    resend_api.refuse(429, "rate_limit_exceeded", times=2)

    poll(app_database)
    waited = watch_state(app_database, watch)["next_attempt_at"] - NOW
    assert waited == poller.LONGEST_RETRY  # 2 ** 6 minutes, capped at an hour

    poll(app_database, NOW + waited)
    assert watch_state(app_database, watch) == {
        "notify_enabled": False, "notify_generation": 2, "notify_claimed_at": None, "notify_attempts": 0,
        "next_attempt_at": None, "last_error": "email_gave_up", "not_found_count": 0, "last_notified_at": None,
    }
    assert resend_api.delivered == []


def test_an_alert_resend_refuses_for_good_is_switched_off(app_database, uw, resend_api, caplog):
    watch = add_watch(app_database, add_student(app_database))
    offer_cs341(uw, {LEC_1: ONE_LEFT})
    resend_api.refuse(422, "validation_error")

    with caplog.at_level(logging.ERROR, logger="coursematch.watchlist_poller"):
        poll(app_database)

    state = watch_state(app_database, watch)
    assert (state["notify_enabled"], state["last_error"], state["notify_generation"]) == (False, "email_rejected", 1)
    assert f"Watch {watch}: Resend refused the seat alert" in caplog.text
    assert ADA not in caplog.text


@pytest.mark.parametrize(("status", "kind"), [
    (429, "rate_limit_exceeded"),
    (403, "invalid_api_key"),
    (429, "daily_quota_exceeded"),
])
def test_a_refusal_after_an_unconfirmed_send_keeps_its_key_and_emails_once(app_database, uw, resend_api, status, kind):
    """B-09: Resend took the first attempt and its answer was lost. Refusing the retry says nothing about the
    first, so a new key would let Resend deliver the alert a second time."""
    watch = add_watch(app_database, add_student(app_database))
    offer_cs341(uw, {LEC_1: ONE_LEFT})
    resend_api.lose_the_answer()
    resend_api.refuse(status, kind)

    assert poll(app_database).failed == 1
    assert poll(app_database, watch_state(app_database, watch)["next_attempt_at"]).failed == 1
    state = watch_state(app_database, watch)
    assert (state["notify_enabled"], state["notify_generation"], state["last_error"]) == (True, 0, "email_unconfirmed")

    assert poll(app_database, state["next_attempt_at"]).sent == 1
    assert resend_api.keys == [f"watchlist-alert-{watch}-0"] * 3
    assert len(resend_api.delivered) == 1
    state = watch_state(app_database, watch)
    assert (state["notify_enabled"], state["last_error"]) == (False, None)


def lose_the_record_once(monkeypatch: pytest.MonkeyPatch) -> None:
    """The next _record_sent fails, as when the database refuses the write after the email went out."""
    record = poller._record_sent

    def lost_once(db: Engine, *args: Any) -> None:
        monkeypatch.setattr(poller, "_record_sent", record)
        raise OperationalError("UPDATE user_watchlist", {}, Exception("the database refused the write"))

    monkeypatch.setattr(poller, "_record_sent", lost_once)


def test_a_send_whose_record_was_lost_is_not_sent_again(app_database, uw, resend_api, monkeypatch, caplog):
    """B-09 (a) and (b): the email went out, then the write failed (or the process died)."""
    watch = add_watch(app_database, add_student(app_database))
    offer_cs341(uw, {LEC_1: ONE_LEFT})
    lose_the_record_once(monkeypatch)
    with caplog.at_level(logging.ERROR, logger="coursematch.watchlist_poller"):
        assert poll(app_database).sent == 1
    assert "was sent (Resend id fake-email-1) but could not be recorded" in caplog.text
    state = watch_state(app_database, watch)
    assert (state["notify_enabled"], state["notify_claimed_at"]) == (True, NOW)

    poll(app_database, NOW + MINUTE)  # the lease still holds the watch
    assert len(resend_api.keys) == 1

    # The lease has ended: the retry reuses the key, carries newer seats and time, and Resend sends nothing.
    poll(app_database, NOW + poller.LEASE + MINUTE)
    assert resend_api.keys == [f"watchlist-alert-{watch}-0"] * 2
    assert len(resend_api.delivered) == 1
    assert watch_state(app_database, watch)["notify_enabled"] is False


def test_a_refusal_after_a_send_whose_record_was_lost_keeps_its_key_and_emails_once(app_database, uw, resend_api,
                                                                                   monkeypatch):
    """B-09: the claim that takes over the expired lease marks the key as possibly used."""
    watch = add_watch(app_database, add_student(app_database))
    offer_cs341(uw, {LEC_1: ONE_LEFT})
    lose_the_record_once(monkeypatch)
    assert poll(app_database).sent == 1

    resend_api.refuse(429, "rate_limit_exceeded")
    assert poll(app_database, NOW + poller.LEASE + MINUTE).failed == 1
    state = watch_state(app_database, watch)
    assert (state["notify_enabled"], state["notify_generation"], state["last_error"]) == (True, 0, "email_unconfirmed")

    assert poll(app_database, state["next_attempt_at"]).sent == 1
    assert resend_api.keys == [f"watchlist-alert-{watch}-0"] * 3
    assert len(resend_api.delivered) == 1
    assert watch_state(app_database, watch)["notify_enabled"] is False


def test_without_a_resend_key_the_alert_stays_armed_and_no_attempt_is_spent(app_database, uw, caplog):
    watch = add_watch(app_database, add_student(app_database))
    offer_cs341(uw, {LEC_1: ONE_LEFT})

    with caplog.at_level(logging.ERROR, logger="coursematch.watchlist_poller"):
        assert poll(app_database).failed == 1

    state = watch_state(app_database, watch)
    assert (state["notify_enabled"], state["notify_attempts"], state["notify_claimed_at"]) == (True, 0, None)
    assert (state["next_attempt_at"], state["notify_generation"]) == (NOW + poller.SETUP_RETRY, 0)
    assert "RESEND_API_KEY is not set" in caplog.text


@pytest.mark.parametrize(("status", "kind"), [
    (401, "invalid_api_key"),
    (403, "validation_error"),  # the sending domain is not verified
    (429, "daily_quota_exceeded"),
])
def test_a_fault_on_our_side_never_uses_up_the_students_alert(app_database, uw, resend_api, caplog, status, kind):
    watch = add_watch(app_database, add_student(app_database))
    offer_cs341(uw, {LEC_1: ONE_LEFT})
    refusals = poller.MAX_SEND_ATTEMPTS + 2
    resend_api.refuse(status, kind, times=refusals)

    now = NOW
    with caplog.at_level(logging.WARNING, logger="coursematch.watchlist_poller"):
        for _ in range(refusals):
            assert poll(app_database, now).failed == 1
            now = watch_state(app_database, watch)["next_attempt_at"]
            assert now is not None
    state = watch_state(app_database, watch)
    assert (state["notify_enabled"], state["notify_attempts"], state["last_error"]) == (True, 0, "email_failed")
    records = [r for r in caplog.records if f"Watch {watch}:" in r.getMessage()]
    assert len(records) == refusals and {r.levelno for r in records} == {logging.ERROR}

    # Fixed on our side: the next attempt is a new request, as Resend took none of the earlier ones.
    assert poll(app_database, now).sent == 1
    assert len(set(resend_api.keys)) == refusals + 1 and len(resend_api.delivered) == 1
    assert watch_state(app_database, watch)["notify_enabled"] is False


def test_a_student_who_switches_the_alert_off_during_the_cycle_gets_no_email(app_database, uw, resend_api):
    """B-09 (d): the claim checks the alert is still armed, in the same generation."""
    watch = add_watch(app_database, add_student(app_database))
    offer_cs341(uw, {LEC_1: ONE_LEFT})

    def fetch_while_the_student_switches_off(subject: str, catalog: str, term: str) -> list[dict[str, Any]]:
        set_columns(app_database, watch, notify_enabled=False, notify_generation=1)
        return poller.get_schedule_by_course(subject, catalog, term)

    report = poller.check_watchlist(app_database, fetch_while_the_student_switches_off, get_email_service(), now=NOW)
    assert (report.sent, report.skipped[Skip.CLAIMED]) == (0, 1)
    assert resend_api.keys == []


def test_an_alert_switched_off_and_on_again_during_the_cycle_is_sent_once_for_the_new_arming(app_database, uw,
                                                                                             resend_api):
    watch = add_watch(app_database, add_student(app_database))
    offer_cs341(uw, {LEC_1: ONE_LEFT})

    def fetch_while_the_student_rearms(subject: str, catalog: str, term: str) -> list[dict[str, Any]]:
        set_columns(app_database, watch, notify_generation=2)  # off, then on: two changes
        return poller.get_schedule_by_course(subject, catalog, term)

    first = poller.check_watchlist(app_database, fetch_while_the_student_rearms, get_email_service(), now=NOW)
    second = poll(app_database, NOW + MINUTE)

    assert (first.skipped[Skip.CLAIMED], second.sent) == (1, 1)
    assert resend_api.keys == [f"watchlist-alert-{watch}-2"], "one email, under the new arming's key"


def test_a_student_who_rearms_while_the_email_is_sent_keeps_the_new_alert(app_database, uw, resend_api):
    watch = add_watch(app_database, add_student(app_database))
    offer_cs341(uw, {LEC_1: ONE_LEFT})
    mailer = get_email_service()

    class RearmedDuringTheSend:
        def send_course_opening(self, alert: Any) -> Any:
            result = mailer.send_course_opening(alert)
            set_columns(app_database, watch, notify_generation=2)
            return result

    assert poller.check_watchlist(app_database, poller.get_schedule_by_course, RearmedDuringTheSend(), now=NOW).sent == 1
    state = watch_state(app_database, watch)
    assert (state["notify_enabled"], state["notify_generation"], state["last_notified_at"]) == (True, 2, NOW)


def test_a_watch_another_poller_claimed_is_left_to_it_until_the_lease_ends(app_database, uw, resend_api):
    watch = add_watch(app_database, add_student(app_database), notify_claimed_at=NOW - 9 * MINUTE)
    offer_cs341(uw, {LEC_1: ONE_LEFT})

    assert poll(app_database).skipped[Skip.CLAIMED] == 1
    assert resend_api.keys == []
    assert poll(app_database, NOW + 2 * MINUTE).sent == 1
    assert watch_state(app_database, watch)["notify_enabled"] is False


# ── B-32: one bad row or answer costs only itself ──────────────────
def test_a_long_name_a_missing_course_and_an_odd_answer_do_not_stop_the_others(app_database, uw, resend_api):
    long_name = add_watch(app_database, add_student(app_database, "long@uwaterloo.ca", "Ada " + "Augusta " * 30))
    no_course = add_watch(app_database, add_student(app_database, "null@uwaterloo.ca"), course_id=None)
    odd_answer = add_watch(app_database, add_student(app_database, "math@uwaterloo.ca"), course_id="MATH 135",
                           section_id=5646)
    ordinary = add_watch(app_database, add_student(app_database, "grace@uwaterloo.ca", "Grace"), section_id=LEC_2)
    offer_cs341(uw, {LEC_1: ONE_LEFT, LEC_2: ONE_LEFT})
    uw.list_course("MATH", "135", ACTIVE_TERM, "006878")
    uw.answer_classes(ACTIVE_TERM, "006878", {"message": "not a list of classes"})

    report = poll(app_database)

    assert sorted(email["to"][0] for email in resend_api.delivered) == ["grace@uwaterloo.ca", "long@uwaterloo.ca"]
    assert (report.sent, report.stopped, report.skipped[Skip.UW_UNAVAILABLE]) == (2, 1, 1)
    assert watch_state(app_database, no_course)["last_error"] == "course_unknown"
    assert watch_state(app_database, odd_answer) == ARMED, "an odd answer is no reason to change the watch"
    assert [watch_state(app_database, w)["notify_enabled"] for w in (long_name, ordinary)] == [False, False]


def test_a_long_class_label_and_an_address_without_a_name_part_still_get_their_alert(app_database, uw, resend_api):
    add_watch(app_database, add_student(app_database, "@uwaterloo.ca", name=None))
    classes = recorded_classes("1271_CS_341", {LEC_1: ONE_LEFT})
    for item in classes:
        if item["classNumber"] == LEC_1:
            item["courseComponent"] = "LEC" * 20
    uw.offer("CS", "341", ACTIVE_TERM, classes)

    assert poll(app_database).sent == 1
    [email] = resend_api.delivered
    assert email["text"].startswith("Hi there,")
    assert email["subject"].startswith("Seat open in CS 341 LECLEC") and "…" in email["subject"]


def test_a_bug_in_one_watch_is_logged_by_id_and_the_others_are_still_sent(app_database, uw, resend_api, monkeypatch,
                                                                         caplog):
    broken = add_watch(app_database, add_student(app_database))
    other = add_watch(app_database, add_student(app_database, "grace@uwaterloo.ca"), section_id=LEC_2)
    offer_cs341(uw, {LEC_1: ONE_LEFT, LEC_2: ONE_LEFT})
    claim = poller._claim

    def claim_or_fail(db: Engine, watch: poller.Watch, now: dt.datetime) -> poller.Claim | None:
        if watch.id == broken:
            raise RuntimeError("a bug that only this row reaches")
        return claim(db, watch, now)

    monkeypatch.setattr(poller, "_claim", claim_or_fail)
    with caplog.at_level(logging.ERROR, logger="coursematch.watchlist_poller"):
        report = poll(app_database)

    assert (report.sent, report.skipped[Skip.ERROR]) == (1, 1)
    assert [email["to"] for email in resend_api.delivered] == [["grace@uwaterloo.ca"]]
    assert f"Watch {broken} could not be checked" in caplog.text
    assert [watch_state(app_database, w)["notify_enabled"] for w in (broken, other)] == [True, False]


def test_a_course_whose_classes_cannot_be_read_costs_only_its_own_watches(app_database, uw, resend_api, monkeypatch,
                                                                         caplog):
    student = add_student(app_database)
    math = [add_watch(app_database, student, course_id="MATH 135", section_id=section) for section in (5646, 5647)]
    cs = add_watch(app_database, add_student(app_database, "grace@uwaterloo.ca"))
    offer_cs341(uw, {LEC_1: ONE_LEFT})
    fetch = poller.get_schedule_by_course

    def fails_for_math(subject: str, catalog: str, term: str) -> list[dict[str, Any]]:
        if subject == "MATH":
            raise RuntimeError("a bug that only this course reaches")
        return fetch(subject, catalog, term)

    monkeypatch.setattr(poller, "get_schedule_by_course", fails_for_math)
    with caplog.at_level(logging.ERROR, logger="coursematch.watchlist_poller"):
        report = poll(app_database)

    assert (report.sent, report.skipped[Skip.ERROR]) == (1, 2)
    assert f"watch(es) {math[0]}, {math[1]} wait for the next cycle" in caplog.text
    assert [watch_state(app_database, w)["notify_enabled"] for w in (*math, cs)] == [True, True, False]

    # The same failure in the real cycle still ends with the heartbeat.
    assert poller._check_and_notify() == 0
    assert heartbeat(app_database)[1] == {"armed": 2, "checked": 0, "skipped": 2, "sent": 0, "failed": 0, "stopped": 0}


def test_a_watch_that_cannot_be_switched_off_does_not_stop_the_others(app_database, uw, resend_api, monkeypatch,
                                                                     caplog):
    finished = add_watch(app_database, add_student(app_database), term_code=FINISHED_TERM)
    active = add_watch(app_database, add_student(app_database, "grace@uwaterloo.ca"))
    offer_cs341(uw, {LEC_1: ONE_LEFT})

    def locked(db: Engine, watch: poller.Watch, reason: LastError) -> None:
        raise OperationalError("UPDATE user_watchlist", {}, Exception("canceling statement due to lock timeout"))

    monkeypatch.setattr(poller, "_end_arming", locked)
    with caplog.at_level(logging.ERROR, logger="coursematch.watchlist_poller"):
        report = poll(app_database)

    assert (report.sent, report.stopped, report.skipped[Skip.ERROR]) == (1, 0, 1)
    assert f"Watch {finished}: could not switch off its alert (term_finished)" in caplog.text
    assert watch_state(app_database, finished) == ARMED, "tried again next cycle"
    assert watch_state(app_database, active)["notify_enabled"] is False


@pytest.mark.parametrize(("course_id", "term_code"), [("cs 341", ACTIVE_TERM), (" CS  341 ", f" {ACTIVE_TERM} ")])
def test_a_course_or_term_stored_loosely_is_still_checked(app_database, uw, resend_api, course_id, term_code):
    """The toggle accepts a term with spaces around it (resolve_term strips it), so the poller must too."""
    watch = add_watch(app_database, add_student(app_database), course_id=course_id, term_code=term_code)
    offer_cs341(uw, {LEC_1: ONE_LEFT})

    report = poll(app_database)

    assert (report.sent, report.stopped) == (1, 0)
    assert resend_api.delivered[0]["subject"] == "Seat open in CS 341 LEC 1 (Winter 2027)"
    assert watch_state(app_database, watch)["last_error"] is None


def test_uw_seat_counts_that_cannot_be_used_are_reported_once_and_skipped(app_database, uw, resend_api, caplog):
    watch = add_watch(app_database, add_student(app_database))
    classes = recorded_classes("1271_CS_341")
    for item in classes:
        if item["classNumber"] == LEC_1:
            item["enrolledStudents"] = None
    uw.offer("CS", "341", ACTIVE_TERM, classes)

    with caplog.at_level(logging.WARNING, logger="coursematch.watchlist_poller"):
        reports = [poll(app_database), poll(app_database, NOW + MINUTE)]

    assert [report.skipped[Skip.SEATS_UNKNOWN] for report in reports] == [1, 1]
    assert caplog.text.count(f"Watch {watch}: UW gives no usable seat counts") == 1
    assert resend_api.keys == [] and watch_state(app_database, watch) == ARMED


# ── B-04: never spent on the stand-in address ──────────────────────
def test_an_account_without_a_real_address_is_skipped_and_the_alert_stays_armed(app_database, uw, resend_api, caplog):
    stand_in = add_watch(app_database, add_student(app_database, "user_2abc@clerk.dev"))
    no_address = add_watch(app_database, add_student(app_database, None))
    offer_cs341(uw, {LEC_1: ONE_LEFT})

    with caplog.at_level(logging.WARNING, logger="coursematch.watchlist_poller"):
        first, second = poll(app_database), poll(app_database, NOW + MINUTE)

    assert first.skipped[Skip.NO_ADDRESS] == second.skipped[Skip.NO_ADDRESS] == 2
    assert resend_api.keys == []
    for watch in (stand_in, no_address):
        state = watch_state(app_database, watch)
        assert (state["notify_enabled"], state["notify_claimed_at"], state["notify_attempts"]) == (True, None, 0)
        assert caplog.text.count(f"Watch {watch}: a seat is open") == 1, "reported once, not every minute"
    assert "clerk.dev" not in caplog.text


# ── B-25: finished and unknown terms ───────────────────────────────
@pytest.mark.parametrize(("term", "reason"), [
    (FINISHED_TERM, LastError.TERM_FINISHED),
    ("1999", LastError.TERM_UNKNOWN),
    (None, LastError.TERM_UNKNOWN),
])
def test_a_watch_in_a_finished_or_unknown_term_is_switched_off_without_asking_uw(app_database, uw, resend_api, term,
                                                                               reason):
    watch = add_watch(app_database, add_student(app_database), term_code=term)

    assert poll(app_database).stopped == 1
    state = watch_state(app_database, watch)
    assert (state["notify_enabled"], state["last_error"], state["notify_generation"]) == (False, reason.value, 1)
    assert len(uw.mock.calls) == 0 and resend_api.keys == []
    assert poll(app_database, NOW + MINUTE).armed == 0, "switched off once, not polled again"


def test_while_supported_terms_cannot_be_read_each_watch_is_checked_in_its_own_term(app_database, uw, resend_api,
                                                                                     monkeypatch, caplog):
    watch = add_watch(app_database, add_student(app_database))
    offer_cs341(uw, {LEC_1: ONE_LEFT})

    def unreadable() -> None:
        raise OperationalError("SELECT ... FROM supported_terms", {}, Exception("the database is unreachable"))

    monkeypatch.setattr(poller, "all_terms", unreadable)
    with caplog.at_level(logging.WARNING, logger="coursematch.watchlist_poller"):
        assert poll(app_database).sent == 1

    assert "supported_terms could not be read (OperationalError)" in caplog.text
    assert resend_api.delivered[0]["subject"] == "Seat open in CS 341 LEC 1"  # no term label to give
    assert watch_state(app_database, watch)["last_error"] is None


def test_a_watch_without_a_term_waits_while_supported_terms_cannot_be_read(app_database, uw, resend_api, monkeypatch,
                                                                          caplog):
    watch = add_watch(app_database, add_student(app_database), term_code=None)

    def unreadable() -> None:
        raise OperationalError("SELECT ... FROM supported_terms", {}, Exception("the database is unreachable"))

    monkeypatch.setattr(poller, "all_terms", unreadable)
    with caplog.at_level(logging.WARNING, logger="coursematch.watchlist_poller"):
        report = poll(app_database)

    assert (report.skipped[Skip.NO_TERM], report.stopped) == (1, 0)
    assert len(uw.mock.calls) == 0 and resend_api.keys == []
    assert watch_state(app_database, watch) == ARMED
    assert f"Watch {watch} names no term" in caplog.text


def test_an_emptied_term_table_switches_no_alert_off(app_database, uw, resend_api, caplog):
    watch = add_watch(app_database, add_student(app_database))
    offer_cs341(uw, {LEC_1: FULL})
    with app_database.begin() as conn:
        conn.execute(text("DELETE FROM supported_terms"))

    with caplog.at_level(logging.WARNING, logger="coursematch.watchlist_poller"):
        report = poll(app_database)

    assert (report.stopped, report.checked) == (0, 1)
    assert watch_state(app_database, watch) == ARMED
    assert "supported_terms is empty" in caplog.text


# ── B-51: what UW does not list ────────────────────────────────────
def test_a_class_uw_does_not_list_is_counted_reported_once_and_forgotten_when_listed(app_database, uw, resend_api,
                                                                                    caplog):
    watch = add_watch(app_database, add_student(app_database), section_id=9999)
    offer_cs341(uw, {})

    with caplog.at_level(logging.WARNING, logger="coursematch.watchlist_poller"):
        reports = [poll(app_database), poll(app_database, NOW + MINUTE)]

    assert [report.skipped[Skip.NOT_FOUND] for report in reports] == [1, 1]
    assert watch_state(app_database, watch)["not_found_count"] == 2
    assert watch_state(app_database, watch)["notify_enabled"] is True
    assert caplog.text.count(f"Watch {watch}: UW does not list class 9999") == 1

    classes = recorded_classes("1271_CS_341")
    classes[0] = classes[0] | {"classNumber": 9999, "enrolledStudents": 90, "maxEnrollmentCapacity": 90}
    uw.answer_classes(ACTIVE_TERM, "004392", classes)
    assert poll(app_database, NOW + 2 * MINUTE).checked == 1
    assert watch_state(app_database, watch)["not_found_count"] == 0


def test_a_course_uw_does_not_list_in_the_term_counts_as_not_found(app_database, uw, resend_api):
    watch = add_watch(app_database, add_student(app_database), course_id="CS 999")
    offer_cs341(uw, {})  # UW's CS list for the term has CS 341 only

    assert poll(app_database).skipped[Skip.NOT_FOUND] == 1
    assert watch_state(app_database, watch)["not_found_count"] == 1


def test_uw_being_down_is_not_counted_as_not_found(app_database, uw, resend_api, caplog):
    watch = add_watch(app_database, add_student(app_database))
    uw.list_course("CS", "341", ACTIVE_TERM, "004392")
    uw.answer_classes(ACTIVE_TERM, "004392", {"message": "Internal Server Error"}, status=500)

    with caplog.at_level(logging.WARNING, logger="coursematch.watchlist_poller"):
        report = poll(app_database)

    assert report.skipped[Skip.UW_UNAVAILABLE] == 1
    assert watch_state(app_database, watch)["not_found_count"] == 0
    assert f"watch(es) {watch} wait for the next cycle" in caplog.text


def test_a_watch_on_a_cross_listed_siblings_class_is_still_checked(app_database, uw, resend_api):
    """Trap 9: no offer-number filter. CS 687 and CM 730 share course 000626; class 5802 is CM 730's."""
    watch = add_watch(app_database, add_student(app_database), course_id="CS 687", section_id=5802)
    uw.offer("CS", "687", ACTIVE_TERM, recorded_classes("1271_000626_CS687_CM730"), offer_number=1)

    assert poll(app_database).sent == 1
    assert watch_state(app_database, watch)["notify_enabled"] is False


def test_uw_is_asked_once_per_course_and_afresh_every_cycle(app_database, uw, resend_api):
    student = add_student(app_database)
    for section in (LEC_1, LEC_2, LEC_3):
        add_watch(app_database, student, section_id=section)
    offer_cs341(uw, {LEC_1: FULL, LEC_2: FULL, LEC_3: FULL})

    poll(app_database)
    poll(app_database, NOW + MINUTE)

    assert len(uw.requests_for("/v3/ClassSchedules/1271/004392")) == 2, "one request a cycle, never from a cache"


# ── A cycle always ends ────────────────────────────────────────────
def test_a_cycle_past_its_time_budget_stops_asking_uw_and_still_ends(app_database, uw, resend_api, caplog):
    student = add_student(app_database)
    add_watch(app_database, student)
    later = add_watch(app_database, student, course_id="MATH 135", section_id=5646)
    offer_cs341(uw, {LEC_1: FULL})
    ticks = iter([0.0, 1.0, poller.CYCLE_BUDGET_SECONDS + 1.0])  # the start, then before each course

    with caplog.at_level(logging.WARNING, logger="coursematch.watchlist_poller"):
        report = poll(app_database, clock=lambda: next(ticks))

    assert (report.checked, report.skipped[Skip.CYCLE_BUDGET]) == (1, 1)
    assert uw.requests_for("MATH") == []
    assert "1 watch(es) wait for the next one" in caplog.text
    assert watch_state(app_database, later)["notify_enabled"] is True


def test_a_slow_send_that_uses_up_the_budget_leaves_the_other_sends_for_the_next_cycle(app_database, uw, resend_api):
    student = add_student(app_database)
    first, second = (add_watch(app_database, student, section_id=section) for section in (LEC_1, LEC_2))
    offer_cs341(uw, {LEC_1: ONE_LEFT, LEC_2: ONE_LEFT})
    elapsed = [0.0]
    mailer = get_email_service()

    class TakesTheWholeTimeout:
        def send_course_opening(self, alert: Any) -> Any:
            elapsed[0] += poller.CYCLE_BUDGET_SECONDS + 1
            return mailer.send_course_opening(alert)

    report = poller.check_watchlist(app_database, poller.get_schedule_by_course, TakesTheWholeTimeout(), now=NOW,
                                    clock=lambda: elapsed[0])

    assert (report.sent, report.checked, report.skipped[Skip.CYCLE_BUDGET]) == (1, 2, 1)
    assert [watch_state(app_database, w)["notify_enabled"] for w in (first, second)] == [False, True]
    assert poll(app_database, NOW + MINUTE).sent == 1


# ── B-10: the heartbeat ────────────────────────────────────────────
def heartbeat(db: Engine) -> tuple[dt.datetime, dict[str, int]] | None:
    with db.connect() as conn:
        row = conn.execute(text("SELECT at, detail FROM heartbeats WHERE name = 'watchlist-poller'")).first()
    return None if row is None else (row.at, row.detail)


def test_an_empty_cycle_still_records_the_heartbeat(app_database, monkeypatch):
    monkeypatch.setattr(poller.progress, "_at", time.monotonic() - 10_000)
    before = dt.datetime.now(dt.UTC)

    assert poller._check_and_notify() == 0

    at, detail = heartbeat(app_database)
    assert at >= before - dt.timedelta(seconds=1)
    assert detail == {"armed": 0, "checked": 0, "skipped": 0, "sent": 0, "failed": 0, "stopped": 0}
    assert poller.progress.age_seconds() < 5


def test_the_heartbeat_carries_the_cycles_counts(app_database, uw, resend_api):
    student = add_student(app_database)
    add_watch(app_database, student)
    add_watch(app_database, student, section_id=LEC_2)
    add_watch(app_database, student, term_code=FINISHED_TERM)
    offer_cs341(uw, {LEC_1: ONE_LEFT, LEC_2: FULL})

    assert poller._check_and_notify() == 1
    assert heartbeat(app_database)[1] == {"armed": 3, "checked": 2, "skipped": 0, "sent": 1, "failed": 0, "stopped": 1}


def test_the_poller_never_logs_an_address(app_database, uw, resend_api, caplog):
    refused = add_watch(app_database, add_student(app_database))
    sent = add_watch(app_database, add_student(app_database, "grace@uwaterloo.ca"), section_id=LEC_2)
    missing = add_watch(app_database, add_student(app_database, "alan@uwaterloo.ca"), section_id=9999)
    offer_cs341(uw, {LEC_1: ONE_LEFT, LEC_2: ONE_LEFT})
    resend_api.refuse(422, "validation_error")  # watches are handled in id order: the first send is refused

    with caplog.at_level(logging.DEBUG):
        poller._check_and_notify()

    assert [watch_state(app_database, w)["last_error"] for w in (refused, sent, missing)] == ["email_rejected", None, None]
    assert len(caplog.records) >= 3, "the refusal, the send and the missing class are each logged"
    for record in caplog.records:
        assert "@uwaterloo.ca" not in record.getMessage()


# ── The kept watch list: the database sleeps between reads ─────────
class Clock:
    def __init__(self) -> None:
        self.now = 1000.0

    def __call__(self) -> float:
        return self.now


def test_the_watch_list_is_read_once_per_refresh_and_a_new_watch_waits_for_the_next_read(app_database, uw, resend_api):
    clock = Clock()
    kept = poller.WatchList(refresh_seconds=900, clock=clock)
    student = add_student(app_database)
    add_watch(app_database, student)
    offer_cs341(uw, {LEC_1: FULL, LEC_2: FULL})

    first = poll(app_database, watch_list=kept)
    assert (first.read_database, first.armed, first.checked) == (True, 1, 1)

    add_watch(app_database, student, section_id=LEC_2)   # added after the read
    clock.now += 600
    kept_copy = poll(app_database, NOW + MINUTE, watch_list=kept)
    assert (kept_copy.read_database, kept_copy.wrote, kept_copy.armed) == (False, False, 1)

    clock.now += 300   # 15 minutes after the first read
    reread = poll(app_database, NOW + 2 * MINUTE, watch_list=kept)
    assert (reread.read_database, reread.armed, reread.checked) == (True, 2, 2)


def test_a_cycle_that_sends_reads_the_watches_again_next_time(app_database, uw, resend_api):
    clock = Clock()
    kept = poller.WatchList(refresh_seconds=900, clock=clock)
    add_watch(app_database, add_student(app_database))
    offer_cs341(uw, {LEC_1: ONE_LEFT})

    sent = poll(app_database, watch_list=kept)
    assert (sent.sent, sent.wrote) == (1, True)
    after = poll(app_database, NOW + MINUTE, watch_list=kept)
    assert (after.read_database, after.armed, len(resend_api.delivered)) == (True, 0, 1)


def test_a_watch_turned_off_since_the_read_is_never_sent(app_database, uw, resend_api):
    """The copy may still hold it; the claim checks the generation in the database."""
    clock = Clock()
    kept = poller.WatchList(refresh_seconds=900, clock=clock)
    watch = add_watch(app_database, add_student(app_database))
    offer_cs341(uw, {LEC_1: FULL})
    poll(app_database, watch_list=kept)

    set_columns(app_database, watch, notify_enabled=False, notify_generation=1)
    answer_cs341(uw, {LEC_1: ONE_LEFT})
    report = poll(app_database, NOW + MINUTE, watch_list=kept)
    assert (report.sent, report.skipped[Skip.CLAIMED], resend_api.delivered) == (0, 1, [])


def test_a_backed_off_watch_comes_due_again_without_a_read(app_database, uw, resend_api):
    clock = Clock()
    kept = poller.WatchList(refresh_seconds=900, clock=clock)
    watch = add_watch(app_database, add_student(app_database))
    set_columns(app_database, watch, next_attempt_at=NOW + 2 * MINUTE, notify_attempts=1, last_error="email_failed")
    offer_cs341(uw, {LEC_1: ONE_LEFT})

    early = poll(app_database, watch_list=kept)
    assert (early.read_database, early.armed) == (True, 0)
    due = poll(app_database, NOW + 3 * MINUTE, watch_list=kept)
    assert (due.read_database, due.armed, due.sent) == (False, 1, 1)


def test_a_seat_for_an_account_without_an_address_leaves_the_database_asleep(app_database, uw, resend_api):
    """Nothing is written for it (the alert waits for a real address), so the kept copy stays in use."""
    clock = Clock()
    kept = poller.WatchList(refresh_seconds=900, clock=clock)
    add_watch(app_database, add_student(app_database, email="user_2abc@clerk.dev"))
    offer_cs341(uw, {LEC_1: ONE_LEFT})

    poll(app_database, watch_list=kept)
    again = poll(app_database, NOW + MINUTE, watch_list=kept)
    assert (again.read_database, again.wrote, again.skipped[Skip.NO_ADDRESS]) == (False, False, 1)
