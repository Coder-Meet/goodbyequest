"""The canonical `sections` row, and the only way it is written.

    UW ClassSchedules item --parse_class_schedule--> SectionRow --upsert_sections--> sections

Every writer (bulk sync, on-demand refresh, warm cache, live fallback, chat
tool) goes through these functions, so every row has the same shape (audit
B-02). The row as stored:

    section_code        "LEC 001"  component, space, section number padded to 3 digits
    component           "LEC"      UW's courseComponent
    section_number      1          UW's classSection
    course_offer_number 2          which listing of a cross-listed course the class belongs to
    meetings            [...]      every scheduleData entry (Meeting.to_json), in a fixed order
    time_days           "TTh"      the main meeting (pick_main_meeting), canonical days
    time_start/end      11:30      the main meeting's times; NULL when it has none
    date_start/end                 the main meeting's first and last date
    room, campus        "UW U"     the main meeting's location, and its first word
    instructor          "First Last, First Last"; NULL when UW lists nobody
    is_closed           capacity > 0 and enrolled >= capacity, for every writer

last_updated is the fetch time of the newest UW response applied to the row,
and no write applies an older response over a newer one. seats_updated_at is
the fetch time of the seat counts. Rows are never deleted: mark_removed sets
removed_at when UW stops listing a class, and the next upsert that sees the
class again clears it.

Parsing is pure, and every row it returns fits the table's columns: a class
that would not is refused at parse time, not at the INSERT. The writers take
the caller's connection, never commit, and let database errors propagate:
under the API role a write blocked behind another transaction's row lock
raises OperationalError after the lock timeout, and the caller rolls back.
"""

from __future__ import annotations

import re
import sys
from collections import Counter
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

from sqlalchemy import Table, case, func, literal_column, null, or_, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.engine import Connection

from coursematch.domain.days import (
    DAY_ORDER,
    UnreadableDayPattern,
    format_days,
    parse_day_pattern_strict,
)


class SectionParseError(ValueError):
    """A UW class item that cannot be turned into a canonical row."""


# Digits are ASCII [0-9], never \d, which also matches '١' or '０': a number in
# any other script is a parse error, as in _whole_number.
# Matched against the whole string, so '2:30 PM' or '14:30xyz' is refused rather
# than read as 02:30 or 14:30. A fraction of a second and a zone suffix are
# accepted and ignored: UW's times are local wall-clock times.
_TIME_RE = re.compile(r"([0-9]{1,2}):([0-9]{2})(?::([0-9]{2})(?:\.[0-9]+)?)?(?:Z|[+-][0-9]{2}(?::?[0-9]{2})?)?")
_DATE_RE = re.compile(r"^([0-9]{4})-([0-9]{2})-([0-9]{2})")
_WEEK_FLAGS_RE = re.compile(r"^[YN]{7}$")
# Matched before upper(), which turns 'ﬀ' into 'FF' and 'ß' into 'SS'.
_COMPONENT_RE = re.compile(r"[A-Za-z]{1,10}")  # 10: the width of sections.component

# Widths of the `sections` columns (alembic/versions/0001_baseline.py, 0002).
_MAX_COURSE_ID = 20
_MAX_TERM_CODE = 10
_MAX_SECTION_CODE = 20
_MAX_CAMPUS = 50
_MAX_ROOM = 100
# PostgreSQL `integer`, the type of every number column the row fills.
_INTEGER_COLUMN = range(-(2**31), 2**31)
_INTEGER_DIGITS = len(str(_INTEGER_COLUMN.stop - 1))  # 10
# What no PostgreSQL text or jsonb value can hold: NUL, and the lone surrogate
# halves json.loads makes of an escape such as "\ud800" (they are not UTF-8).
_UNSTORABLE_TEXT_RE = re.compile(r"[\x00\ud800-\udfff]")

_NO_NUMBER = sys.maxsize  # sorts a meeting without a classMeetingNumber after every numbered one


# ── Field parsers ──────────────────────────────────────────────────

