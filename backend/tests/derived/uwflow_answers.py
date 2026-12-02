"""UWFlow GraphQL answers, shaped as the live API answers the query in coursematch/pipeline/scrapers/uwflow.py.

The shape follows the fields that query asks for; the values are made up.
`serve` plays them back with `responses` at UWFlow's real address.
"""

import json
from collections.abc import Callable, Mapping
from typing import Any

import responses

from coursematch.pipeline.scrapers.uwflow import GRAPHQL_URL


def prof(prof_id: int, code: str, name: str, *, rated: bool = True) -> dict[str, Any]:
    entry: dict[str, Any] = {"id": prof_id, "code": code, "name": name}
    if rated:
        entry.update(picture_url=f"https://example.invalid/{code}.jpg",
                     rating={"liked": 0.75, "clear": 0.5, "engaging": 1.0, "filled_count": 8, "comment_count": 3})
    return entry


def review(review_id: int, *, prof_entry: Mapping[str, Any] | None = None, course_comment: str | None = "Fair.",
           prof_comment: str | None = None, liked: int | None = 1, easy: int | None = 2,
           created_at: str = "2026-03-18T18:53:52.45698+00:00") -> dict[str, Any]:
    return {
        "id": review_id, "liked": liked, "course_easy": easy, "course_useful": 3, "course_comment": course_comment,
        "prof_clear": 4, "prof_engaging": 0, "prof_comment": prof_comment, "created_at": created_at,
        "updated_at": created_at, "prof": None if prof_entry is None else {
            key: prof_entry[key] for key in ("id", "code", "name")},
    }


def course(code: str, uwflow_id: int, *, reviews: list[dict[str, Any]] | None = None,
           profs: list[dict[str, Any]] | None = None, postrequisites: tuple[str, ...] = ()) -> dict[str, Any]:
    return {
        "id": uwflow_id, "code": code, "description": f"About {code}.",
        "prereqs": "CS240 or CS240E", "coreqs": None, "antireqs": "CS231",
        "rating": {"liked": 0.87, "easy": 0.25, "useful": 0.9, "filled_count": 737, "comment_count": 120},
        "postrequisites": [{"postrequisite": {"code": code}} for code in postrequisites],
        "profs_teaching": [{"prof": entry} for entry in profs or []],
        "reviews": reviews or [],
    }


def answer(*courses: dict[str, Any]) -> dict[str, Any]:
    return {"data": {"course": list(courses)}}


def serve(mock: responses.RequestsMock, answers: Mapping[str, object] | Callable[[str], object]) -> list[str]:
    """Answer each lookup by its UWFlow code; returns the codes asked, in order.

    A value is the JSON body to answer with, an exception to raise, an int
    HTTP status with an empty body, or a function called at each lookup for
    one of those. A code with no answer gets an empty list (not on UWFlow).
    """
    asked: list[str] = []

    def reply(request: Any) -> tuple[int, dict[str, str], str]:
        code = json.loads(request.body)["variables"]["code"]
        asked.append(code)
        value = answers(code) if callable(answers) else answers.get(code, answer())
        if callable(value):
            value = value()
        if isinstance(value, BaseException):
            raise value
        if isinstance(value, int):
            return value, {}, ""
        return 200, {"Content-Type": "application/json"}, json.dumps(value)

    mock.add_callback(responses.POST, GRAPHQL_URL, callback=reply)
    return asked
