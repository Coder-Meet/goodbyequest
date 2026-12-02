"""The routes that change a watch's seat alert (B-04, B-05, B-09, B-25), on the disposable database.

`router` and `dev_router` are served here by an app of their own, as the signed-in student. main.py
mounts both (tests/app/test_shell_wiring.py checks how), and one test drives the toggle through
`api_client`, the app main.py builds, with the new poller.
"""

from collections.abc import Callable
from typing import Annotated, Any

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import Engine
from sqlalchemy.orm import Session

from coursematch.api import email_service, watchlist_notify
from coursematch.api import watchlist_poller as poller
from coursematch.api.deps import get_current_user, get_db
from coursematch.api.email_service import get_email_service
from coursematch.database.models import AppUser
from tests.poller.fakes import FakeResend, FakeUw, recorded_classes
from tests.poller.watch_data import (
    ACTIVE_TERM,
    ADA,
    FINISHED_TERM,
    MINUTE,
    NOW,
    add_student,
    add_watch,
    watch_state,
)

STAND_IN = "user_2abc@clerk.dev"


@pytest.fixture
def as_student(app_database: Engine) -> Callable[[int], TestClient]:
    """A client of an app serving the two routers, signed in as the student whose id it is given."""
    app = FastAPI()
    app.include_router(watchlist_notify.router)
    app.include_router(watchlist_notify.dev_router)
    signed_in: dict[str, int] = {}

    def current_user(db: Annotated[Session, Depends(get_db)]) -> AppUser | None:
        return db.get(AppUser, signed_in["id"])

    app.dependency_overrides[get_current_user] = current_user
    client = TestClient(app)

    def sign_in(user_id: int) -> TestClient:
        signed_in["id"] = user_id
        return client

    return sign_in


def set_alert(client: TestClient, watch: int, enabled: bool) -> Any:
    return client.post(f"/api/watchlist/{watch}/notify", json={"enabled": enabled})


def poll(db: Engine, now: Any = NOW) -> poller.CycleReport:
    return poller.check_watchlist(db, poller.get_schedule_by_course, get_email_service(), now=now)


# ── Switching an alert on and off ──────────────────────────────────
def test_switching_an_alert_on_starts_a_new_arming(app_database, as_student):
    student = add_student(app_database)
    watch = add_watch(app_database, student, enabled=False, notify_generation=3, notify_attempts=2,
                      last_error="email_gave_up", not_found_count=4, notify_claimed_at=NOW,
                      next_attempt_at=NOW + MINUTE, last_notified_at=NOW)

    response = set_alert(as_student(student), watch, True)

    assert (response.status_code, response.json()) == (200, {"id": watch, "notify_enabled": True})
    assert watch_state(app_database, watch) == {
        "notify_enabled": True, "notify_generation": 4, "notify_claimed_at": None, "notify_attempts": 0,
        "next_attempt_at": None, "last_error": None, "not_found_count": 0, "last_notified_at": None,
    }


def test_switching_off_keeps_when_the_last_alert_went_out(app_database, as_student):
    student = add_student(app_database)
    watch = add_watch(app_database, student, notify_generation=2, notify_attempts=1, last_error="email_failed",
                      next_attempt_at=NOW, not_found_count=3, last_notified_at=NOW - MINUTE)

    assert set_alert(as_student(student), watch, False).json() == {"id": watch, "notify_enabled": False}
    assert watch_state(app_database, watch) == {
        "notify_enabled": False, "notify_generation": 3, "notify_claimed_at": None, "notify_attempts": 0,
        "next_attempt_at": None, "last_error": None, "not_found_count": 3, "last_notified_at": NOW - MINUTE,
    }


@pytest.mark.parametrize("enabled", [True, False])
def test_asking_for_the_state_the_alert_is_in_changes_nothing(app_database, as_student, enabled):
    """A second tap must not move the generation under an email being sent."""
    student = add_student(app_database)
    watch = add_watch(app_database, student, enabled=enabled, notify_generation=5, notify_claimed_at=NOW)
    before = watch_state(app_database, watch)

    assert set_alert(as_student(student), watch, enabled).status_code == 200
    assert watch_state(app_database, watch) == before


@pytest.mark.parametrize("email", [STAND_IN, None])
def test_an_account_without_a_real_address_cannot_switch_an_alert_on(app_database, as_student, email):
    student = add_student(app_database, email)
    watch = add_watch(app_database, student, enabled=False)
    before = watch_state(app_database, watch)

    response = set_alert(as_student(student), watch, True)

    assert response.status_code == 409
    assert response.json()["detail"]["error"] == "no_email_address"
    assert watch_state(app_database, watch) == before
    assert set_alert(as_student(student), watch, False).status_code == 200, "switching off always works"


