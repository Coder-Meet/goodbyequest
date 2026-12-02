"""Helpers for tests/domain: recorded UW responses and an independent reading of them."""

import json
from pathlib import Path

UW_FIXTURES = Path(__file__).resolve().parents[1] / "fixtures" / "uw_class_schedules"
WEEK = ("M", "T", "W", "Th", "F", "S", "Su")


def load_uw(name: str) -> list:
    """A recorded UW ClassSchedules response, e.g. load_uw('1271_CS_135')."""
    return json.loads((UW_FIXTURES / f"{name}.json").read_text())


def uw_fixture_names() -> list[str]:
    return sorted(path.stem for path in UW_FIXTURES.glob("*.json"))


def term_of(name: str) -> str:
    return name.split("_", 1)[0]


def class_by_number(name: str, class_number: int) -> dict:
    (item,) = [item for item in load_uw(name) if item["classNumber"] == class_number]
    return item


def expected_meeting(entry: dict) -> dict[str, str | None]:
    """What a scheduleData entry must be stored as, read straight from the payload.

    Written without the parser's code on purpose: days from the seven Y/N week
    flags, times cut from UW's "2026-11-19T12:30:00", dates from "2027-01-11T00:00:00".
    """
    week = entry["classMeetingWeekPatternCode"]
    start, end = entry["classMeetingStartTime"], entry["classMeetingEndTime"]
    return {
        "day_pattern": "".join(day for day, flag in zip(WEEK, week) if flag == "Y") or None,
        "start_time": start[11:16] if start else None,
        "end_time": end[11:16] if end else None,
        "date_start": entry["scheduleStartDate"][:10] if entry["scheduleStartDate"] else None,
        "date_end": entry["scheduleEndDate"][:10] if entry["scheduleEndDate"] else None,
        "location": (entry["locationName"] or "").strip() or None,
    }
