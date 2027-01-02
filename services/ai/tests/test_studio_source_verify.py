from __future__ import annotations

import errno
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import app


def test_studio_source_verify_enforces_internal_token(monkeypatch):
    monkeypatch.delenv("INTERNAL_API_TOKEN", raising=False)
    client = TestClient(app)

    res_unconfigured = client.get(
        "/internal/v1/studio/sources/verify",
        params={"source_key": "uploads/a.mp4"},
    )
    assert res_unconfigured.status_code == 503

    monkeypatch.setenv("INTERNAL_API_TOKEN", "studio-internal-secret")
    res_missing = client.get(
        "/internal/v1/studio/sources/verify",
        params={"source_key": "uploads/a.mp4"},
    )
    assert res_missing.status_code == 401

    res_wrong = client.get(
        "/internal/v1/studio/sources/verify",
        params={"source_key": "uploads/a.mp4"},
        headers={"X-Internal-Token": "wrong"},
    )
    assert res_wrong.status_code == 401


def test_studio_source_verify_checks_real_media_root_and_rejects_traversal(
    monkeypatch, tmp_path: Path
):
    monkeypatch.setenv("INTERNAL_API_TOKEN", "studio-internal-secret")
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))

    uploads_dir = tmp_path / "uploads"
    uploads_dir.mkdir()
    valid_file = uploads_dir / "sample.mp4"
    valid_file.write_bytes(b"synthetic-mp4-data")
    empty_file = uploads_dir / "empty.mp4"
    empty_file.write_bytes(b"")

    headers = {"X-Internal-Token": "studio-internal-secret"}
    client = TestClient(app)

    res_ok = client.get(
        "/internal/v1/studio/sources/verify",
        params={"source_key": "uploads/sample.mp4"},
        headers=headers,
    )
    assert res_ok.status_code == 200
    assert res_ok.json()["data"] == {"exists": True, "size": len(b"synthetic-mp4-data")}

    res_missing = client.get(
        "/internal/v1/studio/sources/verify",
        params={"source_key": "uploads/deleted.mp4"},
        headers=headers,
    )
    assert res_missing.status_code == 200
    assert res_missing.json()["data"] == {"exists": False, "reason": "source_missing"}

    res_empty = client.get(
        "/internal/v1/studio/sources/verify",
        params={"source_key": "uploads/empty.mp4"},
        headers=headers,
    )
    assert res_empty.status_code == 200
    assert res_empty.json()["data"] == {"exists": False, "reason": "not_a_file"}

    res_trav = client.get(
        "/internal/v1/studio/sources/verify",
        params={"source_key": "../etc/passwd"},
        headers=headers,
    )
    assert res_trav.status_code == 200
    assert res_trav.json()["data"] == {"exists": False, "reason": "path_traversal"}

    # Unavailable MEDIA_ROOT returns 503 (storage outage, not missing source)
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path / "does-not-exist"))
    res_outage = client.get(
        "/internal/v1/studio/sources/verify",
        params={"source_key": "uploads/sample.mp4"},
        headers=headers,
    )
    assert res_outage.status_code == 503


def test_studio_source_verify_distinguishes_eio_from_file_not_found(
    monkeypatch, tmp_path: Path
):
    monkeypatch.setenv("INTERNAL_API_TOKEN", "studio-internal-secret")
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    uploads_dir = tmp_path / "uploads"
    uploads_dir.mkdir()
    target = (uploads_dir / "flaky.mp4").resolve()
    target.write_bytes(b"ok")

    headers = {"X-Internal-Token": "studio-internal-secret"}
    client = TestClient(app)

    orig_stat = Path.stat

    def stat_eio(self: Path, *args, **kwargs):
        if str(self) == str(target):
            raise OSError(errno.EIO, "Input/output error")
        return orig_stat(self, *args, **kwargs)

    monkeypatch.setattr(Path, "stat", stat_eio)
    res_eio = client.get(
        "/internal/v1/studio/sources/verify",
        params={"source_key": "uploads/flaky.mp4"},
        headers=headers,
    )
    assert res_eio.status_code == 503
    assert res_eio.json()["detail"]["code"] == "PROVIDER_UNAVAILABLE"

    def stat_enoent(self: Path, *args, **kwargs):
        if str(self) == str(target):
            raise FileNotFoundError(errno.ENOENT, "No such file or directory")
        return orig_stat(self, *args, **kwargs)

    monkeypatch.setattr(Path, "stat", stat_enoent)
    res_enoent = client.get(
        "/internal/v1/studio/sources/verify",
        params={"source_key": "uploads/flaky.mp4"},
        headers=headers,
    )
    assert res_enoent.status_code == 200
    assert res_enoent.json()["data"] == {"exists": False, "reason": "source_missing"}


def test_studio_source_verify_handles_root_eio_symlink_loop_and_enametoolong(
    monkeypatch, tmp_path: Path
):
    monkeypatch.setenv("INTERNAL_API_TOKEN", "studio-internal-secret")
    monkeypatch.setenv("MEDIA_ROOT", str(tmp_path))
    headers = {"X-Internal-Token": "studio-internal-secret"}
    client = TestClient(app)

    # 1. Symlink loop inside media_root must not crash with HTTP 500.
    loop_a = tmp_path / "loop_a"
    loop_b = tmp_path / "loop_b"
    loop_a.symlink_to(loop_b)
    loop_b.symlink_to(loop_a)
    res_loop = client.get(
        "/internal/v1/studio/sources/verify",
        params={"source_key": "loop_a"},
        headers=headers,
    )
    assert res_loop.status_code == 200
    assert res_loop.json()["data"] == {"exists": False, "reason": "invalid_source_key"}

    # 2. >255-byte filename segment inside existing dir (ENAMETOOLONG) returns invalid_source_key (not 503).
    (tmp_path / "uploads").mkdir()
    res_long = client.get(
        "/internal/v1/studio/sources/verify",
        params={"source_key": "uploads/" + ("a" * 300) + ".mp4"},
        headers=headers,
    )
    assert res_long.status_code == 200
    assert res_long.json()["data"] == {"exists": False, "reason": "invalid_source_key"}

    # 3. EIO on media_root itself returns 503 PROVIDER_UNAVAILABLE (never HTTP 500).
    resolved_root = str(tmp_path.resolve())
    orig_stat = Path.stat

    def root_eio(self: Path, *args, **kwargs):
        if str(self) == resolved_root:
            raise OSError(errno.EIO, "Mount I/O error")
        return orig_stat(self, *args, **kwargs)

    monkeypatch.setattr(Path, "stat", root_eio)
    res_root_eio = client.get(
        "/internal/v1/studio/sources/verify",
        params={"source_key": "uploads/anything.mp4"},
        headers=headers,
    )
    assert res_root_eio.status_code == 503
    assert res_root_eio.json()["detail"]["code"] == "PROVIDER_UNAVAILABLE"
