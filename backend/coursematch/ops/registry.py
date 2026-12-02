"""The jobs and long-running processes that exist, and the limits they are judged by.

This is the contract with the packages that run them (the sync and cron jobs,
the derived-data jobs, the watchlist poller): job_run() and beat() refuse a
name that is not here, so a typo fails at once instead of leaving a job
unwatched. GET /health/data reports every scheduled job here, so a scheduled
name that nothing runs shows as "never succeeded" until it does.

A job's `interval` is how often cron starts it; its data is stale once its last
success is older than twice that. `min_rows` is the fewest rows a successful
run can have written ("rows" = inserted, updated or marked); fewer means the
run did nothing it was meant to do. `checks` are its dataset's content checks,
run when it finishes.

Jobs run by hand have no interval: they are recorded and judged, never reported
as stale, and they send no dead-man's-switch signals.
"""

import datetime as dt
import re
from dataclasses import dataclass

from coursematch.ops import data_checks as checks
from coursematch.ops.data_checks import Check

HOUR = dt.timedelta(hours=1)
DAY = dt.timedelta(days=1)
# Cron's "1st of the month": at most 31 days between runs.
MONTH = dt.timedelta(days=31)

_NAME = re.compile(r"^[a-z][a-z0-9-]*$")


class UnknownJob(ValueError):
    """A job or process name that is not in the registry."""


@dataclass(frozen=True)
class Job:
    name: str
    dataset: str
    per_term: bool
    interval: dt.timedelta | None
    min_rows: int
    checks: tuple[Check, ...] = ()

    def __post_init__(self) -> None:
        if not _NAME.match(self.name):
            raise ValueError(f"{self.name!r} is not a job name (lowercase letters, digits and -)")
        if any(check.per_term != self.per_term for check in self.checks):
            raise ValueError(f"job {self.name}: its checks must be per term exactly when the job is")

    @property
    def stale_after(self) -> dt.timedelta | None:
        return None if self.interval is None else 2 * self.interval


@dataclass(frozen=True)
class Process:
    """A long-running process that proves it is alive with beat() after each cycle."""

    name: str
    stale_after: dt.timedelta

    def __post_init__(self) -> None:
        if not _NAME.match(self.name):
            raise ValueError(f"{self.name!r} is not a process name (lowercase letters, digits and -)")


# ── Scheduled ──────────────────────────────────────────────────────
SYNC_SECTIONS = Job(
    "sync-sections", dataset="sections", per_term=True, interval=DAY, min_rows=1,
    checks=(checks.SECTIONS_PRESENT, checks.SECTIONS_DAYS_WITHOUT_TIME, checks.SECTIONS_WITHOUT_COMPONENT),
)
# Every three hours from 12:50 to 03:50 UTC (worker/crontab): the longest gap is nine hours, overnight.
# Pages refresh what they show on demand, so the warm-up is only a head start; hourly kept the
# database awake for nothing.
WARM_CACHE = Job("warm-cache", dataset="seats", per_term=True, interval=dt.timedelta(hours=9), min_rows=1)
CATALOG_SYNC = Job(
    "catalog-sync", dataset="courses", per_term=False, interval=DAY, min_rows=1,
    checks=(checks.COURSES_WITHOUT_TITLE, checks.COURSES_WITHOUT_DESCRIPTION),
)
IMPORTANT_DATES = Job(
    "important-dates", dataset="important_dates", per_term=False, interval=DAY, min_rows=1,
    checks=(checks.DATES_WITH_START,),
)
# Refreshes only rows whose vector has drifted from their text: zero is a normal day.
SEARCH_VECTORS = Job("search-vectors", dataset="search_vectors", per_term=False, interval=DAY, min_rows=0)
COURSE_GRAPH = Job("course-graph", dataset="course_graph", per_term=False, interval=DAY, min_rows=1)
# Re-embeds only changed text: zero is a normal day, and the check catches a run that skipped work.
EMBEDDINGS = Job(
    "embeddings", dataset="embeddings", per_term=False, interval=DAY, min_rows=0,
    checks=(checks.COURSES_WITHOUT_EMBEDDING,),
)
UWFLOW = Job(
    "uwflow", dataset="ratings", per_term=False, interval=MONTH, min_rows=1,
    checks=(checks.RATINGS_AGE,),
)

# ── By hand ────────────────────────────────────────────────────────
SCHEDULE_HISTORY = Job("schedule-history", dataset="sections", per_term=True, interval=None, min_rows=0)
CATALOG_HISTORY = Job("catalog-history", dataset="courses", per_term=False, interval=None, min_rows=0)
PREREQS = Job("prereqs", dataset="courses", per_term=False, interval=None, min_rows=0)

JOBS: dict[str, Job] = {
    job.name: job
    for job in (
        SYNC_SECTIONS, WARM_CACHE, CATALOG_SYNC, IMPORTANT_DATES, SEARCH_VECTORS, COURSE_GRAPH,
        EMBEDDINGS, UWFLOW, SCHEDULE_HISTORY, CATALOG_HISTORY, PREREQS,
    )
}
SCHEDULED_JOBS: tuple[Job, ...] = tuple(job for job in JOBS.values() if job.interval is not None)

# Checks that no job is judged by, because no job writes what they measure:
# credits come from no scheduled source until decision D-69. GET /health/data
# still reports them.
STANDALONE_CHECKS: tuple[Check, ...] = (checks.COURSES_WITHOUT_CREDITS,)

# ── Processes ──────────────────────────────────────────────────────
# The poller cycles every ~60 s but records its heartbeat only when it reads the
# database, every 15 minutes (watchlist_poller.WATCH_LIST_REFRESH_SECONDS), so the
# database can sleep in between. Stale after three missed reads. A stuck poller is
# restarted sooner, by worker/main.py (watchlist_poller.STALL_LIMIT).
WATCHLIST_POLLER = Process("watchlist-poller", stale_after=dt.timedelta(minutes=45))

PROCESSES: dict[str, Process] = {WATCHLIST_POLLER.name: WATCHLIST_POLLER}


def get_job(name: str) -> Job:
    try:
        return JOBS[name]
    except KeyError:
        raise UnknownJob(f"{name!r} is not a job in coursematch/ops/registry.py") from None


def get_process(name: str) -> Process:
    try:
        return PROCESSES[name]
    except KeyError:
        raise UnknownJob(f"{name!r} is not a process in coursematch/ops/registry.py") from None
