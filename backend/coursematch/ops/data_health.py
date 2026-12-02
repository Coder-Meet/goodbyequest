"""The report behind GET /health/data: is every dataset fresh and plausible right now?

For each scheduled job (coursematch.ops.registry), and for each active term
when the job runs per term:
- when it last succeeded, read from job_runs. Never from sections.last_updated
  or any other data column: warm-cache stamps rows it does not repair, so a
  data timestamp can look fresh while the data is wrong;
- whether that is older than the job's limit (twice its interval);
- the current result of its dataset's content checks.

Then each long-running process's last heartbeat against its limit, and the
checks no job is judged by. Anything past its limit is a problem, and one
problem makes the status "failing" (HTTP 503 from the route).

The report holds no error text: it is public, and job errors can quote data
or hostnames. Errors stay in job_runs and the logs.
"""

import datetime as dt
from collections.abc import Iterable
from typing import Literal

from pydantic import BaseModel
from sqlalchemy import bindparam, text
from sqlalchemy.engine import Connection

from coursematch.ops.data_checks import Check, CheckResult, Snapshot
from coursematch.ops.registry import PROCESSES, SCHEDULED_JOBS, STANDALONE_CHECKS, Job


class CheckReport(BaseModel):
    check: str
    term: str | None
    value: float | None
    limit: float
    ok: bool
    summary: str


class JobReport(BaseModel):
    job: str
    dataset: str
    term: str | None
    last_success_at: dt.datetime | None
    age_seconds: float | None
    limit_seconds: float
    last_failure_at: dt.datetime | None
    unfinished_run_started_at: dt.datetime | None
    fresh: bool
    checks: list[CheckReport]


class HeartbeatReport(BaseModel):
    name: str
    last_beat_at: dt.datetime | None
    age_seconds: float | None
    limit_seconds: float
    fresh: bool


class DataHealth(BaseModel):
    status: Literal["ok", "failing", "unavailable"]
    checked_at: dt.datetime
    problems: list[str]
    jobs: list[JobReport]
    heartbeats: list[HeartbeatReport]
    checks: list[CheckReport]


def unavailable(now: dt.datetime) -> DataHealth:
    """The report when the database cannot be read: nothing can be vouched for."""
    return DataHealth(
        status="unavailable", checked_at=now, problems=["the database could not be read"],
        jobs=[], heartbeats=[], checks=[],
    )


# (last success, last failure, start of the newest run that never finished)
_RunTimes = tuple[dt.datetime | None, dt.datetime | None, dt.datetime | None]
_NO_RUNS: _RunTimes = (None, None, None)


def build_report(conn: Connection, now: dt.datetime) -> DataHealth:
    """Judge every scheduled job, process and standalone check as of `now` (timezone-aware)."""
    snapshot = Snapshot(conn, now)
    problems: list[str] = []

    active_terms = _active_terms(conn)
    if not active_terms:
        problems.append("supported_terms has no active term")

    runs = _latest_runs(conn, [job.name for job in SCHEDULED_JOBS])
    jobs: list[JobReport] = []
    for job in SCHEDULED_JOBS:
        for term in active_terms if job.per_term else [None]:
            report = _job_report(job, term, runs.get((job.name, term), _NO_RUNS), snapshot)
            jobs.append(report)
            if not report.fresh:
                problems.append(_staleness(report))
            problems.extend(check.summary for check in report.checks if not check.ok)

    heartbeats = _heartbeat_reports(conn, now)
    problems.extend(_staleness_of_beat(report) for report in heartbeats if not report.fresh)

    standalone = _check_reports(STANDALONE_CHECKS, snapshot, None)
    problems.extend(check.summary for check in standalone if not check.ok)

    return DataHealth(
        status="failing" if problems else "ok", checked_at=now, problems=problems,
        jobs=jobs, heartbeats=heartbeats, checks=standalone,
    )


def _active_terms(conn: Connection) -> list[str]:
    return list(conn.execute(text(
        "SELECT term_code FROM supported_terms WHERE is_active ORDER BY sort_order NULLS LAST, term_code"
    )).scalars())


