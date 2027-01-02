"""Tests for streaming Studio upload receiver (PUT /uploads/{asset_id}, Issue #62)."""

from __future__ import annotations

import base64
import hashlib
import hmac
import io
import json
import shutil
import time
import wave
from pathlib import Path
from unittest.mock import AsyncMock

import pytest
from fastapi.testclient import TestClient

from app.main import app
from studio import upload

SIGNING_KEY = "unit-test-upload-signing-key-32bytes"
ASSET_ID = "00000000-0000-4000-8000-000000000401"
OTHER_ASSET_ID = "00000000-0000-4000-8000-000000000999"
OWNER_ID = "00000000-0000-4000-8000-000000000301"


def make_token(
    *,
    jti: str = "tok-001",
    asset_id: str = ASSET_ID,
    owner_id: str = OWNER_ID,
    fmt: str = "wav",
    max_bytes: int = 1_000_000,
    exp_ms: int | None = None,
    secret: str = SIGNING_KEY,
) -> str:
    payload = {
        "jti": jti,
        "asset_id": asset_id,
        "owner_id": owner_id,
        "format": fmt,
        "max_bytes": max_bytes,
        "exp_ms": int(time.time() * 1000) + 300_000 if exp_ms is None else exp_ms,
    }
    encoded = base64.urlsafe_b64encode(
        json.dumps(payload, separators=(",", ":")).encode("utf-8")
    ).decode("ascii").rstrip("=")
    sig = base64.urlsafe_b64encode(
        hmac.new(secret.encode("utf-8"), encoded.encode("utf-8"), hashlib.sha256).digest()
    ).decode("ascii").rstrip("=")
    return f"{encoded}.{sig}"


