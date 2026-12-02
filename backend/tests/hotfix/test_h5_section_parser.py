"""H5: the one section parser, against every recorded UW response."""

import copy
import random
import re
from datetime import date, time

import pytest
from sqlalchemy import text

from coursematch.domain.section_parser import (
    SECTION_COLUMNS,
    SectionParseError,
    build_section_upsert_sql,
    choose_main_meeting,
    parse_class_schedule_item,
    parse_meeting_time,
    parse_schedule_date,
    section_upsert_params,
)
from hotfix_helpers import all_uw_fixture_names, load_uw, make_engine, real_section_columns, section_rows

SECTION_CODE_RE = re.compile(r"^[A-Z]{2,4} \d{3}$")
DAYS_RE = re.compile(r"^(M)?(T)?(W)?(Th)?(F)?(S)?(Su)?$")


def parse(item, term="1271", course="TEST 100"):
    return parse_class_schedule_item(item, term_code=term, course_id=course)


def parsed_fixture(name):
    term = name.split("_")[0]
    return {row["class_number"]: row for row in (parse(item, term) for item in load_uw(name))}


# ── Every fixture, every class ─────────────────────────────────────

def test_there_are_fixtures_for_about_a_dozen_courses():
    names = all_uw_fixture_names()
    assert len([n for n in names if n.startswith("1271_")]) >= 12
    assert sum(len(load_uw(n)) for n in names) >= 60


@pytest.mark.parametrize("name", all_uw_fixture_names())
def test_every_class_in_every_fixture_gives_a_canonical_row(name):
    limits = {c["name"]: c["max_length"] for c in real_section_columns() if c["max_length"]}
    real_columns = {c["name"] for c in real_section_columns()}
    items = load_uw(name)
    assert items, "fixture is empty"

    for item in items:
        row = parse(item, name.split("_")[0])

        assert tuple(row) == SECTION_COLUMNS
        assert set(row) <= real_columns, "parser produced a column the table does not have"
        assert row["class_number"] == item["classNumber"]

        # "LEC 001": the real component, then the section number padded to three digits.
        assert SECTION_CODE_RE.match(row["section_code"]), row["section_code"]
        assert row["section_code"].split()[0] == item["courseComponent"]
        assert int(row["section_code"].split()[1]) == int(item["classSection"])

        # Days in the stored form (Thursday is "Th", never "R"); times and dates as objects.
        if row["time_days"] is not None:
            assert DAYS_RE.match(row["time_days"]) and row["time_days"], row["time_days"]
            assert "R" not in row["time_days"] and "U" not in row["time_days"].replace("Su", "")
        assert (row["time_start"] is None) == (row["time_end"] is None)
        for key in ("time_start", "time_end"):
            assert row[key] is None or isinstance(row[key], time)
        for key in ("date_start", "date_end"):
            assert row[key] is None or isinstance(row[key], date)
        if row["time_start"] is not None:
            assert row["time_days"], "a meeting time without days"
            assert row["time_start"] < row["time_end"]
            assert row["date_start"] and row["date_end"] and row["date_start"] <= row["date_end"]

        # Campus is the first word of UW's location; both absent together.
        if row["room"] is None:
            assert row["campus"] is None
        else:
            assert row["campus"] == row["room"].split()[0]

        assert row["instructor"] is None  # UW sent instructorData: null for every class recorded
        assert row["enrollment_capacity"] == item["maxEnrollmentCapacity"]
        assert row["enrollment_total"] == item["enrolledStudents"]
        assert row["is_closed"] == (item["maxEnrollmentCapacity"] > 0
                                    and item["enrolledStudents"] >= item["maxEnrollmentCapacity"])
        for column, limit in limits.items():
            if column in row and row[column] is not None:
                assert len(row[column]) <= limit, f"{column} too long for the column"


