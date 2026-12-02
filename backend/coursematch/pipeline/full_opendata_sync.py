"""The OpenData jobs, one function per job in coursematch/ops/registry.py.

    sync_sections(term)         sync-sections     an active term's sections, pruned
    sync_history(term)          schedule-history  a past term's sections, never pruned
    history_terms()                               the terms schedule-history covers by default
    sync_catalog(start_year)    catalog-sync, catalog-history
    sync_important_dates()      important-dates
    warm_cache(term)            warm-cache        an active term's sections, course by course

Each opens its own session on the app's database and returns a result whose
`changed` is the rows it wrote; worker/cron_jobs.py runs it inside job_run and
records that. `dry_run=True` fetches, parses and checks, and writes nothing.
The steps themselves are OpenDataFetcher's (coursematch.pipeline.scrapers.opendataapi).

run_full_sync, wave 0's nightly entry point, is kept at the end for
tests/hotfix; only the wave-0 command `catalog-sync` runs it.
"""

from __future__ import annotations

import logging
from contextlib import closing
from dataclasses import dataclass
from datetime import datetime

from sqlalchemy import text
from sqlalchemy.exc import OperationalError

from coursematch.api.uw_api_pool import (
    ClassList,
    UwResult,
    UwStatus,
    get_class_schedule,
    resolve_course,
)
from coursematch.database.connection import SessionLocal, engine
from coursematch.domain.sections import (
    SectionParseError,
    SectionRow,
    mark_removed,
    parse_class_schedule,
    upsert_sections,
)
from coursematch.domain.terms import resolve_term
from coursematch.pipeline.scrapers.opendataapi import (
    CatalogSync,
    DatesSync,
    OpenDataFetcher,
    SyncAborted,
    TermSync,
    fetch_each,
    offer_number,
)

log = logging.getLogger("coursematch.sync")

# Warm cache: threads, and when to give up on UW.
WARM_WORKERS = 8
WARM_MAX_FAILURES_IN_A_ROW = 20
WARM_MAX_FAILURE_SHARE = 0.5


class InactiveTerm(ValueError):
    """A job that prunes or refreshes was given a term that is not active."""


def _require_active(term: str) -> str:
    resolved = resolve_term(term)  # UnknownTerm for a malformed or unknown term
    if not resolved.active:
        raise InactiveTerm(f"term {term} is not active: only active terms are synced and pruned; "
                           "past terms go through schedule-history")
    return resolved.code


def sync_sections(term: str, *, dry_run: bool = False) -> TermSync:
    """Rewrite an active term's sections from UW, marking removed what UW no longer lists."""
    code = _require_active(term)
    with SessionLocal() as session:
        return OpenDataFetcher().sync_term(session, code, prune=True, dry_run=dry_run)


def history_terms() -> list[str]:
    return OpenDataFetcher().history_terms()


def sync_history(term: str, *, dry_run: bool = False) -> TermSync:
    """Upsert one past term's sections for offering history."""
    with SessionLocal() as session:
        return OpenDataFetcher().sync_schedule_history(session, terms=[term], dry_run=dry_run)[term]


def sync_catalog(*, start_year: int, dry_run: bool = False) -> CatalogSync:
    with SessionLocal() as session:
        return OpenDataFetcher().sync_catalog(session, start_year=start_year, dry_run=dry_run)


def sync_important_dates(*, dry_run: bool = False) -> DatesSync:
    with SessionLocal() as session:
        return OpenDataFetcher().sync_important_dates(session, dry_run=dry_run)


# ── Warm cache ─────────────────────────────────────────────────────
@dataclass
class WarmCache:
    term: str
    dry_run: bool
    courses: int = 0
    bad_codes: int = 0
    refreshed: int = 0
    not_listed: int = 0
    failures: int = 0
    parse_failures: int = 0
    unfiled: int = 0
    rows: int = 0
    written: int = 0
    marked_removed: int = 0

    @property
    def changed(self) -> int:
        return self.written + self.marked_removed


