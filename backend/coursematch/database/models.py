"""
SQLAlchemy ORM models: one class per table, exactly as the migrations build it.

The schema belongs to the Alembic migrations in alembic/. These classes follow
it, including its odd corners, because production's data lives in that shape:
`reviews`, `programs` and `course_outlines` keep dates, numbers and embeddings
as text, `course_outlines` has no primary key, and several references between
tables are not foreign keys. Changing those is a migration first (decision
D-75), then a change here. tests/db checks that these classes and the migrated
schema are the same.

Columns with a database default also keep the Python-side default they had,
so ORM objects carry the value before they are flushed.
"""

import datetime as dt
import uuid
from typing import Any, ClassVar

import numpy as np
from pgvector.sqlalchemy import Vector
from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Time,
    UniqueConstraint,
    Uuid,
    false,
    text,
    true,
)
from sqlalchemy.dialects.postgresql import JSONB, TSVECTOR
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column
from sqlalchemy.sql import func

VECTOR_DIM = 768  # text-embedding-005 output dimension

ZERO = text("0")


class Base(DeclarativeBase):
    pass


def _one_of(column: str, values: tuple[str, ...]) -> str:
    """SQL for "column is one of values", for a CHECK constraint."""
    return f"{column} IN ({', '.join(repr(value) for value in values)})"


def _hnsw_index(name: str, column: str) -> Index:
    """An HNSW cosine index, built as the baseline builds it."""
    return Index(
        name, column,
        postgresql_using="hnsw",
        postgresql_with={"m": 16, "ef_construction": 64},
        postgresql_ops={column: "vector_cosine_ops"},
    )


# ════════════════════════════════════════════════════════════════════
# Pipeline management and reference data
# ════════════════════════════════════════════════════════════════════

class ScrapingTask(Base):
    __tablename__ = "scraping_tasks"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    source_type: Mapped[str] = mapped_column(String(50))
    target_identifier: Mapped[str] = mapped_column(String(100))
    status: Mapped[str | None] = mapped_column(String(20), default="pending", server_default="pending")
    retry_count: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    last_error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(),
    )

    __table_args__ = (
        UniqueConstraint("source_type", "target_identifier", name="uq_task_source_target"),
        Index("idx_tasks_status", "status"),
    )

    def __repr__(self) -> str:
        return f"<ScrapingTask({self.target_identifier}, {self.status})>"


class Subject(Base):
    __tablename__ = "subjects"

    code: Mapped[str] = mapped_column(String(10), primary_key=True)
    name: Mapped[str | None] = mapped_column(Text)
    last_scraped: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    breadth_category: Mapped[str | None] = mapped_column(String(20))

    def __repr__(self) -> str:
        return f"<Subject({self.code})>"


class Term(Base):
    """UW's terms as the OpenData API lists them. Which terms the app offers is SupportedTerm."""

    __tablename__ = "terms"

    term_code: Mapped[str] = mapped_column(String(10), primary_key=True)
    name: Mapped[str] = mapped_column(Text)
    start_date: Mapped[dt.date | None] = mapped_column(Date)
    end_date: Mapped[dt.date | None] = mapped_column(Date)
    is_active: Mapped[bool | None] = mapped_column(Boolean, default=False, server_default=false())
    last_updated: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(),
    )

    def __repr__(self) -> str:
        return f"<Term({self.term_code}, {self.name})>"


class SupportedTerm(Base):
    """The terms the app offers. At most one row is the default term."""

    __tablename__ = "supported_terms"

    term_code: Mapped[str] = mapped_column(String(10), primary_key=True)
    label: Mapped[str] = mapped_column(String(50))
    is_default: Mapped[bool | None] = mapped_column(Boolean, default=False, server_default=false())
    is_active: Mapped[bool | None] = mapped_column(Boolean, default=True, server_default=true())
    sort_order: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)

    __table_args__ = (
        Index(
            "uq_supported_terms_single_default", "is_default",
            unique=True, postgresql_where=text("is_default"),
        ),
    )


class AcademicOrganization(Base):
    __tablename__ = "academic_organizations"

    code: Mapped[str] = mapped_column(String(50), primary_key=True)
    name: Mapped[str] = mapped_column(Text)
    description: Mapped[str | None] = mapped_column(Text)
    parent_org_code: Mapped[str | None] = mapped_column(String(50))
    last_updated: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(),
    )

    def __repr__(self) -> str:
        return f"<AcademicOrganization({self.code})>"


class CampusLocation(Base):
    __tablename__ = "campus_locations"

    building_code: Mapped[str] = mapped_column(String(20), primary_key=True)
    building_name: Mapped[str | None] = mapped_column(Text)
    latitude: Mapped[float | None] = mapped_column(Float)
    longitude: Mapped[float | None] = mapped_column(Float)
    geojson: Mapped[str | None] = mapped_column(Text)
    last_updated: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(),
    )

    def __repr__(self) -> str:
        return f"<CampusLocation({self.building_code})>"


class ImportantDate(Base):
    __tablename__ = "important_dates"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    term_code: Mapped[str | None] = mapped_column(String(10))
    category: Mapped[str | None] = mapped_column(String(50))
    title: Mapped[str] = mapped_column(Text)
    description: Mapped[str | None] = mapped_column(Text)
    start_date: Mapped[dt.date | None] = mapped_column(Date)
    end_date: Mapped[dt.date | None] = mapped_column(Date)
    last_updated: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(),
    )

    __table_args__ = (Index("idx_dates_term", "term_code"),)

    def __repr__(self) -> str:
        return f"<ImportantDate({self.title})>"


class CalendarTermDate(Base):
    """Dates from the undergraduate calendar's important-dates page."""

    __tablename__ = "calendar_term_dates"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    academic_year: Mapped[str] = mapped_column(String(10))
    term_name: Mapped[str] = mapped_column(String(20))
    event_type: Mapped[str] = mapped_column(String(100))
    date: Mapped[dt.date] = mapped_column(Date)

    __table_args__ = (Index("idx_ctd_term", "academic_year", "term_name"),)


