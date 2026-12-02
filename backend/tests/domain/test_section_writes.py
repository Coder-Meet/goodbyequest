"""upsert_sections and mark_removed on a disposable PostgreSQL migrated to head (B-02, B-28, B-31)."""

from dataclasses import replace
from datetime import UTC, datetime, timedelta

import psycopg2.errors
import pytest
from domain_helpers import class_by_number, load_uw
from sqlalchemy import event, text
from sqlalchemy.exc import OperationalError

from coursematch.domain.sections import (
    SectionRow,
    mark_removed,
    parse_class_schedule,
    upsert_sections,
)

T1 = datetime(2026, 11, 20, 12, 0, tzinfo=UTC)
T2 = T1 + timedelta(minutes=2)
T3 = T1 + timedelta(minutes=4)
CS_135 = [5757, 5758, 5759, 5760]


def rows_of(name, term="1271", course="CS 135"):
    return [parse_class_schedule(item, term, course) for item in load_uw(name)]


def stored(conn, term="1271"):
    result = conn.execute(text("SELECT * FROM sections WHERE term_code = :term ORDER BY class_number"),
                          {"term": term})
    return {row["class_number"]: dict(row) for row in result.mappings()}


def with_counts(row: SectionRow, capacity: int, enrolled: int) -> SectionRow:
    return replace(row, enrollment_capacity=capacity, enrollment_total=enrolled)


# ── upsert_sections ────────────────────────────────────────────────

def test_an_upsert_writes_every_column_of_the_row(db):
    rows = rows_of("1271_CS_135")
    assert upsert_sections(db, rows, fetched_at=T1) == 4

    table = stored(db)
    assert sorted(table) == CS_135
    for row in rows:
        written = table[row.class_number]
        for column, value in row.columns().items():
            assert written[column] == value, (row.class_number, column)
        assert written["last_updated"] == T1 and written["seats_updated_at"] == T1
        assert written["removed_at"] is None
    lecture = table[5757]
    assert (lecture["section_code"], lecture["component"], lecture["section_number"]) == ("LEC 001", "LEC", 1)
    assert lecture["time_days"] == "TTh" and lecture["course_offer_number"] == 1
    assert lecture["meetings"] == [{"day_pattern": "TTh", "start_time": "11:30", "end_time": "12:50",
                                    "date_start": "2027-01-11", "date_end": "2027-04-12", "location": "UW U"}]


def test_the_widest_row_the_parser_accepts_is_stored_as_parsed(db):
    """The parser's limits are the columns' limits: a row at every one of them is stored whole.

    The parse tests refuse one past each limit; this proves each limit itself
    fits the migrated schema, so neither side can drift from the columns.
    """
    widest = 2**31 - 1
    item = dict(class_by_number("1271_CS_135", 5757), classNumber=widest, courseComponent="ABCDEFGHIJ",
                classSection=999_999_999, courseOfferNumber=widest, associatedClassCode=-(2**31),
                maxEnrollmentCapacity=widest, enrolledStudents=widest)
    location = "C" * 60 + " " + "R" * 60   # campus is its first word cut to 50, room the whole cut to 100
    item["scheduleData"] = [dict(entry, locationName=location) for entry in item["scheduleData"]]
    row = parse_class_schedule(item, "1" * 10, "X" * 20)
    assert len(row.section_code) == 20

    assert upsert_sections(db, [row], fetched_at=T1) == 1
    written = stored(db, term="1" * 10)[widest]
    assert {column: written[column] for column in row.columns()} == row.columns()
    assert (written["campus"], written["room"]) == ("C" * 50, location[:100])


