"""
UWaterloo Academic Calendar Regulations Scraper for CourseMatch Pipeline.

Fetches global academic regulations and admissions policies from the Kuali catalog API.
- Global rules (50% rule, academic standing, etc.)
- Admissions policies (mature student, transfer, etc.)
- Faculty-specific regulations
"""

import logging
import time
import re
import json
from datetime import datetime
from typing import Optional, Dict, Any, List, Tuple
import requests
from bs4 import BeautifulSoup

from coursematch.database.connection import SessionLocal
from coursematch.database.models import Regulation, RegulationSection, ScrapingTask
from sqlalchemy import text


class RegulationScraper:
    """
    Scraper for UWaterloo Academic Calendar regulations/policies.
    """
    
    CATALOG_ID = '663290e835aff7001cc62323'
    BASE_URL = 'https://uwaterloocm.kuali.co/api/v1/catalog'
    
    def __init__(self) -> None:
        self.logger = logging.getLogger("RegulationScraper")
        self.session = requests.Session()
        self.session.headers.update({
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
            'Accept': 'application/json',
            'Referer': 'https://uwaterloo.ca/academic-calendar/'
        })
        
        # Stats
        self.regs_processed = 0
        self.regs_updated = 0
        self.regs_created = 0
        
        # Robustness
        self.current_delay = 0.15
    
    def fetch_all_regulations(self) -> List[Dict[str, Any]]:
        """Fetch list of all policies from the catalog."""
        self.logger.info("Fetching all regulation summaries...")
        
        try:
            response = self.session.get(
                f'{self.BASE_URL}/policies/{self.CATALOG_ID}?q=',
                timeout=30
            )
            response.raise_for_status()
            
            regs = response.json()
            self.logger.info(f"Found {len(regs)} policies in catalog")
            return regs
            
        except Exception as e:
            self.logger.error(f"Failed to fetch policy list: {e}")
            return []
    
    def fetch_regulation_details(self, pid: str) -> Optional[Dict[str, Any]]:
        """Fetch full record for a specific policy."""
        try:
            response = self.session.get(
                f'{self.BASE_URL}/policy/{self.CATALOG_ID}/{pid}',
                timeout=15
            )
            
            if response.status_code == 429:
                self.logger.error("Rate limit (429) hit! Sleeping...")
                time.sleep(30)
                return None
                
            response.raise_for_status()
            return response.json()
            
        except Exception as e:
            self.logger.warning(f"Failed to fetch policy detail for {pid}: {e}")
            return None

    def _html_to_text(self, html: str) -> str:
        """Convert HTML to clean text."""
        if not html:
            return ""
        soup = BeautifulSoup(html, 'html.parser')
        text = soup.get_text(separator=' ', strip=True)
        return re.sub(r'\s+', ' ', text)

    def _split_into_sections(self, html: str) -> List[Dict[str, str]]:
        """Split HTML body into logical sections by headers or paragraphs."""
        if not html:
            return []
        
        soup = BeautifulSoup(html, 'html.parser')
        sections = []
        current_heading = None
        current_buffer = []

        # Elements that act as delimiters/content
        targets = soup.find_all(['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'ul', 'ol', 'table'])
        
        for element in targets:
            if element.name.startswith('h'):
                # Save previous section if it exists
                if current_buffer:
                    sections.append({
                        'heading': current_heading,
                        'content': ' '.join(current_buffer).strip()
                    })
                current_heading = element.get_text(strip=True)
                current_buffer = []
            else:
                text = element.get_text(separator=' ', strip=True)
                if text:
                    current_buffer.append(text)

        # Final section
        if current_buffer:
            sections.append({
                'heading': current_heading,
                'content': ' '.join(current_buffer).strip()
            })
            
        return sections

    def process_regulation(self, reg_summary: Dict[str, Any], db) -> bool:
        """Process a single regulation entry."""
        pid = reg_summary.get('pid')
        reg_id = reg_summary.get('id')
        title = reg_summary.get('title', 'Unknown Policy')
        grouping = reg_summary.get('regulationGroupingUndergraduate', {}).get('name')
        
        if not pid or not reg_id:
            return False
            
        # Fetch details
        details = self.fetch_regulation_details(pid)
        if not details:
            return False
            
        body_html = details.get('body', '')
        body_text = self._html_to_text(body_html)
        
        # Dates
        date_start = None
        if details.get('dateStart'):
            try:
                date_start = datetime.strptime(details['dateStart'], '%Y-%m-%d').date()
            except: pass
            
        catalog_activation = None
        if details.get('catalogActivationDate'):
            try:
                catalog_activation = datetime.strptime(details['catalogActivationDate'], '%Y-%m-%d').date()
            except: pass

        # Check existing
        existing = db.query(Regulation).filter_by(id=reg_id).first()
        
        if existing:
            existing.title = title
            existing.grouping_name = grouping
            existing.date_start = date_start
            existing.catalog_activation_date = catalog_activation
            existing.body_html = body_html
            existing.body_text = body_text
            existing.scraped_at = datetime.now()
            self.regs_updated += 1
        else:
            new_reg = Regulation(
                id=reg_id,
                pid=pid,
                title=title,
                grouping_name=grouping,
                date_start=date_start,
                catalog_activation_date=catalog_activation,
                body_html=body_html,
                body_text=body_text,
                scraped_at=datetime.now()
            )
            db.add(new_reg)
            self.regs_created += 1
            
        db.flush() # Get ID for sections
        
        # Clear old sections if updating
        db.query(RegulationSection).filter_by(regulation_id=reg_id).delete()
        
        # Split and save sections
        sections = self._split_into_sections(body_html)
        for i, sec in enumerate(sections):
            new_sec = RegulationSection(
                regulation_id=reg_id,
                section_index=i,
                heading=sec['heading'],
                content=sec['content']
            )
            db.add(new_sec)
            
        db.commit()
        self.regs_processed += 1
        return True

    def scrape_all_regulations(self, force_retry: bool = False) -> Tuple[int, int, int]:
        """Scrape all regulations with idempotency."""
        db = SessionLocal()
        try:
            all_regs = self.fetch_all_regulations()
            total = len(all_regs)
            self.logger.info(f"Syncing {total} regulations...")
            
            for i, reg_summary in enumerate(all_regs, 1):
                pid = reg_summary.get('pid')
                
                # Task check
                task = db.query(ScrapingTask).filter_by(
                    source_type='REGULATION',
                    target_identifier=pid
                ).first()
                
                if task and task.status == 'COMPLETED' and not force_retry:
                    continue
                    
                if i % 5 == 0:
                    self.logger.info(f"[{i}/{total}] Syncing {reg_summary.get('title')}...")
                
                success = self.process_regulation(reg_summary, db)
                
                # Update task
                if not task:
                    task = ScrapingTask(
                        source_type='REGULATION',
                        target_identifier=pid,
                        status='COMPLETED' if success else 'FAILED',
                        retry_count=0 if success else 1
                    )
                    db.add(task)
                else:
                    task.status = 'COMPLETED' if success else 'FAILED'
                    if not success:
                        task.retry_count += 1
                    task.updated_at = datetime.now()
                
                db.commit()
                time.sleep(self.current_delay)
                
            return (self.regs_processed, self.regs_updated, self.regs_created)
            
        finally:
            db.close()

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    scraper = RegulationScraper()
    scraper.scrape_all_regulations()
