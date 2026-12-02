"""Every route that acts for a user refuses a request without a token; the rest are public on purpose.

A route is protected when `get_current_user` is somewhere in its dependencies.
Each protected route is called with no Authorization header and must answer
401 before its handler runs (no database is reachable here, so a handler that
ran would fail with 500). The routes that do not ask for a user are listed
below; a new route that is neither protected nor listed fails the test, so
going public is always a reviewed decision (B-05, B-27).
"""

import re

from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute
from fastapi.testclient import TestClient

PUBLIC_ROUTES = frozenset({
    ("GET", "/health"),
    ("GET", "/health/data"),  # data freshness for the uptime check (WP-11, mounted by WP-07)
    ("GET", "/livez"),  # liveness probe (WP-07)
    ("GET", "/readyz"),  # deploy gate and uptime check (WP-07)
    ("GET", "/api/ping"),
    ("GET", "/api/terms"),  # the selected term is personal when a token is sent, optional otherwise
    ("GET", "/api/courses/suggest"),
    ("GET", "/api/courses/search"),
    ("GET", "/api/courses/{course_id}"),
    ("GET", "/api/courses/{course_id}/sections"),
    ("GET", "/api/courses/{course_id}/seats"),
    ("GET", "/api/courses/{course_id}/professors"),
    ("GET", "/api/courses/{course_id}/detail"),
    ("GET", "/api/professors/{professor_id}"),
})
PATH_PARAMETER = re.compile(r"\{[^}]+\}")


def requires_sign_in(dependant: Dependant) -> bool:
    from coursematch.api.deps import get_current_user

    return any(dep.call is get_current_user or requires_sign_in(dep) for dep in dependant.dependencies)


def api_routes() -> list[APIRoute]:
    import main

    return [route for route in main.app.routes if isinstance(route, APIRoute)]


def test_the_routes_without_sign_in_are_exactly_the_public_ones():
    public = {(method, route.path) for route in api_routes() if not requires_sign_in(route.dependant)
              for method in route.methods}
    assert public == PUBLIC_ROUTES, (
        f"newly public: {sorted(public - PUBLIC_ROUTES)}; now protected or gone: {sorted(PUBLIC_ROUTES - public)}. "
        "A route that acts for a user depends on get_current_user; a public one is added to PUBLIC_ROUTES."
    )


def test_every_protected_route_answers_401_without_a_token():
    import main

    client = TestClient(main.app, raise_server_exceptions=False)
    protected = [(method, route.path) for route in api_routes() if requires_sign_in(route.dependant)
                 for method in sorted(route.methods)]
    assert len(protected) >= 25, "the app lost most of its routes"

    answers = {(method, path): client.request(method, PATH_PARAMETER.sub("1", path)).status_code
               for method, path in protected}
    wrong = {route: status for route, status in answers.items() if status != 401}
    assert not wrong, f"protected routes that did not answer 401 without a token: {wrong}"
