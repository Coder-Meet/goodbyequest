"""The seat-alert email (B-52, B-05) and how each answer from Resend is read (B-09).

The email names one brand, says which class, term and seat count it is about and when that was seen,
warns that seats may be reserved, says the alert is now off and where to turn it back on, escapes
every value, and links only to Quest and the app. A send never raises: the result says whether Resend
accepted it, refused this message for good, refused our setup, or should be tried again, and whether
the next attempt is a new request (new key) or a repeat of one that may have been taken (same key).
Resend is played under the real SDK (tests/poller/fakes.py).
"""

import datetime as dt
import html
import re

import pytest

from coursematch.api.email_service import (
    QUEST_URL,
    SENDER,
    CourseOpeningAlert,
    EmailService,
    SeatCount,
    SendFailure,
    format_check_time,
    render_alert,
)
from tests.poller.fakes import FakeResend
from tests.poller.watch_data import ADA, NOW

APP = "https://www.goodbyequest.com"
WATCHLIST = f"{APP}/app/watchlist"


def alert(**changes: object) -> CourseOpeningAlert:
    fields: dict[str, object] = {
        "student_name": "Ada Lovelace", "student_email": ADA, "course_code": "CS 341 LEC 1",
        "class_number": 5607, "term_label": "Winter 2027", "seats": SeatCount(available=3, capacity=90),
        "checked_at": NOW, "idempotency_key": "watchlist-alert-12-3",
    }
    return CourseOpeningAlert(**(fields | changes))


# ── What it says ───────────────────────────────────────────────────
def test_it_names_the_class_the_term_the_seats_and_when_they_were_counted():
    email = render_alert(alert(), APP)
    news = "CS 341 LEC 1 (Winter 2027) has an open seat. 3 of 90 seats were open when we checked at 2:05 pm EST, Wed 25 Nov."
    assert email.subject == "Seat open in CS 341 LEC 1 (Winter 2027)"
    assert news in email.text and html.escape(news) in email.html
    assert "Class number: 5607." in email.text and "5607" in email.html


def test_one_open_seat_reads_as_one():
    assert "1 of 90 seats was open" in render_alert(alert(seats=SeatCount(available=1, capacity=90)), APP).text


def test_the_check_time_is_waterloo_time_in_summer_too():
    assert format_check_time(dt.datetime(2027, 7, 6, 13, 30, tzinfo=dt.UTC)) == "9:30 am EDT, Tue 6 Jul"
    assert format_check_time(dt.datetime(2027, 1, 11, 17, 0, tzinfo=dt.UTC)) == "12:00 pm EST, Mon 11 Jan"


def test_it_says_the_alert_is_now_off_and_where_to_turn_it_back_on():
    email = render_alert(alert(), APP)
    assert "This alert is now off" in email.text and WATCHLIST in email.text
    assert "This alert is now off" in email.html and f'href="{WATCHLIST}"' in email.html


def test_it_warns_that_open_seats_may_be_reserved_and_never_says_one_just_opened():
    email = render_alert(alert(), APP)
    assert "may be reserved" in email.text and "may be reserved" in email.html
    for part in (email.subject, email.text, email.html):
        assert "just opened" not in part.lower()


def test_it_speaks_for_one_brand():
    email = render_alert(alert(), APP)
    assert "GoodbyeQuest" in email.html and "GoodbyeQuest" in email.text and "GoodbyeQuest" in SENDER
    for part in (email.subject, email.text, email.html):
        assert "CourseMatch" not in part


def test_every_value_is_escaped_in_the_html():
    hostile = alert(student_name='<script>alert("x")</script>', course_code="CS <b>&</b> 1",
                    term_label='Fall" onclick="steal()')
    email = render_alert(hostile, APP)
    assert "<script>" not in email.html and "<b>&</b>" not in email.html and 'onclick="steal()"' not in email.html
    assert html.escape('<script>alert("x")</script>') in email.html
    assert html.escape("CS <b>&</b> 1") in email.html


def test_the_only_links_are_quest_and_the_watchlist():
    email = render_alert(alert(course_code="CS 341 https://evil.example"), APP)
    assert set(re.findall(r'href="([^"]*)"', email.html)) == {QUEST_URL, WATCHLIST, f"{WATCHLIST}?unsubscribe=true"}


def test_the_unsubscribe_header_names_the_page_that_turns_every_alert_off():
    email = render_alert(alert(), APP + "/")
    assert email.headers == {"List-Unsubscribe": f"<{WATCHLIST}?unsubscribe=true>"}
    assert f"Turn off every seat alert: {WATCHLIST}?unsubscribe=true" in email.text


def test_a_name_too_long_for_the_greeting_is_shortened_not_refused():
    long_name = "Ada " + "Augusta " * 40
    shortened = alert(student_name=long_name).student_name
    assert len(shortened) == 100 and shortened.endswith("…") and long_name.startswith(shortened[:-1])


def test_a_course_label_too_long_for_the_email_is_shortened_not_refused():
    long_label = "CS 341 " + "TUT" * 20
    shortened = alert(course_code=long_label).course_code
    assert len(shortened) == 40 and shortened.endswith("…") and long_label.startswith(shortened[:-1])


