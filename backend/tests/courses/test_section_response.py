"""What a section looks like when served, how a term is checked, and what a refresh decides; no database needed."""

import pytest
from fastapi import HTTPException

from coursematch.api import courses
from coursematch.api.uw_api_pool import UwStatus
from coursematch.domain.sections import parse_class_schedule
from coursematch.domain.terms import NoDefaultTerm, ResolvedTerm, UnknownTerm
from tests.courses.course_data import TERM, failed, ok, recorded_classes


@pytest.mark.parametrize(("raw", "listing"), [
    ("CS 135", "CS 135"), ("  cs   135 ", "CS 135"), ("math239a", "MATH239A"), ("", ""),
])
def test_course_ids_are_read_in_the_stored_form(raw, listing):
    assert courses._listing(raw) == listing


@pytest.mark.parametrize(("stored", "code", "served"), [
    ("TST", "TST 201", "TST"),  # the column, once a new writer stored it
    (None, "LEC 001", "LEC"),  # rows stored before the column: the code's first word
    (None, "LEC 1", "LEC"),
    (None, "1", None),  # Winter 2027 rows of the old sync: the code is only the section number
    (None, "101", None),
    (None, None, None),
])
def test_the_component_is_the_stored_one_or_none_when_the_code_names_none(stored, code, served):
    assert courses._component(stored, code) == served


@pytest.mark.parametrize(("stored", "served"), [
    ("TTh", "TTh"), ("TR", "TTh"), ("R", "Th"), ("MoWe", "MW"), ("MWF", "MWF"), ("TBA", None), ("", None), (None, None),
])
def test_days_are_served_in_the_one_canonical_form(stored, served):
    assert courses._canonical_days(stored) == served


def test_a_parsed_class_is_served_with_its_term_component_number_and_every_meeting():
    item = recorded_classes("ECE 457C")[0]
    row = parse_class_schedule(item, TERM, "ECE 457C")

    section = courses._section_response(row.columns())

    assert (section.id, section.course_id, section.term) == (7490, "ECE 457C", TERM)
    assert (section.section_code, section.component, section.section_number) == ("LEC 001", "LEC", 1)
    assert (section.day_pattern, section.start_time, section.end_time) == ("TTh", "14:30", "15:50")
    assert (section.date_start, section.date_end) == ("2027-01-11", "2027-04-12")
    assert [meeting.model_dump() for meeting in section.meetings] == row.columns()["meetings"]
    assert len(section.meetings) == len(item["scheduleData"])
    assert (section.seats_current, section.seats_capacity, section.is_closed) == (112, 140, False)
    assert section.professor == "TBA"  # UW lists no instructors yet


def test_a_term_this_app_does_not_offer_is_a_400(monkeypatch):
    def unknown(term):
        raise UnknownTerm(term, "is not a term this app offers")

    monkeypatch.setattr(courses, "resolve_term", unknown)

    with pytest.raises(HTTPException) as raised:
        courses.requested_term("1269")
    assert raised.value.status_code == 400
    assert raised.value.detail == "Unknown term: '1269' is not a term this app offers"


def test_no_default_term_is_a_503(monkeypatch):
    def no_default(term):
        raise NoDefaultTerm("supported_terms must have exactly one default term; it has none")

    monkeypatch.setattr(courses, "resolve_term", no_default)

    with pytest.raises(HTTPException) as raised:
        courses.requested_term(None)
    assert raised.value.status_code == 503


def test_a_known_term_resolves_as_the_term_table_says(monkeypatch):
    monkeypatch.setattr(courses, "resolve_term", lambda term: ResolvedTerm(term or TERM, active=term is None))

    assert courses.requested_term(None) == ResolvedTerm(TERM, active=True)
    assert courses.requested_term("1261") == ResolvedTerm("1261", active=False)


class NoDatabase:
    """An engine that fails the test if a refresh tries to write."""

    def begin(self):
        raise AssertionError("the refresh wrote although UW gave it nothing to store")


@pytest.mark.parametrize(("answer", "outcome"), [
    (failed(UwStatus.NOT_FOUND), courses.Refreshed.NONE_LISTED),
    (ok([]), courses.Refreshed.NONE_LISTED),
    (ok([{"classNumber": "5757"}, "not a class"]), courses.Refreshed.NONE_LISTED),  # no class number UW could mean
    (failed(UwStatus.ERROR), courses.Refreshed.FAILED),
    (failed(UwStatus.RATE_LIMITED), courses.Refreshed.FAILED),
    (failed(UwStatus.AUTH), courses.Refreshed.FAILED),
])
def test_a_refresh_with_nothing_to_store_writes_nothing(uw, monkeypatch, answer, outcome):
    monkeypatch.setattr(courses, "engine", NoDatabase())
    uw.answer("CS 135", answer)

    assert courses.refresh_course_sections("CS 135", TERM) is outcome


@pytest.mark.parametrize("listing", ["CS", "CS 135 X", ""])
def test_a_listing_that_is_not_a_course_code_is_none_listed_without_asking_uw(monkeypatch, listing):
    """The real client refuses such a code itself, before any request."""
    monkeypatch.setattr(courses, "engine", NoDatabase())

    assert courses.refresh_course_sections(listing, TERM) is courses.Refreshed.NONE_LISTED
