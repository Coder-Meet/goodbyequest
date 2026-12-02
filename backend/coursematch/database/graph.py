"""Course requirements: the text parsed into groups, the nightly rebuild of course_graph, and the path tool's reads.

Where the text comes from. UW's catalogue gives each course one sentence,
"Prereq: CS 240 or 240E; One of CS 245, 245E, SE 212. Antireq: CS 231", which
the catalogue sync stores whole in courses.prereqs_text. A course without it
falls back to UWFlow's three fields (course_ratings.prereqs, coreqs, antireqs).
`requirement_source` makes that choice, for the rebuild and for every read, so
the sentence shown next to the groups is the one they were parsed from.

How a requirement is stored. A prerequisite or corequisite is a list of groups,
all of which must be met. Each group is rows of course_graph sharing a
group_id (numbered from 1 per course and kind, in the order of the text):

  logic_type  min_required  meaning
  AND         1             the one course listed is required
  OR          1             one of the courses listed
  MIN         n             at least n of the courses listed
  OR          0             the text also allows something that is not a
                            listed course ("MATH 103 or 4U Calculus"), so no
                            listed course is strictly required

Antirequisites are not groups: one row per course, with logic_type,
min_required and group_id NULL. Only codes found in `courses` become edges, so
"FALL 201" or a retired course never does; one offered as an alternative
makes its group OR 0.

When the text is ambiguous the parser takes the weaker reading: a stated
alternative is never turned into a requirement. That was the old graph's
failure: "CS 240 or 240E; one of CS 245, 245E, SE 212" became ten hard
prerequisites of CS 341 (B-24). The one exception is UW's own convention for
a comma list across subjects, "CO 342, MATH 235 or 245": CO 342 and one of
the others (see `_Parser`).

The rebuild also writes courses.antireqs_text, antireqs_courses and
coreqs_text, the parts the schedule warnings read (B-35), and replaces them on
every run. prereqs_text, the catalogue's whole sentence, is its input and is
never changed here. coreqs_text is written only where the schedule warnings
read it exactly (see `_warned_coreqs_text`).
"""

import enum
import logging
import re
from collections import Counter
from collections.abc import Iterable, Iterator, Sequence
from collections.abc import Set as AbstractSet
from dataclasses import dataclass
from itertools import product
from typing import Literal, NamedTuple

from sqlalchemy import text
from sqlalchemy.engine import Connection

from coursematch.database import connection
from coursematch.ops.job_runs import job_run

log = logging.getLogger(__name__)

Kind = Literal["prereq", "coreq", "antireq"]
Source = Literal["opendata", "uwflow"]
Logic = Literal["AND", "OR", "MIN"]


# ── Requirement text into segments ─────────────────────────────────
@dataclass(frozen=True)
class Segment:
    """The text after one "Prereq:", "Coreq:" or "Antireq:" marker."""

    kind: Kind
    text: str
    # True when the marker follows "or" ("ME 250 or Coreq: MTE 309"): the
    # segment is another way to meet the requirement before it, not an extra one.
    alternative: bool = False


# "Prereq/coreq:" and "Pre/Co-req:" (taken before or with the course) count as
# corequisites; "Pereq:" is a typo in UW's data.
_MARKER = re.compile(
    r"\b(?P<marker>(?:pre(?:-?req(?:uisite)?s?)?\s*/\s*)?(?:pre|pe|co|anti)-?req(?:uisite)?s?)\s*:",
    re.IGNORECASE,
)
_ENDS_WITH_OR = re.compile(r"\bor\W*$", re.IGNORECASE)


def _marker_kind(marker: str) -> Kind:
    word = marker.lower()
    if "/" in word or word.startswith("co"):
        return "coreq"
    return "antireq" if word.startswith("anti") else "prereq"


def _clean(segment_text: str) -> str:
    return segment_text.strip().rstrip(";,.").strip()


def split_requirements(description: str | None) -> list[Segment]:
    """The segments of UW's requirement sentence; text before any marker is a prerequisite."""
    if not description:
        return []
    segments: list[Segment] = []
    kind: Kind = "prereq"
    alternative = False
    start = 0
    for match in _MARKER.finditer(description):
        before = description[start:match.start()]
        if _clean(before):
            segments.append(Segment(kind, _clean(before), alternative))
        kind = _marker_kind(match["marker"])
        alternative = bool(_ENDS_WITH_OR.search(before))
        start = match.end()
    if _clean(description[start:]):
        segments.append(Segment(kind, _clean(description[start:]), alternative))
    return segments


# ── Segment text into tokens ───────────────────────────────────────
class _T(enum.Enum):
    LPAREN = enum.auto()
    RPAREN = enum.auto()
    SEMI = enum.auto()
    STOP = enum.auto()
    COMMA = enum.auto()
    SLASH = enum.auto()
    OR = enum.auto()
    AND = enum.auto()
    QUANT = enum.auto()
    COURSE = enum.auto()
    NUMBER = enum.auto()
    WORD = enum.auto()


