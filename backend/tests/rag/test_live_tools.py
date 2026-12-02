"""The tools that ask UW live, on recorded UW responses (B-02 live-lookup parser, B-08 typed results, B-13 terms).

live_api_lookup reads classes through WP-02's get_class_schedule and parses them
with WP-03's parse_class_schedule; a failure says UW is unavailable instead of
looking like "no classes"; an inactive term is never asked about.
"""

from typing import Any

import pytest

from coursematch.rag import tools
from tests.rag.conftest import run_config
from tests.uw_recordings import UW_BASE_URL, load_class_schedule

CS_COURSES = [{"courseId": "012040", "courseOfferNumber": 1, "catalogNumber": "135", "subjectCode": "CS",
               "termCode": "1271", "title": "Designing Functional Programs"}]


@pytest.fixture
def uw(recorded_uw, fresh_uw):
    """UW as recorded, with CS's course list for Winter 2027 and CS 135's classes at their numeric path."""
    recorded_uw.get(f"{UW_BASE_URL}/v3/Courses/1271/CS", json=CS_COURSES)
    recorded_uw.get(f"{UW_BASE_URL}/v3/ClassSchedules/1271/012040", json=load_class_schedule("1271", "CS", "135"))
    return recorded_uw


def live(course_id: str = "CS 135", **config: Any) -> str:
    return tools.live_api_lookup.invoke({"course_id": course_id}, config=run_config(**config))


def test_live_classes_are_parsed_by_the_shared_parser_with_every_meeting(uw):
    reply = live()
    assert reply.startswith("## CS 135 in Winter 2027 (1271): 4 class(es), live from UW (fetched ")
    assert "- **LEC 001** (section_id=5757): TTh 11:30-12:50 UW U | TBA | 29/125 enrolled, 96 open" in reply
    assert "- **TST 201** (section_id=5760): W 19:00-20:50 UW U; T 16:30-18:20 UW U" in reply, "both meetings"
    assert reply.index("LEC 001") < reply.index("TST 201") < reply.index("TUT 101") < reply.index("TUT 102")


def test_an_upstream_failure_is_not_reported_as_no_classes(recorded_uw, fresh_uw):
    reply = live()  # nothing recorded for the course list: UW does not answer
    assert reply == ("UW is unavailable right now, so the live classes for CS 135 in Winter 2027 (1271) "
                     "could not be fetched. Use the stored data tools.")


def test_a_course_uw_does_not_list_that_term(uw):
    reply = live("CS 999")
    assert reply.startswith("UW has no classes for CS 999 in Winter 2027 (1271)")


def test_uw_rate_limiting_says_so(recorded_uw, fresh_uw):
    recorded_uw.get(f"{UW_BASE_URL}/v3/Courses/1271/CS", status=429, headers={"Retry-After": "120"})
    assert live().startswith("UW's API is busy right now")


def test_an_inactive_term_is_never_asked_about(uw):
    reply = live(term="1261")
    assert reply.startswith("Winter 2026 (1261) is not an active term") and "sql_schedule_search" in reply
    assert len(uw.calls) == 0


def test_a_class_uw_sends_in_a_shape_the_parser_refuses_is_counted_not_shown(recorded_uw, fresh_uw):
    classes = load_class_schedule("1271", "CS", "135")
    classes[1] = {**classes[1], "classNumber": None}
    recorded_uw.get(f"{UW_BASE_URL}/v3/Courses/1271/CS", json=CS_COURSES)
    recorded_uw.get(f"{UW_BASE_URL}/v3/ClassSchedules/1271/012040", json=classes)
    reply = live()
    assert "3 class(es)" in reply and "(1 class(es) UW listed could not be read and are not shown.)" in reply


EXAMS = [
    {"subjectCode": "CS", "catalogNumber": "135", "section": "001", "day": "Mon", "date": "2027-04-12T00:00:00",
     "startTime": "09:00:00", "endTime": "11:30:00", "location": "PAC 1, 2, 3", "examNotes": ""},
    {"subjectCode": "CS", "catalogNumber": "136", "section": "001", "day": "Tue", "date": "2027-04-13T00:00:00",
     "startTime": "16:00:00", "endTime": "18:30:00", "location": "PAC 4", "examNotes": "Bring ID"},
    {"subjectCode": "MATH", "catalogNumber": "135", "section": "002", "day": "Wed", "date": "2027-04-14T00:00:00",
     "startTime": "12:30:00", "endTime": "15:00:00", "location": "M3 1006", "examNotes": None},
]


def exams(**args: Any) -> str:
    return tools.live_exam_api_lookup.invoke(args, config=run_config())


def test_live_exams_for_one_course(recorded_uw, fresh_uw):
    recorded_uw.get(f"{UW_BASE_URL}/v3/ExamSchedules/1271", json=EXAMS)
    assert exams(course_id="cs 135") == ("**Live exam schedule from UW, Winter 2027 (1271):**\n"
                                         "- CS 135 (section 001): Mon 2027-04-12 09:00-11:30 @ PAC 1, 2, 3")


def test_live_exams_for_a_subject(recorded_uw, fresh_uw):
    recorded_uw.get(f"{UW_BASE_URL}/v3/ExamSchedules/1271", json=EXAMS)
    reply = exams(course_id="CS")
    assert "CS 135" in reply and "CS 136 (section 001): Tue 2027-04-13 16:00-18:30 @ PAC 4 | notes: Bring ID" in reply
    assert "MATH" not in reply


def test_live_exams_when_uw_is_down(recorded_uw, fresh_uw):
    assert exams(course_id="CS 135").startswith("UW is unavailable right now, so the live exam schedule")
