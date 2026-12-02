"""
CourseMatch API: the FastAPI application.

Run:  uvicorn main:app --port 8000

`create_app(settings)` builds the application; `app` is the one uvicorn serves, built from the
environment this module is imported in. That environment decides what is mounted: the API docs only
with ENVIRONMENT=development, the test-notify route only when ENABLE_TEST_NOTIFY is on and the
environment is not production, request limits everywhere but in tests.

Start-up builds the chat agent, checks the database and serves. It never starts the watchlist
poller and never changes the database, whatever DEPLOYMENT_ROLE says: the poller runs only in
worker/main.py, and the schema changes only through the Alembic migrations (alembic/README.md).

Health routes:
    /livez        the process answers. For the liveness probe.
    /readyz       the database answers and its schema is not behind the code, enough UW keys are
                  usable and the chat agent is built; 503 otherwise, with the reason. For the deploy
                  gate and the uptime check only, never a Cloud Run probe: a database blip would
                  then restart healthy instances or keep new ones from starting.
    /health       the older summary, always 200. Kept for people and for its recorded contract.
    /health/data  how fresh the data is (coursematch.api.ops). For the uptime check only.
"""

import time

# Taken before the heavy imports below: Cloud Run's startup probe has been
# counting since the container started, and those imports are part of it.
_PROCESS_START = time.monotonic()

import logging

from coursematch.ops.logging_setup import setup_logging


def _configure_logging() -> None:
    """JSON log lines with a severity (coursematch.ops.logging_setup), unless logging is already set up.

    Runs before the app's modules are imported: the UW key pool reports at import how many keys it
    loaded, and without a handler that INFO line is lost. A process that configured logging itself
    keeps its own: pytest, for one, captures through handlers it puts on the root logger.
    """
    if not logging.getLogger().handlers:
        setup_logging()


_configure_logging()

import asyncio
import math
import os
import threading
from collections.abc import AsyncIterator, Callable, Sequence
from concurrent.futures import Future
from contextlib import asynccontextmanager
from dataclasses import dataclass
from typing import Any, Literal

import anyio
from fastapi import APIRouter, Depends, FastAPI, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from coursematch.api import chat
from coursematch.api.auth import router as auth_router
from coursematch.api.courses import router as courses_router
from coursematch.api.deps import jwks_status, warm_signing_keys
from coursematch.api.ops import ops_router
from coursematch.api.professors import router as professors_router
from coursematch.api.rate_limit import RateLimiter, public_limit, signed_in_limit
from coursematch.api.schedules import schedule_router, watchlist_router
from coursematch.api.terms import router as terms_router
from coursematch.api.uw_api_pool import get_pool_stats, pool_health
from coursematch.api.watchlist_notify import dev_router as watchlist_dev_router
from coursematch.api.watchlist_notify import router as watchlist_notify_router
from coursematch.cache.redis_client import shutdown_redis, startup_redis
from coursematch.config.settings import Settings
from coursematch.database import connection
from coursematch.database.connection import SchemaState, test_connection
from coursematch.ops.config import current_git_sha

log = logging.getLogger(__name__)


# ── Agent startup ──────────────────────────────────────────────────
# Cloud Run gives an instance full CPU only while it is starting or while a
# request is in flight. When the agent was left to finish building after
# startup, the build ran on throttled CPU and chat answered "warming up" for
# minutes on every new instance (seen on revision 00093, 2026-11-19). So on
# Cloud Run startup waits for the agent: uvicorn opens the port only after the
# lifespan yields, Cloud Run sends traffic only once the port is open, and the
# instance that is already warm (min-instances=1) keeps serving until then.
#
# The wait can never outlast the startup probe (240 s on this service), so a
# slow or failed build costs chat on that instance, not the instance itself.
# A failed build is retried in the background (AGENT_BUILD_RETRY_SECONDS), and
# /readyz reports the agent as missing until a build succeeds.
# Off Cloud Run (local development) the default is not to wait at all.
# AGENT_STARTUP_WAIT_SECONDS overrides the default; to set it in production,
# add it to the env vars in .github/workflows/deploy.yml, because each deploy
# replaces the whole set.
STARTUP_PROBE_SECONDS = 240.0
# The probe's clock starts with the container; _PROCESS_START is taken a few
# seconds later, and the rest of startup needs a moment after the wait.
STARTUP_PROBE_MARGIN_SECONDS = 25.0
AGENT_STARTUP_WAIT_CLOUD_RUN = 200.0
AGENT_STARTUP_WAIT_MAX = STARTUP_PROBE_SECONDS - STARTUP_PROBE_MARGIN_SECONDS
# Pause before each new attempt after a failed build; the last value repeats.
AGENT_BUILD_RETRY_SECONDS = (15.0, 30.0, 60.0, 120.0, 300.0)