@pytest.mark.parametrize("name", all_uw_fixture_names())
def test_a_class_with_any_timed_meeting_never_loses_its_time(name):
    """The failure this hotfix exists for: a time in the payload, none in the row."""
    for item in load_uw(name):
        has_timed_meeting = any(m.get("classMeetingStartTime") for m in item.get("scheduleData") or [])
        row = parse(item, name.split("_")[0])
        assert (row["time_start"] is not None) == has_timed_meeting


@pytest.mark.parametrize("name", all_uw_fixture_names())
def test_the_chosen_meeting_does_not_depend_on_the_order_uw_lists_them(name):
    rng = random.Random(1271)
    for item in load_uw(name):
        expected = parse(item)
        meetings = item.get("scheduleData") or []
        for _ in range(5):
            shuffled = copy.deepcopy(item)
            if meetings:
                rng.shuffle(shuffled["scheduleData"])
            assert parse(shuffled) == expected


# ── Specific classes ───────────────────────────────────────────────

EXPECTED = [
    # fixture, class, section_code, days, start, end, date_start, date_end, campus, room
    ("1271_CS_135", 5757, "LEC 001", "TTh", time(11, 30), time(12, 50), date(2027, 1, 11), date(2027, 4, 12), "UW", "UW U"),
    ("1271_CS_135", 5758, "TUT 101", "F", time(12, 30), time(13, 20), date(2027, 1, 11), date(2027, 4, 12), "UW", "UW U"),
    # Test slot with two sittings on different days: the first sitting.
    ("1271_CS_135", 5760, "TST 201", "W", time(19, 0), time(20, 50), date(2027, 2, 3), date(2027, 2, 3), "UW", "UW U"),
    ("1271_CS_341", 5912, "TST 201", "M", time(18, 0), time(19, 50), date(2027, 2, 22), date(2027, 2, 22), "UW", "UW U"),
    # Several patterns in one class: the all-term Tue/Thu lecture, not a one-off Friday.
    ("1271_ECE_457C", 7490, "LEC 001", "TTh", time(14, 30), time(15, 50), date(2027, 1, 11), date(2027, 4, 12), "UW", "UW U"),
    ("1271_ECE_250", 4380, "LEC 001", "TWTh", time(9, 30), time(10, 20), date(2027, 1, 11), date(2027, 4, 12), "UW", "UW U"),
    # Split around reading week: one pattern, dates from the first half's start to the second half's end.
    ("1271_ECE_124", 4557, "TUT 101", "M", time(15, 30), time(16, 20), date(2027, 1, 11), date(2027, 4, 12), "UW", "UW U"),
    ("1271_ECE_124", 4594, "LEC 002", "MWF", time(8, 30), time(9, 20), date(2027, 1, 11), date(2027, 4, 12), "UW", "UW U"),
    # Lab on five separate dates: its weekday and time, first date to last date.
    ("1271_ECE_124", 4560, "LAB 201", "T", time(8, 30), time(11, 20), date(2027, 1, 19), date(2027, 3, 30), "UW", "UW U"),
    ("1271_ECE_124", 4562, "LAB 203", "Th", time(8, 30), time(11, 20), date(2027, 1, 21), date(2027, 4, 1), "UW", "UW U"),
    # Known limit: Mon, Wed and Fri are three meetings at two times; one weekly pattern is kept.
    ("1271_ECE_124", 4556, "LEC 001", "M", time(12, 30), time(13, 20), date(2027, 1, 11), date(2027, 4, 12), "UW", "UW U"),
    # Online: no days, no time, but dates and location.
    ("1271_MATH_135", 6096, "LEC 081", None, None, None, date(2027, 1, 11), date(2027, 4, 12), "ONLN", "ONLN ONLINE"),
    ("1271_MATH_135", 5646, "LEC 001", "MWF", time(13, 30), time(14, 20), date(2027, 1, 11), date(2027, 4, 12), "UW", "UW U"),
    ("1271_CS_330", 5605, "LEC 001", None, None, None, date(2027, 1, 11), date(2027, 4, 12), "ONLN", "ONLN ONLINE"),
    ("1271_CS_330", 7945, "TUT 101", "T", time(13, 0), time(13, 50), date(2027, 1, 11), date(2027, 4, 12), "ONLN", "ONLN ONLINE"),
    ("1271_PD_14", 7242, "OLN 081", None, None, None, date(2027, 1, 11), date(2027, 4, 12), "ONLN", "ONLN ONLINE"),
    # No time: empty days, and scheduleData null.
    ("1271_PSYCH_499A", 3122, "PRJ 001", None, None, None, date(2027, 1, 11), date(2027, 4, 12), "UW", "UW U"),
    ("1271_PSYCH_499A", 3147, "DIS 101", None, None, None, None, None, None, None),
    # Blended: the timed evening meeting, not the "no time" one.
    ("1271_LS_351", 4199, "LEC 001", "Th", time(18, 30), time(19, 50), date(2027, 1, 11), date(2027, 4, 12), "BLNDJ", "BLNDJ J"),
    ("1271_000626_CS687_CM730", 5562, "LEC 001", "MW", time(8, 30), time(9, 50), date(2027, 1, 11), date(2027, 4, 12), "UW", "UW U"),
    ("1271_000626_CS687_CM730", 5802, "LEC 001", "MW", time(8, 30), time(9, 50), date(2027, 1, 11), date(2027, 4, 12), "UW", "UW U"),
    # Sunday at Laurier; a weekly Thursday beats a four-day block; "WK6" resolved from the week pattern.
    ("1271_BUS_461AW", 7703, "LEC 001", "Su", time(8, 30), time(18, 20), date(2027, 1, 11), date(2027, 4, 12), "WLU", "WLU L"),
    ("1271_ARCH_655", 4537, "LEC 001", "Th", time(12, 30), time(15, 50), date(2027, 1, 11), date(2027, 4, 1), "UW", "UW CAMBRIDGE"),
    ("1271_OPTOM_478", 6710, "CLN 001", "MTWThFS", time(8, 30), time(17, 20), date(2027, 1, 4), date(2027, 4, 16), "OFF", "OFF WATERLOO"),
]