@dataclass(frozen=True)
class _Token:
    type: _T
    text: str = ""
    subjects: tuple[str, ...] = ()  # COURSE: "GEOG/PLAN 387" is GEOG 387 or PLAN 387
    count: int = 0  # QUANT: how many of the list are needed

    @property
    def codes(self) -> tuple[str, ...]:
        return tuple(f"{subject} {self.text}" for subject in self.subjects)


_COUNTS = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 5}
# Subjects are capitals only, so "Fall 2016" and "Level at least 3B" are words;
# UWFlow writes codes without the space ("CS240E"), and UW sometimes with two.
_LEXEME = re.compile(
    r"""
    (?P<quant>(?i:\b(?:at\s+least\s+)?(?P<n>one|two|three|four|five|[1-5])\s+of\b(?:\s+the\s+following)?:?))
  | (?P<course>\b(?P<subjects>[A-Z]{2,8}(?:/[A-Z]{2,8})*)\s{0,2}(?P<number>[0-9]{3,4}[A-Z]{0,2})(?![A-Za-z0-9]))
  | (?P<bare>(?<![\w.%-])[0-9]{3}[A-Z]{0,2}(?![\w%-]))
  | (?P<lparen>[(\[])
  | (?P<rparen>[)\]])
  | (?P<semi>;)
  | (?P<stop>\.(?=\s|$))
  | (?P<comma>,)
  | (?P<slash>/)
  | (?P<or>(?i:\bor\b))
  | (?P<and>(?i:\band\b)|&)
  | (?P<word>[^\s()\[\];,/&.]+|\.)
  | (?P<space>\s+)
    """,
    re.VERBOSE,
)
_SIMPLE = {
    "lparen": _T.LPAREN, "rparen": _T.RPAREN, "semi": _T.SEMI, "stop": _T.STOP,
    "comma": _T.COMMA, "slash": _T.SLASH, "or": _T.OR, "and": _T.AND,
}
_CONNECTORS = frozenset({_T.COMMA, _T.SLASH, _T.OR, _T.AND})


def _tokens(segment_text: str) -> list[_Token]:
    tokens: list[_Token] = []
    for match in _LEXEME.finditer(segment_text):
        kind = match.lastgroup
        if kind == "quant":
            count = match["n"].lower()
            tokens.append(_Token(_T.QUANT, count=_COUNTS.get(count) or int(count)))
        elif kind == "course":
            tokens.append(_Token(_T.COURSE, match["number"], subjects=tuple(match["subjects"].split("/"))))
        elif kind == "bare":
            tokens.append(_Token(_T.NUMBER, match["bare"]))
        elif kind == "word":
            tokens.append(_Token(_T.WORD, match["word"]))
        elif kind in _SIMPLE:
            tokens.append(_Token(_SIMPLE[kind]))
    return _attach_numbers(tokens)


def _attach_numbers(tokens: list[_Token]) -> list[_Token]:
    """Give a bare number the subject of the course just before it: "CS 245, 245E" names CS 245E.

    Only across connectors (",", "/", "or", "and"), so "completion of 120
    units" stays words.
    """
    attached: list[_Token] = []
    previous: _Token | None = None
    for token in tokens:
        if token.type is _T.NUMBER:
            token = (_Token(_T.COURSE, token.text, subjects=previous.subjects) if previous is not None
                     else _Token(_T.WORD, token.text))
        attached.append(token)
        if token.type is _T.COURSE:
            previous = token
        elif token.type not in _CONNECTORS:
            previous = None
    return attached


# ── Tokens into an expression ──────────────────────────────────────
@dataclass(frozen=True)
class _Course:
    code: str


@dataclass(frozen=True)
class _Condition:
    """Something that is not a course: a level, a program, a grade average, permission."""


@dataclass(frozen=True)
class _All:
    parts: tuple["_Expr", ...]


@dataclass(frozen=True)
class _Any:
    parts: tuple["_Expr", ...]


@dataclass(frozen=True)
class _AtLeast:
    count: int
    parts: tuple["_Expr", ...]


_Expr = _Course | _Condition | _All | _Any | _AtLeast
_CONDITION = _Condition()


def _all(parts: Iterable["_Expr | None"]) -> "_Expr | None":
    """Parts that must all hold. A missing part ("; and Level ...") adds nothing."""
    present = tuple(part for part in parts if part is not None)
    if not present:
        return None
    return present[0] if len(present) == 1 else _All(present)


def _any(parts: Sequence["_Expr | None"]) -> "_Expr":
    """Alternatives. A missing one ("ME 250 or" before "Coreq:") is a way this text does not show."""
    present = tuple(_CONDITION if part is None else part for part in parts)
    return present[0] if len(present) == 1 else _Any(present)


