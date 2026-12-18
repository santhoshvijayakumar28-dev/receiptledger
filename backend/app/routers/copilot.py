from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession
from app.db.postgres import get_db
from app.schemas.copilot import CopilotAskRequest, CopilotAskResponse
from app.services.copilot_service import ask_copilot

router = APIRouter(prefix="/api/copilot", tags=["Copilot"])


@router.post("/ask", response_model=CopilotAskResponse)
async def query_copilot(
    payload: CopilotAskRequest,
    db: AsyncSession = Depends(get_db),
) -> CopilotAskResponse:
    try:
        return await ask_copilot(db, payload.question)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail=f"Copilot query failed: {exc}",
        ) from exc
