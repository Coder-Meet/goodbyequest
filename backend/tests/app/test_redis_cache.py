"""The schedule cache is optional: without Redis, or with Redis down, every call is a miss and nothing fails (D-13)."""

from collections.abc import Iterator

import pytest

from coursematch.cache import redis_client
from coursematch.config.settings import settings


@pytest.fixture
def cache() -> Iterator[None]:
    yield
    redis_client.shutdown_redis()


def assert_every_call_misses() -> None:
    assert redis_client.get_redis() is None
    assert redis_client.cache_set("schedule:1:summary", {"courses": 3}) is False
    assert redis_client.cache_get("schedule:1:summary") is None
    assert redis_client.cache_delete("schedule:1:summary") == 0


def test_without_a_redis_url_caching_is_off(cache, monkeypatch):
    monkeypatch.setattr(settings, "redis_url", "")
    redis_client.startup_redis()
    assert_every_call_misses()


def test_an_unreachable_redis_leaves_caching_off(cache, monkeypatch, caplog):
    monkeypatch.setattr(settings, "redis_url", "redis://127.0.0.1:9/0")  # nothing listens on port 9
    redis_client.startup_redis()
    assert "caching disabled" in caplog.text
    assert_every_call_misses()
