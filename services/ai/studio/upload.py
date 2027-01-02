"""Streaming Studio media upload receiver (PUT /uploads/{asset_id}, Issue #62)."""

from __future__ import annotations

import asyncio
import base64
import hashlib
import hmac
import json
import math
import os
import shutil
import time
import urllib.error
import urllib.request
import wave
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

from fastapi import APIRouter, Header, Request
from fastapi.responses import JSONResponse

MAX_UPLOAD_BYTES = 150_000_000
MAX_DURATION_MS = 600_000
DEFAULT_MIN_FREE_BYTES = 8_000_000_000
ALLOWED_FORMATS = frozenset({"mp4", "mp3", "wav"})
ALLOWED_MP4_MAJOR_BRANDS = frozenset({
    "isom",
    "iso2",
    "iso3",
    "iso4",
    "iso5",
    "iso6",
    "mp41",
    "mp42",
    "avc1",
    "M4V ",
    "M4A ",
    "dash",
    "msnv",
    "f4v ",
})

router = APIRouter()


@dataclass(frozen=True)
class UploadCapability:
    jti: str
    asset_id: str
    owner_id: str
    format: str
    max_bytes: int
    exp_ms: int


@dataclass(frozen=True)
class MediaProbe:
    duration_ms: int
    has_audio: bool


class UploadApiError(Exception):
    def __init__(
        self,
        code: str,
        message: str,
        *,
        status_code: int,
        retryable: bool = False,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.retryable = retryable


def _parse_uuid(raw: str) -> str | None:
    try:
        return str(UUID(raw.strip())).lower()
    except (ValueError, AttributeError, TypeError):
        return None


def _get_signing_key() -> str:
    key = os.getenv("UPLOAD_SIGNING_KEY", "").strip()
    if len(key) < 16:
        raise UploadApiError(
            "PROVIDER_UNAVAILABLE",
            "Layanan unggahan Studio belum dikonfigurasi pada server.",
            status_code=503,
            retryable=True,
        )
    return key


def _get_media_root() -> Path:
    return Path(os.getenv("MEDIA_ROOT", "/data/media")).resolve()


def _get_min_free_bytes() -> int:
    raw = os.getenv("MIN_FREE_BYTES", "").strip()
    if not raw:
        return DEFAULT_MIN_FREE_BYTES
    try:
        value = int(raw)
        return max(0, value)
    except ValueError:
        return DEFAULT_MIN_FREE_BYTES


def _b64url_decode(segment: str) -> bytes:
    padding = "=" * (-len(segment) % 4)
    return base64.urlsafe_b64decode(segment.encode("ascii") + padding.encode("ascii"))


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).decode("ascii").rstrip("=")


def verify_upload_capability_token(
    token: str,
    *,
    now_ms: int | None = None,
) -> UploadCapability | None:
    """Verify HMAC-SHA256 upload capability token signed by Next.js studio-validation.ts."""
    secret = _get_signing_key()
    parts = token.strip().split(".")
    if len(parts) != 2:
        return None
    encoded, provided_sig = parts
    if not encoded or not provided_sig:
        return None

    expected_sig = _b64url_encode(
        hmac.new(secret.encode("utf-8"), encoded.encode("utf-8"), hashlib.sha256).digest()
    )
    if not hmac.compare_digest(provided_sig.encode("utf-8"), expected_sig.encode("utf-8")):
        return None

    try:
        raw = json.loads(_b64url_decode(encoded).decode("utf-8"))
    except Exception:
        return None
    if not isinstance(raw, dict):
        return None

    jti = raw.get("jti")
    asset_id = _parse_uuid(raw.get("asset_id")) if isinstance(raw.get("asset_id"), str) else None
    owner_id = _parse_uuid(raw.get("owner_id")) if isinstance(raw.get("owner_id"), str) else None
    fmt = raw.get("format")
    max_bytes = raw.get("max_bytes")
    exp_ms = raw.get("exp_ms")

    if (
        not isinstance(jti, str)
        or not jti.strip()
        or len(jti.strip()) > 128
        or asset_id is None
        or owner_id is None
        or not isinstance(fmt, str)
        or fmt not in ALLOWED_FORMATS
        or type(max_bytes) is not int
        or max_bytes < 1
        or max_bytes > MAX_UPLOAD_BYTES
        or not isinstance(exp_ms, (int, float))
        or isinstance(exp_ms, bool)
        or not math.isfinite(exp_ms)
    ):
        return None

    current_ms = int(time.time() * 1000) if now_ms is None else now_ms
    if exp_ms <= current_ms:
        return None

    return UploadCapability(
        jti=jti.strip(),
        asset_id=asset_id,
        owner_id=owner_id,
        format=fmt,
        max_bytes=max_bytes,
        exp_ms=int(exp_ms),
    )


