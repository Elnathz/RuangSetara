"""One bridge per connected LiveKit room, joined with auto_subscribe=False.

The server supplies the current roster, room epoch and a single trusted bot.
The VAD factory returns a fresh voice detector for each microphone. STT accepts
16 kHz mono PCM16 in memory and must yield control during inference.
"""

import asyncio
import json
import logging
from collections.abc import Awaitable, Callable, Mapping
from datetime import UTC, datetime
from uuid import UUID, uuid4

from livekit import rtc

from .segmenter import FRAME_MS, LiveSegmenter, Segment, Turn

SWITCH_SECONDS = 0.4
STT_TIMEOUT = 8.0
MAX_PACKET = 12 * 1024
logger = logging.getLogger(__name__)


class LiveKitBridge:
    def __init__(
        self,
        room: rtc.Room,
        *,
        room_id: UUID,
        room_epoch: int,
        roster: Mapping[str, UUID],
        new_vad: Callable[[], Callable[[bytes], bool]],
        transcribe: Callable[[bytes], Awaitable[str]],
    ):
        self.room = room
        self.room_id = str(room_id)
        self.room_epoch = room_epoch
        self.roster = roster
        self.new_vad = new_vad
        self.transcribe = transcribe
        self.audio = LiveSegmenter()
        self.seq = 0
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
            "reconnecting": self._reset,
            "disconnected": self._reset,
        }

    async def __aenter__(self):
        for event, callback in self._events.items():
            self.room.on(event, callback)
        self._worker = asyncio.create_task(self._recognize())
        return self

    async def __aexit__(self, *_):
        for event, callback in self._events.items():
            self.room.off(event, callback)
        tasks = [self._worker]
        if self._reader:
            tasks.append(self._reader)
        self._reset()
        self._worker.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)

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
                    spoken_end = datetime.now(UTC)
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
                    text = (await self.transcribe(segment.pcm)).strip()
                reason = None if text else "stt_unrecognized"
            except Exception:
                reason = "bot_error"
                text = ""
            if not self.audio.is_current(segment) or not self._authorized():
                continue
            await self._publish(segment, spoken_end, text, reason)

    async def _publish(self, segment, spoken_end, text, reason):
        turn = segment.turn
        self.seq += 1
        event = {
            "schema_version": 1,
            "event_id": str(uuid4()),
            "room_id": self.room_id,
            "room_epoch": self.room_epoch,
            "speaker_epoch": turn.epoch,
            "seq": self.seq,
            "sent_at": datetime.now(UTC).isoformat(),
        }
        data = {"segment_id": str(uuid4()), "speaker_id": turn.speaker_id}
        packet = b""
        if not reason and len(text) <= MAX_PACKET:
            event["topic"] = "rs.caption.final"
            event["data"] = {
                **data,
                "seq": self.seq,
                "speaker_epoch": turn.epoch,
                "text_id": text,
                "spoken_end_at": spoken_end.isoformat(),
                "mode": None,
            }
            packet = json.dumps(event, ensure_ascii=False).encode("utf-8")
        # The limit applies to the complete encoded event, including JSON escapes.
        if not packet or len(packet) > MAX_PACKET:
            event["topic"] = "rs.status"
            event["data"] = {
                **data,
                "epoch": self.room_epoch,
                "reason": reason or "bot_error",
                "status": "disrupted",
            }
            packet = json.dumps(event).encode("utf-8")
        try:
            async with asyncio.timeout(STT_TIMEOUT):
                await self.room.local_participant.publish_data(
                    packet, reliable=True, topic=event["topic"]
                )
        except Exception:
            logger.warning("Live packet could not be published")
