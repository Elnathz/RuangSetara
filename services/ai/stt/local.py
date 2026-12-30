"""Local test adapter for 20 ms PCM16 frames. See 'python -m stt.local --help'."""

import argparse
import asyncio
import io
import os
import sys
import time
import wave
from collections.abc import Callable, Iterator
from contextlib import asynccontextmanager
from pathlib import Path

import webrtcvad
from livekit import rtc

from live.segmenter import FRAME_BYTES, MAX_SEGMENT_BYTES, LiveSegmenter, Segment
from stt.persistent import PersistentWhisper

ROOT = Path(__file__).resolve().parent.parent.parent.parent


def model_directory(configured: str | None, *, linux: bool) -> Path:
    if configured:
        return Path(configured)
    return Path("/data/models") if linux else ROOT / "raw-datasets/stt-benchmark"


WHISPER = model_directory(os.getenv("RS_MODEL_DIR"), linux=sys.platform == "linux")
CLI = Path(os.getenv("RS_WHISPER_CLI") or (
    WHISPER / "whisper-cpp/whisper-cli.exe" if os.name == "nt" else "/usr/local/bin/whisper-cli"
))
WEIGHTS = WHISPER / "ggml-base-id-q8_0.bin"
RATE = 16000


def new_vad(*, mode: int = 1) -> Callable[[bytes], bool]:
    """Keep WebRTC history local to the subscribed speaker."""
    detector = webrtcvad.Vad(mode)

    def detect(pcm: bytes) -> bool:
        if len(pcm) != FRAME_BYTES:
            raise ValueError("Expected one 20 ms frame at 16 kHz, mono PCM16")
        return detector.is_speech(pcm, RATE)

    return detect


def has_speech(pcm: bytes) -> bool:
    """Run Silero on a complete WebRTC segment."""
    import numpy as np
    from faster_whisper.vad import get_speech_timestamps

    samples = np.frombuffer(pcm, dtype="<i2").astype("float32") / 32768
    return bool(get_speech_timestamps(
        samples, threshold=0.5, min_speech_duration_ms=250,
        min_silence_duration_ms=600, speech_pad_ms=0, max_speech_duration_s=5,
    ))


class SpeechWorker:
    """Share one instance between the local Live and Studio adapters."""

    def __init__(self):
        self._slot = asyncio.Lock()
        self._studio_slot = asyncio.Lock()
        self._session: PersistentWhisper | None = None

    @asynccontextmanager
    async def live_session(self):
        """Finish any current Studio segment, then reserve the room until exit."""
        async with self._studio_slot:
            executable = os.getenv("RS_WHISPER_WORKER")
            if not executable:
                yield self.live
                return
            session = PersistentWhisper(executable, WHISPER / "ggml-small-id-q8_0.bin")
            try:
                async with self._slot:
                    await session.start()
                    self._session = session

                async def recognize(pcm: bytes) -> str | None:
                    async with self._slot:
                        if self._session is not session:
                            raise RuntimeError("Live session ended")
                        if not await asyncio.to_thread(has_speech, pcm):
                            return None
                        return await session.transcribe(pcm)

                yield recognize
            finally:
                self._session = None
                await session.close()

    async def live(self, pcm: bytes) -> str | None:
        return await self._recognize(pcm, WEIGHTS)

    async def studio(self, pcm: bytes) -> str | None:
        async with self._studio_slot:
            return await self._recognize(pcm, WHISPER / "ggml-small-id-q8_0.bin")

    async def _recognize(self, pcm: bytes, weights: Path) -> str | None:
        async with self._slot:
            if self._session is not None:
                raise RuntimeError("Use the active Live session callback")
            if not await asyncio.to_thread(has_speech, pcm):
                return None
            return await transcribe(pcm, weights=weights)


async def transcribe(pcm: bytes, *, weights: Path = WEIGHTS) -> str:
    """Run whisper.cpp on one speech segment, entirely via pipes."""
    if not pcm or len(pcm) % FRAME_BYTES or len(pcm) > MAX_SEGMENT_BYTES:
        raise ValueError("Expected complete 20 ms frames, up to 5 seconds")
    audio = io.BytesIO()
    with wave.open(audio, "wb") as wav:
        wav.setparams((1, 2, RATE, 0, "NONE", "not compressed"))
        wav.writeframes(pcm)

    # An explicit output base keeps stdout enabled with stdin on this CLI.
    # No output file flags are enabled.
    process = await asyncio.create_subprocess_exec(
        str(CLI), "-m", str(weights), "-f", "-", "-of", "preview",
        "-l", "id", "-t", "2", "-bs", "5", "-ac", "256", "-ng", "-nt", "-np",
        stdin=asyncio.subprocess.PIPE,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.DEVNULL,
    )
    try:
        async with asyncio.timeout(15):
            output, _ = await process.communicate(audio.getvalue())
    finally:
        if process.returncode is None:
            try:
                process.kill()
            except ProcessLookupError:
                pass
            await process.wait()
    if process.returncode:
        raise RuntimeError(f"Whisper exited with code {process.returncode}")
    return " ".join(output.decode("utf-8").split())


def wav_frames(path: Path) -> Iterator[bytes]:
    """Stream a local mono PCM16 WAV and pad only its final partial frame."""
    with wave.open(str(path), "rb") as source:
        if source.getnchannels() != 1 or source.getsampwidth() != 2:
            raise ValueError("Gunakan WAV mono PCM 16-bit.")
        rate = source.getframerate()
        resampler = rtc.AudioResampler(rate, RATE) if rate != RATE else None
        buffer = bytearray()
        while True:
            raw = source.readframes(rate // 2)
            if resampler:
                if raw:
                    frame = rtc.AudioFrame(raw, rate, 1, len(raw) // 2)
                    frames = resampler.push(frame)
                else:
                    frames = resampler.flush()
                for item in frames:
                    buffer.extend(bytes(item.data))
            else:
                buffer.extend(raw)
            for i in range(0, len(buffer) - FRAME_BYTES + 1, FRAME_BYTES):
                yield bytes(buffer[i:i + FRAME_BYTES])
            del buffer[:len(buffer) // FRAME_BYTES * FRAME_BYTES]
            if not raw:
                break
        if buffer:
            yield bytes(buffer).ljust(FRAME_BYTES, b"\0")


async def replay(path: Path) -> int:
    """Replay a WAV with the default offline detector and segmenter."""
    audio = LiveSegmenter()
    audio.select("local")
    detect = new_vad()
    count = 0
    for pcm in wav_frames(path):
        part = audio.push(audio.turn, pcm, speech=detect(pcm))
        if part is not None:
            await _show(part)
            count += 1
    last = audio.flush()
    if last is not None:
        await _show(last)
        count += 1
    if count == 0:
        print("Tidak ada segmen ucapan. Whisper tidak dipanggil.")
    return count


async def _show(part: Segment) -> None:
    started = time.perf_counter()
    text = await transcribe(part.pcm)
    elapsed = time.perf_counter() - started
    duration = (part.end_ms - part.start_ms) / 1000
    print(
        f"{part.start_ms:>6}-{part.end_ms:<6} ms | {text or '[tidak dikenali]'} | "
        f"STT {elapsed * 1000:.0f} ms | RTF {elapsed / duration:.2f}",
        flush=True,
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Uji subtitle lokal dari WAV mono PCM16.")
    parser.add_argument("wav", type=Path, nargs="+", help="Lokasi rekaman WAV")
    args = parser.parse_args()
    for index, path in enumerate(args.wav, 1):
        print(f"\nRekaman {index} | WebRTC VAD dan Whisper Base ID")
        asyncio.run(replay(path))
