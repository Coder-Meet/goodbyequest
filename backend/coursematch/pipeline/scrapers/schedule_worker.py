"""
Schedule Worker for CourseMatch Pipeline.

Scrapes course schedules and section data for a given subject
from classes.uwaterloo.ca.
"""

import logging
import re
from datetime import datetime, time
from typing import Optional, Dict, Any, List, Tuple
from bs4 import BeautifulSoup, Tag

from pipeline.base import IndustrialScraper
from pipeline.database import SessionLocal, ScrapingTask, Course, Section, Subject
from pipeline.config import Config


class ScheduleWorker(IndustrialScraper):
    """
    Processes a subject and extracts all course sections.
    
    Uses POST request to the legacy UWaterloo schedule CGI script
    to fetch course listings, then parses the HTML table.
    """
    
    SCHEDULE_URL = "https://classes.uwaterloo.ca/cgi-bin/cgiwrap/infocour/salook.pl"
    
    def __init__(self) -> None:
        super().__init__("ScheduleWorker")
    
    def process_task(self, task: ScrapingTask) -> bool:
        """
        Process a single scraping task (subject).
        
        Args:
            task: The ScrapingTask to process.
            
        Returns:
            True if successful, False otherwise.
        """
        subject_code = task.target_identifier
        self.logger.info(f"Processing subject: {subject_code}")
        
        # Build form payload for the legacy schedule system
        payload = {
            'level': Config.ACADEMIC_LEVEL,
            'sess': Config.TERM_CODE,
            'subject': subject_code,
            'cournum': '',  # Empty = all courses for this subject
        }
        
        try:
            response = self.post(self.SCHEDULE_URL, data=payload)
            courses_count, sections_count = self._parse_and_store(
                response.content, 
                subject_code
            )
            
            self.logger.info(
                f"✓ {subject_code}: {courses_count} courses, {sections_count} sections"
            )
            return True
            
        except Exception as e:
            self.logger.error(f"Failed to process {subject_code}: {e}")
            return False
    
    def _parse_and_store(
        self, 
        html_content: bytes, 
        subject_code: str
    ) -> Tuple[int, int]:
        """
        Parse the schedule HTML and store courses/sections in the database.
        
        The UWaterloo schedule page has a nested table structure:
        - Main table contains course rows
        - Each course row has: Subject | Catalog# | Units | Title
        - Followed by notes (optional) and a nested table with sections
        
        Args:
            html_content: Raw HTML from the schedule page.
            subject_code: The subject being processed.
            
        Returns:
            Tuple of (courses_count, sections_count).
        """
        soup = BeautifulSoup(html_content, 'lxml')
        
        # The main data is in a table (usually first one with course data)
        main_table = soup.find('table')
        
        if not main_table:
            self.logger.warning(f"No table found for {subject_code}")
            return (0, 0)
        
        db = SessionLocal()
        courses_count = 0
        sections_count = 0
        
        try:
            rows = main_table.find_all('tr', recursive=False)
            
            for row in rows:
                cells = row.find_all('td', recursive=False)
                
                if len(cells) == 0:
                    continue
                
                # Course header row: Subject | Catalog# | Units | Title
                if len(cells) == 4:
                    subj = cells[0].get_text(strip=True)
                    cat_num = cells[1].get_text(strip=True)
                    units = cells[2].get_text(strip=True)
                    title = cells[3].get_text(strip=True)
                    
                    # Validate this is actually a course row
                    if subj == subject_code and cat_num.isdigit() or (cat_num and cat_num[0].isdigit()):
                        course_id = f"{subj} {cat_num}"
                        
                        # Upsert course
                        existing = db.query(Course).filter_by(course_id=course_id).first()
                        if existing:
                            existing.title = title
                            existing.last_updated = datetime.now()
                        else:
                            course = Course(
                                course_id=course_id,
                                subject_code=subject_code,
                                catalog_number=cat_num,
                                title=title
                            )
                            db.add(course)
                        
                        courses_count += 1
                        self.logger.debug(f"Found course: {course_id} - {title}")
                
                # Section data row: has 2 cells where second contains nested table
                elif len(cells) == 2:
                    nested_table = cells[1].find('table')
                    if nested_table:
                        # Get the course_id from the previous course row
                        # We need to find the last course that was added
                        prev_rows = row.find_previous_siblings('tr')
                        current_course_id = None
                        
                        for prev_row in prev_rows:
                            prev_cells = prev_row.find_all('td', recursive=False)
                            if len(prev_cells) == 4:
                                subj = prev_cells[0].get_text(strip=True)
                                cat_num = prev_cells[1].get_text(strip=True)
                                if subj == subject_code:
                                    current_course_id = f"{subj} {cat_num}"
                                    break
                        
                        if current_course_id:
                            section_rows = nested_table.find_all('tr')
                            for section_row in section_rows:
                                section_data = self._parse_section_row(section_row, current_course_id)
                                if section_data and section_data.get('class_number'):
                                    # Skip header row and reserve rows
                                    if section_data['class_number'] == 0:
                                        continue
                                    
                                    # Upsert section
                                    existing = db.query(Section).filter_by(
                                        term_code=Config.TERM_CODE,
                                        class_number=section_data['class_number']
                                    ).first()
                                    
                                    if existing:
                                        for key, value in section_data.items():
                                            if key != 'class_number' and value is not None:
                                                setattr(existing, key, value)
                                        existing.last_updated = datetime.now()
                                    else:
                                        section = Section(**section_data)
                                        db.add(section)
                                    
                                    sections_count += 1
            
            db.commit()
            
            # Update the subject's last_scraped timestamp
            subject = db.query(Subject).filter_by(code=subject_code).first()
            if subject:
                subject.last_scraped = datetime.now()
                db.commit()
            
            return (courses_count, sections_count)
            
        except Exception as e:
            self.logger.error(f"Parse error for {subject_code}: {e}")
            db.rollback()
            raise
        finally:
            db.close()
    
    def _parse_section_row(
        self, 
        row: Tag, 
        course_id: str
    ) -> Optional[Dict[str, Any]]:
        """
        Parse a section data row into a dict for database storage.
        
        UWaterloo schedule table structure:
        0: Class (class number)
        1: Comp Sec (component + section, e.g., "LEC 001")
        2: Camp Loc (campus location)
        3: Assoc. Class
        4: Rel 1
        5: Rel 2
        6: Enrl Cap
        7: Enrl Tot
        8: Wait Cap
        9: Wait Tot
        10: Time Days/Date
        11: Bldg Room (sometimes not present)
        12: Instructor (sometimes not present)
        """
        cells = row.find_all('td')
        
        if len(cells) < 10:
            return None
        
        try:
            def get_text(idx: int) -> str:
                if idx < len(cells):
                    return cells[idx].get_text(strip=True)
                return ''
            
            def get_int(idx: int) -> int:
                text = get_text(idx)
                try:
                    return int(text)
                except (ValueError, TypeError):
                    return 0
            
            class_number = get_int(0)
            if class_number == 0:
                return None
            
            # Component and section (e.g., "LEC 001")
            comp_sec = get_text(1)
            
            # Parse time/days string
            time_str = get_text(10) if len(cells) > 10 else ''
            time_start, time_end, time_days = self._parse_time_string(time_str)
            
            return {
                'course_id': course_id,
                'term_code': Config.TERM_CODE,
                'class_number': class_number,
                'section_code': comp_sec,
                'campus': get_text(2),
                'associated_class': get_int(3) or None,
                'related_component_1': get_text(4) or None,
                'related_component_2': get_text(5) or None,
                'enrollment_capacity': get_int(6),
                'enrollment_total': get_int(7),
                'waitlist_capacity': get_int(8),
                'waitlist_total': get_int(9),
                'time_days': time_days,
                'time_start': time_start,
                'time_end': time_end,
                'room': get_text(11) if len(cells) > 11 else None,
                'instructor': get_text(12) if len(cells) > 12 else None,
            }
            
        except Exception as e:
            self.logger.debug(f"Section parse error: {e}")
            return None
    
    def _parse_time_string(
        self, 
        time_str: str
    ) -> Tuple[Optional[time], Optional[time], Optional[str]]:
        """
        Parse UWaterloo time format: "10:00-11:20TTh" or "1:00-2:20MWF"
        
        Returns:
            Tuple of (start_time, end_time, days)
        """
        if not time_str or time_str.upper() == 'TBA':
            return (None, None, 'TBA')
        
        # Pattern: HH:MM-HH:MM followed by day codes
        match = re.match(
            r'(\d{1,2}:\d{2})-(\d{1,2}:\d{2})([A-Za-z,/\-\d\s]*)',
            time_str.strip()
        )
        
        if not match:
            return (None, None, time_str)
        
        start_str = match.group(1)
        end_str = match.group(2)
        days = match.group(3) or ''
        
        try:
            start_time = datetime.strptime(start_str, '%H:%M').time()
            end_time = datetime.strptime(end_str, '%H:%M').time()
            
            # Extract just the day codes (M, T, W, Th, F)
            days_clean = self._extract_days(days)
            
            return (start_time, end_time, days_clean)
        except ValueError:
            return (None, None, time_str)
    
    def _extract_days(self, days_str: str) -> str:
        """
        Extract day codes from a string that may contain dates.
        E.g., "MWF", "TTh", "M 01/06-04/07" -> "MWF", "TTh", "M"
        """
        # First, try to get just the day letters before any numbers/dates
        match = re.match(r'^([MTWThFSaSu]+)', days_str)
        if match:
            return match.group(1)
        return days_str.strip()


# For direct execution / testing
if __name__ == "__main__":
    logging.basicConfig(
        level=logging.DEBUG,
        format='%(asctime)s | %(name)-20s | %(levelname)-8s | %(message)s',
        datefmt='%Y-%m-%d %H:%M:%S'
    )
    
    # Test with a single subject
    worker = ScheduleWorker()
    
    from pipeline.database import init_db, test_connection
    test_connection()
    init_db()
    
    test_task = ScrapingTask(
        source_type='schedule_subject',
        target_identifier='CS',
        status='processing'
    )
    
    success = worker.process_task(test_task)
    print(f"Result: {'Success' if success else 'Failed'}")