def _agent_startup_wait_seconds() -> float:
    """The longest startup may wait for the agent. 0 means do not wait."""
    default = AGENT_STARTUP_WAIT_CLOUD_RUN if os.getenv("K_SERVICE") else 0.0
    raw = os.getenv("AGENT_STARTUP_WAIT_SECONDS", "").strip()
    if not raw:
        return default
    try:
        value = float(raw)
    except ValueError:
        return default
    if not math.isfinite(value):
        return default
    return min(max(value, 0.0), AGENT_STARTUP_WAIT_MAX)


def _startup_seconds_left(now: float | None = None) -> float:
    """Time left before the startup probe gives up, less the margin."""
    used = (time.monotonic() if now is None else now) - _PROCESS_START
    return max(0.0, STARTUP_PROBE_SECONDS - STARTUP_PROBE_MARGIN_SECONDS - used)


def _import_and_build_agent() -> Any:
    # Importing the agent module loads the whole LLM stack (measured at about
    # 86 s on a cold Cloud Run instance). It runs in a worker thread, with the
    # build, so the event loop is never blocked by it.
    from coursematch.rag.agent import build_agent
    return build_agent()


async def _build_agent(build: Callable[[], Any] | None = None) -> Exception | None:
    """One build attempt. Registers the agent with chat and returns None, or returns the error.

    Cancelling it (at shutdown) abandons the build thread instead of waiting for it to finish.
    """
    try:
        agent = await anyio.to_thread.run_sync(build or _import_and_build_agent, abandon_on_cancel=True)
    except Exception as exc:
        log.error("Agent build failed: %s", exc, exc_info=exc)
        return exc
    chat.set_agent(agent)
    log.info("Agent ready.")
    return None


def _begin_agent_build(build: Callable[[], Any] | None = None) -> "asyncio.Task[Exception | None]":
    """Start building the agent in a worker thread and return the task."""
    return asyncio.create_task(_build_agent(build))


async def _wait_for_agent(task: "asyncio.Task[Exception | None]", wait_seconds: float) -> None:
    """Wait up to wait_seconds for the build.

    A timeout does not cancel it: the build carries on in the background and
    chat starts working when it finishes.
    """
    if wait_seconds <= 0 or task.done():
        return
    try:
        await asyncio.wait_for(asyncio.shield(task), timeout=wait_seconds)
    except TimeoutError:
        log.warning(
            "Agent not ready after %g s; serving without chat while it finishes building.",
            wait_seconds,
        )


@dataclass
class AgentBuildStatus:
    """How this app's agent builds have gone, for /readyz."""

    failures: int = 0  # failed attempts in a row; back to 0 once a build succeeds
    last_error: str | None = None  # the exception type of the last failure, while failing

    def record(self, error: Exception | None) -> None:
        if error is None:
            self.failures, self.last_error = 0, None
        else:
            self.failures += 1
            self.last_error = type(error).__name__


async def _retry_agent_build(
    first_attempt: "asyncio.Task[Exception | None]",
    status: AgentBuildStatus,
    delays: Sequence[float],
) -> None:
    """Record how the start-up build ended, then build again after each failure until one succeeds.

    Waiting on the first attempt never cancels it, even when this task is cancelled.
    """
    await asyncio.wait({first_attempt})
    error = first_attempt.result()
    status.record(error)
    while error is not None:
        delay = delays[min(status.failures, len(delays)) - 1]
        log.warning("Building the agent again in %g s (%d failed attempt(s) so far).", delay, status.failures)
        await asyncio.sleep(delay)
        error = await _build_agent()
        status.record(error)


