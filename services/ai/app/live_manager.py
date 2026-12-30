"""Internal Live bot session manager for RuangSetara AI (WBS S3-01)."""

from __future__ import annotations

import asyncio
import logging
import os
from collections.abc import Callable, Mapping, Sequence
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from uuid import UUID

from live.session import BotSession, bot_session
from stt.local import SpeechWorker
from translation.resolver import Clip, Rule, load_contexts, load_glossary

logger = logging.getLogger(__name__)

BotSessionFactory = Callable[..., AbstractAsyncContextManager[BotSession]]
MAX_DISRUPTED_CACHE = 64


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


@dataclass
class ActiveLiveBot:
    room_id: UUID
    room_epoch: int
    context_id: str
    bot_identity: str
    stop_event: asyncio.Event
    task: asyncio.Task[None] | None = None
    session: BotSession | None = None
    active_speaker_id: UUID | None = None
    speaker_epoch: int = 0
    status: str = "starting"
    reason: str | None = None


class LiveBotManager:
    """Manages at most one active LiveKit AI bot session (MAX_ACTIVE_ROOMS = 1)."""

    def __init__(
        self,
        *,
        worker: SpeechWorker | None = None,
        session_factory: BotSessionFactory = bot_session,
        catalog_loader: Callable[[], tuple[Sequence[Rule], Mapping[str, Clip], str]] = _load_default_catalog,
    ) -> None:
        self._worker = worker or SpeechWorker()
        self._session_factory = session_factory
        self._catalog_loader = catalog_loader
        self._lock = asyncio.Lock()
        self._active: ActiveLiveBot | None = None
        self._last_disrupted: dict[UUID, dict[str, Any]] = {}

    def _record_disrupted_locked(self, record: ActiveLiveBot) -> None:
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
    ) -> dict[str, Any]:
        ready = asyncio.Event()
        startup_error: list[BaseException] = []

        prev_task: asyncio.Task[None] | None = None
        async with self._lock:
            if (
                self._active is not None
                and self._active.room_id == room_id
                and self._active.room_epoch == room_epoch
                and self._active.task is not None
                and not self._active.task.done()
                and self._active.session is not None
                and not self._active.session.invalidated.is_set()
            ):
                return self._serialize(self._active)

            if self._active is not None:
                prev_task = self._detach_locked(self._active)
                self._active = None

        if prev_task is not None:
            await self._await_stopped(prev_task)

        async with self._lock:
            if self._active is not None:
                prev_task2 = self._detach_locked(self._active)
                self._active = None
            else:
                prev_task2 = None

            rules, manifest, glossary_version = self._catalog_loader()
            rig_version = os.getenv("RIG_VERSION", "").strip() or "rs-humanoid-v1"
            library_version = os.getenv("LIBRARY_VERSION", "").strip() or "rs-lib-v1"
            variant = os.getenv("SIGN_VARIANT", "").strip() or "bisindo"

            stop_event = asyncio.Event()
            record = ActiveLiveBot(
                room_id=room_id,
                room_epoch=room_epoch,
                context_id=context_id,
                bot_identity=f"rs-bot-{room_id}",
                stop_event=stop_event,
            )

            async def _runner() -> None:
                try:
                    async with self._session_factory(
                        url=livekit_url,
                        token=bot_token,
                        room_id=room_id,
                        room_epoch=room_epoch,
                        participants=tuple(participants),
                        context_id=context_id,
                        worker=self._worker,
                        rules=rules,
                        manifest=manifest,
                        variant=variant,
                        rig_version=rig_version,
                        library_version=library_version,
                        glossary_version=glossary_version,
                    ) as session:
                        async with self._lock:
                            if stop_event.is_set() or self._active is not record:
                                session.invalidate()
                                ready.set()
                                return
                            record.session = session
                            record.status = "ready"
                            record.reason = None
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
                                        record.status = "disrupted"
                                        record.reason = "bot_disconnected"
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
                            record.status = "disrupted"
                            record.reason = "bot_error"
                            self._record_disrupted_locked(record)
                    if not ready.is_set():
                        startup_error.append(exc)
                        ready.set()
                finally:
                    record.session = None

            record.task = asyncio.create_task(
                _runner(), name=f"rs-live-bot-{room_id}-e{room_epoch}"
            )
            self._active = record

        if prev_task2 is not None:
            await self._await_stopped(prev_task2)

        # Release self._lock while waiting for LiveKit connection so stop_session can
        # cancel an in-flight startup immediately without waiting up to 16 seconds.
        try:
            async with asyncio.timeout(16):
                await ready.wait()
        except TimeoutError as exc:
            timed_out_task: asyncio.Task[None] | None = None
            async with self._lock:
                if self._active is record:
                    timed_out_task = self._detach_locked(record)
                    self._active = None
                    record.status = "disrupted"
                    record.reason = "bot_timeout"
                    self._record_disrupted_locked(record)
            if timed_out_task is not None:
                await self._await_stopped(timed_out_task)
            raise RuntimeError("Live bot startup timed out") from exc

        if startup_error:
            failed_task: asyncio.Task[None] | None = None
            async with self._lock:
                if self._active is record:
                    failed_task = self._detach_locked(record)
                    self._active = None
            if failed_task is not None:
                await self._await_stopped(failed_task)
            err = startup_error[0]
            if isinstance(err, ValueError):
                raise err
            raise RuntimeError("Live bot failed to join room") from err

        async with self._lock:
            if self._active is not record or record.stop_event.is_set():
                raise RuntimeError("Live bot startup was cancelled")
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
                    "reason": "bot_not_active",
                }

            bridge = getattr(active.session, "bridge", None)
            if participants is not None:
                if len(participants) > 10:
                    raise ValueError("Participant roster exceeds 10 humans")
                roster = getattr(bridge, "roster", None)
                if isinstance(roster, dict):
                    roster.clear()
                    for uid in participants:
                        roster[str(uid)] = uid

            set_result = active.session.set_floor(room_id, room_epoch, speaker_id)

            # LiveKitBridge.set_floor(None) releases the mic and returns False.
            # Explicit floor revocation must clear active_speaker_id and report accepted=True.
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

    async def stop_session(self, *, room_id: UUID, room_epoch: int | None = None) -> dict[str, Any]:
        task_to_wait: asyncio.Task[None] | None = None
        stopped_epoch: int | None = None
        async with self._lock:
            self._last_disrupted.pop(room_id, None)
            active = self._active
            if active is None or active.room_id != room_id:
                return {"room_id": str(room_id), "stopped": False}
            if room_epoch is not None and active.room_epoch != room_epoch:
                return {"room_id": str(room_id), "stopped": False}
            stopped_epoch = active.room_epoch
            task_to_wait = self._detach_locked(active)
            self._active = None

        if task_to_wait is not None:
            await self._await_stopped(task_to_wait)
        return {"room_id": str(room_id), "room_epoch": stopped_epoch, "stopped": True}

    async def get_status(self, *, room_id: UUID) -> dict[str, Any]:
        async with self._lock:
            active = self._active
            if active is not None and active.room_id == room_id:
                if active.task is not None and active.task.done() and active.status == "ready":
                    active.status = "disrupted"
                    active.reason = "bot_stopped"
                self._sync_from_bridge(active)
                return self._serialize(active)
            if room_id in self._last_disrupted:
                return dict(self._last_disrupted[room_id])
            return {
                "room_id": str(room_id),
                "room_epoch": None,
                "bot_identity": None,
                "active_speaker_id": None,
                "speaker_epoch": 0,
                "status": "idle",
                "reason": None,
            }

    async def shutdown(self) -> None:
        task_to_wait: asyncio.Task[None] | None = None
        async with self._lock:
            if self._active is not None:
                task_to_wait = self._detach_locked(self._active)
                self._active = None
        if task_to_wait is not None:
            await self._await_stopped(task_to_wait)

    @staticmethod
    def _sync_from_bridge(record: ActiveLiveBot) -> None:
        bridge = getattr(record.session, "bridge", None)
        if bridge is None:
            return
        bridge_epoch = getattr(bridge, "_speaker_epoch", None)
        if isinstance(bridge_epoch, int) and bridge_epoch >= 0:
            record.speaker_epoch = bridge_epoch
        audio = getattr(bridge, "audio", None)
        turn = getattr(audio, "turn", None)
        turn_speaker = getattr(turn, "speaker_id", None)
        if isinstance(turn_speaker, str):
            try:
                record.active_speaker_id = UUID(turn_speaker)
            except ValueError:
                pass
        elif turn is None:
            record.active_speaker_id = None

    @staticmethod
    def _detach_locked(record: ActiveLiveBot) -> asyncio.Task[None] | None:
        record.stop_event.set()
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
            "status": record.status,
            "reason": record.reason,
        }
