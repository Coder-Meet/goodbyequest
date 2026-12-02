"""H5 and H7: the bulk sync fetches first, refuses implausible results, and writes in one transaction.

The fetcher is a fake (no network). The session is either a recording fake, to
prove what is and is not sent to the database, or a real SQLAlchemy session on
the in-memory database, to prove what the table holds afterwards.
"""

import logging

import pytest
from sqlalchemy import text
from sqlalchemy.orm import Session

from coursematch.pipeline.scrapers.opendataapi import (
    OpenDataAPIError,
    OpenDataFetcher,
    ScheduleSyncAborted,
)
from hotfix_helpers import load_uw, make_engine, section_rows

# fixture -> the listing(s) its numeric courseId stands for: {courseOfferNumber: "SUBJ CAT"}
LISTINGS = {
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


def real_term():
    """(course list, {courseId: classes}) built from the recorded 1271 responses."""
    courses, schedules = [], {}
    for name, offers in LISTINGS.items():
        items = load_uw(name)
        course_id = items[0]["courseId"]
        schedules[course_id] = items
        for offer, listing in offers.items():
            subject, catalog = listing.split()
            courses.append({"courseId": course_id, "courseOfferNumber": offer,
                            "subjectCode": subject, "catalogNumber": catalog})
    return courses, schedules


def synthetic_course(index: int, classes: int = 2):
    """A made-up course in UW's shape, for tests that need many courses."""
    course_id = f"9{index:05d}"
    items = [{
        "courseId": course_id, "courseOfferNumber": 1, "classSection": n + 1, "termCode": "1271",
        "classNumber": 100_000 + index * 10 + n, "courseComponent": "LEC", "associatedClassCode": 0,
        "maxEnrollmentCapacity": 50, "enrolledStudents": 10,
        "scheduleData": [{
            "classMeetingNumber": 1,
            "scheduleStartDate": "2027-01-11T00:00:00", "scheduleEndDate": "2027-04-12T00:00:00",
            "classMeetingStartTime": "2026-11-19T10:00:00", "classMeetingEndTime": "2026-11-19T11:20:00",
            "classMeetingDayPatternCode": "TR", "classMeetingWeekPatternCode": "NYNYNNN",
            "locationName": "UW U",
        }],
        "instructorData": None,
    } for n in range(classes)]
    listing = {"courseId": course_id, "courseOfferNumber": 1, "subjectCode": "SYN", "catalogNumber": str(100 + index)}
    return listing, course_id, items


def synthetic_term(n_courses: int, classes: int = 2):
    courses, schedules = [], {}
    for index in range(n_courses):
        listing, course_id, items = synthetic_course(index, classes)
        courses.append(listing)
        schedules[course_id] = items
    return courses, schedules


class FakeFetcher(OpenDataFetcher):
    """OpenDataFetcher with the three network calls of sync_live_schedule replaced."""

    def __init__(self, courses, schedules, *, fail=(), current_term="1271", scheduled_ids=None):
        self.logger = logging.getLogger("OpenDataFetcher")
        self.courses, self.schedules, self.fail = courses, schedules, set(fail)
        self.current_term = current_term
        self.scheduled_ids = list(schedules) if scheduled_ids is None else scheduled_ids
        self.terms_asked = []

    def fetch_current_term(self):
        return {"termCode": self.current_term}

    def fetch_courses_by_term(self, term_code):
        self.terms_asked.append(term_code)
        return self.courses

    def fetch_scheduled_courses(self, term_code):
        return self.scheduled_ids

    def fetch_schedule_by_course_id(self, term_code, course_id):
        if course_id in self.fail:
            raise OpenDataAPIError(f"API call for {course_id} failed or exhausted keys.")
        return self.schedules[course_id]


class _Result:
    def __init__(self, scalar=None, rowcount=0):
        self._scalar, self.rowcount = scalar, rowcount

    def scalar(self):
        return self._scalar


class FakeSession:
    """Records every call. `existing` answers the row count; `fail_on` makes a statement raise."""

    def __init__(self, existing=0, fail_on=None):
        self.existing, self.fail_on, self.calls = existing, fail_on, []

    def execute(self, statement, params=None):
        sql = str(statement).strip()
        kind = sql.split()[0].upper()
        self.calls.append((kind, sql, params))
        if self.fail_on == kind:
            raise RuntimeError("database said no")
        if kind == "SELECT":
            return _Result(scalar=self.existing)
        if kind == "DELETE":
            return _Result(rowcount=3)
        return _Result()

    def commit(self):
        self.calls.append(("COMMIT", "", None))

    def rollback(self):
        self.calls.append(("ROLLBACK", "", None))

    def kinds(self):
        return [call[0] for call in self.calls]

    def wrote(self):
        return any(kind in ("INSERT", "DELETE", "UPDATE", "COMMIT") for kind in self.kinds())


TOTAL_REAL_ROWS = sum(len(load_uw(name)) for name in LISTINGS)


# ── What reaches the database ──────────────────────────────────────

def test_a_good_run_is_one_transaction_upsert_then_prune_then_one_commit():
    fetcher, session = FakeFetcher(*real_term()), FakeSession(existing=TOTAL_REAL_ROWS)
    written = fetcher.sync_live_schedule(session, term_code="1271")

    assert written == TOTAL_REAL_ROWS
    assert session.kinds() == ["ROLLBACK", "SELECT", "INSERT", "DELETE", "COMMIT"]
    insert_sql, insert_params = session.calls[2][1], session.calls[2][2]
    assert "ON CONFLICT (term_code, class_number) DO UPDATE" in insert_sql
    assert "course_id = EXCLUDED.course_id" in insert_sql
    assert len({v for k, v in insert_params.items() if k.startswith("class_number_")}) == TOTAL_REAL_ROWS
    in_statement_order = [insert_params[f"class_number_{i}"] for i in range(TOTAL_REAL_ROWS)]
    assert in_statement_order == sorted(in_statement_order), "rows are written in class-number order"
    delete_sql, delete_params = session.calls[3][1], session.calls[3][2]
    assert "term_code = :tc" in delete_sql and delete_params["tc"] == "1271"
    assert len(delete_params["keep"]) == TOTAL_REAL_ROWS

    stats = fetcher.last_schedule_sync
    assert stats["written"] == TOTAL_REAL_ROWS and stats["deleted"] == 3 and stats["pruned"] is True
    assert stats["fetch_failures"] == 0 and stats["parse_failures"] == 0 and stats["unfiled"] == 0
    assert stats["existing_before"] == TOTAL_REAL_ROWS and stats["courses_listed"] == len(LISTINGS)


def test_large_terms_are_written_in_chunks_inside_the_same_transaction():
    fetcher, session = FakeFetcher(*synthetic_term(700, classes=2)), FakeSession()
    assert fetcher.sync_live_schedule(session, term_code="1271") == 1400
    kinds = session.kinds()
    assert kinds.count("INSERT") == 3 and kinds.count("COMMIT") == 1
    assert kinds[-1] == "COMMIT" and kinds.index("DELETE") > max(i for i, k in enumerate(kinds) if k == "INSERT")


def test_without_a_term_it_syncs_uws_current_term():
    fetcher, session = FakeFetcher(*real_term(), current_term="1269"), FakeSession()
    fetcher.sync_live_schedule(session)
    assert fetcher.terms_asked == ["1269"]
    assert session.calls[1][2] == {"tc": "1269"}
    assert {v for k, v in session.calls[2][2].items() if k.startswith("term_code_")} == {"1269"}


# ── Refusing to write ──────────────────────────────────────────────

def test_no_scheduled_courses_is_refused():
    courses, _ = real_term()
    fetcher, session = FakeFetcher(courses, {}), FakeSession(existing=4384)
    with pytest.raises(ScheduleSyncAborted, match="no scheduled courses"):
        fetcher.sync_live_schedule(session, term_code="1271")
    assert session.calls == []


def test_a_scheduled_list_that_is_not_a_list_is_refused():
    courses, schedules = real_term()
    fetcher, session = FakeFetcher(courses, schedules, scheduled_ids={"message": "error"}), FakeSession()
    with pytest.raises(ScheduleSyncAborted):
        fetcher.sync_live_schedule(session, term_code="1271")
    assert session.calls == []


def test_every_fetch_failing_is_refused_and_logged_loudly(caplog):
    courses, schedules = real_term()
    fetcher, session = FakeFetcher(courses, schedules, fail=schedules.keys()), FakeSession(existing=4384)
    with caplog.at_level(logging.DEBUG, logger="OpenDataFetcher"):
        with pytest.raises(ScheduleSyncAborted, match="14 of 14 course fetches failed"):
            fetcher.sync_live_schedule(session, term_code="1271")
    assert session.calls == []
    assert fetcher.last_schedule_sync["fetch_failures"] == 14
    problems = [r for r in caplog.records if "fail" in r.getMessage().lower() or "ABORTED" in r.getMessage()]
    assert problems and all(r.levelno >= logging.WARNING for r in problems), "failures must not be logged at debug"
    assert any(r.levelno == logging.ERROR and "ABORTED" in r.getMessage() for r in caplog.records)


def test_too_many_failed_fetches_is_refused():
    courses, schedules = synthetic_term(40)
    failing = list(schedules)[:3]  # 3 of 40 is 7.5%, above the 5% limit
    fetcher, session = FakeFetcher(courses, schedules, fail=failing), FakeSession(existing=10)
    with pytest.raises(ScheduleSyncAborted, match="3 of 40 course fetches failed"):
        fetcher.sync_live_schedule(session, term_code="1271")
    assert not session.wrote()


def test_a_few_failed_fetches_write_the_rest_but_never_prune(caplog):
    courses, schedules = synthetic_term(40)
    failing = list(schedules)[:2]  # 2 of 40 is exactly the 5% limit: allowed
    fetcher, session = FakeFetcher(courses, schedules, fail=failing), FakeSession(existing=80)
    with caplog.at_level(logging.WARNING, logger="OpenDataFetcher"):
        written = fetcher.sync_live_schedule(session, term_code="1271")

    assert written == 76
    assert session.kinds() == ["ROLLBACK", "SELECT", "INSERT", "COMMIT"], "no DELETE when a fetch failed"
    stats = fetcher.last_schedule_sync
    assert stats["fetch_failures"] == 2 and stats["pruned"] is False and stats["deleted"] == 0
    assert any("2 of 40 course fetches failed" in r.getMessage() for r in caplog.records)
    assert any("NOT pruned" in r.getMessage() for r in caplog.records)


def test_a_fetch_that_returns_the_wrong_shape_counts_as_a_failure():
    courses, schedules = synthetic_term(40)
    schedules[list(schedules)[0]] = {"message": "Internal error"}
    fetcher, session = FakeFetcher(courses, schedules), FakeSession()
    fetcher.sync_live_schedule(session, term_code="1271")
    assert fetcher.last_schedule_sync["fetch_failures"] == 1
    assert "DELETE" not in session.kinds()


def test_zero_rows_is_refused_even_when_every_fetch_succeeded():
    courses, schedules = real_term()
    empty = {course_id: [] for course_id in schedules}
    fetcher, session = FakeFetcher(courses, empty), FakeSession(existing=0)
    with pytest.raises(ScheduleSyncAborted, match="no sections parsed"):
        fetcher.sync_live_schedule(session, term_code="1271")
    assert session.calls == []


def test_an_empty_course_list_cannot_file_anything_and_is_refused():
    _, schedules = real_term()
    fetcher, session = FakeFetcher([], schedules), FakeSession(existing=4384)
    with pytest.raises(ScheduleSyncAborted):
        fetcher.sync_live_schedule(session, term_code="1271")
    assert session.calls == []
    assert fetcher.last_schedule_sync["unfiled"] == TOTAL_REAL_ROWS


def test_far_fewer_rows_than_the_term_holds_is_refused():
    fetcher, session = FakeFetcher(*real_term()), FakeSession(existing=4384)
    with pytest.raises(ScheduleSyncAborted, match=f"only {TOTAL_REAL_ROWS} sections fetched but the term has 4384"):
        fetcher.sync_live_schedule(session, term_code="1271")
    assert session.kinds() == ["ROLLBACK", "SELECT", "ROLLBACK"]
    assert fetcher.last_schedule_sync["written"] == 0


@pytest.mark.parametrize("existing, allowed", [(0, True), (TOTAL_REAL_ROWS, True),
                                               (int(TOTAL_REAL_ROWS / 0.8), True),
                                               (int(TOTAL_REAL_ROWS / 0.8) + 2, False)])
def test_the_shrink_limit_is_80_percent_of_the_current_rows(existing, allowed):
    fetcher, session = FakeFetcher(*real_term()), FakeSession(existing=existing)
    if allowed:
        assert fetcher.sync_live_schedule(session, term_code="1271") == TOTAL_REAL_ROWS
    else:
        with pytest.raises(ScheduleSyncAborted):
            fetcher.sync_live_schedule(session, term_code="1271")
        assert not session.wrote()


def _break_classes(schedules, how_many):
    """Give `how_many` classes a start time that cannot be parsed."""
    broken = []
    for items in schedules.values():
        for item in items:
            if len(broken) < how_many:
                item["scheduleData"][0]["classMeetingStartTime"] = "soon"
                broken.append(item["classNumber"])
    return broken


def test_too_many_unparseable_classes_is_refused():
    courses, schedules = synthetic_term(50)  # 100 classes
    _break_classes(schedules, 3)             # 3%: above the 2% limit
    fetcher, session = FakeFetcher(courses, schedules), FakeSession()
    with pytest.raises(ScheduleSyncAborted, match="3 of 100 classes could not be parsed or filed"):
        fetcher.sync_live_schedule(session, term_code="1271")
    assert session.calls == []


def test_a_few_unparseable_classes_are_counted_logged_and_never_deleted(caplog):
    courses, schedules = synthetic_term(50)
    broken = _break_classes(schedules, 2)    # 2%: allowed
    fetcher, session = FakeFetcher(courses, schedules), FakeSession(existing=100)
    with caplog.at_level(logging.WARNING, logger="OpenDataFetcher"):
        written = fetcher.sync_live_schedule(session, term_code="1271")

    assert written == 98, "the count returned is the rows written, not the classes seen"
    stats = fetcher.last_schedule_sync
    assert stats["parse_failures"] == 2 and stats["classes_seen"] == 100 and stats["rows"] == 98
    insert_params = session.calls[2][2]
    written_classes = {v for k, v in insert_params.items() if k.startswith("class_number_")}
    assert not written_classes & set(broken), "a half-parsed row is never written"
    keep = set(session.calls[3][2]["keep"])
    assert set(broken) <= keep, "a class UW still lists is not deleted because we failed to parse it"
    assert any("2 classes failed to parse" in r.getMessage() and r.levelno == logging.WARNING for r in caplog.records)


def test_a_class_listed_twice_is_written_once():
    courses, schedules = synthetic_term(40)
    first = list(schedules)[0]
    schedules[first].append(dict(schedules[first][0]))
    fetcher, session = FakeFetcher(courses, schedules), FakeSession()
    assert fetcher.sync_live_schedule(session, term_code="1271") == 80
    assert fetcher.last_schedule_sync["duplicates"] == 1


@pytest.mark.parametrize("failing_statement", ["SELECT", "INSERT", "DELETE"])
def test_a_database_error_rolls_back_and_is_raised(failing_statement, caplog):
    fetcher, session = FakeFetcher(*real_term()), FakeSession(fail_on=failing_statement)
    with caplog.at_level(logging.ERROR, logger="OpenDataFetcher"):
        with pytest.raises(RuntimeError, match="database said no"):
            fetcher.sync_live_schedule(session, term_code="1271")
    assert "COMMIT" not in session.kinds()
    assert session.kinds()[-1] == "ROLLBACK"
    assert fetcher.last_schedule_sync["written"] == 0
    assert any("rolled back" in r.getMessage() for r in caplog.records)


def test_dry_run_fetches_parses_checks_and_writes_nothing():
    fetcher, session = FakeFetcher(*real_term()), FakeSession(existing=TOTAL_REAL_ROWS)
    assert fetcher.sync_live_schedule(session, term_code="1271", dry_run=True) == 0
    assert session.kinds() == ["ROLLBACK", "SELECT", "ROLLBACK"]
    stats = fetcher.last_schedule_sync
    assert stats["rows"] == TOTAL_REAL_ROWS and stats["written"] == 0 and stats["dry_run"] is True

    with pytest.raises(ScheduleSyncAborted):  # the plausibility checks still apply
        fetcher.sync_live_schedule(FakeSession(existing=4384), term_code="1271", dry_run=True)


# ── What the table holds afterwards (real SQL on the in-memory database) ──

BROKEN_INSERT = text(
    "INSERT INTO sections (course_id, term_code, class_number, section_code, associated_class,"
    " time_days, instructor, room, enrollment_capacity, enrollment_total)"
    " VALUES (:course_id, :term_code, :class_number, :section_code, 0, :time_days, '', :room, 10, 1)"
)


def seed_broken_term(engine):
    """Rows as production holds them for term 1271 today, plus one stale class and another term."""
    rows = [
        # What the old bulk sync wrote: digits-only code, raw day code, no time, no dates, '' instructor.
        ("CS 135", "1271", 5757, "1", "TR", "UW U"),
        ("CS 135", "1271", 5758, "101", "F", "UW U"),
        ("ECE 457C", "1271", 7490, "1", "F", "UW U"),          # the one-off Friday, as in production
        ("ECE 124", "1271", 4562, "203", "R", "UW U"),
        ("MATH 135", "1271", 6096, "81", "", "ONLN ONLINE"),
        ("PSYCH 499A", "1271", 3147, "101", None, ""),
        # Cross-listed: both classes filed under the listing that came last in the catalogue.
        ("CM 730", "1271", 5562, "1", "MW", "UW U"),
        ("CM 730", "1271", 5802, "1", "MW", "UW U"),
        # A class UW no longer lists.
        ("CS 135", "1271", 9999, "3", "MW", "UW U"),
        # Another term with the same class number: must not be touched.
        ("CS 135", "1261", 5757, "LEC 001", "TTh", "MC 4045"),
    ]
    with engine.begin() as conn:
        for course_id, term_code, class_number, section_code, time_days, room in rows:
            conn.execute(BROKEN_INSERT, {"course_id": course_id, "term_code": term_code, "class_number": class_number,
                                         "section_code": section_code, "time_days": time_days, "room": room})


def snapshot(engine):
    with engine.connect() as conn:
        return [tuple(row) for row in conn.execute(text("SELECT * FROM sections ORDER BY id")).fetchall()]


def many_existing_rows(engine, count):
    with engine.begin() as conn:
        for n in range(count):
            conn.execute(BROKEN_INSERT, {"course_id": "OLD 100", "term_code": "1271", "class_number": 200_000 + n,
                                         "section_code": "1", "time_days": "M", "room": "UW U"})


def test_resync_repairs_every_row_of_the_term_and_only_that_term():
    engine = make_engine()
    seed_broken_term(engine)
    other_term_before = section_rows(engine, "1261")

    with Session(engine) as session:
        written = FakeFetcher(*real_term()).sync_live_schedule(session, term_code="1271")

    rows = section_rows(engine, "1271")
    assert written == len(rows) == TOTAL_REAL_ROWS
    assert 9999 not in rows, "a class UW no longer lists is removed"
    assert section_rows(engine, "1261") == other_term_before, "another term is never touched"

    for class_number, row in rows.items():
        component, number = row["section_code"].split()
        assert component.isalpha() and len(number) == 3, row["section_code"]
        assert row["instructor"] is None and row["last_updated"] is not None
        assert "R" not in (row["time_days"] or "")

    lecture = rows[5757]
    assert (lecture["course_id"], lecture["section_code"], lecture["time_days"]) == ("CS 135", "LEC 001", "TTh")
    assert (lecture["time_start"], lecture["time_end"]) == ("11:30:00", "12:50:00")
    assert (lecture["date_start"], lecture["date_end"]) == ("2027-01-11", "2027-04-12")
    assert (lecture["campus"], lecture["room"]) == ("UW", "UW U")
    assert rows[7490]["time_days"] == "TTh" and rows[7490]["time_start"] == "14:30:00"
    assert rows[4562]["section_code"] == "LAB 203" and rows[4562]["time_days"] == "Th"
    assert rows[6096]["section_code"] == "LEC 081" and rows[6096]["time_days"] is None
    assert rows[6096]["campus"] == "ONLN"
    assert rows[3147]["section_code"] == "DIS 101" and rows[3147]["room"] is None

    # Each cross-listed class goes to its own listing.
    assert rows[5562]["course_id"] == "CS 687" and rows[5802]["course_id"] == "CM 730"
    assert rows[4199]["course_id"] == "LS 351"


def test_running_the_sync_twice_changes_nothing_the_second_time():
    engine = make_engine()
    with Session(engine) as session:
        FakeFetcher(*real_term()).sync_live_schedule(session, term_code="1271")
    first = {k: {c: v for c, v in row.items() if c != "last_updated"} for k, row in section_rows(engine, "1271").items()}
    with Session(engine) as session:
        fetcher = FakeFetcher(*real_term())
        fetcher.sync_live_schedule(session, term_code="1271")
    second = {k: {c: v for c, v in row.items() if c != "last_updated"} for k, row in section_rows(engine, "1271").items()}
    assert first == second, "ids and every column are stable across runs"
    assert fetcher.last_schedule_sync["deleted"] == 0


@pytest.mark.parametrize("scenario", ["all_fetches_fail", "empty_list", "no_classes", "shrink"])
def test_a_refused_sync_leaves_the_term_exactly_as_it_was(scenario):
    engine = make_engine()
    seed_broken_term(engine)
    courses, schedules = real_term()
    if scenario == "all_fetches_fail":
        fetcher = FakeFetcher(courses, schedules, fail=schedules.keys())
    elif scenario == "empty_list":
        fetcher = FakeFetcher(courses, schedules, scheduled_ids=[])
    elif scenario == "no_classes":
        fetcher = FakeFetcher(courses, {course_id: [] for course_id in schedules})
    else:
        many_existing_rows(engine, 400)
        fetcher = FakeFetcher(courses, schedules)
    before = snapshot(engine)
    assert before

    with Session(engine) as session:
        with pytest.raises(ScheduleSyncAborted):
            fetcher.sync_live_schedule(session, term_code="1271")

    assert snapshot(engine) == before
    assert len(section_rows(engine, "1271")) > 0, "the term is never left empty"


def test_a_database_failure_after_the_upsert_undoes_the_upsert():
    """Atomicity on a real engine: the DELETE fails, so the rows already upserted are rolled back."""
    engine = make_engine()
    seed_broken_term(engine)
    before = snapshot(engine)

    class DeleteFails(Session):
        def execute(self, statement, *args, **kwargs):
            if str(statement).lstrip().upper().startswith("DELETE"):
                raise RuntimeError("connection lost")
            return super().execute(statement, *args, **kwargs)

    with DeleteFails(engine) as session:
        with pytest.raises(RuntimeError, match="connection lost"):
            FakeFetcher(*real_term()).sync_live_schedule(session, term_code="1271")

    assert snapshot(engine) == before


def test_work_left_uncommitted_by_an_earlier_step_is_not_committed_by_the_sync():
    """run_full_sync shares one session across steps; a half-done earlier step must not ride along."""
    engine = make_engine()
    with Session(engine) as session:
        session.execute(BROKEN_INSERT, {"course_id": "LEFT 1", "term_code": "1255", "class_number": 1,
                                        "section_code": "1", "time_days": "M", "room": ""})
        FakeFetcher(*real_term()).sync_live_schedule(session, term_code="1271")
    assert section_rows(engine, "1255") == {}
    assert len(section_rows(engine, "1271")) == TOTAL_REAL_ROWS


def test_a_failed_course_keeps_its_rows_and_nothing_is_pruned():
    engine = make_engine()
    courses, schedules = synthetic_term(40)
    with Session(engine) as session:
        FakeFetcher(courses, schedules).sync_live_schedule(session, term_code="1271")
    with engine.begin() as conn:  # a stale class, and a marker on the course whose fetch will fail
        conn.execute(BROKEN_INSERT, {"course_id": "SYN 100", "term_code": "1271", "class_number": 999_999,
                                     "section_code": "9", "time_days": "M", "room": "UW U"})
        conn.execute(text("UPDATE sections SET enrollment_total = 49 WHERE course_id = 'SYN 100'"))

    failing = list(schedules)[0]  # SYN 100
    with Session(engine) as session:
        fetcher = FakeFetcher(courses, schedules, fail=[failing])
        assert fetcher.sync_live_schedule(session, term_code="1271") == 78

    rows = section_rows(engine, "1271")
    assert len(rows) == 81
    assert 999_999 in rows, "no pruning when the state of a course is unknown"
    assert {r["enrollment_total"] for r in rows.values() if r["course_id"] == "SYN 100"} == {49}
    assert {r["enrollment_total"] for r in rows.values() if r["course_id"] == "SYN 101"} == {10}