# ── Lifespan ───────────────────────────────────────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncIterator[None]:
    settings: Settings = app.state.settings

    # 1. Start building the RAG agent: it is the slowest part of startup, and
    #    it runs in a worker thread while the rest goes on. The tasks are kept
    #    on app.state so they are not collected while they run.
    app.state.agent_task = _begin_agent_build()
    app.state.agent_retry_task = asyncio.create_task(
        _retry_agent_build(app.state.agent_task, app.state.agent_build, AGENT_BUILD_RETRY_SECONDS),
    )

    # 2. Fetch Clerk's signing keys, so the first signed-in request does not wait
    #    on Clerk. Nothing waits for it: a failed fetch is logged, and requests
    #    fetch again.
    threading.Thread(target=warm_signing_keys, name="clerk-keys", daemon=True).start()

    # 3. The optional schedule cache. Its first ping can wait out a 3 s connect timeout.
    await anyio.to_thread.run_sync(startup_redis)

    # 4. Check DB connectivity. In a thread: an unreachable database takes 10 s
    #    or more to give up, and must not hold the event loop meanwhile.
    if await anyio.to_thread.run_sync(test_connection):
        log.info("Database connection verified.")
    else:
        log.error("Cannot reach the database; serving anyway, and /readyz says so.")

    # 5. Wait for the agent before this instance takes traffic (see "Agent
    #    startup" above), for as long as the startup probe allows.
    await _wait_for_agent(
        app.state.agent_task,
        min(_agent_startup_wait_seconds(), _startup_seconds_left()),
    )

    log.info("Serving (role=%s, environment=%s).", settings.deployment_role, settings.environment or "unset")
    try:
        yield
    finally:
        app.state.agent_retry_task.cancel()
        await asyncio.wait({app.state.agent_retry_task})
        shutdown_redis()
        log.info("Shutting down.")


# ── Health ─────────────────────────────────────────────────────────
READINESS_DATABASE_TIMEOUT_SECONDS = 3.0


@dataclass(frozen=True)
class DatabaseState:
    reachable: bool
    schema: SchemaState | None = None
    problem: str | None = None  # why it is unreachable: an exception type, never its text (the routes are public)


class DatabaseProbe:
    """Reads the schema state (connection.read_schema_state) in a thread of its own, one read at a time.

    Requests that arrive while a read is in flight wait for that read, so a burst costs one query,
    and none waits longer than `timeout` seconds (the read itself carries on until the engine's own
    connect and statement timeouts end it). Nothing is cached between reads.
    """

    def __init__(self, read_schema: Callable[[], SchemaState], timeout: float) -> None:
        self._read_schema = read_schema
        self._timeout = timeout
        self._lock = threading.Lock()
        self._in_flight: Future[DatabaseState] | None = None

    async def state(self) -> DatabaseState:
        waiter = asyncio.wrap_future(self._current_read())
        try:
            # shield: a caller that gives up must not cancel the read the others wait for.
            return await asyncio.wait_for(asyncio.shield(waiter), self._timeout)
        except TimeoutError:
            return DatabaseState(reachable=False, problem=f"no answer within {self._timeout:g} s")

    def _current_read(self) -> "Future[DatabaseState]":
        with self._lock:
            if self._in_flight is None or self._in_flight.done():
                self._in_flight = Future()
                threading.Thread(
                    target=self._run, args=(self._in_flight,), name="readiness-database", daemon=True,
                ).start()
            return self._in_flight

    def _run(self, future: "Future[DatabaseState]") -> None:
        if not future.set_running_or_notify_cancel():
            return
        try:
            state = DatabaseState(reachable=True, schema=self._read_schema())
        except Exception as exc:  # noqa: BLE001  a probe: any failure means "unreachable"
            log.warning("Readiness: the database check failed: %s: %s", type(exc).__name__, exc)
            state = DatabaseState(reachable=False, problem=type(exc).__name__)
        future.set_result(state)


class Check(BaseModel):
    ok: bool
    detail: str


class ReadinessChecks(BaseModel):
    database: Check
    uw_keys: Check
    agent: Check


class Readiness(BaseModel):
    ready: bool
    git_sha: str | None
    checks: ReadinessChecks


class Liveness(BaseModel):
    status: Literal["ok"] = "ok"


class Pong(BaseModel):
    pong: bool


def _database_check(state: DatabaseState) -> Check:
    if not state.reachable or state.schema is None:
        return Check(ok=False, detail=f"unreachable ({state.problem})")
    if state.schema.is_behind:
        return Check(
            ok=False,
            detail=f"schema at {state.schema.current or 'no revision'}, "
                   f"behind {connection.SCHEMA_REVISION}: apply the migrations first",
        )
    return Check(ok=True, detail=f"schema at {state.schema.current}")


def _uw_keys_check(minimum: int) -> Check:
    keys = pool_health()
    return Check(
        ok=keys["live"] >= minimum,
        detail=f"{keys['live']} of {keys['loaded']} keys usable, at least {minimum} needed",
    )


def _agent_ready() -> bool:
    return chat.agent_ready()


def _agent_check(status: AgentBuildStatus) -> Check:
    if _agent_ready():
        return Check(ok=True, detail="built")
    if status.failures:
        return Check(
            ok=False,
            detail=f"{status.failures} build attempt(s) failed in a row (last: {status.last_error}); retrying",
        )
    return Check(ok=False, detail="not built yet")


health_router = APIRouter()


