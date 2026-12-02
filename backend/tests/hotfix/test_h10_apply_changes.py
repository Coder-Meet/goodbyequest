"""H10 (audit B-33): "Apply changes" never loses a section and never reports a
change that did not happen.

Before: a swap deleted the old section first, then refused the new one (not
in the schedule's term) and committed the delete; an unknown action, a remove
of something not on the schedule, an add of something already there, an add
with no section and a swap with no old section were all reported as applied.

The schedule here is term 1271 with CS 135 LEC 001 (5757) and CS 136 LEC 001
(6001). Everything runs on the in-memory database (hotfix_helpers); the
`user_schedule_courses` table has production's columns and its unique key
(schedule_id, section_id) (audit data-db.md, "Differences found").
"""

import logging
import re

import pytest
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import text
from sqlalchemy.orm import Session

import coursematch.api.schedules as schedules
from coursematch.api.deps import get_current_user, get_db
from coursematch.database.models import AppUser, Base, UserSchedule
from hotfix_helpers import make_engine

TERM_MISMATCH = "This section isn't offered in this schedule's term."
NOT_SAVED = "This change could not be saved. Please try again."


@pytest.fixture
def engine():
    engine = make_engine()  # `sections` with the production column list
    Base.metadata.create_all(engine, tables=[AppUser.__table__, UserSchedule.__table__])
    with engine.begin() as conn:
        conn.execute(text(
            "CREATE TABLE user_schedule_courses (id INTEGER PRIMARY KEY AUTOINCREMENT,"
            " schedule_id INTEGER NOT NULL, section_id INTEGER NOT NULL, course_id VARCHAR(20),"
            " section_code VARCHAR(50), professor TEXT, day_pattern VARCHAR(20), start_time VARCHAR(10),"
            " end_time VARCHAR(10), location VARCHAR(50), seats_current INTEGER DEFAULT 0,"
            " seats_capacity INTEGER DEFAULT 0, UNIQUE (schedule_id, section_id))"
        ))
        conn.execute(text(
            "CREATE TABLE courses (course_id TEXT PRIMARY KEY, title TEXT, credits FLOAT,"
            " antireqs_courses TEXT, coreqs_text TEXT)"
        ))
        conn.execute(text("INSERT INTO courses (course_id, title, credits) VALUES"
                          " ('CS 135', 'Designing Functional Programs', 0.5),"
                          " ('CS 136', 'Elementary Algorithm Design', 0.5)"))
        conn.execute(text(
            "INSERT INTO sections (course_id, term_code, class_number, section_code, time_days, time_start,"
            " time_end, instructor, room, enrollment_capacity, enrollment_total) VALUES"
            " ('CS 135', '1271', 5757, 'LEC 001', 'TTh', '11:30:00', '12:50:00', NULL, 'UW U', 125, 29),"
            " ('CS 135', '1271', 5759, 'LEC 002', 'MWF', '09:30:00', '10:20:00', 'Grace Hopper', 'UW U', 125, 120),"
            " ('CS 135', '1261', 4321, 'LEC 003', 'MWF', '08:30:00', '09:20:00', 'Ada Lovelace', 'MC 4045', 90, 90),"
            " ('CS 136', '1271', 6001, 'LEC 001', 'MWF', '10:30:00', '11:20:00', NULL, 'UW U', 80, 10),"
            " ('CS 136', '1271', 6002, 'TUT 101', 'F', '13:30:00', '14:20:00', NULL, 'UW U', 40, 5)"
        ))
    return engine


