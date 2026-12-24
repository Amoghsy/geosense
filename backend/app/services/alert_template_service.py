import os
from typing import Dict, Any, Tuple, Optional

SUPPORTED_LANGUAGES = ("en", "as", "kha", "grt", "mni", "lus", "ne", "hi", "kn")
DEFAULT_LANGUAGE = os.getenv("DEFAULT_ALERT_LANGUAGE", "en").strip().lower() or "en"
REGIONAL_LANGUAGE = os.getenv("DEFAULT_REGIONAL_LANGUAGE", "kn").strip().lower() or "kn"

TEMPLATES: Dict[str, Dict[str, Any]] = {
    "en": {
        "language_name": "English",
        "translation_verified": True,
        "severity_labels": {
            "INFORMATION": "INFORMATION",
            "ADVISORY": "ADVISORY",
            "WARNING": "WARNING",
            "CRITICAL": "CRITICAL",
        },
        "subject_prefix": "GeoSense",
        "labels": {
            "severity": "Severity",
            "location": "Location",
            "issued": "Issued",
            "expires": "Expires",
            "source": "Source",
            "official": "Official Approved Warning",
            "draft": "Unverified / Pending Review",
        },
        "role_notes": {
            "CITIZEN": "Public Safety Advisory: Follow official NDMA/SDMA instructions and avoid unstable slopes.",
            "FIELD_OFFICER": "Field Officer Action: Review assigned corridor, verify conditions on site, and acknowledge in GeoSense.",
            "AUTHORITY": "Authority Briefing: Review delivery logs and coordinate district response resources as required.",
        },
    },
    "hi": {
        "language_name": "Hindi",
        "translation_verified": False,
        "severity_labels": {
            "INFORMATION": "सूचना (INFORMATION)",
            "ADVISORY": "परामर्श (ADVISORY)",
            "WARNING": "चेतावनी (WARNING)",
            "CRITICAL": "गंभीर चेतावनी (CRITICAL)",
        },
        "subject_prefix": "जियोसेंस (GeoSense)",
        "labels": {
            "severity": "गंभीरता",
            "location": "स्थान",
            "issued": "जारी समय",
            "expires": "समाप्ति समय",
            "source": "स्रोत",
            "official": "आधिकारिक स्वीकृत चेतावनी",
            "draft": "समीक्षाधीन (असत्यापित)",
        },
        "role_notes": {
            "CITIZEN": "जन सुरक्षा सलाह: आधिकारिक NDMA/SDMA निर्देशों का पालन करें और अस्थिर ढलानों से दूर रहें।",
            "FIELD_OFFICER": "फील्ड अधिकारी निर्देश: आवंटित क्षेत्र का निरीक्षण करें, स्थिति सत्यापित करें और GeoSense में पुष्टि करें।",
            "AUTHORITY": "प्राधिकरण ब्रीफिंग: डिलीवरी लॉग की समीक्षा करें और जिला संसाधनों का समन्वय करें।",
        },
    },
    "kn": {
        "language_name": "Kannada",
        "translation_verified": False,
        "severity_labels": {
            "INFORMATION": "ಮಾಹಿತಿ (INFORMATION)",
            "ADVISORY": "ಸಲಹೆ (ADVISORY)",
            "WARNING": "ಎಚ್ಚರಿಕೆ (WARNING)",
            "CRITICAL": "ಗಂಭೀರ ಎಚ್ಚರಿಕೆ (CRITICAL)",
        },
        "subject_prefix": "ಜಿಯೋಸೆನ್ಸ್ (GeoSense)",
        "labels": {
            "severity": "ತೀವ್ರತೆ",
            "location": "ಸ್ಥಳ",
            "issued": "ಬಿಡುಗಡೆ ಸಮಯ",
            "expires": "ಮುಕ್ತಾಯ ಸಮಯ",
            "source": "ಮೂಲ",
            "official": "ಅಧಿಕೃತ ಅನುಮೋದಿತ ಎಚ್ಚರಿಕೆ",
            "draft": "ಪರಿಶೀಲನೆಯಲ್ಲಿದೆ (ಅಧಿಕೃತವಲ್ಲ)",
        },
        "role_notes": {
            "CITIZEN": "ಸಾರ್ವಜನಿಕ ಸುರಕ್ಷತಾ ಸಲಹೆ: ಅಧಿಕೃತ NDMA/SDMA ಸೂಚನೆಗಳನ್ನು ಪಾಲಿಸಿ ಮತ್ತು ಅಸ್ಥಿರ ಇಳಿಜಾರುಗಳಿಂದ ದೂರವಿರಿ.",
            "FIELD_OFFICER": "ಕ್ಷೇತ್ರ ಅಧಿಕಾರಿ ಸೂಚನೆ: ನಿಯೋಜಿತ ಪ್ರದೇಶವನ್ನು ಪರಿಶೀಲಿಸಿ, ಪರಿಸ್ಥಿತಿಯನ್ನು ದೃಢೀಕರಿಸಿ ಮತ್ತು GeoSense ನಲ್ಲಿ ನಮೂದಿಸಿ.",
            "AUTHORITY": "ಪ್ರಾಧಿಕಾರದ ವರದಿ: ವಿತರಣಾ ಲಾಗ್‌ಗಳನ್ನು ಪರಿಶೀಲಿಸಿ ಮತ್ತು ಜಿಲ್ಲಾ ಸಂಪನ್ಮೂಲಗಳನ್ನು ಸಂಯೋಜಿಸಿ.",
        },
    },
}


