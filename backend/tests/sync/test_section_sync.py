"""The sections sync of an active term (sync-sections): fetch, check, then one transaction (B-02, B-11, B-28, B-31).

UW is the recorded Winter 2027 term (tests/sync/support.py) played back
through the real client; the database is the migrated schema.
"""

from datetime import UTC, datetime, timedelta

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.exc import DataError

from coursematch.domain.sections import parse_class_schedule, upsert_sections
from coursematch.domain.terms import UnknownTerm
from coursematch.pipeline import full_opendata_sync as opendata
from coursematch.pipeline.scrapers import opendataapi
from coursematch.pipeline.scrapers.opendataapi import (
    ScheduleSyncAborted,
    TermNotPublished,
)
from tests.sync.support import (
    TERM,
    FakeUw,
    fail_in_the_database,
    recorded_term,
    section_rows,
    synthetic_class,
    synthetic_term,
)

WAVE0_ROW = text(
    "INSERT INTO sections (course_id, term_code, class_number, section_code, time_days, room,"
    " enrollment_capacity, enrollment_total, last_updated)"
    " VALUES (:course_id, :term, :class_number, :code, :days, 'UW U', 10, 1, now() - interval '1 day')"
)


def add_wave0_row(engine: Engine, course_id: str, class_number: int, *, term: str = TERM, code: str = "1",
                  days: str | None = "TR") -> None:
    """A row as the wave-0 bulk sync wrote it: digits-only code, raw day code, no time, no component."""
    with engine.begin() as conn:
        conn.execute(WAVE0_ROW, {"course_id": course_id, "term": term, "class_number": class_number,
                                 "code": code, "days": days})


def stored_columns(engine: Engine, columns: list[str]) -> dict[int, dict[str, object]]:
    return {number: {column: row[column] for column in columns} for number, row in section_rows(engine, TERM).items()}


def test_the_term_is_stored_as_the_shared_rows_each_class_under_its_own_listing(sync_db, uw: FakeUw):
    uw_term = recorded_term()
    uw.serve(uw_term)
    add_wave0_row(sync_db, "CM 730", 5562)  # a cross-listed class filed under the wrong listing, as in production

    result = opendata.sync_sections(TERM)

    shared = uw_term.shared_rows()
    assert stored_columns(sync_db, list(shared[5757])) == shared
    rows = section_rows(sync_db, TERM)
    assert (rows[5562]["course_id"], rows[5802]["course_id"]) == ("CS 687", "CM 730")
    assert rows[5757]["section_code"] == "LEC 001" and rows[5757]["component"] == "LEC"
    assert len(rows[7490]["meetings"]) > 1, "every meeting is kept, not only the first"
    assert all(row["removed_at"] is None for row in rows.values())
    assert result.written == len(rows) and result.fetch_failures == 0 and result.pruned


def test_a_class_uw_no_longer_lists_is_marked_removed_and_kept(sync_db, uw: FakeUw):
    uw.serve(recorded_term())
    add_wave0_row(sync_db, "CS 135", 9999)
    add_wave0_row(sync_db, "CS 135", 9999, term="1265")

    result = opendata.sync_sections(TERM)

    gone = section_rows(sync_db, TERM)[9999]
    assert gone["removed_at"] is not None, "marked removed, never deleted: schedules and watches point at rows"
    assert result.marked_removed == 1
    assert section_rows(sync_db, "1265")[9999]["removed_at"] is None, "another term is never touched"


@pytest.mark.parametrize("problem", ["most fetches fail", "empty course list", "no scheduled course", "no class"])
def test_an_implausible_fetch_writes_nothing(sync_db, uw: FakeUw, problem):
    uw_term = recorded_term()
    uw.serve(uw_term)
    if problem == "most fetches fail":
        for course_id in list(uw_term.classes)[:10]:
            uw.answer(f"/v3/ClassSchedules/{TERM}/{course_id}", status=500)
    elif problem == "empty course list":
        uw.answer(f"/v3/Courses/{TERM}", json=[])
    elif problem == "no scheduled course":
        uw.answer(f"/v3/ClassSchedules/{TERM}", json=[])
    else:
        for course_id in uw_term.classes:
            uw.answer(f"/v3/ClassSchedules/{TERM}/{course_id}", json=[])
    add_wave0_row(sync_db, "CS 135", 5757)
    before = section_rows(sync_db, TERM)

    with pytest.raises(ScheduleSyncAborted):
        opendata.sync_sections(TERM)

    assert section_rows(sync_db, TERM) == before


def test_an_unpublished_term_is_reported_as_such(sync_db, uw: FakeUw):
    uw.answer(f"/v3/Courses/{TERM}", status=404)
    with pytest.raises(TermNotPublished):
        opendata.sync_sections(TERM)
    assert uw.requested(f"/v3/Courses/{TERM}") == 1, "a 404 is an answer, not retried"


