"""Fixtures for the sync and cron tests: UW played back through the real client, and the test database.

Nothing here reaches UW or production: `uw` answers at UW's URLs with
`responses` (anything it was not told to answer fails as if UW were down), and
`sync_db` is the shared `app_database` fixture, a fresh copy of the migrated
template on the disposable server, with the app's engine and sessions pointed
at it.
"""

from collections.abc import Iterator

import pytest
import responses
from sqlalchemy import Engine

from tests.sync.support import FakeUw

FAKE_KEYS = tuple(f"SYNCTESTKEY{i:021d}" for i in range(20))  # 32 characters each, not real keys


@pytest.fixture(autouse=True)
def _fresh_term_cache() -> Iterator[None]:
    from coursematch.domain.terms import clear_term_cache

    clear_term_cache()
    yield
    clear_term_cache()


@pytest.fixture
def uw(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeUw]:
    """UW OpenData played back, with a fresh client state: fake keys, a budget too large to bind, no retry pauses."""
    from coursematch.api import uw_api_pool
    from coursematch.pipeline.scrapers.opendataapi import OpenDataFetcher

    monkeypatch.setattr(uw_api_pool, "_pool", uw_api_pool.KeyPool(FAKE_KEYS, rate_per_s=1e6, burst=10**6))
    monkeypatch.setattr(uw_api_pool, "_breaker", uw_api_pool.CircuitBreaker())
    monkeypatch.setattr(uw_api_pool, "_cache", uw_api_pool.TtlCache(512))
    monkeypatch.setattr(uw_api_pool, "_course_lists", uw_api_pool.TtlCache(1024))
    monkeypatch.setattr(uw_api_pool, "_RETRY_PAUSE_S", 0.0)
    monkeypatch.setattr(OpenDataFetcher, "RETRY_PAUSES", (0.0, 0.0))
    with responses.RequestsMock(assert_all_requests_are_fired=False) as mock:
        yield FakeUw(mock)


@pytest.fixture
def sync_db(app_database: Engine) -> Engine:
    """The test database, with the app pointed at it. supported_terms holds the baseline's rows (1271 active)."""
    return app_database
