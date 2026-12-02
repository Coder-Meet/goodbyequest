"""H1: the schedule assistant no longer dies on `time`, and the section lookup
uses real columns and can never abort the caller's transaction."""

import inspect
import logging
import re
import time as time_module

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

import coursematch.api.schedules as schedules
import coursematch.api.usage as usage
from coursematch.database.models import AppUser, Base, ChatMessage, ChatThread, UserSchedule
from hotfix_helpers import make_engine, real_section_columns


@pytest.fixture
def engine():
    engine = make_engine()  # `sections` with the production column list
    Base.metadata.create_all(engine, tables=[
        AppUser.__table__, UserSchedule.__table__, ChatThread.__table__, ChatMessage.__table__,
    ])
    with engine.begin() as conn:
        # Columns as in production's information_schema (2026-11-19).
        conn.execute(text(
            "CREATE TABLE user_schedule_courses (id INTEGER PRIMARY KEY AUTOINCREMENT,"
            " schedule_id INTEGER NOT NULL, section_id INTEGER NOT NULL, course_id VARCHAR(20),"
            " section_code VARCHAR(50), professor TEXT, day_pattern VARCHAR(20), start_time VARCHAR(10),"
            " end_time VARCHAR(10), location VARCHAR(50), seats_current INTEGER DEFAULT 0,"
            " seats_capacity INTEGER DEFAULT 0)"
        ))
        conn.execute(text(
            "CREATE TABLE courses (course_id TEXT PRIMARY KEY, title TEXT, credits FLOAT,"
            " antireqs_courses TEXT, coreqs_text TEXT)"
        ))
        conn.execute(text("INSERT INTO courses (course_id, title, credits) VALUES"
                          " ('CS 135', 'Designing Functional Programs', 0.5), ('CS 136', 'Elementary Algorithm Design', 0.5)"))
        conn.execute(text(
            "INSERT INTO sections (course_id, term_code, class_number, section_code, time_days, time_start,"
            " time_end, instructor, room, enrollment_capacity, enrollment_total) VALUES"
            " ('CS 135', '1271', 5757, 'LEC 001', 'TTh', '11:30:00', '12:50:00', NULL, 'UW U', 125, 29),"
            " ('CS 135', '1271', 5758, '101', 'F', NULL, NULL, '', 'UW U', 65, 15),"
            " ('CS 135', '1261', 5757, 'LEC 002', 'MWF', '08:30:00', '09:20:00', 'Ada Lovelace', 'MC 4045', 90, 90),"
            " ('CS 136', '1271', 6001, 'LEC 001', 'MWF', '10:30:00', '11:20:00', NULL, 'UW U', 80, 10)"
        ))
    return engine


@pytest.fixture
def db(engine):
    with Session(engine) as session:
        yield session


@pytest.fixture
def no_live_fallback(monkeypatch):
    """The lookup's last resort calls UW; record the call and return nothing."""
    import coursematch.api.courses as courses
    calls = []

    def fake_fetch_live_sections(course_id, term_override=None):
        calls.append((course_id, term_override))
        return []

    monkeypatch.setattr(courses, "_fetch_live_sections", fake_fetch_live_sections)
    return calls


# ── B-01: `time` ───────────────────────────────────────────────────

def test_schedules_module_imports_time():
    assert schedules.time is time_module
    source = inspect.getsource(schedules.ai_schedule_assist)
    assert "time.perf_counter()" in source, "the endpoint still times the agent call"


# ── B-06: the lookup ───────────────────────────────────────────────

def test_lookup_select_names_only_columns_the_real_table_has():
    source = inspect.getsource(schedules._lookup_section_meta)
    select = re.search(r"SELECT(.*?)FROM sections", source, re.S).group(1)
    selected = {name.strip() for name in select.replace("\n", " ").split(",")}
    real = {column["name"] for column in real_section_columns()}
    assert selected and selected <= real, f"not in the sections table: {selected - real}"


def test_lookup_runs_against_the_real_column_list(db, no_live_fallback, caplog):
    with caplog.at_level(logging.WARNING, logger=schedules.log.name):
        meta = schedules._lookup_section_meta("CS 135", 5757, db, term_code="1271")
    assert meta == {
        "section_code": "LEC 001", "component": "LEC", "professor": None,
        "day_pattern": "TTh", "start_time": "11:30", "end_time": "12:50", "location": "UW U",
        "seats_current": 29, "seats_capacity": 125,
        "course_title": "Designing Functional Programs", "course_credits": 0.5,
    }
    assert no_live_fallback == [], "found in the database: no upstream call"
    assert not caplog.records, "the lookup logged a failure"


