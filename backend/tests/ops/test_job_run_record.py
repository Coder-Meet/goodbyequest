"""job_run(): every run leaves a row, failures re-raise, implausible output fails the run (B-10)."""

import datetime as dt
import os
import re
import signal
import subprocess
import sys
from pathlib import Path

import pytest
from freezegun import freeze_time
from sqlalchemy import text

from coursematch.database.models import JOB_RUN_STATUSES
from coursematch.ops import job_runs
from coursematch.ops.alerts import Outcome
from coursematch.ops.job_runs import ImplausibleOutput, job_run
from coursematch.ops.registry import UnknownJob
from tests.ops.ops_seed import (
    good_courses,
    good_sections,
    insert_courses,
    insert_sections,
)

REPO_ROOT = Path(__file__).resolve().parents[2]
KILLED_JOB = """
import os, signal
from coursematch.ops.job_runs import job_run
with job_run("uwflow") as run:
    print(run.id, flush=True)
    os.kill(os.getpid(), signal.SIGKILL)
"""


def _runs(db) -> list:
    with db.connect() as conn:
        return conn.execute(text(
            "SELECT id, job, term, status, rows_changed, error, started_at, finished_at, git_sha"
            " FROM job_runs ORDER BY id"
        )).all()


def test_the_statuses_written_are_the_ones_the_schema_allows():
    assert {job_runs.RUNNING, job_runs.SUCCEEDED, job_runs.FAILED} == set(JOB_RUN_STATUSES)


def test_a_successful_run_writes_a_finished_row_with_its_count(db, signals):
    with job_run("warm-cache", term="1271") as run:
        run.rows = 42

    (row,) = _runs(db)
    assert (row.job, row.term, row.status, row.rows_changed, row.error) == ("warm-cache", "1271", "succeeded", 42, None)
    assert row.finished_at >= row.started_at
    assert [(s.check, s.outcome) for s in signals] == [
        ("warm-cache-1271", Outcome.START), ("warm-cache-1271", Outcome.SUCCESS),
    ]


def test_the_running_row_is_visible_from_another_connection_while_the_job_runs(db):
    with job_run("course-graph") as run:
        with db.connect() as other:
            status, finished = other.execute(
                text("SELECT status, finished_at FROM job_runs WHERE id = :id"), {"id": run.id}
            ).one()
        assert (status, finished) == ("running", None)
        run.rows = 1


def test_a_killed_job_leaves_its_running_row(db):
    # SIGKILL (the OOM killer, `timeout -s KILL`) runs no cleanup code at all.
    child = subprocess.run(
        [sys.executable, "-c", KILLED_JOB], cwd=os.getcwd(), env={**os.environ, "PYTHONPATH": str(REPO_ROOT)},
        capture_output=True, text=True, timeout=120, check=False,
    )

    assert child.returncode == -signal.SIGKILL, child.stderr
    (row,) = _runs(db)
    assert (row.id, row.job, row.status, row.finished_at) == (int(child.stdout), "uwflow", "running", None)


def test_an_exception_writes_a_failed_row_and_is_re_raised(db, signals):
    with pytest.raises(ConnectionError, match="UW API unreachable"), job_run("sync-sections", term="1271") as run:
        run.rows = 3
        raise ConnectionError("UW API unreachable")

    (row,) = _runs(db)
    assert (row.status, row.rows_changed) == ("failed", 3)
    assert row.error == "ConnectionError: UW API unreachable"
    assert row.finished_at is not None
    assert [(s.check, s.outcome) for s in signals] == [
        ("sync-sections-1271", Outcome.START), ("sync-sections-1271", Outcome.FAIL),
    ]


def test_an_interrupted_job_is_recorded_as_failed(db):
    with pytest.raises(KeyboardInterrupt), job_run("embeddings"):
        raise KeyboardInterrupt

    (row,) = _runs(db)
    assert (row.status, row.error) == ("failed", "KeyboardInterrupt: ")


def test_the_failure_signal_carries_no_exception_text(signals):
    with pytest.raises(RuntimeError), job_run("embeddings"):
        raise RuntimeError("connection to ep-secret-host.neon.tech failed for user neondb_owner")

    fail = signals[-1]
    assert fail.outcome is Outcome.FAIL
    assert "neon" not in fail.message and "RuntimeError" in fail.message


def test_a_run_that_writes_zero_rows_for_a_term_fails(db, signals):
    expected = re.escape("wrote 0 rows; a successful run writes at least 1")
    with pytest.raises(ImplausibleOutput, match=expected), job_run("warm-cache", term="1271") as run:
        run.rows = 0

    (row,) = _runs(db)
    assert (row.status, row.rows_changed) == ("failed", 0)
    assert row.error.startswith("ImplausibleOutput: warm-cache (term 1271) wrote 0 rows")
    assert signals[-1].outcome is Outcome.FAIL
    assert "wrote 0 rows" in signals[-1].message


def test_a_run_that_does_not_report_its_rows_fails_when_rows_are_expected(db):
    with pytest.raises(ImplausibleOutput, match="did not report how many rows it wrote"), job_run("catalog-sync"):
        pass

    assert _runs(db)[0].status == "failed"


