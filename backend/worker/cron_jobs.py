"""The worker's jobs, as cron runs them (worker/crontab).

    python -m worker.cron_jobs run <job> [--term TERM]... [--dry-run]

<job> is a job of coursematch/ops/registry.py. Every run is recorded in
job_runs by job_run(): one that raises, or whose output is implausible, is
recorded as failed (B-10). A per-term job runs once for each term and records
each on its own: by default the active terms (schedule-history: UW's past
terms that have a schedule), otherwise the terms given with --term. One
failing term does not stop the others.

--dry-run, for the OpenData jobs: fetch, parse and check, log what would be
written, and write and record nothing.

Exit status: 0 when every run succeeded, 1 when one failed, 2 for bad arguments.

Two wave-0 commands are kept unchanged because tests/hotfix pins them:
`catalog-sync` (run_full_sync, which ends with a sections sync of UW's current
term) and `sync-sections-all-terms` (the wave-0 bulk sync of the active
terms). The crontab runs neither; delete them with
tests/hotfix/test_h7_worker_jobs.py.
"""

import argparse
import logging
import sys
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime

from coursematch.ops.logging_setup import setup_logging

if __name__ == "__main__":
    # Before the imports below: the UW key pool logs how many keys it loaded as it is imported.
    setup_logging()

from coursematch.domain.terms import UnknownTerm, active_terms, resolve_term
from coursematch.ops.job_runs import job_run
from coursematch.ops.registry import get_job
from coursematch.pipeline import full_opendata_sync as opendata
from coursematch.pipeline.scrapers.opendataapi import is_term_code

log = logging.getLogger("coursematch.cron")

# The daily catalogue reads UW's course lists from last year on; the by-hand
# history run reads ten years, for the terms a course was listed in.
CATALOG_YEARS = 1
CATALOG_HISTORY_YEARS = 10


# ── The jobs ───────────────────────────────────────────────────────
@dataclass(frozen=True)
class Runner:
    """How the CLI runs one registered job. `run(term, dry_run)` returns the rows it changed."""

    run: Callable[[str | None, bool], int]
    dry_run: bool
    # Per-term jobs: the terms run when none is given, and whether a term must be active.
    default_terms: Callable[[], Sequence[str]] | None = None
    active_only: bool = False


def _sync_sections(term: str | None, dry_run: bool) -> int:
    return opendata.sync_sections(_term(term), dry_run=dry_run).changed


def _warm_cache(term: str | None, dry_run: bool) -> int:
    return opendata.warm_cache(_term(term), dry_run=dry_run).changed


def _schedule_history(term: str | None, dry_run: bool) -> int:
    return opendata.sync_history(_term(term), dry_run=dry_run).changed


def _catalog_sync(_: str | None, dry_run: bool) -> int:
    return opendata.sync_catalog(start_year=datetime.now(UTC).year - CATALOG_YEARS, dry_run=dry_run).changed


def _catalog_history(_: str | None, dry_run: bool) -> int:
    return opendata.sync_catalog(start_year=datetime.now(UTC).year - CATALOG_HISTORY_YEARS, dry_run=dry_run).changed


def _important_dates(_: str | None, dry_run: bool) -> int:
    return opendata.sync_important_dates(dry_run=dry_run).changed


# The derived-data jobs (WP-15) are imported when run: the embedder loads the Vertex client.
# Each calls the module's unrecorded step, because run_job opens the one job_run;
# the modules' own populate_*/run_*_job entry points record a run themselves.
def _embeddings(_: str | None, __: bool) -> int:
    from coursematch.pipeline.embedder import EmbeddingRun, embed_courses, embed_reviews

    return EmbeddingRun(courses=embed_courses(), reviews=embed_reviews()).rows


def _search_vectors(_: str | None, __: bool) -> int:
    from coursematch.database import connection
    from coursematch.database.graph import refresh_search_vectors

    with connection.engine.begin() as conn:
        return refresh_search_vectors(conn)


def _course_graph(_: str | None, __: bool) -> int:
    from coursematch.database import connection
    from coursematch.database.graph import rebuild_course_graph

    with connection.engine.begin() as conn:
        return rebuild_course_graph(conn).edges


def _uwflow(_: str | None, __: bool) -> int:
    from coursematch.pipeline.full_uwflow_sync import sync_uwflow
    from coursematch.pipeline.scrapers.uwflow import UWFlowClient

    return sync_uwflow(UWFlowClient()).rows


def _term(term: str | None) -> str:
    if term is None:
        raise ValueError("a per-term job was run without a term")
    return term


RUNNERS: dict[str, Runner] = {
    "sync-sections": Runner(_sync_sections, dry_run=True, default_terms=active_terms, active_only=True),
    "warm-cache": Runner(_warm_cache, dry_run=True, default_terms=active_terms, active_only=True),
    "schedule-history": Runner(_schedule_history, dry_run=True, default_terms=opendata.history_terms),
    "catalog-sync": Runner(_catalog_sync, dry_run=True),
    "catalog-history": Runner(_catalog_history, dry_run=True),
    "important-dates": Runner(_important_dates, dry_run=True),
    "embeddings": Runner(_embeddings, dry_run=False),
    "search-vectors": Runner(_search_vectors, dry_run=False),
    "course-graph": Runner(_course_graph, dry_run=False),
    "uwflow": Runner(_uwflow, dry_run=False),
}


