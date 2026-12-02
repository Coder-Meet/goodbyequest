"""The profile routes: fields are validated, and only a term students can plan in is saved (B-25, profile part).

On the disposable PostgreSQL server, whose supported_terms is the baseline's:
1271 active and the default; 1275, 1265 and 1261 inactive.
"""

from collections.abc import Iterator

import pytest
from sqlalchemy import Engine, text

from coursematch.domain.terms import clear_term_cache


@pytest.fixture(autouse=True)
def fresh_terms() -> Iterator[None]:
    """The term cache is per process: read this test's database, and leave nothing for the next test."""
    clear_term_cache()
    yield
    clear_term_cache()


def stored(engine: Engine, user_id: int) -> dict[str, object]:
    with engine.connect() as conn:
        return dict(conn.execute(
            text("SELECT email, name, program, year, selected_term, subscription_tier FROM app_users WHERE id = :id"),
            {"id": user_id},
        ).mappings().one())


def test_the_profile_shows_what_the_account_holds(api_client, signed_in_user):
    assert api_client.get("/api/auth/profile").json() == {
        "user_id": signed_in_user, "clerk_id": "user_test_student", "email": "student@example.com",
        "name": "Test Student", "avatar_url": None, "program": None, "year": None,
        "subscription_tier": "free", "selected_term": None,
    }


def test_an_update_changes_the_fields_sent_and_keeps_the_rest(api_client, app_database, signed_in_user):
    answer = api_client.put("/api/auth/profile", json={"program": "  Computer Science  ", "year": 3})
    assert answer.status_code == 200
    assert (answer.json()["program"], answer.json()["year"], answer.json()["name"]) == ("Computer Science", 3, "Test Student")

    api_client.put("/api/auth/profile", json={"name": None, "program": None, "selected_term": "1271"})
    assert stored(app_database, signed_in_user) == {
        "email": "student@example.com", "name": "Test Student", "program": "Computer Science", "year": 3,
        "selected_term": "1271", "subscription_tier": "free",
    }


@pytest.mark.parametrize("body", [
    pytest.param({"name": "x" * 101}, id="a name longer than the alert email takes"),
    pytest.param({"name": "   "}, id="a blank name"),
    pytest.param({"program": "p" * 201}, id="a program longer than its column"),
    pytest.param({"program": ""}, id="an empty program"),
    pytest.param({"year": 0}, id="year 0"),
    pytest.param({"year": 11}, id="year 11"),
    pytest.param({"year": 2_147_483_648}, id="a year past the integer column"),
    pytest.param({"year": "third"}, id="a year that is not a number"),
    pytest.param({"selected_term": "1271" * 3}, id="a term longer than its column"),
])
def test_a_field_out_of_bounds_is_422_and_changes_nothing(api_client, app_database, signed_in_user, body):
    before = stored(app_database, signed_in_user)
    assert api_client.put("/api/auth/profile", json={"program": "Kept out", **body}).status_code == 422
    assert stored(app_database, signed_in_user) == before


@pytest.mark.parametrize("term", ["1261", "1265", "1275", "1999", "2027", "W27", ""])
def test_a_term_students_cannot_plan_in_is_400_and_changes_nothing(api_client, app_database, signed_in_user, term):
    before = stored(app_database, signed_in_user)
    answer = api_client.put("/api/auth/profile", json={"name": "Not Saved", "selected_term": term})
    assert answer.status_code == 400
    assert answer.json() == {"detail": f"Term '{term}' is not available"}
    assert stored(app_database, signed_in_user) == before


def test_an_active_term_is_saved_as_its_code(api_client, app_database, signed_in_user):
    assert api_client.put("/api/auth/profile", json={"selected_term": " 1271 "}).json()["selected_term"] == "1271"
    assert stored(app_database, signed_in_user)["selected_term"] == "1271"


def test_a_stand_in_address_is_shown_as_no_address(api_client, app_database, signed_in_user):
    with app_database.begin() as conn:
        conn.execute(text("UPDATE app_users SET email = 'user_test_student@clerk.dev' WHERE id = :id"),
                     {"id": signed_in_user})
    assert api_client.get("/api/auth/profile").json()["email"] is None


def test_an_account_without_a_tier_reads_as_free(api_client, app_database, signed_in_user):
    with app_database.begin() as conn:
        conn.execute(text("UPDATE app_users SET subscription_tier = NULL, email = NULL WHERE id = :id"),
                     {"id": signed_in_user})
    profile = api_client.get("/api/auth/profile").json()
    assert (profile["subscription_tier"], profile["email"]) == ("free", None)
