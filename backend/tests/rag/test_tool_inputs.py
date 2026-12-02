"""How the tools read what the model sends them, without a database.

Times are normalised instead of breaking the query (B-53), course codes and
limits are checked, the program resolver reads acronyms and filler words
(B-41), co-op questions are told apart from other program questions (B-41),
and input the tools cannot use comes back as a message saying what to send.
"""

from datetime import time
from types import SimpleNamespace

import pytest
from langchain_core.tools import ToolException

from coursematch.rag import tools
from tests.rag.conftest import run_config


@pytest.mark.parametrize("spoken, expected", [
    ("9am", time(9)), ("9 AM", time(9)), ("9:00", time(9)), ("09:00", time(9)), ("09:00:00", time(9)),
    ("9:30pm", time(21, 30)), ("2:30 p.m.", time(14, 30)), ("14:30", time(14, 30)), ("12am", time(0)),
    ("12pm", time(12)), ("noon", time(12)), (" 8:05 ", time(8, 5)),
])
def test_times_are_read_the_way_students_write_them(spoken, expected):
    assert tools._clock_time(spoken, "start_after") == expected


@pytest.mark.parametrize("spoken", ["25:00", "13pm", "0am", "9:75", "morning", "", "9 o'clock"])
def test_an_unreadable_time_is_refused_with_examples(spoken):
    with pytest.raises(ToolException, match=r'Could not read start_after=".*"\. Send a time such as "09:00", "9am"'):
        tools._clock_time(spoken, "start_after")


def test_schedule_search_filters_on_a_normalised_time(recording_engine):
    reply = tools.sql_schedule_search.invoke({"start_after": "9am", "end_before": "5pm"}, config=run_config())
    [(sql, params)] = recording_engine.calls
    assert (params["start"], params["end"]) == (time(9), time(17))
    assert "time_start >= :start" in sql and "time_end <= :end" in sql and "CAST(:start" not in sql
    assert reply == "No sections found in Winter 2027 (1271) with start_after=9am, end_before=5pm."


def test_schedule_search_with_an_unreadable_time_asks_again_and_runs_no_query(recording_engine):
    reply = tools.sql_schedule_search.invoke({"start_after": "after lunch"}, config=run_config())
    assert reply.startswith('Could not read start_after="after lunch"') and recording_engine.calls == []


def test_schedule_search_hides_removed_sections_and_caps_its_limit(recording_engine):
    tools.sql_schedule_search.invoke({"course_id": "MATH", "limit": 500}, config=run_config())
    [(sql, params)] = recording_engine.calls
    assert "removed_at IS NULL" in sql
    assert params["limit"] == 30 and params["cid"] == "MATH %"


@pytest.mark.parametrize("given, expected", [("cs135", ("CS", "135")), (" CS 246E ", ("CS", "246E")),
                                             ("psych 101r", ("PSYCH", "101R"))])
def test_course_codes_are_normalised(given, expected):
    assert tools._course(given) == expected


@pytest.mark.parametrize("given", ["Computer Science", "135", "CS-135; DROP TABLE"])
def test_a_malformed_course_code_is_refused(given):
    with pytest.raises(ToolException, match='Send one such as "CS 135"'):
        tools._course(given)


def test_a_tool_answers_a_malformed_course_code_instead_of_failing(recording_engine):
    reply = tools.sql_course_lookup.invoke({"course_id": "Algorithms"}, config=run_config())
    assert reply == "'Algorithms' is not a course code. Send one such as \"CS 135\"." and not recording_engine.calls


# ── Programs ───────────────────────────────────────────────────────
CS, SE, AFM = "computer science", "software engineering", "accounting and financial management"
STAT, EE, CE = "statistics", "electrical engineering", "computer engineering"