def test_a_sample_says_it_is_a_test_and_does_not_claim_the_alert_is_off():
    email = render_alert(alert(is_test=True, seats=None, checked_at=None, idempotency_key=None), APP)
    assert email.subject == "[Test] Seat open in CS 341 LEC 1 (Winter 2027)"
    assert "This is a test of your GoodbyeQuest seat alert" in email.text
    assert "now off" not in email.text and "now off" not in email.html


# ── Handing it to Resend ───────────────────────────────────────────
def test_the_message_goes_to_resend_with_the_alerts_idempotency_key(resend_api: FakeResend):
    result = EmailService().send_course_opening(alert())

    assert (result.success, result.resend_id, result.failure) == (True, "fake-email-1", None)
    [message] = resend_api.delivered
    assert resend_api.keys == ["watchlist-alert-12-3"]
    assert message["to"] == [ADA] and message["from"] == SENDER
    assert message["subject"] == "Seat open in CS 341 LEC 1 (Winter 2027)"
    assert message["headers"]["List-Unsubscribe"].startswith("<http")


def test_without_an_api_key_nothing_is_sent(resend_api: FakeResend, monkeypatch: pytest.MonkeyPatch):
    from coursematch.config.settings import settings

    monkeypatch.setattr(settings, "resend_api_key", "")
    result = EmailService().send_course_opening(alert())
    assert (result.success, result.failure) == (False, SendFailure.NOT_CONFIGURED)
    assert resend_api.keys == []


@pytest.mark.parametrize(("status", "kind", "failure"), [
    (422, "validation_error", SendFailure.REJECTED),
    (400, "validation_error", SendFailure.REJECTED),
    (401, "missing_api_key", SendFailure.SETUP),
    (403, "invalid_api_key", SendFailure.SETUP),
    (403, "validation_error", SendFailure.SETUP),  # the sending domain is not verified
    (429, "daily_quota_exceeded", SendFailure.SETUP),
    (429, "monthly_quota_exceeded", SendFailure.SETUP),
    (429, "rate_limit_exceeded", SendFailure.REFUSED),
    (418, "unexpected", SendFailure.REFUSED),
    (500, "application_error", SendFailure.UNCONFIRMED),
    (503, "service_unavailable", SendFailure.UNCONFIRMED),
    (409, "concurrent_idempotent_requests", SendFailure.UNCONFIRMED),
])
def test_each_refusal_from_resend_says_whether_to_try_again_and_under_which_key(resend_api: FakeResend, status: int,
                                                                               kind: str, failure: SendFailure):
    resend_api.refuse(status, kind)
    result = EmailService().send_course_opening(alert())
    assert (result.success, result.failure) == (False, failure)
    assert kind in result.message
    assert ADA not in result.message, "the refusal quoted the address; the result must not"
    assert resend_api.delivered == []


def test_only_a_refusal_from_resend_says_the_request_was_not_taken():
    assert {failure for failure in SendFailure if failure.not_taken} == {SendFailure.REFUSED, SendFailure.SETUP}


def test_the_address_is_cut_from_resends_words_whatever_its_case(resend_api: FakeResend):
    resend_api.refuse(422, "validation_error", message=f"Invalid `to` field: {ADA.upper()}")
    result = EmailService().send_course_opening(alert())
    assert result.message == "Resend 422 validation_error: Invalid `to` field: <recipient>"


def test_a_request_that_never_reached_resend_may_be_repeated_under_its_key(resend_api: FakeResend):
    resend_api.be_unreachable()
    result = EmailService().send_course_opening(alert())
    assert (result.success, result.failure) == (False, SendFailure.UNCONFIRMED)
    assert "HttpClientError" in result.message and resend_api.delivered == []


def test_an_answer_that_never_arrived_leaves_the_outcome_unknown(resend_api: FakeResend):
    """Through the real SDK: Resend took the message, then the read timed out (the SDK waits 30 s)."""
    resend_api.lose_the_answer()
    result = EmailService().send_course_opening(alert())
    assert (result.success, result.failure) == (False, SendFailure.UNCONFIRMED)
    assert len(resend_api.delivered) == 1


def test_an_answer_without_a_body_leaves_the_outcome_unknown(resend_api: FakeResend):
    """Resend 2.27 raises NoContentError, not a ResendError, for a 200 whose body is null."""
    resend_api.answer_without_a_body()
    result = EmailService().send_course_opening(alert())
    assert (result.success, result.failure, result.message) == (False, SendFailure.UNCONFIRMED,
                                                                "NoContentError from Resend")
    assert not result.failure.not_taken
    assert len(resend_api.delivered) == 1


def test_a_key_already_used_for_this_alert_sends_nothing_more(resend_api: FakeResend):
    first = EmailService().send_course_opening(alert())
    again = EmailService().send_course_opening(alert())  # the same message: Resend repeats its answer
    later = EmailService().send_course_opening(alert(seats=SeatCount(available=1, capacity=90),
                                                     checked_at=NOW + dt.timedelta(minutes=11)))

    assert [first.success, again.success, later.success] == [True, True, True]
    assert again.resend_id == first.resend_id
    assert len(resend_api.delivered) == 1
