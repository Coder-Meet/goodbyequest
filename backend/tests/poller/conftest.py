"""Fixtures for the watchlist poller, alert email and alert route tests (WP-06).

Nothing here starts the poller's thread with its real cycle, or worker.main's loop, and nothing
reaches UW or Resend:

- `uw`: the real UW client (coursematch.api.uw_api_pool) on a fresh key pool, breaker and caches,
  answering through `responses` what the test offers (tests/poller/fakes.py).
- `resend_api`: Resend's API under the real SDK, with its idempotency keys, refusals and lost answers.
- The database is the shared `app_database`; tests/poller/watch_data.py writes its rows.

Around every test the term list is read again (coursematch.domain.terms keeps it for a minute), and
the poller's per-process "already reported" memos start empty.
"""

from collections.abc import Iterator

import pytest
import responses

from coursematch.api import uw_api_pool, watchlist_poller
from coursematch.domain.terms import clear_term_cache
from tests.poller.fakes import FakeResend, FakeUw

FAKE_UW_KEYS = tuple(f"FAKEKEY{i:025d}" for i in range(3))  # 32 characters, not real keys


@pytest.fixture(autouse=True)
def fresh_process_state(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.setattr(watchlist_poller, "_no_address_reported", set())
    monkeypatch.setattr(watchlist_poller, "_seats_unknown_reported", set())
    monkeypatch.setattr(watchlist_poller, "watch_list", watchlist_poller.WatchList())
    clear_term_cache()
    yield
    clear_term_cache()


@pytest.fixture
def uw(monkeypatch: pytest.MonkeyPatch) -> Iterator[FakeUw]:
    monkeypatch.setattr(uw_api_pool, "_pool", uw_api_pool.KeyPool(FAKE_UW_KEYS, rate_per_s=1e6, burst=10**6))
    monkeypatch.setattr(uw_api_pool, "_breaker", uw_api_pool.CircuitBreaker())
    monkeypatch.setattr(uw_api_pool, "_cache", uw_api_pool.TtlCache(512))
    monkeypatch.setattr(uw_api_pool, "_course_lists", uw_api_pool.TtlCache(1024))
    with responses.RequestsMock(assert_all_requests_are_fired=False) as mock:
        yield FakeUw(mock)


@pytest.fixture
def resend_api(monkeypatch: pytest.MonkeyPatch) -> FakeResend:
    """Email switched on with a placeholder key, and Resend's send endpoint played by FakeResend under the
    real SDK."""
    import resend

    from coursematch.config.settings import settings

    fake = FakeResend()
    monkeypatch.setattr(settings, "resend_api_key", "re_test_placeholder")
    monkeypatch.setattr(resend, "api_key", None)
    monkeypatch.setattr(resend, "api_url", "https://api.resend.com")
    monkeypatch.setattr(resend, "default_http_client", fake)
    return fake