@pytest.mark.parametrize("query, mentions", [
    ("I am in CS (co-op) second year", [[(CS, None)]]),
    ("I'm in UW AFM", [[(AFM, None)]]),
    ("ECE", [[(EE, None), (CE, None)]]),  # one program, looked for in each field in turn
    ("EE ECE", [[(EE, None)], [(EE, None), (CE, None)]]),
    ("CS and SE", [[(CS, None)], [(SE, None)]]),
    ("honours physics", [[("physics", None)]]),
    ("I'm in computer science, third year", [[(CS, None)]]),
    ("I am in my first year", []),
    ("CS CO-OP", [[(CS, None)]]),  # "CO" in "CO-OP" is not Combinatorics and Optimization
    ("cs", [[(CS, None)]]),
    ("I\u2019m in se", [[(SE, None)]]),
    ("H-Sexualities, Relationships, & Families", [[("h sexualities relationships families", None)]]),
    # The words that tell programs apart are kept: beside an acronym, in brackets, and "and" / "of" inside a name.
    ("CS Business Specialization", [[("business specialization", CS)]]),
    ("CS CS Business Specialization", [[("business specialization", CS)]]),  # one acronym, said twice
    ("Computer Science (BMath)", [[("computer science bmath", None)]]),
    ("Computer Science (Bachelor of Mathematics - Honours)", [[("computer science bachelor of mathematics", None)]]),
    ("Accounting and Financial Management", [[(AFM, None)]]),
    ("first year of computer science", [[(CS, None)]]),
    ("Studies in Islamic and Arab Cultures", [[("studies in islamic and arab cultures", None)]]),
    # Beside two acronyms, nothing says which one a word belongs to: each is its field alone.
    ("CS major, STAT minor", [[(CS, None)], [(STAT, None)]]),
    ("I'm in CS, minor in STAT", [[(CS, None)], [(STAT, None)]]),
    ("SE student, CS minor", [[(SE, None)], [(CS, None)]]),
    # A course code is not a program acronym; a year is neither a course nor part of a name.
    ("prerequisites of CS 341", [[("prerequisites of cs 341", None)]]),
    ("CS341", [[("cs341", None)]]),
    ("CS 2025 cohort", [[(CS, None)]]),
    ("CS 2025 Business Specialization", [[("business specialization", CS)]]),
])
def test_program_mentions_become_names_to_look_up(query, mentions):
    assert tools._program_mentions(query) == [tuple(tools._ProgramName(*name) for name in names) for names in mentions]


@pytest.mark.parametrize("question, is_coop", [
    ("what electives are offered?", False),
    ("which courses are offered off-campus", False),
    ("software engineering co-op sequence 2", True),
    ("when is my first work term", True),
    ("is WT1 in the spring?", True),
    ("what does WT mean", True),
    ("PD 1 requirements", True),
    # Each holds a co-op word inside another word, which a substring match would take for a co-op question.
    ("what are the consequences of dropping a course?", False),
    ("is there a newt biology course", False),
    ("which courses cooperate with ECE", False),
])
def test_co_op_questions_are_matched_on_whole_words(question, is_coop):
    assert bool(tools._COOP_QUESTION.search(question)) is is_coop


def test_co_op_html_gives_the_legend_and_every_sequence():
    html = """
      <table><tr><th>Key</th><th>Description</th></tr><tr><td>WT</td><td>Work term</td></tr></table>
      <table><tr><th>Sequence</th><th>Fall</th><th>Winter</th><th>Spring</th></tr>
        <tr><td>Sequence 1</td><td>1A</td><td>1B</td><td>WT</td></tr>
        <tr><td>Sequence 2</td><td>1A</td><td>1B</td><td></td></tr></table>
    """
    legend, sequences = tools._coop_from_html(html)
    assert legend == [("WT", "Work term")]
    assert sequences == {1: [("F", "1A"), ("W", "1B"), ("S", "WT")], 2: [("F", "1A"), ("W", "1B")]}
    rendered = tools._render_coop("AFM", legend, sequences, [2])
    assert "Sequence 2: F 1A, W 1B" in rendered and "Sequence 1" not in rendered
    both = tools._render_coop("AFM", legend, sequences, [1, 2])
    assert both.splitlines()[-2:] == ["Sequence 1: F 1A, W 1B, S WT", "Sequence 2: F 1A, W 1B"]


