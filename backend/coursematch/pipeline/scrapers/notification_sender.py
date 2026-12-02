"""
Notification Sender for Availability Alerts
==========================================
Sends notifications (email, SMS, etc.) for course availability changes.
"""

import logging
import smtplib
from email.mime.text import MIMEText
from email.mime.multipart import MIMEMultipart
from typing import List, Optional, Tuple
from datetime import datetime

from pipeline.database import SessionLocal, AvailabilityNotification, AvailabilityWatch


class NotificationSender:
    """
    Handles sending notifications for availability changes.
    
    Currently supports email. Can be extended for SMS, push notifications, etc.
    """
    
    def __init__(
        self,
        smtp_server: Optional[str] = None,
        smtp_port: int = 587,
        smtp_user: Optional[str] = None,
        smtp_password: Optional[str] = None,
        from_email: Optional[str] = None
    ):
        """
        Initialize notification sender.
        
        Args:
            smtp_server: SMTP server (e.g., 'smtp.gmail.com')
            smtp_port: SMTP port (default 587)
            smtp_user: SMTP username
            smtp_password: SMTP password
            from_email: From email address
        """
        self.logger = logging.getLogger("NotificationSender")
        self.smtp_server = smtp_server
        self.smtp_port = smtp_port
        self.smtp_user = smtp_user
        self.smtp_password = smtp_password
        self.from_email = from_email or smtp_user
        
        # If not configured, notifications will be logged only
        if not smtp_server:
            self.logger.warning("SMTP not configured. Notifications will be logged only.")
    
    def send_pending_notifications(self) -> Tuple[int, int]:
        """
        Send all pending notifications.
        
        Returns:
            Tuple of (sent_count, failed_count)
        """
        db = SessionLocal()
        sent_count = 0
        failed_count = 0
        
        try:
            pending = db.query(AvailabilityNotification).filter(
                AvailabilityNotification.delivery_status == 'pending'
            ).all()
            
            self.logger.info(f"Sending {len(pending)} pending notifications...")
            
            for notification in pending:
                try:
                    watch = db.query(AvailabilityWatch).filter(
                        AvailabilityWatch.id == notification.watch_id
                    ).first()
                    
                    if not watch or not watch.email:
                        self.logger.warning(f"Watch {notification.watch_id} has no email")
                        notification.delivery_status = 'failed'
                        notification.delivery_error = "No email address"
                        failed_count += 1
                        continue
                    
                    # Send notification
                    success = self.send_notification(notification, watch)
                    
                    if success:
                        notification.delivery_status = 'sent'
                        sent_count += 1
                    else:
                        notification.delivery_status = 'failed'
                        failed_count += 1
                    
                except Exception as e:
                    self.logger.error(f"Error sending notification {notification.id}: {e}")
                    notification.delivery_status = 'failed'
                    notification.delivery_error = str(e)
                    failed_count += 1
            
            db.commit()
            
        except Exception as e:
            self.logger.error(f"Error processing notifications: {e}")
            db.rollback()
        finally:
            db.close()
        
        return (sent_count, failed_count)
    
    def send_notification(
        self,
        notification: AvailabilityNotification,
        watch: AvailabilityWatch
    ) -> bool:
        """
        Send a single notification.
        
        Args:
            notification: Notification record
            watch: Watch record
            
        Returns:
            True if sent successfully, False otherwise
        """
        if not self.smtp_server:
            # Log only mode
            self.logger.info(
                f"[LOG ONLY] Notification for {watch.email}: {notification.message}"
            )
            return True
        
        try:
            # Create email
            msg = MIMEMultipart('alternative')
            msg['Subject'] = f"CourseMatch: {notification.notification_type.title()} - {watch.course_id}"
            msg['From'] = self.from_email
            msg['To'] = watch.email
            
            # Create HTML email
            html_body = f"""
            <html>
              <body>
                <h2>Course Availability Alert</h2>
                <p><strong>Course:</strong> {watch.course_id}</p>
                <p><strong>Status:</strong> {notification.notification_type}</p>
                <p><strong>Message:</strong> {notification.message}</p>
                <p><strong>Spots Available:</strong> {notification.spots_available}</p>
                <p><strong>Enrollment:</strong> {notification.enrollment_total} / {notification.enrollment_capacity}</p>
                <hr>
                <p><small>This is an automated notification from CourseMatch.</small></p>
              </body>
            </html>
            """
            
            text_body = f"""
Course Availability Alert

Course: {watch.course_id}
Status: {notification.notification_type}
Message: {notification.message}
Spots Available: {notification.spots_available}
Enrollment: {notification.enrollment_total} / {notification.enrollment_capacity}

This is an automated notification from CourseMatch.
            """
            
            part1 = MIMEText(text_body, 'plain')
            part2 = MIMEText(html_body, 'html')
            
            msg.attach(part1)
            msg.attach(part2)
            
            # Send email
            with smtplib.SMTP(self.smtp_server, self.smtp_port) as server:
                server.starttls()
                if self.smtp_user and self.smtp_password:
                    server.login(self.smtp_user, self.smtp_password)
                server.send_message(msg)
            
            self.logger.info(f"Sent notification to {watch.email} for {watch.course_id}")
            return True
            
        except Exception as e:
            self.logger.error(f"Failed to send notification: {e}")
            return False
    
    def send_test_email(self, to_email: str) -> bool:
        """Send a test email to verify configuration."""
        test_notification = AvailabilityNotification(
            id=0,
            watch_id=0,
            section_id=0,
            notification_type='test',
            message='This is a test notification from CourseMatch.',
            spots_available=5,
            enrollment_total=195,
            enrollment_capacity=200
        )
        
        test_watch = AvailabilityWatch(
            id=0,
            course_id='TEST 101',
            email=to_email
        )
        
        return self.send_notification(test_notification, test_watch)