def test_an_upsert_repairs_every_column_of_a_row_the_old_bulk_sync_wrote(db):
    """A real broken term-1271 shape: digits-only code, 'R', no time, no dates, '' instructor."""
    db.execute(text(
        "INSERT INTO sections (course_id, term_code, class_number, section_code, associated_class, time_days,"
        " instructor, room, enrollment_capacity, enrollment_total, waitlist_total, last_updated)"
        " VALUES ('CS 135', '1271', 5757, '1', 0, 'TR', '', 'UW U', 125, 20, 7, :old)"
    ), {"old": T1 - timedelta(days=2)})
    upsert_sections(db, rows_of("1271_CS_135"), fetched_at=T1)

    repaired = stored(db)[5757]
    assert (repaired["section_code"], repaired["component"], repaired["section_number"]) == ("LEC 001", "LEC", 1)
    assert repaired["time_days"] == "TTh" and str(repaired["time_start"]) == "11:30:00"
    assert str(repaired["date_start"]) == "2027-01-11" and repaired["campus"] == "UW"
    assert repaired["instructor"] is None, "'' is nothing, so it is not kept"
    assert len(repaired["meetings"]) == 1 and repaired["course_offer_number"] == 1
    assert repaired["enrollment_total"] == 29 and repaired["last_updated"] == T1
    assert repaired["waitlist_total"] == 7, "waitlist columns are never touched"


def test_an_older_response_never_overwrites_a_newer_one(db):
    (lecture,) = [row for row in rows_of("1271_CS_135") if row.class_number == 5757]
    upsert_sections(db, [with_counts(lecture, 125, 60)], fetched_at=T2)
    before = stored(db)[5757]

    older = parse_class_schedule(dict(class_by_number("1271_CS_135", 5757), scheduleData=None, classSection=9),
                                 "1271", "CM 999")
    assert upsert_sections(db, [with_counts(older, 125, 10)], fetched_at=T1) == 0
    assert stored(db)[5757] == before


def test_a_newer_response_replaces_the_row_and_moves_last_updated_forward(db):
    (lecture,) = [row for row in rows_of("1271_CS_135") if row.class_number == 5757]
    upsert_sections(db, [with_counts(lecture, 125, 60)], fetched_at=T1)
    assert upsert_sections(db, [with_counts(lecture, 130, 61)], fetched_at=T2) == 1
    written = stored(db)[5757]
    assert (written["enrollment_capacity"], written["enrollment_total"]) == (130, 61)
    assert written["last_updated"] == T2 and written["seats_updated_at"] == T2


def test_a_response_with_the_same_fetch_time_applies_its_seat_counts(db):
    """Several responses can share one fetched_at (a batch is stamped with its oldest response).

    A write with an equal stamp applies in full, so its seat counts replace the stored ones too.
    """
    (lecture,) = [row for row in rows_of("1271_CS_135") if row.class_number == 5757]
    upsert_sections(db, [with_counts(lecture, 125, 29)], fetched_at=T1)

    assert upsert_sections(db, [with_counts(lecture, 125, 125)], fetched_at=T1) == 1
    written = stored(db)[5757]
    assert (written["enrollment_total"], written["is_closed"]) == (125, True)
    assert written["last_updated"] == T1 and written["seats_updated_at"] == T1


def test_a_row_without_last_updated_is_written_and_counted(db):
    """Production's sections.last_updated has no NOT NULL, and migrate_backup copies it as it is.

    A row without one is older than any response: the upsert repairs it, counts it and stamps it.
    """
    db.execute(text(
        "INSERT INTO sections (course_id, term_code, class_number, section_code, enrollment_capacity,"
        " enrollment_total, last_updated, seats_updated_at)"
        " VALUES ('CS 135', '1271', 5757, '1', 125, 20, NULL, NULL)"
    ))
    (lecture,) = [row for row in rows_of("1271_CS_135") if row.class_number == 5757]

    assert upsert_sections(db, [lecture], fetched_at=T1) == 1
    written = stored(db)[5757]
    assert {column: written[column] for column in lecture.columns()} == lecture.columns()
    assert (written["last_updated"], written["seats_updated_at"], written["removed_at"]) == (T1, T1, None)