@pytest.mark.parametrize("case", EXPECTED, ids=lambda c: f"{c[0]}:{c[1]}")
def test_known_classes(case):
    fixture, class_number, code, days, start, end, first, last, campus, room = case
    row = parsed_fixture(fixture)[class_number]
    assert (row["section_code"], row["time_days"], row["time_start"], row["time_end"],
            row["date_start"], row["date_end"], row["campus"], row["room"]) == (
        code, days, start, end, first, last, campus, room)


def test_winter_2026_classes_match_the_good_rows_production_holds():
    """Production rows for CS 135 in term 1261, read on 2026-11-19 (SELECT only).

    They were written by the on-demand refresh and are the form the app and the
    frontend already handle. The parser must reproduce them, with two intended
    differences: the section number is padded ("LEC 001", as in the older 1261
    rows and all of term 1265, where production had "LEC 1"), and campus is
    filled ("UW", as in term 1265, where production had '').
    """
    production = {
        5956: ("LEC 1", "TTh", "08:30:00", "09:50:00", "2026-01-05", "2026-04-06", "UW U", 125, 127, True),
        5957: ("TUT 101", "F", "12:30:00", "13:20:00", "2026-01-05", "2026-04-06", "UW U", 65, 66, True),
        5958: ("TUT 102", "F", "13:30:00", "14:20:00", "2026-01-05", "2026-04-06", "UW U", 60, 61, True),
        5959: ("TST 201", "M", "19:00:00", "20:50:00", "2026-03-02", "2026-03-02", "UW U", 125, 127, True),
    }
    rows = parsed_fixture("1261_CS_135")
    assert set(rows) == set(production)
    for class_number, (code, days, start, end, first, last, room, cap, enrolled, closed) in production.items():
        row = rows[class_number]
        component, number = code.split()
        assert row["section_code"] == f"{component} {int(number):03d}"
        assert (row["time_days"], row["time_start"].isoformat(), row["time_end"].isoformat(),
                row["date_start"].isoformat(), row["date_end"].isoformat(), row["room"],
                row["enrollment_capacity"], row["enrollment_total"], row["is_closed"]) == (
            days, start, end, first, last, room, cap, enrolled, closed)
        assert row["term_code"] == "1261" and row["campus"] == "UW"


