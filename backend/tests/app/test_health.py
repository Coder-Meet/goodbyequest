"""/livez, /readyz and /health: readiness can fail, and no health check holds the event loop (B-19, B-30).

The app's database in tests is a closed port on this machine (tests/offline.py), so the tests
without the disposable database see it unreachable; the ones marked db get a fresh database at the
newest migration through the `app_database` fixture.
"""

import asyncio
import threading

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

import main
from coursematch.api import chat
from coursematch.database import connection
from coursematch.database.connection import SCHEMA_REVISION, SchemaState
from tests.app.support import production_settings

FAKE_KEYS = 3  # tests/offline.py loads three fake UW keys
WAIT = 10.0  # bounds a wait that should end at once, so a broken test fails instead of hanging


def readyz(**settings: object) -> tuple[int, dict]:
    response = TestClient(main.create_app(production_settings(**settings))).get("/readyz")
    assert response.headers["cache-control"] == "no-store"
    return response.status_code, response.json()


# ── /livez ─────────────────────────────────────────────────────────
def test_livez_answers_while_nothing_else_works(no_agent):
    response = TestClient(main.create_app(production_settings())).get("/livez")
    assert (response.status_code, response.json()) == (200, {"status": "ok"})
    assert response.headers["cache-control"] == "no-store"


# ── /readyz without a database ─────────────────────────────────────
def test_readyz_is_503_while_the_database_is_unreachable(agent_ready):
    status, body = readyz(UW_MIN_KEYS=str(FAKE_KEYS))
    assert status == 503 and body["ready"] is False
    assert body["checks"]["database"] == {"ok": False, "detail": "unreachable (OperationalError)"}
    assert body["checks"]["uw_keys"]["ok"] and body["checks"]["agent"]["ok"], "only the database is missing"


def test_readyz_reports_too_few_usable_keys(agent_ready):
    _, body = readyz()
    assert body["checks"]["uw_keys"] == {
        "ok": False, "detail": f"{FAKE_KEYS} of {FAKE_KEYS} keys usable, at least 50 needed",
    }


def test_readyz_reports_an_agent_not_built_yet(no_agent):
    _, body = readyz(UW_MIN_KEYS=str(FAKE_KEYS))
    assert body["checks"]["agent"] == {"ok": False, "detail": "not built yet"}


def test_readyz_reports_failed_agent_builds(no_agent):
    app = main.create_app(production_settings())
    for _ in range(2):
        app.state.agent_build.record(RuntimeError("no credentials"))
    body = TestClient(app).get("/readyz").json()
    assert body["checks"]["agent"] == {
        "ok": False, "detail": "2 build attempt(s) failed in a row (last: RuntimeError); retrying",
    }


def test_readyz_names_the_build(agent_ready, monkeypatch):
    monkeypatch.setattr(main, "current_git_sha", lambda: "5806acd")
    assert readyz()[1]["git_sha"] == "5806acd"


@pytest.mark.parametrize("missing", [None, "database", "uw_keys", "agent"])
def test_readyz_needs_every_part(missing, monkeypatch):
    """Ready only when the database, the keys and the agent all are; any one missing gives 503."""
    monkeypatch.setattr(chat, "_agent", None if missing == "agent" else object())
    app = main.create_app(production_settings(UW_MIN_KEYS=str(FAKE_KEYS + 1 if missing == "uw_keys" else FAKE_KEYS)))
    schema = SchemaState(None if missing == "database" else SCHEMA_REVISION)  # None: never migrated
    app.state.database_probe = main.DatabaseProbe(lambda: schema, timeout=WAIT)

    response = TestClient(app).get("/readyz")

    failing = {name for name, check in response.json()["checks"].items() if not check["ok"]}
    assert failing == ({missing} if missing else set())
    assert (response.status_code, response.json()["ready"]) == ((503, False) if missing else (200, True))


def test_health_stays_200_and_says_degraded_without_the_database(agent_ready):
    response = TestClient(main.create_app(production_settings())).get("/health")
    assert response.status_code == 200
    body = response.json()
    assert (body["status"], body["db_connected"], body["agent_ready"]) == ("degraded", False, True)
    assert body["api_pool"]["total_keys"] == FAKE_KEYS and "keys" not in body["api_pool"]


# ── With the disposable database ───────────────────────────────────
def test_readyz_is_200_when_every_part_is_there(app_database: Engine, agent_ready):
    status, body = readyz(UW_MIN_KEYS=str(FAKE_KEYS))
    assert (status, body["ready"]) == (200, True)
    assert body["checks"]["database"] == {"ok": True, "detail": f"schema at {SCHEMA_REVISION}"}