def test_seat_counts_from_a_newer_seat_only_write_are_kept(db):
    """A seat-only writer sets seats_updated_at and leaves last_updated (WP-12's rule)."""
    (lecture,) = [row for row in rows_of("1271_CS_135") if row.class_number == 5757]
    upsert_sections(db, [with_counts(lecture, 125, 60)], fetched_at=T1)
    db.execute(text("UPDATE sections SET enrollment_total = 125, is_closed = TRUE, seats_updated_at = :t3"
                    " WHERE term_code = '1271' AND class_number = 5757"), {"t3": T3})

    moved = parse_class_schedule(dict(class_by_number("1271_CS_135", 5757), scheduleData=None), "1271", "CS 135")
    assert upsert_sections(db, [with_counts(moved, 125, 70)], fetched_at=T2) == 1

    written = stored(db)[5757]
    assert written["time_days"] is None and written["meetings"] == [], "the row's description follows T2"
    assert (written["enrollment_total"], written["is_closed"]) == (125, True), "the T3 counts stay"
    assert written["seats_updated_at"] == T3 and written["last_updated"] == T2


def test_a_cross_listed_class_moves_to_the_listing_its_row_names(db):
    """B-28: both classes of course id 000626 once sat under CM 730; class 5562 is CS 687's."""
    items = {item["classNumber"]: item for item in load_uw("1271_000626_CS687_CM730")}
    upsert_sections(db, [parse_class_schedule(item, "1271", "CM 730") for item in items.values()], fetched_at=T1)
    listings = {5562: "CS 687", 5802: "CM 730"}
    upsert_sections(db, [parse_class_schedule(items[n], "1271", course) for n, course in listings.items()],
                    fetched_at=T2)

    table = stored(db)
    assert {n: (table[n]["course_id"], table[n]["course_offer_number"]) for n in table} == {
        5562: ("CS 687", 1), 5802: ("CM 730", 2)}


def test_a_class_its_sibling_listing_marked_removed_comes_back_from_the_same_response(db):
    """Both listings of course id 000626 are written from one cached UW response, so with one fetched_at.

    Until the D-62 re-sync, class 5562 is stored under CM 730. CM 730's page writes its own class and marks
    5562 removed at that fetch time; CS 687's page, from the same response, must then move 5562 to CS 687
    and list it again rather than lose to a write no newer than its own.
    """
    items = {item["classNumber"]: item for item in load_uw("1271_000626_CS687_CM730")}
    upsert_sections(db, [parse_class_schedule(item, "1271", "CM 730") for item in items.values()],
                    fetched_at=T2 - timedelta(hours=1))

    assert upsert_sections(db, [parse_class_schedule(items[5802], "1271", "CM 730")], fetched_at=T2) == 1
    assert mark_removed(db, "1271", "CM 730", [5802], fetched_at=T2) == 1
    assert upsert_sections(db, [parse_class_schedule(items[5562], "1271", "CS 687")], fetched_at=T2) == 1

    moved = stored(db)[5562]
    assert (moved["course_id"], moved["removed_at"], moved["last_updated"]) == ("CS 687", None, T2)


def test_instructor_room_and_campus_are_kept_when_uw_sends_none(db):
    item = class_by_number("1271_CS_135", 5757)
    taught = dict(item, instructorData=[{"instructorFirstName": "Ada", "instructorLastName": "Lovelace"}])
    upsert_sections(db, [parse_class_schedule(taught, "1271", "CS 135")], fetched_at=T1)
    upsert_sections(db, [parse_class_schedule(dict(item, scheduleData=None), "1271", "CS 135")], fetched_at=T2)

    written = stored(db)[5757]
    assert (written["instructor"], written["room"], written["campus"]) == ("Ada Lovelace", "UW U", "UW")
    assert written["time_days"] is None and written["time_start"] is None, "times follow UW"


def at(row: SectionRow, location: str) -> SectionRow:
    """`row` with every meeting at `location`, which is where the room column comes from."""
    return replace(row, meetings=tuple(replace(meeting, location=location) for meeting in row.meetings))


def set_room(conn, class_number, room, term="1271"):
    conn.execute(text("UPDATE sections SET room = :room WHERE term_code = :term AND class_number = :n"),
                 {"room": room, "term": term, "n": class_number})


