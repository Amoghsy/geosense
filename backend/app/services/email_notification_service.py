import os
import re
import time
import smtplib
import logging
from email.mime.multipart import MIMEMultipart
from email.mime.text import MIMEText
from typing import Dict, Any, Tuple, Optional

from app.services.alert_template_service import alert_template_service

logger = logging.getLogger("geosense.email_service")

EMAIL_REGEX = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _mask_email(addr: str) -> str:
    if "@" not in addr:
        return "***"
    local, dom = addr.split("@", 1)
    return f"{local[:1]}***@{dom}"


class EmailNotificationService:
    """
    Modular SMTP Email Notification Service.
    Reads configuration strictly from environment variables (never hardcoded secrets).
    Distinguishes SENT (accepted by SMTP server) from DELIVERED (never falsely claimed).
    """

    def is_configured(self) -> bool:
        return bool(os.getenv("SMTP_HOST") and os.getenv("SMTP_FROM_EMAIL"))

    def validate_email(self, addr: str) -> bool:
        return bool(addr and EMAIL_REGEX.match(addr.strip()))

    def render_template(
        self,
        alert: Dict[str, Any],
        recipient_role: str,
        language: Optional[str] = None,
    ) -> Tuple[str, str, str]:
        rendered = alert_template_service.render(alert, recipient_role=recipient_role, language=language)
        return rendered["subject"], rendered["text_body"], rendered["html_body"]

    def send_alert_email(
        self,
        to_email: str,
        alert: Dict[str, Any],
        recipient_role: str = "CITIZEN",
        language: Optional[str] = None,
        max_retries: int = 2,
    ) -> Dict[str, Any]:
        if not self.validate_email(to_email):
            return {
                "delivery_status": "FAILED",
                "attempt_count": 1,
                "error_message": f"Invalid recipient email address: {to_email}",
                "provider_message_id": None,
                "provider_response": None,
            }

        if not self.is_configured():
            return {
                "delivery_status": "FAILED",
                "attempt_count": 1,
                "error_message": "SMTP service not configured (SMTP_HOST / SMTP_FROM_EMAIL missing).",
                "provider_message_id": None,
                "provider_response": "SMTP_UNCONFIGURED",
            }

        host = os.getenv("SMTP_HOST", "")
        port = int(os.getenv("SMTP_PORT", "587"))
        username = os.getenv("SMTP_USERNAME", "")
        password = os.getenv("SMTP_PASSWORD", "")
        from_email = os.getenv("SMTP_FROM_EMAIL", "")
        use_tls = os.getenv("SMTP_USE_TLS", "true").lower() == "true"

        subject, text_body, html_body = self.render_template(alert, recipient_role, language=language)
        msg = MIMEMultipart("alternative")
        msg["Subject"] = subject
        msg["From"] = from_email
        msg["To"] = to_email
        msg.attach(MIMEText(text_body, "plain"))
        msg.attach(MIMEText(html_body, "html"))

        last_err = None
        for attempt in range(1, max_retries + 1):
            try:
                with smtplib.SMTP(host, port, timeout=15) as server:
                    if use_tls:
                        server.starttls()
                    if username and password:
                        server.login(username, password)
                    server.sendmail(from_email, [to_email], msg.as_string())
                return {
                    "delivery_status": "SENT",
                    "attempt_count": attempt,
                    "provider_message_id": msg.get("Message-ID") or f"smtp_{alert['alert_id']}",
                    "provider_response": "Accepted by SMTP server (delivery to inbox not guaranteed)",
                    "error_message": None,
                }
            except Exception as exc:
                last_err = str(exc)
                logger.warning(f"SMTP attempt {attempt} failed for {_mask_email(to_email)}: {exc}")
                if attempt < max_retries:
                    time.sleep(0.15 * (2 ** (attempt - 1)))

        return {
            "delivery_status": "FAILED",
            "attempt_count": max_retries,
            "provider_message_id": None,
            "provider_response": None,
            "error_message": last_err,
        }


email_notification_service = EmailNotificationService()
