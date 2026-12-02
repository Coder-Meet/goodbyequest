"""
Request limits, enforced by FastAPI dependencies that main.create_app mounts on each router.

The old RateLimitMiddleware was removed on purpose (commit abd90c0, 2026-03-13): stacked
BaseHTTPMiddleware layers left requests hanging, and it fell back to the client address, which
behind Vercel's rewrite and Cloud Run is a proxy's, so most users shared one bucket. This one is a
dependency, and it keys each request on who it is for:

- on a router whose routes need sign-in, the user get_current_user found. A request without a
  valid token is answered 401 there before it is counted, and a refused request has already
  been through get_current_user;
- on a public router, the user of a bearer token that verifies, else one allowance that all
  anonymous traffic shares. Never an address and never X-Forwarded-For: the left-most hop is
  whatever the caller wrote, and the right-most is Vercel's address for every user.

The limits stop floods; they are not how the UW API is protected (uw_api_pool's process-wide
rate budget, circuit breaker and 404 cache do that). They are sized against the heaviest legitimate pattern, the
catalogue, which asks for one course's sections per card that scrolls into view: hundreds of
requests a minute from one student. Model calls are the only routes held tighter. Counters live in
the process: with at most five Cloud Run instances a limit can be reached up to five times over,
which is acceptable for caps of this kind. A counter whose allowance has fully refilled is
dropped, so memory follows the active users only.
"""

import logging
import math
import threading
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass
from enum import StrEnum
from types import MappingProxyType
from typing import Annotated

from fastapi import Depends, HTTPException, Request, status
from fastapi.routing import APIRoute

from coursematch.api import deps
from coursematch.database.models import AppUser

log = logging.getLogger(__name__)

_NS_PER_SECOND = 1_000_000_000


@dataclass(frozen=True)
class Limit:
    """At most `requests` requests in any `per_seconds` seconds, all of them at once if need be."""

    requests: int
    per_seconds: int

    def __post_init__(self) -> None:
        if self.requests < 1 or self.per_seconds < 1:
            raise ValueError(f"a limit needs at least one request and a window of at least one second, not {self}")

    @property
    def interval_ns(self) -> int:
        """How long one request's share of the allowance takes to come back."""
        return self.per_seconds * _NS_PER_SECOND // self.requests

    @property
    def burst_ns(self) -> int:
        return self.per_seconds * _NS_PER_SECOND - self.interval_ns


class RouteClass(StrEnum):
    MODEL = "model"  # a model call or a PDF extraction per request
    STANDARD = "standard"  # everything else


@dataclass(frozen=True)
class ClassLimits:
    per_user: Limit
    anonymous: Limit  # shared by every request without a verified token


LIMITS: Mapping[RouteClass, ClassLimits] = MappingProxyType({
    # A chat answer takes 5 to 45 s, so a person sends a few a minute. Every model route is on a
    # signed-in router, where anonymous requests get 401 uncounted, so the anonymous limit only
    # matters if one moves to a public router: it must not be unlimited there.
    RouteClass.MODEL: ClassLimits(per_user=Limit(15, 60), anonymous=Limit(15, 60)),
    # The catalogue asks for each card's sections as it scrolls into view, 30 cards a page:
    # skimming a long subject is a few hundred requests in a minute. 600 at once, then 10 a
    # second, leaves room for that; tests/app replays it. Anonymous visitors share twice that.
    RouteClass.STANDARD: ClassLimits(per_user=Limit(600, 60), anonymous=Limit(1200, 60)),
})

# (method, route path) of the model routes. tests/app checks that each still names a route the
# app serves, so a renamed route cannot drop out of its class unnoticed.
MODEL_ROUTES = frozenset({
    ("POST", "/api/chat/message"),
    ("POST", "/api/chat/upload"),
    ("POST", "/api/schedules/{schedule_id}/ai-assist"),
})


def route_class(method: str, path: str) -> RouteClass:
    """The class of the route that serves `method` on the path template `path`."""
    return RouteClass.MODEL if (method, path) in MODEL_ROUTES else RouteClass.STANDARD


