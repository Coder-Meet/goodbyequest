"""parse_class_schedule: one canonical row per UW class, from the real payload keys (B-02, B-28, B-31)."""

import copy
import random
import unicodedata
from collections import Counter
from datetime import date, time, timedelta

import pytest
from domain_helpers import (
    class_by_number,
    expected_meeting,
    load_uw,
    term_of,
    uw_fixture_names,
)

from coursematch.domain.days import DAY_ORDER
from coursematch.domain.sections import (
    Meeting,
    SectionParseError,
    SectionRow,
    _class_days,
    parse_class_schedule,
    parse_meetings,
    pick_main_meeting,
    section_is_closed,
)

WRITTEN_COLUMNS = {
    "course_id", "term_code", "class_number", "section_code", "component", "section_number",
    "course_offer_number", "campus", "associated_class", "enrollment_capacity", "enrollment_total",
    "time_days", "time_start", "time_end", "date_start", "date_end", "instructor", "room", "is_closed",
    "meetings",
}


def parse(item, term="1271", course="TEST 100") -> SectionRow:
    return parse_class_schedule(item, term, course)


def meeting_entry(**overrides) -> dict:
    entry = {
        "classMeetingNumber": 1,
        "scheduleStartDate": "2027-01-11T00:00:00", "scheduleEndDate": "2027-04-12T00:00:00",
        "classMeetingStartTime": "2026-11-19T11:30:00", "classMeetingEndTime": "2026-11-19T12:50:00",
        "classMeetingDayPatternCode": "TR", "classMeetingWeekPatternCode": "NYNYNNN",
        "locationName": "UW U",
    }
    entry.update(overrides)
    return entry


def class_item(**overrides) -> dict:
    item = {
        "courseId": "012040", "courseOfferNumber": 1, "classSection": 1, "termCode": "1271",
        "classNumber": 5757, "courseComponent": "LEC", "associatedClassCode": 0,
        "maxEnrollmentCapacity": 125, "enrolledStudents": 29,
        "scheduleData": [meeting_entry()], "instructorData": None,
    }
    item.update(overrides)
    return item


# ── Every recorded class ───────────────────────────────────────────

@pytest.mark.parametrize("name", uw_fixture_names())
def test_every_recorded_class_gives_a_row_from_the_real_payload_keys(name):
    for item in load_uw(name):
        row = parse(item, term_of(name), "CS 135")

        assert row.class_number == item["classNumber"]
        assert row.component == item["courseComponent"]
        assert row.section_number == item["classSection"]
        assert row.section_code == f"{item['courseComponent']} {item['classSection']:03d}"
        assert row.course_offer_number == item["courseOfferNumber"]
        assert row.associated_class == item["associatedClassCode"]
        assert row.enrollment_capacity == item["maxEnrollmentCapacity"]
        assert row.enrollment_total == item["enrolledStudents"]
        assert row.instructor is None  # instructorData was null on every recorded class

        columns = row.columns()
        assert set(columns) == WRITTEN_COLUMNS
        assert not any(column.startswith("waitlist") for column in columns), "UW sends no waitlist fields"
        assert (columns["component"], columns["section_number"]) == (row.component, row.section_number)


@pytest.mark.parametrize("name", uw_fixture_names())
def test_every_meeting_uw_lists_is_kept(name):
    """B-31: the old writers kept scheduleData[0] only; 26 of the 68 recorded classes have more."""
    for item in load_uw(name):
        stored = parse(item, term_of(name)).columns()["meetings"]
        expected = [expected_meeting(entry) for entry in item.get("scheduleData") or []]
        assert Counter(map(repr, stored)) == Counter(map(repr, expected)), item["classNumber"]


def test_a_class_that_meets_at_different_times_on_different_days_keeps_each_meeting():
    """ECE 124 LEC 001 meets Mon and Fri at 12:30 and Wed at 13:30; the row's own columns hold one of them."""
    row = parse(class_by_number("1271_ECE_124", 4556))
    weekly = {(m["day_pattern"], m["start_time"]) for m in row.columns()["meetings"]}
    assert {("M", "12:30"), ("W", "13:30"), ("F", "12:30")} <= weekly
    assert (row.columns()["time_days"], row.columns()["time_start"]) == ("M", time(12, 30))


def test_one_off_sessions_are_kept_beside_the_weekly_pattern():
    """ECE 457C LEC 001: Tue/Thu all term, plus four Friday sessions the old row never showed."""
    meetings = parse(class_by_number("1271_ECE_457C", 7490)).columns()["meetings"]
    fridays = [m for m in meetings if m["day_pattern"] == "F"]
    assert len(fridays) == 4 and all(m["date_start"] == m["date_end"] for m in fridays)
    assert {"day_pattern": "TTh", "start_time": "14:30", "end_time": "15:50", "date_start": "2027-01-11",
            "date_end": "2027-04-12", "location": "UW U"} in meetings


