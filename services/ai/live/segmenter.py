"""One in-memory buffer per Live worker. Feed ordered 20 ms frames with VAD flags.

The clock counts accepted audio, including silence. It is not server wall time.
Capture the turn when subscribing to a track, before awaiting any frames.
"""

from dataclasses import dataclass, field

FRAME_MS = 20
FRAME_BYTES = 640  # 320 mono samples, signed 16-bit little-endian at 16 kHz
MIN_SPEECH_MS = 250
END_SILENCE_MS = 600
MAX_SEGMENT_BYTES = 5000 // FRAME_MS * FRAME_BYTES


@dataclass(frozen=True, eq=False)
class Turn:
    speaker_id: str
    epoch: int


@dataclass(frozen=True)
class Segment:
    turn: Turn
    start_ms: int
    end_ms: int
    pcm: bytes = field(repr=False)


class LiveSegmenter:
    def __init__(self, *, initial_epoch: int = 0) -> None:
        self.turn: Turn | None = None
        self._epoch = max(0, int(initial_epoch))
        self._clock_ms = 0
        self._pcm = bytearray()
        self._speech_ms = 0
        self._quiet_ms = 0
        self._continuation = False

    def select(self, speaker_id: str | None) -> Segment | None:
        """Use the confirmed active speaker. Reset upstream VAD on turn changes."""
        if self.turn is not None and self.turn.speaker_id == speaker_id:
            return None
        previous = self.flush()
        self.turn = None
        if speaker_id is not None:
            self._epoch += 1
            self.turn = Turn(speaker_id, self._epoch)
        return previous

    def is_current(self, segment: Segment) -> bool:
        """Check again before publishing delayed STT or animation results."""
        # Identity also distinguishes separate rooms, even at the same epoch.
        return segment.turn is self.turn

    def push(self, turn: Turn | None, pcm: bytes, *, speech: bool, live: bool = False) -> Segment | None:
        if turn is None or turn is not self.turn:
            return None
        if len(pcm) != FRAME_BYTES:
            raise ValueError("Expected 20 ms of mono PCM16 at 16 kHz")

        self._clock_ms += FRAME_MS
        if not speech and not self._pcm:
            self._continuation = False
            return None
        self._pcm.extend(pcm)
        if speech:
            self._speech_ms += FRAME_MS
            self._quiet_ms = 0
        else:
            self._quiet_ms += FRAME_MS

        endpoint = 500 if live and self._speech_ms >= 3000 else END_SILENCE_MS
        if self._quiet_ms >= endpoint:
            return self.flush()
        if len(self._pcm) >= MAX_SEGMENT_BYTES:
            segment = self.flush()
            # A hard cut can leave a short final syllable of an accepted utterance.
            self._continuation = segment is not None and speech
            return segment
        return None

    def snapshot(self) -> Segment | None:
        """Copy the voiced interval without committing a Live endpoint."""
        segment = None
        if self.turn is not None and self._pcm and (
            self._speech_ms >= MIN_SPEECH_MS or self._continuation
        ):
            start_ms = self._clock_ms - len(self._pcm) // FRAME_BYTES * FRAME_MS
            end_ms = self._clock_ms - self._quiet_ms
            size = (end_ms - start_ms) // FRAME_MS * FRAME_BYTES
            segment = Segment(self.turn, start_ms, end_ms, bytes(memoryview(self._pcm)[:size]))
        return segment

    def flush(self) -> Segment | None:
        segment = self.snapshot()
        self._pcm.clear()
        self._speech_ms = 0
        self._quiet_ms = 0
        self._continuation = False
        return segment