class _Parser:
    """Precedence, loosest first: sentences, ";", ",", "or" and "/", "and".

    UW writes "MATH 135 or 145, MATH 106 or 136" for two groups, so "or" binds
    tighter than ","; a list closed by ", or" ("A, B, or C") is one choice.
    So is one subject's list of codes with "or" only before the last
    ("CS 116, 136 or 146"), which could also mean CS 116 and one of the
    others; across subjects ("CO 342, MATH 235 or 245") UW means the latter.
    """

    def __init__(self, tokens: list[_Token]):
        self._tokens = tokens
        self._at = 0

    def parse(self) -> "_Expr | None":
        return self._sequence(closing=False)

    def _sequence(self, *, closing: bool) -> "_Expr | None":
        """Segments to the end, or (closing) to the next unmatched ")", which is consumed.

        A segment stops early at a stray ")" or at "one of" straight after a
        course ("CS 135 One of ..."); every other token starts a segment, so
        the loop always moves on.
        """
        parts = []
        while self._at < len(self._tokens):
            if self._take(_T.RPAREN):
                if closing:
                    break
                continue
            parts.append(self._segment())
        return _all(parts)

    def _peek(self) -> _T | None:
        return self._tokens[self._at].type if self._at < len(self._tokens) else None

    def _take(self, *types: _T) -> _Token | None:
        if self._peek() in types:
            self._at += 1
            return self._tokens[self._at - 1]
        return None

    def _segment(self) -> "_Expr | None":
        parts = [self._sentence()]
        while self._take(_T.STOP):
            parts.append(self._sentence())
        return _all(parts)

    def _sentence(self) -> "_Expr | None":
        parts = [self._clause()]
        while self._take(_T.SEMI):
            parts.append(self._clause())
        return _all(parts)

    def _clause(self) -> "_Expr | None":
        parts: list[_Expr | None] = []
        said_or: list[bool] = []
        plain = True  # nothing but course codes, "or" and "/"
        closed_by_or = joined_by_and = False
        while True:
            start = self._at
            part, part_said_or = self._disjunction()
            parts.append(part)
            said_or.append(part_said_or)
            plain = plain and all(token.type in _PLAIN_LIST for token in self._tokens[start:self._at])
            if not self._take(_T.COMMA):
                break
            if self._take(_T.OR):
                closed_by_or = True
            elif self._take(_T.AND):
                joined_by_and = True
        if closed_by_or:
            return _any(parts)
        if plain and not joined_by_and and _one_subjects_choice(parts, said_or):
            return _any([part for part in parts if part is not None])
        return _all(parts)

    def _disjunction(self) -> "tuple[_Expr | None, bool]":
        """The alternatives, and whether an "or" joined them (a "/" alone joins cross-listed codes)."""
        parts = [self._conjunction()]
        said_or = False
        while connector := self._take(_T.OR, _T.SLASH):
            said_or = said_or or connector.type is _T.OR
            parts.append(self._conjunction())
        return (parts[0] if len(parts) == 1 else _any(parts)), said_or

    def _conjunction(self) -> "_Expr | None":
        parts = [self._unit()]
        while self._take(_T.AND):
            parts.append(self._unit())
        return _all(parts)

    def _unit(self) -> "_Expr | None":
        quantifier = self._take(_T.QUANT)
        if quantifier is None:
            return self._item()
        # "One of CS 245, 245E, SE 212": the list runs to "and", ";", "." or ")".
        parts = [self._item()]
        while True:
            if self._take(_T.COMMA):
                self._take(_T.OR, _T.AND)
            elif not self._take(_T.OR, _T.SLASH):
                break
            parts.append(self._item())
        if quantifier.count == 1:
            return _any(parts)
        return _AtLeast(quantifier.count, tuple(_CONDITION if part is None else part for part in parts))

    def _item(self) -> "_Expr | None":
        """Courses, bracketed groups and words with no operator between them.

        Words qualify a course ("with a grade of at least 70%") and are
        dropped; words alone are a condition. A bracket holding no course
        qualifies too, unless it opens with "or" ("(or equivalent)"), which
        offers another way. "only" next to a course ("KIN 104L (for
        Kinesiology Majors only)") also offers another way: students it does
        not name need not take the course. Two courses with no operator
        between them are taken as alternatives.
        """
        parts: list[_Expr] = []
        words = other_way = False
        while True:
            token = self._take(_T.COURSE, _T.WORD, _T.LPAREN)
            if token is None:
                break
            if token.type is _T.COURSE:
                parts.append(_any([_Course(code) for code in token.codes]))
            elif token.type is _T.WORD:
                words = True
                other_way = other_way or _limits_who(token)
            else:
                start = self._at
                opens_with_or = self._peek() is _T.OR
                inner = self._sequence(closing=True)
                if inner is not None and _codes(inner):
                    parts.append(inner)
                elif opens_with_or or any(_limits_who(word) for word in self._tokens[start:self._at]):
                    other_way = True
                else:
                    words = True
        if other_way:
            parts.append(_CONDITION)
        if parts:
            return _any(parts)
        return _CONDITION if words else None


