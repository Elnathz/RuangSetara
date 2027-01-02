"""Tests for internal Range-capable Studio media streaming endpoint."""

from __future__ import annotations

from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.main import app


def test_studio_media_stream_enforces_internal_token(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("INTERNAL_API_TOKEN", raising=False)
    client = TestClient(app)

    res_unconfigured = client.get(
        "/internal/v1/studio/sources/stream",
        params={"source_key": "staging/owner/a.mp4"},
    )
    assert res_unconfigured.status_code == 503

    monkeypatch.setenv("INTERNAL_API_TOKEN", "studio-secret-token")
    assert (
        client.get(
            "/internal/v1/studio/sources/stream",
            params={"source_key": "staging/owner/a.mp4"},
        ).status_code
        == 401
    )
    assert (
        client.get(
            "/internal/v1/studio/sources/stream",
            params={"source_key": "staging/owner/a.mp4"},
            headers={"X-Internal-Token": "wrong"},
        ).status_code
        == 401
    )


def test_studio_media_stream_supports_get_head_and_byte_ranges(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
):
    monkeypatch.setenv("INTERNAL_API_TOKEN", "studio-secret-token")
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))

    payload = b"abcdefghijklmnopqrstuvwxyz"  # 26 bytes
    staging = tmp_path / "staging" / "owner"
    staging.mkdir(parents=True)
    (staging / "video.mp4").write_bytes(payload)
    (staging / "audio.mp3").write_bytes(payload)
    (staging / "voice.wav").write_bytes(payload)

    headers = {"X-Internal-Token": "studio-secret-token"}
    client = TestClient(app)

    # Full GET + security headers + MIME mapping
    for filename, expected_mime in [
        ("video.mp4", "video/mp4"),
        ("audio.mp3", "audio/mpeg"),
        ("voice.wav", "audio/wav"),
    ]:
        res = client.get(
            "/internal/v1/studio/sources/stream",
            params={"source_key": f"staging/owner/{filename}"},
            headers=headers,
        )
        assert res.status_code == 200
        assert res.content == payload
        assert res.headers["content-type"].startswith(expected_mime)
        assert res.headers["accept-ranges"] == "bytes"
        assert res.headers["cache-control"] == "private, no-store"
        assert res.headers["x-content-type-options"] == "nosniff"
        assert res.headers["content-length"] == "26"

    # HEAD request returns headers with empty body
    head_res = client.head(
        "/internal/v1/studio/sources/stream",
        params={"source_key": "staging/owner/video.mp4"},
        headers=headers,
    )
    assert head_res.status_code == 200
    assert head_res.content == b""
    assert head_res.headers["content-length"] == "26"
    assert head_res.headers["accept-ranges"] == "bytes"

    # Explicit byte range
    r1 = client.get(
        "/internal/v1/studio/sources/stream",
        params={"source_key": "staging/owner/video.mp4"},
        headers={**headers, "Range": "bytes=0-9"},
    )
    assert r1.status_code == 206
    assert r1.content == b"abcdefghij"
    assert r1.headers["content-range"] == "bytes 0-9/26"
    assert r1.headers["content-length"] == "10"

    # Open-ended byte range
    r2 = client.get(
        "/internal/v1/studio/sources/stream",
        params={"source_key": "staging/owner/video.mp4"},
        headers={**headers, "Range": "bytes=20-"},
    )
    assert r2.status_code == 206
    assert r2.content == b"uvwxyz"
    assert r2.headers["content-range"] == "bytes 20-25/26"
    assert r2.headers["content-length"] == "6"

    # Suffix byte range
    r3 = client.get(
        "/internal/v1/studio/sources/stream",
        params={"source_key": "staging/owner/video.mp4"},
        headers={**headers, "Range": "bytes=-5"},
    )
    assert r3.status_code == 206
    assert r3.content == b"vwxyz"
    assert r3.headers["content-range"] == "bytes 21-25/26"
    assert r3.headers["content-length"] == "5"

    # Clamped upper bound
    r4 = client.get(
        "/internal/v1/studio/sources/stream",
        params={"source_key": "staging/owner/video.mp4"},
        headers={**headers, "Range": "bytes=22-999"},
    )
    assert r4.status_code == 206
    assert r4.content == b"wxyz"
    assert r4.headers["content-range"] == "bytes 22-25/26"

    # Invalid / out-of-bounds ranges return 416
    for bad_range in ("bytes=26-30", "bytes=10-5", "bytes=0-1,2-3", "bytes=-0", "items=0-5"):
        r_bad = client.get(
            "/internal/v1/studio/sources/stream",
            params={"source_key": "staging/owner/video.mp4"},
            headers={**headers, "Range": bad_range},
        )
        assert r_bad.status_code == 416
        assert r_bad.headers["content-range"] == "bytes */26"


def test_studio_media_stream_rejects_traversal_bad_ext_missing_and_outage(
    monkeypatch: pytest.MonkeyPatch, tmp_path: Path
):
    monkeypatch.setenv("INTERNAL_API_TOKEN", "studio-secret-token")
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))

    staging = tmp_path / "staging"
    staging.mkdir()
    (staging / "note.txt").write_text("not media", encoding="utf-8")
    (staging / "empty.mp4").write_bytes(b"")

    headers = {"X-Internal-Token": "studio-secret-token"}
    client = TestClient(app)

    for bad_key in ("../etc/passwd", "/etc/passwd", "staging/../../secret.mp4"):
        res = client.get(
            "/internal/v1/studio/sources/stream",
            params={"source_key": bad_key},
            headers=headers,
        )
        assert res.status_code == 400

    assert (
        client.get(
            "/internal/v1/studio/sources/stream",
            params={"source_key": "staging/note.txt"},
            headers=headers,
        ).status_code
        == 415
    )
    assert (
        client.get(
            "/internal/v1/studio/sources/stream",
            params={"source_key": "staging/missing.mp4"},
            headers=headers,
        ).status_code
        == 404
    )
    assert (
        client.get(
            "/internal/v1/studio/sources/stream",
            params={"source_key": "staging/empty.mp4"},
            headers=headers,
        ).status_code
        == 404
    )

    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path / "not-mounted"))
    assert (
        client.get(
            "/internal/v1/studio/sources/stream",
            params={"source_key": "staging/video.mp4"},
            headers=headers,
        ).status_code
        == 503
    )
