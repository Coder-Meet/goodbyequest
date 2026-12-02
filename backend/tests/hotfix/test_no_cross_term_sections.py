"""
A course with no sections in the requested term returns no sections.

The API used to walk back through older terms and return the first one that
had data, unlabelled: with Winter 2027 selected, CS 383 showed two Winter 2026
sections with seat counts and an Add button. About 8 in 10 courses took that
path. Now a term with no sections is an empty list, which the site shows as
"Not offered this term".
"""

import inspect

import pytest

from coursematch.api import courses
from hotfix_helpers import load_uw


class FakeUw:
    """Stands in for the UW API: data per term, and a record of what was asked."""

    def __init__(self, by_term):
        self.by_term = by_term
        self.asked = []

    def __call__(self, subject, catalog, term):
        self.asked.append((subject, catalog, term))
        return self.by_term.get(term)


@pytest.fixture
def uw(monkeypatch):
    def install(by_term):
        fake = FakeUw(by_term)
        monkeypatch.setattr(courses, "get_schedule_by_course", fake)
        return fake
    return install


OLDER_TERMS = ["1265", "1261", "1259", "1255", "1251"]


def test_no_sections_this_term_is_an_empty_list_even_when_older_terms_have_some(uw):
    older = load_uw("1271_ECE_457C")  # any real payload: it must never be returned for another term
    fake = uw({term: older for term in OLDER_TERMS})
    assert courses._fetch_live_sections("CS 383", term_override="1271") == []
    assert fake.asked == [("CS", "383", "1271")], "only the requested term is ever asked for"


@pytest.mark.parametrize("answer", [None, [], {}, "error"])
def test_an_empty_or_odd_upstream_answer_is_an_empty_list(uw, answer):
    uw({"1271": answer})
    assert courses._fetch_live_sections("CS 383", term_override="1271") == []


def test_the_default_term_is_the_configured_one_not_a_list(uw, monkeypatch):
    monkeypatch.setattr(courses.settings, "term_code", "1271")
    fake = uw({})
    assert courses._fetch_live_sections("CS 383") == []
    assert fake.asked == [("CS", "383", "1271")]


def test_live_sections_for_the_requested_term_come_out_in_the_stored_shape(uw):
    uw({"1271": load_uw("1271_ECE_457C")})
    found = courses._fetch_live_sections("ECE 457C", term_override="1271")
    assert [(s.section_code, s.component, s.day_pattern, s.start_time, s.end_time) for s in found] == [
        ("LEC 001", "LEC", "TTh", "14:30", "15:50"),
        ("TUT 101", "TUT", "M", "19:00", "19:50"),
    ]
    lecture = found[0]
    assert lecture.id == 7490 and lecture.course_id == "ECE 457C"
    assert lecture.date_start == "2027-01-11" and lecture.date_end == "2027-04-12"
    assert lecture.professor == "TBA"  # UW sends no instructors


def test_a_class_that_cannot_be_parsed_is_skipped_not_fatal(uw):
    payload = load_uw("1271_ECE_457C")
    uw({"1271": [{"classNumber": None}] + payload})
    assert [s.section_code for s in courses._fetch_live_sections("ECE 457C", term_override="1271")] == ["LEC 001", "TUT 101"]


@pytest.mark.parametrize("course_id", ["", "CS", "CS 135 X", "   "])
def test_a_malformed_course_code_asks_nothing(uw, course_id):
    fake = uw({"1271": load_uw("1271_ECE_457C")})
    assert courses._fetch_live_sections(course_id, term_override="1271") == []
    assert fake.asked == []


def test_the_sections_endpoint_returns_nothing_for_a_course_not_offered_this_term(uw, monkeypatch):
    fake = uw({term: load_uw("1271_ECE_457C") for term in OLDER_TERMS})
    monkeypatch.setattr(courses, "_get_db_sections", lambda cid, term_code=None: [])
    monkeypatch.setattr(courses, "_get_section_age", lambda cid, tc: None)
    reply = courses.get_course_sections("cs 383", term="1271")
    assert reply.sections == []
    assert {term for _, _, term in fake.asked} == {"1271"}


def test_no_list_of_fallback_terms_is_left_in_the_module():
    source = inspect.getsource(courses)
    for term in OLDER_TERMS:
        assert f'"{term}"' not in source and f"'{term}'" not in source, term
