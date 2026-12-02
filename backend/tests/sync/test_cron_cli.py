"""`python -m worker.cron_jobs run <job>`: every run recorded in job_runs, every failure an exit 1 (B-10).

Before, a failed job logged the error, printed "complete" and exited 0, and
nothing recorded that a job had run at all.
"""

import importlib
import json
import logging
import os
import subprocess
import sys
from pathlib import Path

import pytest
from sqlalchemy import Engine, text

from coursematch.ops.registry import JOBS, SCHEDULED_JOBS
from tests.sync.support import (
    TERM,
    FakeUw,
    catalog_course,
    job_runs,
    recorded_term,
    section_rows,
    serve_catalog,
    synthetic_term,
)
from worker import cron_jobs


def run_cli(*argv: str) -> int:
    """The exit status of `python -m worker.cron_jobs <argv>`, run in this process."""
    try:
        cron_jobs.main(list(argv))
    except SystemExit as exit_:
        return int(exit_.code or 0)
    return 0


def test_every_scheduled_job_can_be_run_and_every_runnable_job_is_registered():
    assert set(cron_jobs.RUNNERS) <= set(JOBS)
    assert {job.name for job in SCHEDULED_JOBS} <= set(cron_jobs.RUNNERS)


def test_run_by_cron_it_logs_json_lines_from_the_first_one(tmp_path):
    """As cron starts it: a new process, in a folder with no .env and no UW key, with the harness's safe settings."""
    repo = Path(__file__).resolve().parents[2]
    environment = {**os.environ, "PROJECT_ROOT": str(tmp_path), "UW_API_KEY": "", "PYTHONPATH": str(repo),
                   "PYTHONDONTWRITEBYTECODE": "1"}
    started = subprocess.run([sys.executable, "-m", "worker.cron_jobs", "run", "sync-sections", "--term", "1271x"],
                             cwd=tmp_path, env=environment, capture_output=True, text=True, timeout=120, check=False)

    assert started.returncode == 2 and "is not a term code" in started.stderr
    first = json.loads(started.stderr.splitlines()[0])
    assert first["logger"] == "coursematch.api.uw_api_pool" and first["severity"] in ("WARNING", "ERROR"), \
        "the key pool logs as it is imported, and that line already goes through the JSON handler"


def test_importing_the_cli_leaves_logging_alone():
    """It configured the root logger at import, for every process that imported it (WP-13 request 5)."""
    root = logging.getLogger()
    handlers, level = list(root.handlers), root.level
    importlib.reload(cron_jobs)
    assert (root.handlers, root.level) == (handlers, level)


@pytest.mark.parametrize("argv, message", [
    (["run", "embeddings", "--dry-run"], "--dry-run is not supported by embeddings"),
    (["run", "catalog-sync", "--term", TERM], "does not run per term"),
    (["run", "schedule-history", "--term", "Fall 2026"], "is not a term code"),
    (["run", "prereqs"], "invalid choice"),
    (["catalog-sync", "--dry-run"], "--dry-run is only supported by sync-sections-all-terms"),
])
def test_bad_arguments_exit_2_before_anything_runs(argv, message, capsys):
    assert run_cli(*argv) == 2
    assert message in capsys.readouterr().err


def test_a_run_is_recorded_with_the_rows_it_wrote(sync_db: Engine, uw: FakeUw):
    uw.serve(recorded_term())

    assert run_cli("run", "sync-sections") == 0

    (run,) = job_runs(sync_db)
    written = len(section_rows(sync_db, TERM))
    assert (run["job"], run["term"], run["status"], run["rows_changed"]) == ("sync-sections", TERM, "succeeded", written)
    assert uw.requested(f"/v3/Courses/{TERM}") == 1 and uw.requested("/v3/Courses/1265") == 0, "active terms only"


def test_most_fetches_failing_exits_1_records_the_failure_and_changes_nothing(sync_db: Engine, uw: FakeUw):
    uw_term = recorded_term()
    uw.serve(uw_term)
    for course_id in uw_term.classes:
        uw.answer(f"/v3/ClassSchedules/{TERM}/{course_id}", status=502)

    assert run_cli("run", "sync-sections") == 1

    (run,) = job_runs(sync_db)
    assert run["status"] == "failed" and run["error"].startswith("ScheduleSyncAborted")
    assert section_rows(sync_db, TERM) == {}


def test_a_failing_term_does_not_stop_the_next_and_the_job_exits_1(sync_db: Engine, uw: FakeUw):
    with sync_db.begin() as conn:  # 1275 active too, and first
        conn.execute(text("UPDATE supported_terms SET is_active = true, sort_order = 0 WHERE term_code = '1275'"))
    uw.serve(recorded_term())
    uw.answer("/v3/Courses/1275", status=404)

    assert run_cli("run", "sync-sections") == 1

    outcomes = {run["term"]: (run["status"], (run["error"] or "").split(":")[0]) for run in job_runs(sync_db)}
    assert outcomes == {"1275": ("failed", "TermNotPublished"), TERM: ("succeeded", "")}
    assert section_rows(sync_db, TERM)


def test_output_that_cannot_be_right_fails_the_run_after_it_is_written(sync_db: Engine, uw: FakeUw):
    """UW may list a course without a title, but a catalogue of them is beyond the catalogue check's 1%."""
    serve_catalog(uw, {TERM: [catalog_course("CS", str(100 + n), title=None) for n in range(10)]})

    assert run_cli("run", "catalog-sync") == 1

    (run,) = job_runs(sync_db)
    assert run["status"] == "failed" and run["error"].startswith("ImplausibleOutput")
    assert run["rows_changed"] == 2 + 10 + 10, "the subjects, the courses and their listings stay written"


def test_a_warm_cache_with_most_courses_failing_exits_1_and_records_what_it_kept(sync_db: Engine, uw: FakeUw):
    uw_term = synthetic_term(10)
    uw.serve(uw_term, by_subject=True)
    with sync_db.begin() as conn:
        for index, course_id in enumerate(uw_term.classes):
            conn.execute(text("INSERT INTO sections (course_id, term_code, class_number, section_code)"
                              " VALUES (:course_id, :term, :number, '1')"),
                         {"course_id": f"SYN {100 + index}", "term": TERM, "number": 100_000 + index * 10})
            if index % 2 == 0 or index == 9:
                uw.answer(f"/v3/ClassSchedules/{TERM}/{course_id}", status=503)

    assert run_cli("run", "warm-cache") == 1

    (run,) = job_runs(sync_db)
    assert (run["job"], run["term"], run["status"]) == ("warm-cache", TERM, "failed")
    assert run["error"].startswith("WarmCacheAborted") and run["rows_changed"] == 8


def test_a_dry_run_writes_and_records_nothing(sync_db: Engine, uw: FakeUw):
    uw.serve(recorded_term())

    assert run_cli("run", "sync-sections", "--dry-run") == 0

    assert job_runs(sync_db) == [] and section_rows(sync_db, TERM) == {}


def test_a_term_that_is_not_active_is_refused_for_a_job_that_prunes(sync_db: Engine, capsys):
    assert run_cli("run", "sync-sections", "--term", "1265") == 2
    assert "runs for active terms only" in capsys.readouterr().err
    assert job_runs(sync_db) == []


def test_terms_that_cannot_be_listed_fail_the_job_without_a_record(sync_db: Engine, uw: FakeUw):
    uw.answer("/v3/Terms/current", status=503)

    assert run_cli("run", "schedule-history") == 1

    assert job_runs(sync_db) == []
