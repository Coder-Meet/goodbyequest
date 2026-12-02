"""Requirement text into groups: "or" and "one of" stay choices, only real courses become edges (B-24, B-35)."""

import pytest

from coursematch.database.graph import (
    Group,
    Segment,
    UWFlowRequirements,
    antirequisites,
    course_requirements,
    requirement_groups,
    requirement_source,
    split_requirements,
)
from tests.derived.catalogue import CS_240, CS_341

KNOWN = frozenset({
    "CS 135", "CS 136", "CS 136L", "CS 138", "CS 146", "CS 231", "CS 240", "CS 240E", "CS 241", "CS 241E",
    "CS 245", "CS 245E", "CS 246", "CS 246E", "CS 247", "CS 341", "CS 350", "ECE 406", "ECE 222", "SE 212",
    "MATH 103", "MATH 106", "MATH 135", "MATH 136", "MATH 145", "MATH 146", "MATH 239", "MATH 249",
    "STAT 206", "STAT 230", "STAT 231", "STAT 240", "STAT 241", "FR 276", "FR 296", "FR 297",
    "GEOG 381", "GEOG 387", "PLAN 381", "PLAN 387", "ENVS 278", "ME 250", "MTE 309", "PSYCH 212", "PSYCH 212R",
    "AFM 101", "AFM 191", "BUS 127W", "BUS 227W", "ECON 101", "ECON 102", "CS 116", "CO 342", "MATH 235",
    "MATH 245", "ACTSC 391",
})


def groups(text: str, course: str = "CS 999", kind: str = "prereq") -> list[tuple[tuple[str, ...], str, int]]:
    found = requirement_groups([Segment(kind, text)], course, KNOWN)
    return [(group.courses, group.logic, group.min_required) for group in found]


# ── Segments ───────────────────────────────────────────────────────
def test_the_sentence_splits_into_its_prerequisite_corequisite_and_antirequisite_parts():
    assert split_requirements("Prereq: CS 341; BCS students only. Coreq: STAT 206 or 231. Antireq: SYDE 522") == [
        Segment("prereq", "CS 341; BCS students only"),
        Segment("coreq", "STAT 206 or 231"),
        Segment("antireq", "SYDE 522"),
    ]


@pytest.mark.parametrize(("text", "expected"), [
    ("Prerequisite: CS 135", [Segment("prereq", "CS 135")]),
    ("Pereq: CS 135", [Segment("prereq", "CS 135")]),
    ("Antirequisite: CS 748T, 748Q", [Segment("antireq", "CS 748T, 748Q")]),
    ("Antireqs: CS 135", [Segment("antireq", "CS 135")]),
    ("Co-req: PHYS 270L", [Segment("coreq", "PHYS 270L")]),
    ("Prereq/coreq: TS 678", [Segment("coreq", "TS 678")]),
    ("Pre/Co-req: ECE 650 or 750 Tpc 26, or instructor consent.", [
        Segment("coreq", "ECE 650 or 750 Tpc 26, or instructor consent")]),
    ("CHE Grad Students Only", [Segment("prereq", "CHE Grad Students Only")]),
    ("Level at least 3A Antireq: ERS 402", [Segment("prereq", "Level at least 3A"), Segment("antireq", "ERS 402")]),
    ("", []),
    (None, []),
    ("Prereq: ", []),
])
def test_every_marker_spelling_in_the_catalogue_is_recognised(text, expected):
    assert split_requirements(text) == expected


def test_a_segment_after_or_is_an_alternative_to_the_one_before():
    assert split_requirements("Prereq: (ME 250 or Coreq: MTE 309); Level at least 3A") == [
        Segment("prereq", "(ME 250 or"),
        Segment("coreq", "MTE 309); Level at least 3A", alternative=True),
    ]


# ── Groups ─────────────────────────────────────────────────────────
def test_cs_341_needs_one_course_from_each_of_four_choices_not_ten_courses():
    """The audit's example: the old graph made all ten courses hard prerequisites."""
    assert groups(CS_341.split("Antireq:")[0].removeprefix("Prereq:"), "CS 341") == [
        (("CS 240", "CS 240E"), "OR", 1),
        (("CS 245", "CS 245E", "SE 212"), "OR", 1),
        (("MATH 239", "MATH 249"), "OR", 1),
        (("STAT 206", "STAT 230", "STAT 240"), "OR", 1),
    ]


