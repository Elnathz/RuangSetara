"""One bridge per connected LiveKit room, joined with auto_subscribe=False.

The server supplies the current roster, room epoch and a single trusted bot.
The VAD factory returns a fresh voice detector for each microphone. STT accepts
16 kHz mono PCM16 in memory and must yield control during inference.
"""

import asyncio
import json
import logging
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

from .segmenter import FRAME_MS, LiveSegmenter, Segment, Turn

SWITCH_SECONDS = 0.4
HEARTBEAT_SECONDS = 2.0
STT_TIMEOUT = 8.0
SEGMENT_TTL_SECONDS = 8.0
MAX_PACKET = 12 * 1024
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
    ):
        self.room = room
        self.room_id = str(room_id)
        self.room_epoch = room_epoch
        self.roster = roster
        self.new_vad = new_vad
        self.transcribe = transcribe
        self.translate = translate
        self._clock = clock or (lambda: datetime.now(UTC))
        self.audio = LiveSegmenter()
        self.seq = 0
        self._last_sent = 0
        self._speaker_epoch = 0
        self._sending = asyncio.Lock()
        self._heartbeat: asyncio.Task | None = None
        self._speaker: rtc.RemoteParticipant | None = None
        self._mic: rtc.RemoteTrackPublication | None = None
        self._track: rtc.RemoteAudioTrack | None = None
        self._reader: asyncio.Task | None = None
        self._switch: asyncio.TimerHandle | None = None
        self._candidate: rtc.RemoteTrackPublication | None = None
        self._jobs: asyncio.Queue[tuple[Segment, datetime]] = asyncio.Queue(maxsize=2)
        self._events = {
            "active_speakers_changed": self._speakers,
            "track_subscribed": self._subscribed,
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

    def _start_heartbeat(self):
        if self._heartbeat is None:
            self._heartbeat = asyncio.create_task(self._heartbeat_loop())

    async def _heartbeat_loop(self):
        while True:
            await asyncio.sleep(HEARTBEAT_SECONDS)
            # A pending reliable packet takes priority over a periodic pulse.
            if self._sending.locked():
                continue
            turn = self.audio.turn if self._authorized() else None
            _, event = self._envelope(turn, "rs.heartbeat", {
                "epoch": self.room_epoch,
                "status": "listening" if turn and self._track else "idle",
                "active_speaker_id": turn.speaker_id if turn else None,
                "last_seq": self._last_sent,
            })
            await self._send_packet("rs.heartbeat", json.dumps(event).encode("utf-8"))

    def _cancel_switch(self):
        if self._switch:
            self._switch.cancel()
            self._switch = None
            self._candidate = None

    def _speakers(self, speakers):
        if self._speaker and not self._authorized():
            self._reset()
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

    def _unsubscribed(self, track, publication, participant):
        if track is self._track:
            self._unpublished(publication, participant)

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

    def _release_mic(self):
        # Keep the pending speaker's deadline if the previous microphone goes away.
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
                track, sample_rate=16000, num_channels=1, frame_size_ms=FRAME_MS, capacity=50
            )
            detect = self.new_vad()
            spoken_end = None
            async for event in stream:
                if turn is not self.audio.turn or not self._authorized():
                    break
                frame = event.frame
                if (frame.sample_rate, frame.num_channels, frame.samples_per_channel) != (16000, 1, 320):
                    raise ValueError("Invalid LiveKit audio format")
                pcm = bytes(frame.data)
                speech = detect(pcm)
                if speech:
                    spoken_end = self._clock()
                segment = self.audio.push(turn, pcm, speech=speech)
                if segment and spoken_end is not None:
                    if self._jobs.full():
                        self._jobs.get_nowait()
                    self._jobs.put_nowait((segment, spoken_end))
        except Exception:
            logger.warning("Live microphone stream interrupted")
        finally:
            if turn is self.audio.turn:
                self._release_mic()
            if stream is not None:
                await stream.aclose()

    async def _recognize(self):
        while True:
            segment, spoken_end = await self._jobs.get()
            if not self.audio.is_current(segment) or not self._authorized():
                continue
            try:
                async with asyncio.timeout(STT_TIMEOUT):
                    transcript = await self.transcribe(segment.pcm)
                if transcript is None:  # VAD rejected noise before recognition.
                    continue
                text = transcript.strip()
                reason = None if text else "stt_unrecognized"
            except Exception:
                reason = "bot_error"
                text = ""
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
        heartbeat = topic == "rs.heartbeat"
        async with self._sending:
            if turn and (turn is not self.audio.turn or not self._authorized()):
                return False
            try:
                async with asyncio.timeout(HEARTBEAT_SECONDS if heartbeat else STT_TIMEOUT):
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
        await self._send_packet("rs.status", json.dumps(event).encode("utf-8"), turn)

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
        if self._clock() >= expires_at:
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
            starts_at = self._clock()
            if starts_at >= expires_at:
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
                if not sent and self.audio.is_current(segment) and self._authorized():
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
