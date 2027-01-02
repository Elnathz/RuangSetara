"""Tests for StudioWorker lifecycle, checkpoint/resume, Live pause, and cleanup."""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import time
import wave
from pathlib import Path
from typing import Any
from uuid import UUID, uuid4

import pytest

from live.segmenter import FRAME_BYTES
from stt import local
from studio.worker import (
    ClaimedStudioJob,
    HeartbeatResult,
    PendingDeletionAsset,
    StudioCatalog,
    StudioRpcError,
    StudioWorker,
    StudioWorkerConfig,
    StudioWorkerRunner,
)
from translation.resolver import Clip, Rule

QUIET = bytes(FRAME_BYTES)
SPEECH = b"\x01\x00" * (FRAME_BYTES // 2)


def _write_pcm16_wav(path: Path, pcm: bytes, *, rate: int = 16000) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as wav:
        wav.setparams((1, 2, rate, 0, "NONE", "not compressed"))
        wav.writeframes(pcm)
    return path


class FakeStudioStore:
    def __init__(self) -> None:
        self.claim_queue: list[ClaimedStudioJob] = []
        self.heartbeats: list[dict[str, Any]] = []
        self.heartbeat_handler: Any = None
        self.paused: list[dict[str, Any]] = []
        self.committed: list[dict[str, Any]] = []
        self.commit_error: StudioRpcError | None = None
        self.failed: list[dict[str, Any]] = []
        self.recovered_calls = 0
        self.released_calls = 0
        self.pending_deletions: list[PendingDeletionAsset] = []
        self.finalized_deletions: list[UUID] = []
        self.next_version = 1

    async def recover_expired_studio_jobs(self, *, max_auto_attempts: int = 2) -> list[dict[str, Any]]:
        self.recovered_calls += 1
        return []

    async def release_expired_studio_uploads(self, *, ttl_minutes: int = 20) -> dict[str, Any]:
        self.released_calls += 1
        return {"released_count": 0, "released_bytes": 0}

    async def claim_next_studio_job(self, *, lease_seconds: int = 60) -> ClaimedStudioJob | None:
        if not self.claim_queue:
            return None
        return self.claim_queue.pop(0)

    async def heartbeat_studio_job(
        self,
        *,
        job_id: UUID,
        claim_token: UUID,
        stage: str | None = None,
        progress: int | None = None,
        checkpoint_key: str | None = None,
        lease_seconds: int = 60,
    ) -> HeartbeatResult:
        entry = {
            "job_id": job_id,
            "claim_token": claim_token,
            "stage": stage,
            "progress": progress,
            "checkpoint_key": checkpoint_key,
            "lease_seconds": lease_seconds,
        }
        self.heartbeats.append(entry)
        if self.heartbeat_handler is not None:
            return self.heartbeat_handler(entry)
        return HeartbeatResult(ok=True, should_pause=False, status="running")

    async def pause_studio_job_for_live(
        self,
        *,
        job_id: UUID,
        claim_token: UUID,
        checkpoint_key: str | None = None,
        progress: int | None = None,
    ) -> str:
        self.paused.append({
            "job_id": job_id,
            "claim_token": claim_token,
            "checkpoint_key": checkpoint_key,
            "progress": progress,
        })
        return "paused"

    async def commit_studio_job_result(
        self,
        *,
        job_id: UUID,
        claim_token: UUID,
        engine_version: str,
        glossary_version: str,
        library_version: str,
        rig_version: str,
        manifest_key: str,
        checksum: str,
        duration_ms: int,
        segments: list[dict[str, Any]],
    ) -> dict[str, Any]:
        if self.commit_error is not None:
            raise self.commit_error
        payload = {
            "job_id": job_id,
            "claim_token": claim_token,
            "engine_version": engine_version,
            "glossary_version": glossary_version,
            "library_version": library_version,
            "rig_version": rig_version,
            "manifest_key": manifest_key,
            "checksum": checksum,
            "duration_ms": duration_ms,
            "segments": list(segments),
        }
        self.committed.append(payload)
        return {
            "result_id": str(uuid4()),
            "result_version": self.next_version,
            "asset_id": str(job_id),
        }

    async def fail_studio_job(
        self,
        *,
        job_id: UUID,
        claim_token: UUID,
        error_code: str,
        is_transient: bool = False,
        max_auto_attempts: int = 2,
    ) -> dict[str, Any]:
        entry = {
            "job_id": job_id,
            "claim_token": claim_token,
            "error_code": error_code,
            "is_transient": is_transient,
            "max_auto_attempts": max_auto_attempts,
        }
        self.failed.append(entry)
        return {
            "job_id": str(job_id),
            "final_status": "queued" if is_transient else "failed",
            "attempt": 2 if is_transient else 1,
        }

    async def get_next_result_version(self, *, asset_id: UUID) -> int:
        return self.next_version

    async def list_pending_deletions(self, *, limit: int = 20) -> list[PendingDeletionAsset]:
        return list(self.pending_deletions)

    async def finalize_deleted_studio_asset(self, *, asset_id: UUID) -> int:
        self.finalized_deletions.append(asset_id)
        return 300_000_000


def _make_catalog() -> StudioCatalog:
    return StudioCatalog(
        allowed_contexts=frozenset({"general", "pti_basic", "db_basic", "math_bangun_datar"}),
        rules=(
            Rule(
                aliases=("halo",),
                gloss_id="gloss:halo",
                variant="bisindo",
                review_status="approved",
                review_ref="review-001",
                context_id="general",
                concept_id="general.halo",
            ),
        ),
        clips={
            "gloss:halo": Clip(
                clip_id="clip_halo_v1",
                duration_ms=800,
                rig_version="rs-humanoid-v1",
                library_version="rs-lib-v1",
                variant="bisindo",
                review_status="approved",
            )
        },
        glossary_version="0.2.0",
    )


def _make_job(
    owner_id: UUID,
    asset_id: UUID,
    *,
    source_key: str,
    source_format: str = "wav",
    context_id: str = "general",
    checkpoint_key: str | None = None,
    attempt: int = 1,
) -> ClaimedStudioJob:
    return ClaimedStudioJob(
        job_id=uuid4(),
        claim_token=uuid4(),
        asset_id=asset_id,
        owner_id=owner_id,
        context_id=context_id,
        source_key=source_key,
        source_format=source_format,
        duration_ms=2000,
        checkpoint_key=checkpoint_key,
        attempt=attempt,
        stage="validating",
    )


def test_worker_happy_path_commits_atomic_manifest_and_hides_transcript_from_logs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
):
    owner_id = uuid4()
    asset_id = uuid4()
    source_key = f"staging/{owner_id}/{asset_id}.wav"
    _write_pcm16_wav(
        tmp_path / source_key,
        QUIET * 5 + SPEECH * 15 + QUIET * 30 + SPEECH * 15,
    )
    monkeypatch.setattr(local, "new_vad", lambda: lambda frame: frame != QUIET)

    secret_phrase = "RAHASIA_TRANSKRIP_PENGGUNA_XYZ"
    texts = iter(["halo", secret_phrase])

    async def fake_transcribe(_pcm: bytes) -> str | None:
        return next(texts)

    store = FakeStudioStore()
    store.next_version = 3
    job = _make_job(owner_id, asset_id, source_key=source_key, context_id="db_basic")
    store.claim_queue.append(job)

    worker = StudioWorker(
        store=store,
        config=StudioWorkerConfig(
            media_root=tmp_path,
            heartbeat_interval_seconds=10.0,
        ),
        transcribe=fake_transcribe,
        catalog_loader=_make_catalog,
    )

    with caplog.at_level(logging.DEBUG, logger="studio.worker"):
        claimed = asyncio.run(worker.run_once())

    assert claimed is True
    assert not store.failed
    assert not store.paused
    assert len(store.committed) == 1

    commit = store.committed[0]
    assert commit["job_id"] == job.job_id
    assert commit["claim_token"] == job.claim_token
    assert commit["glossary_version"] == "0.2.0"
    assert commit["rig_version"] == "rs-humanoid-v1"
    assert commit["library_version"] == "rs-lib-v1"
    assert commit["duration_ms"] == 1300

    # Manifest exists on disk and sha256 matches exactly.
    manifest_file = tmp_path / commit["manifest_key"]
    assert manifest_file.is_file()
    raw_bytes = manifest_file.read_bytes()
    assert hashlib.sha256(raw_bytes).hexdigest() == commit["checksum"]
    manifest_json = json.loads(raw_bytes.decode("utf-8"))
    assert manifest_json["result_version"] == 3
    assert manifest_json["context_id"] == "db_basic"
    assert len(manifest_json["segments"]) == 2
    assert manifest_json["segments"][0]["mode"] == "supported"
    assert manifest_json["segments"][1]["mode"] == "text_only"

    # Progress never hits 100 before atomic commit.
    stages = [hb["stage"] for hb in store.heartbeats]
    assert stages == ["validating", "extracting_audio", "stt", "translating", "saving_manifest"]
    assert all((hb["progress"] or 0) < 100 for hb in store.heartbeats)

    # Temp normalized WAV is cleaned up, source remains for playback/retry.
    assert not (tmp_path / "tmp" / f"{job.job_id}.16k.wav").exists()
    assert (tmp_path / source_key).is_file()

    # TDD §12.2: transcript text must NEVER appear in operational logs.
    assert secret_phrase not in caplog.text