def test_week_pattern_and_day_code_agree_wherever_the_day_code_names_days():
    """Days come from the week pattern; the letter code is the fallback. They must not disagree."""
    checked = 0
    for name in all_uw_fixture_names():
        for item in load_uw(name):
            for meeting in item.get("scheduleData") or []:
                code = meeting["classMeetingDayPatternCode"]
                if not set(code) <= set("MTWRFSU"):
                    continue  # a label such as "WK6"
                without_week = dict(meeting, classMeetingWeekPatternCode=None)
                assert choose_main_meeting([meeting])["days"] == choose_main_meeting([without_week])["days"]
                checked += 1
    assert checked > 100


# ── Field rules ────────────────────────────────────────────────────

def _item(**overrides):
    item = {
        "courseId": "012040", "courseOfferNumber": 1, "classSection": 1, "termCode": "1271",
        "classNumber": 5757, "courseComponent": "LEC", "associatedClassCode": 0,
        "maxEnrollmentCapacity": 125, "enrolledStudents": 29,
        "scheduleData": [{
            "classMeetingNumber": 1,
            "scheduleStartDate": "2027-01-11T00:00:00", "scheduleEndDate": "2027-04-12T00:00:00",
            "classMeetingStartTime": "2026-11-19T11:30:00", "classMeetingEndTime": "2026-11-19T12:50:00",
            "classMeetingDayPatternCode": "TR", "classMeetingWeekPatternCode": "NYNYNNN",
            "locationName": "UW U",
        }],
        "instructorData": None,
    }
    item.update(overrides)
    return item


def test_regression_iso_start_time_and_integer_class_section():
    """What the old bulk sync got wrong: strptime on an ISO datetime, str() of an integer section."""
    row = parse(_item())
    assert row["time_start"] == time(11, 30) and row["time_end"] == time(12, 50)
    assert row["section_code"] == "LEC 001"
    assert row["time_days"] == "TTh"
    assert row["date_start"] == date(2027, 1, 11) and row["date_end"] == date(2027, 4, 12)
    assert row["course_id"] == "TEST 100" and row["term_code"] == "1271"


@pytest.mark.parametrize("raw, expected", [
    ("2026-11-19T14:30:00", time(14, 30)),
    ("14:30:00", time(14, 30)),
    ("14:30", time(14, 30)),
    ("8:05", time(8, 5)),
    ("2026-11-19T08:30:00.000", time(8, 30)),
    (None, None),
    ("", None),
])
def test_meeting_time_forms(raw, expected):
    assert parse_meeting_time(raw) == expected


@pytest.mark.parametrize("raw", ["half past two", "25:00:00", "2026-11-19", "1430"])
def test_a_time_that_does_not_parse_is_an_error_not_a_silent_none(raw):
    with pytest.raises(SectionParseError):
        parse_meeting_time(raw)
    with pytest.raises(SectionParseError):
        parse(_item(scheduleData=[dict(_item()["scheduleData"][0], classMeetingStartTime=raw)]))


def test_schedule_date_forms():
    assert parse_schedule_date("2027-01-11T00:00:00") == date(2027, 1, 11)
    assert parse_schedule_date("2027-01-11") == date(2027, 1, 11)
    assert parse_schedule_date(None) is None and parse_schedule_date("") is None
    with pytest.raises(SectionParseError):
        parse_schedule_date("11/01/2027")


@pytest.mark.parametrize("code, expected", [
    ("TR", "TTh"), ("R", "Th"), ("MWF", "MWF"), ("U", "Su"), ("SU", "SSu"), ("MRFS", "MThFS"),
    ("TTh", "TTh"), ("Th", "Th"), ("", None),
])
def test_day_code_fallback_when_the_week_pattern_is_missing(code, expected):
    meeting = dict(_item()["scheduleData"][0], classMeetingDayPatternCode=code, classMeetingWeekPatternCode=None)
    assert choose_main_meeting([meeting])["days"] == expected


