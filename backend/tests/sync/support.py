"""Support for the sync tests: UW OpenData at its real URLs, and reads of what the jobs stored.

The class lists are the recorded ClassSchedules responses (tests/fixtures/
uw_class_schedules), served under their numeric course ids as the bulk sync
asks for them. The course lists (/v3/Courses/{term}) are CONSTRUCTED: one entry
per listing with the fields the sync reads, matching the recordings' course ids
and offer numbers (CS 687 and CM 730 share 000626 as offers 1 and 2).
Synthetic courses (`synthetic_term`) are for tests that need many courses.
The catalogue's course lists (`catalog_course`, `serve_catalog`) are constructed too.
"""

from dataclasses import dataclass, field
from typing import Any

import responses
from sqlalchemy import Engine, text
from sqlalchemy.engine import Connection

from coursematch.domain.sections import parse_class_schedule
from tests.uw_recordings import UW_BASE_URL, load_recording

TERM = "1271"
# recording -> the listing of each offer number its course id stands for
RECORDED_1271 = {
    "1271_CS_135": {1: "CS 135"},
    "1271_CS_341": {1: "CS 341"},
    "1271_CS_330": {1: "CS 330"},
    "1271_MATH_135": {1: "MATH 135"},
    "1271_ECE_124": {1: "ECE 124"},
    "1271_ECE_250": {1: "ECE 250"},
    "1271_ECE_457C": {1: "ECE 457C"},
    "1271_PSYCH_499A": {1: "PSYCH 499A"},
    "1271_PD_14": {1: "PD 14"},
    "1271_LS_351": {2: "LS 351"},
    "1271_BUS_461AW": {1: "BUS 461AW"},
    "1271_ARCH_655": {1: "ARCH 655"},
    "1271_OPTOM_478": {1: "OPTOM 478"},
    "1271_000626_CS687_CM730": {1: "CS 687", 2: "CM 730"},
}


@dataclass
class UwTerm:
    """One term as UW lists it: its course list and the classes of each numeric course id."""

    term: str
    courses: list[dict[str, Any]] = field(default_factory=list)
    classes: dict[str, list[dict[str, Any]]] = field(default_factory=dict)

    def add(self, course_id: str, items: list[dict[str, Any]], offers: dict[int, str]) -> None:
        self.classes[course_id] = items
        for offer, listing in offers.items():
            subject, catalog = listing.split()
            self.courses.append({
                "courseId": course_id, "courseOfferNumber": offer, "termCode": self.term,
                "subjectCode": subject, "catalogNumber": catalog, "title": f"Title of {listing}",
                "description": f"About {listing}.", "requirementsDescription": f"Prereq: before {listing}",
            })

    def listing_of(self, item: dict[str, Any]) -> str:
        (listing,) = [c["subjectCode"] + " " + c["catalogNumber"] for c in self.courses
                      if c["courseId"] == item["courseId"] and c["courseOfferNumber"] == item["courseOfferNumber"]]
        return listing

    def shared_rows(self) -> dict[int, dict[str, Any]]:
        """What every writer must store for each class: the shared parser's columns."""
        return {item["classNumber"]: parse_class_schedule(item, self.term, self.listing_of(item)).columns()
                for items in self.classes.values() for item in items}


def recorded_term() -> UwTerm:
    uw_term = UwTerm(TERM)
    for recording, offers in RECORDED_1271.items():
        items = load_recording(recording)
        uw_term.add(str(items[0]["courseId"]), items, offers)
    return uw_term


def synthetic_class(course_id: str, class_number: int, *, section: int = 1, enrolled: int = 10) -> dict[str, Any]:
    return {
        "courseId": course_id, "courseOfferNumber": 1, "termCode": TERM, "classSection": section,
        "classNumber": class_number, "courseComponent": "LEC", "associatedClassCode": section,
        "maxEnrollmentCapacity": 50, "enrolledStudents": enrolled,
        "scheduleData": [{
            "classMeetingNumber": 1,
            "scheduleStartDate": "2027-01-11T00:00:00", "scheduleEndDate": "2027-04-12T00:00:00",
            "classMeetingStartTime": "2026-11-19T10:00:00", "classMeetingEndTime": "2026-11-19T11:20:00",
            "classMeetingDayPatternCode": "TR", "classMeetingWeekPatternCode": "NYNYNNN", "locationName": "UW U",
        }],
        "instructorData": None,
    }


