"""Shared test harness. Nothing here, and nothing a test does through it, reaches production.

At import, before any project module is loaded, `tests.offline.install()`
replaces the environment with safe values, works from an empty directory (no
`.env`), loads fake UW keys only, blocks DNS and Python sockets beyond this
machine, refuses Google credentials and lets psycopg2 reach local servers
only. pytest-socket (pyproject.toml) refuses every other host while a test
runs. The settings are then built once, from that environment, and checked.

Every folder runs in this one session. What a folder's conftest replaces at
import (psycopg2.connect, socket.socket.connect or connect_ex) and what it
changes in the environment and working directory are kept for that folder's
tests only (tests.offline.FolderScopedGuard, tests.folder_environment).

Fixtures for every package:

- `postgres_server`: the disposable PostgreSQL server named by
  TEST_DATABASE_URL, with a template database migrated to head.
- `database_url`: a fresh database copied from the template, dropped after the test.
- `db_engine`: an engine on it, made by the app's own `build_engine` with the API's timeouts.
- `app_database`: the app's engine and sessions pointed at that database (the engine).
- `chat_agent`: the chat agent `api_client` serves with; by default one that
  fails the test if used. Override the fixture to script one.
- `api_client`: a TestClient on `main.app`, on the test database (lifespan not run).
- `signed_in_user`: a user row in the test database, as whom `api_client`'s
  requests are authenticated. The value is its id.
- `chat_model`: scripts the chat model the real agent graph is built with.
- `fake_embeddings`: deterministic vectors wherever the app embeds text.
- `sent_emails`: the messages the app hands to Resend, recorded instead of sent.
- `recorded_uw`: UW OpenData played back from the recorded ClassSchedules
  responses (`responses`); any other request to UW fails as if UW were down.

Tests that need the server are marked `db`. Without TEST_DATABASE_URL they are
skipped, with the reason; with it they run in the same session as the rest:

    docker compose -f docker-compose.test.yml up -d --wait
    TEST_DATABASE_URL=postgresql://test:test@127.0.0.1:54342/test python -m pytest
"""

import logging
import os
from collections.abc import Callable, Generator, Iterator
from pathlib import Path
from typing import TYPE_CHECKING, Annotated

import pytest
import pytest_socket
from fastapi.testclient import TestClient
from langchain_core.messages import BaseMessage
from sqlalchemy import Engine

from tests import offline
from tests.app_harness import UnscriptedAgent, add_user, redirect_app_database
from tests.disposable_db import (
    COMPOSE_TEST_DATABASE_URL,
    DisposableServer,
    LocalStackRefused,
    ServerUnreachable,
)
from tests.fakes import EmailRecorder, FakeEmbeddings, ScriptedChatModel
from tests.folder_environment import FolderEnvironments
from tests.uw_recordings import UW_BASE_URL, recorded_class_schedules

if TYPE_CHECKING:
    import responses

INVOCATION_DIR = Path.cwd()
GUARDS = offline.install()
# pytest-socket puts back the `connect` it found at import (the real one)
# after every test. Make that the socket guard, so connections off this
# machine stay refused in fixture teardown and between tests.
pytest_socket._true_connect = GUARDS.connect
if "TEST_DATABASE_URL" in os.environ:
    try:
        offline.require_local_postgres_url(os.environ["TEST_DATABASE_URL"], variable="TEST_DATABASE_URL")
    except offline.OfflineError as exc:
        pytest.exit(f"Refusing to run: {exc}", returncode=pytest.ExitCode.USAGE_ERROR)

# The first project import. The settings are built now, so a conftest that
# changes the environment later, while pytest collects its folder, cannot
# change what the app reads.
from coursematch.config.settings import settings

# install() replaced DATABASE_URL, so this only fails if the settings come to
# read the database from somewhere else (a new variable, a secrets folder).
try:
    offline.require_local_postgres_url(settings.database_url, variable="the app's DATABASE_URL")
except offline.OfflineError as exc:
    pytest.exit(f"Refusing to run: {exc}", returncode=pytest.ExitCode.USAGE_ERROR)

# pytest looks for `testpaths` in the working directory right after loading
# this file; from the empty one it would collect the whole repository. The
# settings are built, so the directory is given back until the session starts.
os.chdir(INVOCATION_DIR)

TESTS_DIR = Path(__file__).resolve().parent
FOLDERS = FolderEnvironments()
ROOT_LOG_LEVEL = logging.getLogger().level  # before pytest imports any test module

# Fixtures through which a test uses the PostgreSQL server: this file's, and
# the ones tests/ops and tests/domain bring. Every test in tests/db uses it too.
DATABASE_FIXTURES = frozenset({"postgres_server", "ops_database", "domain_engine"})
NO_DATABASE = (
    "needs the disposable PostgreSQL server, and TEST_DATABASE_URL is not set: start one with "
    "`docker compose -f docker-compose.test.yml up -d --wait`, "
    f"then run with TEST_DATABASE_URL={COMPOSE_TEST_DATABASE_URL}"
)


