"""What create_app mounts in each environment: docs, development routes, CORS and request limits (B-05, B-27, B-55)."""

from collections.abc import Callable, Iterator

import pytest
from fastapi import FastAPI, HTTPException, Request
from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

import main
from coursematch.api import courses, deps, rate_limit
from coursematch.api.rate_limit import ClassLimits, Limit, RateLimiter, RouteClass
from coursematch.config.settings import Settings
from coursematch.database.models import AppUser
from coursematch.domain.terms import ResolvedTerm
from tests.app.support import Clock, production_settings

TEST_NOTIFY = ("POST", "/api/watchlist/test-notify")
HEALTH_ROUTES = frozenset({
    ("GET", "/livez"), ("GET", "/readyz"), ("GET", "/health"), ("GET", "/health/data"), ("GET", "/api/ping"),
})


def routes(app: FastAPI) -> set[tuple[str, str]]:
    return {(method, route.path) for route in app.routes if isinstance(route, APIRoute) for method in route.methods}


def calls(dependant: Dependant) -> Iterator[object]:
    for dependency in dependant.dependencies:
        yield dependency.call
        yield from calls(dependency)


def limit_of(route: APIRoute) -> str | None:
    """The name of the request-limit dependency on `route`, if it has one."""
    names = {getattr(call, "__name__", "") for call in calls(route.dependant)}
    found = names & {"limit_signed_in", "limit_public"}
    assert len(found) <= 1, f"{route.path} has two request limits: {found}"
    return next(iter(found), None)


def requires_sign_in(route: APIRoute) -> bool:
    return any(call is deps.get_current_user for call in calls(route.dependant))


# ── Docs ───────────────────────────────────────────────────────────
@pytest.mark.parametrize("environment, served", [
    ("", False), ("production", False), ("staging", False), ("test", False), ("development", True),
])
def test_the_api_docs_are_served_only_in_development(environment, served):
    client = TestClient(main.create_app(Settings(ENVIRONMENT=environment)))
    expected = 200 if served else 404
    assert [client.get(path).status_code for path in ("/docs", "/redoc", "/openapi.json")] == [expected] * 3


def test_without_served_docs_the_schema_is_still_built():
    app = main.create_app(production_settings())
    assert "/api/chat/message" in app.openapi()["paths"]  # tests/contract reads it this way


# ── Development routes ─────────────────────────────────────────────
@pytest.mark.parametrize("environment, flag, mounted", [
    ("production", "1", False),
    ("production", "0", False),
    ("", "1", True),
    ("", "0", False),
    ("development", "1", True),
    ("development", "0", False),
    ("staging", "yes", True),
])
def test_test_notify_needs_the_flag_and_is_never_mounted_in_production(environment, flag, mounted):
    app = main.create_app(Settings(ENVIRONMENT=environment, ENABLE_TEST_NOTIFY=flag))
    assert (TEST_NOTIFY in routes(app)) is mounted
    assert not any(path.startswith("/api/alerts") for _, path in routes(app))


def test_test_notify_answers_only_a_signed_in_user():
    app = main.create_app(Settings(ENVIRONMENT="development", ENABLE_TEST_NOTIFY="1"))
    assert TestClient(app).post("/api/watchlist/test-notify").status_code == 401


# ── CORS ───────────────────────────────────────────────────────────
def preflight(app: FastAPI, origin: str) -> object:
    return TestClient(app).options(
        "/api/courses/search", headers={"Origin": origin, "Access-Control-Request-Method": "GET"},
    )


@pytest.mark.parametrize("origin", [
    "https://evil.vercel.app",
    "https://course-compass-git-main-someone.vercel.app",
    "https://coursematch.ca",
    "https://goodbyequest.com.evil.example",
    "http://localhost:8080",
    "null",
])
def test_a_preflight_from_another_origin_is_refused_in_production(origin):
    response = preflight(main.create_app(production_settings()), origin)
    assert response.status_code == 400
    assert "access-control-allow-origin" not in response.headers


@pytest.mark.parametrize("origin", ["https://goodbyequest.com", "https://www.goodbyequest.com"])
def test_the_sites_own_origins_are_allowed_without_credentials(origin):
    response = preflight(main.create_app(production_settings()), origin)
    assert response.status_code == 200
    assert response.headers["access-control-allow-origin"] == origin
    assert "access-control-allow-credentials" not in response.headers


