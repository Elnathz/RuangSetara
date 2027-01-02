"""Internal Range-capable Studio source media streamer (TDD §12.1, §12.3).

Protected by X-Internal-Token so the authorized Next.js server route
(/api/v1/studio/assets/[id]/media) can stream private MP4/MP3/WAV playback
from the AI service's private media volume without exposing MEDIA_ROOT publicly.
"""

from __future__ import annotations

import hmac
import os
from collections.abc import Iterator
from pathlib import Path

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Response
from fastapi.responses import StreamingResponse

from studio.audio import StudioMediaError
from studio.worker import resolve_media_path

CHUNK_SIZE = 65_536

CONTENT_TYPES: dict[str, str] = {
    ".mp4": "video/mp4",
    ".mp3": "audio/mpeg",
    ".wav": "audio/wav",
}

router = APIRouter()


def require_internal_token(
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
    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=401,
            detail={"code": "AUTH_REQUIRED", "message": "Token internal tidak valid."},
        )


def parse_byte_range(range_header: str, file_size: int) -> tuple[int, int] | None:
    """Parse a single RFC 9110 byte-range spec into inclusive (start, end) offsets."""
    if file_size <= 0:
        return None
    raw = range_header.strip()
    if not raw.lower().startswith("bytes="):
        return None
    spec = raw[6:].strip()
    if not spec or "," in spec or "-" not in spec:
        return None

    start_str, end_str = spec.split("-", 1)
    start_str = start_str.strip()
    end_str = end_str.strip()

    if not start_str and not end_str:
        return None

    if not start_str:
        # Suffix-byte-range: bytes=-N
        if not end_str.isdigit():
            return None
        suffix = int(end_str)
        if suffix <= 0:
            return None
        start = max(0, file_size - suffix)
        return start, file_size - 1

    if not start_str.isdigit():
        return None
    start = int(start_str)
    if start >= file_size:
        return None

    if not end_str:
        return start, file_size - 1

    if not end_str.isdigit():
        return None
    end = int(end_str)
    if end < start:
        return None
    return start, min(end, file_size - 1)


def _iter_file_range(path: Path, start: int, length: int) -> Iterator[bytes]:
    remaining = length
    with path.open("rb") as handle:
        handle.seek(start)
        while remaining > 0:
            chunk = handle.read(min(CHUNK_SIZE, remaining))
            if not chunk:
                break
            remaining -= len(chunk)
            yield chunk


def _resolve_stream_target(source_key: str) -> tuple[Path, int, str]:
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

    try:
        target = resolve_media_path(media_root, source_key)
    except StudioMediaError as exc:
        raise HTTPException(
            status_code=400,
            detail={"code": "INVALID_INPUT", "message": exc.message},
        ) from exc

    content_type = CONTENT_TYPES.get(target.suffix.lower())
    if content_type is None:
        raise HTTPException(
            status_code=415,
            detail={
                "code": "UNSUPPORTED_MEDIA",
                "message": "Format media tidak didukung untuk pemutaran.",
            },
        )

    try:
        if not target.is_file():
            raise HTTPException(
                status_code=404,
                detail={
                    "code": "RESOURCE_NOT_FOUND",
                    "message": "Berkas media Studio tidak ditemukan.",
                },
            )
        file_size = target.stat().st_size
    except HTTPException:
        raise
    except PermissionError as exc:
        raise HTTPException(
            status_code=503,
            detail={
                "code": "PROVIDER_UNAVAILABLE",
                "message": "Volume penyimpanan media gagal dibaca.",
            },
        ) from exc
    except OSError as exc:
        raise HTTPException(
            status_code=404,
            detail={
                "code": "RESOURCE_NOT_FOUND",
                "message": "Berkas media Studio tidak ditemukan.",
            },
        ) from exc

    if file_size <= 0:
        raise HTTPException(
            status_code=404,
            detail={
                "code": "RESOURCE_NOT_FOUND",
                "message": "Berkas media Studio kosong atau tidak valid.",
            },
        )

    return target, file_size, content_type


def _base_headers(content_length: int) -> dict[str, str]:
    return {
        "Accept-Ranges": "bytes",
        "Cache-Control": "private, no-store",
        "Content-Disposition": "inline",
        "Content-Length": str(content_length),
        "X-Content-Type-Options": "nosniff",
    }


@router.head(
    "/internal/v1/studio/sources/stream",
    dependencies=[Depends(require_internal_token)],
)
def head_studio_source(
    source_key: str = Query(..., min_length=1, max_length=512),
) -> Response:
    _, file_size, content_type = _resolve_stream_target(source_key)
    return Response(
        status_code=200,
        media_type=content_type,
        headers=_base_headers(file_size),
    )


@router.get(
    "/internal/v1/studio/sources/stream",
    dependencies=[Depends(require_internal_token)],
)
def stream_studio_source(
    source_key: str = Query(..., min_length=1, max_length=512),
    range_header: str | None = Header(default=None, alias="Range"),
) -> Response:
    target, file_size, content_type = _resolve_stream_target(source_key)

    if range_header is None or not range_header.strip():
        return StreamingResponse(
            _iter_file_range(target, 0, file_size),
            status_code=200,
            media_type=content_type,
            headers=_base_headers(file_size),
        )

    parsed = parse_byte_range(range_header, file_size)
    if parsed is None:
        return Response(
            status_code=416,
            headers={
                "Accept-Ranges": "bytes",
                "Cache-Control": "private, no-store",
                "Content-Range": f"bytes */{file_size}",
                "X-Content-Type-Options": "nosniff",
            },
        )

    start, end = parsed
    length = end - start + 1
    headers = _base_headers(length)
    headers["Content-Range"] = f"bytes {start}-{end}/{file_size}"

    return StreamingResponse(
        _iter_file_range(target, start, length),
        status_code=206,
        media_type=content_type,
        headers=headers,
    )
