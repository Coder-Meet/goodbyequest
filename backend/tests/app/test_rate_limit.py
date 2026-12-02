"""The request limiter's counting, on a clock the test moves (B-27)."""

import threading

import pytest

from coursematch.api.rate_limit import Limit, RateLimiter, RouteClass, route_class
from tests.app.support import Clock


@pytest.fixture
def clock() -> Clock:
    return Clock()


def allowed_in_a_row(limiter: RateLimiter, key: str, limit: Limit, attempts: int) -> int:
    return sum(limiter.hit(key, limit).allowed for _ in range(attempts))


@pytest.mark.parametrize("limit", [Limit(1, 1), Limit(7, 60), Limit(15, 60), Limit(120, 60), Limit(600, 60)])
def test_a_limit_allows_exactly_its_number_of_requests_at_once(clock, limit):
    limiter = RateLimiter(clock)
    assert allowed_in_a_row(limiter, "k", limit, limit.requests + 5) == limit.requests


def test_the_allowance_comes_back_one_interval_at_a_time(clock):
    limiter, limit = RateLimiter(clock), Limit(15, 60)  # one request back every 4 s
    assert allowed_in_a_row(limiter, "k", limit, 15) == 15

    refused = limiter.hit("k", limit)
    assert not refused.allowed and refused.retry_after_s == pytest.approx(4.0)

    clock.advance(3.5)
    assert limiter.hit("k", limit).retry_after_s == pytest.approx(0.5)
    clock.advance(0.5)
    assert limiter.hit("k", limit).allowed
    assert not limiter.hit("k", limit).allowed

    clock.advance(60)
    assert allowed_in_a_row(limiter, "k", limit, 20) == 15, "a full window refills the whole allowance, no more"


def test_requests_spread_over_the_window_are_all_allowed(clock):
    limiter, limit = RateLimiter(clock), Limit(15, 60)
    for _ in range(100):
        assert limiter.hit("k", limit).allowed
        clock.advance(4)


def test_keys_are_counted_apart(clock):
    limiter, limit = RateLimiter(clock), Limit(2, 60)
    assert allowed_in_a_row(limiter, "user:a", limit, 5) == 2
    assert allowed_in_a_row(limiter, "user:b", limit, 5) == 2


def test_only_the_first_refusal_in_a_row_is_flagged(clock):
    limiter, limit = RateLimiter(clock), Limit(1, 10)
    assert limiter.hit("k", limit).allowed
    assert [limiter.hit("k", limit).first_refusal for _ in range(3)] == [True, False, False]
    clock.advance(10)
    assert limiter.hit("k", limit).allowed
    assert limiter.hit("k", limit).first_refusal is True


def test_a_sustained_flood_flags_one_refusal(clock):
    limiter, limit = RateLimiter(clock), Limit(15, 60)
    flagged = allowed = 0
    for _ in range(600):  # ten a second for a minute, after the allowance is spent
        verdict = limiter.hit("k", limit)
        flagged += verdict.first_refusal
        allowed += verdict.allowed
        clock.advance(0.1)
    assert allowed == 15 + 14, "the 15 at once, then one every 4 s"
    assert flagged == 1, "requests let through as the allowance comes back do not start a new run"


def test_a_key_whose_allowance_is_whole_again_is_forgotten(clock):
    limiter, limit = RateLimiter(clock, sweep_every=1), Limit(5, 60)
    limiter.hit("idle", limit)
    limiter.hit("busy", limit)
    clock.advance(12)  # "idle" used one request, back after 12 s
    allowed_in_a_row(limiter, "busy", limit, 3)
    assert limiter.tracked_keys() == 1


def test_a_key_still_counting_is_kept(clock):
    limiter, limit = RateLimiter(clock, sweep_every=1), Limit(5, 60)
    allowed_in_a_row(limiter, "k", limit, 5)
    clock.advance(30)
    limiter.hit("other", limit)
    assert limiter.tracked_keys() == 2
    assert allowed_in_a_row(limiter, "k", limit, 5) == 2, "the sweep must not hand back a fresh allowance"


def test_requests_from_many_threads_never_exceed_the_limit():
    limiter, limit = RateLimiter(), Limit(100, 3600)  # one request back every 36 s: none comes back here
    start = threading.Barrier(8)
    allowed: list[int] = []

    def worker() -> None:
        start.wait()
        allowed.append(allowed_in_a_row(limiter, "shared", limit, 50))

    threads = [threading.Thread(target=worker) for _ in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sum(allowed) == 100


@pytest.mark.parametrize("requests, per_seconds", [(0, 60), (5, 0), (-1, 60)])
def test_a_limit_that_allows_nothing_is_refused(requests, per_seconds):
    with pytest.raises(ValueError):
        Limit(requests, per_seconds)


@pytest.mark.parametrize("method, path, expected", [
    ("POST", "/api/chat/message", RouteClass.MODEL),
    ("POST", "/api/chat/upload", RouteClass.MODEL),
    ("POST", "/api/schedules/{schedule_id}/ai-assist", RouteClass.MODEL),
    ("GET", "/api/courses/{course_id}/sections", RouteClass.STANDARD),
    ("GET", "/api/courses/{course_id}/detail", RouteClass.STANDARD),
    ("GET", "/api/courses/search", RouteClass.STANDARD),
    ("GET", "/api/chat/threads", RouteClass.STANDARD),
    ("GET", "/api/chat/message", RouteClass.STANDARD),  # the method is part of the route
])
def test_routes_fall_in_their_class(method, path, expected):
    assert route_class(method, path) is expected
