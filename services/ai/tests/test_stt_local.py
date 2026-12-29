"""Exercise the local speech adapter without model weights or private audio."""

import asyncio
import io
import random
import wave
from pathlib import Path
from unittest.mock import AsyncMock

import pytest

from live.segmenter import LiveSegmenter
from stt import local


def test_short_final_frame_is_padded_once_and_silence_skips_the_model(monkeypatch, tmp_path):
    audio = tmp_path / "hening.wav"
    with wave.open(str(audio), "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        wav.writeframes(bytes(642))
    assert list(local.wav_frames(audio)) == [bytes(640), bytes(640)]
    recognize = AsyncMock()
    monkeypatch.setattr(local, "transcribe", recognize)
    assert asyncio.run(local.replay(audio)) == 0
    recognize.assert_not_awaited()


def test_replay_flushes_last_word_without_artificial_pause(monkeypatch):
    pcm = b"\x01\x00" * 320
    monkeypatch.setattr(local, "wav_frames", lambda path: iter([pcm] * 17))
    monkeypatch.setattr(local, "new_vad", lambda: lambda data: True)
    recognize = AsyncMock(return_value="dua")
    monkeypatch.setattr(local, "transcribe", recognize)
    assert asyncio.run(local.replay(Path("synthetic.wav"))) == 1
    recognize.assert_awaited_once_with(pcm * 17)


def test_detector_never_sends_silence_or_seeded_noise_to_stt():
    stream = LiveSegmenter()
    stream.select("offline")
    detect = local.new_vad()
    noise = random.Random(17)
    for level in (0, 1200, 0):
        for _ in range(75):
            frame = b"".join(
                noise.randint(-level, level).to_bytes(2, "little", signed=True) for _ in range(320)
            )
            assert stream.push(stream.turn, frame, speech=detect(frame)) is None
    assert stream.flush() is None
    print("\nHening dan derau acak | 0 segmen untuk Whisper")


@pytest.mark.parametrize("pcm", [b"", bytes(639), bytes(641), bytes(1280)])
def test_detector_rejects_wrong_frame_sizes(pcm):
    with pytest.raises(ValueError):
        local.new_vad()(pcm)


@pytest.mark.parametrize("pcm", [b"", bytes(639), bytes(640 * 251)])
def test_invalid_segment_does_not_start_whisper(pcm):
    with pytest.raises(ValueError):
        asyncio.run(local.transcribe(pcm))


def test_whisper_receives_mono_wav_on_stdin_and_returns_utf8(monkeypatch):
    pcm = b"\x7f\x00" * 4800
    process = AsyncMock(returncode=0)
    process.communicate.return_value = (b"\r\n  dua  ", None)
    launch = AsyncMock(return_value=process)
    monkeypatch.setattr(asyncio, "create_subprocess_exec", launch)
    assert asyncio.run(local.transcribe(pcm)) == "dua"
    args, kwargs = launch.call_args
    assert args[args.index("-f") + 1] == "-"
    assert args[args.index("-l") + 1] == "id"
    assert kwargs["stdin"] == asyncio.subprocess.PIPE
    audio = process.communicate.call_args.args[0]
    with wave.open(io.BytesIO(audio), "rb") as wav:
        assert (wav.getframerate(), wav.getnchannels(), wav.getsampwidth()) == (16000, 1, 2)
        assert wav.readframes(wav.getnframes()) == pcm


def test_silero_filters_noise_that_can_reach_whisper():
    import numpy as np

    noise = np.random.default_rng(2913).normal(0, 2000, 64000)
    assert not local.has_speech(noise.clip(-32768, 32767).astype("<i2").tobytes())


def test_model_directory_does_not_require_repo_on_linux(tmp_path):
    assert local.model_directory(None, linux=True) == Path("/data/models")
    assert local.model_directory(str(tmp_path), linux=True) == tmp_path


def test_filtered_worker_serializes_live_and_studio(monkeypatch):
    async def scenario():
        models = []
        active = False

        async def recognize(pcm, *, weights):
            nonlocal active
            assert not active
            active = True
            await asyncio.sleep(0.01)
            models.append(weights.name)
            active = False
            return "2"

        monkeypatch.setattr(local, "transcribe", recognize)
        monkeypatch.setattr(local, "has_speech", any)
        worker = local.SpeechWorker()
        assert await worker.live(bytes(640 * 15)) is None
        speech = b"1" * (640 * 15)
        assert await asyncio.gather(worker.live(speech), worker.studio(speech)) == ["2", "2"]
        assert sorted(models) == ["ggml-base-id-q8_0.bin", "ggml-small-id-q8_0.bin"]

    asyncio.run(scenario())


def test_live_session_holds_studio_even_between_utterances(monkeypatch):
    async def scenario():
        worker = local.SpeechWorker()
        recognize = AsyncMock(return_value="dua")
        monkeypatch.setattr(local, "has_speech", any)
        monkeypatch.setattr(local, "transcribe", recognize)
        speech = b"1" * (640 * 15)
        async with worker.live_session() as live:
            pending = asyncio.create_task(worker.studio(speech))
            await asyncio.sleep(0)
            assert await live(speech) == "dua"
            assert not pending.done()
            assert recognize.await_count == 1
        assert await asyncio.wait_for(pending, 1) == "dua"
        assert recognize.await_count == 2

    asyncio.run(scenario())


def test_failed_process_cannot_return_partial_transcript(monkeypatch):
    process = AsyncMock(returncode=1)
    process.communicate.return_value = (b"dua", None)
    monkeypatch.setattr(asyncio, "create_subprocess_exec", AsyncMock(return_value=process))
    with pytest.raises(RuntimeError):
        asyncio.run(local.transcribe(bytes(640 * 15)))


def test_cancellation_terminates_and_reaps_whisper(monkeypatch):
    async def scenario():
        started = asyncio.Event()

        async def stall(data):
            started.set()
            await asyncio.Event().wait()

        process = AsyncMock(returncode=None)
        process.kill = lambda: setattr(process, "returncode", -1)
        process.communicate.side_effect = stall
        monkeypatch.setattr(asyncio, "create_subprocess_exec", AsyncMock(return_value=process))
        task = asyncio.create_task(local.transcribe(bytes(640 * 15)))
        await asyncio.wait_for(started.wait(), 2)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert process.returncode == -1
        process.wait.assert_awaited_once()

    asyncio.run(scenario())