def test_a_cross_listed_course_id_gives_each_class_its_own_offer_number():
    """B-28: course id 000626 is CS 687 (offer 1) and CM 730 (offer 2)."""
    rows = {item["classNumber"]: parse(item) for item in load_uw("1271_000626_CS687_CM730")}
    assert {number: row.course_offer_number for number, row in rows.items()} == {5562: 1, 5802: 2}


@pytest.mark.parametrize("name", uw_fixture_names())
def test_the_row_does_not_depend_on_the_order_uw_lists_meetings_in(name):
    rng = random.Random(1271)
    for item in load_uw(name):
        expected = parse(item)
        for _ in range(5):
            shuffled = copy.deepcopy(item)
            if shuffled.get("scheduleData"):
                rng.shuffle(shuffled["scheduleData"])
            row = parse(shuffled)
            assert row == expected
            assert row.columns() == expected.columns()


# ── Field rules, table-driven ──────────────────────────────────────

@pytest.mark.parametrize("start, end, expected", [
    ("2026-11-19T14:30:00", "2026-11-19T15:50:00", ("14:30", "15:50")),  # what UW sends
    ("14:30:00", "15:50:00", ("14:30", "15:50")),
    ("14:30", "15:50", ("14:30", "15:50")),
    ("8:05", "9:00", ("08:05", "09:00")),
    ("2026-11-19T14:30:00.000", "2026-11-19T15:50:00.000", ("14:30", "15:50")),
    ("14:30:00Z", "15:50:00-05:00", ("14:30", "15:50")),   # a zone suffix is ignored: Z, ±HH:MM,
    ("14:30:00+05", "15:50:00+0530", ("14:30", "15:50")),  # ±HH and ±HHMM
    (" 14:30", "15:50 ", ("14:30", "15:50")),               # spaces around a time are dropped, as around a date
    (" 2026-11-19T14:30:00 ", "2026-11-19T15:50:00\n", ("14:30", "15:50")),
    (None, None, (None, None)),
    ("", "", (None, None)),
    ("  ", "\n", (None, None)),                             # a blank time is no time, as a blank date is no date
])
def test_iso_and_clock_times(start, end, expected):
    (meeting,) = parse(class_item(scheduleData=[
        meeting_entry(classMeetingStartTime=start, classMeetingEndTime=end),
    ])).columns()["meetings"]
    assert (meeting["start_time"], meeting["end_time"]) == expected


@pytest.mark.parametrize("start, end", [
    ("2026-11-19T14:30:00", None), (None, "15:50"), ("half past", "15:50"),
    ("2:30 PM", "3:50 PM"),        # not 02:30
    ("14:30xyz", "15:50"),
    ("2026-11-19T14:30:00 junk", "15:50"),
    ("24:00", "24:50"), ("14:60", "15:50"), ("14:30", "15:50:60"),   # not a time of day
])
def test_a_meeting_time_that_cannot_be_drawn_is_an_error(start, end):
    with pytest.raises(SectionParseError, match="class 5757"):
        parse(class_item(scheduleData=[meeting_entry(classMeetingStartTime=start, classMeetingEndTime=end)]))


def test_a_time_keeps_its_seconds_in_the_time_columns():
    """time_start and time_end are `time` columns and keep UW's seconds; the meetings JSON is HH:MM."""
    columns = parse(class_item(scheduleData=[meeting_entry(classMeetingStartTime="2026-11-19T14:30:45",
                                                          classMeetingEndTime="15:50:15.5")])).columns()
    assert (columns["time_start"], columns["time_end"]) == (time(14, 30, 45), time(15, 50, 15))
    assert (columns["meetings"][0]["start_time"], columns["meetings"][0]["end_time"]) == ("14:30", "15:50")


@pytest.mark.parametrize("field, value", [
    ("scheduleStartDate", "2027-02-30"), ("scheduleStartDate", "2027-13-01T00:00:00"),
    ("scheduleEndDate", "2027-04-00"), ("scheduleEndDate", "next week"), ("scheduleEndDate", "12/04/2027"),
])
def test_a_schedule_date_that_is_not_a_calendar_date_is_an_error(field, value):
    with pytest.raises(SectionParseError, match="class 5757"):
        parse(class_item(scheduleData=[meeting_entry(**{field: value})]))


@pytest.mark.parametrize("missing", [None, "", "  "])
def test_a_meeting_without_dates_has_none(missing):
    row = parse(class_item(scheduleData=[meeting_entry(scheduleStartDate=missing, scheduleEndDate=missing)]))
    (meeting,) = row.meetings
    assert (meeting.date_start, meeting.date_end) == (None, None)
    columns = row.columns()
    assert (columns["date_start"], columns["date_end"], columns["time_days"]) == (None, None, "TTh")


def in_ascii_digits(text: str) -> str:
    return "".join(str(unicodedata.digit(char)) if char.isdigit() and not char.isascii() else char for char in text)


