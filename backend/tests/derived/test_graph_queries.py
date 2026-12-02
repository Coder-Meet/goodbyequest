"""What the chat's prerequisite tool reads: groups as "one of", with the sentence they came from (B-24)."""

import pytest

from coursematch.database.graph import (
    StoredGroup,
    describe_group,
    get_prerequisite_path,
    get_prerequisite_tree,
    get_unlocked_courses,
    populate_course_graph,
)
from tests.derived.catalogue import (
    CS_341,
    CS_486,
    add_course,
    add_courses,
    add_uwflow_requirements,
)


@pytest.fixture
def catalogue(app_database):
    add_courses(app_database, "CS 135", "CS 245", "CS 245E", "SE 212", "MATH 239", "MATH 249", "STAT 206",
                "STAT 230", "STAT 231", "STAT 240", "STAT 241", "CS 231", "ECE 406", "SYDE 522", "MATH 103")
    add_course(app_database, "CS 240", requirements="Prereq: CS 135. Antireq: CS 240E")
    add_course(app_database, "CS 240E", requirements="Prereq: CS 135 or 4U Computer Science")
    add_course(app_database, "CS 341", requirements=CS_341)
    add_course(app_database, "CS 486", requirements=CS_486)
    populate_course_graph()
    return app_database


@pytest.mark.parametrize(("group", "line"), [
    (StoredGroup("prereq", 1, "AND", 1, ("CS 341",)), "CS 341"),
    (StoredGroup("prereq", 1, "OR", 1, ("CS 240", "CS 240E")), "one of CS 240, CS 240E"),
    (StoredGroup("prereq", 1, "MIN", 2, ("FR 276", "FR 296", "FR 297")), "at least 2 of FR 276, FR 296, FR 297"),
    (StoredGroup("prereq", 1, "OR", 0, ("MATH 103",)), "MATH 103, or another way the requirement text allows"),
    (StoredGroup("prereq", 1, "OR", 0, ("CS 240", "CS 240E")),
     "CS 240 or CS 240E, or another way the requirement text allows"),
])
def test_each_kind_of_group_reads_as_what_it_requires(group, line):
    assert describe_group(group) == line


def test_the_tree_lists_choices_as_one_of_with_the_original_sentence(catalogue):
    assert get_prerequisite_tree("cs 341 ") == "\n".join([
        "## CS 341 requirements",
        f'Requirement text (UW course catalogue): "{CS_341}"',
        "**Prerequisites** (every line is needed):",
        "- one of CS 240, CS 240E",
        "- one of CS 245, CS 245E, SE 212",
        "- one of MATH 239, MATH 249",
        "- one of STAT 206, STAT 230, STAT 240",
        "**Antirequisites** (no credit for both): CS 231, ECE 406",
    ])


def test_the_tree_shows_corequisites_and_says_when_a_course_is_not_strictly_needed(catalogue):
    tree = get_prerequisite_tree("CS 486")
    assert "**Corequisites** (every line is needed):\n- one of STAT 206, STAT 231, STAT 241" in tree
    assert "- CS 341\n" in tree
    assert "- CS 135, or another way the requirement text allows" in get_prerequisite_tree("CS 240E")


def test_the_tree_names_uwflow_as_the_source_when_it_is(app_database):
    add_courses(app_database, "CS 245")
    add_course(app_database, "CS 246")
    add_uwflow_requirements(app_database, "CS 246", prereqs="CS245.", antireqs="CS247")
    populate_course_graph()

    assert get_prerequisite_tree("CS 246").splitlines()[:4] == [
        "## CS 246 requirements",
        'Requirement text (UWFlow): "Prerequisites: CS245 Antirequisites: CS247"',
        "**Prerequisites** (every line is needed):",
        "- CS 245",
    ]


def test_a_course_without_requirements_or_outside_the_catalogue_says_so(catalogue):
    assert get_prerequisite_tree("STAT 206") == "## STAT 206 requirements\nNo requirements are recorded for STAT 206."
    assert get_prerequisite_tree("CS 999") == "CS 999 is not in the course catalogue."
    add_course(catalogue, "CS 100", requirements="Prereq: Level at least 2A")
    assert get_prerequisite_tree("CS 100").endswith("No course requirements were found in this text.")


def test_the_path_walks_back_through_every_course_with_its_own_groups(catalogue):
    path = get_prerequisite_path("CS 486")

    assert path.splitlines()[:3] == [
        "## Prerequisite path to CS 486",
        f'Requirement text (UW course catalogue): "{CS_486}"',
        'Every line under a course is needed for it; "one of" needs just one of the courses named.',
    ]
    assert "**CS 486** needs:\n- CS 341\n**CS 341** needs:\n- one of CS 240, CS 240E\n" in path
    assert "**CS 240** needs:\n- CS 135\n" in path
    assert "**CS 240E** needs:\n- CS 135, or another way the requirement text allows" in path
    assert path.endswith("No course prerequisites recorded: CS 135, CS 245, CS 245E, MATH 239, MATH 249, "
                         "SE 212, STAT 206, STAT 230, STAT 240")
    assert path.index("**CS 341**") < path.index("**CS 240**"), "nearest first"


def test_the_path_is_cut_at_its_limit_and_says_so(catalogue, monkeypatch):
    from coursematch.database import graph

    monkeypatch.setattr(graph, "MAX_PATH_COURSES", 3)
    path = get_prerequisite_path("CS 486")
    assert path.endswith("(Showing the nearest 3 of 13 courses on the path.)")
    assert "**CS 240** needs" in path and "**CS 240E** needs" not in path


def test_a_path_to_a_course_without_prerequisites_says_so(catalogue):
    assert get_prerequisite_path("STAT 206").endswith("No course prerequisites are recorded for STAT 206.")
    assert get_prerequisite_path("CS 999") == "CS 999 is not in the course catalogue."


def test_unlocked_courses_say_whether_the_course_is_required_or_one_option(catalogue):
    assert get_unlocked_courses("CS 135").splitlines() == [
        "## Courses that build on CS 135",
        "Each of these has its own other requirements; taking it opens the way, it is not always enough.",
        "**Directly:** CS 240 (required), CS 240E (one of the options)",
        "**2 steps ahead:** CS 341",
        "**3 steps ahead:** CS 486",
    ]
    assert get_unlocked_courses("CS 486") == "No course lists CS 486 among its prerequisites."
