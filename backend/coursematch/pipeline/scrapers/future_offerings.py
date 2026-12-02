"""
Ingest future course offering data from Odyssey.
URL: https://odyssey.uwaterloo.ca/ofcourse/app/data

Example format:
{"subject_code": "ACTSC", "catalog": "221", "1261": "C", "1265": "C", ...}
"""

import requests
import json
import logging
import os
import sys

sys.path.insert(0, os.getcwd())

from coursematch.database.connection import SessionLocal
from coursematch.database.models import CourseFutureOffering
from sqlalchemy.dialects.postgresql import insert

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(levelname)s - %(message)s')
log = logging.getLogger("FutureOfferings")

DATA_URL = "https://odyssey.uwaterloo.ca/ofcourse/app/data"

def fetch_data():
    headers = {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36",
        "X-Requested-With": "XMLHttpRequest",
        "Referer": "https://odyssey.uwaterloo.ca/ofcourse/app/",
    }
    try:
        response = requests.get(DATA_URL, headers=headers, timeout=30)
        response.raise_for_status()
        return response.json()
    except Exception as e:
        log.error(f"Failed to fetch Odyssey data: {e}")
        return None

def ingest():
    data = fetch_data()
    if not data:
        return

    db = SessionLocal()
    total_rows = 0
    
    log.info(f"Loaded {len(data)} courses from Odyssey.")

    for entry_str in data:
        try:
            if isinstance(entry_str, str):
                entry = json.loads(entry_str)
            else:
                entry = entry_str
            
            subject = entry.get("subject_code")
            catalog = entry.get("catalog")
            
            if not subject or not catalog:
                log.warning(f"Skipping entry missing subject/catalog: {entry}")
                continue
                
            log.info(f"Processing {subject} {catalog}...")
            # Iterate through keys; numeric 4-digit keys are term codes
            for key, status in entry.items():
                if key.isdigit() and len(key) == 4:
                    term_code = key
                    offering_status = str(status).strip() if status else ""
                    
                    # Upsert logic
                    stmt = insert(CourseFutureOffering).values(
                        subject=subject,
                        catalog_number=catalog,
                        term_code=term_code,
                        offering_status=offering_status
                    ).on_conflict_do_update(
                        constraint="uq_future_offering",
                        set_={"offering_status": offering_status}
                    )
                    db.execute(stmt)
                    total_rows += 1
            
            db.commit()

        except Exception as e:
            log.error(f"Error processing entry: {e}")
            db.rollback()

    db.commit()
    log.info(f"Ingestion complete. Total rows: {total_rows}")
    db.close()

if __name__ == "__main__":
    ingest()