@pytest.mark.parametrize("field, value", [
    ("classMeetingStartTime", "١٤:30"),             # Arabic-Indic digits, in each part of a time
    ("classMeetingStartTime", "14:٣٠"),
    ("classMeetingStartTime", "14:30:٠٠"),
    ("classMeetingStartTime", "14:30:00.٠"),
    ("classMeetingStartTime", "14:30:00+٠٥:00"),
    ("classMeetingEndTime", "15:50:00-05:٠٠"),
    ("classMeetingEndTime", "2026-11-19T１５:50:00"),  # full-width digits
    ("scheduleStartDate", "٢٠٢٧-01-11"),  # and in each part of a date
    ("scheduleStartDate", "2027-٠١-11"),
    ("scheduleEndDate", "2027-04-١٢T00:00:00"),
])
def test_a_time_or_date_written_in_other_digits_is_refused(field, value):
    """Digits are ASCII, as in every number of the row (behaviour change 8): int() reads '١٤' as 14."""
    accepted = parse(class_item(scheduleData=[meeting_entry(**{field: in_ascii_digits(value)})]))
    assert len(accepted.meetings) == 1, "the same value in ASCII digits is a time or date"
    with pytest.raises(SectionParseError, match="class 5757"):
        parse(class_item(scheduleData=[meeting_entry(**{field: value})]))


@pytest.mark.parametrize("section, number, code", [(1, 1, "LEC 001"), (81, 81, "LEC 081"), ("101", 101, "LEC 101"),
                                                   (" 7 ", 7, "LEC 007"), (1001, 1001, "LEC 1001"),
                                                   (0, 0, "LEC 000"),   # never sent; any whole number is kept
                                                   ("0", 0, "LEC 000"), ("000", 0, "LEC 000"),  # zeros only: 0
                                                   ("0" * 5000 + "7", 7, "LEC 007")])   # leading zeros: still 7
def test_component_and_section_number_are_separate(section, number, code):
    row = parse(class_item(classSection=section))
    assert (row.component, row.section_number, row.section_code) == ("LEC", number, code)


@pytest.mark.parametrize("overrides", [
    {"classSection": None}, {"classSection": "A1"}, {"classSection": -1}, {"classSection": True},
    {"classSection": "\u00b2"}, {"classSection": "\u0663"},     # '²' and Arabic-Indic 3: not ASCII digits
    {"courseComponent": "101"}, {"courseComponent": "LECTURES123"}, {"courseComponent": ""},
    {"courseComponent": "ABCDEFGHIJK"},                          # 11 letters: wider than sections.component
    {"courseComponent": "ABCDEFGHIJ", "classSection": 1_000_000_000},   # "ABCDEFGHIJ 1000000000": 21 > section_code's 20
    {"courseOfferNumber": 0}, {"courseOfferNumber": "first"}, {"courseOfferNumber": "\u00b2"},
    {"classNumber": "5757"}, {"classNumber": 0}, {"classNumber": -1}, {"classNumber": None},
    # A JSON true is an int to Python: kept, it would bind as a boolean and fail the whole INSERT
    {"classNumber": True}, {"classNumber": False},
    {"maxEnrollmentCapacity": "many"},
    {"scheduleData": "none"}, {"scheduleData": ["not an object"]},
    # Not a list and not iterable: without the list check, a TypeError past the writers' except
    {"scheduleData": 5}, {"scheduleData": True}, {"scheduleData": 1.5},
    # One past PostgreSQL's integer, the type of every number column
    {"classNumber": 2**31}, {"classSection": 2**31}, {"classSection": str(2**31)}, {"courseOfferNumber": 2**31},
    {"associatedClassCode": 2**31}, {"associatedClassCode": -(2**31) - 1},
    {"maxEnrollmentCapacity": 2**31}, {"enrolledStudents": str(2**31)},
    # Past 4,300 digits, int() of the string raises a bare ValueError
    {"classSection": "9" * 5000}, {"courseOfferNumber": "9" * 5000}, {"associatedClassCode": "9" * 5000},
    {"maxEnrollmentCapacity": "9" * 5000}, {"classSection": "0" * 5000 + "9" * 11},
    # A seat count is a whole number, as every other number of the row
    {"maxEnrollmentCapacity": True}, {"enrolledStudents": 3.7}, {"enrolledStudents": "٣"},
    {"maxEnrollmentCapacity": float("inf")}, {"enrolledStudents": float("-inf")},   # json.loads reads Infinity
    # Only null and "" are no seats (behaviour change 12): other falsy JSON is not a count
    {"maxEnrollmentCapacity": False}, {"enrolledStudents": []}, {"maxEnrollmentCapacity": {}},
    # Text no PostgreSQL column holds: NUL, and a lone surrogate (json.loads of "\ud800")
    {"scheduleData": [meeting_entry(locationName="MC\x004020")]},
    # Not the main meeting's location, so it would reach the meetings column only
    {"scheduleData": [meeting_entry(), meeting_entry(classMeetingNumber=2, locationName="MC \ud800")]},
    {"instructorData": [{"instructorFirstName": "Ada\x00", "instructorLastName": "Lovelace"}]},
    {"instructorData": [{"instructorFirstName": "\ud800", "instructorLastName": "Lovelace"}]},
    # instructorData of another shape than a list of objects with text names
    {"instructorData": 5}, {"instructorData": {"instructorFirstName": "Ada"}}, {"instructorData": ["Ada Lovelace"]},
    {"instructorData": [{"instructorFirstName": {"name": "Ada"}, "instructorLastName": "Lovelace"}]},
    {"instructorData": [{"instructorFirstName": "Ada", "instructorLastName": ["Lovelace"]}]},
    # A text field is text or null: str() stored a JSON true as 'TRUE 001' and an object as its repr
    {"courseComponent": True}, {"courseComponent": ["LEC"]},
    {"courseComponent": "ﬀ"}, {"courseComponent": "ß"},   # upper() made them 'FF' and 'SS'
    {"scheduleData": [meeting_entry(locationName={"building": "MC", "room": 4020})]},
    {"scheduleData": [meeting_entry(), meeting_entry(classMeetingNumber=2, locationName=["MC", "4020"])]},
    {"scheduleData": [meeting_entry(locationName=4020)]}, {"scheduleData": [meeting_entry(locationName=False)]},
    {"scheduleData": [meeting_entry(classMeetingWeekPatternCode=list("NYNYNNN"))]},
    {"scheduleData": [meeting_entry(classMeetingWeekPatternCode=True)]},
    # `or ""` read a false, 0 or [] day code as a meeting with no days
    {"scheduleData": [meeting_entry(classMeetingDayPatternCode=False, classMeetingWeekPatternCode=None)]},
    {"scheduleData": [meeting_entry(classMeetingDayPatternCode=0, classMeetingWeekPatternCode=None)]},
    {"scheduleData": [meeting_entry(classMeetingDayPatternCode=["T", "R"])]},   # even when the week flags decide
])
def test_a_class_that_cannot_give_a_canonical_row_is_refused(overrides):
    with pytest.raises(SectionParseError, match="class 5757|classNumber"):
        parse(class_item(**overrides))


