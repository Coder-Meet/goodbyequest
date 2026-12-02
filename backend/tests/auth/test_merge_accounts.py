"""Joining a person's pre-Clerk account into the one they sign in with (B-04, decision D-64).

The rule is only ever run by hand, on the owner's go; here it runs on the
disposable PostgreSQL server against every table that belongs to an account.
"""

from types import SimpleNamespace

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from coursematch.api import deps
from coursematch.api.auth import MergeRefused, merge_accounts, user_columns
from tests.app_harness import add_user
from tests.auth.clerk_fake import FakeClerk

CLERK_ID = "user_2merge"
STAND_IN = f"{CLERK_ID}@clerk.dev"
REAL = "person@uwaterloo.ca"

# What every table that points at app_users holds for one account, as the
# INSERTs below make it. A new such table fails the first test until it is added
# here, and someone has decided how two accounts' rows in it are joined.
OWNED_ROWS = {
    "user_schedules.user_id": "INSERT INTO user_schedules (user_id, name, term) VALUES (:u, 'Plan A', '1271')",
    "user_watchlist.user_id": "INSERT INTO user_watchlist (user_id, section_id, course_id, term_code, notify_enabled)"
                              " VALUES (:u, 5000 + :u, 'CS 341', '1271', TRUE)",
    "chat_threads.user_id": "INSERT INTO chat_threads (user_id, title) VALUES (:u, 'Electives')",
    "chat_uploads.user_id": "INSERT INTO chat_uploads (user_id, filename, media_type, size_bytes, expires_at)"
                            " VALUES (:u, 'audit.pdf', 'application/pdf', 10, now() + interval '1 day')",
    "user_ai_usage.user_id": "INSERT INTO user_ai_usage (user_id, model, input_tokens) VALUES (:u, 'test-model', 7)",
}


def run(engine: Engine, sql: str, **params: object) -> list[tuple]:
    with engine.begin() as conn:
        result = conn.execute(text(sql), params)
        return [tuple(row) for row in result] if result.returns_rows else []


def owners(engine: Engine) -> dict[str, list[int]]:
    """The account id of every row, per table that belongs to an account."""
    return {
        name: [row[0] for row in run(engine, f"SELECT {column} FROM {table} ORDER BY id")]
        for name in OWNED_ROWS
        for table, column in [name.split(".")]
    }


def user_row(engine: Engine, user_id: int) -> tuple | None:
    rows = run(engine, "SELECT clerk_id, email, name, program, year, selected_term FROM app_users WHERE id = :id",
               id=user_id)
    return rows[0] if rows else None


@pytest.fixture
def pair(db_engine: Engine) -> tuple[int, int]:
    """(signed-in account with a stand-in address, pre-Clerk account with the real one), each with a row everywhere."""
    signed_in = add_user(db_engine, clerk_id=CLERK_ID, email=STAND_IN)
    legacy = add_user(db_engine, clerk_id=None, email=REAL, name="Old Name")
    run(db_engine, "UPDATE app_users SET program = 'Mathematics', year = 2 WHERE id = :id", id=legacy)
    run(db_engine, "UPDATE app_users SET year = 4 WHERE id = :id", id=signed_in)
    for insert in OWNED_ROWS.values():
        run(db_engine, insert, u=signed_in)
        run(db_engine, insert, u=legacy)
    return signed_in, legacy


def merge(engine: Engine, **ids: int):
    with Session(engine) as db:
        report = merge_accounts(db, **ids)
        db.commit()
    return report


def test_every_row_of_the_old_account_moves_to_the_one_the_person_signs_in_with(db_engine, pair):
    signed_in, legacy = pair
    assert {f"{column.table.name}.{column.name}" for column in user_columns()} == set(OWNED_ROWS)

    report = merge(db_engine, signed_in_id=signed_in, legacy_id=legacy)

    assert owners(db_engine) == {name: [signed_in, signed_in] for name in OWNED_ROWS}
    assert report.moved == dict.fromkeys(OWNED_ROWS, 1)
    assert user_row(db_engine, legacy) is None
    # The address and the fields the signed-in account lacked come over; its own year stays.
    assert user_row(db_engine, signed_in) == (CLERK_ID, REAL, "Old Name", "Mathematics", 4, None)
    assert (report.email, report.profile_fields_taken, report.watches_dropped) == (REAL, ("name", "program"), 0)