@pytest.fixture
def plan(engine):
    """A term-1271 schedule holding CS 135 5757 and CS 136 6001. Returns (user id, schedule id)."""
    with Session(engine) as session:
        user = AppUser(email="student@example.test", clerk_id="user_test", selected_term="1271")
        session.add(user)
        session.flush()
        schedule = UserSchedule(user_id=user.id, name="Winter plan", term="1271")
        session.add(schedule)
        session.commit()
        user_id, schedule_id = user.id, schedule.id
    with engine.begin() as conn:
        conn.execute(text(
            "INSERT INTO user_schedule_courses (schedule_id, section_id, course_id, section_code, day_pattern,"
            " start_time, end_time, location, seats_current, seats_capacity) VALUES"
            " (:sid, 5757, 'CS 135', 'LEC 001', 'TTh', '11:30', '12:50', 'UW U', 29, 125),"
            " (:sid, 6001, 'CS 136', 'LEC 001', 'MWF', '10:30', '11:20', 'UW U', 10, 80)"
        ), {"sid": schedule_id})
    return user_id, schedule_id


@pytest.fixture(autouse=True)
def offline(monkeypatch):
    """Warnings use PostgreSQL's = ANY(array); the lookup's last resort calls UW (recorded, never reached)."""
    import coursematch.api.courses as courses
    live_calls = []
    monkeypatch.setattr(schedules, "_detect_warnings", lambda items, db, term_code: [])
    monkeypatch.setattr(courses, "_fetch_live_sections",
                        lambda course_id, term_override=None: live_calls.append(course_id) or [])
    yield
    assert live_calls == [], "every section was found in the database: no upstream call"


def change(action, course_id, section_id=None, old_section_id=None, **extra):
    return {"action": action, "course_id": course_id, "section_id": section_id,
            "old_section_id": old_section_id, **extra}


def apply(engine, plan, *changes, wrap=None):
    user_id, schedule_id = plan
    request = schedules.ApplyChangesRequest(changes=[schedules.ScheduleChangeProposal(**c) for c in changes])
    with Session(engine) as session:
        db = wrap(session) if wrap else session
        return schedules.apply_schedule_changes(schedule_id, request, user=session.get(AppUser, user_id), db=db)


def snapshot(engine):
    """Every stored row, row ids included (a delete and re-insert is not "unchanged")."""
    with engine.connect() as conn:
        return [tuple(r) for r in conn.execute(text("SELECT * FROM user_schedule_courses ORDER BY id"))]


def sections_on(engine, schedule_id):
    with engine.connect() as conn:
        return conn.execute(text(
            "SELECT section_id FROM user_schedule_courses WHERE schedule_id = :sid ORDER BY section_id"
        ), {"sid": schedule_id}).scalars().all()


def refused(action, course_id, code, message):
    return {"action": action, "course_id": course_id, "success": False, "error": message, "code": code}


# What the live card shows for a failed change: applyFailureText in
# hotfix-frontend src/lib/applyResult.ts (commit 6073588), line for line.
FRONTEND_GENERIC = "The server could not apply this change."


def frontend_reason(raw):
    text_ = raw.strip() if isinstance(raw, str) else ""
    if not text_:
        return FRONTEND_GENERIC
    if re.search(r"term_mismatch", text_, re.I):
        return "This section isn't offered in this schedule's term."
    if re.search(r"already in (the |this |your )?schedule", text_, re.I):
        return "Already in this schedule."
    if re.search(r"not found", text_, re.I):
        return "That section could not be found."
    body = re.sub(r"^\d{3}:\s*", "", text_)
    looks_technical = re.search(r"[{}[\]<>]|error|exception|traceback|psycopg|sqlalchemy|\bsql\b", body, re.I)
    if body and len(body) <= 100 and not looks_technical:
        return body
    return FRONTEND_GENERIC


# ── Swaps ──────────────────────────────────────────────────────────

@pytest.mark.parametrize("new_section, old_section, code, message", [
    (4321, 5757, "term_mismatch", TERM_MISMATCH),   # CS 135, but only in term 1261
    (99999, 5757, "term_mismatch", TERM_MISMATCH),  # a class number that does not exist
    (6002, 5757, "term_mismatch", TERM_MISMATCH),   # a 1271 class of another course (CS 136)
    (None, 5757, "missing_section", "No new section was given for this swap."),
    (5757, 5757, "already_in_schedule", "The new section is already in this schedule."),
    (5759, None, "missing_section", "No section to replace was given for this swap."),
    (5759, 4242, "not_in_schedule", "The section to replace is not in this schedule."),
    # 6001 is on the schedule, but as CS 136: a CS 135 swap must never delete another course
    (5759, 6001, "not_in_schedule", "The section to replace belongs to a different course in this schedule."),
], ids=["other-term", "no-such-class", "other-course", "no-new-section", "same-section",
        "no-old-section", "old-not-on-schedule", "old-of-another-course"])