def synthetic_term(count: int, *, term: str = TERM, classes_each: int = 2) -> UwTerm:
    """`count` made-up courses SYN 100, SYN 101, ... with `classes_each` classes each."""
    uw_term = UwTerm(term)
    for index in range(count):
        course_id = f"9{index:05d}"
        items = [synthetic_class(course_id, 100_000 + index * 10 + n, section=n + 1) for n in range(classes_each)]
        for item in items:
            item["termCode"] = term
        uw_term.add(course_id, items, {1: f"SYN {100 + index}"})
    return uw_term


class FakeUw:
    """`responses` at UW's base URL. A request nothing answers fails as if UW were down."""

    def __init__(self, mock: responses.RequestsMock):
        self.mock = mock

    def answer(self, path: str, *, json: Any = None, status: int = 200) -> None:
        self.mock.upsert(responses.GET, UW_BASE_URL + path, json=json, status=status)

    def answer_in_turn(self, path: str, *answers: tuple[int, Any]) -> None:
        """Answer `path` with each (status, json) in turn, and with the last one from then on."""
        url = UW_BASE_URL + path
        self.mock.remove(responses.GET, url)
        for status, json in answers:
            self.mock.add(responses.GET, url, status=status, json=json)

    def serve(self, uw_term: UwTerm, *, by_subject: bool = False) -> None:
        """The term's course list, its scheduled course ids and each course id's classes.

        by_subject: also the per-subject course lists the client's course lookup reads (warm cache).
        """
        self.answer(f"/v3/Courses/{uw_term.term}", json=uw_term.courses)
        self.answer(f"/v3/ClassSchedules/{uw_term.term}", json=list(uw_term.classes))
        for course_id, items in uw_term.classes.items():
            self.answer(f"/v3/ClassSchedules/{uw_term.term}/{course_id}", json=items)
        if by_subject:
            for subject in {course["subjectCode"] for course in uw_term.courses}:
                self.answer(f"/v3/Courses/{uw_term.term}/{subject}",
                            json=[c for c in uw_term.courses if c["subjectCode"] == subject])

    def requested(self, path: str) -> int:
        return sum(1 for call in self.mock.calls if call.request.url == UW_BASE_URL + path)

    def paths(self) -> list[str]:
        return [call.request.url.removeprefix(UW_BASE_URL) for call in self.mock.calls]


def section_rows(engine: Engine, term: str) -> dict[int, dict[str, Any]]:
    with engine.connect() as conn:
        rows = conn.execute(text("SELECT * FROM sections WHERE term_code = :term"), {"term": term}).mappings()
        return {row["class_number"]: dict(row) for row in rows}


def job_runs(engine: Engine) -> list[dict[str, Any]]:
    with engine.connect() as conn:
        return [dict(row) for row in conn.execute(text("SELECT * FROM job_runs ORDER BY id")).mappings()]


def catalog_course(subject: str, catalog: str, **fields: object) -> dict[str, object]:
    """One /v3/Courses/{term} entry with the fields the catalogue sync reads."""
    return {"courseId": "000001", "courseOfferNumber": 1,
            "subjectCode": subject, "catalogNumber": catalog, "title": f"{subject} {catalog}",
            "description": None, "requirementsDescription": None, **fields}


def serve_catalog(uw: FakeUw, lists: dict[str, object]) -> None:
    """UW's subjects, its term list, and each term's course list (an int is an HTTP status instead)."""
    uw.answer("/v3/Subjects", json=[{"code": "CS", "name": "Computer Science"}, {"code": "MATH", "name": "Math"}])
    uw.answer("/v3/Terms", json=[{"termCode": term} for term in lists] + [{"termCode": "1199"}])
    for term, answer in lists.items():
        if isinstance(answer, int):
            uw.answer(f"/v3/Courses/{term}", status=answer)
        else:
            uw.answer(f"/v3/Courses/{term}", json=answer)


REJECTED_BY_THE_DATABASE = text("SELECT 1 / 0")


def fail_in_the_database(conn: Connection, *_: object, **__: object) -> int:
    """A write step that fails inside the transaction, as a constraint or a timeout would."""
    return conn.execute(REJECTED_BY_THE_DATABASE).scalar_one()