class ExamSchedule(Base):
    __tablename__ = "exam_schedules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    term_code: Mapped[str | None] = mapped_column(String(10))
    course_id: Mapped[str | None] = mapped_column(String(20), ForeignKey("courses.course_id"))
    section_code: Mapped[str | None] = mapped_column(String(20))
    day: Mapped[str | None] = mapped_column(String(20))
    date: Mapped[dt.date | None] = mapped_column(Date)
    start_time: Mapped[dt.time | None] = mapped_column(Time)
    end_time: Mapped[dt.time | None] = mapped_column(Time)
    location: Mapped[str | None] = mapped_column(String(100))
    notes: Mapped[str | None] = mapped_column(Text)
    last_updated: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(),
    )

    __table_args__ = (
        UniqueConstraint(
            "term_code", "course_id", "section_code", name="exam_schedules_term_code_course_id_section_code_key",
        ),
        Index("idx_exams_course", "course_id"),
    )

    def __repr__(self) -> str:
        return f"<ExamSchedule({self.course_id}, {self.term_code})>"


# ════════════════════════════════════════════════════════════════════
# Courses and sections
# ════════════════════════════════════════════════════════════════════

class Course(Base):
    __tablename__ = "courses"

    course_id: Mapped[str] = mapped_column(Text, primary_key=True)
    subject_code: Mapped[str | None] = mapped_column(Text)
    catalog_number: Mapped[str | None] = mapped_column(Text)
    title: Mapped[str | None] = mapped_column(Text)
    description: Mapped[str | None] = mapped_column(Text)
    credits: Mapped[float | None] = mapped_column(Float)
    last_updated: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(),
    )
    prereqs_text: Mapped[str | None] = mapped_column(Text)
    prereqs_courses: Mapped[str | None] = mapped_column(Text)
    antireqs_text: Mapped[str | None] = mapped_column(Text)
    antireqs_courses: Mapped[str | None] = mapped_column(Text)
    coreqs_text: Mapped[str | None] = mapped_column(Text)
    cross_listed: Mapped[str | None] = mapped_column(Text)
    calendar_pid: Mapped[str | None] = mapped_column(Text)
    calendar_updated: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    prereqs_html: Mapped[str | None] = mapped_column(Text)
    prereqs_json: Mapped[str | None] = mapped_column(Text)
    antireqs_html: Mapped[str | None] = mapped_column(Text)
    antireqs_json: Mapped[str | None] = mapped_column(Text)
    coreqs_html: Mapped[str | None] = mapped_column(Text)
    description_embedding: Mapped[np.ndarray | None] = mapped_column(Vector(VECTOR_DIM))
    breadth_category: Mapped[str | None] = mapped_column(String(20))
    search_vector: Mapped[str | None] = mapped_column(TSVECTOR)
    # Hash of the text description_embedding was computed from; the embedder
    # re-embeds when the current text hashes differently.
    embedding_hash: Mapped[str | None] = mapped_column(String(64))

    __table_args__ = (
        _hnsw_index("idx_courses_embedding_hnsw", "description_embedding"),
        Index("idx_courses_search_gin", "search_vector", postgresql_using="gin"),
    )

    def __repr__(self) -> str:
        return f"<Course({self.course_id})>"


class Section(Base):
    """One class of one course in one term, keyed by (term_code, class_number).

    Rows are never deleted: removed_at is set when UW stops listing the class.
    time_days/time_start/time_end hold the class's main meeting; `meetings`
    holds all of them. seats_updated_at is when the seat counts were fetched;
    last_updated is when the whole row was.
    """

    __tablename__ = "sections"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    course_id: Mapped[str] = mapped_column(String(20))
    term_code: Mapped[str] = mapped_column(String(10))
    class_number: Mapped[int] = mapped_column(Integer)
    section_code: Mapped[str | None] = mapped_column(String(20))
    campus: Mapped[str | None] = mapped_column(String(50))
    associated_class: Mapped[int | None] = mapped_column(Integer)
    related_component_1: Mapped[str | None] = mapped_column(String(10))
    related_component_2: Mapped[str | None] = mapped_column(String(10))
    enrollment_capacity: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    enrollment_total: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    waitlist_capacity: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    waitlist_total: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    time_days: Mapped[str | None] = mapped_column(String(20))
    time_start: Mapped[dt.time | None] = mapped_column(Time)
    time_end: Mapped[dt.time | None] = mapped_column(Time)
    date_start: Mapped[dt.date | None] = mapped_column(Date)
    date_end: Mapped[dt.date | None] = mapped_column(Date)
    instructor: Mapped[str | None] = mapped_column(Text)
    room: Mapped[str | None] = mapped_column(String(100))
    is_closed: Mapped[bool | None] = mapped_column(Boolean, default=False, server_default=false())
    last_updated: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(),
    )
    component: Mapped[str | None] = mapped_column(String(10))
    section_number: Mapped[int | None] = mapped_column(Integer)
    meetings: Mapped[list[dict[str, Any]] | None] = mapped_column(JSONB)
    course_offer_number: Mapped[int | None] = mapped_column(Integer)
    removed_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    seats_updated_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        UniqueConstraint("term_code", "class_number", name="sections_term_code_class_number_key"),
        CheckConstraint("meetings IS NULL OR jsonb_typeof(meetings) = 'array'", name="ck_sections_meetings_is_array"),
        Index("idx_sections_course", "course_id"),
        Index("idx_sections_course_class", "course_id", "class_number"),
    )

    def __repr__(self) -> str:
        return f"<Section({self.class_number}, {self.section_code})>"