def test_a_few_failed_fetches_write_the_rest_and_mark_nothing_removed(sync_db, uw: FakeUw):
    uw_term = synthetic_term(40)
    uw.serve(uw_term)
    failing = list(uw_term.classes)[:2]  # 2 of 40: exactly the 5% allowed
    for course_id in failing:
        uw.answer(f"/v3/ClassSchedules/{TERM}/{course_id}", status=500)
    add_wave0_row(sync_db, "SYN 100", 100_000)  # a class of a course whose fetch fails
    add_wave0_row(sync_db, "SYN 139", 999_999)  # a class no answer lists

    result = opendata.sync_sections(TERM)

    rows = section_rows(sync_db, TERM)
    assert result.fetch_failures == 2 and result.written == 76 and not result.pruned
    assert rows[100_000]["section_code"] == "1", "the failed course's rows stay as they were"
    assert rows[999_999]["removed_at"] is None, "nothing is marked removed while a course's state is unknown"


def test_a_failed_fetch_is_retried_and_a_recovered_one_counts_as_fetched(sync_db, uw: FakeUw):
    uw_term = synthetic_term(3)
    uw.serve(uw_term)
    course_id = next(iter(uw_term.classes))
    path = f"/v3/ClassSchedules/{TERM}/{course_id}"
    uw.answer_in_turn(path, (500, None), (200, uw_term.classes[course_id]))

    result = opendata.sync_sections(TERM)

    assert result.fetch_failures == 0 and result.written == 6
    assert uw.requested(path) >= 2


def test_far_fewer_sections_than_the_term_holds_is_refused(sync_db, uw: FakeUw):
    uw.serve(recorded_term())
    for number in range(400):
        add_wave0_row(sync_db, "OLD 100", 200_000 + number)
    before = section_rows(sync_db, TERM)

    with pytest.raises(ScheduleSyncAborted, match="sections fetched but the term has 400"):
        opendata.sync_sections(TERM)

    assert section_rows(sync_db, TERM) == before


def test_a_row_the_api_refreshed_during_the_sync_is_kept_and_raises_no_conflict(sync_db, uw: FakeUw, monkeypatch):
    """The old sync's plain INSERT failed on UNIQUE (term_code, class_number) when a user opened a course mid-run."""
    uw_term = recorded_term()
    uw.serve(uw_term)
    lecture = next(item for item in uw_term.classes["012040"] if item["classNumber"] == 5757)
    fetcher_class = opendata.OpenDataFetcher
    fetch = fetcher_class.fetch_schedule_by_course_id

    def fetch_then_refresh(self, term, course_id):
        answer = fetch(self, term, course_id)
        if course_id == "012040":  # the API's on-demand refresh writes CS 135 between the fetch and the write
            newer = {**lecture, "enrolledStudents": 77}
            with sync_db.begin() as conn:
                upsert_sections(conn, [parse_class_schedule(newer, TERM, "CS 135")],
                                fetched_at=datetime.now(UTC) + timedelta(seconds=1))
        return answer

    monkeypatch.setattr(fetcher_class, "fetch_schedule_by_course_id", fetch_then_refresh)

    result = opendata.sync_sections(TERM)

    row = section_rows(sync_db, TERM)[5757]
    assert row["enrollment_total"] == 77, "the newer write wins; the sync never moves a row back in time"
    assert row["removed_at"] is None
    assert result.written == len(uw_term.shared_rows()) - 1


def test_a_dry_run_reads_everything_and_writes_nothing(sync_db, uw: FakeUw):
    uw.serve(recorded_term())
    add_wave0_row(sync_db, "CS 135", 9999)
    before = section_rows(sync_db, TERM)

    result = opendata.sync_sections(TERM, dry_run=True)

    assert section_rows(sync_db, TERM) == before
    assert result.rows == len(recorded_term().shared_rows()) and result.written == 0 and result.live_before == 1


def test_only_an_active_term_is_synced_and_pruned(sync_db, uw: FakeUw):
    with pytest.raises(opendata.InactiveTerm):
        opendata.sync_sections("1265")
    with pytest.raises(UnknownTerm):
        opendata.sync_sections("1279")
    assert uw.paths() == [], "nothing is fetched for a term that may not be synced"


