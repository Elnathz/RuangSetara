from __future__ import annotations

import hmac
import os
from contextlib import asynccontextmanager
from typing import Literal
from uuid import UUID

from fastapi import Depends, FastAPI, Header, HTTPException, Query
from pydantic import BaseModel, Field

from app.live_manager import LiveBotManager, SessionConflictError

live_manager = LiveBotManager()


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    try:
        yield
    finally:
        await live_manager.shutdown()


app = FastAPI(
    title="RuangSetara AI",
    version="0.1.0",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=_lifespan,
)


def _require_internal_token(
    x_internal_token: str | None = Header(default=None, alias="X-Internal-Token"),
) -> None:
    expected = os.getenv("INTERNAL_API_TOKEN", "").strip()
    if not expected:
        raise HTTPException(
            status_code=503,
            detail={"code": "PROVIDER_UNAVAILABLE", "message": "INTERNAL_API_TOKEN belum dikonfigurasi."},
        )
    provided = (x_internal_token or "").strip()
    if not provided or not hmac.compare_digest(
        provided.encode("utf-8"), expected.encode("utf-8")
    ):
        raise HTTPException(
            status_code=401,
            detail={"code": "AUTH_REQUIRED", "message": "Token internal tidak valid."},
        )


class StartLiveSessionRequest(BaseModel):
    room_id: UUID
    room_epoch: int = Field(ge=1)
    livekit_url: str = Field(min_length=5, max_length=512)
    bot_token: str = Field(min_length=10, max_length=4096)
    participants: list[UUID] = Field(default_factory=list, max_length=10)
    context_id: Literal["general", "ipa_wujud", "math_bangun_datar", "pti_basic", "db_basic"] = "general"
    attempt_id: str | None = Field(default=None, max_length=128)
    provider_room: str | None = Field(default=None, max_length=256)


class SetSpeakerFloorRequest(BaseModel):
    room_epoch: int = Field(ge=1)
    speaker_id: UUID | None = None
    participants: list[UUID] | None = Field(default=None, max_length=10)


@app.get("/healthz")
def healthz() -> dict[str, str]:
    """Liveness only. Does not claim that any model is loaded."""
    return {"status": "ok", "service": "ai"}


@app.post("/internal/v1/live/sessions", dependencies=[Depends(_require_internal_token)])
async def start_live_session(payload: StartLiveSessionRequest) -> dict[str, object]:
    try:
        data = await live_manager.start_session(
            room_id=payload.room_id,
            room_epoch=payload.room_epoch,
            livekit_url=payload.livekit_url,
            bot_token=payload.bot_token,
            participants=payload.participants,
            context_id=payload.context_id,
            attempt_id=payload.attempt_id,
            provider_room=payload.provider_room,
        )
        return {"data": data}
    except SessionConflictError as exc:
        raise HTTPException(
            status_code=409,
            detail={"code": "CONFLICT", "message": str(exc)},
        ) from exc
    except ValueError as exc:
        raise HTTPException(
            status_code=400,
            detail={"code": "INVALID_INPUT", "message": str(exc)},
        ) from exc
    except RuntimeError as exc:
        raise HTTPException(
            status_code=503,
            detail={"code": "PROVIDER_UNAVAILABLE", "message": str(exc)},
        ) from exc


@app.post(
    "/internal/v1/live/sessions/{room_id}/speaker",
    dependencies=[Depends(_require_internal_token)],
)
async def set_live_speaker(
    room_id: UUID,
    payload: SetSpeakerFloorRequest,
) -> dict[str, object]:
    data = await live_manager.set_speaker_floor(
        room_id=room_id,
        room_epoch=payload.room_epoch,
        speaker_id=payload.speaker_id,
        participants=payload.participants,
    )
    return {"data": data}


@app.delete(
    "/internal/v1/live/sessions/{room_id}",
    dependencies=[Depends(_require_internal_token)],
)
async def stop_live_session(
    room_id: UUID,
    room_epoch: int | None = Query(default=None, ge=1),
    attempt_id: str | None = Query(default=None, max_length=128),
) -> dict[str, object]:
    data = await live_manager.stop_session(
        room_id=room_id,
        room_epoch=room_epoch,
        attempt_id=attempt_id,
    )
    return {"data": data}


@app.get(
    "/internal/v1/live/sessions/{room_id}",
    dependencies=[Depends(_require_internal_token)],
)
async def get_live_session_status(room_id: UUID) -> dict[str, object]:
    data = await live_manager.get_status(room_id=room_id)
    return {"data": data}
