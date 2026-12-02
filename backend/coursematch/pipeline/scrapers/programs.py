"""
UWaterloo Academic Calendar Program Scraper for CourseMatch Pipeline.

Fetches program information from the Kuali catalog API:
- Degree requirements
- Required/elective courses
- Specializations
- Admission requirements
- Co-op sequences

This provides program context for RAG queries like:
"What courses do I need for CS major?" or "Is CS co-op?"
"""

import logging
import time
import re
import json
from datetime import datetime
from typing import Optional, Dict, Any, List, Tuple
import requests
from bs4 import BeautifulSoup

from pipeline.database import SessionLocal, Program
from pipeline.config import Config


class ProgramScraper:
    """
    Scraper for UWaterloo Academic Calendar programs.
    
    Uses the Kuali API to fetch program requirements.
    """
    
    CATALOG_ID = '663290e835aff7001cc62323'
    BASE_URL = 'https://uwaterloocm.kuali.co/api/v1/catalog'
    
    def __init__(self) -> None:
        self.logger = logging.getLogger("ProgramScraper")
        self.session = requests.Session()
        self.session.headers.update({
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            'Accept': 'application/json',
            'Referer': 'https://uwaterloo.ca/academic-calendar/'
        })
        
        # Stats
        self.programs_processed = 0
        self.programs_updated = 0
        self.programs_created = 0
    
    def fetch_all_programs(self) -> List[Dict[str, Any]]:
        """Fetch list of all programs from the catalog."""
        self.logger.info("Fetching all programs from Academic Calendar...")
        
        try:
            response = self.session.get(
                f'{self.BASE_URL}/programs/{self.CATALOG_ID}?q=',
                timeout=30
            )
            response.raise_for_status()
            
            programs = response.json()
            self.logger.info(f"Found {len(programs)} programs in catalog")
            return programs
            
        except Exception as e:
            self.logger.error(f"Failed to fetch program list: {e}")
            return []
    
    def fetch_program_details(self, pid: str) -> Optional[Dict[str, Any]]:
        """Fetch detailed information for a specific program."""
        try:
            response = self.session.get(
                f'{self.BASE_URL}/program/{self.CATALOG_ID}/{pid}',
                timeout=15
            )
            response.raise_for_status()
            return response.json()
            
        except Exception as e:
            self.logger.warning(f"Failed to fetch details for {pid}: {e}")
            return None
    
    def _html_to_text(self, html: str) -> str:
        """Convert HTML to clean text."""
        if not html:
            return ""
        soup = BeautifulSoup(html, 'html.parser')
        text = soup.get_text(separator=' ', strip=True)
        return re.sub(r'\s+', ' ', text)
    
    def _extract_course_codes(self, html: str) -> List[str]:
        """Extract course codes from HTML content."""
        if not html:
            return []
        
        soup = BeautifulSoup(html, 'html.parser')
        codes = []
        
        for link in soup.find_all('a', href=True):
            if '/courses/' in link.get('href', ''):
                code = link.get_text(strip=True)
                if code and re.match(r'^[A-Z]+\d+[A-Z]*$', code):
                    codes.append(code)
        
        return list(set(codes))
    
    def _parse_course_requirements(self, html: str) -> Dict[str, Any]:
        """
        Parse course requirements HTML into structured format.
        
        Returns:
            Dict with:
            - required_courses: List of required course codes
            - elective_courses: List of elective options
            - rules: Structured requirements with AND/OR logic
        """
        if not html:
            return {}
        
        soup = BeautifulSoup(html, 'html.parser')
        result = {
            'required_courses': [],
            'elective_courses': [],
            'rules': [],
            'total_units': None
        }
        
        try:
            # Find all rule items
            rule_items = soup.find_all('li', {'data-test': True})
            
            for item in rule_items:
                text = item.get_text(strip=True)
                courses = []
                
                # Extract courses from this item
                for link in item.find_all('a', href=True):
                    if '/courses/' in link.get('href', ''):
                        code = link.get_text(strip=True)
                        if code and re.match(r'^[A-Z]+\d+[A-Z]*$', code):
                            courses.append(code)
                
                # Determine if required or elective
                if 'Complete all' in text and courses:
                    result['required_courses'].extend(courses)
                    result['rules'].append({
                        'type': 'required',
                        'courses': courses
                    })
                elif re.search(r'Complete\s*\d+\s*of', text) and courses:
                    result['elective_courses'].extend(courses)
                    min_match = re.search(r'Complete\s*(\d+)\s*of', text)
                    result['rules'].append({
                        'type': 'choose',
                        'min_required': int(min_match.group(1)) if min_match else 1,
                        'courses': courses
                    })
                elif courses:
                    result['required_courses'].extend(courses)
            
            # Remove duplicates
            result['required_courses'] = list(set(result['required_courses']))
            result['elective_courses'] = list(set(result['elective_courses']))
            
        except Exception as e:
            self.logger.debug(f"Error parsing course requirements: {e}")
        
        return result
    
    def _extract_specializations(self, html: str) -> List[str]:
        """Extract specialization names from HTML."""
        if not html:
            return []
        
        soup = BeautifulSoup(html, 'html.parser')
        specs = []
        
        for link in soup.find_all('a', href=True):
            if '/programs/' in link.get('href', ''):
                name = link.get_text(strip=True)
                if name and 'Specialization' in name:
                    specs.append(name)
        
        return specs
    
    def process_program(self, program_info: Dict[str, Any], db) -> bool:
        """Fetch and store full details for a program."""
        pid = program_info.get('pid')
        code = program_info.get('code', '')
        
        if not pid or not code:
            return False
        
        # Fetch full details
        details = self.fetch_program_details(pid)
        if not details:
            return False
        
        try:
            # Parse course requirements
            course_req_html = details.get('courseRequirementsNoUnits', '') or details.get('courseRequirements', '')
            course_reqs = self._parse_course_requirements(course_req_html)
            
            # Extract specializations
            specs_html = details.get('specializationsList', '')
            specializations = self._extract_specializations(specs_html)
            
            # Get credential type
            cred_type = details.get('undergraduateCredentialType', {})
            credential = cred_type.get('name') if isinstance(cred_type, dict) else None
            
            # Get faculty
            faculty_data = details.get('facultyCalendarDisplay', {})
            faculty = faculty_data.get('name') if isinstance(faculty_data, dict) else None
            
            # Get field of study
            field_data = details.get('fieldOfStudy', {})
            field = field_data.get('name') if isinstance(field_data, dict) else None
            
            # Check co-op status
            systems = details.get('systemsOfStudy', {})
            is_coop = systems.get('coOperative', False) if isinstance(systems, dict) else False
            
            # Parse text summaries
            admission_html = details.get('admissionRequirements', '')
            graduation_html = details.get('graduationRequirements', '')
            coop_html = details.get('coOperativeRequirementsUndergraduate', '')
            
            # Check if program exists
            existing = db.query(Program).filter_by(pid=pid).first()
            
            if existing:
                # Update existing program
                existing.title = details.get('title', existing.title)
                existing.credential_type = credential
                existing.field_of_study = field
                existing.faculty = faculty
                existing.is_coop = is_coop
                existing.required_courses = ','.join(course_reqs.get('required_courses', []))
                existing.required_courses_json = json.dumps(course_reqs) if course_reqs.get('rules') else None
                existing.elective_courses = ','.join(course_reqs.get('elective_courses', []))
                existing.specializations = ','.join(specializations) if specializations else None
                existing.admission_summary = self._html_to_text(admission_html)[:1000]
                existing.graduation_summary = self._html_to_text(graduation_html)[:1000]
                existing.coop_summary = self._html_to_text(coop_html)[:1000]
                existing.course_requirements_html = course_req_html
                existing.admission_html = admission_html
                existing.graduation_html = graduation_html
                existing.coop_html = coop_html
                existing.specializations_html = specs_html
                existing.additional_notes_html = details.get('detailsAndNotes', '')
                existing.raw_json = json.dumps(details)
                existing.calendar_updated = datetime.now()
                
                self.programs_updated += 1
            else:
                # Create new program
                new_program = Program(
                    pid=pid,
                    code=code,
                    title=details.get('title', ''),
                    credential_type=credential,
                    field_of_study=field,
                    faculty=faculty,
                    is_coop=is_coop,
                    required_courses=','.join(course_reqs.get('required_courses', [])),
                    required_courses_json=json.dumps(course_reqs) if course_reqs.get('rules') else None,
                    elective_courses=','.join(course_reqs.get('elective_courses', [])),
                    specializations=','.join(specializations) if specializations else None,
                    admission_summary=self._html_to_text(admission_html)[:1000],
                    graduation_summary=self._html_to_text(graduation_html)[:1000],
                    coop_summary=self._html_to_text(coop_html)[:1000],
                    course_requirements_html=course_req_html,
                    admission_html=admission_html,
                    graduation_html=graduation_html,
                    coop_html=coop_html,
                    specializations_html=specs_html,
                    additional_notes_html=details.get('detailsAndNotes', ''),
                    raw_json=json.dumps(details),
                    calendar_updated=datetime.now()
                )
                db.add(new_program)
                self.programs_created += 1
            
            db.commit()
            self.programs_processed += 1
            return True
            
        except Exception as e:
            self.logger.error(f"Error processing program {code}: {e}")
            db.rollback()
            return False
    
    def scrape_all_programs(
        self, 
        delay: float = 0.15,
        limit: Optional[int] = None
    ) -> Tuple[int, int, int]:
        """
        Scrape all programs from the Academic Calendar.
        
        Args:
            delay: Seconds between requests
            limit: Max programs to process (for testing)
            
        Returns:
            Tuple of (processed, updated, created)
        """
        db = SessionLocal()
        
        try:
            all_programs = self.fetch_all_programs()
            
            if limit:
                all_programs = all_programs[:limit]
            
            total = len(all_programs)
            
            self.logger.info(f"Processing {total} programs...")
            
            for i, program_info in enumerate(all_programs, 1):
                if i % 50 == 0 or i == 1:
                    self.logger.info(
                        f"[{i}/{total}] Processing ({100*i//total}%) - "
                        f"Updated: {self.programs_updated}, Created: {self.programs_created}"
                    )
                
                self.process_program(program_info, db)
                
                if i < total and delay > 0:
                    time.sleep(delay)
            
            self.logger.info(
                f"Program scrape complete: {self.programs_processed} processed, "
                f"{self.programs_updated} updated, {self.programs_created} created"
            )
            
            return (self.programs_processed, self.programs_updated, self.programs_created)
            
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
        
        scraper = ProgramScraper()
        
        # Test with first 10 programs
        processed, updated, created = scraper.scrape_all_programs(delay=0.15, limit=10)
        
        print(f"\nResults:")
        print(f"  Processed: {processed}")
        print(f"  Updated: {updated}")
        print(f"  Created: {created}")


