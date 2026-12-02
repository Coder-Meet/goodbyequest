"""The pure rules of schedules.py: credits, components, watch status, the assistant's prompt and proposals."""

import pytest

from coursematch.api import schedules
from coursematch.api.schedules import (
    ScheduleResponse,
    ScheduleSectionInfo,
    _assistant_prompt,
    _class_number,
    _component_of,
    _PromptContext,
    _proposal,
    _split_leaked_changes,
    _term_lines,
    _total_credits,
    _watch_status,
)
from coursematch.domain.terms import Term


def item(course: str, credits: float | None, code: str = "LEC 001", n: int = 1) -> ScheduleSectionInfo:
    return ScheduleSectionInfo(schedule_course_id=n, section_id=5000 + n, course_id=course, section_code=code,
                               course_credits=credits, day_pattern="MWF", start_time="10:30", end_time="11:20")


# ── Credits (B-35) ─────────────────────────────────────────────────
def test_a_course_counts_once_however_many_of_its_sections_are_on_the_schedule():
    assert _total_credits([item("CS 135", 0.5, "LEC 001"), item("CS 135", 0.5, "TUT 101", 2),
                           item("MATH 135", 0.5, "LEC 002", 3)]) == 1.0


def test_credits_are_unknown_when_any_course_has_none_on_record():
    assert _total_credits([item("CS 135", 0.5), item("MATH 135", None, n=2)]) is None


def test_an_empty_schedule_has_zero_credits_and_a_zero_credit_course_is_known():
    assert _total_credits([]) == 0.0
    assert _total_credits([item("COOP 1", 0.0)]) == 0.0


# ── Components and class numbers ───────────────────────────────────
@pytest.mark.parametrize("code, component", [
    ("LEC 001", "LEC"), ("tut 101", "TUT"), ("TST", "TST"), ("101", None), ("1", None), ("", None), (None, None),
])
def test_the_component_is_the_codes_leading_word_of_letters(code, component):
    assert _component_of(code) == component


@pytest.mark.parametrize("value, number", [
    (5757, 5757), ("5757", 5757), (" 5757 ", 5757),
    ("57a", None), ("", None), (None, None), (True, None), (0, None), (-4, None), (57.5, None), ("0", None),
])
def test_a_class_number_from_the_model_is_a_positive_whole_number(value, number):
    assert _class_number(value) == number


# ── Watch status (B-51) ────────────────────────────────────────────
@pytest.mark.parametrize("has_section, enrolled, capacity, status", [
    (False, 0, 0, "unknown"),       # no data for the term: not "available"
    (True, 125, 125, "full"),
    (True, 127, 125, "full"),
    (True, 113, 125, "low"),        # 90.4 %
    (True, 112, 125, "available"),  # 89.6 %
    (True, 0, 0, "available"),      # no capacity: the one is_closed rule says not closed
])
def test_a_watch_status_follows_the_stored_seats(has_section, enrolled, capacity, status):
    assert _watch_status(has_section, enrolled, capacity) == status


# ── The assistant's prompt ─────────────────────────────────────────
TERMS = (
    Term(code="1271", label="Winter 2027", is_active=True, is_default=True),
    Term(code="1275", label="Spring 2027", is_active=True, is_default=False),
    Term(code="1261", label="Winter 2026", is_active=False, is_default=False),
)


def test_the_term_lines_name_the_schedules_term_and_the_other_ones_students_can_plan():
    lines = _term_lines("1271", TERMS)
    assert "This schedule's term is Winter 2027 (code: 1271)." in lines
    assert "Other terms students can plan: Spring 2027 (1275)." in lines
    assert "Winter 2026" not in lines


def test_a_finished_term_is_named_as_finished_and_an_unknown_one_by_its_code():
    assert "Winter 2026 (code: 1261), a term that has finished." in _term_lines("1261", TERMS)
    assert "This schedule's term is code 1271." in _term_lines("1271", ())


MISSING_TUT = "CS 135: Missing required TUT section. Please add it to your schedule."


def context(**changes) -> _PromptContext:
    summary = ScheduleResponse(id=1, name="Winter plan", term="1271", courses=[item("CS 135", 0.5)],
                               total_credits=0.5, warnings=[MISSING_TUT])
    fields = {"summary": summary, "schedule_names": [], "history": [],
              "term_lines": _term_lines("1271", TERMS), "attachments": [], "message": "Add a tutorial"}
    return _PromptContext(**{**fields, **changes})


