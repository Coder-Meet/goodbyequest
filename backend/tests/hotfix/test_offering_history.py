"""
The chat agent's offering-history tool reports only what the schedule data covers.

The sections table holds three terms. The tool used to print "Not offered" for
every other term in an 18-term window, so CS 135, offered every term, came out
as "Not offered" in 11 of 12 terms with the pattern "Irregular/Unknown", and
the prompt tells the model to warn students about infrequent offerings.
"""

import pytest
from sqlalchemy import text

from coursematch.rag import tools
from hotfix_helpers import make_engine

COVERED = ["1261", "1265", "1271"]


@pytest.fixture
def engine(monkeypatch):
    engine = make_engine()
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE course_availability (id INTEGER PRIMARY KEY, course_id TEXT, term_code TEXT)"))
    monkeypatch.setattr(tools, "engine", engine)
    return engine


def add_sections(engine, course_id, per_term):
    with engine.begin() as conn:
        number = int(conn.execute(text("SELECT COALESCE(MAX(class_number), 1000) FROM sections")).scalar())
        for term, count in per_term.items():
            for _ in range(count):
                number += 1
                conn.execute(text(
                    "INSERT INTO sections (course_id, term_code, class_number, section_code) VALUES (:c, :t, :n, 'LEC 001')"
                ), {"c": course_id, "t": term, "n": number})


def list_in_calendar(engine, course_id, terms):
    with engine.begin() as conn:
        for term in terms:
            conn.execute(text("INSERT INTO course_availability (course_id, term_code) VALUES (:c, :t)"),
                         {"c": course_id, "t": term})


def history(course_id, **kwargs):
    return tools.course_offering_pattern.invoke({"course_id": course_id, **kwargs})


def test_a_course_offered_in_every_covered_term_is_never_called_not_offered(engine):
    add_sections(engine, "CS 135", {"1261": 12, "1265": 3, "1271": 4})
    list_in_calendar(engine, "CS 135", ["1235", "1239", "1241", "1245", "1249", "1251", "1255", "1259"] + COVERED)
    reply = history("cs 135")
    assert "Schedule data exists for 3 term(s) only: Winter 2026, Spring 2026, Winter 2027." in reply
    assert "- **Winter 2027** (1271): 4 section(s)" in reply
    assert "- **Spring 2026** (1265): 3 section(s)" in reply
    assert "- **Winter 2026** (1261): 12 section(s)" in reply
    assert "Not offered" not in reply and "❌" not in reply and "Irregular" not in reply
    assert "not enough history to tell (3 term(s) of schedule data)" in reply
    assert 'Terms before Winter 2026: no schedule data. That means unknown, not "not offered".' in reply
    assert "listed in the academic calendar in 8 earlier term(s) (Spring 2023 to Fall 2025)" in reply
    assert "a calendar listing does not show that it ran" in reply


def test_a_covered_term_without_sections_is_reported_as_not_offered_that_term_only(engine):
    add_sections(engine, "CS 135", {"1261": 1, "1265": 1, "1271": 1})   # makes the three terms covered
    add_sections(engine, "CS 383", {"1261": 2})
    reply = history("CS 383")
    assert "- **Winter 2027** (1271): no sections (not offered that term)" in reply
    assert "- **Spring 2026** (1265): no sections (not offered that term)" in reply
    assert "- **Winter 2026** (1261): 2 section(s)" in reply
    assert "not enough history to tell" in reply


def test_a_course_with_no_sections_is_not_called_offered_from_the_calendar(engine):
    add_sections(engine, "CS 135", {t: 1 for t in COVERED})
    list_in_calendar(engine, "PHIL 999", ["1241", "1245", "1249"])
    reply = history("PHIL 999")
    assert "Offered" not in reply and "✅" not in reply
    assert reply.count("no sections (not offered that term)") == 3
    assert "listed in the academic calendar in 3 earlier term(s)" in reply
    assert "check the course code" not in reply


def test_an_unknown_course_says_so(engine):
    add_sections(engine, "CS 135", {t: 1 for t in COVERED})
    assert "Nothing is on record for **XX 000** at all: check the course code." in history("xx 000")


def test_no_schedule_data_at_all(engine):
    assert history("CS 135") == "No schedule data is loaded for any term, so offering history is unknown."


def test_the_newest_covered_term_is_included_even_when_it_is_in_the_future(engine):
    add_sections(engine, "CS 135", {"1261": 1, "1271": 1})
    assert history("CS 135").index("Winter 2027") < history("CS 135").index("Winter 2026**")


def test_max_terms_limits_the_list(engine):
    add_sections(engine, "CS 135", {t: 1 for t in COVERED})
    reply = history("CS 135", max_terms=1)
    assert "(1271)" in reply and "(1265)" not in reply and "(1261)" not in reply


# ── A pattern is named only with enough history ────────────────────
NINE = ["1241", "1245", "1249", "1251", "1255", "1259", "1261", "1265", "1269"]


@pytest.mark.parametrize("offered_in, expected", [
    (NINE, "offered every term in the 9 terms with schedule data"),
    (["1241", "1251", "1261"], "Winter only in the 9 terms with schedule data"),
    (["1249", "1259", "1269"], "Fall only in the 9 terms with schedule data"),
    (["1241", "1261"], "offered in 2 of 9 terms in the 9 terms with schedule data, with no clear seasonal pattern"),
    (["1241", "1245", "1251", "1255", "1261", "1265"],
     "offered in 6 of 9 terms in the 9 terms with schedule data, with no clear seasonal pattern"),
    ([], "no sections in the 9 terms with schedule data"),
])
def test_patterns_with_nine_terms_of_data(offered_in, expected):
    assert tools._offering_pattern(NINE, {t: 2 for t in offered_in}) == expected


@pytest.mark.parametrize("covered", [["1271"], COVERED, NINE[:5]])
def test_no_pattern_is_named_below_the_minimum(covered):
    said = tools._offering_pattern(covered, {t: 1 for t in covered})
    assert said.startswith(f"not enough history to tell ({len(covered)} term(s) of schedule data)")
    assert "Do not describe this course as rarely offered" in said


def test_a_database_error_reaches_the_tool_node(monkeypatch):
    # The agent's tool node answers it with its neutral sentence and logs it, and chat shows the
    # lookup as failed with no snippet (tests/rag/test_run_agent.py), so no error text reaches the student.
    class Broken:
        def connect(self):
            raise RuntimeError("connection refused")
    monkeypatch.setattr(tools, "engine", Broken())
    with pytest.raises(RuntimeError, match="connection refused"):
        history("CS 135")
