"""Course credits from UW's academic calendar (Kuali), for decision D-69.

courses.credits is empty on every row: UW OpenData's course payload has no
units field (B-35). The academic calendar has them. This module reads each
course's credits from the calendar's public API and writes them to the courses
the catalogue already holds. It never creates a course, never touches any
other column but calendar_pid and calendar_updated, and never replaces a
value with nothing.

Nothing schedules it: whether credits come from here or the field is dropped
is the owner's decision (D-69). The calendar is published once a year under a
new catalogue id; pass the current one (it is in the address of the calendar's
course pages).

Run it only once the nightly catalogue sync keeps credits it has no value for
(WP-14: COALESCE in coursematch/pipeline/scrapers/opendataapi.py). Until then
that sync writes its own NULL over every course's credits each night.

    python -m coursematch.pipeline.scrapers.calendar --catalog-id <id> --dry-run --limit 20
    python -m coursematch.pipeline.scrapers.calendar --catalog-id <id>
"""

import argparse
import logging
import re
import sys
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

import requests
from sqlalchemy import text

from coursematch.database import connection

log = logging.getLogger(__name__)

KUALI_URL = "https://uwaterloocm.kuali.co/api/v1/catalog"
TIMEOUT_SECONDS = (5.0, 30.0)  # connect, read
MAX_FAILED_SHARE = 0.05
_CALENDAR_CODE = re.compile(r"^([A-Z]{2,10})([0-9]{3,4}[A-Z]{0,3})$")


class CalendarError(RuntimeError):
    """The calendar could not be read, or the run failed too often to be trusted; nothing was written."""


def course_id_for(calendar_code: str) -> str | None:
    """The calendar's "CS341" as our "CS 341"; None for a code of another form."""
    match = _CALENDAR_CODE.match(calendar_code.strip())
    return f"{match[1]} {match[2]}" if match else None


def parse_credits(details: Mapping[str, Any]) -> float | None:
    """A course's credits from its calendar entry: `credits.value`, a number or a {min, max} with min = max.

    A range (0.25 to 0.5) or anything unrecognised is None: no number is better than a wrong one.
    """
    credits = details.get("credits")
    value = credits.get("value") if isinstance(credits, Mapping) else None
    if isinstance(value, Mapping):
        low, high = value.get("min"), value.get("max")
        value = low if low == high else None
    if isinstance(value, bool):
        return None
    if isinstance(value, str):
        try:
            value = float(value)
        except ValueError:
            return None
    if isinstance(value, int | float) and 0 <= value <= 10:
        return float(value)
    return None


@dataclass(frozen=True)
class CalendarCourse:
    pid: str
    course_id: str


class CalendarClient:
    def __init__(self, catalog_id: str, session: requests.Session | None = None):
        self._catalog_id = catalog_id
        self._session = session or requests.Session()
        self._session.headers.update({"Accept": "application/json"})

    def _get(self, path: str) -> Any:
        try:
            response = self._session.get(f"{KUALI_URL}/{path}", timeout=TIMEOUT_SECONDS)
        except requests.RequestException as exc:
            raise CalendarError(f"{path}: {type(exc).__name__}") from exc
        if response.status_code != 200:
            raise CalendarError(f"{path}: HTTP {response.status_code}")
        try:
            return response.json()
        except ValueError as exc:
            raise CalendarError(f"{path}: the answer is not JSON") from exc

    def list_courses(self) -> list[CalendarCourse]:
        """Every course in the catalogue whose code reads as ours."""
        listing = self._get(f"courses/{self._catalog_id}?q=")
        if not isinstance(listing, list):
            raise CalendarError(f"the course list is a {type(listing).__name__}, not a list")
        courses = []
        for entry in listing:
            if not isinstance(entry, Mapping):
                continue
            pid, code = entry.get("pid"), entry.get("__catalogCourseId")
            course_id = course_id_for(code) if isinstance(code, str) else None
            if isinstance(pid, str) and course_id:
                courses.append(CalendarCourse(pid, course_id))
        return courses

    def credits(self, pid: str) -> float | None:
        details = self._get(f"course/{self._catalog_id}/{pid}")
        if not isinstance(details, Mapping):
            raise CalendarError(f"course {pid}: the answer is a {type(details).__name__}, not an object")
        return parse_credits(details)


@dataclass
class CreditsResult:
    listed: int = 0
    in_catalogue: int = 0
    with_credits: int = 0
    failed: int = 0
    updated: int = 0


_WRITE_CREDITS = text("""
    UPDATE courses AS c SET credits = v.credits, calendar_pid = v.pid, calendar_updated = now()
    FROM unnest(CAST(:ids AS text[]), CAST(:credits AS double precision[]), CAST(:pids AS text[]))
         AS v(course_id, credits, pid)
    WHERE c.course_id = v.course_id
      AND (c.credits IS DISTINCT FROM v.credits OR c.calendar_pid IS DISTINCT FROM v.pid)
""")


def sync_credits(client: CalendarClient, *, dry_run: bool = False, limit: int | None = None) -> CreditsResult:
    """Read every catalogue course's credits, then write them in one transaction. Raises CalendarError.

    Everything is read before anything is written, so a failed run changes nothing.
    """
    listed = client.list_courses()
    if not listed:
        raise CalendarError("the calendar listed no courses; nothing was written")
    with connection.engine.connect() as conn:
        ours = set(conn.execute(text("SELECT course_id FROM courses")).scalars())
    wanted = [course for course in listed if course.course_id in ours][:limit]
    result = CreditsResult(listed=len(listed), in_catalogue=len(wanted))
    found: dict[str, tuple[float, str]] = {}
    for course in wanted:
        try:
            credits = client.credits(course.pid)
        except CalendarError as exc:
            result.failed += 1
            log.warning("Calendar entry of %s could not be read: %s", course.course_id, exc)
            continue
        if credits is not None:
            found[course.course_id] = (credits, course.pid)
    result.with_credits = len(found)
    if result.failed > len(wanted) * MAX_FAILED_SHARE:
        raise CalendarError(f"{result.failed} of {len(wanted)} calendar entries could not be read; nothing was written")
    if not dry_run and found:
        with connection.engine.begin() as conn:
            result.updated = conn.execute(_WRITE_CREDITS, {
                "ids": list(found), "credits": [credits for credits, _ in found.values()],
                "pids": [pid for _, pid in found.values()],
            }).rowcount
    log.info("Calendar credits%s: %s", " (dry run, nothing written)" if dry_run else "", result)
    return result


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--catalog-id", required=True, help="the calendar's current catalogue id")
    parser.add_argument("--dry-run", action="store_true", help="read the calendar; write nothing")
    parser.add_argument("--limit", type=int, help="read only the first N courses (with --dry-run only)")
    args = parser.parse_args(argv)
    if args.limit is not None and not args.dry_run:
        parser.error("--limit is for dry runs")
    try:
        result = sync_credits(CalendarClient(args.catalog_id), dry_run=args.dry_run, limit=args.limit)
    except CalendarError:
        log.exception("Calendar credits run failed")
        return 1
    print(result)
    return 0


if __name__ == "__main__":
    from coursematch.ops.logging_setup import setup_logging

    setup_logging()
    sys.exit(main())