def test_component_is_only_taken_from_a_code_that_starts_with_letters(db, no_live_fallback):
    legacy = schedules._lookup_section_meta("CS 135", 5758, db, term_code="1271")
    assert legacy["section_code"] == "101" and legacy["component"] is None


def test_lookup_uses_the_given_term_and_otherwise_the_newest(db, no_live_fallback):
    assert schedules._lookup_section_meta("CS 135", 5757, db, term_code="1261")["section_code"] == "LEC 002"
    assert schedules._lookup_section_meta("CS 135", 5757, db, term_code="1271")["section_code"] == "LEC 001"
    assert schedules._lookup_section_meta("CS 135", 5757, db)["section_code"] == "LEC 001"


def test_a_section_not_in_the_table_falls_back_to_the_live_lookup_for_the_same_term(db, no_live_fallback):
    meta = schedules._lookup_section_meta("CS 135", 4242, db, term_code="1271")
    assert no_live_fallback == [("CS 135", "1271")]
    assert meta == {"course_title": "Designing Functional Programs", "course_credits": 0.5}


class PostgresLikeSession:
    """Wraps a session with the one PostgreSQL rule SQLite does not have.

    After a statement fails, the transaction is aborted: every later statement
    fails until a rollback. A failure inside a savepoint only loses the
    savepoint. This is what turned one bad SELECT into "Apply changes" silently
    rolling back and chat returning 500.
    """

    def __init__(self, session):
        self._session, self._depth, self.aborted = session, 0, False

    def execute(self, *args, **kwargs):
        if self.aborted:
            raise RuntimeError("current transaction is aborted, commands ignored until end of transaction block")
        try:
            return self._session.execute(*args, **kwargs)
        except Exception:
            if self._depth == 0:
                self.aborted = True
            raise

    def begin_nested(self):
        outer, savepoint = self, self._session.begin_nested()

        class _Savepoint:
            def __enter__(self):
                outer._depth += 1
                return savepoint.__enter__()

            def __exit__(self, *exc_info):
                outer._depth -= 1
                return savepoint.__exit__(*exc_info)

        return _Savepoint()

    def commit(self):
        if self.aborted:  # PostgreSQL turns COMMIT of an aborted transaction into ROLLBACK
            self._session.rollback()
            self.aborted = False
        else:
            self._session.commit()


def test_a_failing_lookup_cannot_abort_the_callers_transaction(engine, no_live_fallback, caplog):
    """Reproduces the production failure: the lookup's query fails mid-transaction."""
    with engine.begin() as conn:  # make both of the lookup's queries fail
        conn.execute(text("ALTER TABLE sections RENAME COLUMN room TO room_gone"))
        conn.execute(text("ALTER TABLE courses RENAME COLUMN title TO title_gone"))

    insert = text("INSERT INTO user_schedule_courses (schedule_id, section_id, course_id) VALUES (1, :sec, 'CS 135')")
    with Session(engine) as real_session:
        db = PostgresLikeSession(real_session)
        db.execute(insert, {"sec": 1})                                 # the caller's earlier work

        with caplog.at_level(logging.WARNING, logger=schedules.log.name):
            meta = schedules._lookup_section_meta("CS 135", 5757, db)  # both reads fail inside

        assert meta == {}
        assert not db.aborted, "the failed lookup aborted the caller's transaction"
        db.execute(insert, {"sec": 2})                                 # the caller carries on
        db.commit()

    failures = [r for r in caplog.records if "lookup failed" in r.getMessage()]
    assert len(failures) == 2 and all(r.levelno == logging.WARNING for r in failures), "failures are not hidden at debug"
    with engine.connect() as conn:
        saved = conn.execute(text("SELECT section_id FROM user_schedule_courses ORDER BY section_id")).scalars().all()
    assert saved == [1, 2], "work done before and after the failed lookup is committed"


# ── The two endpoints end to end (agent, usage and auth stubbed) ───

@pytest.fixture
def user_and_schedule(engine):
    with Session(engine) as session:
        user = AppUser(email="student@example.test", clerk_id="user_test", selected_term="1271")
        session.add(user)
        session.flush()
        schedule = UserSchedule(user_id=user.id, name="Winter plan", term="1271")
        session.add(schedule)
        session.commit()
        return user.id, schedule.id