@dataclass(frozen=True)
class Verdict:
    allowed: bool
    retry_after_s: float = 0.0  # when refused: seconds until one more request would be allowed
    # The first refusal since this key's allowance was last whole. A flood above the limit is let
    # through one interval at a time, so "since last allowed" would flag (and log) every interval.
    first_refusal: bool = False


class RateLimiter:
    """Counters per key, by the generic cell rate algorithm.

    Each key keeps one number, the time at which its allowance will be whole again. A request
    is allowed while that time is less than one window ahead, and moves it one interval on.
    Times are integer nanoseconds, so a limit allows exactly its number of requests.
    """

    def __init__(self, clock: Callable[[], int] = time.monotonic_ns, sweep_every: int = 1024) -> None:
        self._clock = clock
        self._sweep_every = sweep_every
        self._lock = threading.Lock()
        self._refilled_at: dict[str, int] = {}
        self._refusing: set[str] = set()
        self._hits_since_sweep = 0

    def hit(self, key: str, limit: Limit) -> Verdict:
        """Count one request for `key` under `limit`, unless that would exceed it."""
        with self._lock:
            now = self._clock()
            self._hits_since_sweep += 1
            if self._hits_since_sweep >= self._sweep_every:
                self._sweep(now)
            refilled_at = self._refilled_at.get(key, now)
            if refilled_at <= now:
                # Whole again: a refusal from here on starts a new run of them.
                refilled_at = now
                self._refusing.discard(key)
            allowed_from = refilled_at - limit.burst_ns
            if now < allowed_from:
                first = key not in self._refusing
                self._refusing.add(key)
                return Verdict(False, (allowed_from - now) / _NS_PER_SECOND, first)
            self._refilled_at[key] = refilled_at + limit.interval_ns
            return Verdict(True)

    def tracked_keys(self) -> int:
        with self._lock:
            return len(self._refilled_at)

    def _sweep(self, now: int) -> None:
        """Forget keys whose allowance is whole again: a new counter would be the same."""
        self._hits_since_sweep = 0
        idle = [key for key, refilled_at in self._refilled_at.items() if refilled_at <= now]
        for key in idle:
            del self._refilled_at[key]
            self._refusing.discard(key)


def _enforce(limiter: RateLimiter, request: Request, clerk_id: str | None) -> None:
    route: APIRoute = request.scope["route"]
    kind = route_class(request.method, route.path)
    limits = LIMITS[kind]
    if clerk_id is None:
        key, limit = f"{kind}:anonymous", limits.anonymous
    else:
        key, limit = f"{kind}:user:{clerk_id}", limits.per_user
    verdict = limiter.hit(key, limit)
    if verdict.allowed:
        return
    if verdict.first_refusal:
        log.warning("Request limit reached for %s (%d per %d s)", key, limit.requests, limit.per_seconds)
    retry_after = max(1, math.ceil(verdict.retry_after_s))
    raise HTTPException(
        status_code=status.HTTP_429_TOO_MANY_REQUESTS,
        detail=f"Too many requests. Try again in {retry_after} s.",
        headers={"Retry-After": str(retry_after)},
    )


def _verified_clerk_id(request: Request) -> str | None:
    """The Clerk user id of a bearer token that verifies, else None."""
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token.strip():
        return None
    try:
        claims = deps.decode_clerk_token(token.strip())
    except HTTPException:
        return None
    subject = claims.get("sub")
    return subject if isinstance(subject, str) and subject else None


def signed_in_limit(limiter: RateLimiter) -> Callable[..., None]:
    """The dependency for routers whose every route needs a signed-in user.

    It takes the user from get_current_user, which FastAPI then shares with the route, so the
    token is verified once.
    """

    def limit_signed_in(request: Request, user: Annotated[AppUser, Depends(deps.get_current_user)]) -> None:
        _enforce(limiter, request, user.clerk_id)

    return limit_signed_in


def public_limit(limiter: RateLimiter) -> Callable[..., None]:
    """The dependency for routers that serve anonymous requests: a verified token gets its user's allowance."""

    def limit_public(request: Request) -> None:
        _enforce(limiter, request, _verified_clerk_id(request))

    return limit_public
