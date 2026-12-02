"""UWFlow's GraphQL API: one course's ratings, professors and newest reviews, typed.

UWFlow (uwflow.com) is a student-run site with no published API; its own
front end queries https://uwflow.com/graphql (Hasura). Every failure is raised,
typed, so the sync can count it and fail the run (B-36): the old scraper
returned an empty result on any error and logged GraphQL errors at debug, so a
broken query looked like a quiet month.

Which reviews (decision D-33): the newest REVIEW_LIMIT reviews of a course that
have a comment. Ratings already count every review, comment or not. The rows
stored in March, by code that is not in git, look the same: at most 20 per
course, every one with text.

Three parts of COURSE_QUERY are not in the query committed before: the review
filter and limit (standard Hasura arguments) and `postrequisites`, which fills
course_ratings.leads_to as the March code did. None could be tried against the
live API offline; `full_uwflow_sync --dry-run` tries them without writing.
"""

import datetime as dt
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

import requests

GRAPHQL_URL = "https://uwflow.com/graphql"
REVIEW_LIMIT = 20
TIMEOUT_SECONDS = (5.0, 20.0)  # connect, read

COURSE_QUERY = """
query courseForCourseMatch($code: String!, $reviews: Int!) {
  course(where: {code: {_eq: $code}}) {
    id
    code
    description
    prereqs
    coreqs
    antireqs
    rating { liked easy useful filled_count comment_count }
    postrequisites { postrequisite { code } }
    profs_teaching {
      prof { id code name picture_url rating { liked clear engaging filled_count comment_count } }
    }
    reviews(
      where: {_or: [{course_comment: {_neq: ""}}, {prof_comment: {_neq: ""}}]}
      order_by: {created_at: desc}
      limit: $reviews
    ) {
      id
      liked
      course_easy
      course_useful
      course_comment
      prof_clear
      prof_engaging
      prof_comment
      created_at
      updated_at
      prof { id code name }
    }
  }
}
"""


class UWFlowError(RuntimeError):
    """UWFlow could not answer: a network failure, an HTTP error, or a body that is not JSON."""


class UWFlowQueryError(UWFlowError):
    """UWFlow answered with GraphQL errors: the query no longer fits its schema, or it refused it."""


class UWFlowShapeError(UWFlowError):
    """The answer is JSON, but not shaped the way this module reads it."""


@dataclass(frozen=True)
class CourseRatingData:
    liked: float | None
    easy: float | None
    useful: float | None
    filled_count: int
    comment_count: int


@dataclass(frozen=True)
class ProfRatingData:
    liked: float | None
    clear: float | None
    engaging: float | None
    filled_count: int
    comment_count: int


@dataclass(frozen=True)
class ProfData:
    id: int
    code: str
    name: str
    picture_url: str | None
    rating: ProfRatingData | None  # None for a professor known only from a review

    @property
    def url(self) -> str:
        return f"https://uwflow.com/professor/{self.code}"


@dataclass(frozen=True)
class ReviewData:
    """One review. The scores are UWFlow's numbers (liked 0 or 1, the others 0 to 4)."""

    id: int
    prof_id: int | None
    liked: float | None
    course_easy: float | None
    course_useful: float | None
    prof_clear: float | None
    prof_engaging: float | None
    course_comment: str | None
    prof_comment: str | None
    created_at: dt.datetime | None
    updated_at: dt.datetime | None


@dataclass(frozen=True)
class CourseData:
    id: int
    code: str  # UWFlow's form: "cs341"
    description: str | None
    prereqs: str | None
    coreqs: str | None
    antireqs: str | None
    rating: CourseRatingData
    postrequisites: tuple[str, ...]
    profs_teaching: tuple[ProfData, ...]
    reviews: tuple[ReviewData, ...]
    review_profs: tuple[ProfData, ...]  # professors named by reviews but not in profs_teaching

    @property
    def url(self) -> str:
        return f"https://uwflow.com/course/{self.code}"


def uwflow_code(course_id: str) -> str:
    """Our "CS 341" as UWFlow writes it: "cs341"."""
    return course_id.replace(" ", "").lower()


class UWFlowClient:
    """Looks courses up one at a time; one client (one HTTP session) serves a whole run."""

    def __init__(self, session: requests.Session | None = None, *, review_limit: int = REVIEW_LIMIT):
        self._session = session or requests.Session()
        self._session.headers.update({
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
            "Origin": "https://uwflow.com",
            "Referer": "https://uwflow.com/",
        })
        self._review_limit = review_limit

    def fetch_course(self, course_id: str) -> CourseData | None:
        """The course named `course_id` ("CS 341"), or None when UWFlow has no such course."""
        variables = {"code": uwflow_code(course_id), "reviews": self._review_limit}
        try:
            response = self._session.post(GRAPHQL_URL, json={"query": COURSE_QUERY, "variables": variables},
                                          timeout=TIMEOUT_SECONDS)
        except requests.RequestException as exc:
            raise UWFlowError(f"{course_id}: {type(exc).__name__}") from exc
        if response.status_code != 200:
            raise UWFlowError(f"{course_id}: HTTP {response.status_code}")
        try:
            body = response.json()
        except ValueError as exc:
            raise UWFlowError(f"{course_id}: the answer is not JSON") from exc
        if not isinstance(body, dict):
            raise UWFlowShapeError(f"{course_id}: the answer is a {type(body).__name__}, not an object")
        if body.get("errors"):
            errors = body["errors"] if isinstance(body["errors"], list) else [body["errors"]]
            messages = "; ".join(str(error.get("message", error)) if isinstance(error, dict) else str(error)
                                 for error in errors)
            raise UWFlowQueryError(f"{course_id}: {messages}")
        courses = _field(_mapping(body.get("data"), "data"), "course", list)
        if not courses:
            return None
        try:
            return parse_course(courses[0])
        except UWFlowShapeError as exc:
            raise UWFlowShapeError(f"{course_id}: {exc}") from None


