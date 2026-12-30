"""One bridge per connected LiveKit room, joined with auto_subscribe=False.

The server supplies the current roster, room epoch and a single trusted bot.
The VAD factory returns a fresh voice detector for each microphone. STT accepts
16 kHz mono PCM16 in memory and must yield control during inference.
"""

import asyncio
import json
import logging
from collections import deque
from collections.abc import Awaitable, Callable, Collection, Mapping, Sequence
from datetime import UTC, datetime, timedelta
from uuid import UUID, uuid4

from livekit import rtc

from translation.resolver import (
    DEFAULT_CONTEXT_ID,
    Clip,
    Resolution,
    Rule,
    resolve,
    validate_context,
)

from .segmenter import (
    END_SILENCE_MS, FRAME_BYTES, FRAME_MS, MAX_SEGMENT_BYTES, LiveSegmenter, Segment, Turn,
)

SWITCH_SECONDS = 0.4
HEARTBEAT_SECONDS = 2.0
STT_TIMEOUT = 8.0
VISUAL_PACKET_TIMEOUT = 0.35  # Plan and fallback together must fit one short utterance.
SEGMENT_TTL_SECONDS = 8.0
MAX_PACKET = 12 * 1024
STREAM_BUFFER_MS = 1200
PRE_ROLL_MS = 200
EARLY_SILENCE_MS = (300, 400)  # Require a longer pause before spending a second inference.
logger = logging.getLogger(__name__)


def build_translator(
    *,
    rules: Sequence[Rule],
    manifest: Mapping[str, Clip],
    variant: str,
    rig_version: str,
    library_version: str,
    context_id: str = DEFAULT_CONTEXT_ID,
    allowed_contexts: Collection[str] | None = None,
    glossary_version: str = "",
) -> Callable[[str], Resolution]:
    """Bind a room's immutable context and approved manifest to resolve()."""
    validate_context(context_id, allowed_contexts)

    def translate(text: str) -> Resolution:
        return resolve(
            text,
            rules,
            manifest,
            variant=variant,
            rig_version=rig_version,
            library_version=library_version,
            context_id=context_id,
            allowed_contexts=allowed_contexts,
            glossary_version=glossary_version,
        )

    return translate