def test_a_component_is_stored_in_capitals():
    assert parse(class_item(courseComponent=" tut ")).section_code == "TUT 001"


@pytest.mark.parametrize("overrides, column, value", [
    ({"courseComponent": "ABCDEFGHIJ"}, "component", "ABCDEFGHIJ"),                     # 10 = sections.component
    ({"courseComponent": "ABCDEFGHIJ", "classSection": 999_999_999},
     "section_code", "ABCDEFGHIJ 999999999"),                                           # 20 = sections.section_code
    ({"classNumber": 2**31 - 1}, "class_number", 2**31 - 1),                            # PostgreSQL's integer
    ({"classSection": 2**31 - 1}, "section_number", 2**31 - 1),
    ({"classSection": str(2**31 - 1)}, "section_number", 2**31 - 1),                   # ten digits as text
    ({"courseOfferNumber": 2**31 - 1}, "course_offer_number", 2**31 - 1),
    ({"associatedClassCode": 2**31 - 1}, "associated_class", 2**31 - 1),
    ({"associatedClassCode": -(2**31)}, "associated_class", -(2**31)),
    ({"maxEnrollmentCapacity": 2**31 - 1}, "enrollment_capacity", 2**31 - 1),
    ({"enrolledStudents": 2**31 - 1}, "enrollment_total", 2**31 - 1),
])
def test_a_value_as_wide_as_its_column_is_kept(overrides, column, value):
    """The other side of each bound refused above: the widest value its column holds."""
    assert parse(class_item(**overrides)).columns()[column] == value


def test_a_listing_or_term_its_column_cannot_hold_is_refused():
    assert parse_class_schedule(class_item(), "1" * 10, "X" * 20).course_id == "X" * 20
    for term, course in [("1271", "X" * 21), ("1271", "CS\x00135"), ("1271", "CS \ud800")]:
        with pytest.raises(SectionParseError, match="course_id"):
            parse_class_schedule(class_item(), term, course)
    for term, course in [("1" * 11, "CS 135"), ("12\x0071", "CS 135")]:
        with pytest.raises(SectionParseError, match="term_code"):
            parse_class_schedule(class_item(), term, course)


@pytest.mark.parametrize("term, course", [("1271", None), ("1271", ""), ("1271", "  "),
                                          (None, "CS 135"), ("", "CS 135"), ("  ", "CS 135")])
def test_a_class_without_a_listing_or_term_is_refused(term, course):
    with pytest.raises(SectionParseError, match="course_id and term_code are required"):
        parse_class_schedule(class_item(), term, course)