class CourseAvailability(Base):
    """Catalogue presence per term (UW's Courses endpoint), not whether a course has sections."""

    __tablename__ = "course_availability"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    course_id: Mapped[str | None] = mapped_column(String(20), ForeignKey("courses.course_id", ondelete="CASCADE"))
    term_code: Mapped[str | None] = mapped_column(String(10))
    last_updated: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=text("CURRENT_TIMESTAMP"), onupdate=func.now(),
    )

    __table_args__ = (
        UniqueConstraint("course_id", "term_code", name="uq_course_term_availability"),
        Index("idx_availability_term", "term_code"),
    )

    def __repr__(self) -> str:
        return f"<CourseAvailability({self.course_id}, {self.term_code})>"


class QuestSectionRaw(Base):
    """Rows scraped from Quest class-search pages, kept as found."""

    __tablename__ = "quest_sections_raw"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    term_code: Mapped[str] = mapped_column(String(10))
    subject_code: Mapped[str] = mapped_column(String(10), ForeignKey("subjects.code"))
    course_id: Mapped[str | None] = mapped_column(String(20))
    linked_section_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("sections.id"))
    course_id_text: Mapped[str | None] = mapped_column(String(40))
    catalog_number: Mapped[str | None] = mapped_column(String(20))
    course_title: Mapped[str | None] = mapped_column(Text)
    class_number: Mapped[int | None] = mapped_column(Integer)
    section_code: Mapped[str | None] = mapped_column(String(40))
    section_component: Mapped[str | None] = mapped_column(String(20))
    section_label_full: Mapped[str | None] = mapped_column(Text)
    campus: Mapped[str | None] = mapped_column(String(100))
    day_time: Mapped[str | None] = mapped_column(Text)
    room: Mapped[str | None] = mapped_column(Text)
    instructor: Mapped[str | None] = mapped_column(Text)
    meeting_dates: Mapped[str | None] = mapped_column(Text)
    status: Mapped[str | None] = mapped_column(String(30))
    status_icon_alt: Mapped[str | None] = mapped_column(String(100))
    is_open: Mapped[bool | None] = mapped_column(Boolean)
    is_closed: Mapped[bool | None] = mapped_column(Boolean)
    course_index: Mapped[int | None] = mapped_column(Integer)
    row_index: Mapped[int | None] = mapped_column(Integer)
    course_notes: Mapped[str | None] = mapped_column(Text)
    source_file: Mapped[str] = mapped_column(Text)
    raw_row_html: Mapped[str | None] = mapped_column(Text)
    parsed_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        UniqueConstraint(
            "term_code", "subject_code", "class_number", "section_code", "row_index",
            name="quest_sections_raw_term_code_subject_code_class_number_sect_key",
        ),
        Index("idx_qsr_class_num", "term_code", "class_number"),
        Index("idx_qsr_course_id", "course_id"),
        Index("idx_qsr_linked_section_id", "linked_section_id"),
        Index("idx_qsr_term_subject", "term_code", "subject_code"),
    )


class QuestSubjectScrapeAudit(Base):
    """One row per (term, subject) Quest scrape: what was parsed and whether it worked."""

    __tablename__ = "quest_subject_scrape_audit"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    term_code: Mapped[str] = mapped_column(String(10))
    subject_code: Mapped[str] = mapped_column(String(10), ForeignKey("subjects.code"))
    source_file: Mapped[str | None] = mapped_column(Text)
    xml_size_bytes: Mapped[int | None] = mapped_column(BigInteger, default=0, server_default=ZERO)
    course_count: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    section_count: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    has_data: Mapped[bool | None] = mapped_column(Boolean, default=False, server_default=false())
    parse_status: Mapped[str] = mapped_column(String(30), default="unknown", server_default="unknown")
    parse_error: Mapped[str | None] = mapped_column(Text)
    parsed_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        UniqueConstraint("term_code", "subject_code", name="quest_subject_scrape_audit_term_code_subject_code_key"),
        Index("idx_qssa_subject", "subject_code"),
        Index("idx_qssa_term", "term_code"),
    )


# ════════════════════════════════════════════════════════════════════
# Outlines
# ════════════════════════════════════════════════════════════════════

class CourseOutline(Base):
    """Scraped outline pages. Every column is text and the table has no primary key.

    The ORM identifies rows by `id`, which the table does not enforce (D-68 adds the key).
    """

    __tablename__ = "course_outlines"

    id: Mapped[int | None] = mapped_column(BigInteger)
    course_id: Mapped[str | None] = mapped_column(Text)
    term: Mapped[str | None] = mapped_column(Text)
    season: Mapped[str | None] = mapped_column(Text)
    sections: Mapped[str | None] = mapped_column(Text)
    types: Mapped[str | None] = mapped_column(Text)
    instructors: Mapped[str | None] = mapped_column(Text)
    title: Mapped[str | None] = mapped_column(Text)
    outline_url: Mapped[str | None] = mapped_column(Text)
    html_content: Mapped[str | None] = mapped_column(Text)
    description: Mapped[str | None] = mapped_column(Text)
    learning_outcomes: Mapped[str | None] = mapped_column(Text)
    assessment: Mapped[str | None] = mapped_column(Text)
    schedule: Mapped[str | None] = mapped_column(Text)
    textbooks: Mapped[str | None] = mapped_column(Text)
    fetched_at: Mapped[str | None] = mapped_column(Text)
    assessment_structured: Mapped[str | None] = mapped_column(Text)
    content_embedding: Mapped[str | None] = mapped_column(Text)
    description_embedding: Mapped[str | None] = mapped_column(Text)

    __mapper_args__: ClassVar[dict[str, Any]] = {"primary_key": [id]}

    def __repr__(self) -> str:
        return f"<CourseOutline({self.course_id}, {self.term})>"


