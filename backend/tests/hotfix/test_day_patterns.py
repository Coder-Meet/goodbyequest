"""
Day patterns and schedule conflicts.

The conflict check used to compare patterns letter by letter, so a Tuesday
class ("T") and a Thursday class ("Th") at the same hour were reported as a
conflict. It showed up once Winter 2027 sections were stored with "Th".
"""

import logging
import re

import pytest

from coursematch.api.schedules import ScheduleSectionInfo, _detect_conflicts
from coursematch.database import campus_graph
from coursematch.domain import days as days_module
from coursematch.domain.days import DAY_ORDER, day_token_regexes, in_week_order, parse_day_pattern
from coursematch.domain.section_parser import parse_class_schedule_item
from coursematch.rag import tools
from hotfix_helpers import all_uw_fixture_names, load_uw

# Every distinct value of sections.time_days in production on 2026-11-19 (three terms).
STORED_PATTERNS = [
    "F", "M", "MF", "MTTh", "MTWThF", "MTWThFS", "MTh", "MThF", "MW", "MWF", "S", "SSu", "Su", "T", "TF",
    "TTh", "TThF", "TW", "TWTh", "Th", "W", "WF", "WTh", "WK2", "WK6",
    "Fr", "Mo", "MoFr", "MoTu", "MoTuWeThFr", "MoTuWeThFrSa", "MoTuWeThFrSaSu", "MoWe", "MoWeFr", "ThFr", "Tu",
    "TuTh", "We", "WeTh",
]


# ── The parser ─────────────────────────────────────────────────────
@pytest.mark.parametrize("pattern, expected", [
    # canonical tokens, as the sync writes them
    ("M", {"M"}), ("T", {"T"}), ("W", {"W"}), ("Th", {"Th"}), ("F", {"F"}), ("S", {"S"}), ("Su", {"Su"}),
    ("TTh", {"T", "Th"}), ("MWF", {"M", "W", "F"}), ("MW", {"M", "W"}), ("ThF", {"Th", "F"}),
    ("MTWThF", {"M", "T", "W", "Th", "F"}), ("MTWThFS", {"M", "T", "W", "Th", "F", "S"}),
    ("SSu", {"S", "Su"}),
    # Quest's two-letter form, still in saved schedules
    ("MoWe", {"M", "W"}), ("TuTh", {"T", "Th"}), ("Tu", {"T"}), ("MoWeFr", {"M", "W", "F"}), ("Sa", {"S"}),
    # UW's raw letters
    ("TR", {"T", "Th"}), ("R", {"Th"}), ("U", {"Su"}), ("MWRF", {"M", "W", "Th", "F"}),
    # upper-case Thursday, separators, padding
    ("TTH", {"T", "Th"}), ("T, Th", {"T", "Th"}), ("M/W/F", {"M", "W", "F"}), ("  MW ", {"M", "W"}),
])
def test_every_stored_form_parses_to_canonical_days(pattern, expected):
    assert parse_day_pattern(pattern) == frozenset(expected)


@pytest.mark.parametrize("pattern", [None, "", "   ", "TBA", "tba", "Online", "WK6", "mwf", "X", "T?", "M-F"])
def test_a_pattern_that_is_not_days_names_no_days(pattern):
    assert parse_day_pattern(pattern) == frozenset()


def test_tuesday_and_thursday_are_different_days():
    assert parse_day_pattern("T") & parse_day_pattern("Th") == frozenset()
    assert parse_day_pattern("S") & parse_day_pattern("Su") == frozenset()
    assert parse_day_pattern("Tu") & parse_day_pattern("Th") == frozenset()


def test_week_order():
    assert in_week_order(frozenset({"Su", "Th", "M", "T"})) == ["M", "T", "Th", "Su"]
    assert in_week_order(parse_day_pattern("MTWThFS") | parse_day_pattern("Su")) == list(DAY_ORDER)


# ── Conflicts ──────────────────────────────────────────────────────
def item(n, course, days, start, end, code="LEC 001"):
    return ScheduleSectionInfo(schedule_course_id=n, section_id=1000 + n, course_id=course,
                               section_code=code, day_pattern=days, start_time=start, end_time=end)