def parse_meeting_time(raw: Any) -> time | None:
    """'2026-11-19T14:30:00', '14:30:00' or '14:30' -> time(14, 30). None/'' -> None.

    UW sends a full datetime whose date part is the day of the request; only the
    time part means anything. Anything else raises: a silent None here is how
    every Winter 2027 row lost its meeting time.
    """
    if raw is None:
        return None
    text_value = str(raw).strip()
    if not text_value:
        return None
    if "T" in text_value:
        text_value = text_value.split("T", 1)[1]
    match = _TIME_RE.fullmatch(text_value)
    if not match:
        raise SectionParseError(f"unrecognised meeting time {raw!r:.40}")
    try:
        return time(int(match.group(1)), int(match.group(2)), int(match.group(3) or 0))
    except ValueError as exc:
        raise SectionParseError(f"unrecognised meeting time {raw!r:.40}") from exc


def parse_schedule_date(raw: Any) -> date | None:
    """'2027-01-11T00:00:00' or '2027-01-11' -> date(2027, 1, 11). None/'' -> None."""
    if raw is None:
        return None
    text_value = str(raw).strip()
    if not text_value:
        return None
    match = _DATE_RE.match(text_value)
    if not match:
        raise SectionParseError(f"unrecognised schedule date {raw!r:.40}")
    try:
        return date(int(match.group(1)), int(match.group(2)), int(match.group(3)))
    except ValueError as exc:
        raise SectionParseError(f"unrecognised schedule date {raw!r:.40}") from exc


def _text(value: Any, field: str) -> str:
    """A text field of the item, stripped; '' when UW sends null.

    Anything but text is refused. str() would store an object's Python repr
    ("{'building': 'MC'}") or a JSON true as 'TRUE', and `value or ""` would
    read a JSON false or 0 as nothing.
    """
    if value is None:
        return ""
    if not isinstance(value, str):
        raise SectionParseError(f"{field} {value!r:.40} is not text")
    return value.strip()


def _meeting_days(week_pattern: str, day_code: str) -> frozenset[str]:
    """The weekdays of one meeting, from its two text fields.

    The week pattern (seven Y/N flags, Monday first) is preferred because it is
    unambiguous; the day code is the fallback. That code is UW's letters ('TR'
    is Tuesday and Thursday) and can be a label such as 'WK6' that names no day,
    which is an error when there is no week pattern to read instead.
    """
    week = week_pattern.upper()
    if _WEEK_FLAGS_RE.match(week):
        return frozenset(day for day, flag in zip(DAY_ORDER, week) if flag == "Y")
    try:
        return parse_day_pattern_strict(day_code)
    except UnreadableDayPattern as exc:
        raise SectionParseError(f"unrecognised day pattern {day_code!r:.40}") from exc


def _whole_number(value: Any, field: str) -> int | None:
    """An int, or a string of ASCII digits, as an int; anything else None.

    A digit string with more significant digits than an integer column holds is
    refused before int() reads it: past 4,300 digits (leading zeros included),
    int() raises a bare ValueError instead of a SectionParseError.
    """
    if isinstance(value, bool):
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str):
        digits = value.strip()
        # isdigit() alone accepts '²', which int() then rejects with a bare ValueError.
        if digits.isascii() and digits.isdigit():
            significant = digits.lstrip("0")
            if len(significant) > _INTEGER_DIGITS:
                raise SectionParseError(f"{field} {value!r:.40} does not fit an integer column")
            return int(significant or "0")
    return None


def _seat_count(value: Any, field: str) -> int:
    """A whole number of seats: 0 when UW sends none, and a negative count is 0."""
    if value is None or value == "":
        return 0
    number = _whole_number(value, field)
    if number is None:
        raise SectionParseError(f"{field} is not a whole number: {value!r:.40}")
    return max(number, 0)


def _component(value: Any) -> str:
    component = _text(value, "courseComponent")
    if not _COMPONENT_RE.fullmatch(component):
        raise SectionParseError(f"missing or invalid courseComponent {component!r:.40}")
    return component.upper()


def _section_number(value: Any) -> int:
    number = _whole_number(value, "classSection")
    if number is None or number < 0:
        raise SectionParseError(f"missing or invalid classSection {value!r:.40}")
    return number