@pytest.mark.parametrize("campus_only", ["UW U", "WLU L", "STJ J", "BLND U"])
def test_a_campus_only_location_from_uw_never_replaces_a_room_from_quest(db, campus_only):
    item = class_by_number("1271_CS_135", 5757)
    upsert_sections(db, [parse_class_schedule(item, "1271", "CS 135")], fetched_at=T1)
    set_room(db, 5757, "MC 2065")   # what merging Quest's class search writes
    row = at(parse_class_schedule(item, "1271", "CS 135"), campus_only)
    upsert_sections(db, [row], fetched_at=T2)

    written = stored(db)[5757]
    assert written["room"] == "MC 2065"
    assert written["last_updated"] == T2, "the rest of the row still follows UW"


@pytest.mark.parametrize("old_room", [None, "", "UW U", "WLU L"])
def test_a_campus_only_location_replaces_another_campus_or_nothing(db, old_room):
    item = class_by_number("1271_CS_135", 5757)
    upsert_sections(db, [parse_class_schedule(item, "1271", "CS 135")], fetched_at=T1)
    set_room(db, 5757, old_room)
    row = at(parse_class_schedule(item, "1271", "CS 135"), "STJ J")
    upsert_sections(db, [row], fetched_at=T2)
    assert stored(db)[5757]["room"] == "STJ J"


@pytest.mark.parametrize("new_room", ["ONLN ONLINE", "E7 5343", "UW MC 4020"])
def test_anything_more_than_a_campus_from_uw_replaces_the_room(db, new_room):
    item = class_by_number("1271_CS_135", 5757)
    upsert_sections(db, [parse_class_schedule(item, "1271", "CS 135")], fetched_at=T1)
    set_room(db, 5757, "MC 2065")
    row = at(parse_class_schedule(item, "1271", "CS 135"), new_room)
    upsert_sections(db, [row], fetched_at=T2)
    assert stored(db)[5757]["room"] == new_room


def test_the_same_class_twice_in_one_call_is_refused_and_nothing_is_written(db):
    rows = rows_of("1271_CS_135")
    with pytest.raises(ValueError, match="5757"):
        upsert_sections(db, rows + rows[:1], fetched_at=T1)
    assert stored(db) == {}


@pytest.mark.parametrize("fetched_at", [datetime(2026, 11, 20, 12, 0), "2026-11-20T12:00:00+00:00"])
def test_the_fetch_time_must_be_a_timezone_aware_datetime(db, fetched_at):
    with pytest.raises(ValueError, match="fetched_at"):
        upsert_sections(db, rows_of("1271_CS_135"), fetched_at=fetched_at)
    with pytest.raises(ValueError, match="fetched_at"):
        mark_removed(db, "1271", "CS 135", [5757], fetched_at=fetched_at)
    assert stored(db) == {}


def test_a_fetch_time_in_the_future_is_refused(db):
    """A future last_updated would freeze the row against every correct write until that time passed."""
    upsert_sections(db, rows_of("1271_CS_135"), fetched_at=T1)
    ahead = datetime.now(UTC) + timedelta(hours=1)
    with pytest.raises(ValueError, match="future"):
        upsert_sections(db, rows_of("1271_CS_135"), fetched_at=ahead)
    with pytest.raises(ValueError, match="future"):
        mark_removed(db, "1271", "CS 135", [5757], fetched_at=ahead)
    assert {r["last_updated"] for r in stored(db).values()} == {T1}
    assert all(r["removed_at"] is None for r in stored(db).values())

    slightly_ahead = datetime.now(UTC) + timedelta(minutes=1)   # within any clock drift between instances
    assert upsert_sections(db, rows_of("1271_CS_135"), fetched_at=slightly_ahead) == 4


def test_an_empty_batch_writes_nothing(db):
    assert upsert_sections(db, [], fetched_at=T1) == 0


def test_a_whole_term_is_written_in_several_statements(db):
    rows = [SectionRow(course_id="BULK 100", term_code="1271", class_number=n, component="LEC", section_number=n,
                       course_offer_number=1, associated_class=None, enrollment_capacity=10, enrollment_total=n % 12,
                       instructor=None, meetings=()) for n in range(1, 1202)]
    assert upsert_sections(db, reversed(rows), fetched_at=T1) == 1201
    assert db.execute(text("SELECT count(*), count(*) FILTER (WHERE is_closed) FROM sections")).one() == (
        1201, sum(1 for n in range(1, 1202) if n % 12 >= 10))


