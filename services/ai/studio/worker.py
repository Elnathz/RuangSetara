"""PostgreSQL-backed Studio background worker (WBS S3-02, TDD §12.2).

Consumes the service_role RPCs defined in migration 20261230000006_studio_job_queue_rpcs.sql:
- recover_expired_studio_jobs
- release_expired_studio_uploads
- claim_next_studio_job
- heartbeat_studio_job (15s cadence, live-priority should_pause signal)
- pause_studio_job_for_live (with atomic checkpoint)
- commit_studio_job_result (atomic manifest + segments commit)
- fail_studio_job (permanent vs transient classification)
- finalize_deleted_studio_asset (after private volume cleanup)

Never logs transcript text, user PII, or secrets (TDD §12.2).
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import shutil
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Protocol
from uuid import UUID

from live.segmenter import FRAME_MS
from stt.local import SpeechWorker
from studio.audio import (
    MAX_DURATION_SECONDS,
    StudioAbortedError,
    StudioMediaError,
    extract_normalized_wav,
)
from studio.manifest import (
    NoSpeechError,
    StudioCancelledError,
    StudioPausedError,
    build_manifest,
)
from translation.resolver import (
    Clip,
    Rule,
    UnknownContextError,
    load_contexts,
    load_glossary,
)

logger = logging.getLogger(__name__)

DEFAULT_POLL_INTERVAL_SECONDS = 3.0
DEFAULT_MAINTENANCE_INTERVAL_SECONDS = 15.0
DEFAULT_HEARTBEAT_INTERVAL_SECONDS = 15.0
DEFAULT_LEASE_SECONDS = 60
DEFAULT_MAX_AUTO_ATTEMPTS = 2
DEFAULT_UPLOAD_TTL_MINUTES = 20
DEFAULT_PAUSE_GRACE_SECONDS = 5.0
MAX_BACKOFF_SECONDS = 30.0
CHECKPOINT_SCHEMA_VERSION = 1

_NON_FATAL_CLAIM_LOSS_CODES = frozenset(
    {"ASSET_DELETING", "JOB_NOT_RUNNING", "STALE_CLAIM", "LEASE_EXPIRED", "RESOURCE_NOT_FOUND"}
)


class StudioRpcError(RuntimeError):
    """Error returned by Supabase PostgREST RPC or REST endpoint."""

    def __init__(self, status_code: int, code: str, message: str) -> None:
        super().__init__(f"{code}: {message}")
        self.status_code = status_code
        self.code = code
        self.message = message

    @property
    def is_claim_lost(self) -> bool:
        return self.code in _NON_FATAL_CLAIM_LOSS_CODES


@dataclass(frozen=True)
class ClaimedStudioJob:
    job_id: UUID
    claim_token: UUID
    asset_id: UUID
    owner_id: UUID
    context_id: str
    source_key: str
    source_format: str
    duration_ms: int | None
    checkpoint_key: str | None
    attempt: int
    stage: str | None


@dataclass(frozen=True)
class HeartbeatResult:
    ok: bool
    should_pause: bool
    status: str


@dataclass(frozen=True)
class PendingDeletionAsset:
    asset_id: UUID
    owner_id: UUID
    source_key: str | None
    source_format: str | None


@dataclass(frozen=True)
class StudioCatalog:
    allowed_contexts: frozenset[str]
    rules: tuple[Rule, ...]
    clips: Mapping[str, Clip]
    glossary_version: str


@dataclass(frozen=True)
class StudioWorkerConfig:
    media_root: Path
    engine_version: str = "whisper-cpp-small-id-q8"
    rig_version: str = "rs-humanoid-v1"
    library_version: str = "rs-lib-v1"
    variant: str = "bisindo"
    poll_interval_seconds: float = DEFAULT_POLL_INTERVAL_SECONDS
    maintenance_interval_seconds: float = DEFAULT_MAINTENANCE_INTERVAL_SECONDS
    heartbeat_interval_seconds: float = DEFAULT_HEARTBEAT_INTERVAL_SECONDS
    lease_seconds: int = DEFAULT_LEASE_SECONDS
    max_auto_attempts: int = DEFAULT_MAX_AUTO_ATTEMPTS
    upload_ttl_minutes: int = DEFAULT_UPLOAD_TTL_MINUTES
    pause_grace_seconds: float = DEFAULT_PAUSE_GRACE_SECONDS
    stt_cpu_threads: int = 2

    @classmethod
    def from_env(cls) -> StudioWorkerConfig:
        media_root = Path(os.getenv("MEDIA_ROOT", "/data/media")).resolve()

        def _float_env(name: str, default: float, lo: float, hi: float) -> float:
            raw = os.getenv(name, "").strip()
            if not raw:
                return default
            try:
                return min(hi, max(lo, float(raw)))
            except ValueError:
                return default

        def _int_env(name: str, default: int, lo: int, hi: int) -> int:
            raw = os.getenv(name, "").strip()
            if not raw:
                return default
            try:
                return min(hi, max(lo, int(raw)))
            except ValueError:
                return default

        return cls(
            media_root=media_root,
            engine_version=os.getenv("STUDIO_ENGINE_VERSION", "").strip()
            or "whisper-cpp-small-id-q8",
            rig_version=os.getenv("RIG_VERSION", "").strip() or "rs-humanoid-v1",
            library_version=os.getenv("LIBRARY_VERSION", "").strip() or "rs-lib-v1",
            variant=os.getenv("SIGN_VARIANT", "").strip() or "bisindo",
            poll_interval_seconds=_float_env(
                "STUDIO_POLL_INTERVAL_SECONDS", DEFAULT_POLL_INTERVAL_SECONDS, 0.5, 15.0
            ),
            maintenance_interval_seconds=_float_env(
                "STUDIO_MAINTENANCE_INTERVAL_SECONDS",
                DEFAULT_MAINTENANCE_INTERVAL_SECONDS,
                2.0,
                120.0,
            ),
            heartbeat_interval_seconds=_float_env(
                "STUDIO_HEARTBEAT_INTERVAL_SECONDS",
                DEFAULT_HEARTBEAT_INTERVAL_SECONDS,
                2.0,
                45.0,
            ),
            lease_seconds=_int_env("STUDIO_LEASE_SECONDS", DEFAULT_LEASE_SECONDS, 15, 300),
            max_auto_attempts=_int_env(
                "STUDIO_MAX_AUTO_ATTEMPTS", DEFAULT_MAX_AUTO_ATTEMPTS, 1, 5
            ),
            upload_ttl_minutes=_int_env(
                "STUDIO_UPLOAD_TTL_MINUTES", DEFAULT_UPLOAD_TTL_MINUTES, 1, 120
            ),
            pause_grace_seconds=_float_env(
                "STUDIO_PAUSE_GRACE_SECONDS", DEFAULT_PAUSE_GRACE_SECONDS, 0.5, 30.0
            ),
            stt_cpu_threads=_int_env("STT_CPU_THREADS", 2, 1, 4),
        )


class StudioQueueStore(Protocol):
    async def recover_expired_studio_jobs(self, *, max_auto_attempts: int = 2) -> list[dict[str, Any]]: ...
    async def release_expired_studio_uploads(self, *, ttl_minutes: int = 20) -> dict[str, Any]: ...
    async def claim_next_studio_job(self, *, lease_seconds: int = 60) -> ClaimedStudioJob | None: ...
    async def heartbeat_studio_job(
        self,
        *,
        job_id: UUID,
        claim_token: UUID,
        stage: str | None = None,
        progress: int | None = None,
        checkpoint_key: str | None = None,
        lease_seconds: int = 60,
    ) -> HeartbeatResult: ...
    async def pause_studio_job_for_live(
        self,
        *,
        job_id: UUID,
        claim_token: UUID,
        checkpoint_key: str | None = None,
        progress: int | None = None,
    ) -> str: ...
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
        segments: Sequence[Mapping[str, Any]],
    ) -> dict[str, Any]: ...
    async def fail_studio_job(
        self,
        *,
        job_id: UUID,
        claim_token: UUID,
        error_code: str,
        is_transient: bool = False,
        max_auto_attempts: int = 2,
    ) -> dict[str, Any]: ...
    async def get_next_result_version(self, *, asset_id: UUID) -> int: ...
    async def list_pending_deletions(self, *, limit: int = 20) -> list[PendingDeletionAsset]: ...
    async def finalize_deleted_studio_asset(self, *, asset_id: UUID) -> int: ...


def _extract_rpc_error_code(raw_message: str) -> str:
    for known in (
        "ASSET_DELETING",
        "JOB_NOT_RUNNING",
        "STALE_CLAIM",
        "LEASE_EXPIRED",
        "RESOURCE_NOT_FOUND",
        "INVALID_STATE",
        "INVALID_STAGE",
        "EMPTY_SEGMENTS",
        "OVERLAPPING_SEGMENTS",
        "INVALID_SEGMENT_TIMING",
        "INVALID_SEGMENT_MODE",
        "INVALID_SEGMENT_CUES",
        "INVALID_CUE_TIMING",
        "INVALID_INPUT",
    ):
        if known in raw_message:
            return known
    return "RPC_ERROR"


class SupabaseStudioStore:
    """Service-role PostgREST adapter for Studio queue RPCs and cleanup queries."""

    def __init__(self, *, url: str, secret_key: str, timeout_seconds: float = 15.0) -> None:
        self._url = url.strip().rstrip("/")
        self._secret = secret_key.strip()
        self._timeout = max(2.0, float(timeout_seconds))
        if not self._url or not self._secret:
            raise ValueError("SUPABASE_URL and SUPABASE_SECRET_KEY are required")

    @classmethod
    def from_env(cls) -> SupabaseStudioStore | None:
        url = os.getenv("SUPABASE_URL", "").strip()
        secret = os.getenv("SUPABASE_SECRET_KEY", "").strip()
        if not url or not secret:
            return None
        return cls(url=url, secret_key=secret)

    def _request_sync(
        self,
        method: str,
        path: str,
        *,
        payload: dict[str, Any] | None = None,
    ) -> Any:
        endpoint = f"{self._url}{path}"
        body = json.dumps(payload).encode("utf-8") if payload is not None else None
        headers = {
            "Accept": "application/json",
            "apikey": self._secret,
            "Authorization": f"Bearer {self._secret}",
        }
        if body is not None:
            headers["Content-Type"] = "application/json"
        req = urllib.request.Request(endpoint, data=body, method=method, headers=headers)
        try:
            with urllib.request.urlopen(req, timeout=self._timeout) as resp:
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
            raise StudioRpcError(exc.code, _extract_rpc_error_code(msg), msg) from exc
        except Exception as exc:
            raise StudioRpcError(0, "NETWORK_ERROR", type(exc).__name__) from exc

    async def _rpc(self, name: str, payload: dict[str, Any]) -> Any:
        return await asyncio.to_thread(self._request_sync, "POST", f"/rest/v1/rpc/{name}", payload=payload)

    async def _get(self, path: str) -> Any:
        return await asyncio.to_thread(self._request_sync, "GET", path)

    async def recover_expired_studio_jobs(self, *, max_auto_attempts: int = 2) -> list[dict[str, Any]]:
        rows = await self._rpc(
            "recover_expired_studio_jobs",
            {"p_max_auto_attempts": max_auto_attempts},
        )
        return rows if isinstance(rows, list) else []

    async def release_expired_studio_uploads(self, *, ttl_minutes: int = 20) -> dict[str, Any]:
        rows = await self._rpc(
            "release_expired_studio_uploads",
            {"p_ttl_minutes": ttl_minutes},
        )
        if isinstance(rows, list) and rows and isinstance(rows[0], dict):
            return rows[0]
        if isinstance(rows, dict):
            return rows
        return {"released_count": 0, "released_bytes": 0}

    async def claim_next_studio_job(self, *, lease_seconds: int = 60) -> ClaimedStudioJob | None:
        rows = await self._rpc("claim_next_studio_job", {"p_lease_seconds": lease_seconds})
        row = rows[0] if isinstance(rows, list) and rows else (rows if isinstance(rows, dict) else None)
        if not isinstance(row, dict) or not row.get("job_id"):
            return None
        return ClaimedStudioJob(
            job_id=UUID(str(row["job_id"])),
            claim_token=UUID(str(row["claim_token"])),
            asset_id=UUID(str(row["asset_id"])),
            owner_id=UUID(str(row["owner_id"])),
            context_id=str(row.get("context_id") or "general").strip() or "general",
            source_key=str(row.get("source_key") or "").strip(),
            source_format=str(row.get("source_format") or "").strip().lower(),
            duration_ms=int(row["duration_ms"]) if row.get("duration_ms") is not None else None,
            checkpoint_key=(
                str(row["checkpoint_key"]).strip()
                if row.get("checkpoint_key") is not None and str(row["checkpoint_key"]).strip()
                else None
            ),
            attempt=int(row.get("attempt") or 1),
            stage=str(row["stage"]).strip() if row.get("stage") else None,
        )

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
        clamped_progress = None if progress is None else max(0, min(99, int(progress)))
        rows = await self._rpc(
            "heartbeat_studio_job",
            {
                "p_job_id": str(job_id),
                "p_claim_token": str(claim_token),
                "p_stage": stage,
                "p_progress": clamped_progress,
                "p_checkpoint_key": checkpoint_key,
                "p_lease_seconds": lease_seconds,
            },
        )
        row = rows[0] if isinstance(rows, list) and rows else (rows if isinstance(rows, dict) else {})
        return HeartbeatResult(
            ok=bool(row.get("ok", False)),
            should_pause=bool(row.get("should_pause", False)),
            status=str(row.get("status") or "unknown"),
        )

    async def pause_studio_job_for_live(
        self,
        *,
        job_id: UUID,
        claim_token: UUID,
        checkpoint_key: str | None = None,
        progress: int | None = None,
    ) -> str:
        clamped_progress = None if progress is None else max(0, min(99, int(progress)))
        rows = await self._rpc(
            "pause_studio_job_for_live",
            {
                "p_job_id": str(job_id),
                "p_claim_token": str(claim_token),
                "p_checkpoint_key": checkpoint_key,
                "p_progress": clamped_progress,
            },
        )
        row = rows[0] if isinstance(rows, list) and rows else (rows if isinstance(rows, dict) else {})
        return str(row.get("status") or "paused")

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
        segments: Sequence[Mapping[str, Any]],
    ) -> dict[str, Any]:
        rows = await self._rpc(
            "commit_studio_job_result",
            {
                "p_job_id": str(job_id),
                "p_claim_token": str(claim_token),
                "p_engine_version": engine_version,
                "p_glossary_version": glossary_version,
                "p_library_version": library_version,
                "p_rig_version": rig_version,
                "p_manifest_key": manifest_key,
                "p_checksum": checksum,
                "p_duration_ms": int(duration_ms),
                "p_segments": list(segments),
            },
        )
        row = rows[0] if isinstance(rows, list) and rows else (rows if isinstance(rows, dict) else {})
        return dict(row)

    async def fail_studio_job(
        self,
        *,
        job_id: UUID,
        claim_token: UUID,
        error_code: str,
        is_transient: bool = False,
        max_auto_attempts: int = 2,
    ) -> dict[str, Any]:
        rows = await self._rpc(
            "fail_studio_job",
            {
                "p_job_id": str(job_id),
                "p_claim_token": str(claim_token),
                "p_error_code": error_code,
                "p_is_transient": bool(is_transient),
                "p_max_auto_attempts": int(max_auto_attempts),
            },
        )
        row = rows[0] if isinstance(rows, list) and rows else (rows if isinstance(rows, dict) else {})
        return dict(row)

    async def get_next_result_version(self, *, asset_id: UUID) -> int:
        query = urllib.parse.urlencode({
            "select": "version",
            "asset_id": f"eq.{asset_id}",
            "order": "version.desc",
            "limit": "1",
        })
        try:
            rows = await self._get(f"/rest/v1/studio_results?{query}")
        except StudioRpcError:
            return 1
        if isinstance(rows, list) and rows and isinstance(rows[0], dict):
            try:
                return max(1, int(rows[0]["version"]) + 1)
            except (TypeError, ValueError):
                return 1
        return 1

    async def list_pending_deletions(self, *, limit: int = 20) -> list[PendingDeletionAsset]:
        query = urllib.parse.urlencode({
            "select": "id,owner_id,source_key,source_format",
            "status": "eq.deleting",
            "order": "deleted_at.asc.nullslast",
            "limit": str(max(1, min(100, int(limit)))),
        })
        rows = await self._get(f"/rest/v1/studio_assets?{query}")
        if not isinstance(rows, list):
            return []
        result: list[PendingDeletionAsset] = []
        for row in rows:
            if not isinstance(row, dict) or not row.get("id") or not row.get("owner_id"):
                continue
            try:
                result.append(
                    PendingDeletionAsset(
                        asset_id=UUID(str(row["id"])),
                        owner_id=UUID(str(row["owner_id"])),
                        source_key=str(row["source_key"]).strip() if row.get("source_key") else None,
                        source_format=(
                            str(row["source_format"]).strip().lower()
                            if row.get("source_format")
                            else None
                        ),
                    )
                )
            except ValueError:
                continue
        return result

    async def finalize_deleted_studio_asset(self, *, asset_id: UUID) -> int:
        rows = await self._rpc("finalize_deleted_studio_asset", {"p_asset_id": str(asset_id)})
        row = rows[0] if isinstance(rows, list) and rows else (rows if isinstance(rows, dict) else {})
        try:
            return int(row.get("released_bytes") or 0)
        except (TypeError, ValueError):
            return 0


def resolve_media_path(media_root: Path, relative_key: str) -> Path:
    """Resolve a relative key strictly inside media_root (rejecting traversal and escapes)."""
    key = (relative_key or "").strip()
    if (
        not key
        or "\x00" in key
        or key.startswith("/")
        or key.startswith("\\")
        or (len(key) >= 2 and key[1] == ":")
    ):
        raise StudioMediaError("UNSUPPORTED_MEDIA", "Jalur sumber Studio tidak valid.")
    root = media_root.resolve(strict=False)
    candidate = (root / key).resolve(strict=False)
    if candidate == root or not candidate.is_relative_to(root):
        raise StudioMediaError("UNSUPPORTED_MEDIA", "Jalur sumber Studio keluar dari volume privat.")
    return candidate


def _catalog_dir() -> Path:
    root = Path(__file__).resolve().parents[1]
    candidate = root / "assets" / "catalog"
    if candidate.is_dir():
        return candidate
    return root.parents[1] / "assets" / "catalog"


def _load_approved_clips(path: Path | None) -> dict[str, Clip]:
    if path is None or not path.is_file():
        return {}
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {}
    entries = raw.get("clips") if isinstance(raw, dict) else raw
    if not isinstance(entries, list):
        return {}
    clips: dict[str, Clip] = {}
    for item in entries:
        if not isinstance(item, dict):
            continue
        gloss_id = str(item.get("gloss_id") or "").strip()
        clip_id = str(item.get("clip_id") or "").strip()
        review_status = str(item.get("review_status") or "").strip()
        duration_ms = item.get("duration_ms")
        rig_version = str(item.get("rig_version") or "").strip()
        library_version = str(item.get("library_version") or "").strip()
        variant = str(item.get("variant") or "").strip()
        if (
            not gloss_id
            or not clip_id
            or review_status != "approved"
            or type(duration_ms) is not int
            or duration_ms <= 0
            or not rig_version
            or not library_version
            or not variant
        ):
            continue
        clips[gloss_id] = Clip(
            clip_id=clip_id,
            duration_ms=duration_ms,
            rig_version=rig_version,
            library_version=library_version,
            variant=variant,
            review_status=review_status,
        )
    return clips


def load_default_catalog() -> StudioCatalog:
    catalog = _catalog_dir()
    contexts_path = catalog / "contexts.json"
    glossary_path = catalog / "glossary.jsonl"
    if not contexts_path.is_file() or not glossary_path.is_file():
        return StudioCatalog(
            allowed_contexts=frozenset({"general"}),
            rules=(),
            clips={},
            glossary_version="0.2.0",
        )
    registry = load_contexts(contexts_path)
    rules = load_glossary(
        glossary_path,
        allowed_contexts=registry.context_ids,
        default_variant=os.getenv("SIGN_VARIANT", "").strip() or "bisindo",
    )
    clips_env = os.getenv("RS_ANIMATION_MANIFEST", "").strip()
    clips_path = Path(clips_env) if clips_env else (catalog / "clips.json")
    clips = _load_approved_clips(clips_path)
    return StudioCatalog(
        allowed_contexts=registry.readable_context_ids,
        rules=rules,
        clips=clips,
        glossary_version=registry.version,
    )


def _sha256_file_sync(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while chunk := handle.read(65_536):
            digest.update(chunk)
    return digest.hexdigest()


def _atomic_write_bytes_sync(target: Path, data: bytes) -> None:
    target.parent.mkdir(parents=True, exist_ok=True)
    tmp = target.with_name(f".{target.name}.tmp")
    try:
        with tmp.open("wb") as handle:
            handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, target)
    except Exception:
        try:
            tmp.unlink(missing_ok=True)
        except OSError:
            pass
        raise


def _safe_unlink(path: Path | None) -> None:
    if path is None:
        return
    try:
        path.unlink(missing_ok=True)
    except OSError:
        pass


def _safe_rmtree(path: Path, media_root: Path) -> None:
    root = media_root.resolve(strict=False)
    resolved = path.resolve(strict=False)
    if resolved == root or not resolved.is_relative_to(root):
        return
    shutil.rmtree(resolved, ignore_errors=True)


def _strict_unlink(path: Path) -> None:
    path.unlink(missing_ok=True)


def _strict_rmtree(path: Path, media_root: Path) -> None:
    root = media_root.resolve(strict=False)
    resolved = path.resolve(strict=False)
    if resolved == root or not resolved.is_relative_to(root):
        raise StudioMediaError(
            "INVALID_SOURCE_KEY",
            f"Refusing to remove directory outside media root: {path}",
        )
    try:
        shutil.rmtree(resolved)
    except FileNotFoundError:
        return


@dataclass
class _JobRuntimeState:
    stage: str = "validating"
    progress: int = 0
    checkpoint_key: str | None = None


class StudioWorker:
    """Claims and processes queued/paused Studio jobs with Live preemption and cleanup."""

    def __init__(
        self,
        *,
        store: StudioQueueStore,
        config: StudioWorkerConfig,
        speech_worker: SpeechWorker | None = None,
        transcribe: Callable[[bytes], Awaitable[str | None]] | None = None,
        catalog_loader: Callable[[], StudioCatalog] = load_default_catalog,
        audio_extractor: Callable[..., Any] = extract_normalized_wav,
    ) -> None:
        self._store = store
        self._config = config
        self._speech_worker = speech_worker or SpeechWorker()
        self._transcribe = transcribe or self._speech_worker.studio
        self._catalog_loader = catalog_loader
        self._audio_extractor = audio_extractor
        self._stop_event = asyncio.Event()
        self._last_maintenance_mono = 0.0

    def request_stop(self) -> None:
        self._stop_event.set()

    async def run_maintenance(self) -> None:
        """Reap expired leases, expire stale upload reservations, and clean deleting assets."""
        try:
            recovered = await self._store.recover_expired_studio_jobs(
                max_auto_attempts=self._config.max_auto_attempts
            )
            if recovered:
                logger.info("studio.maintenance recovered_expired_jobs=%d", len(recovered))
        except StudioRpcError as exc:
            logger.warning("studio.maintenance recover_expired failed status=%s code=%s", exc.status_code, exc.code)

        try:
            released = await self._store.release_expired_studio_uploads(
                ttl_minutes=self._config.upload_ttl_minutes
            )
            if int(released.get("released_count") or 0) > 0:
                logger.info(
                    "studio.maintenance expired_uploads=%s released_bytes=%s",
                    released.get("released_count"),
                    released.get("released_bytes"),
                )
        except StudioRpcError as exc:
            logger.warning("studio.maintenance release_uploads failed status=%s code=%s", exc.status_code, exc.code)

        await self.cleanup_deleting_assets()
        await asyncio.to_thread(self._cleanup_stale_tmp_files)

    def _cleanup_stale_tmp_files(self, *, max_age_seconds: float = 3600.0) -> None:
        tmp_dir = self._config.media_root / "tmp"
        if not tmp_dir.is_dir():
            return
        cutoff = time.time() - max_age_seconds
        for path in tmp_dir.glob("*.16k.wav*"):
            try:
                if path.is_file() and path.stat().st_mtime < cutoff:
                    path.unlink(missing_ok=True)
            except OSError:
                pass

    async def cleanup_deleting_assets(self) -> int:
        """Delete private source/checkpoint/manifest files for deleting assets and finalize DB."""
        cleaned = 0
        try:
            pending = await self._store.list_pending_deletions()
        except StudioRpcError as exc:
            logger.warning("studio.cleanup list_pending failed status=%s code=%s", exc.status_code, exc.code)
            return 0

        media_root = self._config.media_root
        for item in pending:
            owner_str = str(item.owner_id)
            asset_str = str(item.asset_id)
            checkpoints_dir = media_root / "checkpoints" / owner_str / asset_str
            manifests_dir = media_root / "manifests" / owner_str / asset_str
            staging_dir = media_root / "staging" / owner_str

            def _delete_asset_files(
                _item: PendingDeletionAsset = item,
                _asset_str: str = asset_str,
                _checkpoints_dir: Path = checkpoints_dir,
                _manifests_dir: Path = manifests_dir,
                _staging_dir: Path = staging_dir,
            ) -> None:
                if _item.source_key:
                    src = resolve_media_path(media_root, _item.source_key)
                    _strict_unlink(src)
                _strict_rmtree(_checkpoints_dir, media_root)
                _strict_rmtree(_manifests_dir, media_root)
                if _staging_dir.exists():
                    for part in _staging_dir.glob(f".{_asset_str}.*.part"):
                        _strict_unlink(part)

            try:
                await asyncio.to_thread(_delete_asset_files)
            except (StudioMediaError, OSError) as exc:
                logger.warning(
                    "studio.cleanup file_delete_failed asset_id=%s err=%s; deferring finalization",
                    item.asset_id,
                    exc,
                )
                continue

            try:
                released_bytes = await self._store.finalize_deleted_studio_asset(
                    asset_id=item.asset_id
                )
                cleaned += 1
                logger.info(
                    "studio.cleanup finalized asset_id=%s released_bytes=%d",
                    item.asset_id,
                    released_bytes,
                )
            except StudioRpcError as exc:
                logger.warning(
                    "studio.cleanup finalize failed asset_id=%s code=%s",
                    item.asset_id,
                    exc.code,
                )
        return cleaned

    async def run_once(self) -> bool:
        """Claim and process at most one Studio job. Returns True if a job was claimed."""
        job = await self._store.claim_next_studio_job(lease_seconds=self._config.lease_seconds)
        if job is None:
            return False
        await self.process_job(job)
        return True

    async def run_forever(self) -> None:
        """Main polling loop with maintenance ticks and exponential DB backoff."""
        backoff = 0.0
        while not self._stop_event.is_set():
            now_mono = time.monotonic()
            if (
                now_mono - self._last_maintenance_mono
                >= self._config.maintenance_interval_seconds
            ):
                await self.run_maintenance()
                self._last_maintenance_mono = time.monotonic()

            try:
                claimed = await self.run_once()
                backoff = 0.0
                if claimed:
                    continue
                delay = self._config.poll_interval_seconds
            except asyncio.CancelledError:
                raise
            except StudioRpcError as exc:
                backoff = 2.0 if backoff <= 0 else min(MAX_BACKOFF_SECONDS, backoff * 2.0)
                logger.warning(
                    "studio.worker poll rpc error status=%s code=%s backoff=%.1fs",
                    exc.status_code,
                    exc.code,
                    backoff,
                )
                delay = backoff
            except Exception as exc:
                backoff = 2.0 if backoff <= 0 else min(MAX_BACKOFF_SECONDS, backoff * 2.0)
                logger.warning(
                    "studio.worker unexpected error type=%s backoff=%.1fs",
                    type(exc).__name__,
                    backoff,
                )
                delay = backoff

            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=delay)
            except TimeoutError:
                pass

    def _checkpoint_key_for(self, job: ClaimedStudioJob) -> str:
        return f"checkpoints/{job.owner_id}/{job.asset_id}/{job.job_id}.json"

    def _manifest_key_for(self, job: ClaimedStudioJob) -> str:
        return f"manifests/{job.owner_id}/{job.asset_id}/{job.job_id}.json"

    def _temp_wav_path_for(self, job: ClaimedStudioJob) -> Path:
        return self._config.media_root / "tmp" / f"{job.job_id}.16k.wav"

    def _load_valid_checkpoint(
        self,
        job: ClaimedStudioJob,
        *,
        source_checksum: str,
        glossary_version: str,
    ) -> tuple[int, list[dict[str, Any]]]:
        if not job.checkpoint_key:
            return 0, []
        try:
            cp_path = resolve_media_path(self._config.media_root, job.checkpoint_key)
            if not cp_path.is_file():
                return 0, []
            raw = json.loads(cp_path.read_text(encoding="utf-8"))
        except Exception:
            logger.warning("studio.checkpoint unreadable job_id=%s", job.job_id)
            return 0, []

        if not isinstance(raw, dict):
            return 0, []
        if (
            raw.get("schema_version") != CHECKPOINT_SCHEMA_VERSION
            or raw.get("asset_id") != str(job.asset_id)
            or raw.get("source_checksum") != source_checksum
            or raw.get("context_id") != job.context_id
            or raw.get("engine_version") != self._config.engine_version
            or raw.get("glossary_version") != glossary_version
            or raw.get("rig_version") != self._config.rig_version
            or raw.get("library_version") != self._config.library_version
            or raw.get("variant") != self._config.variant
        ):
            logger.info("studio.checkpoint mismatch_ignored job_id=%s", job.job_id)
            return 0, []

        cursor_ms = raw.get("cursor_ms")
        resolved = raw.get("resolved")
        if (
            type(cursor_ms) is not int
            or cursor_ms < 0
            or cursor_ms % FRAME_MS != 0
            or not isinstance(resolved, list)
        ):
            return 0, []
        return cursor_ms, resolved

    async def _write_checkpoint(
        self,
        job: ClaimedStudioJob,
        *,
        source_checksum: str,
        glossary_version: str,
        cursor_ms: int,
        resolved: list[dict[str, Any]],
    ) -> str:
        cp_key = self._checkpoint_key_for(job)
        cp_path = resolve_media_path(self._config.media_root, cp_key)
        payload = {
            "schema_version": CHECKPOINT_SCHEMA_VERSION,
            "asset_id": str(job.asset_id),
            "job_id": str(job.job_id),
            "source_checksum": source_checksum,
            "context_id": job.context_id,
            "engine_version": self._config.engine_version,
            "glossary_version": glossary_version,
            "rig_version": self._config.rig_version,
            "library_version": self._config.library_version,
            "variant": self._config.variant,
            "cursor_ms": cursor_ms,
            "resolved": resolved,
        }
        encoded = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        await asyncio.to_thread(_atomic_write_bytes_sync, cp_path, encoded)
        return cp_key

    async def process_job(self, job: ClaimedStudioJob) -> None:
        started = time.monotonic()
        state = _JobRuntimeState(
            stage="validating",
            progress=5,
            checkpoint_key=job.checkpoint_key,
        )
        cancel_event = asyncio.Event()
        pause_event = asyncio.Event()
        hb_stop = asyncio.Event()
        temp_wav = self._temp_wav_path_for(job)
        manifest_path: Path | None = None
        source_checksum = ""
        glossary_version = "0.2.0"

        async def _send_heartbeat(
            *,
            stage: str | None = None,
            progress: int | None = None,
            checkpoint_key: str | None = None,
        ) -> HeartbeatResult | None:
            if stage is not None:
                state.stage = stage
            if progress is not None:
                state.progress = max(0, min(99, int(progress)))
            if checkpoint_key is not None:
                state.checkpoint_key = checkpoint_key
            try:
                res = await self._store.heartbeat_studio_job(
                    job_id=job.job_id,
                    claim_token=job.claim_token,
                    stage=state.stage,
                    progress=state.progress,
                    checkpoint_key=state.checkpoint_key,
                    lease_seconds=self._config.lease_seconds,
                )
            except StudioRpcError as exc:
                if exc.is_claim_lost:
                    cancel_event.set()
                else:
                    logger.warning(
                        "studio.heartbeat error job_id=%s status=%s code=%s",
                        job.job_id,
                        exc.status_code,
                        exc.code,
                    )
                return None

            if not res.ok:
                logger.info("studio.heartbeat stopped job_id=%s status=%s", job.job_id, res.status)
                cancel_event.set()
            elif res.should_pause:
                pause_event.set()
            return res

        async def _heartbeat_loop() -> None:
            while not hb_stop.is_set() and not cancel_event.is_set():
                try:
                    await asyncio.wait_for(
                        hb_stop.wait(),
                        timeout=self._config.heartbeat_interval_seconds,
                    )
                    return
                except TimeoutError:
                    await _send_heartbeat()

        async def _check_cancel_only() -> None:
            if cancel_event.is_set() or self._stop_event.is_set():
                raise StudioCancelledError("Studio job cancelled or worker stopping")

        async def _check_control_before_stage(
            cursor_ms: int = 0,
            prior_resolved: Sequence[Mapping[str, Any]] = (),
        ) -> None:
            await _check_cancel_only()
            if pause_event.is_set():
                raise StudioPausedError(cursor_ms, [dict(item) for item in prior_resolved])

        async def _transcribe_with_control(pcm: bytes) -> str | None:
            if cancel_event.is_set() or self._stop_event.is_set():
                raise StudioCancelledError("Studio job cancelled")
            if pause_event.is_set():
                raise StudioPausedError(0, [])

            stt_task = asyncio.create_task(self._transcribe(pcm))
            cancel_wait = asyncio.create_task(cancel_event.wait())
            stop_wait = asyncio.create_task(self._stop_event.wait())
            pause_wait = asyncio.create_task(pause_event.wait())
            try:
                done, _ = await asyncio.wait(
                    {stt_task, cancel_wait, stop_wait, pause_wait},
                    return_when=asyncio.FIRST_COMPLETED,
                )
                if stt_task in done:
                    return stt_task.result()

                if cancel_wait in done or stop_wait in done:
                    stt_task.cancel()
                    await asyncio.gather(stt_task, return_exceptions=True)
                    raise StudioCancelledError("Studio job cancelled during STT")

                # Live priority pause requested while STT is in-flight or waiting on _studio_slot:
                # allow current bounded chunk a brief grace period to finish, else abort cleanly
                # so the worker pauses at the last completed checkpoint instead of blocking on Live.
                try:
                    done_grace, _ = await asyncio.wait(
                        {stt_task, cancel_wait, stop_wait},
                        timeout=self._config.pause_grace_seconds,
                        return_when=asyncio.FIRST_COMPLETED,
                    )
                except asyncio.CancelledError:
                    stt_task.cancel()
                    await asyncio.gather(stt_task, return_exceptions=True)
                    raise

                if cancel_wait in done_grace or stop_wait in done_grace:
                    stt_task.cancel()
                    await asyncio.gather(stt_task, return_exceptions=True)
                    raise StudioCancelledError("Studio job cancelled during pause grace")
                if stt_task in done_grace:
                    return stt_task.result()

                stt_task.cancel()
                await asyncio.gather(stt_task, return_exceptions=True)
                raise StudioPausedError(0, [])
            finally:
                for waiter in (cancel_wait, stop_wait, pause_wait):
                    if not waiter.done():
                        waiter.cancel()

        hb_task = asyncio.create_task(
            _heartbeat_loop(),
            name=f"rs-studio-hb-{job.job_id}",
        )
        try:
            logger.info(
                "studio.job start job_id=%s asset_id=%s attempt=%d context_id=%s",
                job.job_id,
                job.asset_id,
                job.attempt,
                job.context_id,
            )
            await _send_heartbeat(stage="validating", progress=5)
            await _check_control_before_stage()

            catalog = self._catalog_loader()
            glossary_version = catalog.glossary_version
            if job.context_id not in catalog.allowed_contexts:
                raise UnknownContextError(f"Unknown context_id: {job.context_id}")

            source_path = resolve_media_path(self._config.media_root, job.source_key)
            if not source_path.is_file():
                raise StudioMediaError(
                    "UNSUPPORTED_MEDIA",
                    "Berkas sumber Studio tidak tersedia di volume penyimpanan.",
                )

            source_checksum = await asyncio.to_thread(_sha256_file_sync, source_path)
            resume_from_ms, initial_resolved = await asyncio.to_thread(
                self._load_valid_checkpoint,
                job,
                source_checksum=source_checksum,
                glossary_version=glossary_version,
            )

            await _send_heartbeat(stage="extracting_audio", progress=10)
            await _check_control_before_stage(resume_from_ms, initial_resolved)

            def _should_abort_extract() -> bool:
                return cancel_event.is_set() or pause_event.is_set() or self._stop_event.is_set()

            normalized = await asyncio.to_thread(
                self._audio_extractor,
                source_path,
                temp_wav,
                expected_format=job.source_format or None,
                max_seconds=MAX_DURATION_SECONDS,
                thread_count=self._config.stt_cpu_threads,
                should_abort=_should_abort_extract,
            )

            await _check_control_before_stage(resume_from_ms, initial_resolved)

            if resume_from_ms > normalized.duration_ms:
                resume_from_ms = 0
                initial_resolved = []

            next_version = await self._store.get_next_result_version(asset_id=job.asset_id)

            await _send_heartbeat(stage="stt", progress=15)

            async def _on_progress(cursor_ms: int, total_ms: int) -> None:
                if total_ms > 0:
                    pct = 15 + int(75 * min(cursor_ms, total_ms) / total_ms)
                    state.progress = max(15, min(90, pct))

            async def _on_checkpoint(cursor_ms: int, resolved_items: list[dict[str, Any]]) -> None:
                cp_key = await self._write_checkpoint(
                    job,
                    source_checksum=source_checksum,
                    glossary_version=glossary_version,
                    cursor_ms=cursor_ms,
                    resolved=resolved_items,
                )
                state.checkpoint_key = cp_key

            async def _should_pause() -> bool:
                return pause_event.is_set()

            async def _should_cancel() -> bool:
                return cancel_event.is_set() or self._stop_event.is_set()

            manifest = await build_manifest(
                normalized.wav_path,
                asset_id=job.asset_id,
                result_version=next_version,
                engine_version=self._config.engine_version,
                context_id=job.context_id,
                allowed_contexts=catalog.allowed_contexts,
                glossary_version=glossary_version,
                variant=self._config.variant,
                rig_version=self._config.rig_version,
                library_version=self._config.library_version,
                rules=catalog.rules,
                clips=catalog.clips,
                transcribe=_transcribe_with_control,
                resume_from_ms=resume_from_ms,
                initial_resolved=initial_resolved,
                on_progress=_on_progress,
                on_checkpoint=_on_checkpoint,
                should_pause=_should_pause,
                should_cancel=_should_cancel,
            )

            # STT is complete; only abort if cancelled/deleting, never discard finished manifest on pause.
            await _send_heartbeat(stage="translating", progress=92)
            await _check_cancel_only()

            await _send_heartbeat(stage="saving_manifest", progress=95)
            await _check_cancel_only()

            manifest_key = self._manifest_key_for(job)
            manifest_path = resolve_media_path(self._config.media_root, manifest_key)
            manifest_bytes = json.dumps(
                manifest, ensure_ascii=False, separators=(",", ":")
            ).encode("utf-8")
            checksum = hashlib.sha256(manifest_bytes).hexdigest()
            await asyncio.to_thread(_atomic_write_bytes_sync, manifest_path, manifest_bytes)

            committed = await self._store.commit_studio_job_result(
                job_id=job.job_id,
                claim_token=job.claim_token,
                engine_version=self._config.engine_version,
                glossary_version=glossary_version,
                library_version=self._config.library_version,
                rig_version=self._config.rig_version,
                manifest_key=manifest_key,
                checksum=checksum,
                duration_ms=int(manifest["duration_ms"]),
                segments=manifest["segments"],
            )

            # Cleanup checkpoint after successful atomic commit.
            if state.checkpoint_key:
                try:
                    cp_path = resolve_media_path(self._config.media_root, state.checkpoint_key)
                    await asyncio.to_thread(_safe_unlink, cp_path)
                except StudioMediaError:
                    pass

            elapsed_ms = int((time.monotonic() - started) * 1000)
            logger.info(
                "studio.job ready job_id=%s asset_id=%s result_version=%s duration_ms=%s segments=%d elapsed_ms=%d",
                job.job_id,
                job.asset_id,
                committed.get("result_version"),
                manifest.get("duration_ms"),
                len(manifest.get("segments") or ()),
                elapsed_ms,
            )

        except StudioPausedError as paused:
            cp_key = state.checkpoint_key
            if source_checksum and (paused.cursor_ms > 0 or paused.resolved):
                try:
                    cp_key = await self._write_checkpoint(
                        job,
                        source_checksum=source_checksum,
                        glossary_version=glossary_version,
                        cursor_ms=paused.cursor_ms,
                        resolved=paused.resolved,
                    )
                except Exception as exc:
                    logger.warning(
                        "studio.job checkpoint_write_failed job_id=%s err=%s",
                        job.job_id,
                        type(exc).__name__,
                    )
            try:
                status = await self._store.pause_studio_job_for_live(
                    job_id=job.job_id,
                    claim_token=job.claim_token,
                    checkpoint_key=cp_key,
                    progress=state.progress,
                )
                logger.info(
                    "studio.job paused_for_live job_id=%s asset_id=%s cursor_ms=%d status=%s",
                    job.job_id,
                    job.asset_id,
                    paused.cursor_ms,
                    status,
                )
            except StudioRpcError as exc:
                if not exc.is_claim_lost:
                    logger.warning(
                        "studio.job pause_rpc_failed job_id=%s code=%s",
                        job.job_id,
                        exc.code,
                    )

        except (StudioCancelledError, StudioAbortedError):
            if pause_event.is_set() and not cancel_event.is_set() and not self._stop_event.is_set():
                # Aborted extraction because Live priority triggered pause before STT started.
                try:
                    await self._store.pause_studio_job_for_live(
                        job_id=job.job_id,
                        claim_token=job.claim_token,
                        checkpoint_key=state.checkpoint_key,
                        progress=state.progress,
                    )
                    logger.info("studio.job paused_during_extract job_id=%s", job.job_id)
                except StudioRpcError:
                    pass
            else:
                if manifest_path is not None:
                    await asyncio.to_thread(_safe_unlink, manifest_path)
                logger.info(
                    "studio.job cancelled job_id=%s asset_id=%s stage=%s",
                    job.job_id,
                    job.asset_id,
                    state.stage,
                )

        except NoSpeechError:
            await self._fail_safely(job, error_code="NO_SPEECH", is_transient=False, stage=state.stage)

        except StudioMediaError as exc:
            await self._fail_safely(
                job,
                error_code=exc.code,
                is_transient=exc.is_transient,
                stage=state.stage,
            )

        except UnknownContextError:
            await self._fail_safely(
                job,
                error_code="INTERNAL_ERROR",
                is_transient=False,
                stage=state.stage,
            )

        except StudioRpcError as exc:
            if manifest_path is not None:
                await asyncio.to_thread(_safe_unlink, manifest_path)
            if exc.is_claim_lost:
                logger.info(
                    "studio.job claim_lost job_id=%s stage=%s code=%s",
                    job.job_id,
                    state.stage,
                    exc.code,
                )
            else:
                await self._fail_safely(
                    job,
                    error_code="PROVIDER_UNAVAILABLE",
                    is_transient=True,
                    stage=state.stage,
                )

        except asyncio.CancelledError:
            if manifest_path is not None:
                await asyncio.to_thread(_safe_unlink, manifest_path)
            raise

        except Exception as exc:
            if manifest_path is not None:
                await asyncio.to_thread(_safe_unlink, manifest_path)
            logger.warning(
                "studio.job transient_error job_id=%s stage=%s err=%s",
                job.job_id,
                state.stage,
                type(exc).__name__,
            )
            await self._fail_safely(
                job,
                error_code="PROVIDER_UNAVAILABLE",
                is_transient=True,
                stage=state.stage,
            )

        finally:
            hb_stop.set()
            hb_task.cancel()
            await asyncio.gather(hb_task, return_exceptions=True)
            await asyncio.to_thread(_safe_unlink, temp_wav)

    async def _fail_safely(
        self,
        job: ClaimedStudioJob,
        *,
        error_code: str,
        is_transient: bool,
        stage: str,
    ) -> None:
        try:
            res = await self._store.fail_studio_job(
                job_id=job.job_id,
                claim_token=job.claim_token,
                error_code=error_code,
                is_transient=is_transient,
                max_auto_attempts=self._config.max_auto_attempts,
            )
            logger.info(
                "studio.job failed job_id=%s asset_id=%s stage=%s error_code=%s final_status=%s attempt=%s",
                job.job_id,
                job.asset_id,
                stage,
                error_code,
                res.get("final_status"),
                res.get("attempt"),
            )
        except StudioRpcError as exc:
            if not exc.is_claim_lost:
                logger.warning(
                    "studio.job fail_rpc_error job_id=%s error_code=%s rpc_code=%s",
                    job.job_id,
                    error_code,
                    exc.code,
                )


class StudioWorkerRunner:
    """Lifecycle wrapper for embedding StudioWorker into FastAPI lifespan safely."""

    def __init__(self, *, speech_worker: SpeechWorker | None = None) -> None:
        self._speech_worker = speech_worker or SpeechWorker()
        self._worker: StudioWorker | None = None
        self._task: asyncio.Task[None] | None = None

    @staticmethod
    def is_enabled_in_env() -> bool:
        raw = os.getenv("STUDIO_WORKER_ENABLED", "true").strip().lower()
        if raw in {"0", "false", "no", "off"}:
            return False
        return bool(
            os.getenv("SUPABASE_URL", "").strip()
            and os.getenv("SUPABASE_SECRET_KEY", "").strip()
        )

    async def start(self) -> bool:
        if self._task is not None and not self._task.done():
            return True
        if not self.is_enabled_in_env():
            return False
        store = SupabaseStudioStore.from_env()
        if store is None:
            return False
        config = StudioWorkerConfig.from_env()
        self._worker = StudioWorker(
            store=store,
            config=config,
            speech_worker=self._speech_worker,
        )
        self._task = asyncio.create_task(
            self._worker.run_forever(),
            name="rs-studio-worker",
        )
        logger.info("studio.worker started media_root=%s", config.media_root)
        return True

    async def stop(self) -> None:
        if self._worker is not None:
            self._worker.request_stop()
        if self._task is not None and not self._task.done():
            self._task.cancel()
            try:
                async with asyncio.timeout(5.0):
                    await asyncio.gather(self._task, return_exceptions=True)
            except TimeoutError:
                pass
        self._task = None
        self._worker = None


async def _run_cli() -> None:
    logging.basicConfig(
        level=os.getenv("LOG_LEVEL", "INFO").upper(),
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    store = SupabaseStudioStore.from_env()
    if store is None:
        raise SystemExit("SUPABASE_URL and SUPABASE_SECRET_KEY must be set")
    worker = StudioWorker(store=store, config=StudioWorkerConfig.from_env())
    await worker.run_forever()


if __name__ == "__main__":
    asyncio.run(_run_cli())
