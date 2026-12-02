"""Every writer of the `sections` table stores the same row for the same class (B-02, B-28).

Two incompatible formats came from six copies of one parser: the bulk sync
stored "1" and "TR" where the on-demand refresh stored "LEC 001" and "TTh",
and every Winter 2027 section was served wrong. The one rule is now
coursematch.domain.sections: a class is stored as
`parse_class_schedule(item, term, listing).columns()`, filed under the listing
of its own courseOfferNumber. These tests feed the recorded Winter 2027 UW
ClassSchedules responses (tests/fixtures/uw_class_schedules, the cross-listed
CS 687 / CM 730 included) through each writer into the migrated schema on the
disposable PostgreSQL server, and compare what it stored with that row.

The static test keeps the list of code that writes `sections` closed: a new
writer fails it until it is added here, with a comparison of its rows.
"""

import ast
import re
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path

import pytest
from sqlalchemy import Engine, text
from sqlalchemy.orm import Session

from coursematch.domain.sections import (
    SectionRow,
    parse_class_schedule,
    upsert_sections,
)
from tests.uw_recordings import load_recording

REPO_ROOT = Path(__file__).resolve().parents[1]
TERM = "1271"
# Every recorded Winter 2027 course whose numeric id is one listing.
SINGLE_LISTINGS = (
    "CS 135", "CS 330", "CS 341", "ECE 124", "ECE 250", "ECE 457C", "MATH 135",
    "LS 351", "PSYCH 499A", "PD 14", "BUS 461AW", "ARCH 655", "OPTOM 478",
)
# Course id 000626 is two listings; its classes carry the offer number of
# theirs: 5562 is offer 1 (CS 687), 5802 is offer 2 (CM 730).
CROSS_LISTED_RECORDING = "1271_000626_CS687_CM730"
CROSS_LISTED_OFFERS = {"CS 687": 1, "CM 730": 2}
# SYNTHETIC, not recorded: UW listed no instructor on the day of the recordings
# (instructorData is null in every file), so without these a writer that
# dropped instructors would still store the shared row.
SYNTHETIC_INSTRUCTORS = {
    ("CS 135", 5757): [{"instructorFirstName": "Alex", "instructorLastName": "Example"},
                       {"instructorFirstName": "Sam", "instructorLastName": "Placeholder"}],
}
# Migration set A's columns, which the wave-0 statement
# (coursematch.domain.section_parser) does not write.
SET_A_COLUMNS = frozenset({"component", "section_number", "course_offer_number", "meetings"})
# Writer -> the columns it leaves empty, and the package that moves it to the
# shared upsert. Any other difference fails the comparison, and so does a gap
# that has closed: the change that closes one deletes its entry.
NOT_WRITTEN_YET = {
    "bulk sync": (SET_A_COLUMNS, "WP-14"),
}


class RecordedTerm:
    """UW's answers for Winter 2027, built from the recorded responses."""

    def __init__(self) -> None:
        self.courses: list[dict[str, object]] = []  # /v3/Courses/1271: one entry per listing
        self.schedules: dict[str, list[dict[str, object]]] = {}  # course id -> its classes
        self.listing_of: dict[tuple[str, object], str] = {}  # (course id, offer number) -> listing
        for listing in SINGLE_LISTINGS:
            subject, catalog = listing.split()
            items = load_recording(f"{TERM}_{subject}_{catalog}")
            for item in items:
                item["instructorData"] = SYNTHETIC_INSTRUCTORS.get((listing, item["classNumber"]), item["instructorData"])
            self._add(items, {listing: items[0]["courseOfferNumber"]})
        self._add(load_recording(CROSS_LISTED_RECORDING), CROSS_LISTED_OFFERS)

    def _add(self, items: list[dict[str, object]], offers: dict[str, object]) -> None:
        course_id = str(items[0]["courseId"])
        self.schedules[course_id] = items
        for listing, offer in offers.items():
            subject, catalog = listing.split()
            self.courses.append({"courseId": course_id, "courseOfferNumber": offer,
                                 "subjectCode": subject, "catalogNumber": catalog})
            self.listing_of[(course_id, offer)] = listing

    @property
    def listings(self) -> list[str]:
        return [f"{course['subjectCode']} {course['catalogNumber']}" for course in self.courses]

    def classes_under(self, listing: str) -> list[dict[str, object]]:
        """What the UW client's get_schedule_by_course answers: every class under the listing's course id."""
        (course_id,) = {str(c["courseId"]) for c in self.courses if f"{c['subjectCode']} {c['catalogNumber']}" == listing}
        return self.schedules[course_id]

    def shared_rows(self) -> list[SectionRow]:
        return [parse_class_schedule(item, TERM, self.listing_of[(course_id, item["courseOfferNumber"])])
                for course_id, items in self.schedules.items() for item in items]


