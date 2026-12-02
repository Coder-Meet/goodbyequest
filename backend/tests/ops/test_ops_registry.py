"""The registry of jobs and processes, and the code version recorded with each run."""

import datetime as dt
import logging

import pytest

from coursematch.ops import data_checks as checks
from coursematch.ops.alerts import Outcome, Signal, check_name
from coursematch.ops.config import resolve_git_sha
from coursematch.ops.registry import (
    JOBS,
    PROCESSES,
    SCHEDULED_JOBS,
    Job,
    Process,
    UnknownJob,
    get_job,
    get_process,
)

SHA = "0123456789abcdef0123456789abcdef01234567"


def test_data_is_stale_after_twice_the_job_interval():
    assert get_job("warm-cache").stale_after == dt.timedelta(hours=18)  # every 3 h by day; 9 h overnight
    assert get_job("sync-sections").stale_after == dt.timedelta(days=2)
    assert get_job("uwflow").stale_after == dt.timedelta(days=62)


def test_jobs_run_by_hand_are_never_reported_as_stale():
    manual = {job.name for job in JOBS.values() if job.interval is None}

    assert manual == {"schedule-history", "catalog-history", "prereqs"}
    assert manual.isdisjoint(job.name for job in SCHEDULED_JOBS)
    assert all(get_job(name).stale_after is None for name in manual)


def test_every_job_and_process_name_makes_a_valid_check_name():
    for job in JOBS.values():
        Signal(check_name(job.name, "1271" if job.per_term else None), Outcome.SUCCESS)
    for name in PROCESSES:
        Signal(name, Outcome.SUCCESS)


def test_a_job_and_its_checks_agree_on_whether_they_are_per_term():
    with pytest.raises(ValueError, match="per term exactly when the job is"):
        Job("catalog-sync-2", dataset="courses", per_term=False, interval=dt.timedelta(days=1), min_rows=1,
            checks=(checks.SECTIONS_PRESENT,))


@pytest.mark.parametrize("name", ["Sync", "sync_sections", "1sync", ""])
def test_names_are_lowercase_words_joined_by_hyphens(name):
    with pytest.raises(ValueError):
        Job(name, dataset="x", per_term=False, interval=None, min_rows=0)
    with pytest.raises(ValueError):
        Process(name, stale_after=dt.timedelta(minutes=1))


def test_unknown_names_are_refused():
    with pytest.raises(UnknownJob, match="'sync-section' is not a job"):
        get_job("sync-section")
    with pytest.raises(UnknownJob, match="'poller' is not a process"):
        get_process("poller")


def test_the_configured_commit_wins(tmp_path):
    (tmp_path / "GIT_SHA").write_text("fedcba9\n")

    assert resolve_git_sha(SHA, tmp_path / "GIT_SHA") == SHA


def test_without_a_configured_commit_the_deploy_file_is_read(tmp_path):
    (tmp_path / "GIT_SHA").write_text(f"{SHA}\n")

    assert resolve_git_sha("", tmp_path / "GIT_SHA") == SHA


def test_no_commit_anywhere_records_none(tmp_path):
    assert resolve_git_sha("", tmp_path / "GIT_SHA") is None


@pytest.mark.parametrize("value", ["main", "0123456789ABCDEF", "abc", SHA + "0"])
def test_a_value_that_is_not_a_commit_id_is_ignored_with_a_warning(value, tmp_path, caplog):
    with caplog.at_level(logging.WARNING):
        assert resolve_git_sha(value, tmp_path / "GIT_SHA") is None

    assert "Ignoring GIT_SHA" in caplog.text
