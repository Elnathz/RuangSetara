from __future__ import annotations

import hmac
import os
from pathlib import Path

from fastapi import Depends, FastAPI, Header, HTTPException, Query

app = FastAPI(
    title="RuangSetara AI",
    version="0.1.0",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
)


def _require_internal_token(
    x_internal_token: str | None = Header(default=None, alias="X-Internal-Token"),
) -> None:
    expected = os.getenv("INTERNAL_API_TOKEN", "").strip()
    if not expected:
        raise HTTPException(
            status_code=503,
            detail={
                "code": "PROVIDER_UNAVAILABLE",
                "message": "INTERNAL_API_TOKEN belum dikonfigurasi.",
            },
        )
    provided = (x_internal_token or "").strip()
    if not provided or not hmac.compare_digest(
        provided.encode("utf-8"), expected.encode("utf-8")
    ):
        raise HTTPException(
            status_code=401,
            detail={"code": "AUTH_REQUIRED", "message": "Token internal tidak valid."},
        )


@app.get("/healthz")
def healthz() -> dict[str, str]:
    """Liveness only. Does not claim that any model is loaded."""
    return {"status": "ok", "service": "ai"}


@app.get(
    "/internal/v1/studio/sources/verify",
    dependencies=[Depends(_require_internal_token)],
)
def verify_studio_source(
    source_key: str = Query(..., min_length=1, max_length=512),
) -> dict[str, object]:
    """Verify whether a private Studio source file exists on the AI media volume."""
    key = source_key.strip()
    if not key or "\x00" in key or key.startswith("/") or key.startswith("\\"):
        return {"data": {"exists": False, "reason": "invalid_source_key"}}

    media_root_raw = os.getenv("MEDIA_ROOT", "/data/media").strip() or "/data/media"
    media_root = Path(media_root_raw).resolve(strict=False)
    if not media_root.is_dir():
        raise HTTPException(
            status_code=503,
            detail={
                "code": "PROVIDER_UNAVAILABLE",
                "message": "Volume penyimpanan media tidak tersedia.",
            },
        )

    candidate = (media_root / key).resolve(strict=False)
    try:
        candidate.relative_to(media_root)
    except ValueError:
        return {"data": {"exists": False, "reason": "path_traversal"}}

    if candidate == media_root:
        return {"data": {"exists": False, "reason": "invalid_source_key"}}

    try:
        if not candidate.is_file():
            return {"data": {"exists": False, "reason": "source_missing"}}
        size = candidate.stat().st_size
        if size <= 0:
            return {"data": {"exists": False, "reason": "not_a_file"}}
        return {"data": {"exists": True, "size": size}}
    except PermissionError as exc:
        raise HTTPException(
            status_code=503,
            detail={
                "code": "PROVIDER_UNAVAILABLE",
                "message": "Volume penyimpanan media gagal dibaca.",
            },
        ) from exc
    except OSError:
        return {"data": {"exists": False, "reason": "source_missing"}}
