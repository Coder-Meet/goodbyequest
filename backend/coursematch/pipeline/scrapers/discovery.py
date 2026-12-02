"""
Subject Discovery Scraper for CourseMatch Pipeline.

Discovers all available academic subjects (CS, MATH, PHYS, etc.) from
the UWaterloo schedule page and queues them for detailed scraping.
"""

import logging
import re
from typing import List, Tuple, Optional
from bs4 import BeautifulSoup

from pipeline.base import IndustrialScraper
from pipeline.database import SessionLocal, Subject, ScrapingTask
from pipeline.config import Config


class SubjectDiscovery(IndustrialScraper):
    """
    Discovers subjects from classes.uwaterloo.ca.
    
    The subject list is found in the dropdown on the schedule search page.
    Each subject (CS, MATH, etc.) becomes a scraping task.
    """
    
    # URL for the undergraduate/graduate schedule form
    SCHEDULE_URL = "https://classes.uwaterloo.ca/{level}.html"
    
    def __init__(self) -> None:
        super().__init__("SubjectDiscovery")
        self.url = self.SCHEDULE_URL.format(level=Config.ACADEMIC_LEVEL)
    
    def discover_subjects(self) -> List[Tuple[str, str]]:
        """
        Fetch and parse the subject dropdown from the schedule page.
        
        Returns:
            List of (code, name) tuples. E.g., [('CS', 'Computer Science'), ...]
        """
        self.logger.info(f"Discovering subjects from {self.url}")
        
        try:
            response = self.get(self.url)
            subjects = self._parse_subject_dropdown(response.content)
            self.logger.info(f"Discovered {len(subjects)} subjects")
            return subjects
            
        except Exception as e:
            self.logger.error(f"Failed to discover subjects: {e}")
            raise
    
    def _parse_subject_dropdown(self, html_content: bytes) -> List[Tuple[str, str]]:
        """
        Parse the HTML to extract subject codes from the dropdown.
        
        Args:
            html_content: Raw HTML bytes from the schedule page.
            
        Returns:
            List of (code, name) tuples.
        """
        soup = BeautifulSoup(html_content, 'lxml')
        subjects: List[Tuple[str, str]] = []
        
        # Find the subject dropdown - it's named 'subject' in the form
        select = soup.find('select', {'name': 'subject'})
        
        if not select:
            self.logger.warning("Subject dropdown not found - trying alternative parsing")
            return self._parse_subject_links(soup)
        
        options = select.find_all('option')
        
        for option in options:
            code = option.get('value', '').strip()
            name = option.get_text(strip=True)
            
            # Skip empty or placeholder options
            if not code or code == '' or code.lower() in ('all', 'any', 'select'):
                continue
            
            # Clean up the name (often format is "CS - Computer Science")
            if ' - ' in name:
                parts = name.split(' - ', 1)
                name = parts[1] if len(parts) > 1 else name
            
            subjects.append((code.upper(), name))
        
        return subjects
    
    def _parse_subject_links(self, soup: BeautifulSoup) -> List[Tuple[str, str]]:
        """
        Fallback: Parse subjects from links on the page.
        Some versions of the page list subjects as links instead of dropdowns.
        """
        subjects: List[Tuple[str, str]] = []
        
        # Look for links that might be subject codes
        for link in soup.find_all('a'):
            href = link.get('href', '')
            text = link.get_text(strip=True)
            
            # Subject links often contain the subject code in the URL
            if 'subject=' in href:
                match = re.search(r'subject=([A-Z]+)', href)
                if match:
                    code = match.group(1)
                    subjects.append((code, text))
        
        return subjects
    
    def save_subjects_and_create_tasks(self, subjects: List[Tuple[str, str]]) -> int:
        """
        Save discovered subjects to the database and create scraping tasks.
        
        Args:
            subjects: List of (code, name) tuples.
            
        Returns:
            Number of new tasks created.
        """
        db = SessionLocal()
        tasks_created = 0
        
        try:
            for code, name in subjects:
                # Upsert subject
                existing = db.query(Subject).filter_by(code=code).first()
                if existing:
                    existing.name = name
                else:
                    db.add(Subject(code=code, name=name))
                
                # Create scraping task if not exists
                existing_task = db.query(ScrapingTask).filter_by(
                    source_type='schedule_subject',
                    target_identifier=code
                ).first()
                
                if not existing_task:
                    task = ScrapingTask(
                        source_type='schedule_subject',
                        target_identifier=code,
                        status='pending'
                    )
                    db.add(task)
                    tasks_created += 1
                    self.logger.debug(f"Created task for subject: {code}")
                elif existing_task.status == 'failed':
                    # Reset failed tasks for retry
                    existing_task.status = 'pending'
                    existing_task.retry_count = 0
                    existing_task.last_error = None
                    tasks_created += 1
            
            db.commit()
            self.logger.info(f"Saved {len(subjects)} subjects, created {tasks_created} new tasks")
            return tasks_created
            
        except Exception as e:
            self.logger.error(f"Error saving subjects: {e}")
            db.rollback()
            raise
        finally:
            db.close()
    
    def run(self) -> int:
        """
        Execute the full discovery workflow.
        
        Returns:
            Number of scraping tasks created.
        """
        self.logger.info("=" * 60)
        self.logger.info("Starting Subject Discovery")
        self.logger.info("=" * 60)
        
        subjects = self.discover_subjects()
        
        if not subjects:
            self.logger.warning("No subjects discovered!")
            return 0
        
        tasks_created = self.save_subjects_and_create_tasks(subjects)
        
        self.logger.info(f"Discovery complete: {len(subjects)} subjects, {tasks_created} tasks queued")
        return tasks_created


# For direct execution
if __name__ == "__main__":
    logging.basicConfig(
        level=logging.INFO,
        format='%(asctime)s | %(name)-20s | %(levelname)-8s | %(message)s',
        datefmt='%Y-%m-%d %H:%M:%S'
    )
    
    discovery = SubjectDiscovery()
    discovery.run()