def test_what_hangs_off_the_moved_rows_comes_with_them(db_engine, pair):
    signed_in, legacy = pair
    schedule = run(db_engine, "SELECT id FROM user_schedules WHERE user_id = :u", u=legacy)[0][0]
    thread = run(db_engine, "SELECT id FROM chat_threads WHERE user_id = :u", u=legacy)[0][0]
    run(db_engine, "INSERT INTO user_schedule_courses (schedule_id, section_id, course_id) VALUES (:s, 6195, 'CS 341')",
        s=schedule)
    run(db_engine, "INSERT INTO chat_messages (thread_id, role, content) VALUES (:t, 'user', 'hello')", t=thread)

    merge(db_engine, signed_in_id=signed_in, legacy_id=legacy)

    assert run(db_engine, "SELECT s.user_id FROM user_schedule_courses c JOIN user_schedules s ON s.id = c.schedule_id") \
        == [(signed_in,)]
    assert run(db_engine, "SELECT t.user_id FROM chat_messages m JOIN chat_threads t ON t.id = m.thread_id") \
        == [(signed_in,)]


@pytest.mark.parametrize(("mine_on", "theirs_on", "kept"), [
    (True, False, "mine"),
    (False, True, "theirs"),
    (True, True, "mine"),
    (False, False, "mine"),
])
def test_a_watch_both_accounts_have_is_kept_once_as_the_copy_whose_alert_is_on(db_engine, mine_on, theirs_on, kept):
    signed_in = add_user(db_engine, clerk_id=CLERK_ID, email=STAND_IN)
    legacy = add_user(db_engine, clerk_id=None, email=REAL)
    watch = ("INSERT INTO user_watchlist (user_id, section_id, course_id, term_code, notify_enabled, last_error)"
             " VALUES (:u, 6195, :course, '1271', :on, :tag)")
    for course in ("CS 341", None):  # a NULL course_id is the same watch too
        run(db_engine, watch, u=signed_in, course=course, on=mine_on, tag="mine")
        run(db_engine, watch, u=legacy, course=course, on=theirs_on, tag="theirs")

    report = merge(db_engine, signed_in_id=signed_in, legacy_id=legacy)

    rows = run(db_engine, "SELECT user_id, notify_enabled, last_error FROM user_watchlist ORDER BY course_id")
    on = mine_on if kept == "mine" else theirs_on
    assert rows == [(signed_in, on, kept), (signed_in, on, kept)]
    assert report.watches_dropped == 2


def test_different_watches_of_the_two_accounts_are_all_kept(db_engine):
    signed_in = add_user(db_engine, clerk_id=CLERK_ID, email=STAND_IN)
    legacy = add_user(db_engine, clerk_id=None, email=REAL)
    watch = "INSERT INTO user_watchlist (user_id, section_id, course_id, term_code) VALUES (:u, :s, 'CS 341', :t)"
    run(db_engine, watch, u=signed_in, s=6195, t="1271")
    run(db_engine, watch, u=legacy, s=6195, t="1261")  # same class number, another term
    run(db_engine, watch, u=legacy, s=6196, t="1271")

    assert merge(db_engine, signed_in_id=signed_in, legacy_id=legacy).watches_dropped == 0
    assert run(db_engine, "SELECT user_id, section_id, term_code FROM user_watchlist ORDER BY id") == [
        (signed_in, 6195, "1271"), (signed_in, 6195, "1261"), (signed_in, 6196, "1271"),
    ]