class CourseOutlineMeeting(Base):
    """Meeting rows parsed from an outline page. `outline_id` is the scraper's id, not CourseOutline.id."""

    __tablename__ = "course_outline_meetings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    outline_id: Mapped[str] = mapped_column(String(50))
    subject: Mapped[str] = mapped_column(String(10))
    catalog_number: Mapped[str] = mapped_column(String(10))
    term_code: Mapped[str | None] = mapped_column(String(10))
    component: Mapped[str | None] = mapped_column(String(10))
    section: Mapped[str | None] = mapped_column(String(10))
    meeting_days: Mapped[str | None] = mapped_column(Text)  # JSON list of days
    start_time: Mapped[str | None] = mapped_column(String(10))
    end_time: Mapped[str | None] = mapped_column(String(10))
    start_date: Mapped[str | None] = mapped_column(String(20))
    end_date: Mapped[str | None] = mapped_column(String(20))
    location: Mapped[str | None] = mapped_column(String(100))
    instructor_name: Mapped[str | None] = mapped_column(Text)
    instructor_email: Mapped[str | None] = mapped_column(String(200))

    __table_args__ = (
        Index("idx_om_outline", "outline_id"),
        Index("idx_om_subject_cat", "subject", "catalog_number"),
    )

    def __repr__(self) -> str:
        return f"<CourseOutlineMeeting({self.subject} {self.catalog_number}, term={self.term_code})>"


class CourseOutlineTextSection(Base):
    """Text chunks parsed from an outline page, for semantic search."""

    __tablename__ = "course_outline_text_sections"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    outline_id: Mapped[str] = mapped_column(String(50))
    subject: Mapped[str] = mapped_column(String(10))
    catalog_number: Mapped[str] = mapped_column(String(10))
    term_code: Mapped[str | None] = mapped_column(String(10))
    section_type: Mapped[str] = mapped_column(String(50))  # DESCRIPTION, LEARNING_OUTCOMES, ...
    text: Mapped[str | None] = mapped_column(Text)
    html: Mapped[str | None] = mapped_column(Text)
    content_embedding: Mapped[np.ndarray | None] = mapped_column(Vector(VECTOR_DIM))

    __table_args__ = (
        Index("idx_ots_outline", "outline_id"),
        Index("idx_ots_subject_cat", "subject", "catalog_number"),
        Index("idx_ots_type", "section_type"),
    )

    def __repr__(self) -> str:
        return f"<CourseOutlineTextSection({self.subject} {self.catalog_number}, type={self.section_type})>"


class CourseFutureOffering(Base):
    """Planned offerings from the calendar; read by the get_future_offerings tool."""

    __tablename__ = "course_future_offerings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    subject: Mapped[str] = mapped_column(String(10))
    catalog_number: Mapped[str] = mapped_column(String(10))
    term_code: Mapped[str] = mapped_column(String(10))
    offering_status: Mapped[str | None] = mapped_column(String(10))  # C, O, ?, "" (legend lives in the tool)

    __table_args__ = (
        UniqueConstraint("subject", "catalog_number", "term_code", name="uq_future_offering"),
        Index("idx_future_subj_cat", "subject", "catalog_number"),
    )

    def __repr__(self) -> str:
        return f"<CourseFutureOffering({self.subject} {self.catalog_number}, term={self.term_code})>"


# ════════════════════════════════════════════════════════════════════
# Programs and regulations
# ════════════════════════════════════════════════════════════════════

class Program(Base):
    """Academic programs from the calendar. Keyed by program_id; `pid` is the calendar's id."""

    __tablename__ = "programs"

    program_id: Mapped[str] = mapped_column(Text, primary_key=True)
    code: Mapped[str | None] = mapped_column(Text)
    title: Mapped[str | None] = mapped_column(Text)
    credential_type: Mapped[str | None] = mapped_column(Text)
    field_of_study: Mapped[str | None] = mapped_column(Text)
    faculty: Mapped[str | None] = mapped_column(Text)
    is_coop: Mapped[str | None] = mapped_column(Text)
    required_courses: Mapped[str | None] = mapped_column(Text)
    required_courses_json: Mapped[str | None] = mapped_column(Text)
    elective_courses: Mapped[str | None] = mapped_column(Text)
    specializations: Mapped[str | None] = mapped_column(Text)
    admission_summary: Mapped[str | None] = mapped_column(Text)
    graduation_summary: Mapped[str | None] = mapped_column(Text)
    coop_summary: Mapped[str | None] = mapped_column(Text)
    course_requirements_html: Mapped[str | None] = mapped_column(Text)
    admission_html: Mapped[str | None] = mapped_column(Text)
    graduation_html: Mapped[str | None] = mapped_column(Text)
    coop_html: Mapped[str | None] = mapped_column(Text)
    specializations_html: Mapped[str | None] = mapped_column(Text)
    additional_notes_html: Mapped[str | None] = mapped_column(Text)
    raw_json: Mapped[str | None] = mapped_column(Text)
    calendar_updated: Mapped[str | None] = mapped_column(Text)
    last_updated: Mapped[str | None] = mapped_column(Text)
    requirements_structured: Mapped[str | None] = mapped_column(Text)
    description_embedding: Mapped[str | None] = mapped_column(Text)
    date_start: Mapped[dt.date | None] = mapped_column(Date)
    catalog_activation_date: Mapped[dt.date | None] = mapped_column(Date)
    pid: Mapped[str | None] = mapped_column(String(100))

    __table_args__ = (
        Index("idx_programs_code", "code"),
        Index("idx_programs_pid", "program_id"),
    )

    def __repr__(self) -> str:
        return f"<Program({self.code})>"


class ProgramTextSection(Base):
    __tablename__ = "program_text_sections"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    program_id: Mapped[str] = mapped_column(String(100), ForeignKey("programs.program_id", ondelete="CASCADE"))
    section_type: Mapped[str] = mapped_column(String(50))
    html: Mapped[str | None] = mapped_column(Text)
    text: Mapped[str | None] = mapped_column(Text)

    __table_args__ = (
        Index("idx_pts_program", "program_id"),
        Index("idx_pts_type", "section_type"),
    )


class ProgramSpecializationLink(Base):
    __tablename__ = "program_specialization_links"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    program_id: Mapped[str] = mapped_column(String(100), ForeignKey("programs.program_id", ondelete="CASCADE"))
    specialization_program_id: Mapped[str] = mapped_column(String(100))
    specialization_label: Mapped[str | None] = mapped_column(Text)


