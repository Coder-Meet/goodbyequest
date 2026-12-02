"""
Full RateMyProf Sync Script.
Spins up 20 threads to blast through RMP API for all professors.
"""

import sys
import logging
import concurrent.futures
from coursematch.database.connection import SessionLocal
from coursematch.database.models import Professor
from coursematch.pipeline.scrapers.ratemyprof import RateMyProfScraper

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s | %(name)s | %(levelname)s | %(message)s",
    stream=sys.stdout,
)
log = logging.getLogger("ratemyprof.sync")

def process_single_prof(prof_id: int):
    db = SessionLocal()
    scraper = RateMyProfScraper()
    try:
        prof = db.query(Professor).get(prof_id)
        if prof:
            scraper.process_professor(prof, db)
    except Exception as e:
        log.debug(f"Failed prof {prof_id}: {e}")
    finally:
        db.close()

def main():
    log.info("Starting High-Concurrency RateMyProf Sync...")
    db = SessionLocal()
    # Process only those without an RMP ID yet to save time
    profs = [p.id for p in db.query(Professor).filter(
        Professor.rmp_id.is_(None), Professor.name.isnot(None)
    ).all()]
    db.close()
    
    log.info(f"Found {len(profs)} professors missing RMP data.")
    
    if not profs:
        log.info("✅ All professors have RMP data. Nothing to sync.")
        return

    synced = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=20) as executor:
        future_to_pid = {executor.submit(process_single_prof, pid): pid for pid in profs}
        for future in concurrent.futures.as_completed(future_to_pid):
            pid = future_to_pid[future]
            try:
                future.result()
            except Exception as e:
                pass
                
            synced += 1
            if synced % 50 == 0:
                log.info(f"RMP Sync Progress: {synced}/{len(profs)}")

    log.info("✅ RateMyProf Sync Complete.")

if __name__ == "__main__":
    main()