def _offer_number(value: Any) -> int | None:
    """None when UW sends no courseOfferNumber: the listing is then unknown, not wrong."""
    if value is None:
        return None
    number = _whole_number(value, "courseOfferNumber")
    if number is None or number < 1:
        raise SectionParseError(f"invalid courseOfferNumber {value!r:.40}")
    return number


def _instructor_names(instructor_data: Any) -> str | None:
    """'First Last, First Last' from instructorData, or None when UW lists nobody.

    UW has listed no instructor in any recorded response, so the shape is the
    one the older parsers agreed on: a list of objects whose instructorFirstName
    and instructorLastName are text or null. Anything else is refused rather
    than stored as whatever str() makes of it.
    """
    if not instructor_data:
        return None
    if not isinstance(instructor_data, list):
        raise SectionParseError("instructorData is not a list")
    names: list[str] = []
    for person in instructor_data:
        if not isinstance(person, dict):
            raise SectionParseError("instructorData entry is not an object")
        parts = (_text(person.get("instructorFirstName"), "instructorFirstName"),
                 _text(person.get("instructorLastName"), "instructorLastName"))
        name = " ".join(part for part in parts if part)
        if name and name not in names:
            names.append(name)
    return ", ".join(names) or None


def _hh_mm(value: time | None) -> str | None:
    return value.strftime("%H:%M") if value is not None else None


def _day_indexes(days: frozenset[str]) -> tuple[int, ...]:
    return tuple(sorted(DAY_ORDER.index(day) for day in days))


# ── Meetings ───────────────────────────────────────────────────────

@dataclass(frozen=True)
class Meeting:
    """One scheduleData entry: a weekly pattern over a date range, or a single date."""

    days: frozenset[str]
    start: time | None
    end: time | None
    date_start: date | None
    date_end: date | None
    location: str | None
    number: int | None  # UW's classMeetingNumber when it is an int (a JSON true is not); orders ties, never stored

    @property
    def day_pattern(self) -> str | None:
        return format_days(self.days) or None

    def to_json(self) -> dict[str, str | None]:
        """The form stored in `sections.meetings` and served to the frontend."""
        return {
            "day_pattern": self.day_pattern,
            "start_time": _hh_mm(self.start),
            "end_time": _hh_mm(self.end),
            "date_start": self.date_start.isoformat() if self.date_start else None,
            "date_end": self.date_end.isoformat() if self.date_end else None,
            "location": self.location,
        }


def _meeting_order(meeting: Meeting) -> tuple:
    """A total order on meetings, so a row never depends on the order UW lists them in.

    First date, then start time (timed first), days, end time, last date,
    location and classMeetingNumber; a missing value sorts last.
    """
    return (
        meeting.date_start or date.max,
        meeting.start is None, meeting.start or time.min,
        _day_indexes(meeting.days),
        meeting.end is None, meeting.end or time.min,
        meeting.date_end or date.max,
        meeting.location or "",
        meeting.number if meeting.number is not None else _NO_NUMBER,
    )


def parse_meetings(schedule_data: Any) -> tuple[Meeting, ...]:
    """Every entry of an item's scheduleData, in a fixed order. None or [] -> ()."""
    if not schedule_data:
        return ()
    if not isinstance(schedule_data, list):
        raise SectionParseError("scheduleData is not a list")
    meetings = []
    for entry in schedule_data:
        if not isinstance(entry, dict):
            raise SectionParseError("scheduleData entry is not an object")
        start = parse_meeting_time(entry.get("classMeetingStartTime"))
        end = parse_meeting_time(entry.get("classMeetingEndTime"))
        if (start is None) != (end is None):
            raise SectionParseError("a meeting has only one of its start and end times")
        number = entry.get("classMeetingNumber")
        meetings.append(Meeting(
            days=_meeting_days(_text(entry.get("classMeetingWeekPatternCode"), "classMeetingWeekPatternCode"),
                               _text(entry.get("classMeetingDayPatternCode"), "classMeetingDayPatternCode")),
            start=start,
            end=end,
            date_start=parse_schedule_date(entry.get("scheduleStartDate")),
            date_end=parse_schedule_date(entry.get("scheduleEndDate")),
            location=_text(entry.get("locationName"), "locationName") or None,
            number=number if isinstance(number, int) and not isinstance(number, bool) else None,
        ))
    return tuple(sorted(meetings, key=_meeting_order))


