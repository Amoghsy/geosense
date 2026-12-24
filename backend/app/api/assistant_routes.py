import json
import re
import uuid
from datetime import datetime, timezone
from typing import Optional, List, Literal

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field

from app.db.database import get_db_connection, ensure_assistant_schema
from app.services.auth_service import require_roles, log_audit_event

router = APIRouter(prefix="/assistant", tags=["Citizen Emergency Assistant"])

KNOWLEDGE_PACK_VERSION = "1.0.0"

SEED_KNOWLEDGE_ENTRIES = [
    {
        "entry_id": "kp_en_active_landslide_v1",
        "version": KNOWLEDGE_PACK_VERSION,
        "language": "en",
        "intent": "ACTIVE_LANDSLIDE",
        "title": "Active Landslide Nearby — Immediate Safety Actions",
        "steps": [
            "Move immediately away from steep slopes, valleys, stream channels, and debris flow paths to stable high ground.",
            "Do not cross flowing mud, flooded roads, or cracked bridges.",
            "Alert nearby family members and neighbors if it is safe to do so.",
            "Call 112 (National Emergency) or 1070 (SDMA) when safe and follow official evacuation orders.",
        ],
        "source": "NDMA / SDMA Landslide Safety Guidelines",
        "reviewed_by": "GeoSense Disaster Management Review Board",
        "review_date": "2026-12-01",
    },
    {
        "entry_id": "kp_en_trapped_injured_v1",
        "version": KNOWLEDGE_PACK_VERSION,
        "language": "en",
        "intent": "TRAPPED_INJURED",
        "title": "Trapped or Injured — Survival Steps",
        "steps": [
            "Protect your head and chest, curl into a ball if debris is still moving, and cover your mouth/nose from dust.",
            "Conserve phone battery (lower brightness, enable battery saver) and call 112 or 108 if signal is available.",
            "Tap on pipes, metal, or rocks in intervals rather than shouting continuously to help rescuers locate you.",
            "Do not light matches or candles due to possible gas leaks or damaged electrical lines.",
        ],
        "source": "NDMA Search & Rescue Advisory",
        "reviewed_by": "GeoSense Disaster Management Review Board",
        "review_date": "2026-12-01",
    },
    {
        "entry_id": "kp_hi_active_landslide_v1",
        "version": KNOWLEDGE_PACK_VERSION,
        "language": "hi",
        "intent": "ACTIVE_LANDSLIDE",
        "title": "आसपास भूस्खलन — तत्काल सुरक्षा कदम",
        "steps": [
            "तुरंत खड़ी ढलानों, नालों और मलबे के रास्ते से दूर सुरक्षित ऊँची और स्थिर जगह पर जाएँ।",
            "बहते कीचड़, जलमग्न सड़कों या टूटे पुलों को पार न करें।",
            "सुरक्षित होने पर परिवार और पड़ोसियों को सतर्क करें।",
            "112 (आपातकालीन) या 1070 (SDMA) पर कॉल करें और आधिकारिक निकासी निर्देशों का पालन करें।",
        ],
        "source": "NDMA / SDMA Landslide Safety Guidelines",
        "reviewed_by": "GeoSense Disaster Management Review Board",
        "review_date": "2026-12-01",
    },
    {
        "entry_id": "kp_kn_active_landslide_v1",
        "version": KNOWLEDGE_PACK_VERSION,
        "language": "kn",
        "intent": "ACTIVE_LANDSLIDE",
        "title": "ಹತ್ತಿರದಲ್ಲಿ ಭೂಕುಸಿತ — ತಕ್ಷಣದ ಸುರಕ್ಷತಾ ಕ್ರಮಗಳು",
        "steps": [
            "ತಕ್ಷಣವೇ ಕಡಿದಾದ ಇಳಿಜಾರುಗಳು, ಹಳ್ಳಗಳು ಮತ್ತು ಮಣ್ಣು ಕುಸಿತದ ದಾರಿಯಿಂದ ದೂರ ಸುರಕ್ಷಿತ ಎತ್ತರದ ಸ್ಥಳಕ್ಕೆ ತೆರಳಿ.",
            "ಹರಿಯುವ ಕೆಸರು, ಜಲಾವೃತ ರಸ್ತೆಗಳು ಅಥವಾ ಬಿರುಕು ಬಿಟ್ಟ ಸೇತುವೆಗಳನ್ನು ದಾಟಬೇಡಿ.",
            "ಸುರಕ್ಷಿತವಾಗಿದ್ದರೆ ಕುಟುಂಬದವರು ಮತ್ತು ನೆರೆಹೊರೆಯವರಿಗೆ ಎಚ್ಚರಿಕೆ ನೀಡಿ.",
            "ಸಾಧ್ಯವಾದಾಗ 112 ಅಥವಾ 1070 ಗೆ ಕರೆ ಮಾಡಿ ಮತ್ತು ಅಧಿಕೃತ ಸ್ಥಳಾಂತರ ಆದೇಶಗಳನ್ನು ಪಾಲಿಸಿ.",
        ],
        "source": "NDMA / SDMA Landslide Safety Guidelines",
        "reviewed_by": "GeoSense Disaster Management Review Board",
        "review_date": "2026-12-01",
    },
]


