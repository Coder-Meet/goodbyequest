"""Operations routes: GET /health/data.

    from coursematch.api.ops import ops_router
    app.include_router(ops_router)

/health/data answers 200 when every scheduled job's data is fresh, every
process is beating and every content check passes, and 503 otherwise, with the
problems named (coursematch.ops.data_health). It is for the external uptime
check, not for Cloud Run probes or the deploy gate: stale data must never stop
a deploy or restart an instance. /readyz (app shell) covers those.

The route is a plain `def`, so FastAPI runs it in its thread pool and a slow
database never holds the event loop (B-30). The report is kept for
REPORT_CACHE_SECONDS: the route needs no login, and a burst of requests then
costs one round of queries, not one per request.
"""

import datetime as dt
import logging
import threading
import time
from collections.abc import Callable

from fastapi import APIRouter, Response
from sqlalchemy.engine import Engine
from sqlalchemy.exc import SQLAlchemyError

from coursematch.database import connection
from coursematch.ops.data_health import DataHealth, build_report, unavailable

log = logging.getLogger(__name__)

REPORT_CACHE_SECONDS = 30.0


class _ReportCache:
    """The last report, rebuilt once it is `max_age` seconds old. One build at a time."""

    def __init__(self, build: Callable[[], DataHealth], max_age: float, clock: Callable[[], float]):
        self._build = build
        self._max_age = max_age
        self._clock = clock
        self._lock = threading.Lock()
        self._report: DataHealth | None = None
        self._built_at = 0.0

    def get(self) -> DataHealth:
        with self._lock:
            now = self._clock()
            if self._report is None or now - self._built_at >= self._max_age:
                self._report = self._build()
                self._built_at = now
            return self._report


def make_ops_router(
    *,
    bind: Engine | None = None,
    cache_seconds: float = REPORT_CACHE_SECONDS,
    clock: Callable[[], float] = time.monotonic,
) -> APIRouter:
    """The ops routes, reading `bind` (default: the app's engine) and caching for `cache_seconds`."""

    def build() -> DataHealth:
        now = dt.datetime.now(dt.UTC)
        try:
            with (bind or connection.engine).connect() as conn:
                return build_report(conn, now)
        except SQLAlchemyError as exc:
            log.error("Data health could not be read: %s: %s", type(exc).__name__, exc)
            return unavailable(now)

    cache = _ReportCache(build, cache_seconds, clock)
    router = APIRouter(tags=["ops"])

    @router.get(
        "/health/data",
        response_model=DataHealth,
        responses={503: {"model": DataHealth, "description": "Something is past its limit, or unreadable"}},
    )
    def data_health(response: Response) -> DataHealth:
        report = cache.get()
        response.status_code = 200 if report.status == "ok" else 503
        response.headers["Cache-Control"] = "no-store"
        return report

    return router


ops_router = make_ops_router()
