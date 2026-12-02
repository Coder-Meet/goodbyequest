"""
RateMyProfessors GraphQL Scraper for CourseMatch Pipeline.

Fetches professor ratings, difficulty scores, and personality tags from RMP.
Uses their GraphQL API directly for fast scraping.

This is the "Personality" layer - provides tags like "Hilarious", "Tough Grader"
for RAG queries like "I want a funny professor for CS 135".
"""

import logging
import time
import json
from datetime import datetime
from typing import Optional, Dict, Any, List, Tuple
import requests

from coursematch.database.connection import SessionLocal
from coursematch.database.models import Professor
from coursematch.config.settings import settings


class RateMyProfScraper:
    """
    GraphQL scraper for RateMyProfessors data.
    
    Uses direct API calls to RMP's GraphQL endpoint.
    Rate-limited to be respectful.
    """
    
    GRAPHQL_URL = "https://www.ratemyprofessors.com/graphql"
    
    # UWaterloo School ID in RMP's base64 format
    UWATERLOO_SCHOOL_ID = "U2Nob29sLTE0OTA="  # Base64 of "School-1490"
    
    # GraphQL query for teacher search
    TEACHER_SEARCH_QUERY = """
    query TeacherSearchResultsPageQuery($query: TeacherSearchQuery!) {
      search: newSearch {
        teachers(query: $query) {
          edges {
            node {
              id
              legacyId
              firstName
              lastName
              avgRating
              avgDifficulty
              numRatings
              wouldTakeAgainPercent
              department
              school {
                name
                id
              }
              teacherRatingTags {
                tagName
                tagCount
              }
            }
          }
        }
      }
    }
    """
    
    def __init__(self) -> None:
        self.logger = logging.getLogger("RMPScraper")
        self.session = requests.Session()
        self.session.headers.update({
            'Content-Type': 'application/json',
            'Authorization': 'Basic dGVzdDp0ZXN0',
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            'Accept': 'application/json',
            'Origin': 'https://www.ratemyprofessors.com',
            'Referer': 'https://www.ratemyprofessors.com/'
        })
        
        # Stats
        self.professors_processed = 0
        self.professors_found = 0
        self.professors_not_found = 0
    
    def search_professor(self, name: str) -> Optional[Dict[str, Any]]:
        """
        Search for a professor on RMP by name.
        
        Args:
            name: Professor's full name (e.g., "Daniel Berry")
            
        Returns:
            Dict with professor data, or None if not found.
        """
        variables = {
            'query': {
                'text': name,
                'schoolID': self.UWATERLOO_SCHOOL_ID,
                'fallback': True
            }
        }
        
        try:
            response = self.session.post(
                self.GRAPHQL_URL,
                json={'query': self.TEACHER_SEARCH_QUERY, 'variables': variables},
                timeout=15
            )
            response.raise_for_status()
            
            data = response.json()
            
            if 'errors' in data:
                self.logger.debug(f"GraphQL errors for {name}: {data['errors']}")
                return None
            
            edges = data.get('data', {}).get('search', {}).get('teachers', {}).get('edges', [])
            
            if not edges:
                return None
            
            # Find the best match - prefer exact name match at UWaterloo
            name_parts = name.lower().split()
            
            for edge in edges:
                node = edge.get('node', {})
                school = node.get('school', {})
                
                # Must be from UWaterloo
                if school.get('id') != self.UWATERLOO_SCHOOL_ID:
                    continue
                
                first_name = node.get('firstName', '').lower()
                last_name = node.get('lastName', '').lower()
                
                # Check if names match reasonably well
                if len(name_parts) >= 2:
                    # Check first and last name
                    if (name_parts[0] in first_name or first_name in name_parts[0]) and \
                       (name_parts[-1] in last_name or last_name in name_parts[-1]):
                        return node
                elif len(name_parts) == 1:
                    # Single name - check last name
                    if name_parts[0] in last_name or last_name in name_parts[0]:
                        return node
            
            # If no exact match, return first UWaterloo result
            for edge in edges:
                node = edge.get('node', {})
                if node.get('school', {}).get('id') == self.UWATERLOO_SCHOOL_ID:
                    return node
            
            return None
            
        except requests.exceptions.RequestException as e:
            self.logger.warning(f"Request failed for {name}: {e}")
            return None
        except Exception as e:
            self.logger.error(f"Unexpected error for {name}: {e}")
            return None
    
    def process_professor(self, professor: Professor, db) -> bool:
        """
        Fetch RMP data for a professor and update the database.
        
        Args:
            professor: Professor ORM object
            db: Database session
            
        Returns:
            True if found and updated, False otherwise.
        """
        rmp_data = self.search_professor(professor.name)
        
        if not rmp_data:
            self.professors_not_found += 1
            return False
        
        try:
            # Extract tags as JSON
            tags = rmp_data.get('teacherRatingTags', [])
            tags_list = [
                {'name': t.get('tagName'), 'count': t.get('tagCount')}
                for t in tags if t.get('tagName')
            ]
            
            # Update professor record
            professor.rmp_id = rmp_data.get('legacyId')
            professor.rmp_rating = rmp_data.get('avgRating')
            professor.rmp_difficulty = rmp_data.get('avgDifficulty')
            professor.rmp_would_take_again = rmp_data.get('wouldTakeAgainPercent')
            professor.rmp_num_ratings = rmp_data.get('numRatings')
            professor.rmp_department = rmp_data.get('department')
            professor.rmp_tags = json.dumps(tags_list) if tags_list else None
            professor.rmp_last_updated = datetime.now()
            
            db.commit()
            self.professors_found += 1
            return True
            
        except Exception as e:
            self.logger.error(f"Error updating {professor.name}: {e}")
            db.rollback()
            return False
    
    def scrape_all_professors(
        self, 
        delay: float = 0.2,
        limit: Optional[int] = None
    ) -> Tuple[int, int, int]:
        """
        Scrape RMP data for all professors in our database.
        
        Args:
            delay: Seconds between requests (rate limiting)
            limit: Maximum professors to process (for testing)
            
        Returns:
            Tuple of (processed, found, not_found)
        """
        db = SessionLocal()
        
        try:
            # Get professors that don't have RMP data yet
            query = db.query(Professor).filter(
                Professor.rmp_id.is_(None),
                Professor.name.isnot(None)
            ).order_by(Professor.id)
            
            if limit:
                query = query.limit(limit)
            
            professors = query.all()
            total = len(professors)
            
            self.logger.info(f"Starting RMP scrape for {total} professors")
            
            for i, professor in enumerate(professors, 1):
                if i % 100 == 0 or i == 1:
                    self.logger.info(
                        f"[{i}/{total}] Processing ({100*i//total}%) - "
                        f"Found: {self.professors_found}, Not found: {self.professors_not_found}"
                    )
                
                self.process_professor(professor, db)
                self.professors_processed += 1
                
                # Rate limiting
                if i < total and delay > 0:
                    time.sleep(delay)
            
            self.logger.info(
                f"RMP scrape complete: {self.professors_processed} processed, "
                f"{self.professors_found} found, {self.professors_not_found} not found"
            )
            
            return (self.professors_processed, self.professors_found, self.professors_not_found)
            
        finally:
            db.close()
    
    def get_professors_by_tag(self, tag: str) -> List[Dict[str, Any]]:
        """
        Find professors with a specific RMP tag (for RAG).
        
        Args:
            tag: Tag to search for (e.g., "Hilarious", "Tough grader")
            
        Returns:
            List of professor dicts with the tag.
        """
        db = SessionLocal()
        
        try:
            professors = db.query(Professor).filter(
                Professor.rmp_tags.isnot(None)
            ).all()
            
            results = []
            tag_lower = tag.lower()
            
            for prof in professors:
                if prof.rmp_tags:
                    tags = json.loads(prof.rmp_tags)
                    for t in tags:
                        if tag_lower in t.get('name', '').lower():
                            results.append({
                                'name': prof.name,
                                'department': prof.rmp_department,
                                'rating': prof.rmp_rating,
                                'tag': t.get('name'),
                                'tag_count': t.get('count')
                            })
                            break
            
            return sorted(results, key=lambda x: x.get('rating', 0) or 0, reverse=True)
            
        finally:
            db.close()


# For direct execution / testing
if __name__ == "__main__":
    logging.basicConfig(
        level=logging.INFO,
        format='%(asctime)s | %(name)-20s | %(levelname)-8s | %(message)s',
        datefmt='%Y-%m-%d %H:%M:%S'
    )
    
    from pipeline.database import init_db, test_connection
    
    if test_connection():
        init_db()
        
        scraper = RateMyProfScraper()
        
        # Test with a few professors
        processed, found, not_found = scraper.scrape_all_professors(delay=0.2, limit=50)
        
        print(f"\nResults:")
        print(f"  Processed: {processed}")
        print(f"  Found: {found}")
        print(f"  Not Found: {not_found}")