def _limits_who(token: _Token) -> bool:
    """ "only" next to a course ("CHEM 262L (for Chemical Engineering students only)"): other students need not take it."""
    return token.type is _T.WORD and token.text.lower() == "only"


_PLAIN_LIST = frozenset({_T.COURSE, _T.OR, _T.SLASH})


def _one_subjects_choice(parts: "Sequence[_Expr | None]", said_or: Sequence[bool]) -> bool:
    """ "CS 116, 136 or 146": one subject's courses, with "or" only in the last item.

    An empty item, anywhere in the list ("CS 116, , 136 or 146", "CS 116,
    136 or 146,"), is a slip of the pen, not another way, so it is skipped.
    """
    items = [(part, part_said_or) for part, part_said_or in zip(parts, said_or) if part is not None]
    if not items or not items[-1][1] or any(part_said_or for _, part_said_or in items[:-1]):
        return False
    return len({code.split(" ")[0] for part, _ in items for code in _codes(part)}) == 1


def _codes(expr: "_Expr") -> list[str]:
    if isinstance(expr, _Course):
        return [expr.code]
    if isinstance(expr, _Condition):
        return []
    return [code for part in expr.parts for code in _codes(part)]


def _has_condition(expr: "_Expr") -> bool:
    if isinstance(expr, _Condition):
        return True
    if isinstance(expr, _Course):
        return False
    return any(_has_condition(part) for part in expr.parts)


# ── Expression into needs (a conjunction of choices) ───────────────
@dataclass(frozen=True)
class Need:
    """At least `count` of `courses`, or, when `other_ways`, something the text names that is not one of them."""

    count: int
    courses: tuple[str, ...]
    other_ways: bool


# "(A and B) or (C and D)" expands to one need per pair. Beyond this many, the
# alternatives become one choice among all their courses: weaker, never stronger.
_MAX_EXPANSION = 64


def _needs(expr: "_Expr") -> list[Need]:
    if isinstance(expr, _Course):
        return [Need(1, (expr.code,), False)]
    if isinstance(expr, _Condition):
        return [Need(1, (), True)]
    if isinstance(expr, _All):
        return [need for part in expr.parts for need in _needs(part)]
    if isinstance(expr, _AtLeast) and expr.count > 1:
        return [Need(expr.count, _unique(_codes(expr)), _has_condition(expr))]
    return _either([_needs(part) for part in expr.parts])


def _either(alternatives: list[list[Need]]) -> list[Need]:
    """Needs met by meeting any one of the alternatives' lists of needs."""
    size = 1
    for needs in alternatives:
        size *= len(needs)
    if size > _MAX_EXPANSION:
        everything = [need for needs in alternatives for need in needs]
        return [Need(1, _unique(code for need in everything for code in need.courses),
                     any(need.other_ways for need in everything))]
    return [
        Need(1, _unique(code for need in combination for code in need.courses),
             any(need.other_ways for need in combination))
        for combination in product(*alternatives)
    ]


def _unique(codes: Iterable[str]) -> tuple[str, ...]:
    return tuple(dict.fromkeys(codes))


# ── Needs into validated groups ────────────────────────────────────
class Group(NamedTuple):
    """One group of course_graph rows (see the module docstring)."""

    courses: tuple[str, ...]
    logic: Logic
    min_required: int


def _group(need: Need) -> list[Group]:
    if need.other_ways:
        return [Group(need.courses, "OR", 0)]
    if need.count >= len(need.courses):  # "two of" two courses: both
        return [Group((code,), "AND", 1) for code in need.courses]
    if need.count > 1:
        return [Group(need.courses, "MIN", need.count)]
    return [Group(need.courses, "OR" if len(need.courses) > 1 else "AND", 1)]


def _validated(need: Need, known: AbstractSet[str], course_id: str) -> Need | None:
    """`need` with only real courses; a code dropped from a choice leaves another way open."""
    courses = tuple(code for code in need.courses if code in known and code != course_id)
    if not courses:
        return None
    return Need(need.count, courses, need.other_ways or len(courses) < len(need.courses))


def _implies(stronger: Need, weaker: Need) -> bool:
    return (stronger.count == weaker.count == 1 and not stronger.other_ways
            and set(stronger.courses) <= set(weaker.courses))


def requirement_groups(segments: Iterable[Segment], course_id: str, known: AbstractSet[str]) -> list[Group]:
    """The groups of a prerequisite or corequisite: every group must be met."""
    needs: list[Need] = []
    for segment in segments:
        expr = _Parser(_tokens(segment.text)).parse()
        for need in _needs(expr) if expr is not None else []:
            checked = _validated(need, known, course_id)
            if checked is not None:
                needs.append(Need(checked.count, checked.courses, True) if segment.alternative else checked)
    distinct: dict[tuple[int, frozenset[str], bool], Need] = {}
    for need in needs:
        distinct.setdefault((need.count, frozenset(need.courses), need.other_ways), need)
    needs = list(distinct.values())
    kept = [need for need in needs
            if not any(other is not need and _implies(other, need) for other in needs)]
    return [group for need in kept for group in _group(need)]


