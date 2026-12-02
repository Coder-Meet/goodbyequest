"""The monthly UWFlow job: ratings, professors and reviews for every course in the catalogue.

Each course is looked up on its own and written in one transaction of its own
(rating, professors, links, reviews: a handful of statements), so a failure
loses that course only. The run then judges itself and raises, so cron exits
non-zero, when (B-36):

- the catalogue has no course to look up;
- UWFlow answered any lookup with GraphQL errors (the query no longer fits);
- more than MAX_FAILED_SHARE of lookups failed, or MAX_FAILURES_IN_A_ROW
  failed in a row (then it stops at once instead of asking 10,000 times);
- fewer than MIN_FOUND_SHARE of the courses were on UWFlow (the course codes
  no longer match).

After a successful run, run the `embeddings` job: new and edited reviews have
no vector until then.

    python -m coursematch.pipeline.full_uwflow_sync --dry-run --limit 5   # asks UWFlow, writes nothing
"""

import argparse
import datetime as dt
import logging
import sys
import time
from collections.abc import Sequence
from dataclasses import dataclass

from sqlalchemy import case, func, null, or_, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import Connection
from sqlalchemy.exc import SQLAlchemyError

from coursematch.database import connection
from coursematch.database.models import CourseProfessor, CourseRating, Professor, Review
from coursematch.ops.job_runs import job_run
from coursematch.pipeline.scrapers.uwflow import (
    CourseData,
    ProfData,
    ProfRatingData,
    ReviewData,
    UWFlowClient,
    UWFlowError,
    UWFlowQueryError,
)

log = logging.getLogger(__name__)

MAX_FAILED_SHARE = 0.05
MAX_FAILURES_IN_A_ROW = 25
MIN_FOUND_SHARE = 0.5
# Between lookups, to stay a light load on a volunteer-run site. About 11,000
# lookups then take one to two hours.
DELAY_SECONDS = 0.2


class UWFlowSyncFailed(RuntimeError):
    """The run could not refresh enough of the data to count as a success."""


@dataclass
class UWFlowSyncResult:
    courses: int
    looked_up: int = 0
    found: int = 0
    not_on_uwflow: int = 0
    failed: int = 0
    query_errors: int = 0
    ratings: int = 0
    reviews: int = 0
    professors: int = 0

    @property
    def rows(self) -> int:
        """What job_runs records: course ratings and reviews written."""
        return self.ratings + self.reviews

    def summary(self) -> str:
        return (f"{self.looked_up} of {self.courses} courses looked up: {self.found} found, "
                f"{self.not_on_uwflow} not on UWFlow, {self.failed} failed, {self.query_errors} GraphQL errors; "
                f"wrote {self.ratings} ratings, {self.reviews} reviews, {self.professors} professors")


def catalogue_courses(limit: int | None = None) -> list[str]:
    """The courses to look up: every catalogue course with a code UWFlow can know ("CS 341", "MATH 136L")."""
    with connection.engine.connect() as conn:
        return list(conn.execute(text("""
            SELECT course_id FROM courses
            WHERE course_id ~ '^[A-Z]{2,10} [0-9]{3,4}[A-Z]{0,3}$'
            ORDER BY course_id LIMIT :limit
        """), {"limit": limit}).scalars())


def sync_uwflow(client: UWFlowClient, *, limit: int | None = None, dry_run: bool = False) -> UWFlowSyncResult:
    """Look every catalogue course up on UWFlow and store what it has; raises UWFlowSyncFailed (see the module doc)."""
    course_ids = catalogue_courses(limit)
    if not course_ids:
        raise UWFlowSyncFailed("the catalogue has no course to look up; nothing was asked or written")
    result = UWFlowSyncResult(courses=len(course_ids))
    in_a_row = 0
    for course_id in course_ids:
        if result.looked_up:
            time.sleep(DELAY_SECONDS)
        result.looked_up += 1
        try:
            course = client.fetch_course(course_id)
            if course is None:
                result.not_on_uwflow += 1
            else:
                if not dry_run:
                    _store(course_id, course, result)
                result.found += 1
            in_a_row = 0
        except UWFlowQueryError as exc:
            result.query_errors += 1
            in_a_row += 1
            log.warning("UWFlow refused the query: %s", exc)
        except (UWFlowError, SQLAlchemyError) as exc:
            result.failed += 1
            in_a_row += 1
            log.warning("UWFlow lookup of %s failed: %s", course_id, exc)
        if in_a_row >= MAX_FAILURES_IN_A_ROW:
            raise UWFlowSyncFailed(f"{in_a_row} lookups in a row failed; stopped. {result.summary()}")
    _judge(result)
    log.info("UWFlow sync%s: %s", " (dry run, nothing written)" if dry_run else "", result.summary())
    return result


def _judge(result: UWFlowSyncResult) -> None:
    problems = []
    if result.query_errors:
        problems.append(f"{result.query_errors} lookups had GraphQL errors")
    if result.failed > result.looked_up * MAX_FAILED_SHARE:
        problems.append(f"{result.failed} lookups failed, more than {MAX_FAILED_SHARE:.0%}")
    if result.found < result.looked_up * MIN_FOUND_SHARE:
        problems.append(f"only {result.found} courses were found on UWFlow, fewer than {MIN_FOUND_SHARE:.0%}")
    if problems:
        raise UWFlowSyncFailed("; ".join(problems) + f". {result.summary()}")


def run_uwflow_job() -> UWFlowSyncResult:
    """The `uwflow` job, recorded in job_runs (rows = ratings and reviews written)."""
    with job_run("uwflow") as run:
        result = sync_uwflow(UWFlowClient())
        run.rows = result.rows
    return result