@health_router.get("/livez")
async def livez(response: Response) -> Liveness:
    response.headers["Cache-Control"] = "no-store"
    return Liveness()


@health_router.get(
    "/readyz",
    responses={503: {"model": Readiness, "description": "Not ready: the checks say which part is missing"}},
)
async def readyz(request: Request, response: Response) -> Readiness:
    state = request.app.state
    checks = ReadinessChecks(
        database=_database_check(await state.database_probe.state()),
        uw_keys=_uw_keys_check(state.settings.uw_min_keys),
        agent=_agent_check(state.agent_build),
    )
    ready = checks.database.ok and checks.uw_keys.ok and checks.agent.ok
    response.status_code = 200 if ready else 503
    response.headers["Cache-Control"] = "no-store"
    return Readiness(ready=ready, git_sha=current_git_sha(), checks=checks)


# No response model yet: the recorded production answer (tests/fixtures/api/health.json) still
# holds api_pool.keys, which the key pool no longer reports. Type it once that is recorded again.
# clerk_keys is reported here and never in /readyz: Clerk being down must not keep a revision
# from getting traffic, and an instance still serves tokens with the keys it already holds.
@health_router.get("/health", response_model=None)
async def health(request: Request, response: Response) -> dict[str, object]:
    database = await request.app.state.database_probe.state()
    agent_ready = _agent_ready()
    response.headers["Cache-Control"] = "no-store"
    return {
        "status": "ok" if agent_ready and database.reachable else "degraded",
        "agent_ready": agent_ready,
        "db_connected": database.reachable,
        "api_pool": get_pool_stats(),
        "clerk_keys": jwks_status(),
    }


@health_router.get("/api/ping")
async def ping() -> Pong:
    """Zero-dependency endpoint for connection testing."""
    return Pong(pong=True)


# ── The application ────────────────────────────────────────────────
# The frontend reaches the API through a same-origin rewrite, so CORS only
# matters for direct calls. No credentials: auth is a bearer header, never a cookie.
PRODUCTION_ORIGINS = ("https://goodbyequest.com", "https://www.goodbyequest.com")
DEVELOPMENT_ORIGINS = ("http://localhost:8080", "http://localhost:5173", "http://localhost:3000")


def cors_origins(settings: Settings) -> list[str]:
    return [*PRODUCTION_ORIGINS, *(DEVELOPMENT_ORIGINS if settings.is_development else ())]


def create_app(settings: Settings) -> FastAPI:
    """The API as `settings` configure it. Building it starts nothing; the lifespan does."""
    docs = settings.docs_enabled
    app = FastAPI(
        title="CourseMatch API",
        description="Agentic RAG backend for University of Waterloo course planning",
        version="2.0.0",
        lifespan=lifespan,
        docs_url="/docs" if docs else None,
        redoc_url="/redoc" if docs else None,
        openapi_url="/openapi.json" if docs else None,
    )
    app.state.settings = settings
    app.state.agent_build = AgentBuildStatus()
    # Looked up on each read, so it follows the engine wherever tests point it.
    app.state.database_probe = DatabaseProbe(
        lambda: connection.read_schema_state(), READINESS_DATABASE_TIMEOUT_SECONDS,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=cors_origins(settings),
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    signed_in: list[Any] = []
    public: list[Any] = []
    if settings.rate_limits_enabled:
        limiter = RateLimiter()
        signed_in = [Depends(signed_in_limit(limiter))]
        public = [Depends(public_limit(limiter))]

    app.include_router(auth_router, dependencies=signed_in)
    app.include_router(courses_router, dependencies=public)
    app.include_router(chat.router, dependencies=signed_in)
    app.include_router(schedule_router, dependencies=signed_in)
    app.include_router(watchlist_router, dependencies=signed_in)
    app.include_router(watchlist_notify_router, dependencies=signed_in)
    app.include_router(professors_router, dependencies=public)
    # GET /api/terms is public and POST /api/terms/select needs sign-in; the public
    # limit counts both against the user whose token verifies.
    app.include_router(terms_router, dependencies=public)
    # The alerts router (POST /api/alerts/course-opening) is deliberately not mounted:
    # it let any signed-in account send a branded email to any address. The watchlist
    # poller calls the email service class directly and does not need the route.
    app.include_router(ops_router)
    app.include_router(health_router)
    if settings.dev_routes_enabled:
        # The sample-alert route sends real email: never in production (Settings.dev_routes_enabled).
        app.include_router(watchlist_dev_router, dependencies=signed_in)
    return app


# Settings are read here, not taken from coursematch.config.settings, so the
# app always reflects the environment this module is imported in.
app = create_app(Settings())
