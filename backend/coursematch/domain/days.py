"""Day patterns: one parser for every form the database holds, one way to write them.

Sections written by the current sync use the canonical tokens M T W Th F S Su,
Monday first ("TTh", "MWF"). Older rows, and the copies saved in users'
schedules, also hold Quest's two-letter form (MoWe, TuTh, Fr, Sa) and UW's raw
letters (R for Thursday, U for Sunday).

Never compare two patterns letter by letter: "T" and "Th" share a "T", so a
Tuesday class and a Thursday class looked like the same day.
"""

from __future__ import annotations

import logging
from collections.abc import Iterable

log = logging.getLogger(__name__)

# Canonical tokens, Monday first.
DAY_ORDER = ("M", "T", "W", "Th", "F", "S", "Su")

# Two-letter forms are tried before single letters, so "Th" is Thursday and
# "Tu" is Tuesday, not Tuesday followed by something else.
_TWO_LETTER = {
    "Mo": "M", "Tu": "T", "We": "W", "Th": "Th", "TH": "Th",
    "Fr": "F", "Sa": "S", "Su": "Su",
}
_ONE_LETTER = {"M": "M", "T": "T", "W": "W", "R": "Th", "F": "F", "S": "S", "U": "Su"}
_SEPARATORS = frozenset(" ,/;.\t")

# Postgres regular expressions that find one day inside a stored pattern such as
# "MTWThF" or "MoTuWe". Tuesday must not match the T of "Th", nor Saturday the
# S of "Su", nor Wednesday the W of a label such as "WK6" (old rows hold a few).
_TOKEN_REGEX = {"M": "M", "T": "T(?!h)", "W": "W(?!K)", "Th": "Th", "F": "F", "S": "S(?!u)", "Su": "Su"}

# Values known to mean "no set days". Anything else that cannot be read is
# logged once, so a new format shows up in the logs instead of silently
# naming no days.
_NO_DAYS_MARKERS = frozenset({"TBA"})
_unreadable_seen: set[str] = set()


class UnreadableDayPattern(ValueError):
    """A day pattern with a part that is not a day."""


def _read(text: str) -> frozenset[str]:
    days: set[str] = set()
    i = 0
    while i < len(text):
        pair = text[i:i + 2]
        if pair in _TWO_LETTER:
            days.add(_TWO_LETTER[pair])
            i += 2
        elif text[i] in _ONE_LETTER:
            days.add(_ONE_LETTER[text[i]])
            i += 1
        elif text[i] in _SEPARATORS:
            i += 1
        else:
            raise UnreadableDayPattern(f"day pattern {text!r} is not in a known form")
    return frozenset(days)


def parse_day_pattern(pattern: str | None) -> frozenset[str]:
    """The days in `pattern`, as canonical tokens.

    Empty when there is no pattern, and also when any part of it is not a day
    (for example "TBA"): a pattern that cannot be read names no days, rather
    than the days its letters happen to spell.
    """
    if not pattern:
        return frozenset()
    text = pattern.strip()
    try:
        return _read(text)
    except UnreadableDayPattern:
        _note_unreadable(text)
        return frozenset()


def parse_day_pattern_strict(pattern: str | None) -> frozenset[str]:
    """Like parse_day_pattern, but raises UnreadableDayPattern on a part that is not a day.

    For input that must name days, such as UW's day code: there an unreadable
    value is a parse failure to count, not a class with no days.
    """
    if not pattern:
        return frozenset()
    return _read(pattern.strip())


def _note_unreadable(text: str) -> None:
    if text.upper() in _NO_DAYS_MARKERS or text in _unreadable_seen or len(_unreadable_seen) >= 100:
        return
    _unreadable_seen.add(text)
    log.warning("Day pattern %r is not in a known form; treating it as no days.", text)


def in_week_order(days: frozenset[str]) -> list[str]:
    """Canonical tokens sorted Monday first."""
    return [day for day in DAY_ORDER if day in days]


def format_days(days: Iterable[str]) -> str:
    """The canonical pattern for a set of days: {"Th", "T"} -> "TTh". No days -> ""."""
    tokens = frozenset(days)
    unknown = tokens.difference(DAY_ORDER)
    if unknown:
        raise ValueError(f"not canonical day tokens: {sorted(unknown)}")
    return "".join(in_week_order(tokens))


def day_token_regexes(days: frozenset[str]) -> list[str]:
    """One Postgres regex per day, for `time_days ~ :pattern` on canonical rows."""
    return [_TOKEN_REGEX[day] for day in in_week_order(days)]