def test_worker_pauses_for_live_with_checkpoint_and_resumes_without_retranscribing(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    owner_id = uuid4()
    asset_id = uuid4()
    source_key = f"staging/{owner_id}/{asset_id}.wav"
    # 3 distinct spoken segments separated by >= 600 ms silence.
    pcm = (
        QUIET * 5 + SPEECH * 15 + QUIET * 35
        + SPEECH * 15 + QUIET * 35
        + SPEECH * 15 + QUIET * 10
    )
    _write_pcm16_wav(tmp_path / source_key, pcm)
    monkeypatch.setattr(local, "new_vad", lambda: lambda frame: frame != QUIET)

    store = FakeStudioStore()
    job1 = _make_job(owner_id, asset_id, source_key=source_key)

    stt_calls_run1: list[int] = []
    pause_flag = {"trigger": False}

    def hb_handler_run1(entry: dict[str, Any]) -> HeartbeatResult:
        return HeartbeatResult(ok=True, should_pause=pause_flag["trigger"], status="running")

    store.heartbeat_handler = hb_handler_run1

    async def transcribe_run1(_pcm: bytes) -> str | None:
        stt_calls_run1.append(1)
        if len(stt_calls_run1) == 1:
            pause_flag["trigger"] = True
            # Let the fast heartbeat loop observe should_pause=True on next tick.
            await asyncio.sleep(0.05)
        return "halo"

    worker1 = StudioWorker(
        store=store,
        config=StudioWorkerConfig(
            media_root=tmp_path,
            heartbeat_interval_seconds=0.02,
            pause_grace_seconds=0.5,
        ),
        transcribe=transcribe_run1,
        catalog_loader=_make_catalog,
    )

    asyncio.run(worker1.process_job(job1))

    assert len(stt_calls_run1) == 1
    assert not store.committed
    assert not store.failed
    assert len(store.paused) == 1
    cp_key = store.paused[0]["checkpoint_key"]
    assert cp_key is not None
    cp_file = tmp_path / cp_key
    assert cp_file.is_file()
    cp_data = json.loads(cp_file.read_text(encoding="utf-8"))
    assert cp_data["cursor_ms"] > 0
    assert len(cp_data["resolved"]) == 1

    # Resume with the saved checkpoint_key: must only transcribe the remaining 2 segments.
    store.heartbeat_handler = None
    stt_calls_run2: list[str] = []
    replies_run2 = iter(["kalimat kedua", "kalimat ketiga"])

    async def transcribe_run2(_pcm: bytes) -> str | None:
        text = next(replies_run2)
        stt_calls_run2.append(text)
        return text

    job2 = ClaimedStudioJob(
        job_id=job1.job_id,
        claim_token=uuid4(),
        asset_id=asset_id,
        owner_id=owner_id,
        context_id="general",
        source_key=source_key,
        source_format="wav",
        duration_ms=job1.duration_ms,
        checkpoint_key=cp_key,
        attempt=1,
        stage="stt",
    )
    worker2 = StudioWorker(
        store=store,
        config=StudioWorkerConfig(media_root=tmp_path, heartbeat_interval_seconds=10.0),
        transcribe=transcribe_run2,
        catalog_loader=_make_catalog,
    )
    asyncio.run(worker2.process_job(job2))

    assert stt_calls_run2 == ["kalimat kedua", "kalimat ketiga"]
    assert len(store.committed) == 1
    segments = store.committed[0]["segments"]
    assert [seg["text_id"] for seg in segments] == ["halo", "kalimat kedua", "kalimat ketiga"]
    assert segments[0]["end_ms"] <= segments[1]["start_ms"]
    assert segments[1]["end_ms"] <= segments[2]["start_ms"]
    # Checkpoint file cleaned after atomic commit.
    assert not cp_file.exists()


def test_worker_pauses_cleanly_when_stt_is_blocked_by_live(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    owner_id = uuid4()
    asset_id = uuid4()
    source_key = f"staging/{owner_id}/{asset_id}.wav"
    _write_pcm16_wav(tmp_path / source_key, QUIET * 5 + SPEECH * 15 + QUIET * 35)
    monkeypatch.setattr(local, "new_vad", lambda: lambda frame: frame != QUIET)

    store = FakeStudioStore()
    hb_count = 0

    def hb_handler(entry: dict[str, Any]) -> HeartbeatResult:
        nonlocal hb_count
        hb_count += 1
        # Trigger Live pause once STT is active.
        return HeartbeatResult(ok=True, should_pause=(entry["stage"] == "stt" and hb_count >= 4), status="running")

    store.heartbeat_handler = hb_handler
    blocked_forever = asyncio.Event()

    async def hung_transcribe(_pcm: bytes) -> str | None:
        await blocked_forever.wait()
        return "unreachable"

    job = _make_job(owner_id, asset_id, source_key=source_key)
    worker = StudioWorker(
        store=store,
        config=StudioWorkerConfig(
            media_root=tmp_path,
            heartbeat_interval_seconds=0.02,
            pause_grace_seconds=0.05,
        ),
        transcribe=hung_transcribe,
        catalog_loader=_make_catalog,
    )

    asyncio.run(worker.process_job(job))

    assert len(store.paused) == 1
    assert not store.committed
    assert not store.failed


def test_worker_cancellation_and_deleting_asset_never_commit_or_fail(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    owner_id = uuid4()
    asset_id = uuid4()
    source_key = f"staging/{owner_id}/{asset_id}.wav"
    _write_pcm16_wav(tmp_path / source_key, QUIET * 5 + SPEECH * 15 + QUIET * 35)
    monkeypatch.setattr(local, "new_vad", lambda: lambda frame: frame != QUIET)

    # Case 1: Heartbeat reports asset cancelled mid-run.
    store1 = FakeStudioStore()
    store1.heartbeat_handler = lambda entry: HeartbeatResult(
        ok=(entry["stage"] != "stt"), should_pause=False, status="cancelled"
    )
    job1 = _make_job(owner_id, asset_id, source_key=source_key)
    worker1 = StudioWorker(
        store=store1,
        config=StudioWorkerConfig(media_root=tmp_path, heartbeat_interval_seconds=10.0),
        transcribe=lambda _pcm: asyncio.sleep(0, result="halo"),
        catalog_loader=_make_catalog,
    )
    asyncio.run(worker1.process_job(job1))
    assert not store1.committed
    assert not store1.failed

    # Case 2: Commit RPC rejects with ASSET_DELETING -> uncommitted manifest is deleted.
    store2 = FakeStudioStore()
    store2.commit_error = StudioRpcError(400, "ASSET_DELETING", "ASSET_DELETING")
    job2 = _make_job(owner_id, asset_id, source_key=source_key)
    worker2 = StudioWorker(
        store=store2,
        config=StudioWorkerConfig(media_root=tmp_path, heartbeat_interval_seconds=10.0),
        transcribe=lambda _pcm: asyncio.sleep(0, result="halo"),
        catalog_loader=_make_catalog,
    )
    asyncio.run(worker2.process_job(job2))
    assert not store2.failed
    assert not (tmp_path / f"manifests/{owner_id}/{asset_id}/{job2.job_id}.json").exists()


def test_worker_error_classification_permanent_vs_transient(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    owner_id = uuid4()
    asset_id = uuid4()
    source_key = f"staging/{owner_id}/{asset_id}.wav"

    # 1. Silent audio -> NO_SPEECH (permanent).
    _write_pcm16_wav(tmp_path / source_key, QUIET * 40)
    store_silent = FakeStudioStore()
    worker_silent = StudioWorker(
        store=store_silent,
        config=StudioWorkerConfig(media_root=tmp_path, heartbeat_interval_seconds=10.0),
        transcribe=lambda _pcm: asyncio.sleep(0, result="unused"),
        catalog_loader=_make_catalog,
    )
    asyncio.run(worker_silent.process_job(_make_job(owner_id, asset_id, source_key=source_key)))
    assert len(store_silent.failed) == 1
    assert store_silent.failed[0]["error_code"] == "NO_SPEECH"
    assert store_silent.failed[0]["is_transient"] is False

    # 2. Path traversal source_key -> UNSUPPORTED_MEDIA (permanent).
    store_bad_path = FakeStudioStore()
    worker_bad_path = StudioWorker(
        store=store_bad_path,
        config=StudioWorkerConfig(media_root=tmp_path, heartbeat_interval_seconds=10.0),
        transcribe=lambda _pcm: asyncio.sleep(0, result="unused"),
        catalog_loader=_make_catalog,
    )
    asyncio.run(
        worker_bad_path.process_job(_make_job(owner_id, asset_id, source_key="../etc/passwd"))
    )
    assert store_bad_path.failed[0]["error_code"] == "UNSUPPORTED_MEDIA"
    assert store_bad_path.failed[0]["is_transient"] is False

    # 3. Whisper runtime error -> PROVIDER_UNAVAILABLE (transient).
    _write_pcm16_wav(tmp_path / source_key, SPEECH * 20)
    monkeypatch.setattr(local, "new_vad", lambda: lambda _frame: True)

    async def crashing_stt(_pcm: bytes) -> str | None:
        raise RuntimeError("Whisper exited with code 1")

    store_transient = FakeStudioStore()
    worker_transient = StudioWorker(
        store=store_transient,
        config=StudioWorkerConfig(media_root=tmp_path, heartbeat_interval_seconds=10.0),
        transcribe=crashing_stt,
        catalog_loader=_make_catalog,
    )
    asyncio.run(worker_transient.process_job(_make_job(owner_id, asset_id, source_key=source_key)))
    assert store_transient.failed[0]["error_code"] == "PROVIDER_UNAVAILABLE"
    assert store_transient.failed[0]["is_transient"] is True


def test_worker_maintenance_cleans_deleting_assets_and_stale_tmp(tmp_path: Path):
    owner_id = uuid4()
    asset_id = uuid4()
    source_key = f"staging/{owner_id}/{asset_id}.mp4"

    # Populate source, part file, checkpoint, manifest, and stale + fresh tmp files.
    src_file = tmp_path / source_key
    src_file.parent.mkdir(parents=True, exist_ok=True)
    src_file.write_bytes(b"source-bytes")
    part_file = tmp_path / f"staging/{owner_id}/.{asset_id}.jti.part"
    part_file.write_bytes(b"part")
    cp_file = tmp_path / f"checkpoints/{owner_id}/{asset_id}/job1.json"
    cp_file.parent.mkdir(parents=True, exist_ok=True)
    cp_file.write_text("{}", encoding="utf-8")
    manifest_file = tmp_path / f"manifests/{owner_id}/{asset_id}/job1.json"
    manifest_file.parent.mkdir(parents=True, exist_ok=True)
    manifest_file.write_text("{}", encoding="utf-8")

    stale_tmp = tmp_path / "tmp" / "stale.16k.wav"
    fresh_tmp = tmp_path / "tmp" / "fresh.16k.wav"
    stale_tmp.parent.mkdir(parents=True, exist_ok=True)
    stale_tmp.write_bytes(b"old")
    fresh_tmp.write_bytes(b"new")
    old_mtime = time.time() - 7200
    os.utime(stale_tmp, (old_mtime, old_mtime))

    store = FakeStudioStore()
    store.pending_deletions.append(
        PendingDeletionAsset(
            asset_id=asset_id,
            owner_id=owner_id,
            source_key=source_key,
            source_format="mp4",
        )
    )
    worker = StudioWorker(
        store=store,
        config=StudioWorkerConfig(media_root=tmp_path),
        transcribe=lambda _pcm: asyncio.sleep(0, result=None),
        catalog_loader=_make_catalog,
    )

    asyncio.run(worker.run_maintenance())

    assert store.recovered_calls == 1
    assert store.released_calls == 1
    assert store.finalized_deletions == [asset_id]
    assert not src_file.exists()
    assert not part_file.exists()
    assert not cp_file.exists()
    assert not manifest_file.exists()
    assert not stale_tmp.exists()
    assert fresh_tmp.exists()


def test_worker_cleanup_defers_finalization_on_io_errors_and_retries_cleanly(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    import errno
    import shutil

    owner_id = uuid4()
    asset_eio = uuid4()
    asset_perm = uuid4()
    asset_ok = uuid4()

    # Asset 1: source unlink fails with EIO
    src_eio = tmp_path / f"staging/{owner_id}/{asset_eio}.mp4"
    src_eio.parent.mkdir(parents=True, exist_ok=True)
    src_eio.write_bytes(b"eio-source")

    # Asset 2: checkpoints rmtree fails with PermissionError
    cp_perm = tmp_path / f"checkpoints/{owner_id}/{asset_perm}/job.json"
    cp_perm.parent.mkdir(parents=True, exist_ok=True)
    cp_perm.write_text("{}", encoding="utf-8")

    # Asset 3: healthy asset (must still be cleaned and finalized even when earlier assets fail)
    src_ok = tmp_path / f"staging/{owner_id}/{asset_ok}.wav"
    src_ok.write_bytes(b"ok-source")

    store = FakeStudioStore()
    store.pending_deletions = [
        PendingDeletionAsset(asset_id=asset_eio, owner_id=owner_id, source_key=f"staging/{owner_id}/{asset_eio}.mp4", source_format="mp4"),
        PendingDeletionAsset(asset_id=asset_perm, owner_id=owner_id, source_key=f"staging/{owner_id}/{asset_perm}.mp4", source_format="mp4"),
        PendingDeletionAsset(asset_id=asset_ok, owner_id=owner_id, source_key=f"staging/{owner_id}/{asset_ok}.wav", source_format="wav"),
    ]
    worker = StudioWorker(
        store=store,
        config=StudioWorkerConfig(media_root=tmp_path),
        transcribe=lambda _pcm: asyncio.sleep(0, result=None),
        catalog_loader=_make_catalog,
    )

    orig_unlink = Path.unlink
    orig_rmtree = shutil.rmtree
    inject_errors = {"eio": True, "perm": True}

    def flaky_unlink(self: Path, missing_ok: bool = False) -> None:
        if inject_errors["eio"] and self.resolve(strict=False) == src_eio.resolve(strict=False):
            raise OSError(errno.EIO, "simulated disk I/O error")
        return orig_unlink(self, missing_ok=missing_ok)

    def flaky_rmtree(path: Any, *args: Any, **kwargs: Any) -> None:
        if inject_errors["perm"] and Path(path).resolve(strict=False) == cp_perm.parent.resolve(strict=False):
            raise PermissionError(errno.EACCES, "simulated permission denied")
        return orig_rmtree(path, *args, **kwargs)

    monkeypatch.setattr(Path, "unlink", flaky_unlink)
    monkeypatch.setattr(shutil, "rmtree", flaky_rmtree)

    # First pass: asset_eio and asset_perm must NOT be finalized; asset_ok MUST be finalized.
    cleaned_first = asyncio.run(worker.cleanup_deleting_assets())
    assert cleaned_first == 1
    assert store.finalized_deletions == [asset_ok]
    assert src_eio.exists()
    assert cp_perm.exists()
    assert not src_ok.exists()

    # Storage recovers: retry only the remaining two assets -> both finalize exactly once.
    inject_errors["eio"] = False
    inject_errors["perm"] = False
    store.pending_deletions = [
        PendingDeletionAsset(asset_id=asset_eio, owner_id=owner_id, source_key=f"staging/{owner_id}/{asset_eio}.mp4", source_format="mp4"),
        PendingDeletionAsset(asset_id=asset_perm, owner_id=owner_id, source_key=f"staging/{owner_id}/{asset_perm}.mp4", source_format="mp4"),
    ]
    cleaned_second = asyncio.run(worker.cleanup_deleting_assets())
    assert cleaned_second == 2
    assert store.finalized_deletions == [asset_ok, asset_eio, asset_perm]
    assert not src_eio.exists()
    assert not cp_perm.parent.exists()


def test_list_pending_deletions_includes_already_capacity_released_deleting_assets(
    monkeypatch: pytest.MonkeyPatch,
):
    import urllib.request

    from studio.worker import SupabaseStudioStore

    captured_urls: list[str] = []
    owner_id = uuid4()
    asset_id = uuid4()

    class _Resp:
        def __init__(self, payload: Any) -> None:
            self._raw = json.dumps(payload).encode("utf-8")

        def read(self) -> bytes:
            return self._raw

        def __enter__(self) -> _Resp:
            return self

        def __exit__(self, *_args: object) -> None:
            return None

    def fake_urlopen(req: urllib.request.Request, timeout: float = 15.0) -> Any:
        captured_urls.append(req.full_url)
        if "/rest/v1/studio_assets" in req.full_url:
            return _Resp([
                {
                    "id": str(asset_id),
                    "owner_id": str(owner_id),
                    "source_key": f"staging/{owner_id}/{asset_id}.mp4",
                    "source_format": "mp4",
                }
            ])
        # Simulate already-released uploading asset: finalize returns released_bytes = 0 (no double release).
        return _Resp([{"asset_id": str(asset_id), "released_bytes": 0}])

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    store = SupabaseStudioStore(url="https://example.supabase.co", secret_key="sb_secret_xyz")

    async def _run() -> tuple[list[PendingDeletionAsset], int]:
        items = await store.list_pending_deletions(limit=10)
        released = await store.finalize_deleted_studio_asset(asset_id=items[0].asset_id)
        return items, released

    items, released = asyncio.run(_run())
    assert len(items) == 1
    assert items[0].asset_id == asset_id
    assert released == 0
    assert "status=eq.deleting" in captured_urls[0]
    assert "capacity_released_at" not in captured_urls[0]


def test_studio_worker_runner_env_gating(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SECRET_KEY", raising=False)
    monkeypatch.delenv("STUDIO_WORKER_ENABLED", raising=False)
    assert StudioWorkerRunner.is_enabled_in_env() is False

    monkeypatch.setenv("SUPABASE_URL", "https://example.supabase.co")
    monkeypatch.setenv("SUPABASE_SECRET_KEY", "sb_secret_test")
    assert StudioWorkerRunner.is_enabled_in_env() is True

    monkeypatch.setenv("STUDIO_WORKER_ENABLED", "false")
    assert StudioWorkerRunner.is_enabled_in_env() is False


def test_worker_ignores_mismatched_checkpoint_and_processes_mp4_end_to_end(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    import av

    owner_id = uuid4()
    asset_id = uuid4()
    source_key = f"staging/{owner_id}/{asset_id}.mp4"
    mp4_path = tmp_path / source_key
    mp4_path.parent.mkdir(parents=True, exist_ok=True)
    with av.open(str(mp4_path), mode="w") as container:
        stream = container.add_stream("aac", rate=44100)
        for _ in range(30):
            frame = av.AudioFrame(format="fltp", layout="stereo", samples=1024)
            frame.sample_rate = 44100
            for plane in frame.planes:
                plane.update(bytes(plane.buffer_size))
            for packet in stream.encode(frame):
                container.mux(packet)
        for packet in stream.encode(None):
            container.mux(packet)

    # Plant a stale checkpoint with a wrong source_checksum; worker must ignore it safely.
    stale_cp_key = f"checkpoints/{owner_id}/{asset_id}/stale.json"
    stale_cp = tmp_path / stale_cp_key
    stale_cp.parent.mkdir(parents=True, exist_ok=True)
    stale_cp.write_text(
        json.dumps({
            "schema_version": 1,
            "asset_id": str(asset_id),
            "source_checksum": "0" * 64,
            "context_id": "general",
            "engine_version": "whisper-cpp-small-id-q8",
            "glossary_version": "0.2.0",
            "rig_version": "rs-humanoid-v1",
            "library_version": "rs-lib-v1",
            "variant": "bisindo",
            "cursor_ms": 400,
            "resolved": [],
        }),
        encoding="utf-8",
    )

    monkeypatch.setattr(local, "new_vad", lambda: lambda _frame: True)

    async def fake_stt(_pcm: bytes) -> str | None:
        return "halo"

    store = FakeStudioStore()
    job = _make_job(
        owner_id,
        asset_id,
        source_key=source_key,
        source_format="mp4",
        checkpoint_key=stale_cp_key,
    )
    worker = StudioWorker(
        store=store,
        config=StudioWorkerConfig(media_root=tmp_path, heartbeat_interval_seconds=10.0),
        transcribe=fake_stt,
        catalog_loader=_make_catalog,
    )

    asyncio.run(worker.process_job(job))

    assert not store.failed
    assert len(store.committed) == 1
    assert store.committed[0]["segments"][0]["text_id"] == "halo"
    assert store.committed[0]["segments"][0]["start_ms"] == 0


def test_supabase_studio_store_rpc_payloads_and_error_mapping(monkeypatch: pytest.MonkeyPatch):
    import io
    import urllib.error
    import urllib.request

    from studio.worker import SupabaseStudioStore

    captured: list[tuple[str, str, dict[str, Any] | None, dict[str, str]]] = []
    responses: list[Any] = [
        # 1. claim_next_studio_job
        [
            {
                "job_id": "00000000-0000-4000-8000-000000000501",
                "claim_token": "00000000-0000-4000-8000-000000000502",
                "asset_id": "00000000-0000-4000-8000-000000000401",
                "owner_id": "00000000-0000-4000-8000-000000000301",
                "context_id": "pti_basic",
                "source_key": "staging/o/a.mp4",
                "source_format": "mp4",
                "duration_ms": 12000,
                "checkpoint_key": None,
                "attempt": 1,
                "stage": "validating",
            }
        ],
        # 2. heartbeat_studio_job
        [{"ok": True, "should_pause": True, "status": "running"}],
        # 3. commit_studio_job_result -> HTTPError with ASSET_DELETING
        urllib.error.HTTPError(
            url="https://example.supabase.co/rest/v1/rpc/commit_studio_job_result",
            code=400,
            msg="Bad Request",
            hdrs=None,  # type: ignore[arg-type]
            fp=io.BytesIO(json.dumps({"message": "ASSET_DELETING"}).encode("utf-8")),
        ),
    ]

    class _FakeResp:
        def __init__(self, data: Any) -> None:
            self._raw = json.dumps(data).encode("utf-8")

        def read(self) -> bytes:
            return self._raw

        def __enter__(self) -> _FakeResp:
            return self

        def __exit__(self, *_args: object) -> None:
            return None

    def fake_urlopen(req: urllib.request.Request, timeout: float = 15.0) -> Any:
        body = json.loads(req.data.decode("utf-8")) if req.data else None
        captured.append((req.get_method(), req.full_url, body, dict(req.header_items())))
        nxt = responses.pop(0)
        if isinstance(nxt, Exception):
            raise nxt
        return _FakeResp(nxt)

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)
    store = SupabaseStudioStore(url="https://example.supabase.co", secret_key="sb_secret_xyz")

    async def _run() -> None:
        claimed = await store.claim_next_studio_job(lease_seconds=60)
        assert claimed is not None
        assert claimed.context_id == "pti_basic"
        assert claimed.source_format == "mp4"

        hb = await store.heartbeat_studio_job(
            job_id=claimed.job_id,
            claim_token=claimed.claim_token,
            stage="stt",
            progress=105,  # must be clamped to 99
            lease_seconds=60,
        )
        assert hb == HeartbeatResult(ok=True, should_pause=True, status="running")

        with pytest.raises(StudioRpcError) as exc_info:
            await store.commit_studio_job_result(
                job_id=claimed.job_id,
                claim_token=claimed.claim_token,
                engine_version="whisper-cpp-small-id-q8",
                glossary_version="0.2.0",
                library_version="rs-lib-v1",
                rig_version="rs-humanoid-v1",
                manifest_key="manifests/o/a/j.json",
                checksum="abc",
                duration_ms=1000,
                segments=[],
            )
        assert exc_info.value.code == "ASSET_DELETING"
        assert exc_info.value.is_claim_lost is True

    asyncio.run(_run())

    assert captured[0][1].endswith("/rest/v1/rpc/claim_next_studio_job")
    assert captured[0][2] == {"p_lease_seconds": 60}
    assert captured[0][3]["Apikey"] == "sb_secret_xyz"
    assert captured[0][3]["Authorization"] == "Bearer sb_secret_xyz"
    assert captured[1][1].endswith("/rest/v1/rpc/heartbeat_studio_job")
    assert captured[1][2]["p_progress"] == 99  # never reports 100 before atomic commit
    assert captured[2][1].endswith("/rest/v1/rpc/commit_studio_job_result")


def test_app_lifespan_starts_cleanly_without_supabase_env(monkeypatch: pytest.MonkeyPatch):
    from fastapi.testclient import TestClient

    from app.main import app

    monkeypatch.delenv("SUPABASE_URL", raising=False)
    monkeypatch.delenv("SUPABASE_SECRET_KEY", raising=False)
    with TestClient(app) as client:
        res = client.get("/healthz")
        assert res.status_code == 200
        assert res.json() == {"status": "ok", "service": "ai"}