def _latest_runs(conn: Connection, job_names: list[str]) -> dict[tuple[str, str | None], _RunTimes]:
    """The run times of every (job, term) that has runs."""
    rows = conn.execute(
        text("""
            SELECT job, term,
                   max(finished_at) FILTER (WHERE status = 'succeeded') AS last_success,
                   max(finished_at) FILTER (WHERE status = 'failed') AS last_failure,
                   max(started_at) FILTER (WHERE status = 'running') AS unfinished
            FROM job_runs
            WHERE job IN :jobs
            GROUP BY job, term
        """).bindparams(bindparam("jobs", expanding=True)),
        {"jobs": job_names},
    )
    return {(row.job, row.term): (row.last_success, row.last_failure, row.unfinished) for row in rows}


def _utc(moment: dt.datetime | None) -> dt.datetime | None:
    return None if moment is None else moment.astimezone(dt.UTC)


def _age_seconds(now: dt.datetime, then: dt.datetime | None) -> float | None:
    # A clock a little ahead on another host must not produce a negative age.
    return None if then is None else max((now - then).total_seconds(), 0.0)


def _job_report(job: Job, term: str | None, runs: _RunTimes, snapshot: Snapshot) -> JobReport:
    if job.stale_after is None:
        raise ValueError(f"job {job.name} runs by hand and has no freshness limit")
    last_success, last_failure, unfinished = (_utc(moment) for moment in runs)
    # Only what happened after the last success is news. An unfinished run is
    # one still going, or one that was killed (its row stays "running").
    if last_failure is not None and last_success is not None and last_failure < last_success:
        last_failure = None
    if unfinished is not None and any(done is not None and unfinished < done for done in (last_success, last_failure)):
        unfinished = None
    age = _age_seconds(snapshot.now, last_success)
    limit = job.stale_after.total_seconds()
    return JobReport(
        job=job.name, dataset=job.dataset, term=term,
        last_success_at=last_success, age_seconds=age, limit_seconds=limit,
        last_failure_at=last_failure, unfinished_run_started_at=unfinished,
        fresh=age is not None and age <= limit,
        checks=_check_reports(job.checks, snapshot, term),
    )


def _check_reports(checks: Iterable[Check], snapshot: Snapshot, term: str | None) -> list[CheckReport]:
    return [_check_report(check.evaluate(snapshot, term)) for check in checks]


def _check_report(result: CheckResult) -> CheckReport:
    return CheckReport(
        check=result.check, term=result.term, value=result.value,
        limit=result.limit, ok=result.ok, summary=result.summary,
    )


def _heartbeat_reports(conn: Connection, now: dt.datetime) -> list[HeartbeatReport]:
    names = list(PROCESSES)
    rows = conn.execute(
        text("SELECT name, at FROM heartbeats WHERE name IN :names").bindparams(bindparam("names", expanding=True)),
        {"names": names},
    )
    beats = {row.name: row.at for row in rows}
    reports = []
    for name in names:
        last = _utc(beats.get(name))
        age = _age_seconds(now, last)
        limit = PROCESSES[name].stale_after.total_seconds()
        reports.append(HeartbeatReport(
            name=name, last_beat_at=last, age_seconds=age, limit_seconds=limit,
            fresh=age is not None and age <= limit,
        ))
    return reports


def _duration(seconds: float) -> str:
    minutes = int(seconds // 60)
    if minutes < 60:
        return f"{minutes} min"
    hours, minutes = divmod(minutes, 60)
    if hours < 48:
        return f"{hours} h" + (f" {minutes} min" if minutes else "")
    days, hours = divmod(hours, 24)
    return f"{days} days" + (f" {hours} h" if hours else "")


def _staleness(report: JobReport) -> str:
    what = report.dataset if report.term is None else f"{report.dataset} for term {report.term}"
    limit = _duration(report.limit_seconds)
    if report.age_seconds is None:
        return f"{what}: job {report.job} has never succeeded (limit: {limit})"
    return f"{what}: job {report.job} last succeeded {_duration(report.age_seconds)} ago (limit: {limit})"


def _staleness_of_beat(report: HeartbeatReport) -> str:
    limit = _duration(report.limit_seconds)
    if report.age_seconds is None:
        return f"process {report.name} has never reported a completed cycle (limit: {limit})"
    return f"process {report.name} last completed a cycle {_duration(report.age_seconds)} ago (limit: {limit})"