def run_job(name: str, terms: Sequence[str] | None = None, *, dry_run: bool = False) -> bool:
    """Run the job `name` (for each of `terms`, if it runs per term). True when every run succeeded."""
    job, runner = get_job(name), RUNNERS[name]
    planned: Sequence[str | None] = [None]
    if job.per_term:
        try:
            planned = list(terms) if terms else list(runner.default_terms())
        except Exception:
            log.exception("Job %s could not list the terms to run for", name)
            return False
        if not planned:
            log.error("Job %s has no term to run for", name)
            return False
    failed: list[str] = []
    for term in planned:
        label = name if term is None else f"{name} (term {term})"
        started = time.monotonic()
        try:
            if dry_run:
                rows = runner.run(term, True)
            else:
                with job_run(name, term=term) as run:
                    try:
                        run.rows = rows = runner.run(term, False)
                    except opendata.WarmCacheAborted as exc:
                        run.rows = exc.changed  # the courses refreshed before it stopped stay written
                        raise
        except Exception:
            log.exception("Job %s failed", label)
            failed.append(label)
            continue
        log.info("Job %s %s in %.1f min: %d rows", label, "checked (dry run, nothing written)" if dry_run
                 else "succeeded", (time.monotonic() - started) / 60, rows)
    if failed:
        log.error("%d of %d runs failed: %s", len(failed), len(planned), ", ".join(failed))
    return not failed


# ── Wave 0, kept for tests/hotfix ──────────────────────────────────
def catalog_sync():
    """Wave 0's nightly catalogue command (run_full_sync)."""
    from coursematch.pipeline.full_opendata_sync import run_full_sync
    run_full_sync(start_year=2024, sync_schedule=True, sync_catalog=True)


def sync_sections_all_terms(dry_run: bool = False):
    """Wave 0's sections sync of the active terms, with the wave-0 writer (OpenDataFetcher.sync_live_schedule).

    A term that cannot be synced safely raises, so the job exits non-zero.
    With dry_run=True everything is fetched, parsed and checked, the counts are
    logged, and nothing is written.
    """
    from sqlalchemy import text

    from coursematch.database.connection import SessionLocal, engine
    from coursematch.pipeline.scrapers.opendataapi import OpenDataFetcher

    with engine.connect() as conn:
        term_rows = conn.execute(
            text("SELECT term_code FROM supported_terms WHERE is_active = TRUE ORDER BY sort_order ASC")
        ).fetchall()
    term_codes = [r.term_code for r in term_rows] or []
    if not term_codes:
        log.info("No active terms found in supported_terms; nothing to sync.")
        return

    fetcher = OpenDataFetcher()
    db = SessionLocal()
    try:
        for tc in term_codes:
            log.info("Syncing live schedule sections for term %s...", tc)
            fetcher.sync_live_schedule(db, term_code=tc, dry_run=dry_run)
            log.info("Section sync counts for term %s: %s", tc, fetcher.last_schedule_sync)
    finally:
        db.close()


LEGACY_COMMANDS = {
    "catalog-sync": catalog_sync,
    "sync-sections-all-terms": sync_sections_all_terms,
}


def _run_legacy(command: str, dry_run: bool) -> None:
    t0 = time.time()
    log.info("=== Starting job: %s ===", command)
    try:
        if dry_run:
            LEGACY_COMMANDS[command](dry_run=True)
        else:
            LEGACY_COMMANDS[command]()
    except Exception:
        log.exception("Job %s failed", command)
        sys.exit(1)
    log.info("=== Job %s complete in %.1f min ===", command, (time.time() - t0) / 60)


# ── Command line ───────────────────────────────────────────────────
def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m worker.cron_jobs", description=__doc__.split("\n\n")[0])
    commands = parser.add_subparsers(dest="command", required=True)
    run = commands.add_parser("run", help="run a registered job and record it")
    run.add_argument("job", choices=sorted(RUNNERS))
    run.add_argument("--term", action="append", dest="terms", metavar="TERM",
                     help="a per-term job: run for this term (repeatable) instead of the default terms")
    run.add_argument("--dry-run", action="store_true",
                     help="fetch, parse and check; write and record nothing (OpenData jobs)")
    for command in LEGACY_COMMANDS:
        legacy = commands.add_parser(command, help="wave 0, kept for tests/hotfix; not scheduled")
        legacy.add_argument("--dry-run", action="store_true",
                            help="sync-sections-all-terms only: fetch, parse and check, log the counts, write nothing")
    return parser


def _check_run_arguments(parser: argparse.ArgumentParser, args: argparse.Namespace) -> None:
    runner, job = RUNNERS[args.job], get_job(args.job)
    if args.dry_run and not runner.dry_run:
        parser.error(f"--dry-run is not supported by {args.job}")
    if args.terms and not job.per_term:
        parser.error(f"{args.job} does not run per term; --term does not apply")
    for term in args.terms or ():
        if not is_term_code(term):
            parser.error(f"{term!r} is not a term code (1YYT, such as the one in /api/terms)")
        if runner.active_only and not _is_active(term):
            parser.error(f"{args.job} runs for active terms only, and {term} is not one")


def _is_active(term: str) -> bool:
    try:
        return resolve_term(term).active
    except UnknownTerm:
        return False


def main(argv: Sequence[str] | None = None) -> None:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command != "run":
        if args.dry_run and args.command != "sync-sections-all-terms":
            parser.error("--dry-run is only supported by sync-sections-all-terms")
        _run_legacy(args.command, args.dry_run)
        return
    _check_run_arguments(parser, args)
    if not run_job(args.job, args.terms, dry_run=args.dry_run):
        sys.exit(1)

if __name__ == "__main__":
    main()
