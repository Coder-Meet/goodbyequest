"""Walking times between University of Waterloo buildings, and the walks a schedule asks for.

The walking times come from `walking_times.json` at the repository root (Google
Distance Matrix walking durations in seconds) and are served in minutes,
rounded to one decimal.

    get_commute_time(a, b)            minutes between two buildings, or None
    get_schedule_commutes(sections)   the walks between back-to-back classes
    extract_building(room)            "MC 4058" -> "MC"
    clock_minutes(value)              "14:30" or "14:30:00" -> 870
"""

from __future__ import annotations

import itertools
import json
import logging
import re
from collections import defaultdict
from collections.abc import Iterable, Mapping
from pathlib import Path
from typing import Any, TypedDict

from coursematch.domain.days import in_week_order, parse_day_pattern
from coursematch.domain.sections import SectionParseError, parse_meeting_time

log = logging.getLogger(__name__)

DAY_NAMES = {"M": "Mon", "T": "Tue", "W": "Wed", "Th": "Thu", "F": "Fri", "S": "Sat", "Su": "Sun"}

# A class that starts at most this long after the previous one ends is
# back to back with it: the student walks straight from one to the other.
BACK_TO_BACK_MINUTES = 30

# ── Building metadata ─────────────────────────────────────────────

BUILDING_NAMES: dict[str, str] = {
    "AL":   "Arts Lecture Hall",
    "AVR":  "Autonomous Vehicle Research & Intelligence Laboratory (AVRIL)",
    "B1":   "Biology 1",
    "B2":   "Biology 2",
    "BMH":  "B.C. Matthews Hall",
    "BRH":  "Brubacher House",
    "BSC":  "Bright Starts Co-operative Early Learning Centre",
    "C2":   "Chemistry 2",
    "CGR":  "Conrad Grebel University College",
    "CIF":  "Columbia Icefield",
    "CIM":  "Waterloo Centre for Integrated Manufacturing",
    "CLN":  "Columbia Lake Village North",
    "CLV":  "Columbia Lake Village",
    "CMH":  "Claudette Millar Hall",
    "COG":  "Columbia Greenhouses",
    "COM":  "Commissary",
    "CPH":  "Carl A. Pollock Hall",
    "CSB":  "Central Services Building",
    "DC":   "William G. Davis Computer Research Centre",
    "DWE":  "Douglas Wright Engineering Building",
    "E2":   "Engineering 2",
    "E3":   "Engineering 3",
    "E5":   "Engineering 5",
    "E6":   "Engineering 6",
    "E7":   "Pearl Sullivan Engineering Building (formerly Engineering 7)",
    "EC1":  "East Campus 1",
    "EC2":  "East Campus 2",
    "EC3":  "East Campus 3",
    "EC4":  "East Campus 4",
    "EC5":  "East Campus 5",
    "ECH":  "East Campus Hall",
    "EIT":  "Centre for Environmental & Information Technology",
    "ERC":  "Energy Research Centre",
    "ESC":  "Earth Sciences & Chemistry",
    "EV1":  "Environment 1",
    "EV2":  "Environment 2",
    "EV3":  "Environment 3",
    "EXP":  "Health Expansion Building",
    "FED":  "Federation Hall",
    "GH":   "Graduate House",
    "GSC":  "General Services Complex",
    "HH":   "J.G. Hagey Hall of the Humanities, Humanities Theatre",
    "HS":   "Health Services",
    "IOG":  "Indigenous Outdoor Gathering space",
    "LHI":  "Lyle S. Hallman Institute for Health Promotion",
    "LIB":  "Dana Porter Library",
    "M3":   "Mathematics 3",
    "MC":   "Mathematics & Computer Building",
    "MHR":  "Minota Hagey Residence",
    "MKV":  "William Lyon Mackenzie King Village",
    "ML":   "Modern Languages, Theatre of the Arts",
    "NH":   "Ira G. Needles Hall and Extension",
    "OPT":  "School of Optometry and Vision Science",
    "PAC":  "Physical Activities Complex",
    "PAS":  "Psychology, Anthropology, Sociology",
    "PHY":  "Physics",
    "PSE":  "Pearl Sullivan Engineering Building",
    "QNC":  "Mike & Ophelia Lazaridis Quantum-Nano Centre",
    "RAC":  "Research Advancement Centre",
    "RA2":  "Research Advancement Centre 2",
    "RCH":  "J.R. Coutts Engineering Lecture Hall",
    "REN":  "Renison University College",
    "REV":  "Ron Eydt Village",
    "SCH":  "South Campus Hall",
    "SLC":  "Student Life Centre",
    "STC":  "Science Teaching Complex",
    "SJ1":  "St. Jerome's University SJ1",
    "SJ2":  "St. Jerome's Academic Centre SJ2",
    "STJ":  "St. Jerome's University",
    "TC":   "William M. Tatham Centre for Co-operative and Experiential Education",
    "TJB":  "Toby Jenkins Applied Health Research Building",
    "TH":   "Tutors' Houses",
    "UC":   "University Club",
    "UTD":  "United College",
    "UWP":  "University of Waterloo Place",
    "V1":   "Student Village 1",
}

# ── Walking-time graph (undirected) ───────────────────────────────
# The Docker image copies the repository root, so this is /app/walking_times.json on Cloud Run.
WALKING_TIMES_JSON_PATH = Path(__file__).resolve().parent.parent.parent / "walking_times.json"