def _class_days(meeting: Meeting) -> int:
    """How many class days a meeting has: dates in its range that fall on its weekdays."""
    if not meeting.days:
        return 0
    first, last = meeting.date_start, meeting.date_end
    if first is None or last is None or last < first:
        return len(meeting.days)  # days known, range unknown: count one week
    total = 0
    for index in _day_indexes(meeting.days):
        span = (last - first).days - (index - first.weekday()) % 7
        if span >= 0:
            total += span // 7 + 1
    return total


def _group_rank(group: list[Meeting]) -> tuple:
    head = group[0]
    return (
        -sum(_class_days(meeting) for meeting in group),
        head.start is None,
        -len(head.days),
        min((m.date_start for m in group if m.date_start is not None), default=date.max),
        min((m.number for m in group if m.number is not None), default=_NO_NUMBER),
        _day_indexes(head.days), head.start or time.min, head.end or time.min,
    )


def pick_main_meeting(meetings: Sequence[Meeting]) -> Meeting | None:
    """The meeting a row's day, time, date and room columns hold; None without meetings.

    The meetings column keeps all of them; these columns are what older readers
    and the per-row filters use. The rule:

    1. Group the meetings by weekly pattern: same days, start time and end time.
       This puts the pieces of a pattern UW splits around reading week back
       together.
    2. The main meeting is the group with the most class days (dates in its
       ranges that fall on its weekdays). A meeting with no days counts zero,
       so a timetabled meeting always beats an "online, no time" one; a
       meeting with days but no time counts its days like any other.
    3. Ties: a group with a start time first, then more days a week, then the
       earliest first date (a group without dates ranks after every group with
       one), then the lowest classMeetingNumber, then the earliest weekday,
       start time and end time, so the order of `meetings` never decides.

    Its dates run from the group's first date to its last; its location is the
    location of the group's lowest-numbered meeting that has one, and between
    meetings without a number, the first by name.
    """
    if not meetings:
        return None
    groups: dict[tuple, list[Meeting]] = {}
    for meeting in meetings:
        groups.setdefault((meeting.days, meeting.start, meeting.end), []).append(meeting)
    best = min(groups.values(), key=_group_rank)
    located = min(best, key=lambda m: (
        m.location is None, m.number if m.number is not None else _NO_NUMBER, m.location or "",
    ))
    head = best[0]
    return Meeting(
        days=head.days,
        start=head.start,
        end=head.end,
        date_start=min((m.date_start for m in best if m.date_start is not None), default=None),
        date_end=max((m.date_end for m in best if m.date_end is not None), default=None),
        location=located.location,
        number=min((m.number for m in best if m.number is not None), default=None),
    )


# ── The row ────────────────────────────────────────────────────────

def section_is_closed(capacity: int, enrolled: int) -> bool:
    """The one rule for `is_closed`: a section without a capacity is not closed."""
    return capacity > 0 and enrolled >= capacity


@dataclass(frozen=True)
class SectionRow:
    """One class of one listing in one term, as UW describes it."""

    course_id: str
    term_code: str
    class_number: int
    component: str
    section_number: int
    course_offer_number: int | None
    associated_class: int | None
    enrollment_capacity: int
    enrollment_total: int
    instructor: str | None
    meetings: tuple[Meeting, ...]

    @property
    def section_code(self) -> str:
        return f"{self.component} {self.section_number:03d}"

    @property
    def is_closed(self) -> bool:
        return section_is_closed(self.enrollment_capacity, self.enrollment_total)

    @property
    def main_meeting(self) -> Meeting | None:
        return pick_main_meeting(self.meetings)

    def columns(self) -> dict[str, Any]:
        """Every column the upsert writes apart from its timestamps, by column name."""
        main = self.main_meeting
        location = main.location if main else None
        return {
            "course_id": self.course_id,
            "term_code": self.term_code,
            "class_number": self.class_number,
            "section_code": self.section_code,
            "component": self.component,
            "section_number": self.section_number,
            "course_offer_number": self.course_offer_number,
            "campus": location.split()[0][:_MAX_CAMPUS] if location else None,
            "associated_class": self.associated_class,
            "enrollment_capacity": self.enrollment_capacity,
            "enrollment_total": self.enrollment_total,
            "time_days": main.day_pattern if main else None,
            "time_start": main.start if main else None,
            "time_end": main.end if main else None,
            "date_start": main.date_start if main else None,
            "date_end": main.date_end if main else None,
            "instructor": self.instructor,
            "room": location[:_MAX_ROOM] if location else None,
            "is_closed": self.is_closed,
            "meetings": [meeting.to_json() for meeting in self.meetings],
        }