def test_a_day_code_that_names_no_day_needs_the_week_pattern():
    base = _item()["scheduleData"][0]
    with_week = dict(base, classMeetingDayPatternCode="WK6", classMeetingWeekPatternCode="YYYYYYN")
    assert choose_main_meeting([with_week])["days"] == "MTWThFS"
    with pytest.raises(SectionParseError):
        choose_main_meeting([dict(with_week, classMeetingWeekPatternCode=None)])


def test_instructors_when_uw_provides_them():
    """Synthetic: UW returned instructorData: null for every class on capture day,
    so this shape (instructorFirstName / instructorLastName) is the one the four
    older parser copies agreed on, not one recorded from a live response."""
    people = [
        {"instructorFirstName": "Ada", "instructorLastName": "Lovelace"},
        {"instructorFirstName": " Alan ", "instructorLastName": "Turing"},
        {"instructorFirstName": "Ada", "instructorLastName": "Lovelace"},
        {"instructorFirstName": None, "instructorLastName": "Hopper"},
        {"instructorFirstName": "", "instructorLastName": ""},
    ]
    assert parse(_item(instructorData=people))["instructor"] == "Ada Lovelace, Alan Turing, Hopper"
    assert parse(_item(instructorData=None))["instructor"] is None
    assert parse(_item(instructorData=[]))["instructor"] is None


@pytest.mark.parametrize("capacity, enrolled, closed", [(125, 29, False), (125, 125, True), (125, 127, True), (0, 0, False)])
def test_is_closed(capacity, enrolled, closed):
    assert parse(_item(maxEnrollmentCapacity=capacity, enrolledStudents=enrolled))["is_closed"] is closed


@pytest.mark.parametrize("overrides", [
    {"classNumber": None}, {"classNumber": 0}, {"classNumber": "5757"},
    {"courseComponent": None}, {"courseComponent": ""}, {"courseComponent": "101"},
    {"classSection": None},
    {"maxEnrollmentCapacity": "many"},
    {"scheduleData": "none"},
])
def test_items_that_cannot_give_a_canonical_row_are_rejected(overrides):
    with pytest.raises(SectionParseError):
        parse(_item(**overrides))


def test_not_a_dict_and_missing_course_are_rejected():
    with pytest.raises(SectionParseError):
        parse("not a class")
    with pytest.raises(SectionParseError):
        parse_class_schedule_item(_item(), term_code="1271", course_id="")


# ── The shared write statement ─────────────────────────────────────

def test_upsert_statement_sets_every_parsed_column_and_nothing_else():
    real_columns = {c["name"] for c in real_section_columns()}
    assert set(SECTION_COLUMNS) <= real_columns
    assert not {"waitlist_capacity", "waitlist_total"} & set(SECTION_COLUMNS), "UW sends no waitlist fields"

    on_demand = build_section_upsert_sql(2)
    bulk = build_section_upsert_sql(2, update_course_id=True)
    set_clause = on_demand.split("DO UPDATE SET")[1]
    for column in SECTION_COLUMNS:
        if column in ("term_code", "class_number", "course_id"):
            assert f"{column} =" not in set_clause
        else:
            assert f"{column} =" in set_clause, f"{column} is never repaired on conflict"
    assert "course_id = EXCLUDED.course_id" in bulk.split("DO UPDATE SET")[1]
    assert "waitlist" not in bulk
    assert "ON CONFLICT (term_code, class_number)" in bulk
    with pytest.raises(ValueError):
        build_section_upsert_sql(0)


def _upsert(engine, rows, **kwargs):
    with engine.begin() as conn:
        conn.execute(text(build_section_upsert_sql(len(rows), **kwargs)), section_upsert_params(rows))


