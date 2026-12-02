"""Day patterns: canonical writing, and reading every stored form (B-23, parser half)."""

import itertools
import logging

import pytest

from coursematch.domain import days as days_module
from coursematch.domain.days import (
    DAY_ORDER,
    UnreadableDayPattern,
    format_days,
    parse_day_pattern,
    parse_day_pattern_strict,
)

EVERY_SET_OF_DAYS = [frozenset(combo) for size in range(len(DAY_ORDER) + 1)
                     for combo in itertools.combinations(DAY_ORDER, size)]


@pytest.mark.parametrize("days, pattern", [
    ({"Th", "T"}, "TTh"), ({"F", "W", "M"}, "MWF"), ({"Su", "S"}, "SSu"), ({"Th"}, "Th"),
    (set(DAY_ORDER), "MTWThFSSu"), (set(), ""),
])
def test_format_days_writes_canonical_tokens_monday_first(days, pattern):
    assert format_days(days) == pattern
    assert format_days(sorted(days, reverse=True)) == pattern  # any iterable, any order


@pytest.mark.parametrize("token", ["R", "Tu", "U", "Mo", "th", ""])
def test_format_days_refuses_a_token_that_is_not_canonical(token):
    with pytest.raises(ValueError):
        format_days({"M", token})


def test_every_set_of_days_reads_back_as_itself():
    """No canonical pattern is ambiguous: T is never Th, S is never Su, in any combination."""
    assert len(EVERY_SET_OF_DAYS) == 128
    for days in EVERY_SET_OF_DAYS:
        assert parse_day_pattern(format_days(days)) == days, format_days(days)
        assert parse_day_pattern_strict(format_days(days)) == days


@pytest.mark.parametrize("a, b, shared", [
    ("T", "Th", set()),
    ("Tu", "Th", set()),
    ("R", "Th", {"Th"}),       # UW's letter for Thursday is the same day
    ("TH", "Th", {"Th"}),      # and so is UW's day code in capitals
    ("TR", "TTh", {"T", "Th"}),
    ("Sa", "Su", set()),
    ("S", "Su", set()),
    ("U", "Su", {"Su"}),
    ("MoWeFr", "MWF", {"M", "W", "F"}),
])
def test_the_same_day_in_any_stored_form_is_the_same_day(a, b, shared):
    assert parse_day_pattern(a) & parse_day_pattern(b) == frozenset(shared)


@pytest.mark.parametrize("pattern, days", [
    ("MoTuWeThFrSaSu", set(DAY_ORDER)),   # Quest's two-letter form
    ("TuTh", {"T", "Th"}), ("Sa", {"S"}), ("Su", {"Su"}),
    ("MTWRFSU", set(DAY_ORDER)),          # UW's letters: R is Thursday, U is Sunday
    ("TH", {"Th"}),
    ("Mo We,Fr", {"M", "W", "F"}), ("Tu/Th", {"T", "Th"}), ("M;W.F", {"M", "W", "F"}), ("M\tW", {"M", "W"}),
])
def test_every_stored_form_reads_as_exactly_its_days(pattern, days):
    """An exact reading, not a shared day: a form read as no days would still share none above."""
    assert parse_day_pattern(pattern) == frozenset(days)
    assert parse_day_pattern_strict(pattern) == frozenset(days)


@pytest.mark.parametrize("pattern", ["WK6", "TBA", "Thursdays", "M-F", "mwf"])
def test_the_strict_reader_refuses_what_the_lenient_reader_treats_as_no_days(pattern, caplog, monkeypatch):
    monkeypatch.setattr(days_module, "_unreadable_seen", set())
    with pytest.raises(UnreadableDayPattern):
        parse_day_pattern_strict(pattern)
    with caplog.at_level(logging.WARNING, logger="coursematch.domain.days"):
        assert parse_day_pattern(pattern) == frozenset()


@pytest.mark.parametrize("pattern", ["MWF\n", " MWF", "MWF\r\n", "\tM W F "])
def test_both_readers_ignore_any_whitespace_around_a_pattern(pattern):
    """Not only the separators: a newline or a non-breaking space around a pattern is not a part that
    names no day, so the lenient reader does not read it as no days."""
    assert parse_day_pattern(pattern) == frozenset({"M", "W", "F"})
    assert parse_day_pattern_strict(pattern) == frozenset({"M", "W", "F"})


@pytest.mark.parametrize("pattern", [None, "", "  "])
def test_no_pattern_is_no_days_for_both_readers(pattern):
    assert parse_day_pattern(pattern) == frozenset()
    assert parse_day_pattern_strict(pattern) == frozenset()