@pytest.mark.parametrize("broken, refused", [(2, False), (3, True)])
def test_classes_that_do_not_parse_are_counted_and_more_than_2_percent_write_nothing(sync_db, uw: FakeUw,
                                                                                     broken, refused):
    uw_term = synthetic_term(50)  # 100 classes
    unparsed = []
    for items in uw_term.classes.values():
        for item in items:
            if len(unparsed) < broken:
                item["scheduleData"][0]["classMeetingStartTime"] = "soon"
                unparsed.append(item["classNumber"])
    uw.serve(uw_term)
    for number in unparsed:
        add_wave0_row(sync_db, "SYN 100", number)
    before = section_rows(sync_db, TERM)

    if refused:
        with pytest.raises(ScheduleSyncAborted, match="3 of 100 classes could not be parsed or filed"):
            opendata.sync_sections(TERM)
        assert section_rows(sync_db, TERM) == before
        return
    result = opendata.sync_sections(TERM)
    rows = section_rows(sync_db, TERM)
    assert result.parse_failures == 2 and result.written == 98
    assert all(rows[number] == before[number] for number in unparsed), \
        "a class UW still lists is neither half-written nor marked removed because it did not parse"


def test_a_class_listed_under_two_course_ids_is_written_once_and_always_the_same_way(sync_db, uw: FakeUw):
    uw_term = synthetic_term(2, classes_each=1)
    first, second = sorted(uw_term.classes)
    twin = {**uw_term.classes[first][0], "courseId": second, "enrolledStudents": 49}
    uw_term.classes[second].append(twin)
    uw.serve(uw_term)

    result = opendata.sync_sections(TERM)

    assert result.duplicates == 1
    assert section_rows(sync_db, TERM)[twin["classNumber"]]["enrollment_total"] == 10, \
        "the copy under the first course id in order wins, so two runs never disagree"


def test_a_class_that_matches_no_listing_is_left_as_stored_and_never_marked_removed(sync_db, uw: FakeUw):
    """UW still lists it, so it is not removed; the course list does not say whose it is, so it is not rewritten."""
    uw_term = synthetic_term(50)  # 100 classes
    stray = synthetic_class("099999", 777_777)  # a course id /v3/Courses/{term} does not list
    uw_term.classes["099999"] = [stray]
    uw.serve(uw_term)
    add_wave0_row(sync_db, "SYN 999", 777_777)
    before = section_rows(sync_db, TERM)[777_777]

    result = opendata.sync_sections(TERM)

    assert result.unfiled == 1 and result.pruned
    assert section_rows(sync_db, TERM)[777_777] == before


def test_a_scheduled_course_entry_that_is_not_a_course_id_counts_as_a_failed_fetch(sync_db, uw: FakeUw):
    """Its classes are unknown, so nothing may be marked removed, exactly as when a fetch fails."""
    uw_term = synthetic_term(40)
    uw.serve(uw_term)
    uw.answer(f"/v3/ClassSchedules/{TERM}", json=[*uw_term.classes, None])
    add_wave0_row(sync_db, "SYN 139", 999_999)  # a class no answer lists

    result = opendata.sync_sections(TERM)

    assert result.fetch_failures == 1 and not result.pruned and result.written == 80
    assert section_rows(sync_db, TERM)[999_999]["removed_at"] is None


def test_scheduled_courses_none_of_which_is_a_course_id_is_a_changed_shape_not_an_unpublished_term(sync_db,
                                                                                                    uw: FakeUw):
    uw.serve(recorded_term())
    uw.answer(f"/v3/ClassSchedules/{TERM}", json=[None, 12040, {"courseId": "012040"}])

    with pytest.raises(ScheduleSyncAborted, match="none of the 3 entries") as refused:
        opendata.sync_sections(TERM)

    assert not isinstance(refused.value, TermNotPublished)


def test_rows_already_marked_removed_do_not_count_toward_the_keep_ratio(sync_db, uw: FakeUw):
    """Removed rows are kept for ever; counting them would one day refuse every nightly sync."""
    uw.serve(recorded_term())
    for number in range(400):
        add_wave0_row(sync_db, "OLD 100", 200_000 + number)
    with sync_db.begin() as conn:
        conn.execute(text("UPDATE sections SET removed_at = now() - interval '30 days' WHERE course_id = 'OLD 100'"))

    result = opendata.sync_sections(TERM)

    assert result.live_before == 0 and result.written == len(recorded_term().shared_rows())


def test_a_write_that_fails_part_way_leaves_every_row_as_it_was(sync_db, uw: FakeUw, monkeypatch):
    """The upsert and the marking of removed classes are one transaction: neither is kept without the other."""
    uw.serve(recorded_term())
    add_wave0_row(sync_db, "CS 135", 5757)  # rewritten by the upsert
    add_wave0_row(sync_db, "CS 135", 9999)  # to be marked removed
    monkeypatch.setattr(opendataapi, "mark_removed", fail_in_the_database)
    before = section_rows(sync_db, TERM)

    with pytest.raises(DataError):
        opendata.sync_sections(TERM)

    assert section_rows(sync_db, TERM) == before