def antirequisites(segments: Iterable[Segment], course_id: str, known: AbstractSet[str]) -> tuple[str, ...]:
    """Every real course an antirequisite segment names: each one excludes `course_id`."""
    codes = (code for segment in segments for token in _tokens(segment.text)
             if token.type is _T.COURSE for code in token.codes)
    return _unique(code for code in codes if code in known and code != course_id)


# ── One course's requirements ──────────────────────────────────────
class UWFlowRequirements(NamedTuple):
    prereqs: str | None
    coreqs: str | None
    antireqs: str | None


def requirement_source(opendata: str | None, uwflow: UWFlowRequirements) -> tuple[Source | None, list[Segment]]:
    """UW's sentence where the catalogue has one, UWFlow's fields otherwise."""
    if opendata and opendata.strip():
        return "opendata", split_requirements(opendata)
    segments = [Segment(kind, _clean(value)) for kind, value in zip(("prereq", "coreq", "antireq"), uwflow, strict=True)
                if value and _clean(value)]
    return ("uwflow", segments) if segments else (None, [])


class Edge(NamedTuple):
    source: str
    target: str
    kind: Kind
    logic: Logic | None
    min_required: int | None
    group_id: int | None


@dataclass(frozen=True)
class CourseRequirements:
    course_id: str
    source: Source | None
    groups: dict[Kind, list[Group]]
    excluded_by: tuple[str, ...]
    antireqs_text: str | None
    coreqs_text: str | None

    def edges(self) -> Iterator[Edge]:
        for kind, groups in self.groups.items():
            for group_id, group in enumerate(groups, start=1):
                for code in group.courses:
                    yield Edge(code, self.course_id, kind, group.logic, group.min_required, group_id)
        for code in self.excluded_by:
            yield Edge(code, self.course_id, "antireq", None, None, None)

    @property
    def antireqs_courses(self) -> str | None:
        return ", ".join(self.excluded_by) or None


def course_requirements(course_id: str, opendata: str | None, uwflow: UWFlowRequirements,
                        known: AbstractSet[str]) -> CourseRequirements:
    source, segments = requirement_source(opendata, uwflow)
    by_kind: dict[Kind, list[Segment]] = {"prereq": [], "coreq": [], "antireq": []}
    for segment in segments:
        by_kind[segment.kind].append(segment)
    coreq_groups = requirement_groups(by_kind["coreq"], course_id, known)
    return CourseRequirements(
        course_id=course_id,
        source=source,
        groups={"prereq": requirement_groups(by_kind["prereq"], course_id, known), "coreq": coreq_groups},
        excluded_by=antirequisites(by_kind["antireq"], course_id, known),
        antireqs_text=_readable_antireqs_text(by_kind["antireq"]),
        coreqs_text=_warned_coreqs_text(by_kind["coreq"], coreq_groups, course_id),
    )


def _joined(segments: Iterable[Segment]) -> str | None:
    return "; ".join(segment.text for segment in segments) or None


# "Antireq: 37" (a UWFlow field) names nothing a student could read.
_HAS_LETTER = re.compile(r"[A-Za-z]")


def _readable_antireqs_text(segments: Iterable[Segment]) -> str | None:
    return _joined(segment for segment in segments if _HAS_LETTER.search(segment.text))


# How the schedule warnings (coursematch/api/schedules.py, _detect_warnings)
# read courses.coreqs_text: every code this finds that is not on the schedule
# is reported as a missing corequisite. It reads "STAT 206 or 231" as STAT 206
# alone and "ACTSC 391" as "CTSC 391".
_WARNING_CODE = re.compile(r"([A-Z]{2,4})\s*(\d{3}[A-Z]?)")
# A list of courses, every one required: "MATH 600, 692", "CHEM 254 and CHEM 257".
_REQUIRED_LIST = frozenset({_T.COURSE, _T.COMMA, _T.AND, _T.SEMI, _T.STOP})


