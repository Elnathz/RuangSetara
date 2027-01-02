"""Internal Live bot session manager for RuangSetara AI (WBS S3-01)."""

from __future__ import annotations

import asyncio
import inspect
import logging
import os
from collections.abc import Callable, Mapping, Sequence
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any
from uuid import UUID

from live.session import BotSession, bot_session
from stt.local import SpeechWorker
from translation.resolver import Clip, Rule, load_contexts, load_glossary

logger = logging.getLogger(__name__)

BotSessionFactory = Callable[..., AbstractAsyncContextManager[BotSession]]
MAX_DISRUPTED_CACHE = 64
MAX_SEQ_WATERMARK_CACHE = 128
DEFAULT_STARTUP_TIMEOUT_SECONDS = 8.0
LIVE_V1_STATUSES = frozenset(
    {"idle", "listening", "translating", "signing", "text_only", "disrupted"}
)


def _catalog_dir() -> Path:
    root = Path(__file__).resolve().parents[1]
    candidate = root / "assets" / "catalog"
    if candidate.is_dir():
        return candidate
    return root.parents[1] / "assets" / "catalog"


def _load_default_catalog() -> tuple[tuple[Rule, ...], dict[str, Clip], str]:
    catalog = _catalog_dir()
    contexts_path = catalog / "contexts.json"
    glossary_path = catalog / "glossary.jsonl"
    if not contexts_path.is_file() or not glossary_path.is_file():
        return (), {}, "v1"
    registry = load_contexts(contexts_path)
    rules = load_glossary(
        glossary_path,
        allowed_contexts=registry.context_ids,
        default_variant="bisindo",
    )
    return rules, {}, registry.version


def _factory_accepts_kwarg(factory: Callable[..., Any], name: str) -> bool:
    try:
        sig = inspect.signature(factory)
    except (TypeError, ValueError):
        return False
    for param in sig.parameters.values():
        if param.kind == inspect.Parameter.VAR_KEYWORD or param.name == name:
            return True
    return False


@dataclass
class ActiveLiveBot:
    room_id: UUID
    room_epoch: int
    context_id: str
    bot_identity: str
    stop_event: asyncio.Event
    ready_event: asyncio.Event = field(default_factory=asyncio.Event)
    startup_error: list[BaseException] = field(default_factory=list)
    attempt_id: str | None = None
    generation: int = 0
    task: asyncio.Task[None] | None = None
    session: BotSession | None = None
    active_speaker_id: UUID | None = None
    speaker_epoch: int = 0
    last_seq: int | None = None
    recent_segments: list[dict[str, Any]] = field(default_factory=list)
    status: str = "disrupted"
    reason: str | None = "bot_error"


class SessionConflictError(ValueError):
    """Raised when a session start conflicts with a terminally closed room or stale epoch."""


