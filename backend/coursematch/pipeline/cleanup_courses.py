"""
Course Cleanup Script
=====================
Identifies and removes courses from the database that have:
1. Zero scheduled sections in 'sections' table.
2. Zero catalog availability in 'course_availability' table.
Across all tracked terms.
"""

import logging
from coursematch.database.connection import SessionLocal, engine
from coursematch.database.models import (
    Course, Section, CourseAvailability, ExamSchedule, Review, CourseOutline, CourseGraph
)
from sqlalchemy import text, func

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("cleanup_courses")

def cleanup_courses(dry_run: bool = True):
    db = SessionLocal()
    try:
        logger.info(f"Starting course cleanup (dry_run={dry_run})...")
        
        # 1. Total courses
        total_courses = db.query(Course).count()
        logger.info(f"Total courses in DB: {total_courses}")
        
        # 2. Identify ghost courses using pure SQL subqueries for robustness
        # This handles cross-process consistency and avoids large ID sets in memory.
        ghost_query = text("""
            SELECT course_id FROM courses c
            WHERE NOT EXISTS (SELECT 1 FROM sections s WHERE s.course_id = c.course_id)
              AND NOT EXISTS (SELECT 1 FROM course_availability a WHERE a.course_id = c.course_id)
              AND NOT EXISTS (SELECT 1 FROM exam_schedules e WHERE e.course_id = c.course_id)
              AND NOT EXISTS (SELECT 1 FROM reviews r WHERE r.course_id = c.course_id)
              AND NOT EXISTS (SELECT 1 FROM course_ratings cr WHERE cr.course_id = c.course_id)
              AND NOT EXISTS (SELECT 1 FROM course_outlines co WHERE co.course_id = c.course_id)
              AND NOT EXISTS (SELECT 1 FROM course_graph g WHERE g.source_course_id = c.course_id OR g.target_course_id = c.course_id)
              AND NOT EXISTS (SELECT 1 FROM user_watchlist w WHERE w.course_id = c.course_id)
        """)
        
        with engine.connect() as conn:
            ghost_ids = [r[0] for r in conn.execute(ghost_query).fetchall()]
        
        ghost_count = len(ghost_ids)
        logger.info(f"Ghost courses found (SQL verified): {ghost_count}")
        
        if ghost_count > 0:
            if dry_run:
                logger.info(f"DRY RUN: Would delete {ghost_count} ghost courses.")
                for cid in ghost_ids[:10]:
                    logger.info(f"  - {cid}")
            else:
                logger.info(f"Deleting {ghost_count} ghost courses...")
                batch_size = 500
                for i in range(0, len(ghost_ids), batch_size):
                    batch = ghost_ids[i:i+batch_size]
                    logger.info(f"Deleting batch {i//batch_size + 1}...")
                    db.query(Course).filter(Course.course_id.in_(batch)).delete(synchronize_session=False)
                    db.commit()
                logger.info("Cleanup complete.")
        else:
            logger.info("No ghost courses found. Database is clean!")
            
    except Exception as e:
        logger.error(f"Cleanup failed: {e}")
        db.rollback()
    finally:
        db.close()

if __name__ == "__main__":
    import sys
    dry = "--confirm" not in sys.argv
    cleanup_courses(dry_run=dry)