def test_the_listing_and_term_are_stored_without_surrounding_spaces():
    """Readers look rows up by course_id = 'CS 135'; ' CS 135 ' would never be found."""
    columns = parse_class_schedule(class_item(), " 1271 ", " CS 135 ").columns()
    assert (columns["course_id"], columns["term_code"]) == ("CS 135", "1271")


@pytest.mark.parametrize("item", [None, [], "5757", 5757, [["classNumber", 5757]]])
def test_a_class_item_that_is_not_an_object_is_refused(item):
    with pytest.raises(SectionParseError, match="not an object"):
        parse(item)


def test_a_missing_offer_number_is_unknown_not_an_error():
    assert parse(class_item(courseOfferNumber=None)).course_offer_number is None


@pytest.mark.parametrize("code, stored", [(101, 101), (" 101 ", 101), ("0", 0), (None, None), ("A1", None),
                                          (True, None), (1.5, None), ([1], None)])
def test_an_associated_class_code_that_is_not_a_whole_number_is_unknown_not_an_error(code, stored):
    assert parse(class_item(associatedClassCode=code)).associated_class == stored


@pytest.mark.parametrize("value, seats", [(125, 125), ("125", 125), (" 7 ", 7), ("0", 0), ("000", 0), (None, 0),
                                          ("", 0), (-3, 0)])
def test_a_seat_count_is_a_whole_number_and_none_or_below_zero_is_zero(value, seats):
    row = parse(class_item(maxEnrollmentCapacity=value, enrolledStudents=value))
    assert (row.enrollment_capacity, row.enrollment_total) == (seats, seats)


@pytest.mark.parametrize("instructor_data", [
    None, [], "", {},                                                  # falsy: UW lists nobody (the wave-0 rule)
    [{}], [{"instructorFirstName": None, "instructorLastName": " "}],   # entries without a name
])
def test_no_instructor_is_none(instructor_data):
    assert parse(class_item(instructorData=instructor_data)).columns()["instructor"] is None


def test_listed_instructors_are_named_once_each():
    people = [{"instructorFirstName": "Ada", "instructorLastName": "Lovelace"},
              {"instructorFirstName": "Ada", "instructorLastName": "Lovelace"},
              {"instructorFirstName": None, "instructorLastName": "Hopper"},
              {"instructorFirstName": " ", "instructorLastName": None}]
    assert parse(class_item(instructorData=people)).instructor == "Ada Lovelace, Hopper"


def test_two_meetings_are_both_kept_in_date_order():
    late = meeting_entry(classMeetingNumber=1, scheduleStartDate="2027-03-01T00:00:00",
                         classMeetingDayPatternCode="F", classMeetingWeekPatternCode="NNNNYNN")
    early = meeting_entry(classMeetingNumber=2, scheduleEndDate="2027-02-12T00:00:00")
    meetings = parse(class_item(scheduleData=[late, early])).columns()["meetings"]
    assert [(m["day_pattern"], m["date_start"], m["date_end"]) for m in meetings] == [
        ("TTh", "2027-01-11", "2027-02-12"), ("F", "2027-03-01", "2027-04-12")]


@pytest.mark.parametrize("location, stored", [("MC 4020", "MC 4020"), (" MC 4020 ", "MC 4020"), ("", None),
                                              ("  ", None), (None, None)])
def test_a_location_is_text_or_nothing(location, stored):
    (meeting,) = parse(class_item(scheduleData=[meeting_entry(locationName=location)])).meetings
    assert meeting.location == stored


@pytest.mark.parametrize("order", ["as listed", "reversed"])
def test_meetings_that_differ_only_in_location_are_ordered_by_location(order):
    """No classMeetingNumber to fall back on, so the location decides, not UW's order."""
    entries = [meeting_entry(classMeetingNumber=None, locationName=room) for room in ("MC 4020", "DC 1350")]
    if order == "reversed":
        entries.reverse()
    assert [m.location for m in parse_meetings(entries)] == ["DC 1350", "MC 4020"]


def weekly_entry(day, *, start="10:00", end="11:20", first="2027-01-11", last="2027-04-12", room="UW U",
                 number=None):
    """A scheduleData entry for one weekday, from its week flags."""
    return meeting_entry(classMeetingNumber=number, classMeetingDayPatternCode=day,
                         classMeetingWeekPatternCode="".join("Y" if token == day else "N" for token in DAY_ORDER),
                         classMeetingStartTime=start, classMeetingEndTime=end,
                         scheduleStartDate=first, scheduleEndDate=last, locationName=room)


