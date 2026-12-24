from typing import Optional, List, Dict, Any, Literal
from pydantic import BaseModel, Field

AlertType = Literal[
    "RISK_ESCALATION",
    "HEAVY_RAINFALL",
    "LANDSLIDE_DETECTION",
    "VERIFIED_INCIDENT",
    "HOTSPOT_WARNING",
    "OFFICIAL_ADVISORY",
]
AlertSeverity = Literal["INFORMATION", "ADVISORY", "WARNING", "CRITICAL"]
ApprovalStatus = Literal[
    "GENERATED", "PENDING_REVIEW", "APPROVED", "REJECTED", "PUBLISHED", "EXPIRED", "CANCELLED"
]


class AlertGenerateRequest(BaseModel):
    assessment_id: Optional[str] = None
    incident_id: Optional[str] = None
    location_id: Optional[str] = None
    state: Optional[str] = None


class ManualAlertCreateRequest(BaseModel):
    title: str = Field(..., min_length=3, max_length=160)
    message: str = Field(..., min_length=5, max_length=1000)
    severity: AlertSeverity = "WARNING"
    alert_type: AlertType = "OFFICIAL_ADVISORY"
    location_name: str = Field(..., min_length=2, max_length=120)
    state: str = Field(..., min_length=2, max_length=80)
    district: Optional[str] = None
    latitude: Optional[float] = Field(None, ge=-90.0, le=90.0)
    longitude: Optional[float] = Field(None, ge=-180.0, le=180.0)
    expiry_hours: Optional[int] = Field(24, ge=1, le=720)
    publish_immediately: bool = False


class AlertDecisionRequest(BaseModel):
    admin_notes: Optional[str] = None
    expiry_hours: Optional[int] = Field(24, ge=1, le=720)


class DeviceRegisterRequest(BaseModel):
    fcm_token: str = Field(..., min_length=10, max_length=512)
    platform: Literal["android", "ios", "web"] = "android"


class NotificationPreferenceRequest(BaseModel):
    email_enabled: Optional[bool] = None
    push_enabled: Optional[bool] = None
    sms_enabled: Optional[bool] = None
    preferred_language: Optional[str] = Field(None, max_length=10)
    preferred_state: Optional[str] = None
    preferred_district: Optional[str] = None
    latitude: Optional[float] = Field(None, ge=-90.0, le=90.0)
    longitude: Optional[float] = Field(None, ge=-180.0, le=180.0)
