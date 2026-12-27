r"""Run from the repo root. The audio demo uses only the two public WAV fixtures.

.\services\ai\.venv\Scripts\python.exe -m pytest -s -q services/ai/tests/test_livekit_bridge.py
"""

import asyncio
import io
import json
import subprocess
import time
import wave
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID

import pytest
from livekit import rtc

from live.livekit_bridge import LiveKitBridge

ROOM_ID = UUID(int=101)
ROSTER = {"A": UUID(int=301), "B": UUID(int=302)}
SOUND = b"\x01\x00" * 320
QUIET = bytes(640)


class Microphone:
    source = rtc.TrackSource.SOURCE_MICROPHONE
    muted = False
    track = None

    def __init__(self):
        self.requests = []

    def set_subscribed(self, enabled):
        self.requests.append(enabled)


class OfflineRoom(rtc.EventEmitter):
    """Exercise SDK events and frames locally. Only the SFU transport is simulated."""

    def __init__(self):
        super().__init__()
        self.remote_participants = {
            name: SimpleNamespace(identity=name, track_publications={"mic": Microphone()})
            for name in ("A", "B", "unknown")
        }
        self.local_participant = self
        self.packets = asyncio.Queue()

    async def publish_data(self, payload, *, reliable, topic):
        assert reliable and len(payload) <= 12 * 1024
        event = json.loads(payload)
        assert event["topic"] == topic
        self.packets.put_nowait(event)

    def active(self, *names):
        self.emit("active_speakers_changed", [self.remote_participants[n] for n in names])

    def mic(self, name):
        return self.remote_participants[name].track_publications["mic"]

    def connect_mic(self, name):
        publication = self.mic(name)
        publication.track = FrameStream()
        self.emit("track_subscribed", publication.track, publication, self.remote_participants[name])
        return publication.track


class FrameStream:
    def __init__(self):
        self.frames = asyncio.Queue()
        self.closed = False

    def send(self, pcm):
        for i in range(0, len(pcm), 640):
            frame = rtc.AudioFrame(pcm[i:i + 640], 16000, 1, 320)
            self.frames.put_nowait(rtc.AudioFrameEvent(frame))

    def __aiter__(self):
        return self

    async def __anext__(self):
        return await self.frames.get()

    async def aclose(self):
        self.closed = True


def setup_bridge(monkeypatch, transcribe):
    room = OfflineRoom()

    def stream(track, *, sample_rate, num_channels, frame_size_ms, capacity):
        assert (sample_rate, num_channels, frame_size_ms) == (16000, 1, 20)
        assert 0 < capacity <= 400
        return track

    monkeypatch.setattr(rtc, "AudioStream", stream)
    monkeypatch.setattr("live.livekit_bridge.SWITCH_SECONDS", 0.01)
    bridge = LiveKitBridge(
        room, room_id=ROOM_ID, room_epoch=9, roster=ROSTER.copy(),
        new_vad=lambda: lambda pcm: pcm != QUIET, transcribe=transcribe,
    )
    return room, bridge


def test_confirmed_microphone_only_and_cleanup(monkeypatch):
    async def scenario():
        room, bridge = setup_bridge(monkeypatch, None)
        async with bridge:
            room.active("unknown")
            assert room.mic("unknown").requests == []
            room.mic("A").source = rtc.TrackSource.SOURCE_SCREENSHARE_AUDIO
            room.active("A")
            assert room.mic("A").requests == []
            room.mic("A").source = rtc.TrackSource.SOURCE_MICROPHONE
            room.active("A")
            assert room.mic("A").requests == [True]
            first = room.connect_mic("A")
            await asyncio.sleep(0)
            room.active("B")
            room.active("A")
            await asyncio.sleep(0.03)
            assert room.mic("B").requests == []
            room.active("B")
            await asyncio.sleep(0.03)
            assert room.mic("A").requests == [True, False]
            assert first.closed
            assert room.mic("B").requests == [True]
            second = room.connect_mic("B")
            await asyncio.sleep(0)
            room.emit("participant_disconnected", room.remote_participants["B"])
            await asyncio.sleep(0)
            assert second.closed
        room.active("A")
        assert room.mic("A").requests == [True, False]

    asyncio.run(scenario())


