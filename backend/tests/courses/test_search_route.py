"""GET /api/courses/search: one scan for the page and its total, descriptions matched by their words (B-46)."""

from sqlalchemy import text

from coursematch.domain.sections import mark_removed
from tests.courses.course_data import (
    OLD_TERM,
    TERM,
    add_course,
    ago,
    recorded_classes,
    store_classes,
)


def search(client, **params: object) -> dict:
    response = client.get("/api/courses/search", params=params)
    assert response.status_code == 200, response.text
    return response.json()


def found(body: dict) -> list[str]:
    return [course["course_id"] for course in body["results"]]


def test_descriptions_match_by_their_words_and_ids_and_titles_by_any_part(api_client, app_database):
    add_course(app_database, "PHYS 121", title="Mechanical Motion",
               description="Introductory physics: kinematics and forces.")
    add_course(app_database, "CS 135", title="Designing Functional Programs", description="An introduction to code.")

    assert found(search(api_client, q="forces")) == ["PHYS 121"]  # a word of the description
    assert found(search(api_client, q="force")) == ["PHYS 121"]  # the same word, stemmed
    # "cs" is inside "physics" and "kinematics": that no longer matches a description.
    assert found(search(api_client, q="cs")) == ["CS 135"]
    assert found(search(api_client, q="func")) == ["CS 135"]  # any part of a title still matches
    assert found(search(api_client, q="cs135")) == ["CS 135"]  # the id, with the space put back


def test_the_total_counts_every_match_whichever_page_is_asked_for(api_client, app_database):
    for number in range(101, 106):
        add_course(app_database, f"STAT {number}", title=f"Statistics {number}")
    add_course(app_database, "ECON 101", title="Microeconomics")

    first = search(api_client, q="stat", limit=2, sort_by="code")
    last = search(api_client, q="stat", limit=2, offset=4, sort_by="code")
    past_the_end = search(api_client, q="stat", limit=2, offset=10)
    nothing = search(api_client, q="zzzz")

    assert (found(first), first["total"]) == (["STAT 101", "STAT 102"], 5)
    assert (found(last), last["total"]) == (["STAT 105"], 5)
    assert (found(past_the_end), past_the_end["total"]) == ([], 5)
    assert (found(nothing), nothing["total"]) == ([], 0)


def test_offered_in_a_term_means_sections_still_listed_in_that_term(api_client, app_database):
    for course_id in ("CS 135", "CS 136", "CS 137"):
        add_course(app_database, course_id)
    store_classes(app_database, "CS 135", recorded_classes("CS 135"), fetched_at=ago(60))
    store_classes(app_database, "CS 136", recorded_classes("CS 135", OLD_TERM), fetched_at=ago(60), term=OLD_TERM)
    renumbered = recorded_classes("ECE 457C")
    store_classes(app_database, "CS 137", renumbered, fetched_at=ago(60))
    with app_database.begin() as conn:  # UW stopped listing every class of CS 137
        mark_removed(conn, TERM, "CS 137", [1], fetched_at=ago(30))

    assert found(search(api_client, q="CS", offered_term=True, term=TERM, sort_by="code")) == ["CS 135"]
    assert found(search(api_client, q="CS", offered_term=True, term=OLD_TERM, sort_by="code")) == ["CS 136"]
    assert found(search(api_client, q="CS", offered_term=True, sort_by="code")) == ["CS 135"]  # the default term


def test_a_professor_filter_looks_at_the_terms_listed_sections_only(api_client, app_database):
    add_course(app_database, "CS 135")
    add_course(app_database, "CS 136")
    store_classes(app_database, "CS 135", recorded_classes("CS 135"), fetched_at=ago(60))
    store_classes(app_database, "CS 136", recorded_classes("CS 135", OLD_TERM), fetched_at=ago(60), term=OLD_TERM)
    with app_database.begin() as conn:
        conn.execute(text("UPDATE sections SET instructor = 'Ada Example'"))

    assert found(search(api_client, professor="ada", term=TERM)) == ["CS 135"]
    assert found(search(api_client, professor="ada", term=OLD_TERM)) == ["CS 136"]

    with app_database.begin() as conn:  # UW stopped listing every class of CS 135
        mark_removed(conn, TERM, "CS 135", [1], fetched_at=ago(30))

    assert found(search(api_client, professor="ada", term=TERM)) == []