def pytest_sessionstart(session: pytest.Session) -> None:
    os.chdir(settings.project_root)  # install()'s empty directory, so no later Settings() finds a .env
    FOLDERS.take_baseline()


# ── Folder conftests ───────────────────────────────────────────────
def _folder_conftest(plugin: object) -> Path | None:
    """The folder of a conftest below this one; None for this file and for any other plugin."""
    source = Path(getattr(plugin, "__file__", None) or ".")
    if source.name != "conftest.py" or source.resolve().parent == TESTS_DIR:
        return None
    return source.parent


def pytest_plugin_registered(plugin: object) -> None:
    """Keep what a folder's conftest just changed for the whole process for that folder's tests only.

    tests/hotfix/conftest.py replaces psycopg2.connect and both socket connect
    methods with refusals, tests/domain and tests/ops wrap the socket ones, and
    five folders set environment variables. Each guard takes the folder's
    replacement and is put back; the environment and working directory are
    recorded and put back as well.
    """
    folder = _folder_conftest(plugin)
    for owner, name, guard in GUARDS.placements:
        found = getattr(owner, name)
        if found is not guard:
            if folder is not None:
                guard.adopt(folder, found)
            setattr(owner, name, guard)
    if folder is not None:
        FOLDERS.adopt(folder)


@pytest.hookimpl(wrapper=True)
def pytest_runtest_protocol(item: pytest.Item, nextitem: pytest.Item | None) -> Generator[None, object, object]:
    # Importing worker/cron_jobs.py (tests/hotfix does, at collection) sets the
    # root logger to INFO for the whole process. Each test starts from the
    # level the session started with, so what caplog records does not depend
    # on which modules were imported before.
    logging.getLogger().setLevel(ROOT_LOG_LEVEL)
    with FOLDERS.applied(item.path):
        return (yield)


def _follow_test(item: pytest.Item) -> Generator[None, object, object]:
    for _, _, guard in GUARDS.placements:
        guard.current_test = item.path
    try:
        return (yield)
    finally:
        for _, _, guard in GUARDS.placements:
            guard.current_test = None


@pytest.hookimpl(wrapper=True)
def pytest_runtest_setup(item: pytest.Item) -> Generator[None, object, object]:
    if item.get_closest_marker("db") and "TEST_DATABASE_URL" not in os.environ:
        pytest.skip(NO_DATABASE)
    return (yield from _follow_test(item))


@pytest.hookimpl(wrapper=True)
def pytest_runtest_call(item: pytest.Item) -> Generator[None, object, object]:
    return (yield from _follow_test(item))


@pytest.hookimpl(tryfirst=True)
def pytest_collection_modifyitems(items: list[pytest.Item]) -> None:
    """Mark `db` every test that needs the PostgreSQL server, before `-m` selects."""
    for item in items:
        if DATABASE_FIXTURES & set(getattr(item, "fixturenames", ())) or item.path.is_relative_to(TESTS_DIR / "db"):
            item.add_marker(pytest.mark.db)


# ── The disposable database ────────────────────────────────────────
@pytest.fixture(scope="session")
def postgres_server() -> Iterator[DisposableServer]:
    url = os.environ["TEST_DATABASE_URL"]  # tests that use this fixture are marked db, so skipped without it
    try:
        server = DisposableServer(url)
    except LocalStackRefused as exc:
        pytest.exit(str(exc), returncode=pytest.ExitCode.USAGE_ERROR)
    except ServerUnreachable as exc:
        pytest.fail(
            f"The database tests need the disposable PostgreSQL server at {url!r} ({exc}). "
            "Start it with `docker compose -f docker-compose.test.yml up -d --wait`, "
            "or leave TEST_DATABASE_URL unset to skip these tests.",
            pytrace=False,
        )
    try:
        yield server
    finally:
        server.close()


@pytest.fixture
def database_url(postgres_server: DisposableServer) -> Iterator[str]:
    name = postgres_server.create_database(template=postgres_server.template)
    try:
        yield postgres_server.url(name)
    finally:
        postgres_server.drop_database(name)


@pytest.fixture
def db_engine(database_url: str) -> Iterator[Engine]:
    from coursematch.database.connection import API_TIMEOUTS, build_engine

    engine = build_engine(database_url, timeouts=API_TIMEOUTS)
    try:
        yield engine
    finally:
        engine.dispose()


@pytest.fixture
def app_database(db_engine: Engine) -> Iterator[Engine]:
    restore = redirect_app_database(db_engine)
    try:
        yield db_engine
    finally:
        restore()


