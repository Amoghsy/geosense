from typing import Optional
from fastapi import APIRouter, Header, HTTPException, Query, status

from app.schemas.agent_schema import (
    AgentHealthResponse,
    AgentCreateSessionRequest,
    AgentSessionResponse,
    AgentChatRequest,
    AgentChatResponse,
    SituationReportRequest,
    UserRole,
)
from app.agent.orchestrator import agent_orchestrator
from app.agent.tools import situation_report_tool
from app.db.database import get_agent_session
from app.services.auth_service import decode_access_token

router = APIRouter(prefix="/agent", tags=["Phase 6 — AI Decision-Support Agent"])


def _resolve_verified_identity(
    authorization: Optional[str],
    client_role: str,
    client_user_id: Optional[str],
) -> tuple[str, Optional[str]]:
    """
    When a Bearer JWT is provided, derive role and user_id strictly from the verified token
    so a client cannot escalate privileges via request parameters.
    """
    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()
        payload = decode_access_token(token)
        jwt_role = str(payload.get("role", "CITIZEN")).lower()
        if jwt_role == "admin":
            jwt_role = "authority"
        if jwt_role not in {"citizen", "field_officer", "authority"}:
            jwt_role = "citizen"
        if client_role and client_role != jwt_role:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Role escalation denied: authenticated role is '{jwt_role}', not '{client_role}'.",
            )
        return jwt_role, payload.get("sub")
    return client_role, client_user_id


@router.get("/health", response_model=AgentHealthResponse, summary="Agent & Tool Health Check")
async def agent_health():
    return AgentHealthResponse(**agent_orchestrator.get_health_info())


@router.post("/sessions", response_model=AgentSessionResponse, summary="Create New Agent Session")
async def create_session(
    req: AgentCreateSessionRequest,
    authorization: Optional[str] = Header(None),
):
    eff_role, eff_uid = _resolve_verified_identity(authorization, req.role, req.user_id)
    ctx = req.location_context.model_dump(exclude_none=True) if req.location_context else {}
    sess = agent_orchestrator.start_session(
        role=eff_role, user_id=eff_uid, location_context=ctx
    )
    return AgentSessionResponse(**sess)


@router.get("/sessions/{session_id}", response_model=AgentSessionResponse, summary="Retrieve Authorized Session History")
async def get_session_history(
    session_id: str,
    role: UserRole = Query("citizen"),
    user_id: Optional[str] = Query(None),
    authorization: Optional[str] = Header(None),
):
    eff_role, eff_uid = _resolve_verified_identity(authorization, role, user_id)
    sess = get_agent_session(session_id)
    if not sess:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail=f"Session '{session_id}' not found.",
        )
    if sess["user_role"] != eff_role:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Role mismatch for requested session.",
        )
    if sess.get("user_id") and eff_uid != sess["user_id"]:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Unauthorized access to another user's session.",
        )
    return AgentSessionResponse(
        session_id=sess["session_id"],
        role=sess["user_role"],
        user_id=sess.get("user_id"),
        location_context=sess.get("location_context", {}),
        messages=sess.get("messages", []),
        created_at=sess["created_at"],
        updated_at=sess["updated_at"],
    )


@router.post("/chat", response_model=AgentChatResponse, summary="Chat with GeoSense Decision-Support Agent")
async def chat_with_agent(
    req: AgentChatRequest,
    authorization: Optional[str] = Header(None),
):
    eff_role, eff_uid = _resolve_verified_identity(authorization, req.role, req.user_id)
    ctx = req.location_context.model_dump(exclude_none=True) if req.location_context else {}
    if req.preferred_language and "preferred_language" not in ctx:
        ctx["preferred_language"] = req.preferred_language
    try:
        res = await agent_orchestrator.chat(
            message=req.message,
            session_id=req.session_id,
            role=eff_role,
            user_id=eff_uid,
            location_context=ctx,
        )
        return AgentChatResponse(**res)
    except KeyError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc))
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))


@router.post("/situation-report", summary="Generate Authorized District Situation Report")
async def generate_situation_report(
    req: SituationReportRequest,
    authorization: Optional[str] = Header(None),
):
    eff_role, _ = _resolve_verified_identity(authorization, req.role, None)
    if eff_role == "citizen":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Situation reports are restricted to Field Officers and Authorities.",
        )
    return await situation_report_tool(
        region_id=req.region_id,
        latitude=req.latitude,
        longitude=req.longitude,
        role=eff_role,
    )