# ── Writing one course ─────────────────────────────────────────────
def _score_text(value: float | None) -> str | None:
    """A score as the reviews table holds it (its columns are text): 1.0 is "1", 0.5 is "0.5"."""
    if value is None:
        return None
    return str(int(value)) if value.is_integer() else str(value)


def _time_text(value: dt.datetime | None) -> str | None:
    """A UTC time as the reviews table holds it: PostgreSQL's text form, "2026-03-18 18:53:52.45698"."""
    if value is None:
        return None
    stamp = value.astimezone(dt.UTC).replace(tzinfo=None).isoformat(sep=" ")
    return stamp.rstrip("0") if "." in stamp else stamp


def _review_row(course_id: str, course: CourseData, review: ReviewData) -> dict[str, object]:
    return {
        "id": review.id,
        "course_id": course_id,
        "uwflow_course_id": course.id,
        "professor_id": None if review.prof_id is None else str(review.prof_id),
        "liked": _score_text(review.liked),
        "course_easy": _score_text(review.course_easy),
        "course_useful": _score_text(review.course_useful),
        "prof_clear": _score_text(review.prof_clear),
        "prof_engaging": _score_text(review.prof_engaging),
        "course_comment": review.course_comment,
        "prof_comment": review.prof_comment,
        "created_at": _time_text(review.created_at),
        "updated_at": _time_text(review.updated_at),
    }


_UNRATED = ProfRatingData(liked=None, clear=None, engaging=None, filled_count=0, comment_count=0)


def _prof_row(prof: ProfData, *, teaching: bool) -> dict[str, object]:
    """A professors row. One known only from a review keeps the picture and ratings it has."""
    row: dict[str, object] = {"id": prof.id, "code": prof.code, "name": prof.name, "uwflow_url": prof.url}
    if teaching:
        rating = prof.rating or _UNRATED
        row.update(picture_url=prof.picture_url, rating_liked=rating.liked, rating_clear=rating.clear,
                   rating_engaging=rating.engaging, filled_count=rating.filled_count,
                   comment_count=rating.comment_count)
    return row


def _upsert_profs(conn: Connection, profs: Sequence[ProfData], *, teaching: bool) -> None:
    if not profs:
        return
    rows = [_prof_row(prof, teaching=teaching) for prof in profs]
    statement = insert(Professor).values(rows)
    updated = {name: statement.excluded[name] for name in rows[0] if name != "id"}
    conn.execute(statement.on_conflict_do_update(index_elements=["id"],
                                                 set_={**updated, "last_updated": func.now()}))


def _store(course_id: str, course: CourseData, result: UWFlowSyncResult) -> None:
    rating = course.rating
    rating_row = {
        "course_id": course_id, "uwflow_id": course.id, "uwflow_url": course.url,
        "description": course.description, "prereqs": course.prereqs, "coreqs": course.coreqs,
        "antireqs": course.antireqs, "rating_liked": rating.liked, "rating_easy": rating.easy,
        "rating_useful": rating.useful, "filled_count": rating.filled_count, "comment_count": rating.comment_count,
        "leads_to": ", ".join(course.postrequisites) or None,
    }
    reviews = list({review.id: review for review in course.reviews}.values())
    with connection.engine.begin() as conn:
        statement = insert(CourseRating).values(rating_row)
        conn.execute(statement.on_conflict_do_update(
            constraint="uq_course_rating_course",
            set_={**{name: statement.excluded[name] for name in rating_row if name != "course_id"},
                  "last_updated": func.now()},
        ))
        _upsert_profs(conn, course.profs_teaching, teaching=True)
        _upsert_profs(conn, course.review_profs, teaching=False)
        if course.profs_teaching:
            conn.execute(insert(CourseProfessor).values(
                [{"course_id": course_id, "professor_id": prof.id} for prof in course.profs_teaching]
            ).on_conflict_do_nothing(index_elements=["course_id", "professor_id"]))
        if reviews:
            rows = [_review_row(course_id, course, review) for review in reviews]
            statement = insert(Review).values(rows)
            stored = Review.__table__.c
            changed_text = or_(stored.course_comment.is_distinct_from(statement.excluded.course_comment),
                               stored.prof_comment.is_distinct_from(statement.excluded.prof_comment))
            conn.execute(statement.on_conflict_do_update(index_elements=["id"], set_={
                **{name: statement.excluded[name] for name in rows[0] if name != "id"},
                # A vector made from the old comment would find the review by text it no longer has.
                "comment_embedding": case((changed_text, null()), else_=stored.comment_embedding),
            }))
    result.ratings += 1
    result.reviews += len(reviews)
    result.professors += len(course.profs_teaching) + len(course.review_profs)


# ── Command line ───────────────────────────────────────────────────
def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--dry-run", action="store_true", help="look courses up and judge the run; write nothing")
    parser.add_argument("--limit", type=int, help="look up only the first N courses (with --dry-run only)")
    args = parser.parse_args(argv)
    if args.limit is not None and not args.dry_run:
        parser.error("--limit is for dry runs: a partial run must not be recorded as the month's refresh")
    try:
        if args.dry_run:
            result = sync_uwflow(UWFlowClient(), limit=args.limit, dry_run=True)
        else:
            result = run_uwflow_job()
    except Exception:
        log.exception("UWFlow sync failed")
        return 1
    print(result.summary())
    return 0


if __name__ == "__main__":
    from coursematch.ops.logging_setup import setup_logging

    setup_logging()
    sys.exit(main())