class LiveBotManager:
    """Manages at most one active LiveKit AI bot session (MAX_ACTIVE_ROOMS = 1)."""

    def __init__(
        self,
        *,
        worker: SpeechWorker | None = None,
        session_factory: BotSessionFactory = bot_session,
        catalog_loader: Callable[[], tuple[Sequence[Rule], Mapping[str, Clip], str]] = _load_default_catalog,
        startup_timeout: float = DEFAULT_STARTUP_TIMEOUT_SECONDS,
    ) -> None:
        self._worker = worker or SpeechWorker()
        self._session_factory = session_factory
        self._catalog_loader = catalog_loader
        self._startup_timeout = max(0.05, float(startup_timeout))
        self._lock = asyncio.Lock()
        self._active: ActiveLiveBot | None = None
        self._generation: int = 0
        self._pending_start: tuple[int, UUID, int, str | None, asyncio.Event] | None = None
        self._last_disrupted: dict[UUID, dict[str, Any]] = {}
        self._epoch_high_water: dict[tuple[UUID, int], tuple[int, int]] = {}
        self._max_seen_epoch: dict[UUID, int] = {}
        self._closed_rooms: dict[UUID, int | None] = {}

    def _record_closed_room_locked(self, room_id: UUID, room_epoch: int | None) -> None:
        has_prev = room_id in self._closed_rooms
        prev = self._closed_rooms.pop(room_id, None)
        while len(self._closed_rooms) >= MAX_SEQ_WATERMARK_CACHE:
            oldest_key = next(iter(self._closed_rooms))
            self._closed_rooms.pop(oldest_key, None)
        if room_epoch is None or (has_prev and prev is None):
            self._closed_rooms[room_id] = None
        else:
            self._closed_rooms[room_id] = max(prev, room_epoch) if prev is not None else room_epoch

    def _is_room_closed_locked(self, room_id: UUID, room_epoch: int) -> bool:
        if room_id not in self._closed_rooms:
            return False
        closed_epoch = self._closed_rooms[room_id]
        return closed_epoch is None or room_epoch <= closed_epoch

    def _record_max_epoch_locked(self, room_id: UUID, room_epoch: int) -> None:
        prev = self._max_seen_epoch.pop(room_id, 0)
        while len(self._max_seen_epoch) >= MAX_SEQ_WATERMARK_CACHE:
            oldest_key = next(iter(self._max_seen_epoch))
            self._max_seen_epoch.pop(oldest_key, None)
        self._max_seen_epoch[room_id] = max(prev, room_epoch)

    def _record_seq_watermark_locked(self, record: ActiveLiveBot) -> None:
        self._sync_from_bridge(record)
        seq = record.last_seq if isinstance(record.last_seq, int) and record.last_seq > 0 else 0
        sp_epoch = record.speaker_epoch if isinstance(record.speaker_epoch, int) and record.speaker_epoch > 0 else 0
        if seq <= 0 and sp_epoch <= 0:
            return
        key = (record.room_id, record.room_epoch)
        prev_seq, prev_sp = self._epoch_high_water.pop(key, (0, 0))
        while len(self._epoch_high_water) >= MAX_SEQ_WATERMARK_CACHE:
            oldest_key = next(iter(self._epoch_high_water))
            self._epoch_high_water.pop(oldest_key, None)
        self._epoch_high_water[key] = (max(prev_seq, seq), max(prev_sp, sp_epoch))

    def _record_disrupted_locked(self, record: ActiveLiveBot) -> None:
        self._record_seq_watermark_locked(record)
        record.status = "disrupted"
        record.reason = "bot_error"
        self._last_disrupted.pop(record.room_id, None)
        while len(self._last_disrupted) >= MAX_DISRUPTED_CACHE:
            oldest_key = next(iter(self._last_disrupted))
            self._last_disrupted.pop(oldest_key, None)
        self._last_disrupted[record.room_id] = self._serialize(record)

    async def start_session(
        self,
        *,
        room_id: UUID,
        room_epoch: int,
        livekit_url: str,
        bot_token: str,
        participants: Sequence[UUID],
        context_id: str,
        attempt_id: str | None = None,
        provider_room: str | None = None,
    ) -> dict[str, Any]:
        coalesced_record: ActiveLiveBot | None = None
        coalesced_pending_done: asyncio.Event | None = None
        prev_task: asyncio.Task[None] | None = None
        my_gen = 0
        pending_done = asyncio.Event()

        async with self._lock:
            # 0. Reject terminally closed rooms BEFORE touching any active session.
            if self._is_room_closed_locked(room_id, room_epoch):
                raise SessionConflictError("Room has already been closed")

            # 1. Reject stale room_epoch BEFORE detaching or cancelling any active session.
            max_seen = self._max_seen_epoch.get(room_id, 0)
            if room_epoch < max_seen:
                raise SessionConflictError("Stale room_epoch cannot replace newer session")
            if (
                self._active is not None
                and self._active.room_id == room_id
                and room_epoch < self._active.room_epoch
            ):
                raise SessionConflictError("Stale room_epoch cannot replace newer session")
            if (
                self._pending_start is not None
                and self._pending_start[1] == room_id
                and room_epoch < self._pending_start[2]
            ):
                raise SessionConflictError("Stale room_epoch cannot replace newer session")

            # 2. Coalesce identical active OR in-flight startup for the same (room_id, room_epoch).
            if (
                self._active is not None
                and self._active.room_id == room_id
                and self._active.room_epoch == room_epoch
                and self._active.task is not None
                and not self._active.task.done()
                and not self._active.stop_event.is_set()
            ):
                if (
                    self._active.ready_event.is_set()
                    and self._active.session is not None
                    and not self._active.session.invalidated.is_set()
                ):
                    self._sync_from_bridge(self._active)
                    return self._serialize(self._active)
                if not self._active.ready_event.is_set():
                    coalesced_record = self._active
            elif (
                self._pending_start is not None
                and self._pending_start[1] == room_id
                and self._pending_start[2] == room_epoch
            ):
                coalesced_pending_done = self._pending_start[4]

            if coalesced_record is None and coalesced_pending_done is None:
                self._record_max_epoch_locked(room_id, room_epoch)
                self._generation += 1
                my_gen = self._generation
                self._pending_start = (my_gen, room_id, room_epoch, attempt_id, pending_done)

                if self._active is not None:
                    self._record_seq_watermark_locked(self._active)
                    prev_task = self._detach_locked(self._active)
                    self._active = None

        # Join an already-running identical startup (either awaiting previous cleanup or connecting).
        if coalesced_pending_done is not None:
            try:
                async with asyncio.timeout(self._startup_timeout):
                    await coalesced_pending_done.wait()
            except TimeoutError as exc:
                raise RuntimeError("Live bot startup timed out") from exc
            async with self._lock:
                if (
                    self._active is not None
                    and self._active.room_id == room_id
                    and self._active.room_epoch == room_epoch
                    and not self._active.stop_event.is_set()
                ):
                    coalesced_record = self._active
                else:
                    raise RuntimeError("Live bot startup was cancelled")

        if coalesced_record is not None:
            try:
                async with asyncio.timeout(self._startup_timeout):
                    await coalesced_record.ready_event.wait()
            except TimeoutError as exc:
                raise RuntimeError("Live bot startup timed out") from exc
            if coalesced_record.startup_error:
                err = coalesced_record.startup_error[0]
                if isinstance(err, ValueError):
                    raise err
                raise RuntimeError("Live bot failed to join room") from err
            async with self._lock:
                if (
                    self._active is coalesced_record
                    and not coalesced_record.stop_event.is_set()
                    and coalesced_record.session is not None
                    and not coalesced_record.session.invalidated.is_set()
                ):
                    self._sync_from_bridge(coalesced_record)
                    return self._serialize(coalesced_record)
                raise RuntimeError("Live bot startup was cancelled")

        if prev_task is not None:
            try:
                await self._await_stopped(prev_task)
            except BaseException:
                async with self._lock:
                    if self._pending_start is not None and self._pending_start[0] == my_gen:
                        self._pending_start = None
                    pending_done.set()
                raise

        async with self._lock:
            # Reject stale start if superseded by a newer start_session, stop_session, or shutdown.
            if self._generation != my_gen:
                pending_done.set()
                raise RuntimeError("Live bot startup was superseded or cancelled")

            self._pending_start = None
            try:
                rules, manifest, glossary_version = self._catalog_loader()
                rig_version = os.getenv("RIG_VERSION", "").strip() or "rs-humanoid-v1"
                library_version = os.getenv("LIBRARY_VERSION", "").strip() or "rs-lib-v1"
                variant = os.getenv("SIGN_VARIANT", "").strip() or "bisindo"
                initial_seq, initial_speaker_epoch = self._epoch_high_water.get(
                    (room_id, room_epoch), (0, 0)
                )

                stop_event = asyncio.Event()
                ready = asyncio.Event()
                record = ActiveLiveBot(
                    room_id=room_id,
                    room_epoch=room_epoch,
                    context_id=context_id,
                    bot_identity=f"rs-bot-{room_id}",
                    stop_event=stop_event,
                    ready_event=ready,
                    attempt_id=attempt_id,
                    generation=my_gen,
                    speaker_epoch=initial_speaker_epoch,
                    last_seq=initial_seq if initial_seq > 0 else None,
                )

                factory_kwargs: dict[str, Any] = {
                    "url": livekit_url,
                    "token": bot_token,
                    "room_id": room_id,
                    "room_epoch": room_epoch,
                    "participants": tuple(participants),
                    "context_id": context_id,
                    "worker": self._worker,
                    "rules": rules,
                    "manifest": manifest,
                    "variant": variant,
                    "rig_version": rig_version,
                    "library_version": library_version,
                    "glossary_version": glossary_version,
                }
                if _factory_accepts_kwarg(self._session_factory, "initial_seq"):
                    factory_kwargs["initial_seq"] = initial_seq
                if _factory_accepts_kwarg(self._session_factory, "initial_speaker_epoch"):
                    factory_kwargs["initial_speaker_epoch"] = initial_speaker_epoch
                if provider_room is not None and _factory_accepts_kwarg(
                    self._session_factory, "provider_room"
                ):
                    factory_kwargs["provider_room"] = provider_room

                async def _runner() -> None:
                    try:
                        async with self._session_factory(**factory_kwargs) as session:
                            async with self._lock:
                                if (
                                    stop_event.is_set()
                                    or self._active is not record
                                    or self._generation != my_gen
                                ):
                                    session.invalidate()
                                    ready.set()
                                    return
                                record.session = session
                                self._sync_from_bridge(record)
                                self._last_disrupted.pop(room_id, None)
                                ready.set()

                            stop_wait = asyncio.create_task(stop_event.wait())
                            inv_wait = asyncio.create_task(session.invalidated.wait())
                            try:
                                done, pending = await asyncio.wait(
                                    {stop_wait, inv_wait},
                                    return_when=asyncio.FIRST_COMPLETED,
                                )
                                for pending_task in pending:
                                    pending_task.cancel()
                                if inv_wait in done and not stop_event.is_set():
                                    async with self._lock:
                                        if not stop_event.is_set() and self._active is record:
                                            self._record_disrupted_locked(record)
                            finally:
                                for waiter in (stop_wait, inv_wait):
                                    if not waiter.done():
                                        waiter.cancel()
                    except asyncio.CancelledError:
                        if not ready.is_set():
                            ready.set()
                        raise
                    except Exception as exc:
                        logger.warning(
                            "Live bot session failed for room=%s epoch=%s: %s",
                            room_id,
                            room_epoch,
                            type(exc).__name__,
                        )
                        async with self._lock:
                            if not stop_event.is_set() and self._active is record:
                                self._record_disrupted_locked(record)
                        if not ready.is_set():
                            record.startup_error.append(exc)
                            ready.set()
                    finally:
                        record.session = None

                record.task = asyncio.create_task(
                    _runner(), name=f"rs-live-bot-{room_id}-e{room_epoch}"
                )
                self._active = record
            finally:
                pending_done.set()

        # Release self._lock while waiting for LiveKit connection so stop_session can
        # cancel an in-flight startup immediately. Timeout (default 8s) sits below web's 10s.
        try:
            async with asyncio.timeout(self._startup_timeout):
                await ready.wait()
        except TimeoutError as exc:
            timed_out_task: asyncio.Task[None] | None = None
            async with self._lock:
                if self._active is record:
                    timed_out_task = self._detach_locked(record)
                    self._active = None
                    self._record_disrupted_locked(record)
            if timed_out_task is not None:
                await self._await_stopped(timed_out_task)
            raise RuntimeError("Live bot startup timed out") from exc

        if record.startup_error:
            failed_task: asyncio.Task[None] | None = None
            async with self._lock:
                if self._active is record:
                    failed_task = self._detach_locked(record)
                    self._active = None
            if failed_task is not None:
                await self._await_stopped(failed_task)
            err = record.startup_error[0]
            if isinstance(err, ValueError):
                raise err
            raise RuntimeError("Live bot failed to join room") from err

        async with self._lock:
            if (
                self._active is not record
                or record.stop_event.is_set()
                or self._generation != my_gen
            ):
                raise RuntimeError("Live bot startup was cancelled")
            self._sync_from_bridge(record)
            return self._serialize(record)

    async def set_speaker_floor(
        self,
        *,
        room_id: UUID,
        room_epoch: int,
        speaker_id: UUID | None,
        participants: Sequence[UUID] | None = None,
    ) -> dict[str, Any]:
        async with self._lock:
            active = self._active
            if (
                active is None
                or active.room_id != room_id
                or active.room_epoch != room_epoch
                or active.session is None
                or active.session.invalidated.is_set()
                or active.task is None
                or active.task.done()
            ):
                return {
                    "room_id": str(room_id),
                    "room_epoch": room_epoch,
                    "active_speaker_id": None,
                    "speaker_epoch": active.speaker_epoch if active and active.room_id == room_id else 0,
                    "accepted": False,
                    "status": "disrupted",
                    "reason": "bot_error",
                }

            bridge = getattr(active.session, "bridge", None)
            if participants is not None and bridge is not None:
                roster = getattr(bridge, "roster", None)
                if isinstance(roster, dict):
                    roster.clear()
                    for uid in participants:
                        roster[str(uid)] = uid

            set_result = active.session.set_floor(room_id, room_epoch, speaker_id)
            if speaker_id is None:
                active.active_speaker_id = None
                accepted = True
            elif set_result:
                if active.active_speaker_id != speaker_id and bridge is None:
                    active.speaker_epoch += 1
                active.active_speaker_id = speaker_id
                accepted = True
            else:
                accepted = False

            self._sync_from_bridge(active)

            return {
                "room_id": str(room_id),
                "room_epoch": room_epoch,
                "active_speaker_id": str(active.active_speaker_id) if active.active_speaker_id else None,
                "speaker_epoch": active.speaker_epoch,
                "accepted": accepted,
                "status": active.status,
                "reason": active.reason,
            }

    async def stop_session(
        self,
        *,
        room_id: UUID,
        room_epoch: int | None = None,
        attempt_id: str | None = None,
    ) -> dict[str, Any]:
        task_to_wait: asyncio.Task[None] | None = None
        stopped_epoch: int | None = None
        async with self._lock:
            if attempt_id is None:
                self._last_disrupted.pop(room_id, None)
                # Record terminal close even when room_id is not currently active/pending
                # so a delayed start for room A can never evict an active session for room B.
                self._record_closed_room_locked(room_id, room_epoch)

            if self._pending_start is not None:
                _, pending_room, pending_epoch, pending_attempt, pending_ev = self._pending_start
                if (
                    pending_room == room_id
                    and (room_epoch is None or pending_epoch == room_epoch)
                    and (attempt_id is None or pending_attempt == attempt_id)
                ):
                    self._generation += 1
                    self._pending_start = None
                    pending_ev.set()
                    return {
                        "room_id": str(room_id),
                        "room_epoch": pending_epoch,
                        "stopped": True,
                    }

            active = self._active
            if active is None or active.room_id != room_id:
                return {"room_id": str(room_id), "stopped": False}
            if room_epoch is not None and active.room_epoch != room_epoch:
                return {"room_id": str(room_id), "stopped": False}
            if attempt_id is not None and active.attempt_id != attempt_id:
                return {"room_id": str(room_id), "stopped": False}

            self._generation += 1
            stopped_epoch = active.room_epoch
            self._record_seq_watermark_locked(active)
            task_to_wait = self._detach_locked(active)
            self._active = None

        if task_to_wait is not None:
            await self._await_stopped(task_to_wait)
        return {"room_id": str(room_id), "room_epoch": stopped_epoch, "stopped": True}

    async def get_status(self, *, room_id: UUID) -> dict[str, Any]:
        async with self._lock:
            active = self._active
            if active is not None and active.room_id == room_id:
                is_starting = (
                    not active.ready_event.is_set()
                    and not active.stop_event.is_set()
                    and active.task is not None
                    and not active.task.done()
                )
                if is_starting:
                    data = self._serialize(active)
                    data["starting"] = True
                    return data
                if active.task is not None and active.task.done():
                    self._record_disrupted_locked(active)
                else:
                    self._sync_from_bridge(active)
                data = self._serialize(active)
                data["starting"] = False
                return data
            if self._pending_start is not None and self._pending_start[1] == room_id:
                _, _, pending_epoch, _, _ = self._pending_start
                return {
                    "room_id": str(room_id),
                    "room_epoch": pending_epoch,
                    "bot_identity": f"rs-bot-{room_id}",
                    "active_speaker_id": None,
                    "speaker_epoch": 0,
                    "last_seq": None,
                    "recent_segments": [],
                    "status": "disrupted",
                    "reason": "bot_error",
                    "starting": True,
                }
            if room_id in self._last_disrupted:
                data = dict(self._last_disrupted[room_id])
                data["starting"] = False
                return data
            return {
                "room_id": str(room_id),
                "room_epoch": None,
                "bot_identity": None,
                "active_speaker_id": None,
                "speaker_epoch": 0,
                "last_seq": None,
                "recent_segments": [],
                "status": "disrupted",
                "reason": "bot_error",
                "starting": False,
            }

    async def shutdown(self) -> None:
        task_to_wait: asyncio.Task[None] | None = None
        async with self._lock:
            self._generation += 1
            if self._pending_start is not None:
                self._pending_start[4].set()
                self._pending_start = None
            if self._active is not None:
                self._record_seq_watermark_locked(self._active)
                task_to_wait = self._detach_locked(self._active)
                self._active = None
        if task_to_wait is not None:
            await self._await_stopped(task_to_wait)

    @staticmethod
    def _sync_from_bridge(record: ActiveLiveBot) -> None:
        session = record.session
        if session is None:
            record.status = "disrupted"
            record.reason = "bot_error"
            return

        bridge = getattr(session, "bridge", None)
        if bridge is not None:
            bridge_epoch = getattr(bridge, "_speaker_epoch", None)
            if isinstance(bridge_epoch, int) and bridge_epoch >= 0:
                record.speaker_epoch = max(record.speaker_epoch, bridge_epoch)

            last_sent = getattr(bridge, "_last_sent", None)
            if isinstance(last_sent, int) and last_sent > 0:
                record.last_seq = max(record.last_seq or 0, last_sent)

        if session.invalidated.is_set():
            record.status = "disrupted"
            record.reason = "bot_error"
            return

        if bridge is None:
            record.status = "idle"
            record.reason = None
            return

        audio = getattr(bridge, "audio", None)
        turn = getattr(audio, "turn", None)
        turn_speaker = getattr(turn, "speaker_id", None)
        if isinstance(turn_speaker, str):
            try:
                record.active_speaker_id = UUID(turn_speaker)
            except ValueError:
                pass
        elif audio is not None and turn is None:
            record.active_speaker_id = None

        snapshot_fn = getattr(bridge, "snapshot_state", None)
        if callable(snapshot_fn):
            snap = snapshot_fn()
            if isinstance(snap, Mapping):
                last_seq = snap.get("last_seq")
                if isinstance(last_seq, int) and last_seq > 0:
                    record.last_seq = max(record.last_seq or 0, last_seq)
                recent = snap.get("recent_segments")
                if isinstance(recent, list):
                    record.recent_segments = recent
                raw_status = snap.get("status")
                if isinstance(raw_status, str) and raw_status in LIVE_V1_STATUSES:
                    record.status = raw_status
                    raw_reason = snap.get("reason")
                    record.reason = raw_reason if isinstance(raw_reason, str) else None
                    if record.status == "disrupted" and record.reason not in {
                        "stt_unrecognized",
                        "bot_error",
                        "late_segment",
                    }:
                        record.reason = "bot_error"
                    return

        audio_ready = bool(getattr(bridge, "audio_ready", False))
        record.status = "listening" if audio_ready else "idle"
        record.reason = None

    @staticmethod
    def _detach_locked(record: ActiveLiveBot) -> asyncio.Task[None] | None:
        record.stop_event.set()
        record.ready_event.set()
        if record.session is not None:
            record.session.invalidate()
            record.session = None
        task = record.task
        if task is not None and not task.done():
            task.cancel()
        return task

    @staticmethod
    async def _await_stopped(task: asyncio.Task[None]) -> None:
        if task.done():
            return
        try:
            async with asyncio.timeout(5):
                await asyncio.gather(task, return_exceptions=True)
        except TimeoutError:
            pass

    @staticmethod
    def _serialize(record: ActiveLiveBot) -> dict[str, Any]:
        return {
            "room_id": str(record.room_id),
            "room_epoch": record.room_epoch,
            "bot_identity": record.bot_identity,
            "active_speaker_id": str(record.active_speaker_id) if record.active_speaker_id else None,
            "speaker_epoch": record.speaker_epoch,
            "last_seq": record.last_seq,
            "recent_segments": list(record.recent_segments),
            "status": record.status,
            "reason": record.reason,
        }
