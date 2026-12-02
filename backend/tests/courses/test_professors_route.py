"""GET /api/professors/{professor_id}, and the professors of GET /api/courses/{course_id}/professors and /detail."""

from dataclasses import dataclass

import pytest
from sqlalchemy import text

from tests.courses.course_data import add_course, course_url


@dataclass(frozen=True)
class Rmp:
    """A professor's RateMyProfessors columns: quality, difficulty, would take again (%), number of ratings."""

    rating: float | None
    difficulty: float | None
    would_take_again: float | None
    num_ratings: int | None


def add_professor(engine, professor_id: int, rmp: Rmp) -> None:
    with engine.begin() as conn:
        conn.execute(text("""
            INSERT INTO professors (id, code, name, rating_liked, rating_clear, rating_engaging, filled_count,
                                    rmp_rating, rmp_difficulty, rmp_would_take_again, rmp_num_ratings, rmp_department)
            VALUES (:pid, :code, 'Ada Example', 0.5, 0.3, NULL, 4, :rating, :difficulty, :again, :ratings,
                    'Mathematics')
        """), {"pid": professor_id, "code": f"prof_{professor_id}", "rating": rmp.rating,
               "difficulty": rmp.difficulty, "again": rmp.would_take_again, "ratings": rmp.num_ratings})


def test_a_professor_page_has_ratings_courses_and_reviews(api_client, app_database):
    add_course(app_database, "CS 135", title="Designing Functional Programs")
    add_professor(app_database, 2209, Rmp(4.0, 2.25, 85.0, 7))
    with app_database.begin() as conn:
        conn.execute(text("INSERT INTO course_professors (course_id, professor_id) VALUES ('CS 135', 2209)"))
        conn.execute(text("""
            INSERT INTO reviews (id, course_id, professor_id, prof_comment, prof_clear, created_at)
            VALUES (1, 'CS 135', '2209', 'Helpful.', '4', '2026-01-02 10:00:00'),
                   (2, 'CS 135', '2209', NULL, NULL, '2026-02-02 10:00:00')
        """))

    body = api_client.get("/api/professors/2209").json()

    assert (body["rating_liked"], body["rating_clear"], body["rating_engaging"]) == (2.5, 1.5, None)
    assert (body["rmp_rating"], body["rmp_difficulty"], body["rmp_would_take_again"]) == (4.0, 2.2, 85.0)
    assert body["courses"] == [{"course_id": "CS 135", "title": "Designing Functional Programs"}]
    assert [review["id"] for review in body["reviews"]] == [2, 1]  # newest first, comment or not


# The shapes of the professors table (counted on the local copy of production's data, 2026-11-24), and two
# that pin each rule on its own.
RMP_SHAPES = {
    "nobody rated (192 professors)": (Rmp(0.0, 0.0, -1.0, 0), (None, None, None)),
    "rated, none would take again (345)": (Rmp(3.4, 2.1, 0.0, 12), (3.4, 2.1, 0.0)),
    "rated, would-take-again unknown (898)": (Rmp(4.0, 2.5, -1.0, 7), (4.0, 2.5, None)),
    "rated (2,414)": (Rmp(4.0, 2.5, 62.5, 7), (4.0, 2.5, 62.5)),
    "not on RateMyProfessors (386)": (Rmp(None, None, None, None), (None, None, None)),
    "a 0 with ratings behind it": (Rmp(0.0, 0.0, 0.0, 5), (None, None, 0.0)),
    "values without a rating behind them": (Rmp(3.0, 2.0, 50.0, 0), (None, None, None)),
}


@pytest.mark.parametrize(("stored", "served"), RMP_SHAPES.values(), ids=RMP_SHAPES.keys())
def test_ratemyprofessors_stand_ins_for_no_data_are_served_as_null(api_client, app_database, uw, stored, served):
    """RateMyProfessors gives an unrated professor 0 / 0 / -1; a rated one's 0 % would take again is real."""
    add_course(app_database, "CS 135")
    add_professor(app_database, 11, stored)
    with app_database.begin() as conn:
        conn.execute(text("INSERT INTO course_professors (course_id, professor_id) VALUES ('CS 135', 11)"))
        conn.execute(text("INSERT INTO reviews (id, course_id, professor_id) VALUES (1, 'CS 135', '11')"))

    page = api_client.get("/api/professors/11").json()
    (listed,) = api_client.get(course_url("CS 135", "/professors")).json()
    (on_the_course_page,) = api_client.get(course_url("CS 135", "/detail")).json()["professors"]

    for body in (page, listed, on_the_course_page):
        assert (body["rmp_rating"], body["rmp_difficulty"], body["rmp_would_take_again"]) == served


def test_an_unknown_professor_is_a_404(api_client, app_database):
    response = api_client.get("/api/professors/404404")

    assert response.status_code == 404
    assert response.json() == {"detail": "Professor not found"}
