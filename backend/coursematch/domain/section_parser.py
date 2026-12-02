"""The wave-0 section writers' interface, on top of coursematch.domain.sections.

The on-demand refresh (coursematch/api/courses.py) and the bulk sync
(coursematch/pipeline/scrapers/opendataapi.py) still write the 16 columns
`sections` had before migration set A, with the statement built here. The
parsing is sections.parse_class_schedule; this module only gives its row the
older shape, so the old and the new writers store the same values. New writers
use sections.parse_class_schedule and sections.upsert_sections, which also fill
the set A columns (component, section_number, meetings, course_offer_number,
removed_at, seats_updated_at). Delete this module once no writer imports it.
"""

from __future__ import annotations

from typing import Any

from coursematch.domain.sections import (
    SectionParseError,
    keep_real_room_sql,
    parse_class_schedule,
    parse_meeting_time,
    parse_meetings,
    parse_schedule_date,
    pick_main_meeting,
)

__all__ = [
    "SECTION_COLUMNS",
    "SectionParseError",
    "build_section_upsert_sql",
    "choose_main_meeting",
    "parse_class_schedule_item",
    "parse_meeting_time",
    "parse_schedule_date",
    "section_upsert_params",
]

# Columns the older writers fill, in insert order. Waitlist columns are left out
# on purpose: UW's payload has no waitlist fields, so writers must not touch them.
SECTION_COLUMNS = (
    "course_id", "term_code", "class_number", "section_code", "campus",
    "associated_class", "enrollment_capacity", "enrollment_total",
    "time_days", "time_start", "time_end", "date_start", "date_end",
    "instructor", "room", "is_closed",
)


def choose_main_meeting(schedule_data: Any) -> dict:
    """The main meeting of a raw scheduleData list (see sections.pick_main_meeting).

    Keys: days, start, end, date_start, date_end, location; all None without meetings.
    """
    main = pick_main_meeting(parse_meetings(schedule_data))
    if main is None:
        return {"days": None, "start": None, "end": None, "date_start": None, "date_end": None, "location": None}
    return {"days": main.day_pattern, "start": main.start, "end": main.end,
            "date_start": main.date_start, "date_end": main.date_end, "location": main.location}


def parse_class_schedule_item(item: Any, *, term_code: str, course_id: str) -> dict:
    """sections.parse_class_schedule, as a dict of SECTION_COLUMNS in that order."""
    columns = parse_class_schedule(item, term_code, course_id).columns()
    return {column: columns[column] for column in SECTION_COLUMNS}


# On conflict every parsed column is set from the new row. Three keep the stored
# value when UW sends nothing (UW currently returns no instructors at all, and
# older rows hold rooms and instructors from other sources). '' counts as nothing.
_KEEP_WHEN_MISSING = ("campus", "instructor", "room")


def build_section_upsert_sql(n_rows: int, *, update_course_id: bool = False) -> str:
    """INSERT ... ON CONFLICT (term_code, class_number) DO UPDATE for `n_rows` rows.

    Bind names are '<column>_<row index>'; build the values with
    `section_upsert_params`. `update_course_id` is for the bulk sync, which
    knows each class's own listing. The on-demand refresh must leave it False:
    it files every class of a cross-listed course under the listing that was
    opened, so letting it rewrite course_id would move rows back and forth.
    """
    if n_rows < 1:
        raise ValueError("n_rows must be at least 1")
    values = ",\n".join(
        "(" + ", ".join(f":{column}_{i}" for column in SECTION_COLUMNS) + ", NOW())"
        for i in range(n_rows)
    )
    assignments = []
    for column in SECTION_COLUMNS:
        if column in ("term_code", "class_number"):
            continue
        if column == "course_id" and not update_course_id:
            continue
        if column == "room":
            # As in sections.upsert_sections: a campus-only location never replaces a real room.
            assignments.append(f"room = {keep_real_room_sql('EXCLUDED.room', 'sections.room')}")
        elif column in _KEEP_WHEN_MISSING:
            assignments.append(f"{column} = COALESCE(EXCLUDED.{column}, NULLIF(sections.{column}, ''))")
        else:
            assignments.append(f"{column} = EXCLUDED.{column}")
    assignments.append("last_updated = NOW()")
    return (
        f"INSERT INTO sections ({', '.join(SECTION_COLUMNS)}, last_updated)\n"
        f"VALUES {values}\n"
        "ON CONFLICT (term_code, class_number) DO UPDATE SET\n  "
        + ",\n  ".join(assignments)
    )


def section_upsert_params(rows: list[dict]) -> dict:
    """Bind values for `build_section_upsert_sql(len(rows))`."""
    return {f"{column}_{i}": row[column] for i, row in enumerate(rows) for column in SECTION_COLUMNS}