class RequirementGroup(Base):
    """A block of a program's course requirements ("all of", "one of", "n of")."""

    __tablename__ = "requirement_groups"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    program_id: Mapped[str] = mapped_column(String(100), ForeignKey("programs.program_id", ondelete="CASCADE"))
    label: Mapped[str | None] = mapped_column(Text)
    selection_type: Mapped[str] = mapped_column(String(20))
    selection_n: Mapped[int | None] = mapped_column(Integer)
    order_index: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)

    __table_args__ = (Index("idx_req_group_program", "program_id"),)


class RequirementCourse(Base):
    __tablename__ = "requirement_courses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    group_id: Mapped[int] = mapped_column(Integer, ForeignKey("requirement_groups.id", ondelete="CASCADE"))
    subject: Mapped[str] = mapped_column(String(10))
    catalog_number: Mapped[str] = mapped_column(String(10))
    title: Mapped[str | None] = mapped_column(Text)
    units: Mapped[float | None] = mapped_column(Float, default=0.5, server_default=text("0.50"))
    calendar_course_id: Mapped[str | None] = mapped_column(String(50))

    __table_args__ = (Index("idx_req_course_group", "group_id"),)


class StudyWorkSequence(Base):
    """One cell of a co-op program's study/work sequence grid."""

    __tablename__ = "study_work_sequences"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    program_id: Mapped[str] = mapped_column(String(100), ForeignKey("programs.program_id", ondelete="CASCADE"))
    sequence_number: Mapped[int] = mapped_column(Integer)
    position_index: Mapped[int] = mapped_column(Integer)
    season: Mapped[str] = mapped_column(String(1))
    code: Mapped[str] = mapped_column(String(10))
    is_academic_term: Mapped[bool | None] = mapped_column(Boolean, default=False, server_default=false())
    is_work_term: Mapped[bool | None] = mapped_column(Boolean, default=False, server_default=false())

    __table_args__ = (Index("idx_sws_program", "program_id"),)


class SequenceLegendEntry(Base):
    __tablename__ = "sequence_legend_entries"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    program_id: Mapped[str] = mapped_column(String(100), ForeignKey("programs.program_id", ondelete="CASCADE"))
    key: Mapped[str] = mapped_column(String(50))
    description: Mapped[str] = mapped_column(Text)

    __table_args__ = (
        UniqueConstraint("program_id", "key", name="sequence_legend_entries_program_id_key_key"),
    )


class Regulation(Base):
    """An academic regulation page from the calendar."""

    __tablename__ = "regulations"

    id: Mapped[str] = mapped_column(String(100), primary_key=True)
    pid: Mapped[str] = mapped_column(String(50))
    title: Mapped[str] = mapped_column(Text)
    grouping_name: Mapped[str | None] = mapped_column(Text)
    date_start: Mapped[dt.date | None] = mapped_column(Date)
    catalog_activation_date: Mapped[dt.date | None] = mapped_column(Date)
    body_html: Mapped[str | None] = mapped_column(Text)
    body_text: Mapped[str | None] = mapped_column(Text)
    scraped_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())
    content_embedding: Mapped[np.ndarray | None] = mapped_column(Vector(VECTOR_DIM))

    __table_args__ = (
        Index("idx_reg_group", "grouping_name"),
        Index("idx_reg_pid", "pid"),
    )


class RegulationSection(Base):
    __tablename__ = "regulation_sections"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    regulation_id: Mapped[str] = mapped_column(String(100), ForeignKey("regulations.id", ondelete="CASCADE"))
    section_index: Mapped[int] = mapped_column(Integer)
    heading: Mapped[str | None] = mapped_column(Text)
    content: Mapped[str] = mapped_column(Text)
    content_embedding: Mapped[np.ndarray | None] = mapped_column(Vector(VECTOR_DIM))

    __table_args__ = (Index("idx_reg_sec_reg", "regulation_id"),)


# ════════════════════════════════════════════════════════════════════
# UWFlow and RateMyProf: ratings, reviews, professors
# ════════════════════════════════════════════════════════════════════

class Professor(Base):
    __tablename__ = "professors"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)  # UWFlow's id
    code: Mapped[str] = mapped_column(String(100), unique=True)
    name: Mapped[str] = mapped_column(String(200))
    picture_url: Mapped[str | None] = mapped_column(Text)
    rating_liked: Mapped[float | None] = mapped_column(Float)
    rating_clear: Mapped[float | None] = mapped_column(Float)
    rating_engaging: Mapped[float | None] = mapped_column(Float)
    filled_count: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    comment_count: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    rmp_id: Mapped[int | None] = mapped_column(Integer)
    rmp_rating: Mapped[float | None] = mapped_column(Float)
    rmp_difficulty: Mapped[float | None] = mapped_column(Float)
    rmp_would_take_again: Mapped[float | None] = mapped_column(Float)
    rmp_num_ratings: Mapped[int | None] = mapped_column(Integer)
    rmp_department: Mapped[str | None] = mapped_column(String(200))
    rmp_tags: Mapped[str | None] = mapped_column(Text)
    rmp_last_updated: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    last_updated: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(),
    )
    uwflow_url: Mapped[str | None] = mapped_column(Text)

    def __repr__(self) -> str:
        return f"<Professor({self.name})>"


class CourseRating(Base):
    __tablename__ = "course_ratings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    course_id: Mapped[str] = mapped_column(String(20), ForeignKey("courses.course_id"))
    uwflow_id: Mapped[int | None] = mapped_column(Integer)
    description: Mapped[str | None] = mapped_column(Text)
    prereqs: Mapped[str | None] = mapped_column(Text)
    coreqs: Mapped[str | None] = mapped_column(Text)
    antireqs: Mapped[str | None] = mapped_column(Text)
    rating_liked: Mapped[float | None] = mapped_column(Float)
    rating_easy: Mapped[float | None] = mapped_column(Float)
    rating_useful: Mapped[float | None] = mapped_column(Float)
    filled_count: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    comment_count: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    last_updated: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(),
    )
    uwflow_url: Mapped[str | None] = mapped_column(Text)
    leads_to: Mapped[str | None] = mapped_column(Text)

    __table_args__ = (
        UniqueConstraint("course_id", name="uq_course_rating_course"),
        Index("idx_course_ratings_liked", "rating_liked"),
    )

    def __repr__(self) -> str:
        return f"<CourseRating({self.course_id})>"


