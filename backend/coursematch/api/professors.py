"""Professor routes: GET /api/professors/{professor_id}, a professor's page (ratings, courses, reviews).

Also the rules for the ratings every professor answer carries, which the
course routes use too: UWFlow stores ratings as a share (0 to 1), served on a
five-point scale; RateMyProfessors values are served as stored, except where
RateMyProfessors' own stand-ins for "no data" would read as scores. Its copy in
our database holds, for a professor nobody has rated, quality 0, difficulty 0
and would-take-again -1 (0 ratings); for a rated professor, quality and
difficulty from 1 to 5 and would-take-again from 0 to 100, or -1 when no rater
answered that question.
"""

import logging

from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from sqlalchemy import text

from coursematch.database.connection import engine

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/professors", tags=["professors"])


def five_point(share: float | None) -> float | None:
    """A UWFlow rating (a share from 0 to 1) on the five-point scale, to one decimal."""
    return None if share is None else round(float(share) * 5, 1)


def rmp_score(value: float | None, num_ratings: int | None) -> float | None:
    """A RateMyProfessors quality or difficulty (1 to 5) to one decimal; None for a professor nobody rated.

    RateMyProfessors gives an unrated professor 0, which is no score.
    """
    if value is None or value <= 0 or num_ratings == 0:
        return None
    return round(float(value), 1)


def rmp_would_take_again(percent: float | None, num_ratings: int | None) -> float | None:
    """The percent of raters who would take the professor again, to one decimal.

    0 is a real 0 %. A negative value is RateMyProfessors' "unknown", and with
    no ratings there is no percent either.
    """
    if percent is None or percent < 0 or num_ratings == 0:
        return None
    return round(float(percent), 1)


# ── Schemas ────────────────────────────────────────────────────────
class ProfCourseInfo(BaseModel):
    course_id: str
    title: str | None = None


class ProfReview(BaseModel):
    id: int
    course_id: str
    course_comment: str | None = None
    prof_comment: str | None = None
    liked: int | None = None
    prof_clear: int | None = None
    prof_engaging: int | None = None
    created_at: str | None = None


class ProfessorDetailResponse(BaseModel):
    id: int
    name: str
    picture_url: str | None = None
    rating_liked: float | None = None
    rating_clear: float | None = None
    rating_engaging: float | None = None
    uwflow_count: int = 0
    rmp_rating: float | None = None
    rmp_difficulty: float | None = None
    rmp_would_take_again: float | None = None
    rmp_num_ratings: int | None = None
    rmp_department: str | None = None
    courses: list[ProfCourseInfo] = []
    reviews: list[ProfReview] = []


@router.get("/{professor_id}", response_model=ProfessorDetailResponse)
def get_professor_detail(professor_id: int) -> ProfessorDetailResponse:
    """Full professor page: ratings, courses taught, and the 50 newest reviews."""
    with engine.connect() as conn:
        row = conn.execute(
            text("""
                SELECT id, name, picture_url,
                       rating_liked, rating_clear, rating_engaging,
                       filled_count,
                       rmp_rating, rmp_difficulty, rmp_would_take_again,
                       rmp_num_ratings, rmp_department
                FROM professors
                WHERE id = :pid
            """),
            {"pid": professor_id},
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Professor not found")

        course_rows = conn.execute(
            text("""
                SELECT cp.course_id, c.title
                FROM course_professors cp
                LEFT JOIN courses c ON c.course_id = cp.course_id
                WHERE cp.professor_id = :pid
                ORDER BY cp.course_id
            """),
            {"pid": professor_id},
        ).fetchall()

        # reviews.professor_id is a text column.
        review_rows = conn.execute(
            text("""
                SELECT id, course_id, course_comment, prof_comment,
                       liked, prof_clear, prof_engaging, created_at
                FROM reviews
                WHERE professor_id = CAST(:pid AS TEXT)
                ORDER BY created_at DESC NULLS LAST
                LIMIT 50
            """),
            {"pid": professor_id},
        ).fetchall()

    return ProfessorDetailResponse(
        id=row.id,
        name=row.name,
        picture_url=row.picture_url,
        rating_liked=five_point(row.rating_liked),
        rating_clear=five_point(row.rating_clear),
        rating_engaging=five_point(row.rating_engaging),
        uwflow_count=row.filled_count or 0,
        rmp_rating=rmp_score(row.rmp_rating, row.rmp_num_ratings),
        rmp_difficulty=rmp_score(row.rmp_difficulty, row.rmp_num_ratings),
        rmp_would_take_again=rmp_would_take_again(row.rmp_would_take_again, row.rmp_num_ratings),
        rmp_num_ratings=row.rmp_num_ratings,
        rmp_department=row.rmp_department,
        courses=[ProfCourseInfo(course_id=course.course_id, title=course.title) for course in course_rows],
        reviews=[
            ProfReview(
                id=review.id,
                course_id=review.course_id,
                course_comment=review.course_comment,
                prof_comment=review.prof_comment,
                liked=review.liked,
                prof_clear=review.prof_clear,
                prof_engaging=review.prof_engaging,
                created_at=str(review.created_at) if review.created_at else None,
            )
            for review in review_rows
        ],
    )