def test_the_prompt_carries_the_schedule_its_warnings_the_term_and_ends_with_the_request():
    prompt = _assistant_prompt(context())
    assert 'schedule "Winter plan" (0.5 credits)' in prompt
    assert "CS 135 (LEC 001, MWF 10:30-11:20" in prompt and "section_id=5001" in prompt
    assert "Warnings:\n  - CS 135: Missing required TUT section." in prompt
    assert "Winter 2027 (code: 1271)" in prompt
    assert prompt.endswith("User request: Add a tutorial")


def test_the_prompt_asks_for_proposals_the_student_applies_never_for_changes_made():
    """The rehearsal's assistant said "I have added TUT 101" for a change that waited on Apply."""
    prompt = _assistant_prompt(context())
    assert prompt.startswith("You are the schedule assistant of CourseMatch. You propose changes to a schedule; "
                             "only the student can make them.")
    assert ("The tool changes nothing: the student sees each change as a proposal and presses Apply to make it. "
            "Word every change as a proposal") in prompt
    assert 'never as done ("I have added", "I removed", "I swapped")' in prompt
    assert "editing assistant" not in prompt and "rather than adding a conflicting one" not in prompt


def test_the_prompt_bundles_a_lecture_with_its_tutorial_and_lab_and_leaves_the_test_slot_to_quest():
    prompt = _assistant_prompt(context())
    assert "bundle its LEC with the TUT and LAB it needs" in prompt
    assert "A TST is a test slot Quest enrols students in itself: propose one only when the student asks" in prompt
    assert "LEC+TUT+LAB+TST" not in prompt


def test_unknown_credits_are_left_out_of_the_prompt_rather_than_shown_as_zero():
    summary = context().summary.model_copy(update={"total_credits": None})
    prompt = _assistant_prompt(context(summary=summary))
    assert 'schedule "Winter plan".' in prompt and "credits" not in prompt.split("\n")[0]


def test_the_conversation_so_far_is_shown_oldest_first_and_cut_to_a_snippet():
    long_answer = "x" * (schedules.HISTORY_SNIPPET_CHARS + 50)
    prompt = _assistant_prompt(context(history=[("user", "Is CS 135 full?"), ("assistant", long_answer)]))
    history = prompt.split("Conversation history:\n", 1)[1]
    assert history.startswith(f"User: Is CS 135 full?\nAI: {'x' * schedules.HISTORY_SNIPPET_CHARS}\n")


# ── Changes the model wrote into its message ───────────────────────
ADD_TUT = {"action": "add", "course_id": "CS 135", "section_id": 5758}


@pytest.mark.parametrize("answer, changes", [
    ('Add it.\n```schedule_changes\n[{"action": "add", "course_id": "CS 135", "section_id": 5758}]\n```', [ADD_TUT]),
    ('Add it.\n```schedule_changes\n{"action": "add", "course_id": "CS 135", "section_id": 5758}\n```', [ADD_TUT]),
    ('Add it. {"schedule_changes": [{"action": "add", "course_id": "CS 135", "section_id": 5758}]}', [ADD_TUT]),
    ('Add it.\n```json\n{"schedule_changes": [{"action": "add", "course_id": "CS 135", "section_id": 5758}]}\n```',
     [ADD_TUT]),
    ("Add it.\n```schedule_changes\nnot JSON at all\n```", []),
])
def test_changes_written_into_the_message_are_taken_out_of_it(answer, changes):
    assert _split_leaked_changes(answer) == ("Add it.", changes)


@pytest.mark.parametrize("answer", [
    "CS 135 has 3 tutorials {TUT 101, TUT 102, TUT 103}.",
    'The API returns:\n```json\n{"sections": [5757]}\n```',
    'Half an object: {"schedule_changes": [',
])
def test_an_answer_without_written_changes_is_kept_as_it_is(answer):
    assert _split_leaked_changes(answer) == (answer, [])


# ── Proposals the model sends that could never be applied ──────────
@pytest.mark.parametrize("item", [
    "add CS 135",                                                           # not an object
    {"action": "replace", "course_id": "CS 135", "section_id": 5757},       # not add, remove or swap
    {"action": "add", "course_id": "", "section_id": 5757},
    {"action": "add", "course_id": 135, "section_id": 5757},
    {"action": "add", "course_id": "CS 135"},                               # no class number
    {"action": "add", "course_id": "CS 135", "section_id": "LEC 001"},      # not a class number (a 500 before)
    {"action": "swap", "course_id": "CS 135", "section_id": 5759},          # a swap names what it replaces
    {"action": "swap", "course_id": "CS 135", "section_id": 5759, "old_section_id": "the old one"},
])
def test_a_proposal_that_could_never_be_applied_is_left_out_before_any_lookup(item):
    assert _proposal(item, db=None, term_code="1271") is None  # db=None: it never reaches the database