def detect_magic_media_format(header: bytes) -> str | None:
    """Parity check with apps/web/lib/server/studio-validation.ts:detectMagicMediaFormat."""
    if len(header) < 4:
        return None

    # WAV: RIFF....WAVE
    if len(header) >= 12 and header[:4] == b"RIFF" and header[8:12] == b"WAVE":
        return "wav"

    # MP4 / ISO BMFF: valid ftyp box size (16..65536), "ftyp" at 4..8, allowlisted major brand at 8..12
    if len(header) >= 12 and header[4:8] == b"ftyp":
        box_size = int.from_bytes(header[:4], "big")
        if 16 <= box_size <= 65_536:
            try:
                brand = header[8:12].decode("ascii")
            except UnicodeDecodeError:
                brand = ""
            if brand in ALLOWED_MP4_MAJOR_BRANDS:
                return "mp4"

    # MP3 with full 10-byte ID3v2 header (version 2..4, rev != 0xFF, syncsafe size bytes)
    if (
        len(header) >= 10
        and header[:3] == b"ID3"
        and 2 <= header[3] <= 4
        and header[4] != 0xFF
        and all((b & 0x80) == 0 for b in header[6:10])
    ):
        return "mp3"

    # MP3 raw MPEG audio Layer III frame sync (non-forbidden bitrate 0xF and sample rate 0x3)
    if (
        header[0] == 0xFF
        and (header[1] & 0xE0) == 0xE0
        and (header[1] & 0x18) != 0x08
        and (header[1] & 0x06) == 0x02
        and (header[2] & 0xF0) != 0xF0
        and (header[2] & 0x0C) != 0x0C
    ):
        return "mp3"

    return None


def probe_media_file(path: Path, expected_format: str) -> MediaProbe:
    """Validate container integrity, audio track presence, and exact duration via PyAV."""
    if expected_format == "wav":
        try:
            with wave.open(str(path), "rb") as wav:
                channels = wav.getnchannels()
                rate = wav.getframerate()
                frames = wav.getnframes()
                if channels < 1 or rate <= 0 or frames <= 0:
                    raise UploadApiError(
                        "UNSUPPORTED_MEDIA",
                        "Pilih file MP4, MP3, atau WAV.",
                        status_code=415,
                    )
                duration_ms = max(1, round(frames * 1000 / rate))
                return MediaProbe(duration_ms=duration_ms, has_audio=True)
        except UploadApiError:
            raise
        except Exception:
            # Fall through to PyAV for non-PCM WAV variants (e.g., IEEE float / extensible header)
            pass

    import av

    try:
        with av.open(str(path)) as container:
            fmt_names = {name.strip().lower() for name in (container.format.name or "").split(",")}
            if expected_format == "mp4" and not (fmt_names & {"mp4", "mov", "m4a", "3gp", "3g2", "mj2"}):
                raise UploadApiError(
                    "UNSUPPORTED_MEDIA",
                    "Pilih file MP4, MP3, atau WAV.",
                    status_code=415,
                )
            if expected_format == "mp3" and "mp3" not in fmt_names:
                raise UploadApiError(
                    "UNSUPPORTED_MEDIA",
                    "Pilih file MP4, MP3, atau WAV.",
                    status_code=415,
                )
            if expected_format == "wav" and "wav" not in fmt_names:
                raise UploadApiError(
                    "UNSUPPORTED_MEDIA",
                    "Pilih file MP4, MP3, atau WAV.",
                    status_code=415,
                )

            audio_streams = list(container.streams.audio)
            if not audio_streams:
                return MediaProbe(duration_ms=0, has_audio=False)

            duration_ms = 0
            if container.duration is not None and container.duration > 0:
                duration_ms = max(1, round(container.duration / 1000))
            else:
                stream = audio_streams[0]
                if stream.duration is not None and stream.time_base is not None and stream.duration > 0:
                    duration_ms = max(1, round(float(stream.duration * stream.time_base) * 1000))
                else:
                    total_samples = 0
                    sample_rate = stream.rate or 0
                    for frame in container.decode(audio=0):
                        total_samples += frame.samples
                        if not sample_rate and frame.sample_rate:
                            sample_rate = frame.sample_rate
                    if total_samples > 0 and sample_rate > 0:
                        duration_ms = max(1, round(total_samples * 1000 / sample_rate))

            if duration_ms <= 0:
                raise UploadApiError(
                    "UNSUPPORTED_MEDIA",
                    "Durasi media tidak dapat dibaca. Pastikan berkas utuh.",
                    status_code=415,
                )
            return MediaProbe(duration_ms=duration_ms, has_audio=True)
    except UploadApiError:
        raise
    except Exception as exc:
        raise UploadApiError(
            "UNSUPPORTED_MEDIA",
            "Pilih file MP4, MP3, atau WAV.",
            status_code=415,
        ) from exc


