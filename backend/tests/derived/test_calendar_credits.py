"""Credits from the academic calendar (B-35): only for courses we hold, never a value replaced by nothing.

Kuali is never called: `responses` answers at its real address. The answers'
shape is the one the old calendar scraper read (a list of {pid,
__catalogCourseId}, and `credits.value` per course).
"""

import pytest
import responses
from sqlalchemy import text

from coursematch.pipeline.scrapers import calendar
from coursematch.pipeline.scrapers.calendar import (
    KUALI_URL,
    CalendarClient,
    CalendarError,
    course_id_for,
    parse_credits,
    sync_credits,
)
from tests.derived.catalogue import add_courses

CATALOG = "test-catalog"


@pytest.fixture
def kuali():
    with responses.RequestsMock(assert_all_requests_are_fired=False) as mock:
        yield mock


def _list(mock, entries):
    mock.get(f"{KUALI_URL}/courses/{CATALOG}?q=", json=entries)


def _details(mock, pid, body=None, status=200):
    mock.get(f"{KUALI_URL}/course/{CATALOG}/{pid}", json=body, status=status)


def _credits(engine):
    with engine.connect() as conn:
        return {row.course_id: (row.credits, row.calendar_pid) for row in conn.execute(text(
            "SELECT course_id, credits, calendar_pid FROM courses ORDER BY course_id"))}


@pytest.mark.parametrize(("details", "credits"), [
    ({"credits": {"value": 0.5}}, 0.5),
    ({"credits": {"value": "0.50"}}, 0.5),
    ({"credits": {"value": 1}}, 1.0),
    ({"credits": {"value": {"min": "0.25", "max": "0.25"}}}, 0.25),
    ({"credits": {"value": {"min": 0.25, "max": 0.25}}}, 0.25),
    ({"credits": {"value": {"min": 0.25, "max": 0.5}}}, None),
    ({"credits": {"value": "half"}}, None),
    ({"credits": {"value": True}}, None),
    ({"credits": {"value": 40}}, None),
    ({"credits": 0.5}, None),
    ({}, None),
])
def test_credits_are_read_only_when_they_are_one_plain_number(details, credits):
    assert parse_credits(details) == credits


@pytest.mark.parametrize(("code", "course_id"), [
    ("CS341", "CS 341"), ("MATH136L", "MATH 136L"), ("ECE6616PD", "ECE 6616PD"), ("CS 341", None), ("341", None),
])
def test_calendar_codes_map_to_ours(code, course_id):
    assert course_id_for(code) == course_id


def test_credits_are_written_for_the_courses_we_hold_and_kept_where_the_calendar_has_none(app_database, kuali):
    add_courses(app_database, "CS 341", "CS 486", "MATH 135")
    with app_database.begin() as conn:
        conn.execute(text("UPDATE courses SET credits = 0.5 WHERE course_id = 'MATH 135'"))
    _list(kuali, [{"pid": "p1", "__catalogCourseId": "CS341"}, {"pid": "p2", "__catalogCourseId": "CS486"},
                  {"pid": "p3", "__catalogCourseId": "MATH135"}, {"pid": "p9", "__catalogCourseId": "ART999"},
                  {"pid": 4, "__catalogCourseId": "CS135"}, "junk"])
    _details(kuali, "p1", {"credits": {"value": 0.5}})
    _details(kuali, "p2", {"credits": {"value": {"min": 0.25, "max": 0.5}}})
    _details(kuali, "p3", {"credits": {}})

    result = sync_credits(CalendarClient(CATALOG))

    assert _credits(app_database) == {"CS 341": (0.5, "p1"), "CS 486": (None, None), "MATH 135": (0.5, None)}
    assert (result.listed, result.in_catalogue, result.with_credits, result.failed, result.updated) == (4, 3, 1, 0, 1)
    assert sync_credits(CalendarClient(CATALOG)).updated == 0, "nothing changed, nothing written"


def test_a_dry_run_reads_up_to_its_limit_and_writes_nothing(app_database, kuali, capsys):
    add_courses(app_database, "CS 341", "CS 486", "CS 240")
    _list(kuali, [{"pid": f"p{n}", "__catalogCourseId": code} for n, code in enumerate(("CS341", "CS486", "CS240"))])
    for n in range(3):
        _details(kuali, f"p{n}", {"credits": {"value": 0.5}})

    assert calendar.main(["--catalog-id", CATALOG, "--dry-run", "--limit", "1"]) == 0

    assert _credits(app_database) == {"CS 240": (None, None), "CS 341": (None, None), "CS 486": (None, None)}
    printed = capsys.readouterr().out
    assert "in_catalogue=1" in printed and "with_credits=1" in printed
    assert [call.request.url for call in kuali.calls if "/course/" in call.request.url] == [
        f"{KUALI_URL}/course/{CATALOG}/p0"]


def test_too_many_unreadable_entries_fail_the_run_and_write_nothing(app_database, kuali):
    add_courses(app_database, "CS 341", "CS 486")
    _list(kuali, [{"pid": "p1", "__catalogCourseId": "CS341"}, {"pid": "p2", "__catalogCourseId": "CS486"}])
    _details(kuali, "p1", {"credits": {"value": 0.5}})
    _details(kuali, "p2", status=500)

    with pytest.raises(CalendarError, match="1 of 2 calendar entries could not be read; nothing was written"):
        sync_credits(CalendarClient(CATALOG))

    assert _credits(app_database) == {"CS 341": (None, None), "CS 486": (None, None)}


@pytest.mark.parametrize(("reply", "message"), [
    ({"json": []}, "the calendar listed no courses"),
    ({"json": {"error": "no"}}, "the course list is a dict"),
    ({"status": 404}, "HTTP 404"),
    ({"body": "<html>"}, "the answer is not JSON"),
])
def test_a_calendar_that_cannot_be_listed_fails_before_anything_is_written(app_database, kuali, reply, message):
    kuali.get(f"{KUALI_URL}/courses/{CATALOG}?q=", **reply)

    with pytest.raises(CalendarError, match=message):
        sync_credits(CalendarClient(CATALOG))


def test_the_command_needs_a_catalogue_id_and_exits_1_on_failure(app_database, kuali):
    with pytest.raises(SystemExit):
        calendar.main([])
    with pytest.raises(SystemExit):
        calendar.main(["--catalog-id", CATALOG, "--limit", "5"])
    _list(kuali, [])
    assert calendar.main(["--catalog-id", CATALOG]) == 1
