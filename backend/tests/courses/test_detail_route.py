"""GET /api/courses/{course_id}/detail and GET /api/courses/{course_id}: our own data whatever UW does (B-08)."""

from sqlalchemy import text

from coursematch.api.uw_api_pool import UwStatus
from tests.courses.course_data import (
    TERM,
    add_course,
    ago,
    course_url,
    failed,
    ok,
    recorded_classes,
    store_classes,
)


def add_professor_with_review(engine, *, course_id: str, professor_id: int, name: str) -> None:
    with engine.begin() as conn:
        conn.execute(text("""
            INSERT INTO professors (id, code, name, rating_liked, rating_clear, rating_engaging, filled_count)
            VALUES (:pid, :code, :name, 0.8, 0.6, 0.7, 9)
        """), {"pid": professor_id, "code": f"prof_{professor_id}", "name": name})
        conn.execute(text("""
            INSERT INTO reviews (id, course_id, professor_id, course_comment, course_easy, course_useful, liked,
                                 created_at)
            VALUES (:rid, :cid, :pid, 'Clear lectures.', '3', '4', '1', '2026-03-09 18:22:10.166073')
        """), {"rid": professor_id * 10, "cid": course_id, "pid": str(professor_id)})


def test_the_course_page_is_served_when_uw_is_down(api_client, app_database, uw):
    add_course(app_database, "CS 135", title="Designing Functional Programs", rating_liked=0.9)
    add_professor_with_review(app_database, course_id="CS 135", professor_id=7243, name="Trevor Brown")
    classes = recorded_classes("CS 135")
    store_classes(app_database, "CS 135", classes, fetched_at=ago(600))
    uw.answer("CS 135", failed(UwStatus.ERROR))

    response = api_client.get(course_url("CS 135", "/detail"))

    assert response.status_code == 200
    body = response.json()
    assert body["course"]["title"] == "Designing Functional Programs"
    assert body["course"]["rating_liked"] == 4.5
    assert [professor["name"] for professor in body["professors"]] == ["Trevor Brown"]
    assert [(review["course_comment"], review["course_easy"]) for review in body["reviews"]] == [("Clear lectures.", 3)]
    assert (body["term"], body["sections_status"]) == (TERM, "stale")
    assert sorted(section["id"] for section in body["sections"]) == sorted(item["classNumber"] for item in classes)


def test_an_unknown_course_is_a_404_and_asks_uw_nothing(api_client, app_database, uw):
    for route in ("", "/detail"):
        response = api_client.get(course_url("FAKE 999", route))
        assert response.status_code == 404
        assert response.json() == {"detail": "Course 'FAKE 999' not found"}
    assert uw.calls == []


def test_the_base_route_carries_the_terms_sections(api_client, app_database, uw):
    add_course(app_database, "CS 135")
    uw.answer("CS 135", ok(recorded_classes("CS 135")))

    body = api_client.get(course_url("cs 135")).json()

    assert body["course_id"] == "CS 135"
    assert {section["term"] for section in body["sections"]} == {TERM}
    assert len(body["sections"]) == len(recorded_classes("CS 135"))


def test_related_courses_are_the_same_subjects_closest_levels(api_client, app_database, uw):
    """CS 341 relates to CS 291 to CS 391, the closest first; not to the first 8 CS courses by id."""
    for course_id in ("CS 100", "CS 290", "CS 330", "CS 341", "CS 343", "CS 350", "CS 391", "CS 392", "MATH 341"):
        add_course(app_database, course_id)

    related = api_client.get(course_url("CS 341", "/detail")).json()["related_courses"]

    assert [course["course_id"] for course in related] == ["CS 343", "CS 350", "CS 330", "CS 391"]


def test_a_course_below_level_50_relates_to_its_subjects_closest_levels_too(api_client, app_database, uw):
    """PD 14 relates to PD 1 to PD 64; 589 catalogue courses (PD, COOP, transfer codes) sit below level 50."""
    for course_id in ("PD 1", "PD 10", "PD 14", "PD 20", "PD 64", "PD 65"):
        add_course(app_database, course_id)

    related = api_client.get(course_url("PD 14", "/detail")).json()["related_courses"]

    assert [course["course_id"] for course in related] == ["PD 10", "PD 20", "PD 1", "PD 64"]