def make_wav_bytes(*, duration_ms: int = 1000, rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    nframes = max(1, round(rate * duration_ms / 1000))
    with wave.open(buf, "wb") as wav:
        wav.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        wav.writeframes(b"\x01\x00" * nframes)
    return buf.getvalue()


@pytest.fixture
def upload_env(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("UPLOAD_SIGNING_KEY", SIGNING_KEY)
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    monkeypatch.setenv("MIN_FREE_BYTES", "0")
    enqueued = AsyncMock(
        return_value={
            "job_id": "00000000-0000-4000-8000-000000000501",
            "asset_id": ASSET_ID,
            "status": "queued",
            "context_id": "pti_basic",
            "was_existing": False,
        }
    )
    failed = AsyncMock(return_value=None)
    monkeypatch.setattr(upload, "enqueue_upload_fn", enqueued)
    monkeypatch.setattr(upload, "fail_upload_fn", failed)
    return tmp_path, enqueued, failed


def test_magic_bytes_parity_accepts_valid_and_rejects_spoofs():
    assert upload.detect_magic_media_format(make_wav_bytes(duration_ms=100)) == "wav"
    assert upload.detect_magic_media_format(b"\x00\x00\x00\x18ftypisom\x00\x00\x00\x00") == "mp4"
    assert upload.detect_magic_media_format(b"ID3\x03\x00\x00\x00\x00\x00\x20") == "mp3"
    assert upload.detect_magic_media_format(b"\xff\xfb\x90\x00") == "mp3"

    # Spoofs must be rejected
    assert upload.detect_magic_media_format(b"AAAAftypisom") is None
    assert upload.detect_magic_media_format(b"\x00\x00\x00\x18ftypqt  ") is None
    assert upload.detect_magic_media_format(b"<svgftypisom") is None
    assert upload.detect_magic_media_format(b"ID3 ") is None
    assert upload.detect_magic_media_format(b"ID3\x03\x00\x00\x80\x00\x00\x00") is None
    assert upload.detect_magic_media_format(b"\xff\xfb\xff\xff") is None


def test_upload_enforces_signing_key_and_capability_token(upload_env, monkeypatch):
    client = TestClient(app)
    wav_data = make_wav_bytes(duration_ms=500)

    # Missing token -> 401
    res = client.put(f"/uploads/{ASSET_ID}", content=wav_data)
    assert res.status_code == 401
    assert res.json()["error"]["code"] == "AUTH_REQUIRED"

    # Expired token -> 401
    expired = make_token(exp_ms=int(time.time() * 1000) - 1000)
    res = client.put(f"/uploads/{ASSET_ID}", content=wav_data, headers={"Authorization": f"Bearer {expired}"})
    assert res.status_code == 401

    # Tampered signature or non-ASCII token -> rejected cleanly (never 500)
    bad = make_token(secret="wrong-secret-key-at-least-16-bytes")
    assert client.put(f"/uploads/{ASSET_ID}", content=wav_data, headers={"Authorization": f"Bearer {bad}"}).status_code == 401
    assert upload.verify_upload_capability_token("abc.é") is None
    assert client.put(f"/uploads/{ASSET_ID}", content=wav_data, headers={"Authorization": "Bearer malformed"}).status_code == 401

    # Valid token for different asset_id -> 403
    wrong_asset = make_token(asset_id=OTHER_ASSET_ID)
    res = client.put(f"/uploads/{ASSET_ID}", content=wav_data, headers={"Authorization": f"Bearer {wrong_asset}"})
    assert res.status_code == 403
    assert res.json()["error"]["code"] == "FORBIDDEN"

    # Missing signing key -> 503 fail-closed
    monkeypatch.delenv("UPLOAD_SIGNING_KEY")
    res = client.put(f"/uploads/{ASSET_ID}", content=wav_data, headers={"Authorization": f"Bearer {make_token()}"})
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "PROVIDER_UNAVAILABLE"


def test_upload_valid_wav_writes_atomically_and_enqueues(upload_env):
    media_root, enqueued, failed = upload_env
    client = TestClient(app)
    wav_data = make_wav_bytes(duration_ms=1250)
    token = make_token(jti="jti-wav-1", fmt="wav", max_bytes=len(wav_data))

    res = client.put(
        f"/uploads/{ASSET_ID.upper()}",
        content=wav_data,
        headers={"Authorization": f"Bearer {token}"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["data"]["asset_id"] == ASSET_ID
    assert body["data"]["status"] == "queued"
    assert body["data"]["bytes"] == len(wav_data)
    assert body["data"]["duration_ms"] == 1250
    assert body["request_id"] == res.headers["X-Request-Id"]

    saved = media_root / "staging" / OWNER_ID / f"{ASSET_ID}.wav"
    assert saved.is_file()
    assert saved.read_bytes() == wav_data
    assert list(saved.parent.glob("*.part")) == []

    enqueued.assert_awaited_once_with(
        asset_id=ASSET_ID,
        owner_id=OWNER_ID,
        source_key=f"staging/{OWNER_ID}/{ASSET_ID}.wav",
        bytes_size=len(wav_data),
        duration_ms=1250,
        idempotency_key="jti-wav-1",
    )
    failed.assert_not_awaited()


def test_upload_rejects_oversized_and_spoofed_media_and_cleans_temp(upload_env):
    media_root, enqueued, failed = upload_env
    client = TestClient(app)
    wav_data = make_wav_bytes(duration_ms=1000)

    # Exceeds token max_bytes -> 413 + fail_studio_upload
    small_cap = make_token(fmt="wav", max_bytes=len(wav_data) - 10)
    res = client.put(
        f"/uploads/{ASSET_ID}",
        content=wav_data,
        headers={"Authorization": f"Bearer {small_cap}"},
    )
    assert res.status_code == 413
    assert res.json()["error"]["code"] == "UPLOAD_TOO_LARGE"
    assert failed.await_count == 1
    enqueued.assert_not_awaited()

    # Format mismatch: WAV payload with MP4 token -> 415 + cleanup + fail_studio_upload
    mp4_cap = make_token(fmt="mp4", max_bytes=len(wav_data) + 100)
    res = client.put(
        f"/uploads/{ASSET_ID}",
        content=wav_data,
        headers={"Authorization": f"Bearer {mp4_cap}"},
    )
    assert res.status_code == 415
    assert res.json()["error"]["code"] == "UNSUPPORTED_MEDIA"
    assert failed.await_count == 2

    # Corrupted WAV header-only -> 415 + cleanup
    bad_wav = b"RIFF\x24\x00\x00\x00WAVEfmt corrupted"
    res = client.put(
        f"/uploads/{ASSET_ID}",
        content=bad_wav,
        headers={"Authorization": f"Bearer {make_token(fmt='wav', max_bytes=1024)}"},
    )
    assert res.status_code == 415
    assert list(media_root.rglob("*")) == [media_root / "staging", media_root / "staging" / OWNER_ID]


def test_upload_rejects_duration_over_10_minutes_and_low_disk(upload_env, monkeypatch):
    media_root, enqueued, failed = upload_env
    client = TestClient(app)
    wav_data = make_wav_bytes(duration_ms=500)

    # Duration limit > 600_000 ms -> 422 DURATION_LIMIT
    monkeypatch.setattr(upload, "probe_media_file", lambda _p, _f: upload.MediaProbe(duration_ms=600_001, has_audio=True))
    res = client.put(
        f"/uploads/{ASSET_ID}",
        content=wav_data,
        headers={"Authorization": f"Bearer {make_token(fmt='wav')}"},
    )
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "DURATION_LIMIT"
    failed.assert_awaited_once()
    assert not (media_root / "staging" / OWNER_ID / f"{ASSET_ID}.wav").exists()

    # Video without audio track -> 422 NO_SPEECH
    monkeypatch.setattr(upload, "probe_media_file", lambda _p, _f: upload.MediaProbe(duration_ms=0, has_audio=False))
    res = client.put(
        f"/uploads/{ASSET_ID}",
        content=wav_data,
        headers={"Authorization": f"Bearer {make_token(fmt='wav')}"},
    )
    assert res.status_code == 422
    assert res.json()["error"]["code"] == "NO_SPEECH"

    # Low free disk space -> 503 STORAGE_CAPACITY before writing
    monkeypatch.setenv("MIN_FREE_BYTES", "8000000000")
    monkeypatch.setattr(shutil, "disk_usage", lambda _p: shutil._ntuple_diskusage(100_000, 99_000, 1_000))
    res = client.put(
        f"/uploads/{ASSET_ID}",
        content=wav_data,
        headers={"Authorization": f"Bearer {make_token(fmt='wav')}"},
    )
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "STORAGE_CAPACITY"
    assert res.json()["error"]["retryable"] is True
    enqueued.assert_not_awaited()


def test_upload_rolls_back_new_file_on_db_error_but_protects_existing_committed_file(upload_env, monkeypatch):
    media_root, _enqueued, _failed = upload_env
    client = TestClient(app)
    wav_data = make_wav_bytes(duration_ms=500)
    final_path = media_root / "staging" / OWNER_ID / f"{ASSET_ID}.wav"

    # 1) Definitive 4xx rejection on first upload -> newly written file MUST be unlinked
    monkeypatch.setattr(
        upload,
        "enqueue_upload_fn",
        AsyncMock(side_effect=upload.UploadApiError("CONFLICT", "asset not uploading", status_code=409)),
    )
    res = client.put(
        f"/uploads/{ASSET_ID}",
        content=wav_data,
        headers={"Authorization": f"Bearer {make_token(fmt='wav')}"},
    )
    assert res.status_code == 409
    assert not final_path.exists()
    assert list(final_path.parent.glob("*.part")) == []

    # 2) Uncertain 5xx/timeout AFTER DB commit -> final_path MUST be preserved, and idempotent retry
    #    with the same jti returns was_existing=True without overwriting original bytes.
    committed_jobs: list[dict[str, object]] = []
    retry_token = make_token(fmt="wav", jti="jti-timeout-after-commit")

    async def enqueue_commit_then_timeout(**kwargs):
        if not committed_jobs:
            committed_jobs.append({"job_id": "job-committed-1", **kwargs})
            raise upload.UploadApiError(
                "PROVIDER_UNAVAILABLE", "rpc response timed out", status_code=503, retryable=True
            )
        return {
            "job_id": committed_jobs[0]["job_id"],
            "asset_id": kwargs["asset_id"],
            "status": "queued",
            "context_id": "general",
            "was_existing": True,
        }

    monkeypatch.setattr(upload, "enqueue_upload_fn", enqueue_commit_then_timeout)
    first_res = client.put(
        f"/uploads/{ASSET_ID}",
        content=wav_data,
        headers={"Authorization": f"Bearer {retry_token}"},
    )
    assert first_res.status_code == 503
    assert final_path.is_file()
    assert final_path.read_bytes() == wav_data
    assert list(final_path.parent.glob("*.part")) == []

    wav_retry_different = make_wav_bytes(duration_ms=700)
    second_res = client.put(
        f"/uploads/{ASSET_ID}",
        content=wav_retry_different,
        headers={"Authorization": f"Bearer {retry_token}"},
    )
    assert second_res.status_code == 200
    assert second_res.json()["data"]["job_id"] == "job-committed-1"
    assert second_res.json()["data"]["was_existing"] is True
    assert len(committed_jobs) == 1
    assert final_path.read_bytes() == wav_data
    assert list(final_path.parent.glob("*.part")) == []

    # 3) Unexpected exception (timeout before DB commit) preserves file until retry commits
    #    with was_existing=False and replaces the file atomically without leaving .part files.
    final_path.unlink()
    pre_commit_attempts = 0
    retry_token_2 = make_token(fmt="wav", jti="jti-timeout-before-commit")

    async def enqueue_timeout_before_commit(**kwargs):
        nonlocal pre_commit_attempts
        pre_commit_attempts += 1
        if pre_commit_attempts == 1:
            raise TimeoutError("socket read timeout")
        return {
            "job_id": "job-recovered-2",
            "asset_id": kwargs["asset_id"],
            "status": "queued",
            "context_id": "general",
            "was_existing": False,
        }

    monkeypatch.setattr(upload, "enqueue_upload_fn", enqueue_timeout_before_commit)
    err_res = client.put(
        f"/uploads/{ASSET_ID}",
        content=wav_data,
        headers={"Authorization": f"Bearer {retry_token_2}"},
    )
    assert err_res.status_code == 500
    assert final_path.is_file()
    assert list(final_path.parent.glob("*.part")) == []

    ok_res = client.put(
        f"/uploads/{ASSET_ID}",
        content=wav_retry_different,
        headers={"Authorization": f"Bearer {retry_token_2}"},
    )
    assert ok_res.status_code == 200
    assert ok_res.json()["data"]["job_id"] == "job-recovered-2"
    assert ok_res.json()["data"]["was_existing"] is False
    assert final_path.read_bytes() == wav_retry_different
    assert list(final_path.parent.glob("*.part")) == []

    # 4) Existing committed file must NOT be overwritten or deleted if replay gets 409 CONFLICT
    final_path.parent.mkdir(parents=True, exist_ok=True)
    original_bytes = b"committed-original-media"
    final_path.write_bytes(original_bytes)
    monkeypatch.setattr(
        upload,
        "enqueue_upload_fn",
        AsyncMock(side_effect=upload.UploadApiError("CONFLICT", "already queued", status_code=409)),
    )
    res = client.put(
        f"/uploads/{ASSET_ID}",
        content=wav_data,
        headers={"Authorization": f"Bearer {make_token(fmt='wav')}"},
    )
    assert res.status_code == 409
    assert final_path.read_bytes() == original_bytes
    assert list(final_path.parent.glob("*.part")) == []