def recorded_fetcher(term: RecordedTerm):
    """An OpenDataFetcher that answers from `term` instead of calling UW."""
    from coursematch.pipeline.scrapers.opendataapi import OpenDataFetcher

    class RecordedFetcher(OpenDataFetcher):
        def fetch_current_term(self) -> dict[str, object]:
            return {"termCode": TERM}

        def fetch_terms(self) -> list[dict[str, object]]:
            return [{"termCode": TERM}]

        def fetch_courses_by_term(self, term_code: str) -> list[dict[str, object]]:
            return term.courses

        def fetch_scheduled_courses(self, term_code: str) -> list[str]:
            return list(term.schedules)

        def fetch_schedule_by_course_id(self, term_code: str, course_id: object) -> list[dict[str, object]]:
            return term.schedules[str(course_id)]

    return RecordedFetcher()


# ── The writers, each writing the recorded term into an empty table ──
def write_with_the_shared_upsert(engine: Engine, term: RecordedTerm, monkeypatch: pytest.MonkeyPatch) -> None:
    with engine.begin() as conn:
        upsert_sections(conn, term.shared_rows(), fetched_at=datetime.now(UTC))


def write_with_the_bulk_sync(engine: Engine, term: RecordedTerm, monkeypatch: pytest.MonkeyPatch) -> None:
    with Session(engine) as session:
        recorded_fetcher(term).sync_live_schedule(session, term_code=TERM)


def write_with_the_on_demand_refresh(engine: Engine, term: RecordedTerm, monkeypatch: pytest.MonkeyPatch) -> None:
    from coursematch.api import courses
    from coursematch.api.uw_api_pool import UwResult, UwStatus

    fetched_at = datetime.now(UTC)

    def get_class_schedule(subject: str, catalog: str, term_code: str, *, filter_offer: bool = True,
                           **options: object) -> UwResult:
        """What the UW client answers: every class under the listing's course id, or with
        `filter_offer` (its default) only the classes of the listing's own offer."""
        listing = f"{subject} {catalog}"
        classes = term.classes_under(listing)
        if filter_offer:
            classes = [item for item in classes
                       if term.listing_of[(str(item["courseId"]), item["courseOfferNumber"])] == listing]
        return UwResult(UwStatus.OK, classes, fetched_at)

    monkeypatch.setattr(courses, "get_class_schedule", get_class_schedule)
    for listing in term.listings:
        courses.refresh_course_sections(listing, TERM)


def write_with_the_history_sync(engine: Engine, term: RecordedTerm, monkeypatch: pytest.MonkeyPatch) -> None:
    from coursematch.api import uw_api_pool

    answers = {f"/v3/Courses/{TERM}": term.courses, f"/v3/ClassSchedules/{TERM}": list(term.schedules)}
    monkeypatch.setattr(uw_api_pool, "uw_api_get", lambda path, **kwargs: answers.get(path))
    with Session(engine) as session:
        recorded_fetcher(term).sync_schedule_history(session, max_workers=2)


