"""
Cleanup duplicates in the reviews table.
Keeps only one record per ID.
"""
from coursematch.database.connection import SessionLocal, engine
from coursematch.database.models import Review
from sqlalchemy import text
import logging

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("cleanup")

def cleanup():
    db = SessionLocal()
    try:
        logger.info("Starting reviews cleanup...")
        
        # SQL to delete duplicates keeping only the first one
        # Postgres does not have a native "ROWID" like Oracle, but we can use ctid
        # or just join on a temporary group by and delete based on our own primary key logic
        # Since 'id' is supposed to be the PK, but has dups, we use ctid.
        
        sql = """
        DELETE FROM reviews a
        USING reviews b
        WHERE a.ctid < b.ctid
        AND a.id = b.id;
        """
        
        with engine.connect() as conn:
            result = conn.execute(text(sql))
            conn.commit()
            logger.info(f"Deleted {result.rowcount} duplicate review rows.")
            
        # Now try to add the PKEY if it's missing (it might be missing if dups existed)
        try:
            with engine.connect() as conn:
                conn.execute(text("ALTER TABLE reviews ADD PRIMARY KEY (id)"))
                conn.commit()
                logger.info("Successfully added Primary Key to reviews table.")
        except Exception as e:
            logger.info(f"Primary Key might already exist or failed to add: {e}")
            
    finally:
        db.close()

if __name__ == "__main__":
    cleanup()