@pytest.mark.parametrize("first, second", [
    # the first date, before the start time, the days and the location
    (weekly_entry("F", start="15:00", end="16:20", room="Z"), weekly_entry("M", start="08:00", first="2027-01-18")),
    # a meeting with dates before one without
    (weekly_entry("F"), weekly_entry("M", first=None, last=None)),
    # then the start time, before the days
    (weekly_entry("F", start="08:00", end="09:20"), weekly_entry("M")),
    # a timed meeting before an untimed one
    (weekly_entry("F", start="15:00", end="16:20"), weekly_entry("M", start=None, end=None)),
    # then the days, before the end time, the last date and the location
    (weekly_entry("M", end="11:50", room="Z"), weekly_entry("T", end="10:50", last="2027-01-17", room="A")),
    # then the end time, before the last date
    (weekly_entry("M", end="10:50", room="Z"), weekly_entry("M", end="11:50", last="2027-01-17", room="A")),
    # then the last date, before the location
    (weekly_entry("M", last="2027-01-17", room="Z"), weekly_entry("M", room="A")),
    # then the location, before the meeting number
    (weekly_entry("M", room="DC 1350", number=2), weekly_entry("M", room="MC 4020", number=1)),
    # then the lowest classMeetingNumber, and a numbered meeting before one without
    (weekly_entry("M", number=1), weekly_entry("M", number=2)),
    (weekly_entry("M", number=2), weekly_entry("M")),
])
def test_the_meetings_are_in_one_order_whatever_order_uw_lists_them_in(first, second):
    """The `meetings` order: first date, start time (timed first), days, end time, last date, location,
    classMeetingNumber. Each pair ties on every key above the one it tests, and its second meeting comes
    first on the next key down, so dropping a key, or swapping it with the next, fails a pair."""
    expected = parse_meetings([first]) + parse_meetings([second])
    assert parse_meetings([first, second]) == expected
    assert parse_meetings([second, first]) == expected


@pytest.mark.parametrize("day_code, week, days", [
    ("TR", "NYNYNNN", "TTh"),
    ("WK6", "YYYYYYN", "MTWThFS"),   # a label that names no day: the week flags decide
    ("MWF", "nynynnn", "TTh"),       # the flags decide in either case
    ("MWF", "NYNYNN", "MWF"),        # not seven flags: the day code decides
    ("MWF", "NYNYNNNY", "MWF"),
    ("TR", None, "TTh"),             # no week flags: UW's letters, R is Thursday
    ("TH", None, "Th"),
    ("U", None, "Su"),
    (None, "NYNYNNN", "TTh"),        # null is nothing, in either field
    ("", None, None),
    (None, None, None),
])
def test_days_come_from_the_week_flags_then_the_day_code(day_code, week, days):
    row = parse(class_item(scheduleData=[meeting_entry(classMeetingDayPatternCode=day_code,
                                                       classMeetingWeekPatternCode=week)]))
    assert row.columns()["time_days"] == days


@pytest.mark.parametrize("day_code", ["WK6", "TBA", "X", "tr"])   # the day code is read case-sensitively
def test_an_unknown_day_code_without_week_flags_is_an_error(day_code):
    with pytest.raises(SectionParseError, match="day pattern"):
        parse(class_item(scheduleData=[meeting_entry(classMeetingDayPatternCode=day_code,
                                                     classMeetingWeekPatternCode=None)]))


@pytest.mark.parametrize("capacity, enrolled, closed", [(125, 29, False), (125, 125, True), (125, 127, True),
                                                        (0, 0, False), (0, 5, False)])
def test_one_closed_rule_for_every_writer(capacity, enrolled, closed):
    assert section_is_closed(capacity, enrolled) is closed
    assert parse(class_item(maxEnrollmentCapacity=capacity, enrolledStudents=enrolled)).is_closed is closed


@pytest.mark.parametrize("schedule_data", [None, [], "", {}])   # falsy: no meetings (the wave-0 rule)
def test_a_class_without_meetings_has_no_day_time_date_or_room(schedule_data):
    columns = parse(class_item(scheduleData=schedule_data)).columns()
    assert columns["meetings"] == []
    assert all(columns[key] is None for key in ("time_days", "time_start", "time_end", "date_start", "date_end",
                                                "room", "campus"))


def test_the_row_takes_its_room_and_campus_from_the_main_meeting():
    online = meeting_entry(classMeetingNumber=1, classMeetingStartTime=None, classMeetingEndTime=None,
                           classMeetingWeekPatternCode="NNNNNNN", locationName="ONLN ONLINE")
    in_person = meeting_entry(classMeetingNumber=2, locationName="UW U")
    columns = parse(class_item(scheduleData=[online, in_person])).columns()
    assert (columns["time_days"], columns["room"], columns["campus"]) == ("TTh", "UW U", "UW")


# ── The main meeting ───────────────────────────────────────────────

def test_main_meeting_ties_without_meeting_numbers_do_not_depend_on_order():
    """Two patterns equal on every rule (one class day each, one week) and no classMeetingNumber."""
    monday = Meeting(frozenset({"M"}), time(10), time(11), date(2027, 1, 11), date(2027, 1, 17), "UW U", None)
    tuesday = Meeting(frozenset({"T"}), time(10), time(11), date(2027, 1, 11), date(2027, 1, 17), "UW U", None)
    winner = pick_main_meeting([monday, tuesday])
    assert winner is not None and winner == pick_main_meeting([tuesday, monday])