@pytest.mark.parametrize(("change", "ids", "reason"), [
    ("", {"signed_in_id": "S", "legacy_id": "S"}, "is one account"),
    ("", {"signed_in_id": "S", "legacy_id": 999_999}, "no account 999999"),
    ("UPDATE app_users SET clerk_id = NULL WHERE id = :s", {}, "has no Clerk sign-in"),
    ("UPDATE app_users SET email = 'real@uwaterloo.ca' WHERE id = :s", {}, "already has a real address"),
    ("UPDATE app_users SET clerk_id = 'user_other' WHERE id = :l", {}, "has a Clerk sign-in of its own"),
    ("UPDATE app_users SET email = 'user_old@clerk.dev' WHERE id = :l", {}, "has no real address"),
    ("UPDATE app_users SET email = NULL WHERE id = :l", {}, "has no real address"),
    ("", {"signed_in_id": "L", "legacy_id": "S"}, "has no Clerk sign-in"),  # the ids the wrong way round
])
def test_any_other_pair_is_refused_and_nothing_changes(db_engine, pair, change, ids, reason):
    signed_in, legacy = pair
    if change:
        run(db_engine, change, s=signed_in, l=legacy)
    named = {"S": signed_in, "L": legacy}
    arguments = {"signed_in_id": signed_in, "legacy_id": legacy,
                 **{key: named.get(value, value) for key, value in ids.items()}}
    before = (owners(db_engine), user_row(db_engine, signed_in), user_row(db_engine, legacy))

    with Session(db_engine) as db, pytest.raises(MergeRefused, match=reason):
        merge_accounts(db, **arguments)
    assert (owners(db_engine), user_row(db_engine, signed_in), user_row(db_engine, legacy)) == before


def test_a_table_the_models_do_not_know_that_belongs_to_accounts_stops_the_merge(db_engine, pair):
    """Deleting the old account would cascade to its rows there; refusing loses nothing."""
    signed_in, legacy = pair
    run(db_engine, "CREATE TABLE saved_notes (id serial PRIMARY KEY,"
                   " owner_id integer REFERENCES app_users (id) ON DELETE CASCADE)")
    run(db_engine, "INSERT INTO saved_notes (owner_id) VALUES (:l)", l=legacy)
    before = (owners(db_engine), user_row(db_engine, signed_in), user_row(db_engine, legacy))

    with Session(db_engine) as db, pytest.raises(MergeRefused, match=r"saved_notes\.owner_id"):
        merge_accounts(db, signed_in_id=signed_in, legacy_id=legacy)
    assert (owners(db_engine), user_row(db_engine, signed_in), user_row(db_engine, legacy)) == before
    assert run(db_engine, "SELECT owner_id FROM saved_notes") == [(legacy,)]


def test_a_merge_that_is_rolled_back_reports_what_it_would_do_and_changes_nothing(db_engine, pair):
    signed_in, legacy = pair
    before = (owners(db_engine), user_row(db_engine, signed_in), user_row(db_engine, legacy))
    with Session(db_engine) as db:
        report = merge_accounts(db, signed_in_id=signed_in, legacy_id=legacy)
        db.rollback()
    assert report.moved == dict.fromkeys(OWNED_ROWS, 1)
    assert (owners(db_engine), user_row(db_engine, signed_in), user_row(db_engine, legacy)) == before


def test_after_the_merge_the_person_signs_in_to_one_account_with_the_real_address(db_engine, pair, clerk: FakeClerk):
    signed_in, legacy = pair

    def sign_in() -> tuple[int, str]:
        with Session(db_engine) as db:
            user = deps.get_current_user(SimpleNamespace(credentials=clerk.token(CLERK_ID, email=REAL)), db)
            return user.id, user.email

    assert sign_in() == (signed_in, STAND_IN), "the address is held by the old account until the merge"
    merge(db_engine, signed_in_id=signed_in, legacy_id=legacy)
    assert sign_in() == (signed_in, REAL)
    assert len(run(db_engine, "SELECT id FROM app_users")) == 1