def test_late_transcript_cannot_be_assigned_to_a_new_turn(monkeypatch):
    async def scenario():
        started = asyncio.Event()
        release = asyncio.Event()
        calls = []

        async def recognize(pcm):
            calls.append(pcm)
            if len(calls) == 1:
                started.set()
                await release.wait()
                return "hasil lama"
            return "hasil baru"

        room, bridge = setup_bridge(monkeypatch, recognize)
        async with bridge:
            room.active("A")
            first = room.connect_mic("A")
            first.send(SOUND * 15 + QUIET * 30)
            await asyncio.wait_for(started.wait(), 2)
            room.active("B")
            await asyncio.sleep(0.03)
            room.connect_mic("B")
            room.active("A")
            await asyncio.sleep(0.03)
            assert room.mic("A").requests == [True, False, True]
            current = room.connect_mic("A")
            room.emit("track_unsubscribed", first, room.mic("A"), room.remote_participants["A"])
            release.set()
            current.send(SOUND * 20 + QUIET * 30)
            event = await asyncio.wait_for(room.packets.get(), 2)
            assert event["data"]["text_id"] == "hasil baru"
            assert event["speaker_epoch"] == 3
            assert event["seq"] == 1
            assert calls == [SOUND * 15, SOUND * 20]
            print("\nA1 terlambat setelah A-B-A | ditolak | A3 terkirim")

    asyncio.run(scenario())


def test_blank_and_stt_error_do_not_make_fake_captions(monkeypatch):
    async def scenario():
        async def recognize(pcm):
            if len(pcm) == 640 * 15:
                raise TimeoutError()
            return "   "

        room, bridge = setup_bridge(monkeypatch, recognize)
        async with bridge:
            room.active("A")
            track = room.connect_mic("A")
            track.send(QUIET * 50)
            track.send(SOUND * 15 + QUIET * 30)
            track.send(SOUND * 20 + QUIET * 30)
            for reason in ("bot_error", "stt_unrecognized"):
                event = await asyncio.wait_for(room.packets.get(), 2)
                assert event["topic"] == "rs.status"
                assert event["data"]["status"] == "disrupted"
                assert event["data"]["reason"] == reason
                assert "text_id" not in event["data"]

    asyncio.run(scenario())


def test_two_speakers_publish_distinct_reliable_captions(monkeypatch):
    async def scenario():
        async def recognize(pcm):
            return {SOUND * 20: "dua", SOUND * 25: "bahasa indonesia"}[pcm]

        await replay(monkeypatch, recognize, [SOUND * 20, SOUND * 25], ["dua", "bahasa indonesia"])

    asyncio.run(scenario())


def test_repeated_events_do_not_postpone_the_same_candidate(monkeypatch):
    async def scenario():
        room, bridge = setup_bridge(monkeypatch, None)
        async with bridge:
            room.active("A")
            room.active("B")
            # A restart would use the longer delay and miss the original deadline.
            monkeypatch.setattr("live.livekit_bridge.SWITCH_SECONDS", 1.0)
            room.active("B")
            await asyncio.sleep(0.03)
            assert room.mic("B").requests == [True]

    asyncio.run(scenario())


@pytest.mark.parametrize("event", ["track_muted", "participant_disconnected"])
def test_previous_microphone_leaving_does_not_cancel_new_speaker(monkeypatch, event):
    async def scenario():
        room, bridge = setup_bridge(monkeypatch, None)
        async with bridge:
            room.active("A")
            room.active("B")
            speaker = room.remote_participants["A"]
            if event == "track_muted":
                room.mic("A").muted = True
                room.emit(event, speaker, room.mic("A"))
            else:
                room.emit(event, speaker)
            await asyncio.sleep(0.03)
            assert room.mic("B").requests == [True]

    asyncio.run(scenario())


def test_removing_a_speaker_invalidates_pending_transcript(monkeypatch):
    async def scenario():
        called = asyncio.Event()
        finished = asyncio.Event()

        async def recognize(pcm):
            called.set()
            await finished.wait()
            return "hasil lama"

        room, bridge = setup_bridge(monkeypatch, recognize)
        async with bridge:
            room.active("A")
            track = room.connect_mic("A")
            track.send(SOUND * 18 + QUIET * 30)
            await asyncio.wait_for(called.wait(), 2)
            del bridge.roster["A"]
            finished.set()
            await asyncio.sleep(0)
            assert room.packets.empty()

    asyncio.run(scenario())


def test_stream_error_releases_the_track_for_recovery(monkeypatch):
    async def scenario():
        room, bridge = setup_bridge(monkeypatch, None)
        async with bridge:
            room.active("B")
            track = room.connect_mic("B")
            frame = rtc.AudioFrame(QUIET, 8000, 1, 320)
            track.frames.put_nowait(rtc.AudioFrameEvent(frame))
            await asyncio.sleep(0)
            assert track.closed
            assert room.mic("B").requests == [True, False]
            room.active("B")
            assert room.mic("B").requests == [True, False, True]

    asyncio.run(scenario())