def conflicts(a, b):
    return _detect_conflicts([a, b])


def test_a_tuesday_class_and_a_thursday_class_at_the_same_hour_do_not_conflict():
    assert conflicts(item(1, "CS 341", "T", "14:30", "15:50", "TUT 101"),
                     item(2, "ECE 457C", "Th", "14:30", "15:50")) == []


def test_saturday_and_sunday_do_not_conflict():
    assert conflicts(item(1, "A 100", "S", "10:00", "11:00"), item(2, "B 100", "Su", "10:00", "11:00")) == []


@pytest.mark.parametrize("days_a, days_b, on", [
    ("TTh", "Th", "Th"),
    ("TTh", "T", "T"),
    ("TTh", "TTh", "T,Th"),
    ("MWF", "W", "W"),
    ("MoWe", "MW", "M,W"),          # saved in Quest's form, compared with the canonical form
    ("TuTh", "T", "T"),
    ("TR", "Th", "Th"),             # raw UW letters
    ("MTWThF", "ThF", "Th,F"),
])
def test_overlapping_times_on_a_shared_day_conflict(days_a, days_b, on):
    found = conflicts(item(1, "CS 135", days_a, "11:30", "12:50"),
                      item(2, "MATH 135", days_b, "12:00", "13:20", "TUT 101"))
    assert found == [f"CS 135 (LEC) conflicts with MATH 135 (TUT) on {on}"]


def test_shared_day_without_overlapping_times_is_not_a_conflict():
    assert conflicts(item(1, "CS 135", "TTh", "11:30", "12:50"), item(2, "MATH 135", "Th", "12:50", "14:10")) == []


@pytest.mark.parametrize("days", [None, "", "TBA"])
def test_a_section_with_no_readable_days_never_conflicts(days):
    assert conflicts(item(1, "CS 135", days, "11:30", "12:50"), item(2, "MATH 135", "TTh", "11:30", "12:50")) == []
    assert conflicts(item(1, "CS 135", "TTh", "11:30", "12:50"), item(2, "MATH 135", days, "11:30", "12:50")) == []


def test_three_sections_report_each_real_pair_once():
    found = _detect_conflicts([
        item(1, "CS 135", "TTh", "11:30", "12:50"),
        item(2, "MATH 135", "T", "11:30", "12:20", "TUT 101"),
        item(3, "ECON 101", "Th", "12:00", "13:20"),
        item(4, "PHYS 121", "Th", "08:30", "09:50"),
    ])
    assert sorted(found) == [
        "CS 135 (LEC) conflicts with ECON 101 (LEC) on Th",
        "CS 135 (LEC) conflicts with MATH 135 (TUT) on T",
    ]


def test_an_unknown_form_is_logged_once_and_tba_is_not(caplog, monkeypatch):
    monkeypatch.setattr(days_module, "_unreadable_seen", set())
    with caplog.at_level(logging.WARNING, logger="coursematch.domain.days"):
        for _ in range(3):
            assert parse_day_pattern("Thursdays") == frozenset()
        assert parse_day_pattern("TBA") == frozenset()
        assert parse_day_pattern(None) == frozenset()
    messages = [r.getMessage() for r in caplog.records]
    assert messages == ["Day pattern 'Thursdays' is not in a known form; treating it as no days."]


def test_what_the_sync_stores_reads_back_as_the_same_days():
    # section_parser writes time_days; this parser reads it. They must agree on
    # every recorded UW class, or conflicts drift away from what is stored.
    checked = 0
    for name in all_uw_fixture_names():
        term, _, rest = name.partition("_")
        for item in load_uw(name):
            stored = parse_class_schedule_item(item, term_code=term, course_id=rest)["time_days"]
            if stored is None:
                continue
            assert "".join(in_week_order(parse_day_pattern(stored))) == stored, (name, stored)
            checked += 1
    assert checked > 50


# ── The chat agent's section search ────────────────────────────────
@pytest.mark.parametrize("token", DAY_ORDER)
def test_each_day_regex_selects_exactly_the_patterns_that_meet_that_day(token):
    (regex,) = day_token_regexes(frozenset({token}))
    for pattern in STORED_PATTERNS:
        assert bool(re.search(regex, pattern)) == (token in parse_day_pattern(pattern)), (token, pattern)