@pytest.fixture
def quiet_side_effects(monkeypatch):
    """Everything around the endpoints that needs PostgreSQL, Redis, UW or Vertex."""
    recorded = []
    monkeypatch.setattr(usage, "check_spending_limit", lambda user_id: None)
    monkeypatch.setattr(usage, "check_thread_message_limit", lambda thread_id, thread_type="chat": None)
    monkeypatch.setattr(usage, "check_thread_count_limit", lambda user_id, thread_type="chat": None)
    monkeypatch.setattr(usage, "get_thread_message_count", lambda thread_id: 1)
    monkeypatch.setattr(usage, "record_usage", lambda **kwargs: recorded.append(kwargs) or 0.0)
    monkeypatch.setattr(schedules, "_detect_warnings", lambda items, db, term_code: [])  # uses = ANY(array)
    import coursematch.api.terms as terms
    monkeypatch.setattr(terms, "_get_active_terms",
                        lambda: [terms.TermInfo(term_code="1271", label="Winter 2027", is_default=True)])
    return recorded


def test_ai_assist_answers_and_returns_an_enriched_proposal(engine, user_and_schedule, quiet_side_effects,
                                                            no_live_fallback, monkeypatch):
    """Before the hotfix this raised NameError('time') twice and returned 500 on every request."""
    import coursematch.rag.agent as agent
    user_id, schedule_id = user_and_schedule
    asked = []

    def fake_query(_agent, prompt, verify=None, config=None):  # config: H9 deadline handler
        asked.append(prompt)
        return {
            "answer": "I suggest adding the CS 135 lecture.",
            "model": "gemini-3.1-flash-lite", "input_tokens": 1200, "output_tokens": 40,
            "schedule_proposals_raw": [
                {"action": "add", "course_id": "CS 135", "section_id": 5757, "reason": "fits your mornings"},
            ],
        }

    monkeypatch.setattr(agent, "query", fake_query)

    with Session(engine) as db:
        user = db.get(AppUser, user_id)
        response = schedules.ai_schedule_assist(
            schedule_id, schedules.AiAssistRequest(message="Add CS 135 please"), user=user, db=db,
        )
        thread_id = response.thread_id
        # The session is still usable after proposal enrichment.
        assert db.execute(text("SELECT COUNT(*) FROM chat_messages")).scalar() == 2

    assert response.response == "I suggest adding the CS 135 lecture."
    assert "name 'time' is not defined" not in response.response
    assert len(asked) == 1 and "Add CS 135 please" in asked[0]
    proposal = response.proposed_changes[0]
    assert (proposal.action, proposal.course_id, proposal.section_id) == ("add", "CS 135", 5757)
    assert (proposal.section_code, proposal.component) == ("LEC 001", "LEC")
    assert (proposal.day_pattern, proposal.start_time, proposal.end_time) == ("TTh", "11:30", "12:50")
    assert proposal.course_title == "Designing Functional Programs"
    assert quiet_side_effects == [{
        "user_id": user_id, "usage_type": "schedule_ai", "input_tokens": 1200, "output_tokens": 40,
        "model": "gemini-3.1-flash-lite", "thread_id": thread_id,
    }]
    with Session(engine) as db:
        saved = db.query(ChatMessage).filter(ChatMessage.thread_id == thread_id).order_by(ChatMessage.id).all()
        assert [(m.role, m.content) for m in saved] == [
            ("user", "Add CS 135 please"), ("assistant", "I suggest adding the CS 135 lecture."),
        ]


def test_apply_changes_removes_and_adds_in_one_request(engine, user_and_schedule, quiet_side_effects,
                                                       no_live_fallback):
    """Before the hotfix the add failed, and the commit silently undid the remove reported as done."""
    user_id, schedule_id = user_and_schedule
    with engine.begin() as conn:
        conn.execute(text(
            "INSERT INTO user_schedule_courses (schedule_id, section_id, course_id, section_code, day_pattern,"
            " start_time, end_time) VALUES (:sid, 6001, 'CS 136', 'LEC 001', 'MWF', '10:30', '11:20')"
        ), {"sid": schedule_id})

    request = schedules.ApplyChangesRequest(changes=[
        schedules.ScheduleChangeProposal(action="remove", course_id="CS 136", section_id=6001),
        schedules.ScheduleChangeProposal(action="add", course_id="CS 135", section_id=5757),
    ])
    with Session(engine) as db:
        result = schedules.apply_schedule_changes(schedule_id, request, user=db.get(AppUser, user_id), db=db)

    assert [(c["action"], c["success"]) for c in result["applied"]] == [("remove", True), ("add", True)]
    with engine.connect() as conn:
        stored = conn.execute(text(
            "SELECT section_id, course_id, section_code, day_pattern, start_time, end_time, location,"
            " seats_current, seats_capacity FROM user_schedule_courses WHERE schedule_id = :sid"
        ), {"sid": schedule_id}).fetchall()
    assert [tuple(row) for row in stored] == [
        (5757, "CS 135", "LEC 001", "TTh", "11:30", "12:50", "UW U", 29, 125),
    ]
    assert [c["section_id"] for c in result["schedule"]["courses"]] == [5757]