class AlertTemplateService:
    """
    Separates multilingual alert template rendering from channel delivery logic.
    Supports English (en), Hindi (hi), and configurable regional language (default Kannada: kn),
    with deterministic fallback to English when a translation or language code is missing.
    """

    def resolve_language(self, preferred_language: Optional[str] = None) -> Tuple[str, bool]:
        lang = (preferred_language or DEFAULT_LANGUAGE).strip().lower()
        if lang in TEMPLATES:
            return lang, False
        return "en", True  # Fallback used

    def render(
        self,
        alert: Dict[str, Any],
        recipient_role: str = "CITIZEN",
        language: Optional[str] = None,
    ) -> Dict[str, Any]:
        eff_lang, fallback_used = self.resolve_language(language)
        tpl = TEMPLATES[eff_lang]
        en_tpl = TEMPLATES["en"]

        sev = str(alert.get("severity") or "ADVISORY").upper()
        sev_label = tpl["severity_labels"].get(sev) or en_tpl["severity_labels"].get(sev, sev)
        title = alert.get("title") or "GeoSense Alert"
        loc = alert.get("location_name") or alert.get("location_id") or "North Eastern India"
        state = alert.get("state") or "N/A"
        district = alert.get("district") or "N/A"
        desc = alert.get("description") or ""
        issued = alert.get("published_at") or alert.get("created_at") or "N/A"
        expiry = alert.get("expiry_at") or "Not specified"
        source = alert.get("source") or "GeoSense Early-Warning System"
        is_official = bool(alert.get("is_official_public_warning")) and alert.get("approval_status") == "PUBLISHED"

        role_u = (recipient_role or "CITIZEN").upper()
        role_note = tpl["role_notes"].get(role_u) or en_tpl["role_notes"].get("CITIZEN", "")
        labels = tpl["labels"]
        status_banner = labels["official"] if is_official else labels["draft"]

        subject = f"[{tpl['subject_prefix']} {sev_label}] {title} — {loc}"
        text_body = (
            f"{subject}\n"
            f"[{status_banner}]\n\n"
            f"{labels['severity']}: {sev_label}\n"
            f"{labels['location']}: {loc} ({district}, {state})\n"
            f"{labels['issued']}: {issued}\n"
            f"{labels['expires']}: {expiry}\n"
            f"{labels['source']}: {source}\n\n"
            f"{desc}\n\n"
            f"{role_note}\n"
            "View full details in the GeoSense application."
        )
        html_body = (
            f"<div style='font-family:Arial,sans-serif;max-width:600px;margin:auto;border:1px solid #cbd5e1;border-radius:8px;padding:16px;'>"
            f"<div style='font-size:12px;font-weight:bold;color:#0f766e;margin-bottom:6px;'>{status_banner}</div>"
            f"<h2 style='color:#0f172a;margin-top:0;'>{tpl['subject_prefix']} {sev_label}: {title}</h2>"
            f"<p><strong>{labels['location']}:</strong> {loc} ({district}, {state})<br>"
            f"<strong>{labels['issued']}:</strong> {issued}<br><strong>{labels['expires']}:</strong> {expiry}<br>"
            f"<strong>{labels['source']}:</strong> {source}</p>"
            f"<p style='background:#f8fafc;padding:12px;border-radius:6px;'>{desc}</p>"
            f"<p style='color:#334155;font-size:13px;'>{role_note}</p>"
            f"</div>"
        )
        sms_body = f"[{tpl['subject_prefix']} {sev_label}] {loc}: {title}. {role_note}"[:300]

        return {
            "language": eff_lang,
            "fallback_used": fallback_used,
            "translation_verified": tpl["translation_verified"],
            "subject": subject,
            "text_body": text_body,
            "html_body": html_body,
            "sms_body": sms_body,
            "push_title": f"[{sev_label}] {title}",
            "push_body": f"{loc}: {desc}"[:180],
        }


alert_template_service = AlertTemplateService()
