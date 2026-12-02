"""H7: a failed sync step makes the worker job exit non-zero, and can never leave a term empty."""

import logging
import sys

import pytest
from sqlalchemy import text
from sqlalchemy.orm import sessionmaker

import coursematch.database.connection as connection
import coursematch.pipeline.full_opendata_sync as full_sync
import coursematch.pipeline.scrapers.opendataapi as opendataapi
import worker.cron_jobs as cron_jobs
from hotfix_helpers import make_engine, section_rows
from test_h5_sync_safety import FakeFetcher, real_term, seed_broken_term, snapshot, TOTAL_REAL_ROWS


class RecordingSession:
    def __init__(self):
        self.events = []

    def rollback(self):
        self.events.append("rollback")

    def close(self):
        self.events.append("close")


class StubFetcher:
    """The four calls run_full_sync makes; `fail_at` names the step that raises."""

    def __init__(self, fail_at=None):
        self.fail_at, self.steps = fail_at, []

    def _step(self, name):
        self.steps.append(name)
        if self.fail_at == name:
            raise opendataapi.ScheduleSyncAborted(f"{name} refused")

    def run_total_hydration(self, db):
        self._step("hydration")

    def fetch_complete_catalog(self, db, start_year):
        self._step("catalog")
        return 10

    def fetch_current_term(self):
        return {"termCode": "1269"}

    def sync_live_schedule(self, db, term_code=None):
        self._step("schedule")
        return 4000


@pytest.fixture
def nightly(monkeypatch):
    """run_full_sync with the fetcher and the session replaced."""
    def install(fail_at=None):
        fetcher, session = StubFetcher(fail_at), RecordingSession()
        monkeypatch.setattr(full_sync, "OpenDataFetcher", lambda: fetcher)
        monkeypatch.setattr(full_sync, "SessionLocal", lambda: session)
        return fetcher, session
    return install


def run_cli(monkeypatch, *argv):
    """Run `python -m worker.cron_jobs <argv>` in-process; return the exit code (0 when it returns)."""
    monkeypatch.setattr(sys, "argv", ["cron_jobs", *argv])
    try:
        cron_jobs.main()
    except SystemExit as exit_:
        return exit_.code
    return 0


# ── run_full_sync no longer swallows failures ──────────────────────

@pytest.mark.parametrize("failing_step", ["hydration", "catalog", "schedule"])
def test_run_full_sync_raises_when_a_step_fails(nightly, failing_step, caplog):
    fetcher, session = nightly(fail_at=failing_step)
    with caplog.at_level(logging.ERROR, logger=full_sync.log.name):
        with pytest.raises(opendataapi.ScheduleSyncAborted, match=f"{failing_step} refused"):
            full_sync.run_full_sync()
    assert session.events == ["rollback", "close"], "the session is rolled back and closed before the error leaves"
    assert any("Sync failed" in r.getMessage() for r in caplog.records)


def test_run_full_sync_still_returns_normally_when_every_step_works(nightly):
    fetcher, session = nightly()
    assert full_sync.run_full_sync() is None
    assert fetcher.steps == ["hydration", "catalog", "schedule"]
    assert session.events == ["close"]


# ── the cron entry point ───────────────────────────────────────────

@pytest.mark.parametrize("failing_step", ["hydration", "catalog", "schedule"])
def test_catalog_sync_job_exits_1_when_a_step_fails(nightly, monkeypatch, failing_step, caplog):
    """Before: the failure was logged, the job printed 'complete' and exited 0."""
    nightly(fail_at=failing_step)
    with caplog.at_level(logging.INFO, logger="coursematch.cron"):
        assert run_cli(monkeypatch, "catalog-sync") == 1
    messages = [r.getMessage() for r in caplog.records]
    assert any("Job catalog-sync failed" in m for m in messages)
    assert not any("complete" in m for m in messages), "a failed job must not report completion"


def test_catalog_sync_job_exits_0_when_every_step_works(nightly, monkeypatch):
    nightly()
    assert run_cli(monkeypatch, "catalog-sync") == 0