def test_rows_are_written_in_key_order_across_statements(db):
    """Two writers lock rows in the same order, so they cannot deadlock.

    sections.id comes from a sequence, which PostgreSQL draws in the order of
    the VALUES list and of the statements, so ids rising with (term_code,
    class_number) show the order the rows were written in.
    """
    def bare(term, number):
        return SectionRow(course_id="BULK 100", term_code=term, class_number=number, component="LEC",
                          section_number=number, course_offer_number=1, associated_class=None,
                          enrollment_capacity=10, enrollment_total=0, instructor=None, meetings=())

    inserts: list[bool] = []   # one entry per statement: is it an INSERT into sections?

    def count_inserts(conn, cursor, statement, parameters, context, executemany):
        inserts.append(statement.lstrip().upper().startswith("INSERT INTO SECTIONS"))

    keys = [(term, number) for number in range(1, 601) for term in ("1275", "1271")]  # 1200 rows
    shuffled = keys[1::2] + keys[0::2][::-1]
    event.listen(db, "before_cursor_execute", count_inserts)
    try:
        assert upsert_sections(db, [bare(term, number) for term, number in shuffled], fetched_at=T1) == len(keys)
    finally:
        event.remove(db, "before_cursor_execute", count_inserts)
    assert inserts == [True, True, True], "500 rows per statement, so the order is checked across statements"
    written = db.execute(text("SELECT term_code, class_number FROM sections ORDER BY id")).all()
    assert [tuple(row) for row in written] == sorted(keys)


def test_a_write_blocked_by_another_transactions_row_lock_raises_instead_of_waiting(domain_engine):
    """WP-12's contract: under the API role a blocked write raises; the caller rolls back."""
    (lecture,) = [row for row in rows_of("1271_CS_135", term="1279") if row.class_number == 5757]
    with domain_engine.begin() as setup:
        upsert_sections(setup, [lecture], fetched_at=T1)
    try:
        with domain_engine.connect() as holder, domain_engine.connect() as writer:
            holder.begin()
            holder.execute(text("SELECT 1 FROM sections WHERE term_code = '1279' FOR UPDATE"))
            writer.begin()
            writer.execute(text("SET LOCAL lock_timeout = '200ms'"))
            with pytest.raises(OperationalError) as caught:
                upsert_sections(writer, [with_counts(lecture, 125, 99)], fetched_at=T2)
            assert isinstance(caught.value.orig, psycopg2.errors.LockNotAvailable)
    finally:
        with domain_engine.begin() as cleanup:
            cleanup.execute(text("DELETE FROM sections WHERE term_code = '1279'"))


# ── mark_removed ───────────────────────────────────────────────────

def test_classes_uw_no_longer_lists_are_marked_and_kept(db):
    upsert_sections(db, rows_of("1271_CS_135") + rows_of("1271_MATH_135", course="MATH 135"), fetched_at=T1)
    upsert_sections(db, rows_of("1261_CS_135", term="1261"), fetched_at=T1)
    math_before = {n: r for n, r in stored(db).items() if r["course_id"] == "MATH 135"}

    assert mark_removed(db, "1271", "CS 135", [5757, 5758], fetched_at=T2) == 2

    table = stored(db)
    assert {n: table[n]["removed_at"] for n in CS_135} == {5757: None, 5758: None, 5759: T2, 5760: T2}
    assert table[5759]["last_updated"] == T2
    assert {n: r for n, r in table.items() if r["course_id"] == "MATH 135"} == math_before
    assert all(r["removed_at"] is None for r in stored(db, "1261").values()), "another term is not touched"
    assert db.execute(text("SELECT count(*) FROM sections")).scalar() == len(table) + 4, "nothing is deleted"