@pytest.mark.parametrize("order", ["as split", "reversed"])
def test_main_meeting_rejoins_a_pattern_split_around_reading_week(order):
    first = Meeting(frozenset({"M"}), time(15, 30), time(16, 20), date(2027, 1, 11), date(2027, 2, 12), "UW U", 1)
    second = Meeting(frozenset({"M"}), time(15, 30), time(16, 20), date(2027, 3, 1), date(2027, 4, 12), "UW U", 2)
    one_off = Meeting(frozenset({"W"}), time(9), time(12), date(2027, 2, 3), date(2027, 2, 3), None, 3)
    pieces = [first, second] if order == "as split" else [second, first]
    main = pick_main_meeting([one_off, *pieces])
    assert (main.days, main.date_start, main.date_end, main.location, main.number) == (
        frozenset({"M"}), date(2027, 1, 11), date(2027, 4, 12), "UW U", 1)


def weekly(days, first, last, *, start=time(10), end=None, number=None):
    return Meeting(frozenset(days), start, end or (time(11) if start else None), first, last, None, number)


def count_class_days_by_walking(meeting):
    """The class-day count, by visiting every date in the range: an oracle for the arithmetic."""
    count, day = 0, meeting.date_start
    while day <= meeting.date_end:
        count += DAY_ORDER[day.weekday()] in meeting.days
        day += timedelta(days=1)
    return count


@pytest.mark.parametrize("days, first, last, count", [
    ({"M"}, date(2027, 1, 11), date(2027, 1, 11), 1),            # a Monday one-off
    ({"W"}, date(2027, 1, 11), date(2027, 1, 12), 0),            # a Wednesday class over Monday and Tuesday
    ({"M", "W", "F"}, date(2027, 1, 11), date(2027, 1, 15), 3),
    ({"T", "Th"}, date(2027, 1, 11), date(2027, 4, 12), 26),     # CS 135 LEC 001 in Winter 2027
    ({"M"}, date(2027, 1, 13), date(2027, 1, 25), 2),            # starts mid-week
    ({"Su"}, date(2027, 1, 10), date(2027, 1, 24), 3),           # starts and ends on its own day
])
def test_class_days_are_the_dates_in_the_range_that_fall_on_the_meeting_days(days, first, last, count):
    meeting = weekly(days, first, last)
    assert _class_days(meeting) == count == count_class_days_by_walking(meeting)


def test_class_days_match_a_walk_of_the_calendar_for_every_start_day_and_length():
    for offset in range(7):
        first = date(2027, 1, 11) + timedelta(days=offset)
        for length in range(30):
            for days in ({"M"}, {"T", "Th"}, {"M", "W", "F"}, {"S", "Su"}, set(DAY_ORDER)):
                meeting = weekly(days, first, first + timedelta(days=length))
                assert _class_days(meeting) == count_class_days_by_walking(meeting), (days, first, length)


def test_class_days_without_a_date_range_count_one_week_and_without_days_count_zero():
    assert _class_days(weekly({"T", "Th"}, None, None)) == 2
    assert _class_days(weekly({"T", "Th"}, date(2027, 4, 12), date(2027, 1, 11))) == 2   # range backwards
    assert _class_days(weekly(set(), date(2027, 1, 11), date(2027, 4, 12))) == 0


JAN_11, JAN_17, JAN_18, JAN_24, APR_12 = (date(2027, 1, 11), date(2027, 1, 17), date(2027, 1, 18),
                                          date(2027, 1, 24), date(2027, 4, 12))