def set_schema_revision(engine: Engine, revision: str) -> None:
    with engine.begin() as conn:
        conn.execute(text("UPDATE alembic_version SET version_num = :revision"), {"revision": revision})


def test_readyz_is_503_while_the_schema_is_behind_the_code(app_database: Engine, agent_ready):
    older = connection.SCHEMA_REVISIONS[-2]
    set_schema_revision(app_database, older)
    status, body = readyz(UW_MIN_KEYS=str(FAKE_KEYS))
    assert status == 503
    assert body["checks"]["database"] == {
        "ok": False, "detail": f"schema at {older}, behind {SCHEMA_REVISION}: apply the migrations first",
    }


def test_a_database_ahead_of_the_code_is_ready(app_database: Engine, agent_ready):
    set_schema_revision(app_database, "0099_a_later_migration")
    assert readyz(UW_MIN_KEYS=str(FAKE_KEYS))[0] == 200


def test_health_reports_the_database_and_the_agent(app_database: Engine, agent_ready):
    body = TestClient(main.create_app(production_settings())).get("/health").json()
    assert (body["status"], body["db_connected"], body["agent_ready"]) == ("ok", True, True)


# ── The database probe ─────────────────────────────────────────────
class GatedRead:
    """A schema read that waits until the test releases it, counting the reads made."""

    def __init__(self) -> None:
        self.started = threading.Event()
        self.release = threading.Event()
        self.calls = 0

    def __call__(self) -> SchemaState:
        self.calls += 1
        self.started.set()
        if not self.release.wait(WAIT):
            raise RuntimeError("the test never released the read")
        return SchemaState(current=SCHEMA_REVISION)


def test_requests_during_a_read_share_it():
    read = GatedRead()
    probe = main.DatabaseProbe(read, timeout=WAIT)

    async def scenario() -> list[main.DatabaseState]:
        waiting = [asyncio.create_task(probe.state()) for _ in range(5)]
        await asyncio.to_thread(read.started.wait, WAIT)
        read.release.set()
        return await asyncio.gather(*waiting)

    states = asyncio.run(scenario())
    assert read.calls == 1
    assert all(state.reachable and state.schema == SchemaState(SCHEMA_REVISION) for state in states)


def test_a_read_that_does_not_answer_in_time_is_reported_and_not_started_again_while_it_runs():
    read = GatedRead()
    probe = main.DatabaseProbe(read, timeout=0.05)

    first = asyncio.run(probe.state())
    second = asyncio.run(probe.state())  # the first read is still running

    assert (first.reachable, first.problem) == (False, "no answer within 0.05 s")
    assert second == first and read.calls == 1
    read.release.set()


def test_each_request_reads_again_once_the_last_read_is_over():
    calls = []
    probe = main.DatabaseProbe(lambda: calls.append(1) or SchemaState(SCHEMA_REVISION), timeout=WAIT)
    assert [asyncio.run(probe.state()).reachable for _ in range(3)] == [True] * 3
    assert len(calls) == 3, "nothing is cached: a test or a monitor always sees the database as it is now"


def test_a_failed_read_is_reported_by_its_type_only(caplog):
    def refused() -> SchemaState:
        raise ConnectionRefusedError("connection to 10.0.0.1 port 5432 refused, user=api password=hunter2")

    state = asyncio.run(main.DatabaseProbe(refused, timeout=WAIT).state())
    assert (state.reachable, state.problem) == (False, "ConnectionRefusedError")
    assert "ConnectionRefusedError" in caplog.text, "the full error goes to the log, not to the public answer"


def test_a_slow_database_does_not_hold_the_event_loop(agent_ready):
    """/health used to run its database check on the event loop: every request waited behind it."""
    read = GatedRead()
    app = main.create_app(production_settings())
    # The production probe gives up after 3 s: on a loaded machine that could end the read first.
    app.state.database_probe = main.DatabaseProbe(read, timeout=WAIT)

    async def scenario() -> tuple[bool, int, dict]:
        transport = httpx.ASGITransport(app=app)
        async with httpx.AsyncClient(transport=transport, base_url="http://app") as client:
            health = asyncio.create_task(client.get("/health"))
            await asyncio.to_thread(read.started.wait, WAIT)
            live = await asyncio.wait_for(client.get("/livez"), WAIT)
            health_still_waiting = not health.done()
            read.release.set()
            return health_still_waiting, live.status_code, (await health).json()

    health_still_waiting, live_status, health_body = asyncio.run(scenario())
    assert health_still_waiting and live_status == 200
    assert health_body["db_connected"] is True