def _warned_coreqs_text(segments: Iterable[Segment], groups: Sequence[Group], course_id: str) -> str | None:
    """The corequisite text, only when it binds every student who takes the course and the warnings read it exactly.

    That is: the text is a list of courses and nothing else, and every code
    the warnings find in it, other than the course itself, is a strictly
    required corequisite. Otherwise None, because the warnings know nothing
    about the student: a word ("KIN 104L (for Kinesiology Majors only)"), a
    choice ("STAT 206 or 231"), an alternative segment ("ME 250 or Coreq:
    MTE 309") or a five-letter subject would warn a student who has met the
    requirement, and a bare number ("475") names nothing. The text itself is
    not lost: the catalogue's sentence stays in prereqs_text, UWFlow's in
    course_ratings.coreqs.
    """
    # An alternative segment binds no one, so it is left out of the text rather
    # than left in to fail the check below: a strictly required segment beside
    # it ("(ME 250 or Coreq: MTE 309. Coreq: CS 135") is still written.
    corequisite_text = _joined(segment for segment in segments if not segment.alternative)
    if corequisite_text is None or any(token.type not in _REQUIRED_LIST for token in _tokens(corequisite_text)):
        return None
    required = {group.courses[0] for group in groups if group.logic == "AND"}
    warned = {f"{subject} {number}" for subject, number in _WARNING_CODE.findall(corequisite_text)} - {course_id}
    return corequisite_text if warned and warned <= required else None


# ── The nightly rebuild ────────────────────────────────────────────
class GraphRebuildRefused(RuntimeError):
    """The rebuild would have replaced the graph with something implausibly small; nothing was written."""


@dataclass(frozen=True)
class GraphRebuild:
    courses: int
    edges: int
    courses_updated: int
    sources: dict[str, int]


# A rebuild that finds fewer than this share of the edges it replaces is a
# broken parser or a catalogue that lost its text, not a smaller catalogue.
MIN_KEPT_SHARE = 0.5

_READ_SOURCES = text("""
    SELECT c.course_id, c.prereqs_text, c.antireqs_text, c.antireqs_courses, c.coreqs_text,
           cr.prereqs AS uwflow_prereqs, cr.coreqs AS uwflow_coreqs, cr.antireqs AS uwflow_antireqs
    FROM courses c
    LEFT JOIN course_ratings cr ON cr.course_id = c.course_id
    ORDER BY c.course_id
""")
_INSERT_EDGES = text("""
    INSERT INTO course_graph (source_course_id, target_course_id, relationship_type, logic_type, min_required, group_id)
    SELECT * FROM unnest(CAST(:sources AS varchar[]), CAST(:targets AS varchar[]), CAST(:kinds AS varchar[]),
                         CAST(:logic AS varchar[]), CAST(:mins AS integer[]), CAST(:groups AS integer[]))
    ON CONFLICT (source_course_id, target_course_id, relationship_type, group_id) DO NOTHING
""")
_UPDATE_COLUMNS = text("""
    UPDATE courses AS c
    SET antireqs_text = v.antireqs_text, antireqs_courses = v.antireqs_courses, coreqs_text = v.coreqs_text
    FROM unnest(CAST(:ids AS text[]), CAST(:antireqs_text AS text[]), CAST(:antireqs_courses AS text[]),
                CAST(:coreqs_text AS text[])) AS v(course_id, antireqs_text, antireqs_courses, coreqs_text)
    WHERE c.course_id = v.course_id
""")


def rebuild_course_graph(conn: Connection, *, min_kept_share: float = MIN_KEPT_SHARE) -> GraphRebuild:
    """Replace every edge, and the split requirement columns, from the current text. Runs in `conn`'s transaction.

    Readers keep seeing the old graph until the transaction commits. The lock
    lets them read and makes a second rebuild wait for this one.
    """
    conn.execute(text("LOCK TABLE course_graph IN SHARE ROW EXCLUSIVE MODE"))
    rows = conn.execute(_READ_SOURCES).all()
    known = frozenset(row.course_id for row in rows)
    edges: list[Edge] = []
    changed: list[tuple[str, str | None, str | None, str | None]] = []
    sources: Counter[str] = Counter()
    for row in rows:
        requirements = course_requirements(
            row.course_id, row.prereqs_text,
            UWFlowRequirements(row.uwflow_prereqs, row.uwflow_coreqs, row.uwflow_antireqs), known,
        )
        sources[requirements.source or "none"] += 1
        edges.extend(requirements.edges())
        columns = (requirements.antireqs_text, requirements.antireqs_courses, requirements.coreqs_text)
        if columns != (row.antireqs_text, row.antireqs_courses, row.coreqs_text):
            changed.append((row.course_id, *columns))

    current = conn.execute(text("SELECT count(*) FROM course_graph")).scalar_one()
    if not edges or len(edges) < current * min_kept_share:
        raise GraphRebuildRefused(
            f"the requirement text of {len(rows)} courses gave {len(edges)} edges, against {current} "
            "in the graph now; the graph was left as it was"
        )
    conn.execute(text("DELETE FROM course_graph"))
    written = conn.execute(_INSERT_EDGES, {
        "sources": [edge.source for edge in edges], "targets": [edge.target for edge in edges],
        "kinds": [edge.kind for edge in edges], "logic": [edge.logic for edge in edges],
        "mins": [edge.min_required for edge in edges], "groups": [edge.group_id for edge in edges],
    }).rowcount
    if changed:
        ids, antireqs_text, antireqs_courses, coreqs_text = (list(column) for column in zip(*changed, strict=True))
        conn.execute(_UPDATE_COLUMNS, {"ids": ids, "antireqs_text": antireqs_text,
                                       "antireqs_courses": antireqs_courses, "coreqs_text": coreqs_text})
    return GraphRebuild(courses=len(rows), edges=written, courses_updated=len(changed), sources=dict(sources))