def _call_supabase_rpc_sync(rpc_name: str, payload: dict[str, Any]) -> Any:
    url = os.getenv("SUPABASE_URL", "").strip().rstrip("/")
    secret = os.getenv("SUPABASE_SECRET_KEY", "").strip()
    if not url or not secret:
        raise UploadApiError(
            "PROVIDER_UNAVAILABLE",
            "Layanan basis data belum dikonfigurasi pada layanan AI.",
            status_code=503,
            retryable=True,
        )

    endpoint = f"{url}/rest/v1/rpc/{rpc_name}"
    body = json.dumps(payload).encode("utf-8")
    req = urllib.request.Request(
        endpoint,
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "apikey": secret,
            "Authorization": f"Bearer {secret}",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else None
    except urllib.error.HTTPError as exc:
        raw_err = exc.read().decode("utf-8", errors="replace")
        msg = raw_err
        try:
            parsed = json.loads(raw_err)
            if isinstance(parsed, dict):
                msg = str(parsed.get("message") or parsed.get("details") or raw_err)
        except Exception:
            pass
        if "RESOURCE_NOT_FOUND" in msg:
            raise UploadApiError(
                "RESOURCE_NOT_FOUND",
                "Reservasi unggahan tidak ditemukan atau sudah dihapus.",
                status_code=404,
            ) from exc
        if "UPLOAD_TOO_LARGE" in msg:
            raise UploadApiError(
                "UPLOAD_TOO_LARGE",
                "Ukuran file melebihi batas maksimal 150 MB.",
                status_code=413,
            ) from exc
        if "DURATION_LIMIT" in msg:
            raise UploadApiError(
                "DURATION_LIMIT",
                "Durasi berkas melebihi batas maksimal 10 menit.",
                status_code=422,
            ) from exc
        if "INVALID_STATE" in msg or "CONFLICT" in msg or "IDEMPOTENCY_CONFLICT" in msg:
            raise UploadApiError(
                "CONFLICT",
                "Status unggahan tidak lagi menerima berkas baru.",
                status_code=409,
            ) from exc
        if "INVALID_INPUT" in msg:
            raise UploadApiError(
                "INVALID_INPUT",
                "Data unggahan tidak valid.",
                status_code=400,
            ) from exc
        raise UploadApiError(
            "PROVIDER_UNAVAILABLE",
            "Gagal mencatat status unggahan ke basis data.",
            status_code=503,
            retryable=True,
        ) from exc
    except Exception as exc:
        raise UploadApiError(
            "PROVIDER_UNAVAILABLE",
            "Layanan basis data sementara tidak dapat dijangkau.",
            status_code=503,
            retryable=True,
        ) from exc


async def default_enqueue_upload(
    *,
    asset_id: str,
    owner_id: str,
    source_key: str,
    bytes_size: int,
    duration_ms: int,
    idempotency_key: str,
) -> dict[str, Any]:
    rows = await asyncio.to_thread(
        _call_supabase_rpc_sync,
        "enqueue_studio_upload",
        {
            "p_asset_id": asset_id,
            "p_owner_id": owner_id,
            "p_source_key": source_key,
            "p_bytes": bytes_size,
            "p_duration_ms": duration_ms,
            "p_idempotency_key": idempotency_key,
        },
    )
    if isinstance(rows, list) and rows and isinstance(rows[0], dict):
        return rows[0]
    if isinstance(rows, dict):
        return rows
    raise UploadApiError(
        "INTERNAL_ERROR",
        "Respons antrean Studio tidak valid.",
        status_code=500,
        retryable=True,
    )


async def default_fail_upload(*, asset_id: str, owner_id: str) -> None:
    try:
        await asyncio.to_thread(
            _call_supabase_rpc_sync,
            "fail_studio_upload",
            {"p_asset_id": asset_id, "p_owner_id": owner_id},
        )
    except Exception:
        # Best-effort failure notification; never mask the original validation error.
        pass


EnqueueCallback = Callable[..., Awaitable[dict[str, Any]]]
FailCallback = Callable[..., Awaitable[None]]

enqueue_upload_fn: EnqueueCallback = default_enqueue_upload
fail_upload_fn: FailCallback = default_fail_upload


def _error_response(err: UploadApiError, request_id: str) -> JSONResponse:
    return JSONResponse(
        status_code=err.status_code,
        content={
            "error": {
                "code": err.code,
                "message": err.message,
                "retryable": err.retryable,
            },
            "request_id": request_id,
        },
        headers={"X-Request-Id": request_id},
    )


def _extract_upload_token(authorization: str | None, x_upload_token: str | None) -> str | None:
    if authorization:
        parts = authorization.strip().split(None, 1)
        if len(parts) == 2 and parts[0].lower() == "bearer" and parts[1].strip():
            return parts[1].strip()
    if x_upload_token and x_upload_token.strip():
        return x_upload_token.strip()
    return None


def _safe_unlink(path: Path | None) -> None:
    if path is None:
        return
    try:
        path.unlink(missing_ok=True)
    except OSError:
        pass


@router.put("/uploads/{asset_id}")
async def receive_studio_upload(
    asset_id: str,
    request: Request,
    authorization: str | None = Header(default=None, alias="Authorization"),
    x_upload_token: str | None = Header(default=None, alias="X-Upload-Token"),
    content_length: str | None = Header(default=None, alias="Content-Length"),
    x_request_id: str | None = Header(default=None, alias="X-Request-Id"),
) -> JSONResponse:
    request_id = (x_request_id or "").strip() or str(uuid4())
    normalized_asset_id = _parse_uuid(asset_id)
    if normalized_asset_id is None:
        return _error_response(
            UploadApiError("INVALID_INPUT", "ID aset Studio tidak valid.", status_code=400),
            request_id,
        )

    token_str = _extract_upload_token(authorization, x_upload_token)
    if not token_str:
        return _error_response(
            UploadApiError(
                "AUTH_REQUIRED",
                "Token unggahan diperlukan untuk mengirim berkas.",
                status_code=401,
            ),
            request_id,
        )

    try:
        cap = verify_upload_capability_token(token_str)
    except UploadApiError as exc:
        return _error_response(exc, request_id)

    if cap is None:
        return _error_response(
            UploadApiError(
                "AUTH_REQUIRED",
                "Token unggahan tidak valid atau sudah kedaluwarsa.",
                status_code=401,
            ),
            request_id,
        )

    if cap.asset_id != normalized_asset_id:
        return _error_response(
            UploadApiError(
                "FORBIDDEN",
                "Token unggahan tidak cocok dengan aset tujuan.",
                status_code=403,
            ),
            request_id,
        )

    effective_max_bytes = min(cap.max_bytes, MAX_UPLOAD_BYTES)
    if content_length is not None:
        try:
            declared_len = int(content_length.strip())
        except ValueError:
            return _error_response(
                UploadApiError("INVALID_INPUT", "Header Content-Length tidak valid.", status_code=400),
                request_id,
            )
        if declared_len < 1:
            return _error_response(
                UploadApiError("INVALID_INPUT", "Berkas unggahan kosong.", status_code=400),
                request_id,
            )
        if declared_len > effective_max_bytes:
            await fail_upload_fn(asset_id=cap.asset_id, owner_id=cap.owner_id)
            return _error_response(
                UploadApiError(
                    "UPLOAD_TOO_LARGE",
                    "Ukuran file melebihi batas yang diizinkan (maksimal 150 MB).",
                    status_code=413,
                ),
                request_id,
            )

    media_root = _get_media_root()
    media_root.mkdir(parents=True, exist_ok=True)
    min_free = _get_min_free_bytes()
    free_bytes = shutil.disk_usage(media_root).free
    if free_bytes < min_free:
        return _error_response(
            UploadApiError(
                "STORAGE_CAPACITY",
                "Ruang penyimpanan server sementara penuh. Silakan coba lagi nanti.",
                status_code=503,
                retryable=True,
            ),
            request_id,
        )

    source_key = f"staging/{cap.owner_id}/{cap.asset_id}.{cap.format}"
    final_path = (media_root / source_key).resolve()
    if not final_path.is_relative_to(media_root):
        return _error_response(
            UploadApiError("INVALID_INPUT", "Jalur penyimpanan unggahan tidak valid.", status_code=400),
            request_id,
        )

    final_path.parent.mkdir(parents=True, exist_ok=True)
    safe_jti = "".join(ch for ch in cap.jti if ch.isalnum() or ch in "-_")[:48] or uuid4().hex
    tmp_path = (final_path.parent / f".{cap.asset_id}.{safe_jti}.{uuid4().hex[:8]}.part").resolve()
    if not tmp_path.is_relative_to(media_root):
        return _error_response(
            UploadApiError("INVALID_INPUT", "Jalur sementara unggahan tidak valid.", status_code=400),
            request_id,
        )

    header_buf = bytearray()
    magic_checked = False
    bytes_written = 0
    placed_new_final = False

    try:
        with tmp_path.open("wb") as out:
            async for chunk in request.stream():
                if not chunk:
                    continue
                bytes_written += len(chunk)
                if bytes_written > effective_max_bytes:
                    raise UploadApiError(
                        "UPLOAD_TOO_LARGE",
                        "Ukuran file melebihi batas yang diizinkan (maksimal 150 MB).",
                        status_code=413,
                    )
                if not magic_checked:
                    need = 16 - len(header_buf)
                    if need > 0:
                        header_buf.extend(chunk[:need])
                    if len(header_buf) >= 12:
                        detected = detect_magic_media_format(bytes(header_buf))
                        if detected != cap.format:
                            raise UploadApiError(
                                "UNSUPPORTED_MEDIA",
                                "Pilih file MP4, MP3, atau WAV.",
                                status_code=415,
                            )
                        magic_checked = True
                out.write(chunk)

        if bytes_written == 0:
            raise UploadApiError("INVALID_INPUT", "Berkas unggahan kosong.", status_code=400)

        if not magic_checked:
            detected = detect_magic_media_format(bytes(header_buf))
            if detected != cap.format:
                raise UploadApiError(
                    "UNSUPPORTED_MEDIA",
                    "Pilih file MP4, MP3, atau WAV.",
                    status_code=415,
                )

        probe = await asyncio.to_thread(probe_media_file, tmp_path, cap.format)
        if not probe.has_audio:
            raise UploadApiError(
                "NO_SPEECH",
                "Berkas media tidak memiliki trek audio yang dapat dikenali.",
                status_code=422,
            )
        if probe.duration_ms > MAX_DURATION_MS:
            raise UploadApiError(
                "DURATION_LIMIT",
                "Durasi berkas melebihi batas maksimal 10 menit.",
                status_code=422,
            )

        if not final_path.exists():
            os.replace(tmp_path, final_path)
            placed_new_final = True
            enqueued = await enqueue_upload_fn(
                asset_id=cap.asset_id,
                owner_id=cap.owner_id,
                source_key=source_key,
                bytes_size=bytes_written,
                duration_ms=probe.duration_ms,
                idempotency_key=cap.jti,
            )
        else:
            # Do not overwrite an already-committed file until DB confirms the transition.
            enqueued = await enqueue_upload_fn(
                asset_id=cap.asset_id,
                owner_id=cap.owner_id,
                source_key=source_key,
                bytes_size=bytes_written,
                duration_ms=probe.duration_ms,
                idempotency_key=cap.jti,
            )
            if enqueued.get("was_existing") is True:
                _safe_unlink(tmp_path)
            else:
                os.replace(tmp_path, final_path)

        return JSONResponse(
            status_code=200,
            content={
                "data": {
                    "asset_id": str(enqueued.get("asset_id") or cap.asset_id),
                    "job_id": str(enqueued.get("job_id") or ""),
                    "status": str(enqueued.get("status") or "queued"),
                    "context_id": str(enqueued.get("context_id") or "general"),
                    "bytes": bytes_written,
                    "duration_ms": probe.duration_ms,
                    "was_existing": bool(enqueued.get("was_existing", False)),
                },
                "request_id": request_id,
            },
            headers={"X-Request-Id": request_id},
        )
    except UploadApiError as exc:
        _safe_unlink(tmp_path)
        # Only unlink a newly placed final file when DB definitively rejected the upload (4xx).
        # For 5xx/timeout errors the DB commit outcome is uncertain; keep final_path intact so an
        # already-committed job never loses its source file and idempotent retry can safely recover.
        if placed_new_final and exc.status_code < 500:
            _safe_unlink(final_path)
        if exc.status_code in (413, 415, 422):
            await fail_upload_fn(asset_id=cap.asset_id, owner_id=cap.owner_id)
        return _error_response(exc, request_id)
    except Exception:
        _safe_unlink(tmp_path)
        # Do not unlink final_path when placed_new_final is True: an unexpected error after moving
        # the file (e.g. lost HTTP response after DB commit) has an uncertain transaction outcome.
        return _error_response(
            UploadApiError(
                "INTERNAL_ERROR",
                "Terjadi gangguan saat menyimpan berkas unggahan Studio.",
                status_code=500,
                retryable=True,
            ),
            request_id,
        )