class LiveKitBridge:
    def __init__(
        self,
        room: rtc.Room,
        *,
        room_id: UUID,
        room_epoch: int,
        roster: Mapping[str, UUID],
        new_vad: Callable[[], Callable[[bytes], bool]],
        transcribe: Callable[[bytes], Awaitable[str | None]],
        translate: Callable[[str], Resolution] | None = None,
        clock: Callable[[], datetime] | None = None,
        initial_seq: int = 0,
        initial_speaker_epoch: int = 0,
    ):
        self.room = room
        self.room_id = str(room_id)
        self.room_epoch = room_epoch
        self.roster = roster
        self.new_vad = new_vad
        self.transcribe = transcribe
        self.translate = translate
        self._clock = clock or (lambda: datetime.now(UTC))
        start_speaker_epoch = max(0, int(initial_speaker_epoch))
        self.audio = LiveSegmenter(initial_epoch=start_speaker_epoch)
        start_seq = max(0, int(initial_seq))
        self.seq = start_seq
        self._last_sent = start_seq
        self._speaker_epoch = start_speaker_epoch
        self._recent_segments: deque[dict] = deque(maxlen=2)
        self._sending = asyncio.Lock()
        self._heartbeat: asyncio.Task | None = None
        self._worker: asyncio.Task | None = None
        self._speaker: rtc.RemoteParticipant | None = None
        self._mic: rtc.RemoteTrackPublication | None = None
        self._track: rtc.RemoteAudioTrack | None = None
        self._reader: asyncio.Task | None = None
        self._switch: asyncio.TimerHandle | None = None
        self._candidate: rtc.RemoteTrackPublication | None = None
        self._host_controlled = False
        self._invalidated = False
        self._ready_turn: Turn | None = None
        self._jobs: asyncio.Queue[tuple[Segment, datetime | None]] = asyncio.Queue(maxsize=2)
        self._draft: Segment | None = None
        self._draft_task: asyncio.Task | None = None
        self._draft_result: tuple[str | None, str | None] | None = None
        self._busy = False
        self._visual_ends: deque[datetime] = deque()
        self._events = {
            "active_speakers_changed": self._speakers,
            "track_subscribed": self._subscribed,
            "track_subscription_failed": self._subscription_failed,
            "track_unsubscribed": self._unsubscribed,
            "track_unpublished": self._unpublished,
            "track_muted": lambda participant, publication: self._unpublished(publication, participant),
            "participant_disconnected": self._left,
            "reconnecting": self._disconnect,
            "reconnected": self._start_heartbeat,
            "disconnected": self._disconnect,
        }

    async def __aenter__(self):
        for event, callback in self._events.items():
            self.room.on(event, callback)
        self._worker = asyncio.create_task(self._recognize())
        self._start_heartbeat()
        return self

    async def __aexit__(self, *_):
        for event, callback in self._events.items():
            self.room.off(event, callback)
        assert self._worker is not None
        tasks = [self._worker]
        if self._heartbeat:
            tasks.append(self._heartbeat)
        if self._reader:
            tasks.append(self._reader)
        self._disconnect()
        self._worker.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

    def _disconnect(self, *_):
        self._reset()
        if self._heartbeat:
            self._heartbeat.cancel()
            self._heartbeat = None

    def invalidate(self):
        """End this assignment permanently, even if the SDK reconnects."""
        self._invalidated = True
        self._disconnect()

    def _start_heartbeat(self):
        if not self._invalidated and self._heartbeat is None:
            self._heartbeat = asyncio.create_task(self._heartbeat_loop())

    async def _heartbeat_loop(self):
        while True:
            await asyncio.sleep(HEARTBEAT_SECONDS)
            # A pending reliable packet takes priority over a periodic pulse.
            if self._sending.locked():
                continue
            if self._speaker and not self._authorized():
                self._reset()
            turn = self.audio.turn if self._authorized() else None
            _, event = self._envelope(turn, "rs.heartbeat", {
                "epoch": self.room_epoch,
                "status": "listening" if self.audio_ready else "idle",
                "active_speaker_id": turn.speaker_id if turn else None,
                "last_seq": self._last_sent,
            })
            await self._send_packet("rs.heartbeat", json.dumps(event).encode("utf-8"))

    def _cancel_switch(self):
        if self._switch:
            self._switch.cancel()
            self._switch = None
            self._candidate = None

    @property
    def audio_ready(self) -> bool:
        """True only after a valid frame from the currently authorized turn."""
        return self._ready_turn is not None and self._ready_turn is self.audio.turn and self._authorized()

    def snapshot_state(self) -> dict:
        """Return live-v1.md compliant state for GET /meetings/{id}/snapshot."""
        if self._invalidated:
            status: str = "disrupted"
            reason: str | None = "bot_error"
        elif self._busy:
            status = "translating"
            reason = None
        else:
            now = self._clock()
            has_active_visual = self._authorized() and any(
                end > now for end in self._visual_ends
            )
            if has_active_visual:
                status = "signing"
                reason = None
            elif self.audio_ready:
                status = "listening"
                reason = None
            else:
                status = "idle"
                reason = None

        segments = [
            {
                **seg,
                "animation_plan": (
                    dict(seg["animation_plan"])
                    if isinstance(seg.get("animation_plan"), dict)
                    else None
                ),
            }
            for seg in self._recent_segments
        ]
        segments.sort(key=lambda item: int(item["seq"]))
        return {
            "last_seq": self._last_sent if self._last_sent > 0 else None,
            "status": status,
            "reason": reason,
            "recent_segments": segments,
        }

    def _record_recent_caption(self, caption_data: dict) -> None:
        self._recent_segments.append(
            {
                "segment_id": caption_data["segment_id"],
                "seq": caption_data["seq"],
                "text_id": caption_data["text_id"],
                "spoken_end_at": caption_data["spoken_end_at"],
                "speaker_id": caption_data["speaker_id"],
                "speaker_epoch": caption_data["speaker_epoch"],
                "mode": None,
                "animation_plan": None,
            }
        )

    def _update_recent_segment(
        self,
        segment_id: str,
        *,
        mode: str | None,
        animation_plan: dict | None = None,
    ) -> None:
        for seg in reversed(self._recent_segments):
            if seg["segment_id"] == segment_id:
                seg["mode"] = mode
                seg["animation_plan"] = animation_plan
                return

    def set_floor(self, identity: str | None) -> bool:
        """Apply an authenticated server decision, never a participant data packet.

        The first call disables automatic switching for this bridge. None revokes
        the floor. Reissue after mute, reconnect or a missing publication.
        True means subscription requested, not that audio has arrived.
        """
        if self._heartbeat is None:
            return False
        self._host_controlled = True
        self._cancel_switch()
        if identity is None or identity not in self.roster:
            self._release_mic()
            return False
        speaker = self.room.remote_participants.get(identity)
        if speaker is not None:
            for mic in speaker.track_publications.values():
                if mic.source != rtc.TrackSource.SOURCE_MICROPHONE or mic.muted:
                    continue
                if mic is not self._mic or not self._authorized():
                    self._select(speaker, mic)
                return self._mic is mic and self._authorized()
        self._release_mic()
        return False

    def _speakers(self, speakers):
        if self._speaker and not self._authorized():
            self._reset()
        if self._host_controlled or self._invalidated:
            return
        for speaker in speakers:
            if speaker.identity not in self.roster:
                continue
            if self.room.remote_participants.get(speaker.identity) is not speaker:
                continue
            for mic in speaker.track_publications.values():
                if mic.source != rtc.TrackSource.SOURCE_MICROPHONE or mic.muted:
                    continue
                if mic is self._candidate:
                    return
                self._cancel_switch()
                if self._mic is None:
                    self._select(speaker, mic)
                elif self._mic is not mic:
                    self._candidate = mic
                    self._switch = asyncio.get_running_loop().call_later(
                        SWITCH_SECONDS, self._select, speaker, mic
                    )
                return
        self._cancel_switch()

    def _select(self, speaker, mic):
        self._cancel_switch()
        if (
            speaker.identity not in self.roster
            or self.room.remote_participants.get(speaker.identity) is not speaker
            or mic not in speaker.track_publications.values()
            or mic.muted
        ):
            return
        self._reset()
        self._speaker = speaker
        self._mic = mic
        self.audio.select(str(self.roster[speaker.identity]))
        self._speaker_epoch = self.audio.turn.epoch
        # A previous unsubscribe can still be in flight on a rapid A-B-A switch.
        # Only the SDK's next subscribed event supplies frames for this turn.
        mic.set_subscribed(True)

    def _authorized(self) -> bool:
        speaker = self._speaker
        return (
            speaker is not None
            and self.audio.turn is not None
            and self.room.remote_participants.get(speaker.identity) is speaker
            and speaker.identity in self.roster
            and str(self.roster[speaker.identity]) == self.audio.turn.speaker_id
        )

    def _subscribed(self, track, publication, participant):
        if publication is self._mic and participant is self._speaker and self._reader is None:
            if not self._authorized():
                self._reset()
                return
            self._track = track
            self._reader = asyncio.create_task(self._read(track, self.audio.turn))

    def _subscription_failed(self, participant, track_sid, _error):
        if (participant is self._speaker and self._mic is not None
                and self._mic.sid == track_sid and self._track is None):
            self._release_mic()

    def _unsubscribed(self, track, publication, participant):
        if track is None or track is not self._track or publication is not self._mic:
            return
        # A delayed unsubscribe can follow a rapid A-B-A host selection.
        # Keep the host decision, but invalidate any buffered or in-flight audio.
        retry = self._host_controlled and self._authorized() and participant is self._speaker
        self._release_mic()
        if retry:
            self._select(participant, publication)

    def _unpublished(self, publication, participant):
        if publication is self._mic:
            self._release_mic()
        elif publication is self._candidate:
            self._cancel_switch()

    def _left(self, participant):
        if self._speaker is participant:
            self._release_mic()

    def _reset(self, *_):
        self._cancel_switch()
        self._release_mic()

    def _discard_draft(self):
        # The recognition loop awaits cancellation before starting another inference.
        if self._draft_task and not self._draft_task.cancelling():
            self._draft_task.cancel()
        self._draft = self._draft_result = None

    def _release_mic(self):
        self._discard_draft()
        self._visual_ends.clear()
        self._ready_turn = None
        # Keep the pending speaker's deadline if the previous microphone goes away.
        while not self._jobs.empty():
            self._jobs.get_nowait()
        self._speaker = None
        self.audio.select(None)
        self._track = None
        if self._reader:
            if self._reader is not asyncio.current_task():
                self._reader.cancel()
            self._reader = None
        if self._mic:
            mic, self._mic = self._mic, None
            mic.set_subscribed(False)

    async def _read(self, track, turn: Turn):
        stream = None
        try:
            stream = rtc.AudioStream(
                track, sample_rate=16000, num_channels=1, frame_size_ms=FRAME_MS,
                capacity=STREAM_BUFFER_MS // FRAME_MS,
            )
            detect = self.new_vad()
            spoken_end = None
            # Only this reader owns the prefix. Never feed it back into VAD or the clock.
            recent = deque(maxlen=PRE_ROLL_MS // FRAME_MS)
            trailing = deque(maxlen=recent.maxlen)
            silence = bytes(FRAME_BYTES)
            quiet_ms = 0
            attempts = 0
            async for event in stream:
                if turn is not self.audio.turn or not self._authorized():
                    break
                frame = event.frame
                if (frame.sample_rate, frame.num_channels, frame.samples_per_channel) != (16000, 1, 320):
                    raise ValueError("Invalid LiveKit audio format")
                pcm = bytes(frame.data)
                speech = detect(pcm)
                if speech:
                    trailing.clear()  # An internal pause is already part of the segment.
                    if attempts and quiet_ms and self._draft is not None:
                        self._discard_draft()
                    spoken_end = self._clock()
                    quiet_ms = 0
                elif spoken_end is None:
                    recent.append(pcm)
                else:
                    trailing.append(pcm)
                    quiet_ms += FRAME_MS
                segment = self.audio.push(turn, pcm, speech=speech, live=True)
                self._ready_turn = turn
                # Speculation may only use idle capacity. A draft never publishes.
                early = (
                    segment is None and attempts < len(EARLY_SILENCE_MS)
                    and quiet_ms == EARLY_SILENCE_MS[attempts]
                    and not self._busy and self._jobs.empty() and self._draft is None
                    and self._worker is not None
                )
                candidate = self.audio.snapshot() if early else segment
                if candidate and spoken_end is not None:
                    segment_to_send = candidate
                    headroom = MAX_SEGMENT_BYTES - len(candidate.pcm)
                    if recent and headroom > 0:
                        lead = b"".join(recent)[-headroom:]
                        segment_to_send = Segment(
                            turn, candidate.start_ms - len(lead) // FRAME_BYTES * FRAME_MS,
                            candidate.end_ms, lead + candidate.pcm,
                        )
                    if early:
                        attempts += 1
                        self._draft = segment_to_send
                        self._jobs.put_nowait((segment_to_send, None))
                        continue
                    if self._jobs.full():
                        # Bound the wait for the revoked draft to reap its child.
                        if self._draft_task and self._draft_task.cancelling():
                            await asyncio.wait([self._draft_task], timeout=0.1)
                        else:
                            await asyncio.sleep(0)
                        if turn is not self.audio.turn or not self._authorized():
                            break
                    if self._jobs.full():
                        dropped, _ = self._jobs.get_nowait()
                        if dropped == self._draft:
                            self._discard_draft()
                    self._jobs.put_nowait((segment_to_send, spoken_end))
                if segment or quiet_ms >= END_SILENCE_MS:
                    attempts = 0
                    recent.clear()
                    # VAD may miss a quiet onset in the trimmed end of this pause.
                    # Carry only unvoiced frames from this turn, skipping pure digital silence.
                    if any(frame != silence for frame in trailing):
                        recent.extend(trailing)
                    trailing.clear()
                    spoken_end = None
                    quiet_ms = 0
        except Exception:
            logger.warning("Live microphone stream interrupted")
        finally:
            if turn is self.audio.turn:
                self._release_mic()
            if stream is not None:
                await stream.aclose()

    async def _infer(self, segment: Segment) -> tuple[str | None, str | None]:
        try:
            async with asyncio.timeout(STT_TIMEOUT):
                transcript = await self.transcribe(segment.pcm)
            if transcript is None:
                return None, None
            text = transcript.strip()
            return text, None if text else "stt_unrecognized"
        except Exception:
            return "", "bot_error"

    async def _recognize(self):
        while True:
            segment, spoken_end = await self._jobs.get()
            if not self.audio.is_current(segment) or not self._authorized():
                continue
            self._busy = True
            try:
                if spoken_end is None:
                    if self._draft is segment:
                        self._draft_task = asyncio.create_task(self._infer(segment))
                        try:
                            result = await self._draft_task
                        except asyncio.CancelledError:
                            if asyncio.current_task().cancelling():
                                raise
                            continue
                        finally:
                            self._draft_task = None
                        if self._draft is segment:
                            self._draft_result = result
                    continue
                if self._draft == segment and self._draft_result is not None:
                    text, reason = self._draft_result
                    self._draft = self._draft_result = None
                else:
                    text, reason = await self._infer(segment)
            finally:
                self._busy = False
            if text is None:
                continue
            if not self.audio.is_current(segment) or not self._authorized():
                continue
            await self._publish(segment, spoken_end, text, reason)

    def _envelope(self, turn: Turn | None, topic: str, data: dict) -> tuple[int, dict]:
        self.seq += 1
        return self.seq, {
            "schema_version": 1,
            "event_id": str(uuid4()),
            "room_id": self.room_id,
            "room_epoch": self.room_epoch,
            "speaker_epoch": turn.epoch if turn else self._speaker_epoch,
            "seq": self.seq,
            "topic": topic,
            "sent_at": self._clock().isoformat(),
            "data": data,
        }

    async def _send_packet(self, topic: str, packet: bytes, turn: Turn | None = None) -> bool:
        seq = self.seq
        timeout = {
            "rs.heartbeat": HEARTBEAT_SECONDS,
            "rs.animation.plan": VISUAL_PACKET_TIMEOUT,
            "rs.status": VISUAL_PACKET_TIMEOUT,
        }.get(topic, STT_TIMEOUT)
        async with self._sending:
            if turn and (turn is not self.audio.turn or not self._authorized()):
                return False
            try:
                async with asyncio.timeout(timeout):
                    await self.room.local_participant.publish_data(
                        # Keep the shared seq on one ordered channel.
                        packet, reliable=True, topic=topic
                    )
                self._last_sent = seq
                return True
            except Exception:
                logger.warning("Live packet could not be published")
                return False

    async def _publish_status(
        self, turn: Turn, segment_id: str, *, status: str, reason: str | None
    ) -> None:
        _, event = self._envelope(
            turn,
            "rs.status",
            {
                "segment_id": segment_id,
                "speaker_id": turn.speaker_id,
                "epoch": self.room_epoch,
                "status": status,
                "reason": reason,
            },
        )
        sent = await self._send_packet("rs.status", json.dumps(event).encode("utf-8"), turn)
        if sent and status == "text_only":
            self._update_recent_segment(segment_id, mode="text_only", animation_plan=None)

    async def _publish(self, segment, spoken_end, text, reason):
        turn = segment.turn
        segment_id = str(uuid4())
        caption_sent = False
        if not reason and len(text) <= MAX_PACKET:
            seq, event = self._envelope(
                turn,
                "rs.caption.final",
                {
                    "segment_id": segment_id,
                    "speaker_id": turn.speaker_id,
                    "seq": self.seq + 1,
                    "speaker_epoch": turn.epoch,
                    "text_id": text,
                    "spoken_end_at": spoken_end.isoformat(),
                    "mode": None,
                },
            )
            event["data"]["seq"] = seq
            packet = json.dumps(event, ensure_ascii=False).encode("utf-8")
            if len(packet) <= MAX_PACKET:
                caption_sent = await self._send_packet("rs.caption.final", packet, turn)
                if not caption_sent:
                    return
                self._record_recent_caption(event["data"])
            else:
                self.seq -= 1
        # The limit applies to the complete encoded event, including JSON escapes.
        if not caption_sent:
            await self._publish_status(
                turn, segment_id, status="disrupted", reason=reason or "bot_error"
            )
            return

        if self.translate is None:
            return
        if not self.audio.is_current(segment) or not self._authorized():
            return

        expires_at = spoken_end + timedelta(seconds=SEGMENT_TTL_SECONDS)
        if self._clock() >= expires_at or not self._jobs.empty():
            await self._publish_status(
                turn, segment_id, status="text_only", reason="late_segment"
            )
            return

        try:
            resolution = self.translate(text)
        except Exception:
            logger.warning("Live translation resolver failed")
            await self._publish_status(
                turn, segment_id, status="disrupted", reason="bot_error"
            )
            return

        if not self.audio.is_current(segment) or not self._authorized():
            return

        if resolution.mode == "supported" and resolution.cues:
            # Schedule at most one successor. Captions never wait for playback.
            now = self._clock()
            while self._visual_ends and self._visual_ends[0] <= now:
                self._visual_ends.popleft()
            starts_at = self._visual_ends[-1] if self._visual_ends else now
            if (
                starts_at >= expires_at or len(self._visual_ends) >= 2
                or (self._visual_ends and starts_at >= spoken_end + timedelta(seconds=5))
            ):
                await self._publish_status(
                    turn, segment_id, status="text_only", reason="late_segment"
                )
                return
            _, plan_event = self._envelope(
                turn,
                "rs.animation.plan",
                {
                    "segment_id": segment_id,
                    "library_version": resolution.versions.get("library_version", ""),
                    "rig_version": resolution.versions.get("rig_version", ""),
                    "starts_at": starts_at.isoformat(),
                    "expires_at": expires_at.isoformat(),
                    "cues": resolution.cues,
                },
            )
            plan_packet = json.dumps(plan_event, ensure_ascii=False).encode("utf-8")
            if len(plan_packet) <= MAX_PACKET:
                sent = await self._send_packet("rs.animation.plan", plan_packet, turn)
                if sent:
                    self._update_recent_segment(
                        segment_id,
                        mode="supported",
                        animation_plan=dict(plan_event["data"]),
                    )
                if sent and self.audio.is_current(segment) and self._authorized():
                    duration_ms = max(
                        cue["at_ms"] + cue["duration_ms"] for cue in resolution.cues
                    )
                    self._visual_ends.append(starts_at + timedelta(milliseconds=duration_ms))
                elif not sent and self.audio.is_current(segment) and self._authorized():
                    await self._publish_status(
                        turn, segment_id, status="disrupted", reason="bot_error"
                    )
                return
            self.seq -= 1
            await self._publish_status(
                turn, segment_id, status="text_only", reason="no_supported_sign"
            )
            return

        if resolution.mode == "unrecognized":
            # STT already produced a caption. Only the translation failed.
            await self._publish_status(
                turn, segment_id, status="disrupted", reason="bot_error"
            )
            return

        await self._publish_status(
            turn, segment_id, status="text_only", reason="no_supported_sign"
        )