class WarmCacheAborted(SyncAborted):
    """UW or the database kept failing: the warm cache stopped, or ended with most courses not refreshed.

    The courses refreshed before it stopped stay written; `changed` counts their rows for job_runs.
    """

    def __init__(self, message: str, result: WarmCache):
        super().__init__(message)
        self.changed = result.changed


def _listed_courses(term: str) -> list[str]:
    with engine.connect() as conn:
        return list(conn.execute(
            text("SELECT DISTINCT course_id FROM sections WHERE term_code = :term AND removed_at IS NULL"
                 " ORDER BY course_id"),
            {"term": term},
        ).scalars())


def _parse_classes(term: str, course_id: str, classes: ClassList, result: WarmCache) -> list[SectionRow]:
    rows: dict[int, SectionRow] = {}
    for item in classes:
        try:
            row = parse_class_schedule(item, term, course_id)
        except SectionParseError as exc:
            result.parse_failures += 1
            log.warning("Warm cache, term %s: a class of %s could not be parsed: %s", term, course_id, exc)
            continue
        rows.setdefault(row.class_number, row)
    return list(rows.values())


def warm_cache(term: str, *, dry_run: bool = False) -> WarmCache:
    """Refresh every listed course of an active term from UW, one course per transaction.

    The nightly sync rewrites the term once a day; this keeps seats, new
    classes and cancelled ones current in between, so the API's on-demand
    refresh finds fresh rows more often. Each answer goes through the shared
    parser and upsert, so a refreshed row is complete (B-37: the old job wrote
    seat counts only and stamped half-empty rows as fresh), and the listing's
    classes a non-empty answer no longer lists are marked removed. UW answers
    for the course id, cross-listed siblings included: only the classes of the
    listing's own offer number are written, and a class UW still lists is never
    taken for a removed one. A course UW lists no classes for is left alone:
    the nightly sync judges whole terms.

    A course whose fetch or write fails is counted and skipped. Gives up
    (WarmCacheAborted) after 20 failures in a row, and fails at the end when
    more than half the courses failed, so an outage never looks healthy.
    The fetches pass no deadline: the client's circuit breaker refuses only
    callers with one, so a brief UW blip cannot turn the rest of the queue
    into instant failures that trip the 20-in-a-row limit. Each request keeps
    the client's default budget, and cron's time limit bounds the run.
    """
    code = _require_active(term)
    result = WarmCache(term=code, dry_run=dry_run)
    listings: dict[str, tuple[str, str]] = {}
    for course_id in _listed_courses(code):
        parts = course_id.split()
        if len(parts) == 2:
            listings[course_id] = (parts[0], parts[1])
        else:
            result.bad_codes += 1
    result.courses = len(listings)
    log.info("Warm cache for term %s: %d courses%s", code, result.courses, " (dry run)" if dry_run else "")

    def fetch(course_id: str) -> UwResult[ClassList]:
        subject, catalog = listings[course_id]
        return get_class_schedule(subject, catalog, code, filter_offer=False)

    in_a_row = 0
    with closing(fetch_each(listings, fetch, workers=WARM_WORKERS)) as answers:
        for done, (course_id, answer) in enumerate(answers, start=1):
            if not isinstance(answer, UwResult):  # a raised OpenDataAPIError; get_class_schedule reports instead
                answer = UwResult(UwStatus.ERROR, detail=str(answer))
            failure: str | None = None
            if answer.status is UwStatus.NOT_FOUND or (answer.ok and not answer.data):
                result.not_listed += 1
            elif not answer.ok:
                failure = f"{answer.status} {answer.detail}"
            else:
                failure = _refresh_course(code, course_id, listings[course_id], answer, result)
            if failure is None:
                in_a_row = 0
            else:
                result.failures += 1
                in_a_row += 1
                if result.failures <= 5:
                    log.warning("Warm cache, term %s: %s failed: %s", code, course_id, failure)
                if in_a_row >= WARM_MAX_FAILURES_IN_A_ROW:
                    raise WarmCacheAborted(f"term {code}: {in_a_row} courses failed in a row | {result}", result)
            if done % 500 == 0:
                log.info("Warm cache for term %s: %d of %d courses done", code, done, result.courses)

    log.info("Warm cache for term %s done: %d rows written, %d marked removed | %s",
             code, result.written, result.marked_removed, result)
    if result.failures > WARM_MAX_FAILURE_SHARE * result.courses:
        raise WarmCacheAborted(f"term {code}: {result.failures} of {result.courses} courses failed | {result}",
                               result)
    return result