class Review(Base):
    """UWFlow reviews. Every column but the id, the embedding and uwflow_course_id is text
    in production (numbers and timestamps included); D-75 decides the type changes."""

    __tablename__ = "reviews"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=False)  # UWFlow's id
    course_id: Mapped[str | None] = mapped_column(Text)
    source: Mapped[str | None] = mapped_column(Text)
    prof_name: Mapped[str | None] = mapped_column(Text)
    comment_text: Mapped[str | None] = mapped_column(Text)
    rating: Mapped[str | None] = mapped_column(Text)
    difficulty: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[str | None] = mapped_column(Text)
    professor_id: Mapped[str | None] = mapped_column(Text)
    course_comment: Mapped[str | None] = mapped_column(Text)
    course_easy: Mapped[str | None] = mapped_column(Text)
    course_useful: Mapped[str | None] = mapped_column(Text)
    liked: Mapped[str | None] = mapped_column(Text)
    prof_comment: Mapped[str | None] = mapped_column(Text)
    prof_clear: Mapped[str | None] = mapped_column(Text)
    prof_engaging: Mapped[str | None] = mapped_column(Text)
    updated_at: Mapped[str | None] = mapped_column(Text)
    comment_embedding: Mapped[np.ndarray | None] = mapped_column(Vector(VECTOR_DIM))
    uwflow_course_id: Mapped[int | None] = mapped_column(Integer)

    __table_args__ = (_hnsw_index("idx_reviews_embedding_hnsw", "comment_embedding"),)

    def __repr__(self) -> str:
        return f"<Review({self.id}, {self.course_id})>"


class CourseProfessor(Base):
    __tablename__ = "course_professors"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    course_id: Mapped[str] = mapped_column(String(20))
    professor_id: Mapped[int] = mapped_column(Integer)

    __table_args__ = (
        UniqueConstraint("course_id", "professor_id", name="course_professors_course_id_professor_id_key"),
    )

    def __repr__(self) -> str:
        return f"<CourseProfessor({self.course_id}, {self.professor_id})>"


# ════════════════════════════════════════════════════════════════════
# Availability tracking (unused by the app today)
# ════════════════════════════════════════════════════════════════════

class AvailabilitySnapshot(Base):
    __tablename__ = "availability_snapshots"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    section_id: Mapped[int] = mapped_column(Integer, ForeignKey("sections.id"))
    term_code: Mapped[str] = mapped_column(String(10))
    class_number: Mapped[int] = mapped_column(Integer)
    enrollment_capacity: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    enrollment_total: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    waitlist_capacity: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    waitlist_total: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    is_closed: Mapped[bool | None] = mapped_column(Boolean, default=False, server_default=false())
    enrollment_change: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    spots_available: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    snapshot_time: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        Index("idx_snapshots_section", "section_id"),
        Index("idx_snapshots_time", "snapshot_time"),
        Index("idx_snapshots_class_term", "term_code", "class_number"),
    )

    def __repr__(self) -> str:
        return f"<AvailabilitySnapshot({self.section_id})>"


class AvailabilityWatch(Base):
    __tablename__ = "availability_watches"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[str | None] = mapped_column(String(100))
    email: Mapped[str | None] = mapped_column(String(200))
    course_id: Mapped[str] = mapped_column(String(20), ForeignKey("courses.course_id"))
    section_id: Mapped[int | None] = mapped_column(Integer, ForeignKey("sections.id"))
    term_code: Mapped[str] = mapped_column(String(10))
    notify_on_open: Mapped[bool | None] = mapped_column(Boolean, default=True, server_default=true())
    notify_on_close: Mapped[bool | None] = mapped_column(Boolean, default=False, server_default=false())
    min_spots_required: Mapped[int | None] = mapped_column(Integer, default=1, server_default=text("1"))
    is_active: Mapped[bool | None] = mapped_column(Boolean, default=True, server_default=true())
    last_notified: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    notification_count: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    created_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(),
    )

    __table_args__ = (
        Index("idx_watches_course", "course_id"),
        Index("idx_watches_section", "section_id"),
        Index("idx_watches_active", "is_active"),
    )

    def __repr__(self) -> str:
        return f"<AvailabilityWatch({self.course_id})>"


class AvailabilityNotification(Base):
    __tablename__ = "availability_notifications"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    watch_id: Mapped[int] = mapped_column(Integer, ForeignKey("availability_watches.id"))
    section_id: Mapped[int] = mapped_column(Integer, ForeignKey("sections.id"))
    notification_type: Mapped[str] = mapped_column(String(20))
    message: Mapped[str | None] = mapped_column(Text)
    spots_available: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    enrollment_total: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    enrollment_capacity: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    sent_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())
    delivery_status: Mapped[str | None] = mapped_column(String(20), default="pending", server_default="pending")
    delivery_error: Mapped[str | None] = mapped_column(Text)

    __table_args__ = (
        Index("idx_notifications_watch", "watch_id"),
        Index("idx_notifications_sent", "sent_at"),
    )

    def __repr__(self) -> str:
        return f"<AvailabilityNotification({self.watch_id})>"


# ════════════════════════════════════════════════════════════════════
# Prerequisite graph
# ════════════════════════════════════════════════════════════════════