@pytest.mark.parametrize(("text", "expected"), [
    # A single course is required.
    ("CS 341", [(("CS 341",), "AND", 1)]),
    # A bare number takes the subject before it, across "/", ",", "or".
    ("CS 240/240E", [(("CS 240", "CS 240E"), "OR", 1)]),
    ("STAT 206 or 231 or 241", [(("STAT 206", "STAT 231", "STAT 241"), "OR", 1)]),
    # Cross-listed codes are alternatives.
    ("GEOG/PLAN 387, GEOG/PLAN 381 and ENVS 278",
     [(("GEOG 387", "PLAN 387"), "OR", 1), (("GEOG 381", "PLAN 381"), "OR", 1), (("ENVS 278",), "AND", 1)]),
    ("PSYCH 212/212R", [(("PSYCH 212", "PSYCH 212R"), "OR", 1)]),
    # "or" binds tighter than ",": two groups.
    ("MATH 135 or 145, MATH 106 or 136 or 146",
     [(("MATH 135", "MATH 145"), "OR", 1), (("MATH 106", "MATH 136", "MATH 146"), "OR", 1)]),
    # A list closed by ", or" is one choice.
    ("AFM 101, AFM 191, or BUS 127W/227W", [(("AFM 101", "AFM 191", "BUS 127W", "BUS 227W"), "OR", 1)]),
    # One subject's codes with "or" only before the last: one choice ("CS 116" may be one of the options).
    ("CS 116, 136 or 146", [(("CS 116", "CS 136", "CS 146"), "OR", 1)]),
    ("CS 116, 136/146 or 138", [(("CS 116", "CS 136", "CS 146", "CS 138"), "OR", 1)]),
    # An empty item is a slip of the pen wherever it falls.
    ("CS 116, , 136 or 146", [(("CS 116", "CS 136", "CS 146"), "OR", 1)]),
    ("CS 116, 136 or 146,; CS 135", [(("CS 116", "CS 136", "CS 146"), "OR", 1), (("CS 135",), "AND", 1)]),
    # Across subjects, or with words in the list, the first course is required.
    ("CO 342, MATH 235 or 245", [(("CO 342",), "AND", 1), (("MATH 235", "MATH 245"), "OR", 1)]),
    ("CS 136L, a grade of 85% in either CS 136 or CS 146", [(("CS 136L",), "AND", 1), (("CS 136", "CS 146"), "OR", 1)]),
    # ", and" says the first course is required.
    ("CS 240, and CS 241 or 246", [(("CS 240",), "AND", 1), (("CS 241", "CS 246"), "OR", 1)]),
    # A plain comma list: all of them.
    ("CS 240, 241, 246", [(("CS 240",), "AND", 1), (("CS 241",), "AND", 1), (("CS 246",), "AND", 1)]),
    # "One of" runs to the end of its list; "and" ends it.
    ("One of CS 245, 245E, SE 212 and MATH 239", [(("CS 245", "CS 245E", "SE 212"), "OR", 1), (("MATH 239",), "AND", 1)]),
    # ", and" carries a "one of" list on.
    ("One of CS 245, SE 212, and CS 245E", [(("CS 245", "SE 212", "CS 245E"), "OR", 1)]),
    # "Two of" is a group with its count.
    ("Two of FR 276, 296 or 297", [(("FR 276", "FR 296", "FR 297"), "MIN", 2)]),
    ("Two of FR 276, 296, 297 or level at least 3A French", [(("FR 276", "FR 296", "FR 297"), "OR", 0)]),
    ("Two of FR 276, 296", [(("FR 276",), "AND", 1), (("FR 296",), "AND", 1)]),
    # Brackets group, and the comma between brackets joins.
    (CS_240.split("Antireq:")[0].removeprefix("Prereq:"),
     [(("CS 245", "CS 245E", "SE 212"), "OR", 1), (("CS 241", "CS 241E", "CS 246", "CS 246E", "CS 247"), "OR", 1),
      (("STAT 206", "STAT 230", "STAT 240"), "OR", 1)]),
    # (A and B) or C: each of A and B, or C.
    ("(CS 245 and STAT 206) or SE 212", [(("CS 245", "SE 212"), "OR", 1), (("STAT 206", "SE 212"), "OR", 1)]),
    # Grade qualifiers stay with their course.
    ("MATH 135 with a grade of at least 60% or MATH 145", [(("MATH 135", "MATH 145"), "OR", 1)]),
    # UWFlow writes codes without the space; UW sometimes with two.
    ("CS240 or CS240E; MATH239", [(("CS 240", "CS 240E"), "OR", 1), (("MATH 239",), "AND", 1)]),
    ("CS  247", [(("CS 247",), "AND", 1)]),
    # Two courses with no operator between them are taken as a choice.
    ("STAT 206,231 241", [(("STAT 206",), "AND", 1), (("STAT 231", "STAT 241"), "OR", 1)]),
])
def test_requirement_text_becomes_groups(text, expected):
    assert groups(text) == expected