def _refresh_course(term: str, course_id: str, parts: tuple[str, str], answer: UwResult[ClassList],
                    result: WarmCache) -> str | None:
    """Write one course's answer in its own transaction. None when done; otherwise why the course failed."""
    ref = resolve_course(*parts, term)  # answered from the lookup get_class_schedule just made
    if ref is None:
        return "no longer in UW's course list; left alone"
    classes = answer.data or []
    seen = {item["classNumber"] for item in classes
            if isinstance(item.get("classNumber"), int) and not isinstance(item.get("classNumber"), bool)}
    # Only what is certainly this listing's: a class without an offer number, or any class when the
    # listing's own offer is unknown, may be a cross-listed sibling's. The nightly sync, which sees
    # every listing of the course id, files those; here they are left as stored (and stay in `seen`).
    own = [item for item in classes
           if ref.offer_number is not None and offer_number(item.get("courseOfferNumber")) == ref.offer_number]
    unfiled = sum(1 for item in classes
                  if ref.offer_number is None or offer_number(item.get("courseOfferNumber")) is None)
    if unfiled:
        result.unfiled += unfiled
        log.warning("Warm cache, term %s: %d class(es) under %s's course id cannot be attributed to a listing;"
                    " left for the nightly sync", term, unfiled, course_id)
    rows = _parse_classes(term, course_id, own, result)
    result.rows += len(rows)
    if result.dry_run:
        result.refreshed += 1
        return None
    fetched_at: datetime | None = answer.fetched_at
    if fetched_at is None:
        raise ValueError(f"UW's answer for {course_id} has no fetch time")
    try:
        with engine.begin() as conn:
            written = upsert_sections(conn, rows, fetched_at=fetched_at) if rows else 0
            removed = mark_removed(conn, term, course_id, seen, fetched_at=fetched_at) if seen else 0
    except OperationalError as exc:
        # A lock or statement timeout, a deadlock with an API refresh, a dropped connection:
        # this course waits for the next run. 20 in a row stop the job.
        return f"database: {type(exc.orig).__name__}"
    result.refreshed += 1
    result.written += written
    result.marked_removed += removed
    return None


# ── Wave 0, kept for tests/hotfix ──────────────────────────────────
# tests/hotfix/test_h7_worker_jobs.py pins this function: the order of its
# steps, the session it shares, and the sections sync of UW's current term it
# ends with (B-12: a term the app may not offer). Only the wave-0 command
# `python -m worker.cron_jobs catalog-sync` runs it; the crontab runs
# `run catalog-sync`, `run important-dates` and `run sync-sections` instead.
# Delete it with that test.
def run_full_sync(start_year: int = 2024, sync_schedule: bool = True, sync_catalog: bool = True):
    """Run the comprehensive sync pipeline. Raises when a step fails."""
    fetcher = OpenDataFetcher()
    db = SessionLocal()
    try:
        if sync_catalog:
            log.info("Starting the metadata step...")
            fetcher.run_total_hydration(db)
        if sync_catalog:
            log.info("Starting the catalogue sync from %s...", start_year)
            courses_updated = fetcher.fetch_complete_catalog(db, start_year=start_year)
            log.info("Catalogue sync finished: %s", courses_updated)
        else:
            log.info("Skipping the catalogue sync.")
        if sync_schedule:
            current = fetcher.fetch_current_term()
            term_code = current.get("termCode")
            log.info("Starting the live schedule sync for term %s...", term_code)
            sections_synced = fetcher.sync_live_schedule(db, term_code=term_code)
            log.info("Schedule sync finished: %s sections written.", sections_synced)
    except Exception:
        log.exception("Sync failed")
        db.rollback()
        # Re-raise so the caller (cron) exits non-zero. Swallowing the error
        # here made every failed nightly run look like a success.
        raise
    finally:
        db.close()
