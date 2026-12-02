"""Walks between back-to-back classes (campus_graph): clock order, the 0 to 30 minute window, real buildings only."""

import datetime

import pytest

from coursematch.database import campus_graph
from coursematch.database.campus_graph import (
    clock_minutes,
    extract_building,
    get_schedule_commutes,
)


def section(course: str, days: str | None, start: object, end: object, room: str | None) -> dict:
    return {"course_id": course, "time_days": days, "time_start": start, "time_end": end, "room": room}


def walks(*sections: dict) -> list[tuple]:
    return [(c["from_course"], c["to_course"], c["day"], c["gap_minutes"]) for c in get_schedule_commutes(sections)]


def test_classes_follow_each_other_by_clock_time_not_by_text():
    """As text, "10:30" sorts before "8:30" and "9:30", which paired the wrong classes."""
    assert walks(
        section("CS 241", "M", "10:30", "11:20", "DC 1350"),
        section("MATH 239", "M", "8:30", "9:20", "E7 4053"),
        section("STAT 230", "M", "9:30", "10:20", "MC 4020"),
    ) == [("MATH 239", "STAT 230", "Mon", 10), ("STAT 230", "CS 241", "Mon", 10)]


def test_a_time_with_seconds_and_one_without_are_the_same_clock():
    assert walks(section("CS 241", "W", "09:30:00", "10:20:00", "DC 1350"),
                 section("STAT 230", "W", "10:30", "11:20", "MC 4020")) == [("CS 241", "STAT 230", "Wed", 10)]


@pytest.mark.parametrize("next_start, expected_gap", [("10:20", 0), ("10:50", 30), ("10:51", None), ("10:10", None)])
def test_back_to_back_means_starting_0_to_30_minutes_after(next_start, expected_gap):
    found = walks(section("CS 241", "F", "09:30", "10:20", "DC 1350"),
                  section("STAT 230", "F", next_start, "11:40", "MC 4020"))
    assert found == ([] if expected_gap is None else [("CS 241", "STAT 230", "Fri", expected_gap)])


@pytest.mark.parametrize("room", ["TBA", "UW U", "ONLN ONLINE", None, ""])
def test_a_class_without_a_building_is_no_walk(room):
    assert walks(section("CS 241", "T", "09:30", "10:20", room), section("STAT 230", "T", "10:30", "11:20", "MC 4020")) == []


@pytest.mark.parametrize("start, end", [("TBA", "10:20"), (None, "10:20"), ("09:30", "2:30 PM")])
def test_a_class_without_readable_times_is_left_out(start, end):
    assert walks(section("CS 241", "T", start, end, "DC 1350"), section("STAT 230", "T", "10:30", "11:20", "MC 4020")) == []


def test_a_walk_longer_than_the_gap_is_flagged():
    walk = campus_graph.get_commute_time("MC", "EV3")
    assert walk is not None and 0 < walk < 30
    tight, easy = (get_schedule_commutes([section("CS 241", "Th", "09:30", "10:20", "MC 4020"),
                                          section("ENVS 200", "Th", start, "11:50", "EV3 1408")])[0]
                   for start in ("10:20", "10:50"))
    assert (tight["minutes"], tight["warning"]) == (walk, True)
    assert (easy["minutes"], easy["warning"]) == (walk, False)
    assert (tight["from_bldg_name"], tight["to_bldg_name"]) == ("Mathematics & Computer Building", "Environment 3")


@pytest.mark.parametrize("room, building", [
    ("MC 4058", "MC"), ("E7 4053", "E7"), ("dc 1350", "DC"), ("DWE 3522A", "DWE"),
    ("TBA", None), ("UW U", None), ("ONLN ONLINE", None), ("", None), (None, None),
])
def test_the_building_is_the_code_before_the_room_number(room, building):
    assert extract_building(room) == building


@pytest.mark.parametrize("value, minutes", [
    ("14:30", 870), ("14:30:00", 870), ("9:05", 545), (datetime.time(9, 5), 545),
    (None, None), ("", None), ("TBA", None), ("25:00", None), ("2:30 PM", None),
])
def test_clock_minutes_reads_every_stored_time_form(value, minutes):
    assert clock_minutes(value) == minutes
