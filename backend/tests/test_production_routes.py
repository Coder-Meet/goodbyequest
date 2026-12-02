"""In production the app registers no development route (B-05).

The test-notify route sends real email and switches the caller's alerts off.
It was registered wherever ENVIRONMENT was unset, which included production.
The app is imported in a process of its own with ENVIRONMENT=production
(tests/contract/app_probe.py), because what it registers is decided at import.
"""

import re

from tests.contract.app_probe import snapshot

# A path segment that is, or starts or ends with, "test", "debug" or "dev": /api/watchlist/test-notify.
DEV_ROUTE = re.compile(r"/(?:[^/]*[-_])?(?:test|debug|dev)(?:[-_][^/]*)?(?=/|$)")


def dev_routes(routes: frozenset[tuple[str, str]]) -> list[tuple[str, str]]:
    return sorted(route for route in routes if DEV_ROUTE.search(route[1]))


def test_the_pattern_recognises_development_routes_only():
    routes = frozenset({
        ("POST", "/api/watchlist/test-notify"), ("GET", "/debug"), ("GET", "/api/dev_tools/reset"),
        ("GET", "/api/courses/{course_id}/detail"), ("GET", "/api/latest"), ("GET", "/api/devices"),
        ("GET", "/api/contest-entries"),
    })
    assert dev_routes(routes) == [("GET", "/api/dev_tools/reset"), ("GET", "/debug"), ("POST", "/api/watchlist/test-notify")]


def test_production_registers_no_development_route():
    production = snapshot().routes
    assert ("POST", "/api/chat/message") in production
    assert not dev_routes(production)


def test_production_registers_no_development_route_even_when_one_is_switched_on():
    assert not dev_routes(snapshot((("ENABLE_TEST_NOTIFY", "1"),)).routes)
