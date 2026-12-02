"""
Redis Cache Client for CourseMatch.

Provides a thin caching layer over Redis, designed for the schedule
and watchlist hot paths. Falls back gracefully when Redis is unavailable
(no REDIS_URL configured, or connection failure).

Usage:
    from coursematch.cache.redis_client import cache_get, cache_set, cache_delete

    data = cache_get("schedule:42:summary")
    if data is None:
        data = _expensive_db_query()
        cache_set("schedule:42:summary", data, ttl=300)
"""

import json
import logging
from typing import Any

import redis

from coursematch.config.settings import settings

log = logging.getLogger(__name__)

# ── Singleton pool ─────────────────────────────────────────────────
_pool: redis.ConnectionPool | None = None
_client: redis.Redis | None = None


def startup_redis() -> None:
    """Initialize the Redis connection pool. Call from FastAPI lifespan."""
    global _pool, _client

    if not settings.redis_url:
        log.info("REDIS_URL not set — caching disabled.")
        return

    try:
        _pool = redis.ConnectionPool.from_url(
            settings.redis_url,
            decode_responses=True,
            max_connections=10,
            socket_connect_timeout=3,
            socket_timeout=2,
            retry_on_timeout=True,
        )
        _client = redis.Redis(connection_pool=_pool)
        _client.ping()
        log.info("Redis connected successfully.")
    except Exception as exc:  # noqa: BLE001  the cache is optional: any failure leaves it off
        log.warning("Redis connection failed — caching disabled: %s", exc)
        _pool = None
        _client = None


def shutdown_redis() -> None:
    """Close the Redis connection pool. Call from FastAPI lifespan."""
    global _pool, _client
    if _pool:
        _pool.disconnect()
        log.info("Redis pool disconnected.")
    _pool = None
    _client = None


def get_redis() -> redis.Redis | None:
    """Return the Redis client, or None if unavailable."""
    return _client


# ── Cache helpers ──────────────────────────────────────────────────

def cache_get(key: str) -> Any | None:
    """Fetch a JSON-serialized value from Redis. Returns None on miss or error."""
    if not _client:
        return None
    try:
        raw = _client.get(key)
        if raw is None:
            return None
        return json.loads(raw)
    except Exception as exc:  # noqa: BLE001  a cache failure is a miss, never an error
        log.debug("cache_get(%s) failed: %s", key, exc)
        return None


def cache_set(key: str, value: Any, ttl: int = 300) -> bool:
    """Store a JSON-serializable value in Redis with a TTL (seconds)."""
    if not _client:
        return False
    try:
        _client.set(key, json.dumps(value, default=str), ex=ttl)
        return True
    except Exception as exc:  # noqa: BLE001  a cache failure is a miss, never an error
        log.debug("cache_set(%s) failed: %s", key, exc)
        return False


def cache_delete(*keys: str) -> int:
    """Delete one or more cache keys. Returns count of keys deleted."""
    if not _client or not keys:
        return 0
    try:
        return _client.delete(*keys)
    except Exception as exc:  # noqa: BLE001  a cache failure is a miss, never an error
        log.debug("cache_delete(%s) failed: %s", keys, exc)
        return 0