def test_a_tuesday_search_does_not_match_thursday_only_sections():
    (tuesday,) = day_token_regexes(parse_day_pattern("T"))
    assert re.search(tuesday, "T") and re.search(tuesday, "TTh") and re.search(tuesday, "TuTh")
    assert not re.search(tuesday, "Th") and not re.search(tuesday, "MThF")
    assert "%T%" != tuesday  # the old filter was ILIKE '%T%', which matched all of these


class RecordingEngine:
    """Stands in for the database: records the query and returns no rows."""

    def __init__(self):
        self.calls = []

    def connect(self):
        return self

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def execute(self, statement, params=None):
        self.calls.append((str(statement), dict(params or {})))
        return self

    def fetchall(self):
        return []


@pytest.mark.parametrize("asked, patterns", [
    ("T", ["T(?!h)"]),
    ("Th", ["Th"]),
    ("TTh", ["T(?!h)", "Th"]),
    ("TR", ["T(?!h)", "Th"]),              # raw UW letters from the model
    ("MWF", ["M", "W(?!K)", "F"]),
    ("S", ["S(?!u)"]),
])
def test_section_search_filters_on_whole_days(monkeypatch, asked, patterns):
    engine = RecordingEngine()
    monkeypatch.setattr(tools, "engine", engine)
    reply = tools.sql_schedule_search.invoke({"days": asked, "term": "1271"})
    assert reply.startswith("No sections found")
    (sql, params), = engine.calls
    assert "ILIKE :days" not in sql and "days" not in params
    assert [params[f"day_{i}"] for i in range(len(patterns))] == patterns
    assert sql.count("time_days ~ :day_") == len(patterns)
    assert params["term"] == "1271"


@pytest.mark.parametrize("asked", ["Tuesday", "mwf", "weekdays", "T-Th"])
def test_section_search_says_so_when_it_cannot_read_the_days(monkeypatch, asked):
    engine = RecordingEngine()
    monkeypatch.setattr(tools, "engine", engine)
    reply = tools.sql_schedule_search.invoke({"days": asked, "term": "1271"})
    assert reply.startswith(f'Could not read days "{asked}"') and "M, T, W, Th, F, S, Su" in reply
    assert engine.calls == []  # no query without a usable filter, and no unfiltered dump


def test_section_search_without_days_adds_no_day_filter(monkeypatch):
    engine = RecordingEngine()
    monkeypatch.setattr(tools, "engine", engine)
    tools.sql_schedule_search.invoke({"course_id": "CS 135", "term": "1271"})
    (sql, params), = engine.calls
    assert "time_days ~" not in sql and not any(key.startswith("day_") for key in params)


# ── Walking times between back-to-back classes ─────────────────────
def section(course, days, start, end, room):
    return {"course_id": course, "time_days": days, "time_start": start, "time_end": end, "room": room}


def commute_days(sections):
    return sorted((c["from_course"], c["to_course"], c["day"]) for c in campus_graph.get_schedule_commutes(sections))


def test_back_to_back_classes_on_tuesday_and_thursday_are_not_a_commute():
    assert commute_days([section("CS 341", "T", "10:00:00", "11:20:00", "MC 4020"),
                         section("STAT 231", "Th", "11:30:00", "12:50:00", "DC 1350")]) == []


@pytest.mark.parametrize("days_a, days_b, expected", [
    ("TTh", "Th", ["Thu"]),
    ("TTh", "TTh", ["Thu", "Tue"]),
    ("TuTh", "T", ["Tue"]),          # Quest's two-letter form
    ("TR", "Th", ["Thu"]),           # raw UW letters: R was dropped before
    ("S", "MTWThFS", ["Sat"]),       # weekend days were dropped before
    ("TBA", "T", []),                # "TBA" used to count as Tuesday
])
def test_commutes_are_found_on_the_days_both_classes_meet(days_a, days_b, expected):
    found = commute_days([section("CS 341", days_a, "10:00:00", "11:20:00", "MC 4020"),
                          section("STAT 231", days_b, "11:30:00", "12:50:00", "DC 1350")])
    assert found == [("CS 341", "STAT 231", day) for day in expected]