Writer = Callable[[Engine, RecordedTerm, pytest.MonkeyPatch], None]
WRITERS: dict[str, Writer] = {
    "shared upsert": write_with_the_shared_upsert,
    "bulk sync": write_with_the_bulk_sync,
    "on-demand refresh": write_with_the_on_demand_refresh,
    "history sync": write_with_the_history_sync,
}


@pytest.fixture
def recorded_term() -> RecordedTerm:
    return RecordedTerm()


@pytest.fixture
def stored(writer: str, app_database: Engine, recorded_term: RecordedTerm,
           monkeypatch: pytest.MonkeyPatch) -> dict[int, dict[str, object]]:
    """What the writer named by the test's `writer` parameter stored, by class number."""
    WRITERS[writer](app_database, recorded_term, monkeypatch)
    with app_database.connect() as conn:
        rows = conn.execute(text("SELECT * FROM sections WHERE term_code = :term"), {"term": TERM}).mappings()
        return {row["class_number"]: dict(row) for row in rows}


def test_the_shared_rule_files_each_cross_listed_class_under_its_own_offers_listing(recorded_term):
    shared = {row.class_number: row.columns() for row in recorded_term.shared_rows()}
    assert {number: shared[number]["course_id"] for number in (5562, 5802)} == {5562: "CS 687", 5802: "CM 730"}
    assert shared[5757]["instructor"] == "Alex Example, Sam Placeholder"
    assert len(shared) > 50


@pytest.mark.parametrize("writer", [
    "shared upsert", "bulk sync", "on-demand refresh", "history sync",
])
def test_every_writer_stores_the_shared_row(writer, stored, recorded_term):
    shared = {row.class_number: row.columns() for row in recorded_term.shared_rows()}
    assert stored.keys() == shared.keys(), f"classes only one of them has: {sorted(stored.keys() ^ shared.keys())}"
    not_written, package = NOT_WRITTEN_YET.get(writer, (frozenset(), ""))
    found = {(number, column): (stored[number][column], value)
             for number, row in shared.items() for column, value in row.items()
             if column != "course_id" and stored[number][column] != value}  # course_id: the test below
    known = {(number, column) for number, row in shared.items() for column in not_written if row[column] is not None}
    unexplained = [f"class {number}: {column} = {found[number, column][0]!r}, the shared row has "
                   f"{found[number, column][1]!r}" for number, column in sorted(found.keys() - known)]
    assert not unexplained, "\n".join(unexplained)
    written_now = sorted({column for _, column in known - found.keys()})
    assert not written_now, f"the {writer} now writes {written_now}: delete them from NOT_WRITTEN_YET ({package})"


@pytest.mark.parametrize("writer", [
    "shared upsert", "bulk sync", "on-demand refresh", "history sync",
])
def test_every_writer_files_each_class_under_the_listing_of_its_own_offer(writer, stored, recorded_term):
    expected = {row.class_number: row.course_id for row in recorded_term.shared_rows()}
    filed = {number: row["course_id"] for number, row in stored.items()}
    assert {number: filed.get(number) for number in (5562, 5802)} == {5562: "CS 687", 5802: "CM 730"}
    assert filed == expected


# ── Which code writes `sections` ───────────────────────────────────
SQL_WRITE = re.compile(
    r"\b(?:INSERT\s+INTO|UPDATE(?:\s+ONLY)?|DELETE\s+FROM(?:\s+ONLY)?|TRUNCATE(?:\s+TABLE)?(?:\s+ONLY)?|MERGE\s+INTO)"
    r"\s+(?:\"?\w+\"?\s*\.\s*)?\"?sections\"?(?!\w)",
    re.IGNORECASE,
)
# Calls that write the rows or table given as an argument: SQLAlchemy Core
# statements and Session methods.
WRITES_ITS_ARGUMENT = frozenset({
    "insert", "pg_insert", "update", "delete", "add", "add_all", "merge",
    "bulk_insert_mappings", "bulk_update_mappings", "bulk_save_objects",
})
# Methods that write the table they are called on (Section.__table__.insert())
# or the rows a query selects (db.query(Section).filter(...).delete()).
WRITES_ITS_TABLE = frozenset({"insert", "update", "delete"})
WRITES_ITS_QUERY = frozenset({"update", "delete"})
SKIPPED_FOLDERS = frozenset({"tests", "alembic", "temp-skills", "tmp-skills", "__pycache__", "venv", ".venv", ".git"})

