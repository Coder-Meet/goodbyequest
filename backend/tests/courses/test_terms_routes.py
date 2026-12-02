"""GET /api/terms and POST /api/terms/select: only active terms, and a current term that is always one of them (B-25).

The migrated database holds production's supported_terms: 1271 active and the
default, 1275, 1265 and 1261 inactive.
"""

import pytest
from fastapi import HTTPException
from sqlalchemy import text
from sqlalchemy.exc import OperationalError

from coursematch.api import terms
from coursematch.database.models import AppUser
from tests.app_harness import add_user
from tests.courses.course_data import OLD_TERM, TERM, UNKNOWN_TERM

NEXT_TERM = "1275"  # inactive in the seed; tests that need a second active term switch it on
STUDENT_TOKEN = "token-of-the-student"


def activate(engine, term_code: str) -> None:
    with engine.begin() as conn:
        conn.execute(text("UPDATE supported_terms SET is_active = TRUE WHERE term_code = :tc"), {"tc": term_code})


def saved_term(engine, user_id: int) -> str | None:
    with engine.connect() as conn:
        return conn.execute(text("SELECT selected_term FROM app_users WHERE id = :id"), {"id": user_id}).scalar_one()


@pytest.fixture
def student(app_database, monkeypatch) -> int:
    """A user whom GET /api/terms recognises by STUDENT_TOKEN; any other token is rejected as Clerk would."""
    user_id = add_user(app_database, clerk_id="user_terms", email="terms@example.com")

    def current_user(creds, db):
        if creds.credentials != STUDENT_TOKEN:
            raise HTTPException(status_code=401, detail="Invalid token")
        return db.get(AppUser, user_id)

    monkeypatch.setattr(terms, "get_current_user", current_user)
    return user_id


def save(engine, user_id: int, term_code: str) -> None:
    with engine.begin() as conn:
        conn.execute(text("UPDATE app_users SET selected_term = :tc WHERE id = :id"), {"tc": term_code, "id": user_id})


def terms_for(client, token: str | None = None) -> dict:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    response = client.get("/api/terms", headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


# ── GET /api/terms ─────────────────────────────────────────────────

def test_signed_out_the_list_holds_the_active_terms_only_and_the_default_is_current(api_client, app_database):
    body = terms_for(api_client)

    assert body == {
        "terms": [{"term_code": TERM, "label": "Winter 2027", "is_default": True, "is_active": True}],
        "current_term": TERM,
    }


def test_a_saved_term_that_is_active_is_the_current_term(api_client, app_database, student):
    activate(app_database, NEXT_TERM)
    save(app_database, student, NEXT_TERM)

    body = terms_for(api_client, STUDENT_TOKEN)

    assert [term["term_code"] for term in body["terms"]] == [TERM, NEXT_TERM]  # sort_order
    assert body["current_term"] == NEXT_TERM


@pytest.mark.parametrize("saved", [OLD_TERM, UNKNOWN_TERM, "Spring26", None])
def test_a_saved_term_that_is_not_active_gives_way_to_the_default(api_client, app_database, student, saved):
    """Four users were pinned to finished terms, and the app opened on them."""
    save(app_database, student, saved)

    assert terms_for(api_client, STUDENT_TOKEN)["current_term"] == TERM


def test_a_token_that_cannot_be_checked_still_gets_the_list_for_the_default_term(api_client, app_database, student):
    save(app_database, student, NEXT_TERM)
    activate(app_database, NEXT_TERM)

    assert terms_for(api_client, "expired-or-forged")["current_term"] == TERM


def test_a_user_lookup_that_fails_in_the_database_still_gets_the_list_for_the_default_term(
        api_client, app_database, monkeypatch):
    def lookup_fails(creds, db):
        raise OperationalError("SELECT ... FROM app_users", {}, Exception("canceling statement due to lock timeout"))

    monkeypatch.setattr(terms, "get_current_user", lookup_fails)

    assert terms_for(api_client, STUDENT_TOKEN)["current_term"] == TERM


def test_without_a_default_term_the_list_answers_503(api_client, app_database):
    with app_database.begin() as conn:
        conn.execute(text("UPDATE supported_terms SET is_default = FALSE"))

    response = api_client.get("/api/terms")

    assert response.status_code == 503


def test_the_active_terms_chat_and_the_schedule_assistant_read_follow_supported_terms(app_database):
    activate(app_database, NEXT_TERM)

    assert [(info.term_code, info.label, info.is_default, info.is_active) for info in terms._get_active_terms()] == [
        (TERM, "Winter 2027", True, True), (NEXT_TERM, "Spring 2027", False, True),
    ]


# ── POST /api/terms/select ─────────────────────────────────────────

def test_selecting_an_active_term_saves_it(api_client, app_database, signed_in_user):
    activate(app_database, NEXT_TERM)

    response = api_client.post("/api/terms/select", json={"term_code": f" {NEXT_TERM} "})

    assert response.status_code == 200
    assert response.json()["current_term"] == NEXT_TERM
    assert saved_term(app_database, signed_in_user) == NEXT_TERM


@pytest.mark.parametrize("code", [OLD_TERM, UNKNOWN_TERM, "abcd", "", "1271' OR '1'='1"])
def test_selecting_a_term_that_is_not_active_is_a_400_and_saves_nothing(api_client, app_database, signed_in_user,
                                                                        code):
    save(app_database, signed_in_user, TERM)

    response = api_client.post("/api/terms/select", json={"term_code": code})

    assert response.status_code == 400
    assert response.json()["detail"].endswith("is not available")
    assert saved_term(app_database, signed_in_user) == TERM


def test_selecting_a_term_needs_a_signed_in_user(api_client, app_database):
    assert api_client.post("/api/terms/select", json={"term_code": TERM}).status_code == 401