@pytest.mark.parametrize("winner, loser", [
    # most class days first, even against more days a week: 13 Tuesdays beat 3 days of MWF
    (weekly({"T"}, JAN_11, APR_12), weekly({"M", "W", "F"}, JAN_11, date(2027, 1, 15))),
    # but 3 days of MWF beat 2 Tuesdays
    (weekly({"M", "W", "F"}, JAN_11, date(2027, 1, 15)), weekly({"T"}, JAN_11, date(2027, 1, 19))),
    # most class days first, even against a meeting with a start time: 26 untimed TTh days beat one timed Monday
    (weekly({"T", "Th"}, JAN_11, APR_12, start=None), weekly({"M"}, JAN_11, JAN_17)),
    # equal class days: a meeting with a start time
    (weekly({"T"}, JAN_11, APR_12), weekly({"T"}, JAN_11, APR_12, start=None)),
    # a start time before more days a week: 2 timed Tuesdays beat 2 untimed days of MW
    (weekly({"T"}, JAN_11, JAN_24), weekly({"M", "W"}, JAN_11, JAN_17, start=None)),
    # then more days a week (MW over one week against Th over two)
    (weekly({"M", "W"}, JAN_11, JAN_17), weekly({"Th"}, JAN_11, JAN_24)),
    # more days a week before the earliest first date: MW from Jan 18 beats Th from Jan 11
    (weekly({"M", "W"}, JAN_18, JAN_24), weekly({"Th"}, JAN_11, JAN_24)),
    # then the earliest first date, before any meeting number
    (weekly({"T"}, JAN_11, JAN_17, number=2), weekly({"M"}, JAN_18, JAN_24, number=1)),
    # and a group without dates has no first date: it ranks after a dated one, before any meeting number
    (weekly({"T"}, JAN_11, JAN_17, number=2), weekly({"M"}, None, None, number=1)),
    # then the lowest classMeetingNumber, before the day of the week
    (weekly({"T"}, JAN_11, JAN_17, number=1), weekly({"M"}, JAN_11, JAN_17, number=2)),
    # then the earliest weekday, before the start time
    (weekly({"M"}, JAN_11, JAN_17, start=time(11), end=time(12)), weekly({"T"}, JAN_11, JAN_17)),
    # then the earliest start time, before the end time
    (weekly({"M"}, JAN_11, JAN_17, start=time(9), end=time(12)), weekly({"M"}, JAN_11, JAN_17)),
    # then the earliest end time
    (weekly({"M"}, JAN_11, JAN_17, end=time(10, 50)), weekly({"M"}, JAN_11, JAN_17)),
])
def test_the_main_meeting_rank(winner, loser):
    """Each pair ties on every rank above the one it tests. A pair whose loser wins on a lower rank
    ("even against", "before") pins the order of those two ranks: swap them and the pair fails."""
    assert pick_main_meeting([winner, loser]) == winner
    assert pick_main_meeting([loser, winner]) == winner


@pytest.mark.parametrize("early, late, room", [
    ((None, 1), ("MC 4020", 2), "MC 4020"),         # the lowest-numbered meeting that has a location
    (("MC 4020", 1), ("DC 1350", 2), "MC 4020"),    # the lowest number, not the first name
    (("DC 1350", None), ("MC 4020", 2), "MC 4020"),  # a numbered meeting before one without a number
    (("MC 4020", None), ("DC 1350", None), "DC 1350"),   # no numbers: the first name, never UW's order
])
def test_main_meeting_location_is_the_lowest_numbered_one_that_has_a_location(early, late, room):
    """Two pieces of one weekly pattern, split around reading week, each with its own (location, number)."""
    first = Meeting(frozenset({"M"}), time(10), time(11), date(2027, 1, 11), date(2027, 2, 12), *early)
    second = Meeting(frozenset({"M"}), time(10), time(11), date(2027, 3, 1), date(2027, 4, 12), *late)
    assert pick_main_meeting([first, second]).location == room
    assert pick_main_meeting([second, first]).location == room


@pytest.mark.parametrize("not_a_number", [True, False, "1"])
@pytest.mark.parametrize("order", ["as listed", "reversed"])
def test_a_meeting_number_that_is_not_an_int_counts_as_no_number(not_a_number, order):
    """Monday and Tuesday tie on every rank above the meeting number, so the numbered Tuesday is the
    main meeting. A JSON true is an int to Python: read as 1 (as the wave-0 parser did), Monday and its
    room would win instead."""
    monday = weekly_entry("M", last="2027-01-17", room="MC 1", number=not_a_number)
    tuesday = weekly_entry("T", last="2027-01-17", room="DC 2", number=2)
    entries = [monday, tuesday] if order == "as listed" else [tuesday, monday]
    row = parse(class_item(scheduleData=entries))
    assert [(m.day_pattern, m.number) for m in row.meetings] == [("M", None), ("T", 2)]
    columns = row.columns()
    assert (columns["time_days"], columns["date_start"], columns["date_end"], columns["room"]) == (
        "T", date(2027, 1, 11), date(2027, 1, 17), "DC 2")


@pytest.mark.parametrize("order", ["as listed", "reversed"])
def test_a_main_meeting_group_without_dates_ranks_after_a_dated_one(order):
    """A dated Tuesday (one in its week) and an undated weekly Monday each count one class day, both
    timed, one day a week. The earliest first date decides, and a group without dates has none, so the
    Tuesday's day, dates and room are the row's, although the Monday has the lower number and weekday."""
    dated = weekly_entry("T", last="2027-01-17", room="DC 2", number=2)
    undated = weekly_entry("M", first=None, last=None, room="MC 1", number=1)
    entries = [dated, undated] if order == "as listed" else [undated, dated]
    columns = parse(class_item(scheduleData=entries)).columns()
    assert (columns["time_days"], columns["date_start"], columns["date_end"], columns["room"]) == (
        "T", date(2027, 1, 11), date(2027, 1, 17), "DC 2")


def test_no_meetings_no_main_meeting():
    assert pick_main_meeting([]) is None
