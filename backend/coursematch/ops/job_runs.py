"""Every run of a scheduled job leaves a row in job_runs, whatever happens to it.

    from coursematch.ops.job_runs import job_run

    with job_run("sync-sections", term="1271") as run:
        run.rows = sync_term("1271")

- The "running" row is committed in its own transaction before the job's code
  runs, so a job that is killed (OOM, `timeout`, a reboot) still leaves
  evidence: a row that never finished.
- An exception in the block marks the run failed and is re-raised, so the
  caller exits non-zero.
- A block that ends normally is judged before it counts as a success: it must
  have reported at least the job's `min_rows` in `run.rows`, and its dataset's
  content checks must pass. Otherwise the run is failed and ImplausibleOutput
  is raised. What the job wrote stays written; the failure is the alert.
- Each start, success and failure of a scheduled job is also signalled to the
  dead-man's-switch service (coursematch.ops.alerts). Jobs run by hand send no
  signals: whoever runs them is watching, and a backfill over thirty terms
  would otherwise create thirty checks there.

The result is written in a transaction of its own as well, on the app's engine,
independent of whatever transactions the job used. Times are the worker's clock
(UTC), so the record and GET /health/data agree on what "now" is.
"""

import datetime as dt
import logging
import re
import time
from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import insert, update

from coursematch.database import connection
from coursematch.database.models import JobRun
from coursematch.ops.alerts import (
    AlertSender,
    NullSender,
    Outcome,
    Signal,
    check_name,
    get_alert_sender,
)
from coursematch.ops.config import current_git_sha
from coursematch.ops.data_checks import Snapshot
from coursematch.ops.registry import Job, get_job

log = logging.getLogger(__name__)

# The values of job_runs.status (ck_job_runs_status; models.JOB_RUN_STATUSES).
RUNNING = "running"
SUCCEEDED = "succeeded"
FAILED = "failed"

MAX_ERROR_CHARS = 2_000
_TERM_CODE = re.compile(r"[0-9]{4}")


class ImplausibleOutput(RuntimeError):
    """A job ended without raising, but what it wrote cannot be right."""


class RunHandle:
    """The job's side of a run. The job sets `rows` to the number of rows it wrote."""

    def __init__(self, run_id: int, job: Job, term: str | None):
        self.id = run_id
        self.job = job
        self.term = term
        self.rows: int | None = None

    @property
    def label(self) -> str:
        return self.job.name if self.term is None else f"{self.job.name} (term {self.term})"

    @property
    def check(self) -> str:
        """The dead-man's-switch check this run reports to."""
        return check_name(self.job.name, self.term)


@contextmanager
def job_run(name: str, term: str | None = None) -> Iterator[RunHandle]:
    """Record one run of the job `name` (for `term`, if the job runs per term). See the module doc."""
    job = get_job(name)
    if job.per_term and term is None:
        raise ValueError(f"job {job.name} runs once per term: pass its term")
    if not job.per_term and term is not None:
        raise ValueError(f"job {job.name} takes no term")
    # Checked before the row is written: the term is part of the check name, and
    # a name the alert service refuses must not leave an orphan "running" row.
    if term is not None and not _TERM_CODE.fullmatch(term):
        raise ValueError(f"job {job.name}: {term!r} is not a term code (four digits, such as 1271)")
    sender = get_alert_sender() if job.interval is not None else NullSender()
    try:
        run_id = _insert_running(job, term)
    except Exception as exc:
        sender.send(Signal(check_name(job.name, term), Outcome.FAIL,
                           f"the run could not be recorded: {type(exc).__name__}"))
        raise
    run = RunHandle(run_id, job, term)
    sender.send(Signal(run.check, Outcome.START))
    started = time.monotonic()
    log.info("Job %s started (run %d)", run.label, run.id, extra=_log_fields(run))
    try:
        yield run
        _judge(run)
    except BaseException as exc:
        _record_failure(run, exc, sender, time.monotonic() - started)
        raise
    _record_success(run, sender, time.monotonic() - started)


def _now() -> dt.datetime:
    return dt.datetime.now(dt.UTC)


def _log_fields(run: RunHandle) -> dict[str, object]:
    return {"job": run.job.name, "term": run.term, "run_id": run.id}


def _insert_running(job: Job, term: str | None) -> int:
    statement = (
        insert(JobRun)
        .values(job=job.name, term=term, started_at=_now(), status=RUNNING, git_sha=current_git_sha())
        .returning(JobRun.id)
    )
    with connection.engine.begin() as conn:
        return conn.execute(statement).scalar_one()


def _finish(run: RunHandle, status: str, error: str | None) -> None:
    statement = (
        update(JobRun)
        .where(JobRun.id == run.id, JobRun.status == RUNNING)
        .values(status=status, finished_at=_now(), rows_changed=_valid_rows(run.rows), error=error)
    )
    with connection.engine.begin() as conn:
        if conn.execute(statement).rowcount != 1:
            raise RuntimeError(f"job_runs row {run.id} was no longer running")


def _valid_rows(rows: object) -> int | None:
    """`rows` if it is a row count; None otherwise, so a bad value never blocks recording."""
    if isinstance(rows, int) and not isinstance(rows, bool) and rows >= 0:
        return rows
    return None


def _judge(run: RunHandle) -> None:
    rows = run.rows
    if rows is not None and _valid_rows(rows) is None:
        raise TypeError(f"run.rows must be a row count (an int of at least 0), not {rows!r}")
    if run.job.min_rows and (rows is None or rows < run.job.min_rows):
        written = "did not report how many rows it wrote" if rows is None else f"wrote {rows} rows"
        raise ImplausibleOutput(f"{run.label} {written}; a successful run writes at least {run.job.min_rows}")
    if not run.job.checks:
        return
    with connection.engine.connect() as conn:
        snapshot = Snapshot(conn, _now())
        results = [check.evaluate(snapshot, run.term) for check in run.job.checks]
    failed = [result.summary for result in results if not result.ok]
    if failed:
        raise ImplausibleOutput(f"{run.label}: content checks failed: " + "; ".join(failed))


def _record_failure(run: RunHandle, exc: BaseException, sender: AlertSender, seconds: float) -> None:
    """Mark the run failed and signal it. Never raises: the job's own exception is what propagates."""
    error = f"{type(exc).__name__}: {exc}"[:MAX_ERROR_CHARS]
    try:
        _finish(run, FAILED, error)
    except Exception:
        log.exception("Job %s failed, and the failure could not be recorded in job_runs (run %d)",
                      run.label, run.id, extra=_log_fields(run))
    # The message goes to an outside service: only text this module wrote, never
    # an arbitrary exception's message (it can quote data or hostnames).
    detail = f": {exc}" if isinstance(exc, ImplausibleOutput) else ""
    sender.send(Signal(run.check, Outcome.FAIL, f"run {run.id} failed: {type(exc).__name__}{detail}"))
    log.error("Job %s failed after %.1f s (run %d): %s",
              run.label, seconds, run.id, error, extra=_log_fields(run))


def _record_success(run: RunHandle, sender: AlertSender, seconds: float) -> None:
    try:
        _finish(run, SUCCEEDED, None)
    except Exception as exc:
        sender.send(Signal(run.check, Outcome.FAIL,
                           f"run {run.id} succeeded but could not be recorded: {type(exc).__name__}"))
        raise
    sender.send(Signal(run.check, Outcome.SUCCESS))
    log.info("Job %s succeeded in %.1f s (run %d, %s rows)",
             run.label, seconds, run.id, run.rows, extra=_log_fields(run))