async def replay(monkeypatch, recognize, samples, expected):
    room, bridge = setup_bridge(monkeypatch, recognize)
    events = []
    async with bridge:
        for number, name in enumerate(("A", "B"), 1):
            room.active(name)
            if number == 2:
                await asyncio.sleep(0.03)
            assert room.mic(name).requests == [True]
            track = room.connect_mic(name)
            track.send(samples[number - 1] + QUIET * 30)
            event = await asyncio.wait_for(room.packets.get(), 20)
            data = event["data"]
            assert event["schema_version"] == 1
            assert event["topic"] == "rs.caption.final"
            assert event["room_id"] == str(ROOM_ID) and event["room_epoch"] == 9
            assert event["seq"] == data["seq"] == number
            assert event["speaker_epoch"] == data["speaker_epoch"] == number
            assert data["speaker_id"] == str(ROSTER[name])
            assert data["text_id"] == expected[number - 1]
            assert data["mode"] is None
            assert datetime.fromisoformat(data["spoken_end_at"]) <= datetime.fromisoformat(event["sent_at"])
            events.append(event)
            label = "A" if data["speaker_id"] == str(ROSTER["A"]) else "B"
            print(f"{label} | giliran {number} | subtitle {data['text_id']!r} | {data['spoken_end_at']}")
    assert UUID(events[0]["event_id"]) != UUID(events[1]["event_id"])
    assert UUID(events[0]["data"]["segment_id"]) != UUID(events[1]["data"]["segment_id"])
    assert room.packets.empty()


ROOT = Path(__file__).resolve().parents[3]
AUDIO = ROOT / "raw-datasets/s1-11/audio"
WHISPER = ROOT / Path("raw-datasets/stt-benchmark")
CLI = WHISPER / "whisper-cpp/whisper-cli.exe"
WEIGHTS = WHISPER / "ggml-base-id-q8_0.bin"
RECORDINGS = [AUDIO / "dua.wav", AUDIO / "dua-czechcamp.wav"]


def public_pcm(path):
    """Resample a public recording to the same 20 ms format as the room."""
    with wave.open(str(path), "rb") as source:
        assert source.getnchannels() == 1 and source.getsampwidth() == 2
        raw = source.readframes(source.getnframes())
        rate = source.getframerate()
    resampler = rtc.AudioResampler(rate, 16000)
    frame = rtc.AudioFrame(raw, rate, 1, len(raw) // 2)
    frames = resampler.push(frame) + resampler.flush()
    pcm = b"".join(bytes(item.data) for item in frames)
    return pcm + bytes(-len(pcm) % 640)


def whisper_id(pcm):
    audio = io.BytesIO()
    with wave.open(audio, "wb") as wav:
        wav.setparams((1, 2, 16000, 0, "NONE", "not compressed"))
        wav.writeframes(pcm)
    # This CLI treats "-" as the output name too. An explicit base name
    # restores console output. No file output flags are enabled.
    args = [
        str(CLI), "-m", str(WEIGHTS), "-f", "-", "-of", "preview",
        "-l", "id", "-t", "2", "-bs", "5", "-ac", "256", "-ng", "-nt", "-np",
    ]
    run = subprocess.run(
        args, input=audio.getvalue(), capture_output=True, check=True, timeout=15,
    )
    return run.stdout.decode("utf-8").strip()


def test_stalled_model_and_oversized_json_do_not_block_next_caption(monkeypatch):
    async def scenario():
        async def recognize(pcm):
            if len(pcm) == 640 * 15:
                await asyncio.Event().wait()
            if len(pcm) == 640 * 16:
                return '"' * 8000
            return "lanjut"

        monkeypatch.setattr("live.livekit_bridge.STT_TIMEOUT", 0.05)
        room, bridge = setup_bridge(monkeypatch, recognize)
        async with bridge:
            room.active("A")
            track = room.connect_mic("A")
            for length in (15, 16, 17):
                track.send(SOUND * length + QUIET * 30)
                event = await asyncio.wait_for(room.packets.get(), 2)
                if length < 17:
                    assert event["topic"] == "rs.status"
                    assert "text_id" not in event["data"]
                    assert event["data"]["reason"] == "bot_error"
                else:
                    assert event["data"]["text_id"] == "lanjut"
                    assert event["seq"] == 3

    asyncio.run(scenario())


def test_public_audio_demo(monkeypatch):
    """The two recordings say the same word. Compare PCM to catch swapped tracks."""
    if not all(path.is_file() for path in [CLI, WEIGHTS, *RECORDINGS]):
        pytest.skip("Demo lokal memerlukan dua WAV publik dan Whisper Base ID di raw-datasets")
    print("\nS2-01 | LiveKit offline | Whisper Base ID | dua rekaman publik")
    samples = [public_pcm(path) for path in RECORDINGS]
    assert samples[0] != samples[1]
    received = []

    async def recognize(pcm):
        received.append(pcm)
        started = time.perf_counter()
        text = await asyncio.to_thread(whisper_id, pcm)
        elapsed = time.perf_counter() - started
        duration = len(pcm) / 32000
        print(f"Audio {duration:.2f} s | Whisper lokal {elapsed * 1000:.0f} ms | RTF {elapsed / duration:.2f}")
        return text

    asyncio.run(replay(monkeypatch, recognize, samples, ["2", "2"]))
    assert received == samples
    print("Audio tiap giliran cocok dengan sumber. Dua subtitle terkirim ke penerima uji.")