def test_a_refused_swap_keeps_the_old_section_and_changes_nothing(engine, plan, new_section, old_section,
                                                                   code, message):
    """Before: the old section was deleted first and the delete was committed (or the
    swap became a plain add), with the change reported as applied or merely failed."""
    before = snapshot(engine)
    result = apply(engine, plan, change("swap", "CS 135", new_section, old_section))

    assert result["applied"] == [refused("swap", "CS 135", code, message)]
    assert snapshot(engine) == before, "a refused swap wrote nothing"
    assert [c["section_id"] for c in result["schedule"]["courses"]] == [5757, 6001]


def test_a_swap_to_a_valid_section_replaces_the_old_one_new_section_first(engine, plan):
    _, schedule_id = plan
    with engine.begin() as conn:  # record the order of the writes
        conn.execute(text("CREATE TABLE writes (n INTEGER PRIMARY KEY AUTOINCREMENT, op TEXT, section_id INTEGER)"))
        conn.execute(text("CREATE TRIGGER log_insert AFTER INSERT ON user_schedule_courses"
                          " BEGIN INSERT INTO writes (op, section_id) VALUES ('insert', NEW.section_id); END"))
        conn.execute(text("CREATE TRIGGER log_delete AFTER DELETE ON user_schedule_courses"
                          " BEGIN INSERT INTO writes (op, section_id) VALUES ('delete', OLD.section_id); END"))

    result = apply(engine, plan, change("swap", "CS 135", 5759, 5757))

    assert result["applied"] == [{"action": "swap", "course_id": "CS 135", "success": True}]
    with engine.connect() as conn:
        rows = conn.execute(text(
            "SELECT section_id, course_id, section_code, professor, day_pattern, start_time, end_time, location,"
            " seats_current, seats_capacity FROM user_schedule_courses ORDER BY section_id"
        )).fetchall()
        writes = conn.execute(text("SELECT op, section_id FROM writes ORDER BY n")).fetchall()
    assert [tuple(r) for r in rows] == [
        (5759, "CS 135", "LEC 002", "Grace Hopper", "MWF", "09:30", "10:20", "UW U", 120, 125),
        (6001, "CS 136", "LEC 001", None, "MWF", "10:30", "11:20", "UW U", 10, 80),
    ]
    assert [tuple(w) for w in writes] == [("insert", 5759), ("delete", 5757)], "the new section goes in first"
    assert [c["section_id"] for c in result["schedule"]["courses"]] == [5759, 6001]
    assert sections_on(engine, schedule_id) == [5759, 6001]


# ── Unknown actions and no-ops ─────────────────────────────────────

@pytest.mark.parametrize("action", ["replace", "delete", "Add", ""])
def test_an_unknown_action_fails_and_changes_nothing(engine, plan, action):
    before = snapshot(engine)
    result = apply(engine, plan, change(action, "CS 135", 5759, 5757))

    assert result["applied"] == [refused(action, "CS 135", "unknown_action",
                                         "Unknown change type. Only add, remove and swap can be applied.")]
    assert snapshot(engine) == before


@pytest.mark.parametrize("course_id, section_id, message", [
    ("CS 136", 6002, "Not in this schedule."),
    ("CS 136", None, "No section was given to remove."),
    # 6001 is on the schedule, but as CS 136: never delete a course the student did not see named
    ("CS 135", 6001, "That section is in this schedule under a different course."),
], ids=["not-on-schedule", "no-section", "other-course"])
def test_a_remove_of_something_not_on_the_schedule_is_reported_as_not_done(engine, plan, course_id,
                                                                            section_id, message):
    before = snapshot(engine)
    result = apply(engine, plan, change("remove", course_id, section_id))

    code = "missing_section" if section_id is None else "not_in_schedule"
    assert result["applied"] == [refused("remove", course_id, code, message)]
    assert snapshot(engine) == before