_cache: dict[tuple[str, str], float] = {}


def _ingest_walking_matrix_json(data: dict[str, Any]) -> int:
    """Merge walking durations (seconds in JSON) into _cache as minutes (1 decimal)."""
    n = 0
    for bldg_a, targets in data.items():
        if not isinstance(targets, dict):
            continue
        for bldg_b, seconds in targets.items():
            if seconds is None:
                continue
            try:
                minutes = max(0.0, round(float(seconds) / 60.0, 1))
            except (TypeError, ValueError):
                continue
            a, b = str(bldg_a).upper(), str(bldg_b).upper()
            if a == b:
                continue
            key = (min(a, b), max(a, b))
            _cache[key] = min(_cache.get(key, minutes), minutes)
            n += 1
    return n


def _load_graph() -> None:
    _cache.clear()
    if not WALKING_TIMES_JSON_PATH.exists():
        log.warning(
            "walking_times.json not found at %s (expected at repository root next to Dockerfile).",
            WALKING_TIMES_JSON_PATH,
        )
        return

    with open(WALKING_TIMES_JSON_PATH, encoding="utf-8") as f:
        raw = json.load(f)
    total = _ingest_walking_matrix_json(raw)
    log.info("Loaded walking-time graph from %s (%s matrix entries).", WALKING_TIMES_JSON_PATH, total)


_load_graph()


def get_commute_time(bldg_a: str, bldg_b: str) -> float | None:
    """Walking time in minutes (one decimal), from repo-root walking_times.json. None if unknown."""
    a, b = bldg_a.upper(), bldg_b.upper()
    if a == b:
        return 0.0
    key = (min(a, b), max(a, b))
    return _cache.get(key)


# ── Helpers ──────────────────────────────────────────────────────

_BLDG_RE = re.compile(r"^([A-Z]{1,5}[0-9]?)(?:\s+\d|$)")
# Room values that name no building; a schedule shows "TBA" when no room is known.
_NO_BUILDING = frozenset({"TBA"})


def extract_building(room_str: str | None) -> str | None:
    """Extract building code from a room string like 'MC 4058' → 'MC'. None for 'TBA' and other non-rooms."""
    if not room_str:
        return None
    m = _BLDG_RE.match(room_str.upper().strip())
    return m.group(1) if m and m.group(1) not in _NO_BUILDING else None


def get_building_name(code: str) -> str:
    """Get full building name from code. Returns code if unknown."""
    return BUILDING_NAMES.get(code.upper(), code)


def get_all_buildings() -> list[dict[str, str]]:
    """Return list of all known buildings with codes and names."""
    return [{"code": k, "name": v} for k, v in sorted(BUILDING_NAMES.items())]


def clock_minutes(value: object) -> int | None:
    """Minutes after midnight of a stored time ("14:30", "14:30:00", "9:05" or a time). None when absent or unreadable."""
    try:
        clock = parse_meeting_time(value)
    except SectionParseError:
        return None
    return None if clock is None else clock.hour * 60 + clock.minute


# ── Walks between back-to-back classes ────────────────────────────

class Commute(TypedDict):
    from_course: str | None
    to_course: str | None
    from_bldg: str
    from_bldg_name: str
    to_bldg: str
    to_bldg_name: str
    minutes: float | None  # None when the walking time between the two buildings is not known
    gap_minutes: int
    day: str
    warning: bool  # the walk takes longer than the gap


def get_schedule_commutes(sections: Iterable[Mapping[str, Any]]) -> list[Commute]:
    """The walks between back-to-back classes in different buildings, day by day.

    Each section is a mapping with `course_id`, `room`, `time_days`, `time_start`
    and `time_end`. A section is placed on every day its pattern names (any
    stored form: TTh, TuTh, TR) and is left out when its days or times cannot
    be read. Two classes are back to back when the second starts 0 to
    BACK_TO_BACK_MINUTES minutes after the first ends; times are compared as
    clock times, never as text ("9:30" is before "10:00").
    """
    by_day: dict[str, list[tuple[int, int, Mapping[str, Any]]]] = defaultdict(list)
    for section in sections:
        start, end = clock_minutes(section.get("time_start")), clock_minutes(section.get("time_end"))
        if start is None or end is None:
            continue
        for day in in_week_order(parse_day_pattern(section.get("time_days"))):
            by_day[DAY_NAMES[day]].append((start, end, section))

    commutes: list[Commute] = []
    for day, placed in by_day.items():
        placed.sort(key=lambda entry: (entry[0], entry[1]))
        for (_, earlier_end, earlier), (later_start, _, later) in itertools.pairwise(placed):
            gap = later_start - earlier_end
            if not 0 <= gap <= BACK_TO_BACK_MINUTES:
                continue
            bldg_a, bldg_b = extract_building(earlier.get("room")), extract_building(later.get("room"))
            if not bldg_a or not bldg_b or bldg_a == bldg_b:
                continue
            walk = get_commute_time(bldg_a, bldg_b)
            commutes.append(Commute(
                from_course=earlier.get("course_id"),
                to_course=later.get("course_id"),
                from_bldg=bldg_a,
                from_bldg_name=get_building_name(bldg_a),
                to_bldg=bldg_b,
                to_bldg_name=get_building_name(bldg_b),
                minutes=walk,
                gap_minutes=gap,
                day=day,
                warning=walk is not None and walk > gap,
            ))
    return commutes