def test_a_whole_term_can_be_judged_at_once(db):
    upsert_sections(db, rows_of("1271_CS_135") + rows_of("1271_MATH_135", course="MATH 135"), fetched_at=T1)
    math = sorted(n for n, r in stored(db).items() if r["course_id"] == "MATH 135")
    assert mark_removed(db, "1271", None, math, fetched_at=T2) == 4
    assert sorted(n for n, r in stored(db).items() if r["removed_at"] is not None) == CS_135


def test_an_empty_response_marks_nothing(db):
    upsert_sections(db, rows_of("1271_CS_135"), fetched_at=T1)
    with pytest.raises(ValueError, match="non-empty"):
        mark_removed(db, "1271", "CS 135", [], fetched_at=T2)
    assert all(r["removed_at"] is None for r in stored(db).values())


@pytest.mark.parametrize("seen", [[5757, True], [5757, "5758"], [5757, 5758.0], [5757, [5758]]])
def test_a_seen_class_number_that_is_not_an_int_is_refused_before_anything_is_marked(db, seen):
    upsert_sections(db, rows_of("1271_CS_135"), fetched_at=T1)
    with pytest.raises(ValueError, match="not class numbers"):
        mark_removed(db, "1271", "CS 135", seen, fetched_at=T2)
    assert all(r["removed_at"] is None for r in stored(db).values())


def test_a_row_written_from_a_newer_response_is_not_marked_by_an_older_one(db):
    upsert_sections(db, rows_of("1271_CS_135"), fetched_at=T1)
    (tutorial,) = [row for row in rows_of("1271_CS_135") if row.class_number == 5758]
    upsert_sections(db, [tutorial], fetched_at=T3)

    assert mark_removed(db, "1271", "CS 135", [5757], fetched_at=T2) == 2
    assert {n: r["removed_at"] for n, r in stored(db).items()} == {5757: None, 5758: None, 5759: T2, 5760: T2}


def test_a_row_written_at_the_same_fetch_time_is_not_newer_than_the_removal(db):
    """The same rule as the upsert's: only a strictly newer write is left alone."""
    upsert_sections(db, rows_of("1271_CS_135"), fetched_at=T2)
    assert mark_removed(db, "1271", "CS 135", [5757], fetched_at=T2) == 3
    assert {n: r["removed_at"] for n, r in stored(db).items()} == {5757: None, 5758: T2, 5759: T2, 5760: T2}


def test_a_row_without_last_updated_is_marked_when_uw_stops_listing_it(db):
    """A NULL last_updated (production's schema allows it) is not newer than any response."""
    upsert_sections(db, rows_of("1271_CS_135"), fetched_at=T1)
    db.execute(text("UPDATE sections SET last_updated = NULL"
                    " WHERE term_code = '1271' AND class_number IN (5759, 5760)"))

    assert mark_removed(db, "1271", "CS 135", [5757, 5758, 5759], fetched_at=T2) == 1
    table = stored(db)
    assert (table[5760]["removed_at"], table[5760]["last_updated"]) == (T2, T2)
    assert (table[5759]["removed_at"], table[5759]["last_updated"]) == (None, None), "UW still lists 5759"


def test_a_removed_class_keeps_the_time_it_was_first_found_missing(db):
    upsert_sections(db, rows_of("1271_CS_135"), fetched_at=T1)
    mark_removed(db, "1271", "CS 135", [5757], fetched_at=T2)
    assert mark_removed(db, "1271", "CS 135", [5757], fetched_at=T3) == 0
    assert stored(db)[5760]["removed_at"] == T2


def test_a_class_uw_lists_again_comes_back_but_not_from_an_older_response(db):
    rows = rows_of("1271_CS_135")
    upsert_sections(db, rows, fetched_at=T1)
    mark_removed(db, "1271", "CS 135", [5757], fetched_at=T2)

    upsert_sections(db, rows, fetched_at=T1 + timedelta(minutes=1))
    assert stored(db)[5760]["removed_at"] == T2, "a response from before the removal changes nothing"

    upsert_sections(db, rows, fetched_at=T3)
    assert all(r["removed_at"] is None and r["last_updated"] == T3 for r in stored(db).values())