def parse_class_schedule(item: Any, term_code: str, course_id: str) -> SectionRow:
    """Turn one UW ClassSchedules item into the row for `course_id` in `term_code`.

    `course_id` is the listing the class is filed under ("CS 135"); the caller
    resolves it, because the item only carries UW's numeric courseId and its
    courseOfferNumber. A cross-listed course id has one listing per offer
    number: give each class the listing of its own offer number.

    Raises SectionParseError when the item cannot give a canonical row (no class
    number, no component or section, a time, date or day code that does not
    parse, a seat count that is not a whole number, a text field that is neither
    text nor null, instructorData of another shape), or when `sections` could
    not store a value of the row (see
    _refuse_what_the_table_cannot_hold). Callers count and log these; they never
    write a half-parsed row. Nothing else is raised, whatever JSON the item holds
    as json.loads decodes it.
    """
    if not isinstance(item, dict):
        raise SectionParseError("class item is not an object")
    course_id = str(course_id or "").strip()
    term_code = str(term_code or "").strip()
    if not course_id or not term_code:
        raise SectionParseError("course_id and term_code are required")

    class_number = item.get("classNumber")
    if isinstance(class_number, bool) or not isinstance(class_number, int) or class_number <= 0:
        raise SectionParseError(f"missing or invalid classNumber {class_number!r:.40}")

    try:
        row = SectionRow(
            course_id=course_id,
            term_code=term_code,
            class_number=class_number,
            component=_component(item.get("courseComponent")),
            section_number=_section_number(item.get("classSection")),
            course_offer_number=_offer_number(item.get("courseOfferNumber")),
            # Not a number: unknown (NULL), as in the wave-0 parser, rather than
            # losing the class over a column nothing reads.
            associated_class=_whole_number(item.get("associatedClassCode"), "associatedClassCode"),
            enrollment_capacity=_seat_count(item.get("maxEnrollmentCapacity"), "maxEnrollmentCapacity"),
            enrollment_total=_seat_count(item.get("enrolledStudents"), "enrolledStudents"),
            instructor=_instructor_names(item.get("instructorData")),
            meetings=parse_meetings(item.get("scheduleData")),
        )
    except SectionParseError as exc:
        raise SectionParseError(f"class {class_number}: {exc}") from exc
    _refuse_what_the_table_cannot_hold(row)
    return row


def _refuse_what_the_table_cannot_hold(row: SectionRow) -> None:
    """Raise SectionParseError unless `sections` can store every value of `row`.

    One value the table cannot hold fails the whole INSERT, and with it every
    good row of the statement (the bulk sync writes a term in one transaction).
    So the row is checked against the columns here, where the caller skips one
    class, instead of at the INSERT. A location is the one value cut to fit:
    room and campus take as much of it as their columns hold.
    """
    widths = (
        ("course_id", row.course_id, _MAX_COURSE_ID),
        ("term_code", row.term_code, _MAX_TERM_CODE),
        ("section code", row.section_code, _MAX_SECTION_CODE),
    )
    for name, value, width in widths:
        if len(value) > width:
            raise SectionParseError(f"class {row.class_number}: {name} {value!r:.40} is longer than {width}")
    numbers = (
        ("classNumber", row.class_number),
        ("classSection", row.section_number),
        ("courseOfferNumber", row.course_offer_number),
        ("associatedClassCode", row.associated_class),
        ("maxEnrollmentCapacity", row.enrollment_capacity),
        ("enrolledStudents", row.enrollment_total),
    )
    for name, number in numbers:
        if number is not None and number not in _INTEGER_COLUMN:
            raise SectionParseError(f"class {row.class_number}: {name} {number} does not fit an integer column")
    texts = [("course_id", row.course_id), ("term_code", row.term_code), ("instructorData", row.instructor)]
    texts.extend(("locationName", meeting.location) for meeting in row.meetings)
    for name, text_value in texts:
        if text_value is not None and _UNSTORABLE_TEXT_RE.search(text_value):
            raise SectionParseError(f"class {row.class_number}: {name} holds a character PostgreSQL cannot store")


