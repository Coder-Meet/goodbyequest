"""The nightly rebuild of course_graph and of the search vectors (B-24), on the disposable database."""

import pytest
from sqlalchemy import text
from sqlalchemy.exc import OperationalError

from coursematch.database import graph
from coursematch.database.graph import (
    GraphRebuildRefused,
    populate_course_graph,
    populate_search_vectors,
)
from tests.derived.catalogue import (
    CS_341,
    CS_486,
    add_course,
    add_courses,
    add_uwflow_requirements,
    course_row,
    edges,
    job_runs,
)

CS_341_PREREQUISITES = {
    ("CS 240", "CS 341", "prereq", "OR", 1, 1), ("CS 240E", "CS 341", "prereq", "OR", 1, 1),
    ("CS 245", "CS 341", "prereq", "OR", 1, 2), ("CS 245E", "CS 341", "prereq", "OR", 1, 2),
    ("SE 212", "CS 341", "prereq", "OR", 1, 2),
    ("MATH 239", "CS 341", "prereq", "OR", 1, 3), ("MATH 249", "CS 341", "prereq", "OR", 1, 3),
    ("STAT 206", "CS 341", "prereq", "OR", 1, 4), ("STAT 230", "CS 341", "prereq", "OR", 1, 4),
    ("STAT 240", "CS 341", "prereq", "OR", 1, 4),
    ("CS 231", "CS 341", "antireq", None, None, None), ("ECE 406", "CS 341", "antireq", None, None, None),
}


@pytest.fixture
def catalogue(app_database):
    add_courses(app_database, "CS 240", "CS 240E", "CS 245", "CS 245E", "SE 212", "MATH 239", "MATH 249",
                "STAT 206", "STAT 230", "STAT 231", "STAT 240", "STAT 241", "CS 231", "ECE 406", "SYDE 522")
    add_course(app_database, "CS 341", requirements=CS_341)
    add_course(app_database, "CS 486", requirements=CS_486)
    return app_database


def _insert_edge(engine, source, target, kind="prereq", group_id=None):
    with engine.begin() as conn:
        conn.execute(text("""
            INSERT INTO course_graph (source_course_id, target_course_id, relationship_type, group_id)
            VALUES (:s, :t, :k, :g)
        """), {"s": source, "t": target, "k": kind, "g": group_id})


def test_a_rebuild_stores_choices_as_groups_and_records_the_run(catalogue):
    result = populate_course_graph()

    assert edges(catalogue, "CS 341") == CS_341_PREREQUISITES
    assert edges(catalogue, "CS 486") == {
        ("CS 341", "CS 486", "prereq", "AND", 1, 1),
        ("STAT 206", "CS 486", "coreq", "OR", 1, 1), ("STAT 231", "CS 486", "coreq", "OR", 1, 1),
        ("STAT 241", "CS 486", "coreq", "OR", 1, 1),
        ("SYDE 522", "CS 486", "antireq", None, None, None),
    }
    assert (result.edges, result.courses, result.sources) == (17, 17, {"opendata": 2, "none": 15})
    assert [tuple(run) for run in job_runs(catalogue)] == [("course-graph", "succeeded", 17, None)]


def test_the_split_columns_get_the_antirequisites_and_corequisites(catalogue):
    populate_course_graph()

    cs_341, cs_486 = course_row(catalogue, "CS 341"), course_row(catalogue, "CS 486")
    assert (cs_341.antireqs_text, cs_341.antireqs_courses, cs_341.coreqs_text) == (
        "CS 231, ECE 406", "CS 231, ECE 406", None)
    assert (cs_486.antireqs_text, cs_486.antireqs_courses, cs_486.coreqs_text) == ("SYDE 522", "SYDE 522", None), (
        "a corequisite choice stays out of the column the schedule warnings read")
    assert cs_341.prereqs_text == CS_341, "the catalogue's sentence is the source and is left as it is"


def test_stale_edges_and_edges_to_things_that_are_not_courses_are_gone_after_a_rebuild(catalogue):
    _insert_edge(catalogue, "FALL 201", "CS 341")
    _insert_edge(catalogue, "CS 245", "CS 486")
    _insert_edge(catalogue, "LEC 001", "CS 486", kind="antireq")

    populate_course_graph()

    assert edges(catalogue) == CS_341_PREREQUISITES | edges(catalogue, "CS 486")
    assert ("CS 245", "CS 486", "prereq", "AND", None, None) not in edges(catalogue)
    assert not {edge for edge in edges(catalogue) if edge[0] in {"FALL 201", "LEC 001"}}


def test_a_second_rebuild_writes_the_same_graph_and_changes_no_column(catalogue):
    first = populate_course_graph()
    before = edges(catalogue)

    second = populate_course_graph()

    assert edges(catalogue) == before
    assert (first.courses_updated, second.courses_updated) == (2, 0)


def test_changed_text_changes_the_graph_and_the_columns(catalogue):
    populate_course_graph()
    with catalogue.begin() as conn:
        conn.execute(text("UPDATE courses SET prereqs_text = 'Prereq: CS 341 or STAT 231' WHERE course_id = 'CS 486'"))

    result = populate_course_graph()

    assert edges(catalogue, "CS 486") == {("CS 341", "CS 486", "prereq", "OR", 1, 1),
                                         ("STAT 231", "CS 486", "prereq", "OR", 1, 1)}
    cs_486 = course_row(catalogue, "CS 486")
    assert (cs_486.antireqs_text, cs_486.antireqs_courses, cs_486.coreqs_text) == (None, None, None)
    assert result.courses_updated == 1


