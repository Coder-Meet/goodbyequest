"""The harness keeps every test away from production and gives database tests a database of their own (B-22)."""

import os
import re
import socket
import subprocess
import sys
import types
import urllib.request
from pathlib import Path

import google.auth
import psycopg2
import psycopg2.extensions
import pytest
import pytest_socket
from fastapi.testclient import TestClient
from pytest_socket import SocketConnectBlockedError
from sqlalchemy import Engine, text

from tests import disposable_db, offline
from tests.app_harness import UnscriptedAgent, redirect_app_database
from tests.conftest import GUARDS
from tests.disposable_db import DisposableServer, LocalStackRefused, ServerUnreachable
from tests.uw_recordings import UW_BASE_URL, class_schedule_path, load_class_schedule

REPO_ROOT = Path(__file__).resolve().parents[1]
SAFE_ENVIRONMENT_TEST = f"{Path(__file__).resolve()}::test_the_app_sees_only_the_safe_environment"


def run_pytest(*args: str, env: dict[str, str], cwd: Path = REPO_ROOT) -> subprocess.CompletedProcess[str]:
    return subprocess.run(
        [sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", "-c", str(REPO_ROOT / "pyproject.toml"), *args],
        cwd=cwd, env=env, capture_output=True, text=True, timeout=600, check=False,
    )


# ── Nothing reaches production ─────────────────────────────────────
def test_the_app_sees_only_the_safe_environment(monkeypatch):
    from coursematch.config.settings import Settings, settings

    assert settings.database_url == offline.UNREACHABLE_DATABASE_URL
    assert (settings.resend_api_key, settings.uw_api_key, settings.clerk_issuer) == ("", "", "")
    assert settings.deployment_role == "api" and os.environ["ENVIRONMENT"] == "test"
    assert settings.project_root != REPO_ROOT, "the repository's real key file must never be loaded"
    assert (settings.project_root / "api_keys.txt").read_text().split() == list(offline.FAKE_UW_KEYS)
    # Only the names: on failure pytest would print the operands, and os.environ holds values.
    left_over = sorted(set(offline.REMOVED_VARIABLES) & os.environ.keys())
    assert left_over == []
    # No proxy is configured, and NO_PROXY="*". Scheme names only: a proxy URL can hold credentials.
    assert sorted(urllib.request.getproxies()) == ["no"] and os.environ["no_proxy"] == "*"
    assert "dotenv" not in settings.llm_fast, "a .env in the directory pytest started from was read"

    # Tests run in the empty directory, so a Settings() built during a test
    # with a variable removed falls back to the default, not to a .env.
    assert not (Path.cwd() / ".env").exists(), f"tests run in {Path.cwd()}, which holds a .env"
    monkeypatch.delenv("DATABASE_URL")
    fresh = Settings()
    # Compared here, not in the assert: pytest would print the values, which could come from a real .env.
    read_a_dotenv = (fresh.database_url, fresh.llm_fast) != (Settings.model_fields["database_url"].default,
                                                             Settings.model_fields["llm_fast"].default)
    assert not read_a_dotenv, "a Settings() built during a test read a .env"


def test_a_production_environment_and_dotenv_are_replaced_before_the_app_reads_them(tmp_path):
    (tmp_path / ".env").write_text(
        "DATABASE_URL=postgresql://prod:secret@prod.example.invalid/neondb\nRESEND_API_KEY=re_from_dotenv\n"
        "LLM_FAST=model-from-a-dotenv\n"
    )
    hostile = {
        **os.environ,
        "DATABASE_URL": "postgresql://prod:secret@ep-example-pooler.neon.example.invalid/neondb",
        "RESEND_API_KEY": "re_live_example",
        "UW_API_KEY": "a-real-looking-key",
        "CLERK_ISSUER": "https://clerk.example.invalid",
        "DEPLOYMENT_ROLE": "all",
        "ENVIRONMENT": "production",
        "ENABLE_TEST_NOTIFY": "1",
        "GOOGLE_APPLICATION_CREDENTIALS": str(tmp_path / "gcp.json"),
        "PGHOST": "prod.example.invalid",
        "LANGCHAIN_TRACING_V2": "true",
        # A proxy on this machine would pass the socket guards and forward requests anywhere.
        "HTTPS_PROXY": "http://127.0.0.1:3128",
        "http_proxy": "http://127.0.0.1:3128",
        "no_proxy": "localhost",
    }
    result = run_pytest(SAFE_ENVIRONMENT_TEST, env=hostile, cwd=tmp_path)
    assert result.returncode == 0 and "1 passed" in result.stdout, result.stdout + result.stderr


def test_pytest_collects_the_tests_folder_only_and_no_test_reads_a_dotenv():
    # The documented `pytest` used to import test_resend.py, which sent a real
    # email from the production sender, and scripts that loaded `.env` and
    # queried Gemini and the production database at import.
    import tomllib

    config = tomllib.loads((REPO_ROOT / "pyproject.toml").read_text(encoding="utf-8"))["tool"]["pytest"]["ini_options"]
    assert config["testpaths"] == ["tests"]
    assert not (REPO_ROOT / "test_resend.py").exists()
    readers = [path.relative_to(REPO_ROOT).as_posix() for path in (REPO_ROOT / "tests").rglob("*.py")
               if "dotenv" in path.read_text(encoding="utf-8") and path.name not in ("test_harness.py", "offline.py")]
    assert readers == []


def test_a_bare_pytest_from_the_repository_collects_only_the_tests_folder():
    # pytest resolves `testpaths` in the working directory after loading the
    # root conftest; if that left the empty directory in place, pytest would
    # warn and collect the whole repository instead.
    result = run_pytest("--collect-only", env=dict(os.environ))
    output = result.stdout + result.stderr
    node_ids = [line for line in result.stdout.splitlines() if "::" in line]
    assert result.returncode == 0, output[-3000:]
    assert "No files were found in testpaths" not in output
    assert node_ids and all(node_id.startswith("tests/") for node_id in node_ids)


def test_a_module_that_loads_a_dotenv_is_refused():
    import dotenv

    with pytest.raises(offline.OfflineError, match="never load a .env"):
        dotenv.load_dotenv()


def test_the_session_stops_before_any_test_when_the_test_database_is_elsewhere():
    result = run_pytest(SAFE_ENVIRONMENT_TEST, env={**os.environ, "TEST_DATABASE_URL": "postgresql://t:t@db.example.invalid/t"})
    output = result.stdout + result.stderr
    assert result.returncode == pytest.ExitCode.USAGE_ERROR, output
    assert "Refusing to run: TEST_DATABASE_URL must name a server on this machine" in output
    assert "passed" not in output


def test_dns_lookups_only_resolve_this_machine():
    assert socket.getaddrinfo("localhost", 5432)
    # In a session that also collected tests/hotfix or tests/db, their own
    # guards wrap this one and raise their own error; any of them refuses.
    with pytest.raises((socket.gaierror, RuntimeError), match="refused"):
        socket.getaddrinfo("api.example.invalid", 443)


def test_python_sockets_cannot_reach_another_host():
    with socket.socket() as sock, pytest.raises((SocketConnectBlockedError, offline.OfflineError)):
        sock.settimeout(2)  # a regression fails fast instead of waiting for the OS connect timeout
        sock.connect(("192.0.2.1", 443))  # TEST-NET-1: reserved, routed nowhere


def test_sockets_stay_on_this_machine_after_pytest_socket_lifts_its_restrictions():
    # pytest-socket does this after every test, before fixtures are torn down.
    pytest_socket._remove_restrictions()

    assert socket.socket.connect is GUARDS.connect
    with socket.socket() as sock, pytest.raises(offline.OfflineError, match="192.0.2.1"):
        sock.settimeout(2)
        sock.connect(("192.0.2.1", 443))
    with socket.socket() as sock, pytest.raises(offline.OfflineError, match="example.invalid"):
        sock.settimeout(2)
        sock.connect_ex(("db.example.invalid", 5432))


@pytest.mark.parametrize("family, address, local", [
    (socket.AF_INET, ("127.0.0.1", 5432), True),
    (socket.AF_INET, ("127.8.9.10", 5432), True),
    (socket.AF_INET, ("localhost", 5432), True),
    (socket.AF_INET6, ("::1", 5432, 0, 0), True),
    (socket.AF_INET, (b"127.0.0.1", 5432), True),
    (socket.AF_UNIX, "/tmp/.s.PGSQL.5432", True),
    (socket.AF_INET, ("192.0.2.1", 443), False),
    (socket.AF_INET6, ("2001:db8::1", 443, 0, 0), False),
    (socket.AF_INET, ("db.example.invalid", 5432), False),
    (socket.AF_INET, ("", 5432), False),
])
def test_only_loopback_and_unix_socket_addresses_are_local(family, address, local):
    assert offline.is_local_address(family, address) is local


@pytest.mark.parametrize("target", [
    {"dsn": "postgresql://u:p@ep-example.neon.example.invalid/neondb"},
    {"dsn": "host=127.0.0.1,db.example.invalid dbname=x"},
    {"dsn": "hostaddr=203.0.113.5 dbname=x"},
    {"dsn": "service=production"},
    {"host": "db.example.invalid", "dbname": "x"},
])
def test_psycopg2_refuses_servers_off_this_machine(target):
    with pytest.raises(offline.OfflineError):
        psycopg2.connect(**target)


def test_psycopg2_still_reaches_a_server_on_this_machine():
    with pytest.raises(psycopg2.OperationalError):  # refused by the closed port, not by the guard
        psycopg2.connect(offline.UNREACHABLE_DATABASE_URL, connect_timeout=2)


def test_google_credentials_cannot_be_loaded():
    with pytest.raises(RuntimeError, match="offline"):  # tests/hotfix/conftest.py refuses with its own error
        google.auth.default()


@pytest.mark.db
def test_the_hotfix_tests_and_the_database_tests_share_one_session():
    this_file = Path(__file__).resolve()
    result = run_pytest(
        "tests/hotfix/test_h5_section_parser.py",
        "tests/test_folder_conftests.py::test_each_guard_holds_the_replacements_of_exactly_the_folder_conftests_that_made_one",
        f"{this_file}::test_each_test_gets_a_fresh_database_at_the_newest_revision",
        env=dict(os.environ),
    )
    assert result.returncode == 0, result.stdout[-3000:] + result.stderr[-2000:]
    assert re.search(r"\b\d{2,} passed\b", result.stdout), result.stdout[-2000:]


# ── The disposable database ────────────────────────────────────────
def test_each_test_gets_a_fresh_database_at_the_newest_revision(db_engine: Engine):
    from coursematch.database.connection import SCHEMA_REVISION

    with db_engine.connect() as conn:
        assert conn.execute(text("SELECT version_num FROM alembic_version")).scalar() == SCHEMA_REVISION
        assert conn.execute(text("SELECT count(*) FROM app_users")).scalar() == 0


@pytest.mark.parametrize("attempt", [1, 2])
def test_what_a_test_commits_is_gone_for_the_next_one(db_engine: Engine, attempt: int):
    with db_engine.begin() as conn:
        assert conn.execute(text("SELECT count(*) FROM app_users WHERE clerk_id = 'user_isolation'")).scalar() == 0
        conn.execute(text("INSERT INTO app_users (clerk_id, email) VALUES ('user_isolation', 'isolation@example.com')"))


def test_the_engine_runs_every_transaction_under_the_api_timeouts(db_engine: Engine):
    with db_engine.begin() as conn:
        assert conn.execute(text("SHOW statement_timeout")).scalar() == "15s"
        assert conn.execute(text("SHOW lock_timeout")).scalar() == "5s"


def test_app_code_uses_the_test_database_until_it_is_put_back(db_engine: Engine, monkeypatch):
    from coursematch.api import courses, deps
    from coursematch.database import connection

    before = (connection.engine, connection.SessionLocal, courses.engine, deps.SessionLocal)
    restore = redirect_app_database(db_engine)
    try:
        assert connection.engine is db_engine and courses.engine is db_engine
        with deps.SessionLocal() as session:
            assert session.execute(text("SELECT current_database()")).scalar() == db_engine.url.database
        # A module first imported now takes the test engine, and must not keep it.
        late = types.ModuleType("coursematch._imported_during_a_test")
        late.engine = connection.engine
        monkeypatch.setitem(sys.modules, late.__name__, late)
    finally:
        restore()
    assert (connection.engine, connection.SessionLocal, courses.engine, deps.SessionLocal) == before
    assert late.engine is connection.engine


def test_databases_of_ended_runs_are_dropped_and_those_of_live_runs_kept(postgres_server: DisposableServer):
    from tests.disposable_db import RUN_LOCK_CLASS

    live_run, ended_run = postgres_server.run_id ^ 1, postgres_server.run_id ^ 2  # other ids, still 31-bit
    mine = postgres_server.create_database()
    live, ended = f"gqt_r{live_run}_in_progress", f"gqt_r{ended_run}_interrupted"
    other_session = psycopg2.connect(postgres_server.url("postgres"))
    try:
        other_session.cursor().execute("SELECT pg_advisory_lock(%s, %s)", (RUN_LOCK_CLASS, live_run))
        for name in (live, ended):
            postgres_server._execute(f'CREATE DATABASE "{name}"')

        postgres_server.drop_databases_of_ended_runs()

        names = set(postgres_server._database_names())
        assert {mine, live, postgres_server.template} <= names
        assert ended not in names
    finally:
        other_session.close()
        for name in (mine, live, ended):
            postgres_server.drop_database(name)


def test_the_local_stack_marker_is_seen_from_any_database_of_its_server(database_url: str):
    # The marker is set inside a transaction that is rolled back: no other
    # session, and no later run, ever sees it, even if this run is killed.
    marked = database_url.rsplit("/", 1)[1]
    conn = psycopg2.connect(database_url.rsplit("/", 1)[0] + "/postgres")
    try:
        with conn.cursor() as cursor:
            assert not disposable_db.holds_local_stack(cursor)
            cursor.execute(f"ALTER DATABASE \"{marked}\" SET gq.localstack = 'gq-pg'")
            assert disposable_db.holds_local_stack(cursor)
    finally:
        conn.rollback()
        conn.close()


def test_the_server_holding_the_copy_of_production_is_refused_before_anything_is_written(
        postgres_server: DisposableServer, monkeypatch):
    # Every statement the harness sends is recorded; on the local stack's
    # server the marker query must be the only one, before and after refusing.
    statements: list[str] = []

    class RecordingCursor(psycopg2.extensions.cursor):
        def execute(self, query, vars=None):
            statements.append(str(query))
            return super().execute(query, vars)

    connect = psycopg2.connect
    monkeypatch.setattr(psycopg2, "connect", lambda *args, **kwargs: connect(*args, cursor_factory=RecordingCursor,
                                                                              **kwargs))
    marker_query = disposable_db.holds_local_stack

    def marked_as_local_stack(cursor) -> bool:
        marker_query(cursor)  # the real query, sent on the recording cursor
        return True

    monkeypatch.setattr(disposable_db, "holds_local_stack", marked_as_local_stack)
    monkeypatch.setattr(disposable_db, "migrate_to_head", lambda url: pytest.fail("migrated the local stack"))

    with pytest.raises(LocalStackRefused, match="copy of production"):
        DisposableServer(postgres_server.url("postgres"))
    assert len(statements) == 1 and "gq.localstack=" in statements[0], statements


def test_a_closed_port_is_reported_as_no_server():
    with pytest.raises(ServerUnreachable):
        DisposableServer(offline.UNREACHABLE_DATABASE_URL)


def test_a_failing_migration_is_reported_as_itself_and_leaves_no_database(postgres_server: DisposableServer,
                                                                          monkeypatch):
    before = set(postgres_server._database_names())

    def broken_migration(url: str) -> None:
        raise psycopg2.OperationalError("a migration failed")

    monkeypatch.setattr(disposable_db, "migrate_to_head", broken_migration)
    with pytest.raises(psycopg2.OperationalError, match="a migration failed") as raised:
        DisposableServer(postgres_server.url("postgres"))
    assert not isinstance(raised.value, ServerUnreachable)
    assert set(postgres_server._database_names()) == before


def test_tests_that_need_the_server_are_marked_db_so_they_can_be_left_out():
    this_file = Path(__file__).resolve()
    folders = [REPO_ROOT / "tests" / name for name in ("db", "ops", "domain")]
    result = run_pytest("--collect-only", "-m", "not db", str(this_file), *map(str, folders), env=dict(os.environ))
    node_ids = [line for line in result.stdout.splitlines() if "::" in line]
    collected = {line.split("::")[1].split("[")[0] for line in node_ids}
    assert result.returncode == 0, result.stdout[-3000:] + result.stderr[-2000:]
    assert "test_dns_lookups_only_resolve_this_machine" in collected, result.stdout[-3000:]
    # Every test of tests/db and tests/ops needs the server; in tests/domain, those on domain_engine.
    assert not [line for line in node_ids if line.startswith(("tests/db/", "tests/ops/"))]
    assert not [line for line in node_ids if line.startswith("tests/domain/test_section_writes.py")]
    assert [line for line in node_ids if line.startswith("tests/domain/test_day_rules.py")]
    needs_server = {  # through postgres_server, database_url or db_engine; and one marked by hand
        "test_each_test_gets_a_fresh_database_at_the_newest_revision",
        "test_databases_of_ended_runs_are_dropped_and_those_of_live_runs_kept",
        "test_api_client_serves_the_app_on_the_test_database",
        "test_the_hotfix_tests_and_the_database_tests_share_one_session",
    }
    assert not needs_server & collected


def test_without_test_database_url_every_database_test_is_skipped_with_the_reason():
    this_file = Path(__file__).resolve()
    result = run_pytest(
        f"{this_file}::test_each_test_gets_a_fresh_database_at_the_newest_revision",
        f"{this_file}::test_the_hotfix_tests_and_the_database_tests_share_one_session",
        "tests/db/test_db_connection.py::test_the_timeouts_end_with_the_transaction",
        "tests/ops/test_ops_registry.py::test_data_is_stale_after_twice_the_job_interval",
        "tests/domain/test_term_rules.py::test_the_table_is_read_in_display_order",
        env={name: value for name, value in os.environ.items() if name != "TEST_DATABASE_URL"},
    )
    assert result.returncode == 0, result.stdout[-3000:] + result.stderr[-2000:]
    assert re.search(r"^5 skipped in ", result.stdout.splitlines()[-1]), result.stdout[-2000:]
    assert "SKIPPED [5] tests/conftest.py" in result.stdout and "TEST_DATABASE_URL is not set" in result.stdout


def test_with_test_database_url_on_a_closed_port_a_database_test_fails_instead_of_skipping():
    result = run_pytest(f"{Path(__file__).resolve()}::test_each_test_gets_a_fresh_database_at_the_newest_revision",
                        env={**os.environ, "TEST_DATABASE_URL": offline.UNREACHABLE_DATABASE_URL})
    assert result.returncode == pytest.ExitCode.TESTS_FAILED, result.stdout[-3000:]
    assert "1 error" in result.stdout and "docker compose -f docker-compose.test.yml up -d --wait" in result.stdout


# ── The API ────────────────────────────────────────────────────────
def test_api_client_serves_the_app_on_the_test_database(api_client):
    health = api_client.get("/health").json()
    assert health["db_connected"] is True and health["agent_ready"] is True
    terms = api_client.get("/api/terms")
    assert terms.status_code == 200
    assert "1271" in [term["term_code"] for term in terms.json()["terms"]]  # seeded by the baseline migration


def test_starting_the_whole_app_in_a_test_reaches_nothing_real(app_database, monkeypatch):
    # The first `with TestClient(app)` used to run start-up against production:
    # schema changes on Neon, the real agent, and a poller that emails users.
    import coursematch.rag.agent as agent_module
    import main
    from coursematch.api import chat, watchlist_poller

    monkeypatch.setattr(agent_module, "build_agent", lambda *args, **kwargs: UnscriptedAgent())
    monkeypatch.setattr(watchlist_poller, "start_poller", lambda: pytest.fail("the watchlist poller was started"))
    monkeypatch.setattr(chat, "_agent", chat._agent)
    with TestClient(main.app) as client:
        assert client.get("/api/ping").json() == {"pong": True}
        assert client.get("/health").json()["db_connected"] is True  # the test database, nothing else


def test_the_default_chat_agent_fails_the_test_when_used():
    with pytest.raises(AssertionError, match="chat_agent fixture"):
        UnscriptedAgent().invoke({"messages": []})


def test_signed_in_user_is_who_the_api_sees(api_client, signed_in_user):
    profile = api_client.get("/api/auth/profile")
    assert profile.status_code == 200
    assert (profile.json()["user_id"], profile.json()["email"]) == (signed_in_user, "student@example.com")


# ── UW OpenData ────────────────────────────────────────────────────
@pytest.mark.parametrize("recording, path", [
    ("1271_CS_135", "/v3/ClassSchedules/1271/CS/135"),
    ("1271_BUS_461AW", "/v3/ClassSchedules/1271/BUS/461AW"),
    ("1271_000626_CS687_CM730", "/v3/ClassSchedules/1271/000626"),
])
def test_a_recording_answers_the_request_its_name_says(recording, path):
    assert class_schedule_path(recording) == path


def test_recorded_uw_plays_back_through_the_apps_client_and_fails_anything_unrecorded(recorded_uw):
    import requests

    from coursematch.api import uw_api_pool

    played = uw_api_pool.uw_api_get("/v3/ClassSchedules/1271/CS/135", skip_cache=True)
    assert played == load_class_schedule("1271", "CS", "135")
    with pytest.raises(requests.ConnectionError):
        requests.get(f"{UW_BASE_URL}/v3/ClassSchedules/1271/CS/999", timeout=2)
