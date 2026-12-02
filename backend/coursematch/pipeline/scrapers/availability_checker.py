"""
Real-Time Course Availability Checker
======================================
Monitors course sections for availability changes and triggers notifications.

Uses HTML scraper for real-time accuracy (API is cached/delayed).
"""

import logging
from datetime import datetime, timezone
from typing import List, Dict, Any, Optional, Tuple
from dataclasses import dataclass

from pipeline.base import IndustrialScraper
from pipeline.database import (
    SessionLocal, Section, Course, AvailabilitySnapshot, 
    AvailabilityWatch, AvailabilityNotification
)
from pipeline.config import Config
from pipeline.scrapers.schedule_worker import ScheduleWorker


@dataclass
class AvailabilityChange:
    """Represents a change in course availability."""
    section_id: int
    class_number: int
    course_id: str
    change_type: str  # 'opened', 'closed', 'spots_changed'
    old_enrollment: int
    new_enrollment: int
    old_capacity: int
    new_capacity: int
    spots_available: int
    spots_change: int


class AvailabilityChecker(IndustrialScraper):
    """
    Real-time course availability checker.
    
    Checks specific courses/sections for availability changes and:
    1. Creates snapshots for historical tracking
    2. Detects changes (spots opened/closed)
    3. Triggers notifications for active watches
    """
    
    def __init__(self):
        super().__init__("AvailabilityChecker")
        self.schedule_worker = ScheduleWorker()
    
    def check_course_availability(
        self, 
        course_id: str, 
        term_code: Optional[str] = None
    ) -> List[AvailabilityChange]:
        """
        Check availability for a specific course and detect changes.
        
        Args:
            course_id: Course ID (e.g., "CS 135")
            term_code: Optional term code (defaults to Config.TERM_CODE)
            
        Returns:
            List of availability changes detected
        """
        if term_code is None:
            term_code = Config.TERM_CODE
        
        self.logger.info(f"Checking availability for {course_id} (term {term_code})")
        
        # Parse course_id
        parts = course_id.split()
        if len(parts) < 2:
            self.logger.error(f"Invalid course_id format: {course_id}")
            return []
        
        subject = parts[0]
        catalog = parts[1]
        
        # Fetch live data from HTML scraper (real-time)
        try:
            # Use schedule worker to get fresh data
            payload = {
                'level': Config.ACADEMIC_LEVEL,
                'sess': term_code,
                'subject': subject,
                'cournum': catalog,
            }
            
            response = self.post(self.schedule_worker.SCHEDULE_URL, data=payload)
            live_sections = self._parse_live_sections(response.content, course_id, term_code)
            
            # Compare with database and detect changes
            changes = self._detect_changes(live_sections, course_id, term_code)
            
            # Create snapshots for all sections
            self._create_snapshots(live_sections, term_code)
            
            # Process notifications for changes
            if changes:
                self._process_notifications(changes)
            
            return changes
            
        except Exception as e:
            self.logger.error(f"Failed to check availability for {course_id}: {e}")
            return []
    
    def check_section_availability(
        self,
        section_id: int,
        term_code: Optional[str] = None
    ) -> Optional[AvailabilityChange]:
        """
        Check availability for a specific section.
        
        Args:
            section_id: Section database ID
            term_code: Optional term code
            
        Returns:
            AvailabilityChange if change detected, None otherwise
        """
        if term_code is None:
            term_code = Config.TERM_CODE
        
        db = SessionLocal()
        try:
            section = db.query(Section).filter(
                Section.id == section_id,
                Section.term_code == term_code
            ).first()
            
            if not section:
                self.logger.warning(f"Section {section_id} not found")
                return None
            
            # Check the course availability (will check all sections)
            changes = self.check_course_availability(section.course_id, term_code)
            
            # Find the change for this specific section
            for change in changes:
                if change.section_id == section_id:
                    return change
            
            return None
            
        finally:
            db.close()
    
    def check_watched_courses(self) -> List[AvailabilityChange]:
        """
        Check all courses that have active watches.
        
        Returns:
            List of all availability changes detected
        """
        db = SessionLocal()
        all_changes = []
        
        try:
            watches = db.query(AvailabilityWatch).filter(
                AvailabilityWatch.is_active == True,
                AvailabilityWatch.term_code == Config.TERM_CODE
            ).all()
            
            # Group by course_id to avoid duplicate checks
            courses_to_check = set(watch.course_id for watch in watches)
            
            self.logger.info(f"Checking {len(courses_to_check)} watched courses")
            
            for course_id in courses_to_check:
                changes = self.check_course_availability(course_id)
                all_changes.extend(changes)
            
            return all_changes
            
        finally:
            db.close()
    
    def _parse_live_sections(
        self,
        html_content: bytes,
        course_id: str,
        term_code: str
    ) -> List[Dict[str, Any]]:
        """
        Parse live section data from HTML.
        
        Returns:
            List of section data dictionaries
        """
        from bs4 import BeautifulSoup
        
        soup = BeautifulSoup(html_content, 'lxml')
        main_table = soup.find('table')
        
        if not main_table:
            return []
        
        sections = []
        rows = main_table.find_all('tr', recursive=False)
        
        for row in rows:
            cells = row.find_all('td', recursive=False)
            
            # Section data row
            if len(cells) == 2:
                nested_table = cells[1].find('table')
                if nested_table:
                    section_rows = nested_table.find_all('tr')
                    for section_row in section_rows:
                        section_data = self.schedule_worker._parse_section_row(
                            section_row, course_id
                        )
                        if section_data and section_data.get('class_number'):
                            if section_data['class_number'] == 0:
                                continue
                            section_data['term_code'] = term_code
                            sections.append(section_data)
        
        return sections
    
    def _detect_changes(
        self,
        live_sections: List[Dict[str, Any]],
        course_id: str,
        term_code: str
    ) -> List[AvailabilityChange]:
        """
        Compare live data with database and detect changes.
        
        Returns:
            List of AvailabilityChange objects
        """
        db = SessionLocal()
        changes = []
        
        try:
            for live_section in live_sections:
                class_number = live_section['class_number']
                
                # Find existing section in database
                existing = db.query(Section).filter(
                    Section.term_code == term_code,
                    Section.class_number == class_number
                ).first()
                
                if not existing:
                    # New section - treat as opened
                    change = AvailabilityChange(
                        section_id=0,  # Will be set after insert
                        class_number=class_number,
                        course_id=course_id,
                        change_type='opened',
                        old_enrollment=0,
                        new_enrollment=live_section['enrollment_total'],
                        old_capacity=0,
                        new_capacity=live_section['enrollment_capacity'],
                        spots_available=live_section['enrollment_capacity'] - live_section['enrollment_total'],
                        spots_change=live_section['enrollment_capacity'] - live_section['enrollment_total']
                    )
                    changes.append(change)
                    continue
                
                # Check for changes
                old_total = existing.enrollment_total
                new_total = live_section['enrollment_total']
                old_capacity = existing.enrollment_capacity
                new_capacity = live_section['enrollment_capacity']
                old_closed = existing.is_closed
                new_closed = (new_total >= new_capacity) if new_capacity > 0 else False
                
                old_spots = old_capacity - old_total
                new_spots = new_capacity - new_total
                spots_change = new_spots - old_spots
                
                # Detect change type
                change_type = None
                if old_closed and not new_closed:
                    change_type = 'opened'
                elif not old_closed and new_closed:
                    change_type = 'closed'
                elif spots_change != 0:
                    change_type = 'spots_changed'
                
                if change_type:
                    change = AvailabilityChange(
                        section_id=existing.id,
                        class_number=class_number,
                        course_id=course_id,
                        change_type=change_type,
                        old_enrollment=old_total,
                        new_enrollment=new_total,
                        old_capacity=old_capacity,
                        new_capacity=new_capacity,
                        spots_available=new_spots,
                        spots_change=spots_change
                    )
                    changes.append(change)
                    
                    # Update database section
                    existing.enrollment_total = new_total
                    existing.enrollment_capacity = new_capacity
                    existing.waitlist_total = live_section.get('waitlist_total', 0)
                    existing.waitlist_capacity = live_section.get('waitlist_capacity', 0)
                    existing.is_closed = new_closed
                    existing.last_updated = datetime.now(timezone.utc)
            
            db.commit()
            return changes
            
        except Exception as e:
            self.logger.error(f"Error detecting changes: {e}")
            db.rollback()
            return []
        finally:
            db.close()
    
    def _create_snapshots(
        self,
        live_sections: List[Dict[str, Any]],
        term_code: str
    ) -> None:
        """Create availability snapshots for historical tracking."""
        db = SessionLocal()
        
        try:
            for section_data in live_sections:
                class_number = section_data['class_number']
                
                # Find section in database
                section = db.query(Section).filter(
                    Section.term_code == term_code,
                    Section.class_number == class_number
                ).first()
                
                if not section:
                    continue
                
                # Get previous snapshot for change calculation
                prev_snapshot = db.query(AvailabilitySnapshot).filter(
                    AvailabilitySnapshot.section_id == section.id
                ).order_by(AvailabilitySnapshot.snapshot_time.desc()).first()
                
                enrollment_change = 0
                if prev_snapshot:
                    enrollment_change = section_data['enrollment_total'] - prev_snapshot.enrollment_total
                
                spots_available = section_data['enrollment_capacity'] - section_data['enrollment_total']
                
                # Create new snapshot
                snapshot = AvailabilitySnapshot(
                    section_id=section.id,
                    term_code=term_code,
                    class_number=class_number,
                    enrollment_capacity=section_data['enrollment_capacity'],
                    enrollment_total=section_data['enrollment_total'],
                    waitlist_capacity=section_data.get('waitlist_capacity', 0),
                    waitlist_total=section_data.get('waitlist_total', 0),
                    is_closed=(spots_available <= 0) if section_data['enrollment_capacity'] > 0 else False,
                    enrollment_change=enrollment_change,
                    spots_available=spots_available
                )
                
                db.add(snapshot)
            
            db.commit()
            
        except Exception as e:
            self.logger.error(f"Error creating snapshots: {e}")
            db.rollback()
        finally:
            db.close()
    
    def _process_notifications(self, changes: List[AvailabilityChange]) -> None:
        """
        Process notifications for detected changes.
        
        Checks all active watches and sends notifications if conditions are met.
        """
        db = SessionLocal()
        
        try:
            for change in changes:
                # Find watches for this course/section
                watches = db.query(AvailabilityWatch).filter(
                    AvailabilityWatch.course_id == change.course_id,
                    AvailabilityWatch.term_code == Config.TERM_CODE,
                    AvailabilityWatch.is_active == True
                ).all()
                
                # Filter by section if watch is section-specific
                watches = [
                    w for w in watches 
                    if w.section_id is None or w.section_id == change.section_id
                ]
                
                for watch in watches:
                    should_notify = False
                    notification_type = None
                    
                    # Check notification conditions
                    if change.change_type == 'opened' and watch.notify_on_open:
                        if change.spots_available >= watch.min_spots_required:
                            should_notify = True
                            notification_type = 'opened'
                    
                    elif change.change_type == 'closed' and watch.notify_on_close:
                        should_notify = True
                        notification_type = 'closed'
                    
                    elif change.change_type == 'spots_changed' and watch.notify_on_open:
                        if change.spots_available >= watch.min_spots_required and change.spots_change > 0:
                            should_notify = True
                            notification_type = 'spots_available'
                    
                    if should_notify:
                        # Create notification record
                        notification = AvailabilityNotification(
                            watch_id=watch.id,
                            section_id=change.section_id,
                            notification_type=notification_type,
                            message=self._generate_notification_message(change, watch),
                            spots_available=change.spots_available,
                            enrollment_total=change.new_enrollment,
                            enrollment_capacity=change.new_capacity,
                            delivery_status='pending'
                        )
                        db.add(notification)
                        
                        # Update watch
                        watch.last_notified = datetime.now(timezone.utc)
                        watch.notification_count += 1
                        
                        self.logger.info(
                            f"Created notification for watch {watch.id} "
                            f"(course {change.course_id}, {change.spots_available} spots available)"
                        )
            
            db.commit()
            
        except Exception as e:
            self.logger.error(f"Error processing notifications: {e}")
            db.rollback()
        finally:
            db.close()
    
    def _generate_notification_message(
        self,
        change: AvailabilityChange,
        watch: AvailabilityWatch
    ) -> str:
        """Generate notification message for a change."""
        if change.change_type == 'opened':
            return (
                f"🎉 {change.course_id} section {change.class_number} is now OPEN! "
                f"{change.spots_available} spot(s) available."
            )
        elif change.change_type == 'closed':
            return (
                f"⚠️ {change.course_id} section {change.class_number} is now FULL."
            )
        elif change.change_type == 'spots_changed':
            return (
                f"📢 {change.course_id} section {change.class_number}: "
                f"{change.spots_change} spot(s) opened. "
                f"{change.spots_available} spot(s) now available."
            )
        else:
            return f"{change.course_id} section {change.class_number} availability changed."
