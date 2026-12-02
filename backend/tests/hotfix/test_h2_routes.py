"""H2: the open email route is gone and test-notify exists only behind an explicit flag."""

import importlib

import pytest

import main

ALERT_ROUTE = "/api/alerts/course-opening"
TEST_NOTIFY = "/api/watchlist/test-notify"


def routes(app) -> set[tuple[str, str]]:
    return {(method, route.path) for route in app.routes for method in (getattr(route, "methods", None) or ())}


def paths(app) -> set[str]:
    return {path for _, path in routes(app)}


@pytest.fixture
def reload_main(monkeypatch):
    """Re-import main under a changed environment, and put it back afterwards."""
    def _reload(**env):
        for name in ("ENABLE_TEST_NOTIFY", "ENVIRONMENT"):
            monkeypatch.delenv(name, raising=False)
        for name, value in env.items():
            monkeypatch.setenv(name, value)
        return importlib.reload(main).app

    yield _reload
    monkeypatch.undo()
    importlib.reload(main)


def test_the_alerts_router_is_not_mounted():
    assert not any(path.startswith("/api/alerts") for path in paths(main.app))
    assert ALERT_ROUTE not in main.app.openapi()["paths"]


def test_test_notify_is_off_by_default():
    assert TEST_NOTIFY not in paths(main.app)
    assert TEST_NOTIFY not in main.app.openapi()["paths"]


@pytest.mark.parametrize("environment", [None, "development", "production", "staging", "test"])
def test_environment_alone_never_turns_test_notify_on(reload_main, environment):
    """The old guard registered the route wherever ENVIRONMENT was not 'production',
    and nothing set ENVIRONMENT, so it was live in production."""
    app = reload_main(**({"ENVIRONMENT": environment} if environment else {}))
    assert TEST_NOTIFY not in paths(app)
    assert not any(path.startswith("/api/alerts") for path in paths(app))


@pytest.mark.parametrize("value", ["", "0", "false", "no", "off", "enabled?", "production"])
def test_values_that_do_not_enable_the_flag(reload_main, value):
    assert TEST_NOTIFY not in paths(reload_main(ENABLE_TEST_NOTIFY=value))


@pytest.mark.parametrize("value", ["1", "true", "TRUE", " yes "])
def test_the_explicit_flag_turns_test_notify_on(reload_main, value):
    app = reload_main(ENABLE_TEST_NOTIFY=value)
    assert ("POST", TEST_NOTIFY) in routes(app)
    assert not any(path.startswith("/api/alerts") for path in paths(app)), "the flag never brings the alerts route back"


def test_the_flag_does_not_leak_into_later_imports(reload_main):
    reload_main(ENABLE_TEST_NOTIFY="true")
    assert TEST_NOTIFY not in paths(reload_main())


def test_the_routes_the_frontend_uses_are_still_there():
    expected = {
        ("GET", "/health"),
        ("GET", "/api/terms"),
        ("GET", "/api/courses/search"),
        ("GET", "/api/courses/{course_id}/sections"),
        ("GET", "/api/courses/{course_id}/seats"),
        ("GET", "/api/courses/{course_id}/detail"),
        ("POST", "/api/chat/message"),
        ("POST", "/api/schedules/{schedule_id}/ai-assist"),
        ("POST", "/api/schedules/{schedule_id}/apply-changes"),
        ("GET", "/api/watchlist"),
        ("POST", "/api/watchlist/{item_id}/notify"),
    }
    missing = expected - routes(main.app)
    assert not missing, f"routes lost: {missing}"


def test_the_poller_still_reaches_the_email_service_without_the_route():
    import coursematch.api.watchlist_poller as poller
    from coursematch.api.email_service import CourseOpeningAlert, get_email_service

    assert poller.get_email_service is get_email_service
    assert poller.CourseOpeningAlert is CourseOpeningAlert