def populate_course_graph(*, min_kept_share: float = MIN_KEPT_SHARE) -> GraphRebuild:
    """The `course-graph` job: rebuild in one transaction, recorded in job_runs (rows = edges written)."""
    with job_run("course-graph") as run:
        with connection.engine.begin() as conn:
            result = rebuild_course_graph(conn, min_kept_share=min_kept_share)
        run.rows = result.edges
    log.info("Course graph rebuilt: %d edges from %d courses (%s); split columns changed on %d courses",
             result.edges, result.courses, result.sources, result.courses_updated)
    return result


# ── Search vectors ─────────────────────────────────────────────────
# Must match what the search routes and tools query: one vector per course.
_SEARCH_DOCUMENT = (
    "to_tsvector('english', coalesce(course_id, '') || ' ' || coalesce(title, '') || ' ' || coalesce(description, ''))"
)


def refresh_search_vectors(conn: Connection) -> int:
    """Recompute every search vector that no longer matches its course's text; returns how many changed.

    The catalogue sync rewrites titles and descriptions every night; filling
    only empty vectors left a third of them describing old text (B-24).
    """
    return conn.execute(text(
        f"UPDATE courses SET search_vector = {_SEARCH_DOCUMENT} "
        f"WHERE search_vector IS DISTINCT FROM {_SEARCH_DOCUMENT}"
    )).rowcount


def populate_search_vectors() -> int:
    """The `search-vectors` job, recorded in job_runs (rows = vectors refreshed; zero is a normal night)."""
    with job_run("search-vectors") as run:
        with connection.engine.begin() as conn:
            refreshed = refresh_search_vectors(conn)
        run.rows = refreshed
    log.info("Search vectors refreshed: %d", refreshed)
    return refreshed


# ── Reads for the chat's prerequisite tool ─────────────────────────
@dataclass(frozen=True)
class StoredGroup:
    kind: Kind
    group_id: int | None
    logic: Logic | None
    min_required: int | None
    courses: tuple[str, ...]


_SOURCE_NAMES: dict[Source, str] = {"opendata": "UW course catalogue", "uwflow": "UWFlow"}
_KIND_TITLES: dict[Kind, str] = {"prereq": "Prerequisites", "coreq": "Corequisites", "antireq": "Antirequisites"}
MAX_PATH_DEPTH = 6
MAX_PATH_COURSES = 30
MAX_UNLOCKED_DEPTH = 3


def _stored_groups(conn: Connection, course_ids: Sequence[str]) -> dict[str, list[StoredGroup]]:
    rows = conn.execute(text("""
        SELECT target_course_id, relationship_type, group_id, logic_type, min_required,
               array_agg(source_course_id ORDER BY id) AS courses
        FROM course_graph
        WHERE target_course_id = ANY(CAST(:ids AS varchar[]))
        GROUP BY target_course_id, relationship_type, group_id, logic_type, min_required
        ORDER BY target_course_id, relationship_type, group_id
    """), {"ids": list(course_ids)}).all()
    groups: dict[str, list[StoredGroup]] = {course_id: [] for course_id in course_ids}
    for row in rows:
        groups[row.target_course_id].append(
            StoredGroup(row.relationship_type, row.group_id, row.logic_type, row.min_required, tuple(row.courses)))
    return groups


def _requirement_sentence(conn: Connection, course_id: str) -> tuple[bool, str | None]:
    """Whether the course exists, and its requirement text labelled with where it comes from."""
    row = conn.execute(text("""
        SELECT c.prereqs_text, cr.prereqs, cr.coreqs, cr.antireqs
        FROM courses c LEFT JOIN course_ratings cr ON cr.course_id = c.course_id
        WHERE c.course_id = :cid
    """), {"cid": course_id}).one_or_none()
    if row is None:
        return False, None
    source, segments = requirement_source(row.prereqs_text, UWFlowRequirements(row.prereqs, row.coreqs, row.antireqs))
    if source is None:
        return True, None
    sentence = row.prereqs_text.strip() if source == "opendata" else " ".join(
        f"{_KIND_TITLES[segment.kind]}: {segment.text}" for segment in segments)
    return True, f'Requirement text ({_SOURCE_NAMES[source]}): "{sentence}"'


def describe_group(group: StoredGroup) -> str:
    """One requirement line: "CS 240", "one of CS 240, CS 240E", "at least 2 of ..."."""
    courses = ", ".join(group.courses)
    if group.min_required == 0:
        return f"{' or '.join(group.courses)}, or another way the requirement text allows"
    if group.logic == "MIN":
        return f"at least {group.min_required} of {courses}"
    return courses if len(group.courses) == 1 else f"one of {courses}"