@pytest.mark.parametrize(("text", "expected"), [
    # Something that is not a course offered instead: no course is strictly required.
    ("MATH 103 or 4U Calculus and Vectors; Not open to Computer Science students", [(("MATH 103",), "OR", 0)]),
    ("CS 135 (or equivalent)", [(("CS 135",), "OR", 0)]),
    # A course only some students must take: the others need not.
    ("CS 136L (for Computer Science students only)", [(("CS 136L",), "OR", 0)]),
    ("CS 136L only for BCS students", [(("CS 136L",), "OR", 0)]),
    ("CS 136L (for BCS students Only)", [(("CS 136L",), "OR", 0)]),
    (("((MATH 106 with a grade of at least 70% or MATH 136 or MATH 146) and (MATH 135 with a grade of at least 60% "
      "or MATH 145)) or level at least 2A Software Engineering"),
     [(("MATH 106", "MATH 136", "MATH 146"), "OR", 0), (("MATH 135", "MATH 145"), "OR", 0)]),
    # A code that is not in the catalogue is another way, never an edge.
    ("CS 240 or CS 240X", [(("CS 240",), "OR", 0)]),
    # An "or" whose other side moved to the next segment ("ME 250 or Coreq: ...").
    ("(ME 250 or", [(("ME 250",), "OR", 0)]),
])
def test_an_alternative_that_is_not_a_listed_course_leaves_no_course_strictly_required(text, expected):
    assert groups(text) == expected


@pytest.mark.parametrize("text", [
    "Level at least 3B",
    "Level at least 2A; completion of 136 units",
    "Honours Computer Science, Honours Data Science (BCS, BMath), BCFM, BSE students only",
    "CHE Grad Students Only - all others require permission of department.",
    "Taken Fall 2016 or later; LEC 001 only",
    "200-level STAT course; completion of 120 units",
])
def test_conditions_that_are_not_courses_give_no_group(text):
    assert groups(text) == []


def test_a_bare_number_after_words_is_not_a_course():
    assert groups("MATH 135; completion of 136 units") == [(("MATH 135",), "AND", 1)]
    assert groups("MATH 135 with at least 60% or 145") == [(("MATH 135",), "OR", 0)]


def test_a_bracket_without_a_course_qualifies_and_does_not_add_a_choice():
    assert groups("CS 240 (Topic: Data Structures)") == [(("CS 240",), "AND", 1)]


def test_a_course_never_requires_itself():
    assert groups("CS 240; CS 135", course="CS 240") == [(("CS 135",), "AND", 1)]
    assert groups("CS 240 or CS 240E", course="CS 240") == [(("CS 240E",), "OR", 0)]


def test_a_requirement_implied_by_another_is_dropped_and_duplicates_kept_once():
    assert groups("CS 240; CS 240 or CS 240E; CS 240") == [(("CS 240",), "AND", 1)]
    assert groups("CS 240 or CS 240E; CS 240E or CS 240") == [(("CS 240", "CS 240E"), "OR", 1)]


def test_a_choice_that_allows_another_way_implies_nothing_and_a_count_is_never_absorbed():
    assert groups("CS 240 or level at least 2B; CS 240 or CS 240E") == [
        (("CS 240",), "OR", 0), (("CS 240", "CS 240E"), "OR", 1)]
    assert groups("Two of FR 276, 296, 297; FR 276 or FR 296") == [
        (("FR 276", "FR 296", "FR 297"), "MIN", 2), (("FR 276", "FR 296"), "OR", 1)]


