"""Fixtures for the course, term and professor route tests (WP-04).

These tests run in the one session with every other folder and use the shared
fixtures of tests/conftest.py (`api_client`, `app_database`, `signed_in_user`).
UW is never reached:

- `uw` replaces the UW client's get_class_schedule as the course routes see
  it, with a FakeUw that answers what the test scripts and records each call.
  The untyped wrapper the routes no longer use fails the test if called.
- `uw_http` keeps the real client and plays answers at the HTTP level with
  `responses`, from a fresh key pool, breaker and caches; anything a test did
  not add fails as if UW were down.

The term list is cached per process (coursematch.domain.terms); it is emptied
around every test, so each test reads the supported_terms of its own database.
"""

from collections.abc import Iterator
from typing import TYPE_CHECKING, Any

import pytest

from coursematch.api import courses
from coursematch.domain.terms import clear_term_cache
from tests.courses.course_data import FakeUw

if TYPE_CHECKING:
    import responses

FAKE_KEYS = tuple(f"FAKEKEY{i:025d}" for i in range(3))  # 32 characters, not real keys


@pytest.fixture(autouse=True)
def fresh_term_cache() -> Iterator[None]:
    clear_term_cache()
    yield
    clear_term_cache()


def _untyped_fetch(*args: Any, **kwargs: Any) -> None:
    raise AssertionError("the course routes asked UW through get_schedule_by_course, which hides why a fetch failed")


@pytest.fixture
def uw(monkeypatch: pytest.MonkeyPatch) -> FakeUw:
    fake = FakeUw()
    monkeypatch.setattr(courses, "get_class_schedule", fake)
    monkeypatch.setattr(courses, "get_schedule_by_course", _untyped_fetch)
    return fake


@pytest.fixture
def uw_http(monkeypatch: pytest.MonkeyPatch) -> Iterator["responses.RequestsMock"]:
    import responses  # a development requirement; the production image does not have it

    from coursematch.api import uw_api_pool

    monkeypatch.setattr(uw_api_pool, "_pool", uw_api_pool.KeyPool(FAKE_KEYS, rate_per_s=1e6, burst=10**6))
    monkeypatch.setattr(uw_api_pool, "_breaker", uw_api_pool.CircuitBreaker())
    monkeypatch.setattr(uw_api_pool, "_cache", uw_api_pool.TtlCache(512))
    monkeypatch.setattr(uw_api_pool, "_course_lists", uw_api_pool.TtlCache(1024))
    with responses.RequestsMock(assert_all_requests_are_fired=False) as mock:
        yield mock
