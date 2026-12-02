"""A read-only data-quality report:  python scripts/check_data.py [TERM ...]

Without a term it reports on the active terms of supported_terms. It reads the
database the app's settings name (DATABASE_URL), and writes nothing.
GET /health/data runs the checks the jobs are judged by; this prints the
counts behind them and a few sample rows.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from sqlalchemy import text

from coursematch.database.connection import engine
from coursematch.domain.terms import active_terms

SECTION_COUNTS = text("""
    SELECT count(*) AS listed,
           count(*) FILTER (WHERE removed_at IS NOT NULL) AS removed,
           count(DISTINCT course_id) FILTER (WHERE removed_at IS NULL) AS courses,
           count(*) FILTER (WHERE removed_at IS NULL AND btrim(coalesce(instructor, '')) <> '') AS with_instructor,
           count(*) FILTER (WHERE removed_at IS NULL AND btrim(coalesce(room, '')) <> '') AS with_room,
           count(*) FILTER (WHERE removed_at IS NULL AND time_start IS NOT NULL) AS with_time,
           count(*) FILTER (WHERE removed_at IS NULL AND component IS NULL) AS without_component
    FROM sections WHERE term_code = :term
""")
SAMPLE_SECTIONS = text("""
    SELECT course_id, section_code, instructor, room, time_days, time_start, time_end
    FROM sections WHERE term_code = :term AND removed_at IS NULL
    ORDER BY course_id, class_number LIMIT 8
""")
COURSE_COUNTS = text("""
    SELECT count(*) AS courses,
           count(*) FILTER (WHERE btrim(coalesce(prereqs_text, '')) <> '') AS with_requirements,
           count(*) FILTER (WHERE credits IS NOT NULL) AS with_credits
    FROM courses
""")


def report(terms: list[str]) -> None:
    with engine.connect() as conn:
        courses = conn.execute(COURSE_COUNTS).one()
        print(f"Courses: {courses.courses}, with requirements {courses.with_requirements}, "
              f"with credits {courses.with_credits}")
        for term in terms:
            counts = conn.execute(SECTION_COUNTS, {"term": term}).one()
            live = counts.listed - counts.removed
            print(f"\nTerm {term}: {live} live sections of {counts.courses} courses ({counts.removed} removed)")
            print(f"  with instructor {counts.with_instructor}, room {counts.with_room}, time {counts.with_time}, "
                  f"without component {counts.without_component}")
            for row in conn.execute(SAMPLE_SECTIONS, {"term": term}):
                print(f"  {row.course_id:12s} {row.section_code or '':8s} {row.time_days or '':6s} "
                      f"{row.time_start}-{row.time_end}  {row.room or '':14s} {row.instructor or ''}")


if __name__ == "__main__":
    report(sys.argv[1:] or list(active_terms()))
