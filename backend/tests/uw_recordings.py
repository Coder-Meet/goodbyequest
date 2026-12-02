"""Recorded UW OpenData responses (tests/fixtures/uw_class_schedules) and the URLs they answer.

Each file is the unedited body UW returned for one ClassSchedules request on
2026-11-19 (the folder's README says which case each one covers). The file
name says the request: `1271_CS_135` is GET /v3/ClassSchedules/1271/CS/135,
and `1271_000626_CS687_CM730` the numeric form /v3/ClassSchedules/1271/000626.
"""

import json
from pathlib import Path
from typing import Any

UW_BASE_URL = "https://openapi.data.uwaterloo.ca"
CLASS_SCHEDULES = Path(__file__).resolve().parent / "fixtures" / "uw_class_schedules"

ClassSchedule = list[dict[str, Any]]


def class_schedule_path(recording: str) -> str:
    """The API path a recording answers, from its file name (without .json)."""
    term, first, *rest = recording.split("_")
    if first.isdigit():
        return f"/v3/ClassSchedules/{term}/{first}"
    return f"/v3/ClassSchedules/{term}/{first}/{rest[0]}"


def load_recording(recording: str) -> ClassSchedule:
    """One recording by its file name without .json, e.g. `1271_000626_CS687_CM730`."""
    return json.loads((CLASS_SCHEDULES / f"{recording}.json").read_text(encoding="utf-8"))


def load_class_schedule(term: str, subject: str, catalog: str) -> ClassSchedule:
    return load_recording(f"{term}_{subject}_{catalog}")


def recorded_class_schedules() -> dict[str, ClassSchedule]:
    """Every recording, keyed by the API path it answers."""
    return {
        class_schedule_path(path.stem): json.loads(path.read_text(encoding="utf-8"))
        for path in sorted(CLASS_SCHEDULES.glob("*.json"))
    }
