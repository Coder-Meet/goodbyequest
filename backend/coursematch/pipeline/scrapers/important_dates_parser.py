"""
Parses Important Dates from text/HTML and normalizes them into calendar_term_dates.
Also provides a helper to build the RAG tree structure for these dates.
"""

import logging
import re
from datetime import datetime
from typing import List, Dict, Any, Optional
from sqlalchemy import text

from coursematch.database.models import CalendarTermDate, DocTree, DocTreeNode
from coursematch.database.connection import SessionLocal

class ImportantDatesNormalizer:
    def __init__(self, db_session=None):
        self.logger = logging.getLogger("ImportantDatesNormalizer")
        self.db = db_session or SessionLocal()

    def normalize_from_text(self, raw_text: str, academic_year: str = "2024-2025"):
        """
        Heuristic parser for the text format provided by the user.
        Expects lines containing event types and dates for Fall, Winter, Spring.
        """
        lines = raw_text.split('\n')
        
        # Example line: "Classes begin Monday, September 4 Monday, January 6 Monday, May 5"
        # We need to extract the event type and the 3 dates.
        
        # Mapping of month names to numbers
        months = ["January", "February", "March", "April", "May", "June", 
                  "July", "August", "September", "October", "November", "December"]
        month_pattern = "|".join(months)
        
        # Date pattern: (DayOfWeek, )? Month Day
        date_regex = re.compile(rf'(?:(?:Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|M|T|W|Th|F|S|U)[,\s]+)?({month_pattern})\s+(\d+)', re.IGNORECASE)
        
        current_term_names = ["Fall", "Winter", "Spring"]
        
        count = 0
        for line in lines:
            line = line.strip()
            if not line: continue
            
            # Find all date matches in the line
            matches = list(date_regex.finditer(line))
            if len(matches) >= 1:
                # The text before the first match is likely the event type
                event_type = line[:matches[0].start()].strip()
                if not event_type: continue
                
                for i, match in enumerate(matches):
                    if i >= len(current_term_names): break
                    
                    month_name = match.group(1)
                    day = int(match.group(2))
                    
                    # Estimate year based on term and academic year
                    # Fall 2024, Winter 2025, Spring 2025
                    years = academic_year.split('-')
                    if current_term_names[i] == "Fall":
                        year = int(years[0])
                    else:
                        year = int(years[1])
                    
                    try:
                        month_num = months.index(month_name.capitalize()) + 1
                        date_obj = datetime(year, month_num, day).date()
                        
                        # Store in DB
                        ctd = CalendarTermDate(
                            academic_year=academic_year,
                            term_name=current_term_names[i],
                            event_type=event_type,
                            date=date_obj
                        )
                        self.db.add(ctd)
                        count += 1
                    except Exception as e:
                        self.logger.debug(f"Failed to parse date for {event_type}: {e}")
        
        self.db.commit()
        self.logger.info(f"Normalized {count} calendar dates.")

    def build_rag_nodes(self, academic_year: str = "2024-2025") -> List[Dict[str, Any]]:
        """Generate DocTreeNode objects for the important dates."""
        dates = self.db.query(CalendarTermDate).filter_by(academic_year=academic_year).order_by(CalendarTermDate.term_name, CalendarTermDate.date).all()
        
        # Organize by term
        terms_data = {}
        for d in dates:
            if d.term_name not in terms_data:
                terms_data[d.term_name] = []
            terms_data[d.term_name].append(d)
            
        nodes = []
        # Support tree_builder style node IDs
        node_prefix = "ID"
        
        # Root node
        root_node = {
            "node_id": f"{node_prefix}0000",
            "title": f"Important Dates & Deadlines {academic_year}",
            "level": 0,
            "path": "/undergrad/important-dates",
            "content": f"University of Waterloo Undergraduate Important Dates and Deadlines for the {academic_year} academic year.",
            "summary": f"Overview of key academic dates including course selection, add/drop deadlines, and holidays for {academic_year}."
        }
        nodes.append(root_node)
        
        for i, (term, term_dates) in enumerate(terms_data.items(), 1):
            term_node_id = f"{node_prefix}{i:04d}"
            content_lines = [f"Important Dates for {term} {academic_year}:"]
            for d in term_dates:
                content_lines.append(f"- {d.event_type}: {d.date.strftime('%B %d, %Y')}")
            
            term_node = {
                "node_id": term_node_id,
                "parent_node_id": root_node["node_id"],
                "title": f"{term} Term Dates",
                "level": 1,
                "path": f"/undergrad/important-dates/{term.lower()}",
                "content": "\n".join(content_lines),
                "summary": f"Key deadlines and events for the {term} {academic_year} term."
            }
            nodes.append(term_node)
            
        return nodes

if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    # Example usage with mock text
    # Sample text from user:
    # "Course Selection Monday, May 27 to Monday June 3 ..."
    pass