def test_requirement_edges_are_grouped_as_the_calendar_states_them():
    edge = SimpleNamespace
    rows = [edge(source_course_id="CS 240", relationship_type="prereq", group_id=1, min_required=None),
            edge(source_course_id="CS 240E", relationship_type="prereq", group_id=1, min_required=None),
            edge(source_course_id="MATH 239", relationship_type="prereq", group_id=None, min_required=None),
            edge(source_course_id="STAT 230", relationship_type="prereq", group_id=None, min_required=None),
            edge(source_course_id="A 1", relationship_type="prereq", group_id=4, min_required=2),
            edge(source_course_id="A 2", relationship_type="prereq", group_id=4, min_required=2),
            edge(source_course_id="A 3", relationship_type="prereq", group_id=4, min_required=2),
            edge(source_course_id="CS 231", relationship_type="antireq", group_id=None, min_required=None)]
    assert tools._requirement_groups(rows) == {
        "prereq": ["one of CS 240, CS 240E", "MATH 239", "STAT 230", "at least 2 of A 1, A 2, A 3"],
        "antireq": ["CS 231"],
    }


# ── Proposals, walking ─────────────────────────────────────────────
def test_invalid_proposal_json_says_what_to_send():
    reply = tools.propose_schedule_changes.invoke({"changes": "[{action: add}]"})
    assert reply.startswith("`changes` is not valid JSON") and "action, course_id, section_id and reason" in reply


def test_proposals_without_an_action_and_course_are_refused():
    assert tools.propose_schedule_changes.invoke({"changes": '[{"section_id": 1}]'}).startswith("No change in")


def test_recorded_proposals_are_reported_as_waiting_for_the_student_not_as_made():
    changes = '[{"action": "add", "course_id": "CS 341", "section_id": 5608}, {"bad": 1}]'
    assert tools.propose_schedule_changes.invoke({"changes": changes}) == (
        "Recorded 1 schedule change(s) as proposals. Nothing on the schedule changes until the student presses Apply.")


def test_walking_time_between_known_buildings():
    reply = tools.get_walking_time.invoke({"from_building": "mc", "to_building": "DAVIS"})
    assert reply.startswith("Walking from **") and "(MC)" in reply and "(DC)" in reply and " s** (**" in reply


def test_walking_time_names_the_unknown_building():
    assert tools.get_walking_time.invoke({"from_building": "MC", "to_building": "XYZ"}) == (
        "Building code 'XYZ' is not in the walking matrix. Use a code such as MC, DC or QNC.")


def test_commute_check_reads_room_numbers():
    reply = tools.campus_commute_check.invoke({"building_a": "MC 4020", "building_b": "DC 1350"})
    assert reply.startswith("MC (") and "to DC (" in reply and "minutes walking" in reply


# ── Terms outside a run ────────────────────────────────────────────
def test_outside_a_run_a_well_formed_term_is_used_as_given(recording_engine):
    tools.sql_schedule_search.invoke({"term": "1259"})
    assert recording_engine.calls[0][1]["term"] == "1259"


def test_outside_a_run_a_malformed_term_is_refused(recording_engine):
    assert tools.sql_schedule_search.invoke({"term": "Fall 2026"}).startswith("'Fall 2026' is not a term code")
    assert recording_engine.calls == []


@pytest.mark.parametrize("code, label", [("1271", "Winter 2027"), ("1265", "Spring 2026"), ("1259", "Fall 2025"),
                                         ("1272", "1272"), ("abcd", "abcd")])
def test_term_labels(code, label):
    assert tools.term_label(code) == label
