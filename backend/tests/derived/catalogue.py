"""Small catalogues for the derived-data tests, written straight into the test database."""

from sqlalchemy import text
from sqlalchemy.engine import Engine, Row

# Requirement sentences as UW's catalogue writes them (copied from the catalogue data).
CS_341 = ("Prereq: CS 240 or 240E; One of CS 245, 245E, SE 212; MATH 239 or MATH 249; One of STAT 206, STAT 230, "
          "STAT 240; Honours Computer Science, Honours Data Science (BCS, BMath), BCFM, BSE students only. "
          "Antireq: CS 231, ECE 406")
CS_486 = ("Prereq: CS 341; Computer Science and BMath (Data Science) students only. Coreq: STAT 206 or 231 or 241. "
          "Antireq: SYDE 522")
CS_240 = ("Prereq: (CS 245/245E or SE 212), (one of CS 241/241E, 246/246E, 247), (one of STAT 206, 230, 240); "
          "Honours Computer Science, Honours Data Science (BCS, BMath), BCFM, BSE students only. "
          "Antireq: BME 122, CS 234, CS 240E, ECE 250, MTE 140, SYDE 223")


def add_course(engine: Engine, course_id: str, *, title: str | None = None, description: str | None = None,
               requirements: str | None = None) -> None:
    with engine.begin() as conn:
        conn.execute(text("""
            INSERT INTO courses (course_id, subject_code, catalog_number, title, description, prereqs_text)
            VALUES (:cid, split_part(:cid, ' ', 1), split_part(:cid, ' ', 2), :title, :description, :requirements)
        """), {"cid": course_id, "title": title if title is not None else f"{course_id} title",
               "description": description, "requirements": requirements})


def add_courses(engine: Engine, *course_ids: str) -> None:
    for course_id in course_ids:
        add_course(engine, course_id)


def add_uwflow_requirements(engine: Engine, course_id: str, *, prereqs: str | None = None,
                            coreqs: str | None = None, antireqs: str | None = None) -> None:
    with engine.begin() as conn:
        conn.execute(text("""
            INSERT INTO course_ratings (course_id, prereqs, coreqs, antireqs) VALUES (:cid, :p, :c, :a)
        """), {"cid": course_id, "p": prereqs, "c": coreqs, "a": antireqs})


def edges(engine: Engine, target: str | None = None) -> set[tuple[object, ...]]:
    """(source, target, kind, logic, min_required, group_id) of every course_graph row, or of one target's."""
    with engine.connect() as conn:
        rows = conn.execute(text("""
            SELECT source_course_id, target_course_id, relationship_type, logic_type, min_required, group_id
            FROM course_graph WHERE CAST(:target AS text) IS NULL OR target_course_id = :target
        """), {"target": target}).all()
    return {tuple(row) for row in rows}


def course_row(engine: Engine, course_id: str) -> Row:
    with engine.connect() as conn:
        return conn.execute(text("SELECT * FROM courses WHERE course_id = :cid"), {"cid": course_id}).one()


def job_runs(engine: Engine) -> list[Row]:
    with engine.connect() as conn:
        return conn.execute(text("SELECT job, status, rows_changed, error FROM job_runs ORDER BY id")).all()