class CourseGraph(Base):
    """Requirement edges. Edges with the same group_id are alternatives ("one of")."""

    __tablename__ = "course_graph"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    source_course_id: Mapped[str] = mapped_column(String(20))
    target_course_id: Mapped[str] = mapped_column(String(20))
    relationship_type: Mapped[str] = mapped_column(String(10))  # prereq, antireq, coreq
    logic_type: Mapped[str | None] = mapped_column(String(5), default="AND", server_default="AND")  # AND, OR, MIN
    min_required: Mapped[int | None] = mapped_column(Integer)
    group_id: Mapped[int | None] = mapped_column(Integer)

    __table_args__ = (
        UniqueConstraint(
            "source_course_id", "target_course_id", "relationship_type", "group_id",
            name="uq_course_graph_edge", postgresql_nulls_not_distinct=True,
        ),
        Index("idx_cg_source", "source_course_id"),
        Index("idx_cg_target", "target_course_id"),
    )

    def __repr__(self) -> str:
        return f"<CourseGraph({self.source_course_id} → {self.target_course_id}, {self.relationship_type})>"


# ════════════════════════════════════════════════════════════════════
# Document tree index (outline and program tree search)
# ════════════════════════════════════════════════════════════════════

class DocTree(Base):
    __tablename__ = "doc_trees"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    doc_type: Mapped[str] = mapped_column(String(20))  # 'outline' | 'program'
    doc_id: Mapped[str] = mapped_column(String(100))  # course_id or program pid
    root_json: Mapped[str] = mapped_column(Text)
    node_count: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    max_depth: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    source_id: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (Index("idx_dt_type_doc", "doc_type", "doc_id"),)

    def __repr__(self) -> str:
        return f"<DocTree({self.doc_type}, {self.doc_id})>"


class DocTreeNode(Base):
    __tablename__ = "doc_tree_nodes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    tree_id: Mapped[int] = mapped_column(Integer, ForeignKey("doc_trees.id", ondelete="CASCADE"))
    node_id: Mapped[str] = mapped_column(String(20))
    parent_node_id: Mapped[str | None] = mapped_column(String(20))
    title: Mapped[str] = mapped_column(Text)
    level: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    summary: Mapped[str | None] = mapped_column(Text)
    content: Mapped[str | None] = mapped_column(Text)
    path: Mapped[str | None] = mapped_column(Text)
    summary_embedding: Mapped[np.ndarray | None] = mapped_column(Vector(VECTOR_DIM))

    __table_args__ = (
        Index("idx_dtn_tree", "tree_id"),
        Index("idx_dtn_node", "tree_id", "node_id"),
        _hnsw_index("idx_tree_nodes_embedding_hnsw", "summary_embedding"),
    )

    def __repr__(self) -> str:
        return f"<DocTreeNode({self.node_id}, {self.title[:30]})>"


# ════════════════════════════════════════════════════════════════════
# Users and their data
# ════════════════════════════════════════════════════════════════════

class AppUser(Base):
    __tablename__ = "app_users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    # None when the sign-in token carried no address; never an invented one.
    email: Mapped[str | None] = mapped_column(String(255), unique=True)
    password_hash: Mapped[str | None] = mapped_column(String(255))  # legacy, unused
    name: Mapped[str | None] = mapped_column(String(255))
    google_id: Mapped[str | None] = mapped_column(String(255), unique=True)  # legacy
    avatar_url: Mapped[str | None] = mapped_column(Text)
    program: Mapped[str | None] = mapped_column(String(200))
    year: Mapped[int | None] = mapped_column(Integer)
    subscription_tier: Mapped[str | None] = mapped_column(String(20), default="free", server_default="free")
    created_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(),
    )
    clerk_id: Mapped[str | None] = mapped_column(String(255), unique=True)
    selected_term: Mapped[str | None] = mapped_column(String(10))

    __table_args__ = (
        Index("idx_app_users_email", "email"),
        Index("idx_app_users_google_id", "google_id"),
        Index("idx_app_users_clerk_id", "clerk_id"),
    )

    def __repr__(self) -> str:
        return f"<AppUser({self.id})>"


class UserSchedule(Base):
    __tablename__ = "user_schedules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(Integer, ForeignKey("app_users.id", ondelete="CASCADE"))
    name: Mapped[str | None] = mapped_column(String(200), default="My Schedule", server_default="My Schedule")
    term: Mapped[str | None] = mapped_column(String(20))
    created_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (Index("idx_user_schedules_user", "user_id"),)

    def __repr__(self) -> str:
        return f"<UserSchedule({self.id}, user={self.user_id})>"


class UserScheduleCourse(Base):
    __tablename__ = "user_schedule_courses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    schedule_id: Mapped[int] = mapped_column(Integer, ForeignKey("user_schedules.id", ondelete="CASCADE"))
    section_id: Mapped[int] = mapped_column(Integer)
    course_id: Mapped[str | None] = mapped_column(String(20))
    section_code: Mapped[str | None] = mapped_column(String(50))
    professor: Mapped[str | None] = mapped_column(Text)
    day_pattern: Mapped[str | None] = mapped_column(String(20))
    start_time: Mapped[str | None] = mapped_column(String(10))
    end_time: Mapped[str | None] = mapped_column(String(10))
    location: Mapped[str | None] = mapped_column(String(50))
    seats_current: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    seats_capacity: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)

    __table_args__ = (
        UniqueConstraint("schedule_id", "section_id", name="user_schedule_courses_schedule_id_section_id_key"),
        Index("idx_user_sched_courses_sched", "schedule_id"),
    )

    def __repr__(self) -> str:
        return f"<UserScheduleCourse(sched={self.schedule_id}, sec={self.section_id})>"


