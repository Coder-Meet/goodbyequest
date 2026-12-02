"""A signed-in Clerk user's account: made once, never with someone else's row, healed when the address arrives.

B-04 (provisioning half), B-50 and the database half of B-29. The requests go
through the real `get_current_user` with tokens signed here; the accounts live
on the disposable PostgreSQL server.
"""

import logging
import threading
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import Engine, create_engine, text
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import QueuePool

from coursematch.api import deps
from coursematch.database.connection import DatabaseTimeouts, build_engine
from tests.app_harness import add_user
from tests.auth.clerk_fake import FakeClerk

CLERK_ID = "user_2newStudent"
STAND_IN = f"{CLERK_ID}@clerk.dev"


def accounts(engine: Engine) -> list[tuple[int, str | None, str | None, str | None]]:
    with engine.connect() as conn:
        return [tuple(row) for row in conn.execute(text("SELECT id, clerk_id, email, name FROM app_users ORDER BY id"))]


def sign_in(engine: Engine, clerk: FakeClerk, sub: str = CLERK_ID, **claims: object) -> int:
    """One request's `get_current_user` with a token for `sub`, in its own session; returns the account id."""
    with Session(engine) as db:
        return deps.get_current_user(SimpleNamespace(credentials=clerk.token(sub, **claims)), db).id


# ── Through the API ────────────────────────────────────────────────
def test_the_first_request_creates_the_account_from_the_token(api_client, app_database, bearer):
    answer = api_client.get("/api/auth/profile", headers=bearer(CLERK_ID, email="new@uwaterloo.ca", name="New Student"))
    assert answer.status_code == 200
    profile = answer.json()
    assert (profile["clerk_id"], profile["email"], profile["name"]) == (CLERK_ID, "new@uwaterloo.ca", "New Student")
    assert accounts(app_database) == [(profile["user_id"], CLERK_ID, "new@uwaterloo.ca", "New Student")]

    again = api_client.get("/api/auth/profile", headers=bearer(CLERK_ID, email="new@uwaterloo.ca"))
    assert again.json()["user_id"] == profile["user_id"]
    assert len(accounts(app_database)) == 1


def test_an_account_shows_no_address_until_a_token_brings_one(api_client, app_database, bearer):
    first = api_client.get("/api/auth/profile", headers=bearer(CLERK_ID))
    assert first.json()["email"] is None, "the profile never shows the stand-in as an address"

    healed = api_client.get("/api/auth/profile", headers=bearer(CLERK_ID, email="later@uwaterloo.ca"))
    assert (healed.json()["user_id"], healed.json()["email"]) == (first.json()["user_id"], "later@uwaterloo.ca")
    assert accounts(app_database)[0][2] == "later@uwaterloo.ca"


def test_a_long_name_from_the_token_is_cut_to_what_the_alert_email_takes(api_client, bearer):
    profile = api_client.get("/api/auth/profile", headers=bearer(first_name="A" * 80, last_name="B" * 80)).json()
    assert profile["name"] == ("A" * 80 + " " + "B" * 80)[:deps.NAME_MAX_LENGTH]


# ── Pre-Clerk rows and other people's rows ─────────────────────────
def test_a_pre_clerk_account_is_given_to_the_clerk_user_with_its_address_whatever_the_case(db_engine, clerk):
    legacy = add_user(db_engine, clerk_id=None, email="Old.Student@UWaterloo.ca", name="Old Name")
    assert sign_in(db_engine, clerk, email="old.student@uwaterloo.ca", name="Token Name") == legacy
    assert accounts(db_engine) == [(legacy, CLERK_ID, "Old.Student@UWaterloo.ca", "Old Name")]


def test_an_account_another_clerk_user_signs_in_to_is_never_taken_over(db_engine, clerk, caplog):
    theirs = add_user(db_engine, clerk_id="user_someoneElse", email="shared@uwaterloo.ca")
    with caplog.at_level(logging.WARNING, logger="coursematch.api.deps"):
        mine = sign_in(db_engine, clerk, email="shared@uwaterloo.ca")
    assert mine != theirs
    assert accounts(db_engine) == [(theirs, "user_someoneElse", "shared@uwaterloo.ca", None), (mine, CLERK_ID, STAND_IN, None)]
    assert f"belongs to user {theirs}" in caplog.text


def test_a_stand_in_address_is_replaced_but_never_with_one_another_account_holds(db_engine, clerk, caplog):
    legacy = add_user(db_engine, clerk_id=None, email="taken@uwaterloo.ca")
    mine = add_user(db_engine, clerk_id=CLERK_ID, email=STAND_IN)
    with caplog.at_level(logging.WARNING, logger="coursematch.api.deps"):
        assert sign_in(db_engine, clerk, email="taken@uwaterloo.ca") == mine
    assert accounts(db_engine)[1] == (mine, CLERK_ID, STAND_IN, None)
    assert f"merge_accounts(signed_in_id={mine}, legacy_id={legacy})" in caplog.text
    assert "taken@uwaterloo.ca" not in caplog.text, "the log names accounts by id, not by address"

    assert sign_in(db_engine, clerk, email="mine@uwaterloo.ca") == mine
    assert accounts(db_engine)[1] == (mine, CLERK_ID, "mine@uwaterloo.ca", None)