# ── Writing ────────────────────────────────────────────────────────

_UPSERT_CHUNK = 500
# Kept when UW sends nothing: UW lists no instructors today, and older rows hold
# rooms and instructors from other sources. '' counts as nothing.
_KEEP_WHEN_MISSING = frozenset({"campus", "instructor", "room"})


def campus_only_sql(column: str) -> str:
    """SQL that is true when `column` holds a campus and no room ("UW U", "WLU L", "STJ J").

    That is what UW gives for most classes. A real room ("MC 2065", "E7 5343")
    comes only from Quest, so a campus-only location from UW never replaces
    one; anything else UW sends ("ONLN ONLINE", a real room) is written as
    usual. One word, a space, and one letter. Plain LIKE and SUBSTR, so the
    same text runs on PostgreSQL and on the SQLite the older tests use.
    """
    last = f"SUBSTR({column}, LENGTH({column}), 1)"
    return f"({column} LIKE '_% _' AND {column} NOT LIKE '% % %' AND UPPER({last}) <> LOWER({last}))"


def keep_real_room_sql(new: str, old: str) -> str:
    """The room an upsert writes: `old` when it is a real room and `new` only a campus, else as before."""
    return (
        f"CASE WHEN {campus_only_sql(new)} AND COALESCE({old}, '') <> '' AND NOT {campus_only_sql(old)}"
        f" THEN {old} ELSE COALESCE({new}, NULLIF({old}, '')) END"
    )
_SEAT_COLUMNS = frozenset({"enrollment_capacity", "enrollment_total", "is_closed"})
_KEY_COLUMNS = frozenset({"term_code", "class_number"})


def _sections_table() -> Table:
    # Imported on first write, not at the top: importing coursematch.database
    # builds the app's engine, and parsing must work without one.
    from coursematch.database.models import Section

    return Section.__table__


# Callers stamp fetched_at from their own clock, so one further ahead of this
# process's clock than any clock drift is a bug. Written, it would freeze the
# row against every correct write until that time passed.
_MAX_FETCHED_AT_AHEAD = timedelta(minutes=5)


def _check_fetched_at(fetched_at: datetime) -> None:
    if not isinstance(fetched_at, datetime) or fetched_at.utcoffset() is None:
        raise ValueError(f"fetched_at must be a timezone-aware datetime, not {fetched_at!r}")
    if fetched_at > datetime.now(UTC) + _MAX_FETCHED_AT_AHEAD:
        raise ValueError(f"fetched_at is in the future: {fetched_at.isoformat()}")


def _upsert_statement(values: list[dict[str, Any]]):
    table = _sections_table()
    statement = insert(table).values(values)
    new, old = statement.excluded, table.c
    # A seat-only write can be newer than this response; its counts then stay.
    seats_newer_in_table = old.seats_updated_at > new.seats_updated_at
    assignments: dict[str, Any] = {}
    for column in values[0]:
        if column in _KEY_COLUMNS:
            continue
        if column == "room":
            assignments[column] = literal_column(keep_real_room_sql("excluded.room", "sections.room"))
        elif column in _KEEP_WHEN_MISSING:
            assignments[column] = func.coalesce(new[column], func.nullif(old[column], ""))
        elif column in _SEAT_COLUMNS:
            assignments[column] = case((seats_newer_in_table, old[column]), else_=new[column])
        else:
            assignments[column] = new[column]
    assignments["seats_updated_at"] = func.greatest(old.seats_updated_at, new.seats_updated_at)
    assignments["removed_at"] = null()  # the response lists the class
    return statement.on_conflict_do_update(
        index_elements=[old.term_code, old.class_number],
        set_=assignments,
        # Never apply an older response over a newer one. An equal one applies: the
        # listings of a cross-listed course id share one cached UW response.
        where=or_(old.last_updated.is_(None), old.last_updated <= new.last_updated),
    )


