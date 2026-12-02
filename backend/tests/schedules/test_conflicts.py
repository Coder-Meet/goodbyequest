"""Schedule conflicts (B-23): whole days in any stored form, clock times, and the weeks a section meets."""

import pytest

from coursematch.api.schedules import ScheduleSectionInfo, _detect_conflicts


def row(n: int, course: str, days: str | None, start: str | None, end: str | None, code: str = "LEC 001",
        first: str | None = None, last: str | None = None) -> ScheduleSectionInfo:
    return ScheduleSectionInfo(schedule_course_id=n, section_id=1000 + n, course_id=course, section_code=code,
                               day_pattern=days, start_time=start, end_time=end, date_start=first, date_end=last)


@pytest.mark.parametrize("days_a, days_b", [("T", "Th"), ("Tu", "Th"), ("T", "R"), ("S", "Su"), ("M", "W")])
def test_classes_on_different_days_at_the_same_hour_do_not_conflict(days_a, days_b):
    assert _detect_conflicts([row(1, "CS 341", days_a, "14:30", "15:50"),
                              row(2, "ECE 457C", days_b, "14:30", "15:50")]) == []


@pytest.mark.parametrize("days_a, days_b, on", [
    ("R", "Th", "Th"),           # UW's raw letter against the canonical token
    ("TR", "TTh", "T,Th"),
    ("TuTh", "TTh", "T,Th"),     # Quest's two-letter form, kept in saved schedules
    ("MTh", "ThF", "Th"),
    ("SSu", "Su", "Su"),
])
def test_the_same_day_in_any_stored_form_is_one_day(days_a, days_b, on):
    assert _detect_conflicts([row(1, "CS 341", days_a, "14:30", "15:50"),
                              row(2, "ECE 457C", days_b, "15:00", "16:20", "TUT 101")]) == [
        f"CS 341 (LEC) conflicts with ECE 457C (TUT) on {on}"]


def test_times_are_read_as_clock_times_in_any_stored_format():
    found = _detect_conflicts([row(1, "CS 135", "MWF", "9:30:00", "10:20:00"),
                               row(2, "MATH 135", "W", "10:00", "10:50")])
    assert found == ["CS 135 (LEC) conflicts with MATH 135 (LEC) on W"]


def test_one_class_ending_as_the_next_starts_is_not_a_conflict():
    assert _detect_conflicts([row(1, "CS 135", "TTh", "11:30", "12:50"),
                              row(2, "MATH 135", "TTh", "12:50", "14:10")]) == []


@pytest.mark.parametrize("first_half, second_half, clash", [
    (("2027-01-11", "2027-02-26"), ("2027-03-01", "2027-04-12"), False),  # two halves of the term
    (("2027-01-11", "2027-03-05"), ("2027-03-01", "2027-04-12"), True),   # a week in common
    (("2027-02-03", "2027-02-03"), ("2027-01-11", "2027-04-12"), True),   # a one-day test inside a weekly class
    ((None, None), ("2027-03-01", "2027-04-12"), True),                    # unknown weeks may be the same weeks
])
def test_sections_clash_only_in_weeks_they_both_meet(first_half, second_half, clash):
    found = _detect_conflicts([row(1, "CS 135", "W", "19:00", "20:50", "TST 201", *first_half),
                               row(2, "MATH 135", "W", "19:00", "20:20", "LEC 001", *second_half)])
    assert bool(found) is clash


@pytest.mark.parametrize("start, end", [
    (None, "12:50"), ("11:30", None), ("TBA", "TBA"), ("12:50", "11:30"),
    ("12:00", "12:00"),  # no length: inside the other class's hour, but it meets for no time at all
])
def test_a_row_without_a_readable_time_is_not_placed_on_the_week(start, end):
    assert _detect_conflicts([row(1, "CS 135", "TTh", start, end), row(2, "MATH 135", "TTh", "11:30", "12:50")]) == []


def test_each_clash_is_listed_once_in_schedule_order():
    found = _detect_conflicts([
        row(1, "CS 135", "TTh", "11:30", "12:50"),
        row(2, "CS 135", "TTh", "11:30", "12:50"),       # a second lecture of the same course, same hour
        row(3, "ECON 101", "Th", "12:00", "13:20"),
        row(4, "MATH 135", "T", "11:30", "12:20", "TUT 101"),
    ])
    assert found == [
        "CS 135 (LEC) conflicts with CS 135 (LEC) on T,Th",
        "CS 135 (LEC) conflicts with ECON 101 (LEC) on Th",
        "CS 135 (LEC) conflicts with MATH 135 (TUT) on T",
    ]


def test_a_code_that_names_no_component_labels_the_course_alone():
    found = _detect_conflicts([row(1, "CS 135", "M", "08:30", "09:20", "101"),
                               row(2, "MATH 135", "M", "08:30", "09:20", "tut 102")])
    assert found == ["CS 135 conflicts with MATH 135 (TUT) on M"]