def test_an_address_another_account_takes_while_the_request_heals_is_left_to_it(db_engine, clerk, monkeypatch):
    mine = add_user(db_engine, clerk_id=CLERK_ID, email=STAND_IN)
    other: list[int] = []

    def nobody_holds_it_yet(db: Session, email: str, *, other_than: int | None = None) -> None:
        other.append(add_user(db_engine, clerk_id=None, email=email))  # committed by someone else, just after the check

    monkeypatch.setattr(deps, "_holder_of", nobody_holds_it_yet)
    assert sign_in(db_engine, clerk, email="contested@uwaterloo.ca") == mine
    assert accounts(db_engine) == [(mine, CLERK_ID, STAND_IN, None), (other[0], None, "contested@uwaterloo.ca", None)]


# ── Parallel first requests (B-50) ─────────────────────────────────
@pytest.fixture
def first_lookups_race(monkeypatch) -> Callable[[int], None]:
    """Hold each of `parties` requests after its first account lookup until all have looked (and missed)."""

    def arm(parties: int) -> None:
        barrier = threading.Barrier(parties, timeout=10)
        looked = threading.local()
        lookup = deps._by_clerk_id

        def racing_lookup(db: Session, clerk_id: str):
            found = lookup(db, clerk_id)
            if not getattr(looked, "once", False):
                looked.once = True
                barrier.wait()
            return found

        monkeypatch.setattr(deps, "_by_clerk_id", racing_lookup)

    return arm


def in_parallel(count: int, request: Callable[[], object]) -> list[object]:
    """`request` run by `count` threads at once; their results, in order (an exception is raised here)."""
    with ThreadPoolExecutor(max_workers=count) as pool:
        futures = [pool.submit(request) for _ in range(count)]
    return [future.result() for future in futures]


def test_two_first_requests_that_both_miss_the_lookup_make_one_account(db_engine, clerk, first_lookups_race):
    first_lookups_race(2)
    results = in_parallel(2, lambda: sign_in(db_engine, clerk, email="new@uwaterloo.ca"))
    assert results[0] == results[1]
    assert accounts(db_engine) == [(results[0], CLERK_ID, "new@uwaterloo.ca", None)]


def test_two_first_requests_without_an_address_make_one_account(db_engine, clerk, first_lookups_race):
    first_lookups_race(2)
    results = in_parallel(2, lambda: sign_in(db_engine, clerk))
    assert results[0] == results[1]
    assert accounts(db_engine) == [(results[0], CLERK_ID, STAND_IN, None)]


def test_two_first_requests_link_one_pre_clerk_account(db_engine, clerk, first_lookups_race, caplog):
    legacy = add_user(db_engine, clerk_id=None, email="old@uwaterloo.ca")
    first_lookups_race(2)
    with caplog.at_level(logging.WARNING, logger="coursematch.api.deps"):
        results = in_parallel(2, lambda: sign_in(db_engine, clerk, email="old@uwaterloo.ca"))
    assert results == [legacy, legacy]
    assert accounts(db_engine) == [(legacy, CLERK_ID, "old@uwaterloo.ca", None)]
    assert not [record for record in caplog.records if record.name == "coursematch.api.deps"], (
        "the same person's two requests are not reported as a conflict")


def test_a_burst_of_first_requests_makes_one_account(db_engine, clerk):
    results = in_parallel(8, lambda: sign_in(db_engine, clerk, email="burst@uwaterloo.ca"))
    assert len(set(results)) == 1
    assert len(accounts(db_engine)) == 1


# ── The database not answering (B-29) ──────────────────────────────
def unavailable(engine: Engine, clerk: FakeClerk, **claims: object) -> HTTPException:
    with pytest.raises(HTTPException) as caught, Session(engine) as db:
        deps.get_current_user(SimpleNamespace(credentials=clerk.token(CLERK_ID, **claims)), db)
    return caught.value


def test_a_database_that_refuses_connections_is_503_not_500(clerk):
    closed = create_engine("postgresql://nobody:nothing@127.0.0.1:9/none", connect_args={"connect_timeout": 2})
    answer = unavailable(closed, clerk)
    assert answer.status_code == 503 and answer.headers["Retry-After"] == "5"


def test_a_full_connection_pool_is_503_not_500(clerk, tmp_path):
    pool = create_engine(f"sqlite:///{tmp_path / 'pool.db'}", poolclass=QueuePool, pool_size=1, max_overflow=0,
                         pool_timeout=0.1)
    with pool.connect():
        assert unavailable(pool, clerk).status_code == 503


def test_an_account_row_locked_past_the_lock_timeout_is_503(database_url, clerk):
    engine = build_engine(database_url, timeouts=DatabaseTimeouts(statement_ms=5_000, lock_ms=200))
    try:
        add_user(engine, clerk_id=CLERK_ID, email=STAND_IN)
        with engine.connect() as holder:
            holder.execute(text("SELECT id FROM app_users WHERE clerk_id = :c FOR UPDATE"), {"c": CLERK_ID})
            answer = unavailable(engine, clerk, email="now@uwaterloo.ca")
            holder.rollback()
        assert answer.status_code == 503
        assert accounts(engine)[0][2] == STAND_IN
    finally:
        engine.dispose()


def test_one_session_per_request_is_left_usable_after_a_lost_race(db_engine, clerk, first_lookups_race):
    """The loser of a race goes on to serve its request in the same session."""
    first_lookups_race(2)
    sessions = sessionmaker(bind=db_engine)

    def request() -> int:
        with sessions() as db:
            user = deps.get_current_user(SimpleNamespace(credentials=clerk.token(CLERK_ID)), db)
            return db.execute(text("SELECT count(*) FROM app_users WHERE id = :id"), {"id": user.id}).scalar_one()

    assert in_parallel(2, request) == [1, 1]