def test_the_same_course_in_two_groups_is_two_edges(app_database):
    """Needs the unique key with group_id (migration 0008): the old key allowed one row per pair."""
    add_courses(app_database, "BUS 398W", "BUS 121W", "MSCI 311")
    add_course(app_database, "BUS 488W", requirements="Prereq: BUS 398W or (BUS 121W; MSCI 311)")

    populate_course_graph()

    assert edges(app_database, "BUS 488W") == {
        ("BUS 398W", "BUS 488W", "prereq", "OR", 1, 1), ("BUS 121W", "BUS 488W", "prereq", "OR", 1, 1),
        ("BUS 398W", "BUS 488W", "prereq", "OR", 1, 2), ("MSCI 311", "BUS 488W", "prereq", "OR", 1, 2),
    }


def test_uwflow_requirements_are_used_for_a_course_the_catalogue_has_no_sentence_for(app_database):
    add_courses(app_database, "CS 240", "CS 240E", "CS 231")
    add_course(app_database, "CS 341")
    add_uwflow_requirements(app_database, "CS 341", prereqs="CS240 or CS240E; Honours students only.",
                            antireqs="CS231")
    add_course(app_database, "CS 350", requirements="Prereq: CS 240")
    add_uwflow_requirements(app_database, "CS 350", prereqs="CS231")

    result = populate_course_graph()

    assert edges(app_database, "CS 341") == {("CS 240", "CS 341", "prereq", "OR", 1, 1),
                                            ("CS 240E", "CS 341", "prereq", "OR", 1, 1),
                                            ("CS 231", "CS 341", "antireq", None, None, None)}
    assert edges(app_database, "CS 350") == {("CS 240", "CS 350", "prereq", "AND", 1, 1)}, "UW's sentence wins"
    assert result.sources == {"uwflow": 1, "opendata": 1, "none": 3}
    assert course_row(app_database, "CS 341").antireqs_courses == "CS 231"


def test_a_rebuild_that_finds_no_edges_fails_and_leaves_the_graph_alone(app_database):
    add_courses(app_database, "CS 240", "CS 341")
    _insert_edge(app_database, "CS 240", "CS 341", group_id=1)

    with pytest.raises(GraphRebuildRefused, match="gave 0 edges, against 1"):
        populate_course_graph()

    assert edges(app_database) == {("CS 240", "CS 341", "prereq", "AND", None, 1)}
    (run,) = job_runs(app_database)
    assert (run.job, run.status) == ("course-graph", "failed")
    assert run.error.startswith("GraphRebuildRefused")


def test_a_rebuild_that_would_lose_more_than_half_the_graph_writes_nothing(catalogue):
    populate_course_graph()
    for number in range(30):
        _insert_edge(catalogue, "CS 240", f"CS 9{number:02d}")
    with catalogue.begin() as conn:
        conn.execute(text("UPDATE courses SET antireqs_text = 'kept' WHERE course_id = 'CS 341'"))

    with pytest.raises(GraphRebuildRefused, match="gave 17 edges, against 47"):
        populate_course_graph()

    assert len(edges(catalogue)) == 47
    assert course_row(catalogue, "CS 341").antireqs_text == "kept"
    assert populate_course_graph(min_kept_share=0).edges == 17


def test_a_rebuild_waits_for_anyone_still_writing_the_graph(catalogue):
    """Another rebuild, or any writer, still open: the rebuild waits instead of mixing its rows with theirs."""
    with catalogue.connect() as other, other.begin():
        other.execute(text("INSERT INTO course_graph (source_course_id, target_course_id, relationship_type) "
                           "VALUES ('CS 240', 'CS 999', 'prereq')"))
        with catalogue.connect() as conn, conn.begin():
            conn.execute(text("SET LOCAL lock_timeout = '200ms'"))
            with pytest.raises(OperationalError, match="lock timeout"):
                graph.rebuild_course_graph(conn)


# ── Search vectors ─────────────────────────────────────────────────
def _vector_matches(engine, course_id):
    with engine.connect() as conn:
        return conn.execute(text("""
            SELECT search_vector = to_tsvector('english', course_id || ' ' || coalesce(title, '') || ' '
                                                          || coalesce(description, ''))
            FROM courses WHERE course_id = :cid
        """), {"cid": course_id}).scalar_one()


def test_search_vectors_that_drifted_from_their_text_are_recomputed_and_others_left(app_database):
    add_course(app_database, "CS 135", title="Designing Functional Programs", description="Racket.")
    add_course(app_database, "CS 136", title="Algorithm Design", description="C programs.")
    add_course(app_database, "CS 137", title="Programming Principles", description=None)
    assert populate_search_vectors() == 3, "new rows have no vector yet"
    with app_database.begin() as conn:
        conn.execute(text("UPDATE courses SET title = 'Functional Programs' WHERE course_id = 'CS 135'"))
        conn.execute(text("UPDATE courses SET search_vector = to_tsvector('english', 'stale') "
                          "WHERE course_id = 'CS 137'"))

    assert populate_search_vectors() == 2

    assert all(_vector_matches(app_database, cid) for cid in ("CS 135", "CS 136", "CS 137"))
    assert populate_search_vectors() == 0
    assert [tuple(run) for run in job_runs(app_database)] == [
        ("search-vectors", "succeeded", 3, None), ("search-vectors", "succeeded", 2, None),
        ("search-vectors", "succeeded", 0, None),
    ]