def test_upsert_repairs_a_row_the_old_bulk_sync_wrote():
    """A real broken 1271 row shape (digits-only code, 'R', no time, no dates, '' instructor)."""
    engine = make_engine()
    with engine.begin() as conn:
        conn.execute(text(
            "INSERT INTO sections (course_id, term_code, class_number, section_code, associated_class,"
            " time_days, instructor, room, enrollment_capacity, enrollment_total, waitlist_total)"
            " VALUES ('CS 135', '1271', 5757, '1', 0, 'TR', '', 'UW U', 125, 20, 7)"
        ))
    fresh = [parse(item, course="CS 135") for item in load_uw("1271_CS_135")]
    _upsert(engine, fresh)

    rows = section_rows(engine, "1271")
    assert len(rows) == 4
    repaired = rows[5757]
    assert repaired["section_code"] == "LEC 001"
    assert repaired["time_days"] == "TTh"
    assert (repaired["time_start"], repaired["time_end"]) == ("11:30:00", "12:50:00")
    assert (repaired["date_start"], repaired["date_end"]) == ("2027-01-11", "2027-04-12")
    assert repaired["campus"] == "UW" and repaired["room"] == "UW U"
    assert repaired["instructor"] is None, "'' is normalised to NULL"
    assert repaired["enrollment_total"] == 29
    assert repaired["waitlist_total"] == 7, "waitlist columns are never touched"
    assert repaired["last_updated"] is not None


def test_upsert_keeps_instructor_and_room_when_uw_sends_none():
    engine = make_engine()
    first = parse(_item(instructorData=[{"instructorFirstName": "Ada", "instructorLastName": "Lovelace"}]),
                  course="CS 135")
    _upsert(engine, [first])
    _upsert(engine, [parse(_item(instructorData=None, scheduleData=None), course="CS 135")])
    row = section_rows(engine, "1271")[5757]
    assert row["instructor"] == "Ada Lovelace"
    assert row["room"] == "UW U" and row["campus"] == "UW"
    assert row["time_days"] is None and row["time_start"] is None, "times follow UW: no meeting, no time"

    _upsert(engine, [parse(_item(instructorData=[{"instructorFirstName": "Alan", "instructorLastName": "Turing"}]),
                           course="CS 135")])
    assert section_rows(engine, "1271")[5757]["instructor"] == "Alan Turing"


def _at(location):
    item = _item()
    item["scheduleData"] = [dict(item["scheduleData"][0], locationName=location)]
    return parse(item, course="CS 135")


def _set_room(engine, room):
    with engine.begin() as conn:
        conn.execute(text("UPDATE sections SET room = :room WHERE class_number = 5757"), {"room": room})


@pytest.mark.parametrize(("old_room", "uw_location", "expected"), [
    ("MC 2065", "UW U", "MC 2065"),          # Quest's room survives UW's campus-only location
    ("MC 2065", "WLU L", "MC 2065"),
    ("MC 2065", "ONLN ONLINE", "ONLN ONLINE"),
    ("MC 2065", "E7 5343", "E7 5343"),
    ("UW U", "STJ J", "STJ J"),
    ("", "UW U", "UW U"),
    (None, "UW U", "UW U"),
])
def test_upsert_never_replaces_a_real_room_with_a_campus(old_room, uw_location, expected):
    engine = make_engine()
    _upsert(engine, [_at("UW U")])
    _set_room(engine, old_room)
    _upsert(engine, [_at(uw_location)])
    assert section_rows(engine, "1271")[5757]["room"] == expected


def test_only_the_bulk_sync_may_move_a_class_to_another_listing():
    engine = make_engine()
    _upsert(engine, [parse(_item(), course="CM 730")])
    _upsert(engine, [parse(_item(), course="CS 687")])
    assert section_rows(engine, "1271")[5757]["course_id"] == "CM 730"
    _upsert(engine, [parse(_item(), course="CS 687")], update_course_id=True)
    assert section_rows(engine, "1271")[5757]["course_id"] == "CS 687"
