import os
import re
import time
import logging
from typing import Dict, Any, Optional

import httpx

from app.services.alert_template_service import alert_template_service

logger = logging.getLogger("geosense.sms_service")

E164_REGEX = re.compile(r"^\+[1-9]\d{7,14}$")


def mask_phone(phone: Optional[str]) -> str:
    if not phone:
        return "***"
    p = phone.strip()
    if len(p) <= 4:
        return "****"
    return f"{p[:3]}****{p[-2:]}"


def normalize_phone(phone: Optional[str]) -> Optional[str]:
    if not phone:
        return None
    cleaned = re.sub(r"[\s\-()]", "", phone.strip())
    if re.fullmatch(r"\d{10}", cleaned):
        cleaned = f"+91{cleaned}"
    elif re.fullmatch(r"91\d{10}", cleaned):
        cleaned = f"+{cleaned}"
    if E164_REGEX.match(cleaned):
        return cleaned
    return None


class SMSNotificationService:
    """
    Optional SMS Provider Adapter (Twilio REST API or explicit test-only Mock adapter).
    NEVER simulates successful SMS delivery when unconfigured (SMS_PROVIDER=none).
    Never logs raw phone numbers or credentials.
    """

    def get_provider_mode(self) -> str:
        return os.getenv("SMS_PROVIDER", "none").strip().lower() or "none"

    def is_configured(self) -> bool:
        mode = self.get_provider_mode()
        if mode == "mock":
            return True
        if mode == "twilio":
            return bool(
                os.getenv("TWILIO_ACCOUNT_SID")
                and os.getenv("TWILIO_AUTH_TOKEN")
                and os.getenv("TWILIO_FROM_NUMBER")
            )
        return False

    def send_alert_sms(
        self,
        to_phone: Optional[str],
        alert: Dict[str, Any],
        recipient_role: str = "CITIZEN",
        language: Optional[str] = None,
        max_retries: int = 2,
    ) -> Dict[str, Any]:
        norm_phone = normalize_phone(to_phone)
        if not norm_phone:
            return {
                "delivery_status": "FAILED",
                "attempt_count": 1,
                "provider_message_id": None,
                "provider_response": "INVALID_PHONE",
                "error_message": "Invalid or missing E.164 recipient phone number.",
            }

        mode = self.get_provider_mode()
        if not self.is_configured():
            return {
                "delivery_status": "FAILED",
                "attempt_count": 1,
                "provider_message_id": None,
                "provider_response": "SMS_UNCONFIGURED",
                "error_message": "SMS provider not configured (SMS_PROVIDER=none or missing credentials).",
            }

        rendered = alert_template_service.render(alert, recipient_role=recipient_role, language=language)
        body_text = rendered["sms_body"]

        if mode == "mock":
            return {
                "delivery_status": "SENT",
                "attempt_count": 1,
                "provider_message_id": f"mock_sms_{alert.get('alert_id', 'x')}_{norm_phone[-4:]}",
                "provider_response": "Accepted by MockSMSAdapter (test double only; not delivered to carrier)",
                "error_message": None,
            }

        # Twilio REST API integration
        sid = os.getenv("TWILIO_ACCOUNT_SID", "")
        token = os.getenv("TWILIO_AUTH_TOKEN", "")
        from_num = os.getenv("TWILIO_FROM_NUMBER", "")
        url = f"https://api.twilio.com/2010-04-01/Accounts/{sid}/Messages.json"

        last_err: Optional[str] = None
        for attempt in range(1, max_retries + 1):
            try:
                with httpx.Client(timeout=10.0) as client:
                    resp = client.post(
                        url,
                        data={"To": norm_phone, "From": from_num, "Body": body_text},
                        auth=(sid, token),
                    )
                if resp.status_code in {200, 201}:
                    data = resp.json()
                    return {
                        "delivery_status": "SENT",
                        "attempt_count": attempt,
                        "provider_message_id": data.get("sid"),
                        "provider_response": f"Twilio status={data.get('status', 'queued')} (carrier delivery not yet confirmed)",
                        "error_message": None,
                    }
                last_err = f"Twilio HTTP {resp.status_code}"
                if 400 <= resp.status_code < 500 and resp.status_code != 429:
                    break  # Permanent 4xx failure
            except Exception as exc:
                last_err = str(exc)
            logger.warning(f"SMS attempt {attempt} failed for {mask_phone(norm_phone)}: {last_err}")
            if attempt < max_retries:
                time.sleep(0.15 * (2 ** (attempt - 1)))

        return {
            "delivery_status": "FAILED",
            "attempt_count": max_retries,
            "provider_message_id": None,
            "provider_response": "SMS_PROVIDER_ERROR",
            "error_message": last_err,
        }


sms_notification_service = SMSNotificationService()