@pytest.mark.parametrize("environment, allowed", [("development", True), ("", False), ("staging", False)])
def test_localhost_is_allowed_only_in_development(environment, allowed):
    response = preflight(main.create_app(Settings(ENVIRONMENT=environment)), "http://localhost:5173")
    assert (response.status_code == 200) is allowed


def test_a_simple_request_from_another_origin_gets_no_cors_header():
    response = TestClient(main.create_app(production_settings())).get(
        "/api/ping", headers={"Origin": "https://evil.vercel.app"},
    )
    assert response.status_code == 200
    assert "access-control-allow-origin" not in response.headers


# ── Request limits: where they are mounted ─────────────────────────
def test_every_route_but_the_health_routes_carries_a_request_limit():
    app = main.create_app(production_settings())
    missing = []
    for route in (route for route in app.routes if isinstance(route, APIRoute)):
        if {(method, route.path) for method in route.methods} <= HEALTH_ROUTES:
            assert limit_of(route) is None, f"{route.path} is a health route and must never be limited"
        elif limit_of(route) is None:
            missing.append(route.path)
    assert not missing, f"routes without a request limit: {missing}"


def test_the_limits_change_no_routes_sign_in():
    """limit_signed_in asks for the user, so on a public route it would start answering 401."""

    def sign_in_by_route(app: FastAPI) -> dict[tuple[str, str], bool]:
        return {(method, route.path): requires_sign_in(route)
                for route in app.routes if isinstance(route, APIRoute) for method in route.methods}

    limited = sign_in_by_route(main.create_app(production_settings()))
    assert limited == sign_in_by_route(main.create_app(Settings(ENVIRONMENT="test")))
    assert not limited[("GET", "/api/courses/{course_id}/sections")] and limited[("POST", "/api/chat/message")]


def test_in_test_mode_no_request_limit_is_mounted():
    app = main.create_app(Settings(ENVIRONMENT="test"))
    assert [route.path for route in app.routes if isinstance(route, APIRoute) and limit_of(route)] == []


def test_every_route_named_in_a_limit_class_is_served():
    served = routes(main.create_app(production_settings()))
    assert rate_limit.MODEL_ROUTES <= served, rate_limit.MODEL_ROUTES - served


# ── Request limits: what a client sees ─────────────────────────────
@pytest.fixture
def signed_in_as() -> Iterator[tuple[TestClient, dict[str, str]]]:
    """A production app whose requests are signed in as `who["clerk_id"]`, changeable by the test."""
    app = main.create_app(production_settings())
    who = {"clerk_id": "user_a"}
    app.dependency_overrides[deps.get_current_user] = lambda: AppUser(id=1, clerk_id=who["clerk_id"])
    yield TestClient(app, raise_server_exceptions=False), who


def test_a_signed_in_user_gets_429_after_the_model_limit(signed_in_as):
    client, who = signed_in_as
    # An empty body fails validation (422), after the limit has counted the request: no handler runs.
    answers = [client.post("/api/chat/message", json={}).status_code for _ in range(15)]
    assert answers == [422] * 15

    refused = client.post("/api/chat/message", json={})
    assert refused.status_code == 429
    assert int(refused.headers["retry-after"]) >= 1
    assert refused.json()["detail"].startswith("Too many requests")

    who["clerk_id"] = "user_b"
    assert client.post("/api/chat/message", json={}).status_code == 422, "each user has an allowance of their own"


@pytest.fixture
def small_standard_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    limits = dict(rate_limit.LIMITS)
    limits[RouteClass.STANDARD] = ClassLimits(per_user=Limit(2, 60), anonymous=Limit(3, 60))
    monkeypatch.setattr(rate_limit, "LIMITS", limits)


@pytest.fixture
def tokens(monkeypatch: pytest.MonkeyPatch) -> None:
    """Bearer "token-of-<id>" verifies as Clerk user <id>; any other token fails verification."""

    def decode(token: str) -> dict[str, str]:
        if not token.startswith("token-of-"):
            raise HTTPException(status_code=401, detail="Invalid token")
        return {"sub": token.removeprefix("token-of-")}

    monkeypatch.setattr(deps, "decode_clerk_token", decode)


def catalogue_client() -> TestClient:
    """A production app whose course routes resolve their term without the database (WP-04's term lookup)."""
    app = main.create_app(production_settings())
    app.dependency_overrides[courses.requested_term] = lambda: ResolvedTerm("1271", active=True)
    return TestClient(app)