def test_a_remove_matches_the_course_whatever_its_spacing_or_case(engine, plan):
    _, schedule_id = plan
    result = apply(engine, plan, change("remove", "cs136", 6001))
    assert result["applied"] == [{"action": "remove", "course_id": "cs136", "success": True}]
    assert sections_on(engine, schedule_id) == [5757]


@pytest.mark.parametrize("section_id, code, message", [
    (5757, "already_in_schedule", "Already in this schedule."),
    (None, "missing_section", "No section was given to add."),
], ids=["already-there", "no-section"])
def test_an_add_of_something_already_on_the_schedule_is_reported_as_not_done(engine, plan, section_id,
                                                                              code, message):
    before = snapshot(engine)
    result = apply(engine, plan, change("add", "CS 135", section_id))

    assert result["applied"] == [refused("add", "CS 135", code, message)]
    assert snapshot(engine) == before


def test_an_add_to_another_terms_section_is_refused(engine, plan):
    before = snapshot(engine)
    result = apply(engine, plan, change("add", "CS 135", 4321))
    assert result["applied"] == [refused("add", "CS 135", "term_mismatch", TERM_MISMATCH)]
    assert snapshot(engine) == before


def test_the_same_section_added_twice_in_one_request_is_added_once(engine, plan):
    _, schedule_id = plan
    result = apply(engine, plan, change("add", "CS 135", 5759), change("add", "CS 135", 5759))

    assert result["applied"] == [
        {"action": "add", "course_id": "CS 135", "success": True},
        refused("add", "CS 135", "already_in_schedule", "Already in this schedule."),
    ]
    assert sections_on(engine, schedule_id) == [5757, 5759, 6001]


# ── Mixed requests ─────────────────────────────────────────────────

def test_a_mixed_request_applies_the_valid_changes_and_reports_the_others_in_order(engine, plan, caplog):
    """Each change is checked against the schedule as the changes before it leave it,
    and every refusal is decided before anything is written."""
    _, schedule_id = plan
    sent = [
        change("remove", "CS 136", 6001),          # 0 applied
        change("swap", "CS 135", 4321, 5757),      # 1 refused: other term; 5757 stays
        change("add", "CS 136", 6002),             # 2 applied
        change("replace", "CS 135", 5759, 5757),   # 3 refused: unknown action
        change("remove", "CS 136", 6001),          # 4 refused: change 0 removed it
        change("add", "CS 136", 6002),             # 5 refused: change 2 added it
    ]
    with caplog.at_level(logging.INFO, logger=schedules.log.name):
        result = apply(engine, plan, *sent)

    assert result["applied"] == [
        {"action": "remove", "course_id": "CS 136", "success": True},
        refused("swap", "CS 135", "term_mismatch", TERM_MISMATCH),
        {"action": "add", "course_id": "CS 136", "success": True},
        refused("replace", "CS 135", "unknown_action",
                "Unknown change type. Only add, remove and swap can be applied."),
        refused("remove", "CS 136", "not_in_schedule", "Not in this schedule."),
        refused("add", "CS 136", "already_in_schedule", "Already in this schedule."),
    ]
    assert sections_on(engine, schedule_id) == [5757, 6002]
    assert [c["section_id"] for c in result["schedule"]["courses"]] == [5757, 6002]
    refusals = [r.getMessage() for r in caplog.records if "refused" in r.getMessage() or "not applied" in r.getMessage()]
    assert len(refusals) == 4 and all("refused for schedule" in m for m in refusals), \
        "all four were refused by the check, none found out while writing"