# ── Reading the answer ─────────────────────────────────────────────
def _mapping(value: object, where: str) -> Mapping[str, Any]:
    if not isinstance(value, Mapping):
        raise UWFlowShapeError(f"{where} is {type(value).__name__}, not an object")
    return value


def _field(data: Mapping[str, Any], name: str, kind: type | tuple[type, ...], *, optional: bool = False) -> Any:
    value = data.get(name)
    if value is None and optional:
        return None
    if isinstance(value, bool) or not isinstance(value, kind):
        raise UWFlowShapeError(f"{name} is {value!r}")
    return value


def _number(data: Mapping[str, Any], name: str) -> float | None:
    value = _field(data, name, (int, float), optional=True)
    return None if value is None else float(value)


def _count(data: Mapping[str, Any], name: str) -> int:
    return _field(data, name, int, optional=True) or 0


def _text(data: Mapping[str, Any], name: str) -> str | None:
    return _field(data, name, str, optional=True)


def _timestamp(data: Mapping[str, Any], name: str) -> dt.datetime | None:
    value = _text(data, name)
    if value is None:
        return None
    try:
        stamp = dt.datetime.fromisoformat(value)
    except ValueError:
        raise UWFlowShapeError(f"{name} is {value!r}") from None
    # UWFlow answers in UTC ("+00:00"); a time without an offset is taken as UTC too.
    return stamp if stamp.tzinfo is not None else stamp.replace(tzinfo=dt.UTC)


def _prof(data: Mapping[str, Any], *, rated: bool) -> ProfData:
    rating = None
    if rated and data.get("rating") is not None:
        values = _mapping(data["rating"], "prof rating")
        rating = ProfRatingData(_number(values, "liked"), _number(values, "clear"), _number(values, "engaging"),
                                _count(values, "filled_count"), _count(values, "comment_count"))
    return ProfData(_field(data, "id", int), _field(data, "code", str), _field(data, "name", str),
                    _text(data, "picture_url") if rated else None, rating)


def _review(data: Mapping[str, Any]) -> ReviewData:
    prof = data.get("prof")
    return ReviewData(
        id=_field(data, "id", int),
        prof_id=None if prof is None else _field(_mapping(prof, "review prof"), "id", int),
        liked=_number(data, "liked"),
        course_easy=_number(data, "course_easy"),
        course_useful=_number(data, "course_useful"),
        prof_clear=_number(data, "prof_clear"),
        prof_engaging=_number(data, "prof_engaging"),
        course_comment=_text(data, "course_comment"),
        prof_comment=_text(data, "prof_comment"),
        created_at=_timestamp(data, "created_at"),
        updated_at=_timestamp(data, "updated_at"),
    )


def parse_course(value: object) -> CourseData:
    """One `course` object of the answer, checked field by field."""
    data = _mapping(value, "course")
    rating = _mapping(data.get("rating") or {}, "rating")
    # Keyed by id: a professor listed twice would make the bulk upsert touch one row twice.
    teaching: dict[int, ProfData] = {}
    for entry in _field(data, "profs_teaching", list):
        prof = _mapping(entry, "profs_teaching entry").get("prof")
        if prof is not None:
            parsed = _prof(_mapping(prof, "prof"), rated=True)
            teaching.setdefault(parsed.id, parsed)
    reviews: list[ReviewData] = []
    review_profs: dict[int, ProfData] = {}
    for entry in _field(data, "reviews", list):
        review = _mapping(entry, "review")
        reviews.append(_review(review))
        if review.get("prof") is not None:
            prof = _prof(_mapping(review["prof"], "review prof"), rated=False)
            if prof.id not in teaching:
                review_profs.setdefault(prof.id, prof)
    postrequisites = tuple(
        _field(_mapping(_mapping(entry, "postrequisites entry").get("postrequisite"), "postrequisite"), "code", str)
        for entry in _field(data, "postrequisites", list)
    )
    return CourseData(
        id=_field(data, "id", int),
        code=_field(data, "code", str),
        description=_text(data, "description"),
        prereqs=_text(data, "prereqs"),
        coreqs=_text(data, "coreqs"),
        antireqs=_text(data, "antireqs"),
        rating=CourseRatingData(_number(rating, "liked"), _number(rating, "easy"), _number(rating, "useful"),
                                _count(rating, "filled_count"), _count(rating, "comment_count")),
        postrequisites=postrequisites,
        profs_teaching=tuple(teaching.values()),
        reviews=tuple(reviews),
        review_profs=tuple(review_profs.values()),
    )