@pytest.mark.parametrize(("term", "error"), [
    (FINISHED_TERM, "term_finished"),
    ("1999", "term_unknown"),
    (None, "term_unknown"),
])
def test_an_alert_in_a_finished_or_unknown_term_cannot_be_switched_on(app_database, as_student, term, error):
    student = add_student(app_database)
    watch = add_watch(app_database, student, enabled=False, term_code=term)

    response = set_alert(as_student(student), watch, True)

    assert (response.status_code, response.json()["detail"]["error"]) == (400, error)
    assert watch_state(app_database, watch)["notify_enabled"] is False


def test_another_students_watch_is_not_found(app_database, as_student):
    owner, other = add_student(app_database), add_student(app_database, "grace@uwaterloo.ca")
    watch = add_watch(app_database, owner, enabled=False)
    before = watch_state(app_database, watch)

    for enabled in (True, False):
        assert set_alert(as_student(other), watch, enabled).status_code == 404
    assert watch_state(app_database, watch) == before


# ── The routes with the poller ─────────────────────────────────────
def offer_open_seat(uw: FakeUw) -> None:
    uw.offer("CS", "341", ACTIVE_TERM, recorded_classes("1271_CS_341", {5607: (89, 90)}))


def test_each_new_arming_gets_its_own_email(app_database, as_student, uw, resend_api: FakeResend):
    student = add_student(app_database)
    watch = add_watch(app_database, student, enabled=False)
    offer_open_seat(uw)

    set_alert(as_student(student), watch, True)
    poll(app_database)
    set_alert(as_student(student), watch, True)
    poll(app_database, NOW + MINUTE)

    assert len(resend_api.delivered) == 2
    assert resend_api.keys == [f"watchlist-alert-{watch}-1", f"watchlist-alert-{watch}-3"]


def test_the_app_serves_this_toggle_with_the_new_poller(app_database, api_client, signed_in_user, uw,
                                                        resend_api: FakeResend):
    """main.app's toggle is this module's: each re-arming moves the generation, so each alert has a key of its own.
    main.py's old toggle kept the generation, which gave keys -0 and -1 here."""
    watch = add_watch(app_database, signed_in_user, enabled=False)
    offer_open_seat(uw)

    for moment in (NOW, NOW + MINUTE):
        assert api_client.post(f"/api/watchlist/{watch}/notify", json={"enabled": True}).status_code == 200
        poll(app_database, moment)

    assert len(resend_api.delivered) == 2
    assert resend_api.keys == [f"watchlist-alert-{watch}-1", f"watchlist-alert-{watch}-3"]


# ── The sample alert (development only) ────────────────────────────
def test_the_sample_alert_emails_only_the_caller_and_changes_nothing(app_database, as_student, resend_api: FakeResend):
    student, other = add_student(app_database), add_student(app_database, "grace@uwaterloo.ca")
    armed = add_watch(app_database, student)
    add_watch(app_database, student, section_id=5845, enabled=False)
    add_watch(app_database, other)
    before = watch_state(app_database, armed)

    response = as_student(student).post("/api/watchlist/test-notify")

    assert response.status_code == 200
    assert response.json() == {"sent": 1, "items": [{"watchlist_id": armed, "course_id": "CS 341", "section_id": 5607,
                                                     "success": True, "message": "sent"}]}
    [email] = resend_api.delivered
    assert email["to"] == [ADA] and email["subject"] == "[Test] Seat open in CS 341 (Winter 2027)"
    assert resend_api.keys == [None], "a sample is not an alert: it uses no alert's key"
    assert watch_state(app_database, armed) == before


def test_the_sample_alert_sends_nothing_to_an_account_without_a_real_address(app_database, as_student,
                                                                            resend_api: FakeResend):
    student = add_student(app_database, STAND_IN)
    add_watch(app_database, student)

    assert as_student(student).post("/api/watchlist/test-notify").json() == {"sent": 0, "items": []}
    assert resend_api.keys == []


def test_production_and_development_routes_are_separate_and_no_route_takes_an_email():
    def routes(router: Any) -> set[tuple[str, str]]:
        return {(method, route.path) for route in router.routes for method in route.methods}

    assert routes(watchlist_notify.router) == {("POST", "/api/watchlist/{item_id}/notify")}
    assert routes(watchlist_notify.dev_router) == {("POST", "/api/watchlist/test-notify")}
    assert not hasattr(email_service, "router"), "B-05: the open alert route is deleted, not only unmounted"