def test_an_alternative_segment_requires_nothing_on_its_own():
    found = requirement_groups([Segment("coreq", "MTE 309; ME 250", alternative=True)], "ME 351", KNOWN)
    assert found == [Group(("MTE 309",), "OR", 0), Group(("ME 250",), "OR", 0)]


def test_a_huge_expansion_becomes_one_choice_never_more_requirements():
    # (A1 and A2 and ... ) or (B1 and ...): 7 x 10 = 70 combinations, more than the 64 expanded.
    left = "CS 135 and CS 136 and CS 136L and CS 138 and CS 146 and CS 231 and CS 240"
    right = ("MATH 103 and MATH 106 and MATH 135 and MATH 136 and MATH 145 and MATH 146 and MATH 239 and MATH 249 "
             "and STAT 206 and STAT 230")
    (only,) = groups(f"({left}) or ({right})")
    assert only[1:] == ("OR", 1) and len(only[0]) == 17


def test_a_small_expansion_is_exact():
    assert groups("(CS 135 and CS 136) or (CS 146 and CS 138)") == [
        (("CS 135", "CS 146"), "OR", 1), (("CS 135", "CS 138"), "OR", 1),
        (("CS 136", "CS 146"), "OR", 1), (("CS 136", "CS 138"), "OR", 1),
    ]


def test_unbalanced_brackets_and_stray_words_never_fail():
    # The stray ")" ends the first part; what follows opens with "or", so it is another way.
    assert groups("CS 240) or (CS 245; One of") == [(("CS 240",), "AND", 1), (("CS 245",), "OR", 0)]
    assert groups("((((") == []
    assert groups(") ; , or and / . one of") == []


# ── Antirequisites ─────────────────────────────────────────────────
def test_antirequisites_are_every_real_course_named():
    segments = [Segment("antireq", "CS 231, ECE 406, CS 240E/245E, LEC 001; MATH 229 taken Fall 2012")]
    assert antirequisites(segments, "CS 341", KNOWN) == ("CS 231", "ECE 406", "CS 240E", "CS 245E")


def test_a_course_is_not_its_own_antirequisite():
    assert antirequisites([Segment("antireq", "CS 240, CS 240E")], "CS 240", KNOWN) == ("CS 240E",)


# ── Which text, and what the columns get ───────────────────────────
NO_UWFLOW = UWFlowRequirements(None, None, None)


def test_the_catalogue_sentence_wins_over_uwflow():
    source, segments = requirement_source("Prereq: CS 240", UWFlowRequirements("CS245", None, "CS231"))
    assert (source, segments) == ("opendata", [Segment("prereq", "CS 240")])


def test_uwflow_fields_are_used_when_the_catalogue_has_no_sentence():
    source, segments = requirement_source("  ", UWFlowRequirements("CS245; Level at least 2A.", "", "CS231."))
    assert (source, segments) == ("uwflow", [Segment("prereq", "CS245; Level at least 2A"),
                                             Segment("antireq", "CS231")])


def test_a_course_with_no_text_anywhere_has_no_source():
    assert requirement_source(None, NO_UWFLOW) == (None, [])


def test_a_course_gets_its_edges_and_the_split_columns():
    found = course_requirements("CS 341", CS_341, NO_UWFLOW, KNOWN)
    assert found.source == "opendata"
    assert found.antireqs_text == "CS 231, ECE 406"
    assert found.antireqs_courses == "CS 231, ECE 406"
    assert found.coreqs_text is None
    assert set(found.edges()) >= {
        ("CS 240", "CS 341", "prereq", "OR", 1, 1), ("CS 240E", "CS 341", "prereq", "OR", 1, 1),
        ("SE 212", "CS 341", "prereq", "OR", 1, 2), ("STAT 240", "CS 341", "prereq", "OR", 1, 4),
        ("CS 231", "CS 341", "antireq", None, None, None), ("ECE 406", "CS 341", "antireq", None, None, None),
    }
    assert len(list(found.edges())) == 10 + 2