def test_a_section_removed_earlier_in_the_request_can_be_added_back(engine, plan):
    """The check follows the request: after change 0 removes 6001, adding it is not a duplicate."""
    _, schedule_id = plan
    result = apply(engine, plan, change("remove", "CS 136", 6001), change("add", "CS 136", 6001))

    assert [r["success"] for r in result["applied"]] == [True, True]
    assert sections_on(engine, schedule_id) == [5757, 6001]


# ── Database errors ────────────────────────────────────────────────

class PostgresLikeSession:
    """A session with PostgreSQL's rule that SQLite lacks: after a failed statement
    the transaction is aborted and COMMIT becomes ROLLBACK, unless the failure was
    inside a savepoint (then only the savepoint is lost). As in test_h1_schedules,
    with every other attribute passed through to the real session."""

    def __init__(self, session):
        self._session, self._depth, self.aborted, self.commits = session, 0, False, 0

    def __getattr__(self, name):
        return getattr(self._session, name)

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
        self.commits += 1
        if self.aborted:
            self._session.rollback()
            self.aborted = False
        else:
            self._session.commit()


def test_a_database_error_in_one_change_does_not_lose_the_others(engine, plan, caplog):
    _, schedule_id = plan
    with engine.begin() as conn:  # the database refuses to store 6002
        conn.execute(text("CREATE TRIGGER refuse_6002 BEFORE INSERT ON user_schedule_courses"
                          " WHEN NEW.section_id = 6002 BEGIN SELECT RAISE(ABORT, 'simulated disk full'); END"))
    sessions = []

    def wrap(session):
        sessions.append(PostgresLikeSession(session))
        return sessions[-1]

    with caplog.at_level(logging.WARNING, logger=schedules.log.name):
        result = apply(engine, plan,
                       change("remove", "CS 136", 6001),        # 0 applied
                       change("add", "CS 136", 6002),           # 1 the database fails
                       change("remove", "CS 136", 6002),        # 2 checked as if 1 had worked; finds nothing
                       change("swap", "CS 135", 5759, 5757),    # 3 applied
                       wrap=wrap)

    assert result["applied"] == [
        {"action": "remove", "course_id": "CS 136", "success": True},
        refused("add", "CS 136", "not_saved", NOT_SAVED),
        refused("remove", "CS 136", "not_in_schedule", "Not in this schedule."),
        {"action": "swap", "course_id": "CS 135", "success": True},
    ]
    assert sessions[0].commits == 1 and not sessions[0].aborted, "one commit, of a healthy transaction"
    assert sections_on(engine, schedule_id) == [5759], "changes 0 and 3 are saved"
    assert "disk full" not in str(result), "no database text reaches the student"
    failures = [r for r in caplog.records if r.levelno == logging.ERROR]
    assert len(failures) == 1 and failures[0].exc_info and "change 1" in failures[0].getMessage()


def test_a_swap_whose_delete_fails_keeps_neither_half(engine, plan):
    _, schedule_id = plan
    with engine.begin() as conn:  # the database refuses to delete 5757
        conn.execute(text("CREATE TRIGGER keep_5757 BEFORE DELETE ON user_schedule_courses"
                          " WHEN OLD.section_id = 5757 BEGIN SELECT RAISE(ABORT, 'simulated lock timeout'); END"))

    result = apply(engine, plan, change("remove", "CS 136", 6001), change("swap", "CS 135", 5759, 5757),
                   wrap=PostgresLikeSession)

    assert result["applied"] == [
        {"action": "remove", "course_id": "CS 136", "success": True},
        refused("swap", "CS 135", "not_saved", NOT_SAVED),
    ]
    assert sections_on(engine, schedule_id) == [5757], "the swap's insert of 5759 was undone with it"


# ── What the live frontend reads ───────────────────────────────────

@pytest.fixture
def client(engine, plan):
    user_id, _ = plan

    def session():
        with Session(engine) as db:
            yield db

    def signed_in(db: Session = Depends(get_db)):
        return db.get(AppUser, user_id)

    app = FastAPI()
    app.include_router(schedules.schedule_router)
    app.dependency_overrides[get_db] = session
    app.dependency_overrides[get_current_user] = signed_in
    with TestClient(app) as test_client:
        yield test_client


