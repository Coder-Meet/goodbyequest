"""The columns the rebuild writes, read by the schedule screen's warnings (coursematch/api/schedules.py)."""

import pytest
from sqlalchemy.orm import Session

from coursematch.api.schedules import ScheduleSectionInfo, _detect_warnings
from coursematch.database.graph import populate_course_graph
from tests.derived.catalogue import CS_486, add_course, add_courses


@pytest.fixture
def rebuilt(app_database):
    add_courses(app_database, "CS 341", "STAT 206", "STAT 231", "STAT 241", "SYDE 522", "CS 136L", "ACTSC 391",
                "KIN 104L", "AE 392", "CIVE 392", "GEOE 392", "ENVE 392", "MATH 600", "MATH 692")
    add_course(app_database, "CS 486", requirements=CS_486)
    add_course(app_database, "CS 136", requirements="Prereq: CS 135. Coreq: CS 136L. Antireq: CS 146")
    add_course(app_database, "ACTSC 446", requirements="Prereq: ACTSC 231. Coreq: ACTSC 391.")
    add_course(app_database, "CS 146", requirements="Antireq: CS 136")
    add_course(app_database, "KIN 104", requirements="Coreq: KIN 104L (for Kinesiology Majors only).")
    add_course(app_database, "CIVE 230", requirements="Coreq: AE/CIVE/GEOE/ENVE 392")
    add_course(app_database, "MATH 674", requirements="Coreq: MATH 600 and MATH 692")
    populate_course_graph()
    return app_database


def warnings_for(engine, *course_ids: str) -> list[str]:
    items = [ScheduleSectionInfo(schedule_course_id=index, section_id=index, course_id=course_id,
                                 section_code="LEC 001")
             for index, course_id in enumerate(course_ids, start=1)]
    with Session(engine) as db:
        return _detect_warnings(items, db, term_code="1271")


def test_a_student_who_took_one_of_the_corequisite_options_is_not_warned(rebuilt):
    assert warnings_for(rebuilt, "CS 486", "STAT 231") == []


def test_a_student_who_took_one_of_the_cross_listed_codes_is_not_warned(rebuilt):
    """The warnings would read "AE/CIVE/GEOE/ENVE 392" as ENVE 392 alone."""
    assert warnings_for(rebuilt, "CIVE 230", "CIVE 392") == []


def test_a_strictly_required_corequisite_still_warns(rebuilt):
    assert warnings_for(rebuilt, "CS 136") == ["CS 136L is a corequisite for CS 136, but it is not on your schedule."]
    assert warnings_for(rebuilt, "CS 136", "CS 136L") == []


def test_a_four_letter_subject_is_warned_by_its_own_code(rebuilt):
    assert warnings_for(rebuilt, "MATH 674", "MATH 692") == [
        "MATH 600 is a corequisite for MATH 674, but it is not on your schedule."]


def test_a_corequisite_only_some_students_need_warns_no_one(rebuilt):
    assert warnings_for(rebuilt, "KIN 104") == []


def test_a_five_letter_subject_never_becomes_a_warning_about_a_code_that_is_not_a_course(rebuilt):
    assert warnings_for(rebuilt, "ACTSC 446") == []


def test_antirequisites_on_one_schedule_warn_once(rebuilt):
    assert warnings_for(rebuilt, "CS 136", "CS 136L", "CS 146") == ["CS 136 and CS 146 are antirequisites."]