class UserWatchlist(Base):
    """A watched section. The notify_* columns are the poller's per-row claim and retry state."""

    __tablename__ = "user_watchlist"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(Integer, ForeignKey("app_users.id", ondelete="CASCADE"))
    section_id: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())
    course_id: Mapped[str | None] = mapped_column(String(20))
    notify_enabled: Mapped[bool | None] = mapped_column(Boolean, default=False, server_default=false())
    last_notified_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    term_code: Mapped[str | None] = mapped_column(String(10))
    notify_claimed_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    notify_attempts: Mapped[int] = mapped_column(Integer, default=0, server_default=ZERO)
    next_attempt_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    notify_generation: Mapped[int] = mapped_column(Integer, default=0, server_default=ZERO)
    last_error: Mapped[str | None] = mapped_column(Text)
    not_found_count: Mapped[int] = mapped_column(Integer, default=0, server_default=ZERO)

    __table_args__ = (
        Index("uq_user_watchlist_term", "user_id", "section_id", "course_id", "term_code", unique=True),
        Index("idx_user_watchlist_user", "user_id"),
        Index("idx_user_watchlist_term_code", "term_code"),
    )

    def __repr__(self) -> str:
        return f"<UserWatchlist(user={self.user_id}, sec={self.section_id})>"


class ChatThread(Base):
    __tablename__ = "chat_threads"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(Integer, ForeignKey("app_users.id", ondelete="CASCADE"))
    title: Mapped[str | None] = mapped_column(String(255))
    created_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[dt.datetime | None] = mapped_column(
        DateTime(timezone=True), server_default=func.now(), onupdate=func.now(),
    )
    thread_type: Mapped[str | None] = mapped_column(String(20), default="chat", server_default="chat")  # chat, schedule_ai
    is_locked: Mapped[bool | None] = mapped_column(Boolean, default=False, server_default=false())
    schedule_id: Mapped[int | None] = mapped_column(Integer)  # user_schedules.id for schedule_ai threads

    __table_args__ = (
        Index("idx_chat_threads_user", "user_id"),
        Index("idx_chat_threads_type", "user_id", "thread_type"),
    )

    def __repr__(self) -> str:
        return f"<ChatThread({self.id}, user={self.user_id}, type={self.thread_type})>"


CHAT_MESSAGE_STATUSES = ("ok", "timeout", "step_limit", "error")


class ChatMessage(Base):
    __tablename__ = "chat_messages"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    thread_id: Mapped[int] = mapped_column(Integer, ForeignKey("chat_threads.id", ondelete="CASCADE"))
    role: Mapped[str] = mapped_column(String(20))  # user, assistant
    content: Mapped[str] = mapped_column(Text)
    tool_calls_json: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())
    attachments_json: Mapped[str | None] = mapped_column(Text)
    # How the turn ended, as the agent reported it: one of CHAT_MESSAGE_STATUSES.
    status: Mapped[str] = mapped_column(String(20), default="ok", server_default="ok")

    __table_args__ = (
        CheckConstraint(_one_of("status", CHAT_MESSAGE_STATUSES), name="ck_chat_messages_status"),
        Index("idx_chat_messages_thread", "thread_id"),
    )

    def __repr__(self) -> str:
        return f"<ChatMessage({self.id}, role={self.role})>"


class ChatUpload(Base):
    """A file a user uploaded to chat. Requests refer to it by id; it expires."""

    __tablename__ = "chat_uploads"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, server_default=text("gen_random_uuid()"))
    user_id: Mapped[int] = mapped_column(Integer, ForeignKey("app_users.id", ondelete="CASCADE"))
    filename: Mapped[str] = mapped_column(String(255))
    media_type: Mapped[str] = mapped_column(String(100))
    size_bytes: Mapped[int] = mapped_column(Integer)
    extracted_text: Mapped[str | None] = mapped_column(Text)
    pages_total: Mapped[int | None] = mapped_column(Integer)
    pages_read: Mapped[int | None] = mapped_column(Integer)
    truncated: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    created_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    expires_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True))

    __table_args__ = (
        CheckConstraint("size_bytes >= 0", name="ck_chat_uploads_size"),
        CheckConstraint("pages_read <= pages_total", name="ck_chat_uploads_pages"),
        Index("idx_chat_uploads_user", "user_id"),
        Index("idx_chat_uploads_expires_at", "expires_at"),
    )


class UserAiUsage(Base):
    __tablename__ = "user_ai_usage"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(Integer, ForeignKey("app_users.id", ondelete="CASCADE"))
    usage_type: Mapped[str] = mapped_column(String(20), default="chat", server_default="chat")  # chat, schedule_ai
    model: Mapped[str | None] = mapped_column(String(100))
    input_tokens: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    output_tokens: Mapped[int | None] = mapped_column(Integer, default=0, server_default=ZERO)
    cost_usd: Mapped[float | None] = mapped_column(Float, default=0.0, server_default=ZERO)
    thread_id: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True), server_default=func.now())

    __table_args__ = (
        Index("idx_ai_usage_user", "user_id"),
        Index("idx_ai_usage_created", "created_at"),
    )


# ════════════════════════════════════════════════════════════════════
# Operations: job runs and heartbeats
# ════════════════════════════════════════════════════════════════════

JOB_RUN_STATUSES = ("running", "succeeded", "failed")


class JobRun(Base):
    """One run of a scheduled job: inserted as 'running' when it starts, closed when it ends."""

    __tablename__ = "job_runs"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    job: Mapped[str] = mapped_column(String(100))
    term: Mapped[str | None] = mapped_column(String(10))
    started_at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    finished_at: Mapped[dt.datetime | None] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(20), default="running", server_default="running")
    rows_changed: Mapped[int | None] = mapped_column(Integer)
    error: Mapped[str | None] = mapped_column(Text)
    git_sha: Mapped[str | None] = mapped_column(String(40))

    __table_args__ = (
        CheckConstraint(_one_of("status", JOB_RUN_STATUSES), name="ck_job_runs_status"),
        CheckConstraint("(status = 'running') = (finished_at IS NULL)", name="ck_job_runs_finished_when_done"),
        Index("idx_job_runs_job_term_started", "job", "term", "started_at"),
    )


class Heartbeat(Base):
    """The last completed cycle of a long-running process (one row per process name)."""

    __tablename__ = "heartbeats"

    name: Mapped[str] = mapped_column(String(100), primary_key=True)
    at: Mapped[dt.datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    detail: Mapped[dict[str, Any] | None] = mapped_column(JSONB)