# file -> what it writes. The full-row writers are compared above.
KNOWN_SECTION_WRITERS = {
    "coursematch/domain/sections.py": "upsert_sections and mark_removed, the shared writers (compared)",
    "coursematch/domain/section_parser.py": "the bulk sync's wave-0 statement; also courses.py's hotfix shim",
    "coursematch/pipeline/scrapers/opendataapi.py": "wave-0 bulk sync and its prune, sync_live_schedule (compared); "
                                                    "kept for tests/hotfix, WP-14",
}


def _called_name(call: ast.Call) -> str | None:
    if isinstance(call.func, ast.Attribute):
        return call.func.attr
    return call.func.id if isinstance(call.func, ast.Name) else None


class SectionsTableRefs:
    """Which expressions of one module stand for the Section model or the `sections` table.

    Section under any import alias or as an attribute (models.Section), its
    __table__, Table("sections") / table("sections"), metadata.tables["sections"],
    and, followed through the module, names assigned one of those and functions
    that return one (WP-03 writes through `table = _sections_table()`).
    """

    def __init__(self, tree: ast.Module) -> None:
        self.names = {"Section"} | {
            alias.asname for node in ast.walk(tree) if isinstance(node, ast.ImportFrom)
            for alias in node.names if alias.name == "Section" and alias.asname
        }
        self.functions: set[str] = set()
        while self._follow_assignments_and_returns(tree):
            pass

    def _follow_assignments_and_returns(self, tree: ast.Module) -> bool:
        before = len(self.names) + len(self.functions)
        for node in ast.walk(tree):
            if isinstance(node, (ast.Assign, ast.AnnAssign, ast.NamedExpr)) and node.value and self.refers(node.value):
                targets = node.targets if isinstance(node, ast.Assign) else [node.target]
                self.names.update(target.id for target in targets if isinstance(target, ast.Name))
            elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and any(
                isinstance(inner, ast.Return) and inner.value and self.refers(inner.value) for inner in ast.walk(node)
            ):
                self.functions.add(node.name)
        return len(self.names) + len(self.functions) > before

    def refers(self, node: ast.AST) -> bool:
        if isinstance(node, ast.Name):
            return node.id in self.names
        if isinstance(node, ast.Attribute):
            return node.attr == "Section" or (node.attr == "__table__" and self.refers(node.value))
        if isinstance(node, ast.Subscript):  # metadata.tables["sections"]
            return (isinstance(node.value, ast.Attribute) and node.value.attr == "tables"
                    and isinstance(node.slice, ast.Constant) and node.slice.value == "sections")
        if isinstance(node, ast.Call):
            name = _called_name(node)
            if name in ("Table", "table"):
                return bool(node.args) and isinstance(node.args[0], ast.Constant) and node.args[0].value == "sections"
            return name in self.functions
        return False

    def mentioned_in(self, node: ast.AST) -> bool:
        return any(self.refers(inner) for inner in ast.walk(node))

    def queried_by(self, node: ast.AST) -> bool:
        """True when `node` is a method chain that starts from query(<Section>)."""
        while isinstance(node, (ast.Attribute, ast.Call)):
            if isinstance(node, ast.Call):
                if _called_name(node) == "query" and any(self.refers(arg) for arg in node.args):
                    return True
                node = node.func
            else:
                node = node.value
        return False