def upsert_sections(conn: Connection, rows: Iterable[SectionRow], *, fetched_at: datetime) -> int:
    """Insert or update `rows`, keyed by (term_code, class_number). Returns the rows written.

    Every parsed column is set, and course_id too: a class moves to the listing
    its row names, so give each row its own listing (see parse_class_schedule).
    `fetched_at` is when the UW response behind the rows was fetched (for rows
    from several responses, the oldest). It becomes last_updated and
    seats_updated_at, and may not be more than five minutes ahead of this
    process's clock. A row whose stored last_updated is newer is left exactly
    as it is and not counted; one stored at the same fetch time is updated.
    Waitlist and related-component columns are never touched: UW sends no such
    fields.

    Rows are written in key order, so two upserts lock shared rows in the same
    order and cannot deadlock each other. mark_removed's UPDATE locks rows in
    the order its plan visits them, so it can still deadlock with an upsert;
    PostgreSQL then aborts one of the two with an OperationalError (or the
    lock timeout fires first), which its caller rolls back like any other.
    """
    _check_fetched_at(fetched_at)
    ordered = sorted(rows, key=lambda row: (row.term_code, row.class_number))
    repeated = sorted(key for key, count in Counter((r.term_code, r.class_number) for r in ordered).items()
                      if count > 1)
    if repeated:
        raise ValueError(f"the same class appears more than once: {repeated[:10]}")
    written = 0
    for start in range(0, len(ordered), _UPSERT_CHUNK):
        values = [
            {**row.columns(), "last_updated": fetched_at, "seats_updated_at": fetched_at}
            for row in ordered[start:start + _UPSERT_CHUNK]
        ]
        written += conn.execute(_upsert_statement(values)).rowcount
    return written


def mark_removed(
    conn: Connection,
    term_code: str,
    course_id: str | None,
    seen_class_numbers: Iterable[int],
    *,
    fetched_at: datetime,
) -> int:
    """Mark the classes UW no longer lists as removed. Returns how many were marked.

    `seen_class_numbers` are the classes of one successful UW response for
    `course_id` in `term_code` (course_id None: for the whole term). Rows of
    that scope that are not among them get removed_at and last_updated set to
    `fetched_at` (checked as in upsert_sections). Rows written from a newer
    response, and rows already marked, are left alone; a row written at the same
    fetch time is not newer. Nothing is ever deleted: schedules, watchlists and
    four tables point at these rows.

    An empty response proves nothing (UW returns an empty list during outages),
    so it is refused with ValueError instead of marking every class removed, and
    so is a class number that is not an int (a bool included), before any SQL runs.
    """
    _check_fetched_at(fetched_at)
    seen = list(seen_class_numbers)
    if not seen:
        raise ValueError("mark_removed needs the classes of a non-empty response")
    # A JSON true is an int to Python, but in the IN list it fails the statement.
    strays = [f"{number!r:.40}" for number in seen if isinstance(number, bool) or not isinstance(number, int)]
    if strays:
        raise ValueError(f"not class numbers: {', '.join(strays[:10])}")
    table = _sections_table()
    old = table.c
    conditions = [
        old.term_code == term_code,
        old.removed_at.is_(None),
        old.class_number.not_in(sorted(set(seen))),
        or_(old.last_updated.is_(None), old.last_updated <= fetched_at),
    ]
    if course_id is not None:
        conditions.append(old.course_id == course_id)
    statement = update(table).where(*conditions).values(removed_at=fetched_at, last_updated=fetched_at)
    return conn.execute(statement).rowcount
