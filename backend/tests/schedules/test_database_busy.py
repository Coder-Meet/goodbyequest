"""A database that gives up on a lock or a statement answers 503 and writes nothing (WP-12's SET LOCAL timeouts)."""

from collections.abc import Iterator
from typing import Annotated

import pytest
from fastapi import APIRouter, Depends, FastAPI
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient
from psycopg2 import errors as pg_errors
from sqlalchemy import Engine, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from coursematch.api import schedules
from tests.app_harness import add_user, redirect_app_database
from tests.schedules.seed import (
    add_course,
    add_schedule,
    add_schedule_row,
    add_section,
    schedule_rows,
)


# ── The route class, with the database's errors stood in for ───────
def client_raising(error: Exception) -> TestClient:
    router = APIRouter(route_class=schedules._DatabaseBusyRoute)

    @router.get("/busy")
    def busy() -> dict:
        raise error

    app = FastAPI()
    app.include_router(router)
    return TestClient(app, raise_server_exceptions=False)


@pytest.mark.parametrize("gave_up", [pg_errors.LockNotAvailable, pg_errors.QueryCanceled])
def test_a_lock_or_statement_timeout_answers_503_with_retry_after(gave_up):
    response = client_raising(OperationalError("UPDATE ...", {}, gave_up())).get("/busy")
    assert response.status_code == 503
    assert response.headers["Retry-After"] == str(schedules.RETRY_AFTER_SECONDS)
    assert response.json() == {"detail": schedules.DATABASE_BUSY_DETAIL}


@pytest.mark.parametrize("error", [
    OperationalError("SELECT ...", {}, pg_errors.UndefinedTable()),  # a bug, not a busy database
    RuntimeError("something else"),
])
def test_any_other_failure_is_still_a_server_error(error):
    assert client_raising(error).get("/busy").status_code == 500


def test_every_route_of_this_module_answers_503_on_a_busy_database():
    import main

    ours = [route for route in main.app.routes
            if isinstance(route, APIRoute) and route.endpoint.__module__ == schedules.__name__]
    assert len(ours) == len(schedules.schedule_router.routes) + len(schedules.watchlist_router.routes) == 15
    assert all(isinstance(route, schedules._DatabaseBusyRoute) for route in ours)


# ── A real lock on the disposable database ─────────────────────────
@pytest.fixture
def impatient_api(database_url: str) -> Iterator[tuple[TestClient, Engine, int]]:
    """The app on the test database with a 200 ms lock timeout, signed in as a student."""
    import main
    from coursematch.api.deps import get_current_user, get_db
    from coursematch.database.connection import DatabaseTimeouts, build_engine
    from coursematch.database.models import AppUser

    engine = build_engine(database_url, timeouts=DatabaseTimeouts(statement_ms=15_000, lock_ms=200))
    restore = redirect_app_database(engine)
    user_id = add_user(engine, clerk_id="user_test_student", email="student@example.com")

    def signed_in(db: Annotated[Session, Depends(get_db)]) -> AppUser | None:
        return db.get(AppUser, user_id)

    main.app.dependency_overrides[get_current_user] = signed_in
    try:
        yield TestClient(main.app), engine, user_id
    finally:
        main.app.dependency_overrides.clear()
        restore()
        engine.dispose()


def test_an_add_that_waits_on_a_lock_answers_503_and_adds_nothing(impatient_api):
    client, engine, user_id = impatient_api
    add_course(engine, "CS 135")
    add_section(engine, "CS 135", 5757, "LEC 001", days="TTh", start="11:30", end="12:50")
    schedule_id = add_schedule(engine, user_id)

    with engine.connect() as holder:  # another transaction holds the table while the add runs
        holder.execute(text("LOCK TABLE user_schedule_courses IN ACCESS EXCLUSIVE MODE"))
        response = client.post(f"/api/schedules/{schedule_id}/courses", json={"section_id": 5757, "course_id": "CS 135"})
        holder.rollback()

    assert response.status_code == 503
    assert response.headers["Retry-After"] == str(schedules.RETRY_AFTER_SECONDS)
    assert response.json()["detail"]["error"] == "database_busy"
    assert schedule_rows(engine, schedule_id) == []
    retried = client.post(f"/api/schedules/{schedule_id}/courses", json={"section_id": 5757, "course_id": "CS 135"})
    assert retried.status_code == 200 and [row[0] for row in schedule_rows(engine, schedule_id)] == [5757]


def test_apply_changes_that_wait_on_a_lock_answer_503_and_write_nothing(impatient_api):
    """Each change would wait out the lock timeout in turn; the request gives up at the first instead."""
    client, engine, user_id = impatient_api
    add_course(engine, "CS 135")
    add_section(engine, "CS 135", 5757, "LEC 001", days="TTh", start="11:30", end="12:50")
    add_section(engine, "CS 135", 5759, "LEC 002", days="MWF", start="09:30", end="10:20")
    schedule_id = add_schedule(engine, user_id)
    add_schedule_row(engine, schedule_id, 5757, "CS 135", code="LEC 001")
    swap = {"action": "swap", "course_id": "CS 135", "section_id": 5759, "old_section_id": 5757}

    with engine.connect() as holder:  # reads go on; every write to the table waits
        holder.execute(text("LOCK TABLE user_schedule_courses IN EXCLUSIVE MODE"))
        response = client.post(f"/api/schedules/{schedule_id}/apply-changes", json={"changes": [swap]})
        holder.rollback()

    assert response.status_code == 503 and response.json()["detail"]["error"] == "database_busy"
    assert response.headers["Retry-After"] == str(schedules.RETRY_AFTER_SECONDS)
    assert [row[0] for row in schedule_rows(engine, schedule_id)] == [5757]