def writes_sections(source: str) -> bool:
    """True when `source` holds SQL that writes `sections`, or a SQLAlchemy write of Section or its table."""
    tree = ast.parse(source)
    refs = SectionsTableRefs(tree)
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str) and SQL_WRITE.search(node.value):
            return True
        if not isinstance(node, ast.Call):
            continue
        name = _called_name(node)
        arguments = [*node.args, *(keyword.value for keyword in node.keywords)]
        if name in WRITES_ITS_ARGUMENT and any(refs.mentioned_in(argument) for argument in arguments):
            return True
        if isinstance(node.func, ast.Attribute):
            if name in WRITES_ITS_TABLE and refs.refers(node.func.value):
                return True
            if name in WRITES_ITS_QUERY and refs.queried_by(node.func.value):
                return True
    return False


@pytest.mark.parametrize("source", [
    # SQL, with or without a schema and quotes
    'conn.execute(text("UPDATE sections SET enrollment_total = 1"))',
    'sql = f"INSERT INTO sections ({cols}) VALUES ..."',
    'text("insert into public.sections (class_number) values (1)")',
    'text(\'DELETE FROM "public"."sections" WHERE term_code = :t\')',
    'text("TRUNCATE TABLE sections")',
    # Core statements on the model or its table
    "stmt = insert(Section).values(rows)",
    "db.execute(sa.delete(Section).where(Section.term_code == t))",
    "stmt = pg_insert(models.Section).values(rows)",
    "from coursematch.database.models import Section as S\nstmt = update(S).values(x=1)",
    "stmt = models.Section.__table__.insert()",
    "conn.execute(Section.__table__.delete())",
    "table = Section.__table__\nstmt = insert(table).values(rows)",
    "stmt = insert(Base.metadata.tables['sections'])",
    "stmt = sa.table('sections', sa.column('class_number')).update()",
    # WP-03's canonical writer: the table comes from a function
    ("def _sections_table():\n    from coursematch.database.models import Section\n    return Section.__table__\n"
     "def upsert(conn, values):\n    table = _sections_table()\n    conn.execute(insert(table).values(values))"),
    # Session writes
    "db.add(Section(class_number=1))",
    "db.add_all([Section(**row) for row in rows])",
    "db.merge(models.Section(class_number=1))",
    "db.bulk_insert_mappings(Section, rows)",
    "db.bulk_update_mappings(mapper=Section, mappings=rows)",
    "db.query(Section).filter(x).delete()",
    "db.query(models.Section).filter_by(term_code=t).update({'is_closed': True})",
])
def test_the_scan_recognises_sql_and_orm_writes(source):
    assert writes_sections(source)


@pytest.mark.parametrize("source", [
    'conn.execute(text("SELECT * FROM sections"))',
    'text("UPDATE sections_backup SET x = 1")',
    "# we update sections nightly\nx = select(Section)",
    "rows = db.query(Section).filter(x).all()",
    "db.add(AppUser(clerk_id='u'))",
    "stmt = delete(Schedule).where(Schedule.section_id == 1)",
    "table = Course.__table__\nstmt = insert(table)",
    "counts.update({'sections': 3})",
])
def test_the_scan_ignores_reads_and_writes_of_other_tables(source):
    assert not writes_sections(source)


def test_every_writer_of_sections_is_known():
    writers = {
        path.relative_to(REPO_ROOT).as_posix()
        for path in REPO_ROOT.rglob("*.py")
        if not SKIPPED_FOLDERS.intersection(path.relative_to(REPO_ROOT).parts)
        and writes_sections(path.read_text(encoding="utf-8"))
    }
    unknown = sorted(writers - KNOWN_SECTION_WRITERS.keys())
    gone = sorted(KNOWN_SECTION_WRITERS.keys() - writers)
    assert not unknown, (f"new code writes `sections`: {unknown}. Write through the shared upsert and add the "
                         "writer to KNOWN_SECTION_WRITERS with a test that compares its rows with the bulk sync's.")
    assert not gone, f"no longer writes `sections`: {gone}; delete it from KNOWN_SECTION_WRITERS"