def search(client: TestClient, token: str | None = None) -> int:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    # limit=0 fails validation (422) after the request limit has counted it: no database is needed.
    return client.get("/api/courses/search", params={"limit": 0}, headers=headers).status_code


@pytest.mark.usefixtures("small_standard_limit", "tokens")
def test_anonymous_requests_share_one_allowance_and_signed_in_users_keep_theirs():
    client = catalogue_client()
    assert [search(client) for _ in range(4)] == [422, 422, 422, 429]
    assert search(client, "not-a-real-token") == 429, "a token that does not verify counts as anonymous"
    assert [search(client, "token-of-user_a") for _ in range(3)] == [422, 422, 429]
    assert search(client, "token-of-user_b") == 422


@pytest.mark.usefixtures("small_standard_limit", "tokens")
def test_a_public_route_never_asks_for_sign_in():
    client = catalogue_client()
    # A token that fails verification is not an error on a public route: the request is served as anonymous.
    assert search(client, "expired-or-forged") == 422
    assert search(client, "") == 422


def test_each_app_counts_on_its_own():
    first, second = (TestClient(main.create_app(production_settings())) for _ in range(2))
    for client in (first, second):
        client.app.dependency_overrides[deps.get_current_user] = lambda: AppUser(id=1, clerk_id="user_a")
    assert {first.post("/api/chat/message", json={}).status_code for _ in range(15)} == {422}
    assert second.post("/api/chat/message", json={}).status_code == 422


# ── Request limits: the catalogue ──────────────────────────────────
# The live catalogue (hotfix-frontend Courses.tsx) asks for /sections once per course card that
# scrolls into view, 30 cards a page, and sends the student's token when signed in. It shows a
# refused request as "no sections" on that card until the page reloads, so no refusal is harmless.
SECTIONS = ("GET", "/api/courses/{course_id}/sections")


@pytest.fixture
def mounted_limit(monkeypatch: pytest.MonkeyPatch) -> tuple[Callable[[Request], None], APIRoute, Clock]:
    """The request limit a production app mounts on /sections, counting on a clock the test moves."""
    clock = Clock()
    monkeypatch.setattr(main, "RateLimiter", lambda: RateLimiter(clock))
    app = main.create_app(production_settings())
    route = next(route for route in app.routes
                 if isinstance(route, APIRoute) and route.path == SECTIONS[1] and SECTIONS[0] in route.methods)
    limit = next(dependency.call for dependency in route.dependant.dependencies
                 if getattr(dependency.call, "__name__", "") == "limit_public")
    return limit, route, clock


def section_requests(mounted_limit, token: str | None, cards: int, seconds: float) -> int:
    """Ask for `cards` cards' sections evenly over `seconds`; the number of requests refused."""
    limit, route, clock = mounted_limit
    headers = [(b"authorization", f"Bearer {token}".encode())] if token else []
    refused = 0
    for _ in range(cards):
        try:
            limit(Request({"type": "http", "method": "GET", "headers": headers, "route": route}))
        except HTTPException as error:
            assert error.status_code == 429
            refused += 1
        clock.advance(seconds / cards)
    return refused


@pytest.mark.usefixtures("tokens")
@pytest.mark.parametrize("token", ["token-of-student", None], ids=["signed-in", "anonymous"])
@pytest.mark.parametrize("cards, seconds", [
    (200, 10),  # a long subject scrolled to the end at once
    (300, 60),  # ten pages of cards skimmed in a minute
    (900, 180),  # three minutes of steady skimming
])
def test_skimming_the_catalogue_is_never_refused(mounted_limit, token, cards, seconds):
    assert section_requests(mounted_limit, token, cards, seconds) == 0


@pytest.mark.usefixtures("tokens")
def test_two_anonymous_students_skimming_at_once_are_never_refused(mounted_limit):
    assert section_requests(mounted_limit, None, cards=2 * 300, seconds=60) == 0


@pytest.mark.usefixtures("tokens")
@pytest.mark.parametrize("token", ["token-of-student", None], ids=["signed-in", "anonymous"])
def test_a_flood_of_section_requests_is_still_stopped(mounted_limit, token):
    limits = rate_limit.LIMITS[rate_limit.route_class(*SECTIONS)]
    allowance = (limits.per_user if token else limits.anonymous).requests
    assert section_requests(mounted_limit, token, cards=3 * allowance, seconds=0) == 2 * allowance
