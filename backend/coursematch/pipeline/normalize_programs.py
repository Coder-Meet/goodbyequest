"""
Bulk program normalization (no re-scrape).

Reads canonical Program.raw_json already stored in Postgres and populates the
structured requirement + co-op sequence tables via ProgramNormalizer.

Run:
  PYTHONPATH=. python -m coursematch.pipeline.normalize_programs
"""

import json
import logging
from typing import Optional

from sqlalchemy import text

from coursematch.database.connection import SessionLocal, engine
from coursematch.pipeline.scrapers.program_normalizer import ProgramNormalizer


log = logging.getLogger("coursematch.normalize_programs")


def normalize_all(
    limit: Optional[int] = None,
    only_missing: bool = True,
) -> int:
    with engine.connect() as conn:
        if only_missing:
            rows = conn.execute(
                text(
                    """
                    SELECT p.program_id, p.raw_json
                    FROM programs p
                    WHERE p.raw_json IS NOT NULL
                      AND (
                        NOT EXISTS (SELECT 1 FROM requirement_groups rg WHERE rg.program_id = p.program_id)
                        OR (p.is_coop = 'true' AND NOT EXISTS (SELECT 1 FROM study_work_sequences sws WHERE sws.program_id = p.program_id))
                      )
                    ORDER BY p.program_id
                    LIMIT :lim
                    """
                ),
                {"lim": limit or 999_999},
            ).fetchall()
        else:
            rows = conn.execute(
                text(
                    """
                    SELECT p.program_id, p.raw_json
                    FROM programs p
                    WHERE p.raw_json IS NOT NULL
                    ORDER BY p.program_id
                    LIMIT :lim
                    """
                ),
                {"lim": limit or 999_999},
            ).fetchall()

    total = len(rows)
    if not total:
        log.info("No programs need normalization.")
        return 0

    log.info(f"Normalizing {total} program(s)...")
    db = SessionLocal()
    normalizer = ProgramNormalizer(db_session=db)
    ok = 0

    for i, r in enumerate(rows, 1):
        pid = r.program_id
        try:
            details = json.loads(r.raw_json)
        except Exception as exc:
            log.warning(f"[{i}/{total}] program_id={pid} raw_json parse failed: {exc}")
            continue

        try:
            normalizer.normalize_program(pid, details)
            ok += 1
            if i % 25 == 0:
                log.info(f"[{i}/{total}] normalized={ok}")
        except Exception as exc:
            log.warning(f"[{i}/{total}] program_id={pid} normalize failed: {exc}")
            db.rollback()

    db.close()
    log.info(f"✅ Program normalization done: {ok}/{total}")
    return ok


if __name__ == "__main__":
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)-5s %(name)s | %(message)s",
        datefmt="%H:%M:%S",
    )
    normalize_all()