def _seed_knowledge_pack_if_empty() -> None:
    ensure_assistant_schema()
    conn = get_db_connection()
    try:
        cnt = conn.execute("SELECT COUNT(*) AS c FROM assistant_knowledge_entries").fetchone()["c"]
        if cnt == 0:
            now_iso = datetime.now(timezone.utc).isoformat()
            for e in SEED_KNOWLEDGE_ENTRIES:
                conn.execute(
                    """
                    INSERT OR IGNORE INTO assistant_knowledge_entries (
                        entry_id, version, language, intent, title, steps_json,
                        source, reviewed_by, review_date, is_approved, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
                    """,
                    (
                        e["entry_id"],
                        e["version"],
                        e["language"],
                        e["intent"],
                        e["title"],
                        json.dumps(e["steps"], ensure_ascii=False),
                        e["source"],
                        e["reviewed_by"],
                        e["review_date"],
                        now_iso,
                    ),
                )
            conn.commit()
    finally:
        conn.close()


def _sanitize_text_for_analytics(text: Optional[str]) -> Optional[str]:
    """Strip emails, phone numbers, and exact coordinates before storing feedback analytics."""
    if not text:
        return None
    s = re.sub(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", "[email]", text)
    s = re.sub(r"\+?\d[\d\s\-]{7,}\d", "[phone]", s)
    s = re.sub(r"-?\d{1,3}\.\d{3,}\s*,\s*-?\d{1,3}\.\d{3,}", "[coords]", s)
    return s.strip()[:300]


class AssistantFeedbackRequest(BaseModel):
    rating: Literal["helpful", "not_helpful"]
    issue_type: Optional[
        Literal["none", "incorrect_translation", "missing_resource", "unsafe_response", "unanswered", "other"]
    ] = "none"
    language: str = Field("en", max_length=12)
    intent: Optional[str] = Field(None, max_length=64)
    query_text: Optional[str] = Field(None, max_length=500)
    notes: Optional[str] = Field(None, max_length=500)
    offline_mode: bool = False


class KnowledgeEntryCreateRequest(BaseModel):
    language: str = Field(..., min_length=2, max_length=12)
    intent: str = Field(..., min_length=2, max_length=64)
    title: str = Field(..., min_length=3, max_length=200)
    steps: List[str] = Field(..., min_length=1)
    source: str = Field(..., min_length=3, max_length=200)
    version: str = Field("1.0.1", max_length=20)
    review_date: Optional[str] = None


class FeedbackReviewRequest(BaseModel):
    review_status: Literal["REVIEWED", "RESOLVED", "DISMISSED"]


@router.get("/knowledge-pack", summary="Get Reviewed Versioned Citizen Emergency Knowledge Pack")
async def get_knowledge_pack(language: Optional[str] = Query(None)):
    _seed_knowledge_pack_if_empty()
    conn = get_db_connection()
    try:
        if language:
            rows = conn.execute(
                """
                SELECT * FROM assistant_knowledge_entries
                WHERE is_approved = 1 AND LOWER(language) = LOWER(?)
                ORDER BY version DESC, intent ASC
                """,
                (language.strip(),),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT * FROM assistant_knowledge_entries
                WHERE is_approved = 1
                ORDER BY version DESC, language ASC, intent ASC
                """
            ).fetchall()

        entries = []
        for r in rows:
            d = dict(r)
            entries.append(
                {
                    "entry_id": d["entry_id"],
                    "version": d["version"],
                    "language": d["language"],
                    "intent": d["intent"],
                    "title": d["title"],
                    "steps": json.loads(d["steps_json"]),
                    "source": d["source"],
                    "reviewed_by": d["reviewed_by"],
                    "review_date": d["review_date"],
                }
            )
        return {
            "pack_version": entries[0]["version"] if entries else KNOWLEDGE_PACK_VERSION,
            "count": len(entries),
            "entries": entries,
        }
    finally:
        conn.close()


@router.post("/feedback", status_code=status.HTTP_201_CREATED, summary="Submit De-Identified Chatbot Feedback")
async def submit_assistant_feedback(req: AssistantFeedbackRequest):
    ensure_assistant_schema()
    fb_id = f"afb_{uuid.uuid4().hex[:12]}"
    now_iso = datetime.now(timezone.utc).isoformat()
    sanitized_q = _sanitize_text_for_analytics(req.query_text)
    sanitized_notes = _sanitize_text_for_analytics(req.notes)

    conn = get_db_connection()
    try:
        conn.execute(
            """
            INSERT INTO assistant_feedback (
                feedback_id, rating, issue_type, language, intent,
                sanitized_query, notes, offline_mode, review_status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'PENDING_REVIEW', ?)
            """,
            (
                fb_id,
                req.rating,
                req.issue_type or "none",
                req.language.strip().lower(),
                req.intent,
                sanitized_q,
                sanitized_notes,
                1 if req.offline_mode else 0,
                now_iso,
            ),
        )
        conn.commit()
    finally:
        conn.close()

    return {
        "success": True,
        "feedback_id": fb_id,
        "review_status": "PENDING_REVIEW",
        "privacy_note": "Feedback stored without PII or exact coordinates; requires human review before updating emergency knowledge.",
    }


@router.get("/admin/feedback", summary="List Citizen Chatbot Feedback Review Queue (Authority/Admin)")
async def list_feedback_queue(
    review_status: Optional[str] = Query(None),
    user: dict = Depends(require_roles("AUTHORITY", "ADMIN")),
):
    ensure_assistant_schema()
    conn = get_db_connection()
    try:
        if review_status:
            rows = conn.execute(
                "SELECT * FROM assistant_feedback WHERE review_status = ? ORDER BY created_at DESC LIMIT 100",
                (review_status.upper(),),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM assistant_feedback ORDER BY created_at DESC LIMIT 100"
            ).fetchall()
        return {"count": len(rows), "feedback": [dict(r) for r in rows]}
    finally:
        conn.close()


@router.patch("/admin/feedback/{feedback_id}", summary="Review Citizen Chatbot Feedback (Authority/Admin)")
async def review_feedback_item(
    feedback_id: str,
    req: FeedbackReviewRequest,
    user: dict = Depends(require_roles("AUTHORITY", "ADMIN")),
):
    ensure_assistant_schema()
    conn = get_db_connection()
    try:
        cur = conn.execute(
            "UPDATE assistant_feedback SET review_status = ?, reviewed_by = ? WHERE feedback_id = ?",
            (req.review_status, user["user_id"], feedback_id),
        )
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Feedback record not found.")
        conn.commit()
    finally:
        conn.close()
    log_audit_event(user["user_id"], user["role"], "REVIEW_ASSISTANT_FEEDBACK", "assistant_feedback", feedback_id, {"status": req.review_status})
    return {"success": True, "feedback_id": feedback_id, "review_status": req.review_status}


@router.post("/admin/knowledge-entries", status_code=status.HTTP_201_CREATED, summary="Publish Reviewed Knowledge Entry (Authority/Admin)")
async def publish_reviewed_knowledge_entry(
    req: KnowledgeEntryCreateRequest,
    user: dict = Depends(require_roles("AUTHORITY", "ADMIN")),
):
    ensure_assistant_schema()
    eid = f"kp_{req.language.lower()}_{req.intent.lower()}_{uuid.uuid4().hex[:6]}"
    now_iso = datetime.now(timezone.utc).isoformat()
    rev_date = req.review_date or datetime.now(timezone.utc).date().isoformat()

    conn = get_db_connection()
    try:
        conn.execute(
            """
            INSERT INTO assistant_knowledge_entries (
                entry_id, version, language, intent, title, steps_json,
                source, reviewed_by, review_date, is_approved, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
            """,
            (
                eid,
                req.version.strip(),
                req.language.strip().lower(),
                req.intent.strip().upper(),
                req.title.strip(),
                json.dumps([s.strip() for s in req.steps if s.strip()], ensure_ascii=False),
                req.source.strip(),
                user.get("full_name") or user["user_id"],
                rev_date,
                now_iso,
            ),
        )
        conn.commit()
    finally:
        conn.close()
    log_audit_event(user["user_id"], user["role"], "PUBLISH_KNOWLEDGE_ENTRY", "assistant_knowledge", eid, {"version": req.version, "language": req.language})
    return {"success": True, "entry_id": eid, "version": req.version, "reviewed_by": user.get("full_name") or user["user_id"]}