@pytest.mark.parametrize(("text", "expected"), [
    # A list of courses, every one a corequisite the course strictly requires.
    ("Prereq: CS 341. Coreq: STAT 206.", "STAT 206"),
    ("Coreq: MATH 135, MATH 136", "MATH 135, MATH 136"),
    ("Coreq: CS 135 and CS 136L.", "CS 135 and CS 136L"),
    ("Coreq: MATH 135; MATH 136", "MATH 135; MATH 136"),
    ("Coreq: CS 135. Coreq: CS 136L", "CS 135; CS 136L"),
    # An alternative segment binds no one; the required segment beside it is still written.
    ("Prereq: (ME 250 or Coreq: MTE 309. Coreq: CS 135", "CS 135"),
    # Words: the warnings cannot tell whom they bind, so nothing is written ...
    ("Coreq: CS 136L (for Computer Science students only)", None),
    ("Coreq: CS 136L; Level at least 1B", None),
    ("Coreq: Enrolled in Honours Mathematics", None),
    # ... nor for a bare number, which names no course.
    ("Coreq: 475", None),
    # The schedule warnings would name a course that is only one option ...
    ("Prereq: CS 341. Coreq: STAT 206 or 231 or 241.", None),
    ("Coreq: One of STAT 206, STAT 231", None),
    ("Coreq: STAT 206 (or equivalent)", None),
    # A cross-listed code is a choice, though it is one token and the list looks plain:
    # the warnings would read "GEOG/PLAN 387" as PLAN 387 alone.
    ("Coreq: GEOG/PLAN 387", None),
    # So are two courses with nothing between them.
    ("Coreq: CS 135 CS 136L", None),
    ("Prereq: (ME 250 or Coreq: MTE 309); Level at least 3A", None),
    # ... or a code that is not a course: they read "ACTSC 391" as "CTSC 391".
    ("Coreq: ACTSC 391", None),
])
def test_the_coreq_column_is_written_only_when_every_code_the_warnings_read_is_required(text, expected):
    assert course_requirements("CS 486", text, NO_UWFLOW, KNOWN).coreqs_text == expected


def test_the_course_naming_itself_does_not_keep_the_coreq_column_empty():
    """The warnings never report a course as its own corequisite."""
    found = course_requirements("CS 136", "Coreq: CS 136L and CS 136", NO_UWFLOW, KNOWN)
    assert found.coreqs_text == "CS 136L and CS 136"
    assert course_requirements("CS 486", "Coreq: CS 486", NO_UWFLOW, KNOWN).coreqs_text is None, (
        "a text naming no other course holds nothing the warnings could report")


def test_a_corequisite_choice_is_still_a_group():
    found = course_requirements("CS 486", "Prereq: CS 341. Coreq: STAT 206 or 231 or 241.", NO_UWFLOW, KNOWN)
    assert found.groups["coreq"] == [Group(("STAT 206", "STAT 231", "STAT 241"), "OR", 1)]
    alternative = course_requirements("ME 351", "Prereq: (ME 250 or Coreq: MTE 309); Level at least 3A",
                                      NO_UWFLOW, KNOWN)
    assert alternative.groups["coreq"] == [Group(("MTE 309",), "OR", 0)]


def test_an_antirequisite_in_words_alone_keeps_the_text_column():
    """CROAT 102 and DUTCH 102 say who may not take them, in lower case and with no course code."""
    found = course_requirements("FR 101", "Antireq: not open to native speakers", NO_UWFLOW, KNOWN)
    assert (found.antireqs_text, found.antireqs_courses) == ("not open to native speakers", None)


def test_an_antirequisite_field_with_no_word_in_it_leaves_the_text_column_empty():
    """UWFlow's "37" names nothing a student could read."""
    found = course_requirements("CS 486", None, UWFlowRequirements(None, None, "37"), KNOWN)
    assert (found.antireqs_text, found.antireqs_courses) == (None, None)


def test_both_antirequisite_columns_name_the_same_courses():
    found = course_requirements("CS 341", "Prereq: CS 240 or Antireq: CS 231", NO_UWFLOW, KNOWN)
    assert (found.antireqs_text, found.antireqs_courses) == ("CS 231", "CS 231")