def test_dry_run_is_only_offered_for_the_section_sync(monkeypatch, capsys):
    assert run_cli(monkeypatch, "catalog-sync", "--dry-run") == 2
    assert "--dry-run is only supported by sync-sections-all-terms" in capsys.readouterr().err


# ── the section sync job, end to end on the in-memory database ─────

@pytest.fixture
def worker_db(monkeypatch):
    engine = make_engine()
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE supported_terms (term_code VARCHAR(10), is_active BOOLEAN, sort_order INTEGER)"))
        conn.execute(text("INSERT INTO supported_terms VALUES ('1271', 1, 1), ('1265', 0, 2)"))
    seed_broken_term(engine)
    monkeypatch.setattr(connection, "engine", engine)
    monkeypatch.setattr(connection, "SessionLocal", sessionmaker(bind=engine, autoflush=False))
    return engine


def use_fetcher(monkeypatch, fetcher):
    monkeypatch.setattr(opendataapi, "OpenDataFetcher", lambda: fetcher)
    return fetcher


def test_section_sync_job_repairs_the_active_term(worker_db, monkeypatch):
    fetcher = use_fetcher(monkeypatch, FakeFetcher(*real_term()))
    assert run_cli(monkeypatch, "sync-sections-all-terms") == 0
    assert fetcher.terms_asked == ["1271"], "only active terms are synced"
    rows = section_rows(worker_db, "1271")
    assert len(rows) == TOTAL_REAL_ROWS and rows[5757]["section_code"] == "LEC 001"


def test_section_sync_dry_run_reports_and_writes_nothing(worker_db, monkeypatch, caplog):
    fetcher = use_fetcher(monkeypatch, FakeFetcher(*real_term()))
    before = snapshot(worker_db)
    with caplog.at_level(logging.INFO, logger="coursematch.cron"):
        assert run_cli(monkeypatch, "sync-sections-all-terms", "--dry-run") == 0
    assert snapshot(worker_db) == before
    assert fetcher.last_schedule_sync["rows"] == TOTAL_REAL_ROWS and fetcher.last_schedule_sync["written"] == 0
    assert any("Section sync counts for term 1271" in r.getMessage() for r in caplog.records)


@pytest.mark.parametrize("problem", ["upstream_down", "empty_list", "no_classes"])
def test_a_failed_or_empty_fetch_exits_1_and_leaves_the_term_as_it_was(worker_db, monkeypatch, problem):
    courses, schedules = real_term()
    if problem == "upstream_down":
        fetcher = FakeFetcher(courses, schedules, fail=schedules.keys())
    elif problem == "empty_list":
        fetcher = FakeFetcher(courses, schedules, scheduled_ids=[])
    else:
        fetcher = FakeFetcher(courses, {course_id: [] for course_id in schedules})
    use_fetcher(monkeypatch, fetcher)
    before = snapshot(worker_db)

    assert run_cli(monkeypatch, "sync-sections-all-terms") == 1

    assert snapshot(worker_db) == before
    assert len(section_rows(worker_db, "1271")) > 0


def test_the_nightly_job_cannot_empty_the_term_either(monkeypatch):
    """catalog-sync runs sync_live_schedule for UW's current term through run_full_sync."""
    engine = make_engine()
    seed_broken_term(engine)
    before = snapshot(engine)
    courses, schedules = real_term()

    class NightlyFetcher(FakeFetcher):
        def run_total_hydration(self, db):
            pass

        def fetch_complete_catalog(self, db, start_year):
            return 0

    fetcher = NightlyFetcher(courses, schedules, fail=schedules.keys(), current_term="1271")
    monkeypatch.setattr(full_sync, "OpenDataFetcher", lambda: fetcher)
    monkeypatch.setattr(full_sync, "SessionLocal", sessionmaker(bind=engine, autoflush=False))

    assert run_cli(monkeypatch, "catalog-sync") == 1
    assert snapshot(engine) == before
