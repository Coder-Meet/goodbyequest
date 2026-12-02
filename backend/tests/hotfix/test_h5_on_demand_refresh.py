"""H5: the on-demand refresh writes the same row as the bulk sync, and fully repairs a broken one."""

import logging

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

import coursematch.api.courses as courses
from hotfix_helpers import load_uw, make_engine, section_rows
from test_h5_sync_safety import BROKEN_INSERT, FakeFetcher, real_term


@pytest.fixture
def db(monkeypatch):
    engine = make_engine()
    monkeypatch.setattr(courses, "engine", engine)
    return engine


def serve(monkeypatch, payload):
    calls = []

    def fake_get_schedule_by_course(subject, catalog, term_code):
        calls.append((subject, catalog, term_code))
        return payload

    monkeypatch.setattr(courses, "get_schedule_by_course", fake_get_schedule_by_course)
    return calls


def test_refresh_returns_sections_in_the_form_the_frontend_reads(db, monkeypatch):
    calls = serve(monkeypatch, load_uw("1271_CS_135"))
    sections = {s.id: s for s in courses._refresh_course_sections_inner("CS 135", "1271")}

    assert calls == [("CS", "135", "1271")]
    lecture = sections[5757]
    assert (lecture.section_code, lecture.component) == ("LEC 001", "LEC")
    assert (lecture.day_pattern, lecture.start_time, lecture.end_time) == ("TTh", "11:30", "12:50")
    assert (lecture.date_start, lecture.date_end) == ("2027-01-11", "2027-04-12")
    assert lecture.location == "UW U" and lecture.professor == "TBA"
    assert (lecture.seats_current, lecture.seats_capacity, lecture.is_closed) == (29, 125, False)
    assert {s.component for s in sections.values()} == {"LEC", "TUT", "TST"}
    assert sections[5760].day_pattern == "W" and sections[5760].start_time == "19:00"


def test_refresh_fully_repairs_a_row_the_old_sync_wrote(db, monkeypatch):
    """Before: the refresh filled times but left the code '1', the dates empty and campus NULL."""
    with db.begin() as conn:
        conn.execute(BROKEN_INSERT, {"course_id": "CS 135", "term_code": "1271", "class_number": 5757,
                                     "section_code": "1", "time_days": "TR", "room": "UW U"})
    serve(monkeypatch, load_uw("1271_CS_135"))
    courses._refresh_course_sections_inner("CS 135", "1271")

    row = section_rows(db, "1271")[5757]
    assert row["section_code"] == "LEC 001"
    assert row["time_days"] == "TTh"
    assert (row["date_start"], row["date_end"]) == ("2027-01-11", "2027-04-12")
    assert row["campus"] == "UW" and row["instructor"] is None
    assert len(section_rows(db, "1271")) == 4, "classes not yet in the table are inserted"


@pytest.mark.parametrize("fixture, listing", [
    ("1271_CS_135", "CS 135"), ("1271_ECE_124", "ECE 124"), ("1271_ECE_457C", "ECE 457C"),
    ("1271_MATH_135", "MATH 135"), ("1271_PSYCH_499A", "PSYCH 499A"), ("1271_OPTOM_478", "OPTOM 478"),
])
def test_both_writers_store_the_same_row(db, monkeypatch, fixture, listing):
    serve(monkeypatch, load_uw(fixture))
    courses._refresh_course_sections_inner(listing, "1271")
    on_demand = section_rows(db, "1271")

    bulk_engine = make_engine()
    with Session(bulk_engine) as session:
        FakeFetcher(*real_term()).sync_live_schedule(session, term_code="1271")
    bulk = section_rows(bulk_engine, "1271")

    assert on_demand, "nothing was written"
    for class_number, row in on_demand.items():
        for column, value in row.items():
            if column not in ("id", "last_updated"):
                assert bulk[class_number][column] == value, f"class {class_number}: {column} differs between writers"


def test_refresh_does_not_move_a_cross_listed_class_to_the_listing_that_was_opened(db, monkeypatch):
    with Session(db) as session:
        FakeFetcher(*real_term()).sync_live_schedule(session, term_code="1271")
    serve(monkeypatch, load_uw("1271_000626_CS687_CM730"))  # UW returns both listings' classes

    opened = courses._refresh_course_sections_inner("CM 730", "1271")

    rows = section_rows(db, "1271")
    assert rows[5562]["course_id"] == "CS 687" and rows[5802]["course_id"] == "CM 730"
    assert [s.id for s in opened] == [5802]


def test_one_unparseable_class_is_skipped_with_a_warning_and_the_rest_are_written(db, monkeypatch, caplog):
    payload = load_uw("1271_CS_135")
    payload[0]["scheduleData"][0]["classMeetingStartTime"] = "soon"
    payload.append("not a class")
    serve(monkeypatch, payload)

    with caplog.at_level(logging.WARNING, logger=courses.log.name):
        sections = courses._refresh_course_sections_inner("CS 135", "1271")

    assert sorted(s.id for s in sections) == [5758, 5759, 5760]
    skipped = [r for r in caplog.records if "skipped a class" in r.getMessage()]
    assert len(skipped) == 2 and all(r.levelno == logging.WARNING for r in skipped)


@pytest.mark.parametrize("payload", [None, [], {"message": "error"}])
def test_no_usable_upstream_answer_serves_the_stored_rows_untouched(db, monkeypatch, payload):
    with db.begin() as conn:
        conn.execute(BROKEN_INSERT, {"course_id": "CS 135", "term_code": "1271", "class_number": 5757,
                                     "section_code": "LEC 001", "time_days": "TTh", "room": "UW U"})
    before = section_rows(db, "1271")
    serve(monkeypatch, payload)

    sections = courses._refresh_course_sections_inner("CS 135", "1271")

    assert [s.id for s in sections] == [5757]
    assert section_rows(db, "1271") == before


def test_refresh_does_not_touch_other_terms_or_waitlist_columns(db, monkeypatch):
    with db.begin() as conn:
        conn.execute(text(
            "INSERT INTO sections (course_id, term_code, class_number, section_code, waitlist_total)"
            " VALUES ('CS 135', '1261', 5757, 'LEC 001', 4), ('CS 135', '1271', 5757, '1', 6)"
        ))
    serve(monkeypatch, load_uw("1271_CS_135"))
    courses._refresh_course_sections_inner("CS 135", "1271")

    assert section_rows(db, "1261")[5757]["time_days"] is None
    assert section_rows(db, "1271")[5757]["waitlist_total"] == 6


def test_refresh_writes_one_statement_in_class_number_order(monkeypatch):
    """Same lock order as the bulk sync, so a refresh and a sync cannot deadlock each other."""
    statements = []

    class _Result:
        def fetchall(self):
            return []

    class _Conn:
        def __enter__(self):
            return self

        def __exit__(self, *exc_info):
            return False

        def execute(self, statement, params=None):
            statements.append((str(statement).split()[0], params))
            return _Result()

        def commit(self):
            statements.append(("COMMIT", None))

    class _Engine:
        def connect(self):
            return _Conn()

    monkeypatch.setattr(courses, "engine", _Engine())
    serve(monkeypatch, load_uw("1271_ECE_250"))  # UW lists these classes out of order
    courses._refresh_course_sections_inner("ECE 250", "1271")

    assert [kind for kind, _ in statements] == ["INSERT", "COMMIT", "SELECT"]
    params = statements[0][1]
    written = [params[f"class_number_{i}"] for i in range(12)]
    assert written == sorted(written) and len(set(written)) == 12
    assert {params[f"course_id_{i}"] for i in range(12)} == {"ECE 250"}