def frontend_proposal(action, course_id, section_id, old_section_id=None):
    """A proposal as the card sends it (ScheduleChangeProposal in src/lib/api.ts)."""
    return {
        "action": action, "course_id": course_id, "reason": "fits your mornings",
        "course_title": None, "course_credits": None, "section_id": section_id, "section_code": None,
        "component": None, "professor": None, "day_pattern": None, "start_time": None, "end_time": None,
        "location": None, "seats_current": 0, "seats_capacity": 0, "old_section_id": old_section_id,
        "old_section_code": None, "old_professor": None, "old_day_pattern": None, "old_start_time": None,
        "old_end_time": None, "old_location": None,
    }


SCHEDULE_FIELDS = {"id", "name", "term", "courses", "total_credits", "conflicts", "warnings", "commutes"}
COURSE_FIELDS = {"schedule_course_id", "section_id", "course_id", "course_title", "course_credits",
                 "section_code", "professor", "day_pattern", "start_time", "end_time", "location",
                 "seats_current", "seats_capacity", "date_start", "date_end"}


def test_the_response_keeps_the_fields_the_live_frontend_reads(client, plan):
    """A regression guard: this shape is what Schedule.tsx and mapApplyResult read today."""
    _, schedule_id = plan
    sent = [frontend_proposal("swap", "CS 135", 5759, 5757), frontend_proposal("add", "CS 135", 4321)]
    response = client.post(f"/api/schedules/{schedule_id}/apply-changes", json={"changes": sent})

    assert response.status_code == 200
    body = response.json()
    assert set(body) == {"applied", "schedule"}
    # mapApplyResult matches rows to changes by index when count, action and course agree
    assert [(r["action"], r["course_id"]) for r in body["applied"]] == [(p["action"], p["course_id"]) for p in sent]
    assert [r["success"] for r in body["applied"]] == [True, False]
    assert isinstance(body["applied"][1]["error"], str)
    assert SCHEDULE_FIELDS <= set(body["schedule"]) and body["schedule"]["id"] == schedule_id
    assert body["schedule"]["term"] == "1271"
    assert all(COURSE_FIELDS <= set(course) for course in body["schedule"]["courses"])
    assert [c["section_id"] for c in body["schedule"]["courses"]] == [5759, 6001]


def test_a_request_where_every_change_is_refused_still_answers_200_with_reasons(client, plan, engine):
    """The card shows per-change reasons only for HTTP 200; a 4xx would hide them all."""
    _, schedule_id = plan
    before = snapshot(engine)
    sent = [frontend_proposal("swap", "CS 135", 4321, 5757), frontend_proposal("remove", "CS 136", 6002)]
    response = client.post(f"/api/schedules/{schedule_id}/apply-changes", json={"changes": sent})

    assert response.status_code == 200
    assert [r["success"] for r in response.json()["applied"]] == [False, False]
    assert snapshot(engine) == before


def test_every_refusal_reads_as_a_plain_sentence_on_the_live_card(engine, plan):
    """Each reason survives applyFailureText as a specific sentence, never the generic one."""
    result = apply(engine, plan,
                   change("replace", "CS 135", 5759),
                   change("add", "CS 135", None),
                   change("add", "CS 135", 4321),
                   change("add", "CS 135", 5757),
                   change("remove", "CS 136", 6002),
                   change("remove", "CS 135", 6001),
                   change("swap", "CS 135", 5759, 4242),
                   change("swap", "CS 135", 5757, 5757))

    shown = [frontend_reason(row.get("error")) if not row["success"] else "applied" for row in result["applied"]]
    assert shown == [
        "Unknown change type. Only add, remove and swap can be applied.",
        "No section was given to add.",
        "This section isn't offered in this schedule's term.",
        "Already in this schedule.",
        "Not in this schedule.",
        "That section is in this schedule under a different course.",
        "The section to replace is not in this schedule.",
        "Already in this schedule.",
    ]
    assert frontend_reason(NOT_SAVED) == NOT_SAVED