def test_zero_rows_is_a_normal_day_for_a_job_that_only_refreshes_what_changed(db):
    insert_courses(db, good_courses())
    with job_run("embeddings") as run:
        run.rows = 0

    assert _runs(db)[0].status == "succeeded"


@pytest.mark.parametrize("bad", ["12", 1.5, -1, True])
def test_a_row_count_that_is_not_a_count_fails_the_run_and_is_not_stored(db, bad):
    with pytest.raises(TypeError, match=r"run\.rows must be a row count"), job_run("search-vectors") as run:
        run.rows = bad

    (row,) = _runs(db)
    assert (row.status, row.rows_changed) == ("failed", None)


def test_a_content_check_that_fails_after_the_job_fails_the_run(db):
    # The B-02 shape: every section stored with its days and no time.
    expected = re.escape("live sections with meeting days but no start time: 100.0%")
    with pytest.raises(ImplausibleOutput, match=expected), job_run("sync-sections", term="1271") as run:
        insert_sections(db, "1271", [{"start": None}] * 5)
        run.rows = 5

    (row,) = _runs(db)
    assert row.status == "failed"
    assert "content checks failed" in row.error


def test_content_checks_that_pass_leave_the_run_a_success(db):
    with job_run("sync-sections", term="1271") as run:
        insert_sections(db, "1271", good_sections())
        run.rows = 10

    assert _runs(db)[0].status == "succeeded"


def test_a_job_run_by_hand_is_recorded_but_sends_no_signals(db, signals):
    with job_run("schedule-history", term="1251") as run:
        run.rows = 0

    assert _runs(db)[0].status == "succeeded"
    assert signals == []


def test_an_unknown_job_name_is_refused_before_anything_is_written(db, signals):
    with pytest.raises(UnknownJob), job_run("sync-section", term="1271"):
        pytest.fail("the block must not run")

    assert _runs(db) == [] and signals == []


def test_a_per_term_job_needs_a_term_and_other_jobs_take_none(db):
    with pytest.raises(ValueError, match="runs once per term"), job_run("sync-sections"):
        pass
    with pytest.raises(ValueError, match="takes no term"), job_run("catalog-sync", term="1271"):
        pass

    assert _runs(db) == []


@pytest.mark.parametrize(("name", "term"), [
    ("schedule-history", "Fall"), ("sync-sections", "W2027"), ("sync-sections", "1271 "), ("warm-cache", "127"),
])
def test_a_term_that_is_not_a_term_code_is_refused_before_anything_is_written(db, signals, name, term):
    with pytest.raises(ValueError, match="is not a term code"), job_run(name, term=term):
        pytest.fail("the block must not run")

    assert _runs(db) == [] and signals == []


def test_the_stored_error_is_cut_to_its_limit(db):
    with pytest.raises(RuntimeError), job_run("catalog-sync"):
        raise RuntimeError("x" * 5_000)

    (row,) = _runs(db)
    assert len(row.error) == job_runs.MAX_ERROR_CHARS
    assert row.error.startswith("RuntimeError: xxx")


def test_a_run_that_cannot_be_recorded_does_not_run_and_signals_the_failure(monkeypatch, signals):
    def database_down(*args, **kwargs):
        raise OSError("database unreachable")

    monkeypatch.setattr(job_runs, "_insert_running", database_down)
    with pytest.raises(OSError), job_run("catalog-sync"):
        pytest.fail("the block must not run")

    assert [s.outcome for s in signals] == [Outcome.FAIL]


def test_a_success_that_cannot_be_recorded_is_raised_and_signalled_as_a_failure(db, monkeypatch, signals):
    real_finish = job_runs._finish

    def finish_fails_on_success(run, status, error):
        if status == job_runs.SUCCEEDED:
            raise OSError("database went away")
        real_finish(run, status, error)

    monkeypatch.setattr(job_runs, "_finish", finish_fails_on_success)
    with pytest.raises(OSError), job_run("course-graph") as run:
        run.rows = 5

    assert _runs(db)[0].status == "running"
    assert [s.outcome for s in signals] == [Outcome.START, Outcome.FAIL]


def test_when_the_failure_cannot_be_recorded_the_job_exception_still_propagates(monkeypatch, caplog):
    def finish_fails(run, status, error):
        raise OSError("database went away")

    monkeypatch.setattr(job_runs, "_finish", finish_fails)
    with pytest.raises(ValueError, match="bad payload"), job_run("catalog-sync"):
        raise ValueError("bad payload")

    assert "could not be recorded" in caplog.text


def test_the_run_records_the_code_version(db, monkeypatch):
    monkeypatch.setattr(job_runs, "current_git_sha", lambda: "0123456789abcdef0123456789abcdef01234567")
    with job_run("search-vectors") as run:
        run.rows = 0

    assert _runs(db)[0].git_sha == "0123456789abcdef0123456789abcdef01234567"


def test_run_times_are_the_worker_clock_in_utc(db):
    with freeze_time("2026-11-20 08:30:00"), job_run("search-vectors") as run:
        run.rows = 0

    (row,) = _runs(db)
    expected = dt.datetime(2026, 11, 20, 8, 30, tzinfo=dt.UTC)
    assert row.started_at == expected and row.finished_at == expected