# ── The API ────────────────────────────────────────────────────────
@pytest.fixture
def chat_agent() -> object:
    return UnscriptedAgent()


@pytest.fixture
def api_client(app_database: Engine, chat_agent: object, monkeypatch: pytest.MonkeyPatch) -> Iterator[TestClient]:
    """A TestClient on `main.app`, on the test database, with `chat_agent` as the chat agent.

    The lifespan is not run: it would build the real agent and start background
    work. Starting the app is tested where it is built (tests/app, WP-07).
    """
    import main
    from coursematch.api import chat

    monkeypatch.setattr(chat, "_agent", chat_agent)
    try:
        yield TestClient(main.app)
    finally:
        main.app.dependency_overrides.clear()


@pytest.fixture
def signed_in_user(app_database: Engine, api_client: TestClient) -> int:
    """A student in the test database, whom the app takes as signed in; `api_client` removes that afterwards."""
    from fastapi import Depends
    from sqlalchemy.orm import Session

    import main
    from coursematch.api.deps import get_current_user, get_db
    from coursematch.database.models import AppUser

    user_id = add_user(app_database, clerk_id="user_test_student", email="student@example.com", name="Test Student")

    def current_user(db: Annotated[Session, Depends(get_db)]) -> AppUser | None:
        return db.get(AppUser, user_id)

    main.app.dependency_overrides[get_current_user] = current_user
    return user_id


# ── Paid services ──────────────────────────────────────────────────
@pytest.fixture
def chat_model(monkeypatch: pytest.MonkeyPatch) -> Callable[..., ScriptedChatModel]:
    """Script the chat model the agent is built with: `chat_model(tool_call(...), reply("..."))`.

    Returns the ScriptedChatModel, whose `prompts` record what it was asked.
    Every model the agent module builds from then on, the verifier's included,
    is that one, and the agents it had cached are dropped, so
    `coursematch.rag.agent.build_agent()` gives the real graph, tools and
    prompts on the scripted model.
    """
    from coursematch.rag import agent

    def script(*replies: BaseMessage) -> ScriptedChatModel:
        model = ScriptedChatModel(replies=list(replies))
        # build_llm(tier) builds through _build_llm, so patching it covers every model.
        monkeypatch.setattr(agent, "_build_llm", lambda *args, **kwargs: model)
        monkeypatch.setattr(agent, "_cached_agents", {})
        monkeypatch.setattr(agent, "_verifier_llm", None)
        return model

    return script


@pytest.fixture
def fake_embeddings(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeEmbeddings]:
    """Deterministic 768-dimension vectors wherever the app builds VertexAIEmbeddings.

    The agent's search tools and the embedding job both build their client
    from `langchain_google_vertexai.VertexAIEmbeddings` when first used; that
    name gives this fake instead. The tools' cached client and their cache of
    query vectors are emptied before and after, so `.texts` holds exactly the
    texts this test had embedded.
    """
    import langchain_google_vertexai

    from coursematch.rag import tools

    embeddings = FakeEmbeddings()
    monkeypatch.setattr(langchain_google_vertexai, "VertexAIEmbeddings", lambda *args, **kwargs: embeddings)
    monkeypatch.setattr(tools, "_embeddings", None)
    # Before: vectors cached by an earlier test that did not use this fixture.
    # After: this test's fake vectors must not answer a later test that does not.
    tools._cached_embed.cache_clear()
    try:
        yield embeddings
    finally:
        tools._cached_embed.cache_clear()


@pytest.fixture
def sent_emails(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, object]]:
    """The messages the app hands to Resend, in order; none leaves the machine.

    Email is switched on with a placeholder key (the app sends nothing without
    one), and `resend.Emails.send` keeps each message's parameters and answers
    `{"id": "test-email-<n>"}`.
    """
    import resend

    from coursematch.config.settings import settings

    recorder = EmailRecorder()
    monkeypatch.setattr(settings, "resend_api_key", "re_test_placeholder")
    monkeypatch.setattr(resend, "api_key", None)
    monkeypatch.setattr(resend.Emails, "send", recorder.send)
    return recorder.sent


# ── UW OpenData ────────────────────────────────────────────────────
@pytest.fixture
def recorded_uw() -> Iterator["responses.RequestsMock"]:
    """Every recorded ClassSchedules response at its real URL.

    A request that matches none fails with ConnectionError, as when UW is down.
    A test adds its own answers (a 404, a 429, a body of the wrong shape) with
    `recorded_uw.get(url, status=..., json=...)`.
    """
    import responses  # a development requirement; the production image does not have it

    with responses.RequestsMock(assert_all_requests_are_fired=False) as mock:
        for path, body in recorded_class_schedules().items():
            mock.get(UW_BASE_URL + path, json=body)
        yield mock