def _requirement_lines(groups: list[StoredGroup], kind: Kind) -> list[str]:
    return [f"- {describe_group(group)}" for group in groups if group.kind == kind]


def get_prerequisite_tree(course_id: str) -> str:
    """A course's prerequisites, corequisites and antirequisites, with the sentence they were read from."""
    cid = course_id.strip().upper()
    with connection.engine.connect() as conn:
        exists, sentence = _requirement_sentence(conn, cid)
        if not exists:
            return f"{cid} is not in the course catalogue."
        groups = _stored_groups(conn, [cid])[cid]
    parts = [f"## {cid} requirements"]
    if sentence:
        parts.append(sentence)
    for kind in ("prereq", "coreq"):
        lines = _requirement_lines(groups, kind)
        if lines:
            parts.append(f"**{_KIND_TITLES[kind]}** (every line is needed):")
            parts.extend(lines)
    excluded = [code for group in groups if group.kind == "antireq" for code in group.courses]
    if excluded:
        parts.append(f"**Antirequisites** (no credit for both): {', '.join(excluded)}")
    if len(parts) == 1:
        parts.append(f"No requirements are recorded for {cid}.")
    elif not groups:
        parts.append("No course requirements were found in this text.")
    return "\n".join(parts)


def get_prerequisite_path(target_course_id: str) -> str:
    """Every course on the way to `target_course_id`, nearest first, each with its own requirement groups."""
    cid = target_course_id.strip().upper()
    with connection.engine.connect() as conn:
        exists, sentence = _requirement_sentence(conn, cid)
        if not exists:
            return f"{cid} is not in the course catalogue."
        reached = conn.execute(text("""
            WITH RECURSIVE reach(course_id, depth) AS (
                SELECT CAST(:target AS varchar), 0
                UNION
                SELECT g.source_course_id, r.depth + 1
                FROM course_graph g JOIN reach r ON g.target_course_id = r.course_id
                WHERE g.relationship_type = 'prereq' AND r.depth < :max_depth
            )
            SELECT course_id, min(depth) AS depth FROM reach GROUP BY course_id ORDER BY depth, course_id
        """), {"target": cid, "max_depth": MAX_PATH_DEPTH}).all()
        shown = [row.course_id for row in reached[:MAX_PATH_COURSES]]
        groups = _stored_groups(conn, shown)
    parts = [f"## Prerequisite path to {cid}"]
    if sentence:
        parts.append(sentence)
    needing = [course for course in shown if _requirement_lines(groups[course], "prereq")]
    if not needing:
        parts.append(f"No course prerequisites are recorded for {cid}.")
        return "\n".join(parts)
    parts.append('Every line under a course is needed for it; "one of" needs just one of the courses named.')
    for course in needing:
        parts.append(f"**{course}** needs:")
        parts.extend(_requirement_lines(groups[course], "prereq"))
    starting = sorted(course for course in shown if course != cid and course not in needing)
    if starting:
        parts.append(f"No course prerequisites recorded: {', '.join(starting)}")
    if len(reached) > len(shown):
        parts.append(f"(Showing the nearest {len(shown)} of {len(reached)} courses on the path.)")
    return "\n".join(parts)


def get_unlocked_courses(course_id: str) -> str:
    """Courses that name `course_id` in their prerequisites, and the courses after those."""
    cid = course_id.strip().upper()
    with connection.engine.connect() as conn:
        rows = conn.execute(text("""
            WITH RECURSIVE ahead(course_id, depth, needed) AS (
                SELECT g.target_course_id, 1, g.logic_type = 'AND'
                FROM course_graph g
                WHERE g.source_course_id = :source AND g.relationship_type = 'prereq'
                UNION
                SELECT g.target_course_id, a.depth + 1, FALSE
                FROM course_graph g JOIN ahead a ON g.source_course_id = a.course_id
                WHERE g.relationship_type = 'prereq' AND a.depth < :max_depth
            )
            SELECT course_id, min(depth) AS depth, bool_or(needed) AS needed
            FROM ahead WHERE course_id <> :source
            GROUP BY course_id ORDER BY depth, course_id
        """), {"source": cid, "max_depth": MAX_UNLOCKED_DEPTH}).all()
    if not rows:
        return f"No course lists {cid} among its prerequisites."
    parts = [f"## Courses that build on {cid}",
             "Each of these has its own other requirements; taking it opens the way, it is not always enough."]
    direct = [row for row in rows if row.depth == 1]
    parts.append("**Directly:** " + ", ".join(
        f"{row.course_id} ({'required' if row.needed else 'one of the options'})" for row in direct))
    for depth in range(2, MAX_UNLOCKED_DEPTH + 1):
        later = [row.course_id for row in rows if row.depth == depth]
        if later:
            parts.append(f"**{depth} steps ahead:** {', '.join(later)}")
    return "\n".join(parts)
