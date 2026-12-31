r"""Run from the repo root. The audio demo uses only the two public WAV fixtures.

.\services\ai\.venv\Scripts\python.exe -m pytest -s -q services/ai/tests/test_livekit_bridge.py
"""

import asyncio
import json
import time
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import UUID

import pytest
from livekit import rtc

from live.livekit_bridge import LiveKitBridge, build_translator
from stt import local
from translation.resolver import Clip, Rule, UnknownContextError


def synthetic_vad():
    # Deterministic marker exclusively for tests of transport and turn changes.
    return lambda pcm: pcm != QUIET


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
        event = await self.frames.get()
        self.frames.task_done()
        return event

    async def aclose(self):
        self.closed = True


def setup_bridge(monkeypatch, transcribe, *, new_vad=synthetic_vad, translate=None, clock=None):
    room = OfflineRoom()

    def stream(track, *, sample_rate, num_channels, frame_size_ms, capacity):
        assert (sample_rate, num_channels, frame_size_ms) == (16000, 1, 20)
        assert 0 < capacity <= 400
        return track

    monkeypatch.setattr(rtc, "AudioStream", stream)
    monkeypatch.setattr("live.livekit_bridge.SWITCH_SECONDS", 0.01)
    bridge = LiveKitBridge(
        room, room_id=ROOM_ID, room_epoch=9, roster=ROSTER.copy(),
        new_vad=new_vad, transcribe=transcribe, translate=translate, clock=clock,
    )
    return room, bridge


def test_early_result_waits_for_final_or_is_discarded(monkeypatch):
    async def scenario(resume):
        calls = asyncio.Queue()

        async def recognize(pcm):
            calls.put_nowait(pcm)
            return "full" if len(pcm) > 15 * 640 else "first"

        room, bridge = setup_bridge(monkeypatch, recognize)
        async with bridge:
            bridge.set_floor("A")
            track = room.connect_mic("A")
            track.send(SOUND * 15 + QUIET * 15)
            assert await asyncio.wait_for(calls.get(), 0.5) == SOUND * 15
            assert room.packets.empty()
            if resume:
                track.send(SOUND * 15 + QUIET * 30)
            else:
                track.send(QUIET * 15)
            event = await asyncio.wait_for(room.packets.get(), 1)
            assert event["data"]["text_id"] == ("full" if resume else "first")
            assert calls.qsize() == int(resume)
            assert room.packets.empty()

    asyncio.run(scenario(False))
    asyncio.run(scenario(True))


def test_retry_draft_once_after_a_false_endpoint(monkeypatch):
    async def scenario():
        calls = asyncio.Queue()

        async def recognize(pcm):
            calls.put_nowait(pcm)
            return str(len(pcm))

        room, bridge = setup_bridge(monkeypatch, recognize)
        async with bridge:
            bridge.set_floor("A")
            track = room.connect_mic("A")
            track.send(SOUND * 15 + QUIET * 27)
            assert await asyncio.wait_for(calls.get(), 0.5) == SOUND * 15
            track.send(SOUND * 5 + QUIET * 20)
            second = SOUND * 15 + QUIET * 27 + SOUND * 5
            assert await asyncio.wait_for(calls.get(), 0.5) == second
            assert room.packets.empty()
            track.send(SOUND * 5 + QUIET * 20)
            await track.frames.join()
            await asyncio.sleep(0)
            assert calls.empty()
            track.send(QUIET * 10)
            event = await asyncio.wait_for(room.packets.get(), 1)
            assert event["data"]["text_id"] == str(len(second + QUIET * 20 + SOUND * 5))
            assert calls.qsize() == 1

    asyncio.run(scenario())


def test_resumed_speech_cancels_stuck_draft_before_final(monkeypatch):
    async def scenario():
        started, cleaned = asyncio.Event(), asyncio.Event()
        calls = []

        async def recognize(pcm):
            calls.append(pcm)
            if len(calls) == 1:
                started.set()
                try:
                    await asyncio.Event().wait()
                finally:
                    await asyncio.sleep(0)
                    cleaned.set()
            assert cleaned.is_set()
            return "full"

        room, bridge = setup_bridge(monkeypatch, recognize)
        async with bridge:
            bridge.set_floor("A")
            track = room.connect_mic("A")
            track.send(SOUND * 15 + QUIET * 15)
            await asyncio.wait_for(started.wait(), 1)
            track.send(SOUND * 20 + QUIET * 30)
            event = await asyncio.wait_for(room.packets.get(), 1)
            assert event["data"]["text_id"] == "full"
            assert calls == [SOUND * 15, SOUND * 15 + QUIET * 15 + SOUND * 20]
            assert room.packets.empty()

    asyncio.run(scenario())


def test_new_segment_cannot_invalidate_previous_final(monkeypatch):
    async def scenario():
        started, release = asyncio.Event(), asyncio.Event()
        calls = []

        async def recognize(pcm):
            calls.append(len(pcm) // 640)
            started.set()
            await release.wait()
            return "ok"

        room, bridge = setup_bridge(monkeypatch, recognize)
        async with bridge:
            bridge.set_floor("A")
            track = room.connect_mic("A")
            track.send(SOUND * 15 + QUIET * 15)
            await asyncio.wait_for(started.wait(), 1)
            track.send(QUIET * 15 + SOUND * 10 + QUIET + SOUND * 10 + QUIET * 30)
            await asyncio.wait_for(track.frames.join(), 1)
            release.set()
            for _ in range(2):
                assert (await asyncio.wait_for(room.packets.get(), 1))["topic"] == "rs.caption.final"
            assert calls == [15, 21]

    asyncio.run(scenario())


def test_turn_change_during_early_recognition(monkeypatch):
    async def scenario():
        started, release = asyncio.Event(), asyncio.Event()
        busy = False

        async def recognize(pcm):
            nonlocal busy
            assert not busy
            busy = True
            started.set()
            try:
                await release.wait()
            finally:
                busy = False
            return "old" if pcm == SOUND * 15 else "new"

        room, bridge = setup_bridge(monkeypatch, recognize)
        async with bridge:
            bridge.set_floor("A")
            room.connect_mic("A").send(SOUND * 15 + QUIET * 15)
            await asyncio.wait_for(started.wait(), 0.5)
            bridge.set_floor("B")
            room.connect_mic("B").send(SOUND * 20 + QUIET * 30)
            await asyncio.sleep(0)
            release.set()
            event = await asyncio.wait_for(room.packets.get(), 1)
            assert event["data"]["text_id"] == "new"
            assert room.packets.empty()

    asyncio.run(scenario())


def test_revoked_draft_does_not_block_next_three_captions(monkeypatch):
    async def scenario():
        started, cancelled = asyncio.Event(), asyncio.Event()

        async def recognize(pcm):
            if pcm == SOUND * 15:
                started.set()
                try:
                    await asyncio.Event().wait()
                finally:
                    await asyncio.sleep(0.025)  # Reap the old Whisper child.
                    cancelled.set()
            assert cancelled.is_set()
            return str(len(pcm) // 640)

        room, bridge = setup_bridge(monkeypatch, recognize)
        async with bridge:
            bridge.set_floor("A")
            room.connect_mic("A").send(SOUND * 15 + QUIET * 15)
            await asyncio.wait_for(started.wait(), 1)
            bridge.set_floor("B")
            track = room.connect_mic("B")
            for count in (16, 17, 18):
                track.send(SOUND * count + QUIET * 30)
            for expected in ("16", "17", "18"):
                event = await asyncio.wait_for(room.packets.get(), 1)
                assert event["data"]["text_id"] == expected
            assert room.packets.empty()

    asyncio.run(scenario())


def test_caption_survives_visual_backlog(monkeypatch):
    async def scenario():
        async def recognize(_):
            return "dua"

        translator = build_translator(
            rules=[Rule(("dua",), "two", "local", "approved", "fixture")],
            manifest={"two": Clip("two", 1900, "rig", "lib", "local", "approved")},
            variant="local", rig_version="rig", library_version="lib",
        )
        room, bridge = setup_bridge(monkeypatch, recognize, translate=translator)
        async with bridge:
            bridge.set_floor("A")
            room.connect_mic("A").send((SOUND * 15 + QUIET * 30) * 2)
            packets = [await asyncio.wait_for(room.packets.get(), 1) for _ in range(4)]
            assert [p["topic"] for p in packets] == [
                "rs.caption.final", "rs.status", "rs.caption.final", "rs.animation.plan"
            ]
            assert packets[1]["data"]["reason"] == "late_segment"

    asyncio.run(scenario())


def test_visual_schedule_does_not_delay_captions_or_cross_turns(monkeypatch):
    async def scenario():
        async def recognize(_):
            return "dua"

        translator = build_translator(
            rules=[Rule(("dua",), "two", "local", "approved", "fixture")],
            manifest={"two": Clip("two", 3100, "rig", "lib", "local", "approved")},
            variant="local", rig_version="rig", library_version="lib",
        )
        now = datetime(2027, 1, 1, tzinfo=UTC)
        room, bridge = setup_bridge(monkeypatch, recognize, translate=translator, clock=lambda: now)

        async def send(track):
            track.send(SOUND * 15 + QUIET * 30)
            caption = await asyncio.wait_for(room.packets.get(), 1)
            assert caption["topic"] == "rs.caption.final"
            return (await asyncio.wait_for(room.packets.get(), 1))["data"]

        async with bridge:
            bridge.set_floor("A")
            track = room.connect_mic("A")
            assert (await send(track))["starts_at"] == now.isoformat()
            second = await send(track)
            assert second["starts_at"] == (now + timedelta(milliseconds=3100)).isoformat()
            assert second["cues"][0]["duration_ms"] == 3100
            assert (await send(track))["status"] == "text_only"
            bridge.set_floor("B")
            assert (await send(room.connect_mic("B")))["starts_at"] == now.isoformat()

    asyncio.run(scenario())


def test_long_live_segment_uses_natural_pause(monkeypatch):
    async def scenario():
        async def recognize(_):
            return "ok"

        room, bridge = setup_bridge(monkeypatch, recognize)
        async with bridge:
            bridge.set_floor("A")
            room.connect_mic("A").send(SOUND * 160 + QUIET * 25)
            event = await asyncio.wait_for(room.packets.get(), 0.7)
            assert event["topic"] == "rs.caption.final"

    asyncio.run(scenario())


def test_repeated_pauses_cost_at_most_one_extra_inference(monkeypatch):
    async def scenario():
        calls = []

        async def recognize(pcm):
            calls.append(pcm)
            return "ok"

        room, bridge = setup_bridge(monkeypatch, recognize)
        async with bridge:
            bridge.set_floor("A")
            track = room.connect_mic("A")
            for _ in range(3):
                track.send(SOUND * 15 + QUIET * 16)
                await track.frames.join()
                await asyncio.sleep(0)
                assert room.packets.empty()
            track.send(SOUND * 15 + QUIET * 30)
            assert (await asyncio.wait_for(room.packets.get(), 1))["topic"] == "rs.caption.final"
            assert calls == [SOUND * 15, (SOUND * 15 + QUIET * 16) * 3 + SOUND * 15]

    asyncio.run(scenario())


def test_ready_only_after_valid_frame_and_clear_on_mute(monkeypatch):
    async def scenario():
        room, bridge = setup_bridge(monkeypatch, None)
        async with bridge:
            assert bridge.set_floor("A")
            track = room.connect_mic("A")
            assert not bridge.audio_ready
            track.send(QUIET * 40)
            await asyncio.wait_for(track.frames.join(), 1)
            assert bridge.audio_ready
            assert bridge._jobs.empty()
            room.emit("track_muted", room.remote_participants["A"], room.mic("A"))
            assert not bridge.audio_ready

    asyncio.run(scenario())


@pytest.mark.parametrize("voiced, pause", [(15, 30), (150, 25), (5, 30), (245, 5)])
def test_live_preserves_unvoiced_onset_across_boundary(monkeypatch, voiced, pause):
    async def scenario():
        received = asyncio.Queue()

        async def capture(pcm):
            received.put_nowait(pcm)
            return "ok"

        room, bridge = setup_bridge(monkeypatch, capture, new_vad=lambda: lambda p: p == SOUND)
        soft = b"\x03\x00" * 320
        async with bridge:
            bridge.set_floor("A")
            track = room.connect_mic("A")
            tail = QUIET * max(0, pause - 7) + soft * min(pause, 7)
            track.send(SOUND * voiced + tail)
            await asyncio.wait_for(track.frames.join(), 1)
            if voiced >= 15:
                assert await asyncio.wait_for(received.get(), 1) == SOUND * voiced
                await asyncio.wait_for(room.packets.get(), 1)
            else:
                assert received.empty()
            track.send(SOUND * 17 + QUIET * 30)
            captured = await asyncio.wait_for(received.get(), 1)
            assert captured == tail[-6400:] + SOUND * 17
            await asyncio.wait_for(room.packets.get(), 1)
            assert received.empty()

    asyncio.run(scenario())


@pytest.mark.parametrize("mute", [True, False])
def test_live_discards_unvoiced_onset_when_mic_changes(monkeypatch, mute):
    async def scenario():
        received = asyncio.Queue()

        async def capture(pcm):
            received.put_nowait(pcm)
            return "ok"

        room, bridge = setup_bridge(monkeypatch, capture, new_vad=lambda: lambda p: p == SOUND)
        async with bridge:
            bridge.set_floor("A")
            old = room.connect_mic("A")
            old.send(SOUND * 15 + QUIET * 20 + b"\x03\x00" * 3200)
            await asyncio.wait_for(room.packets.get(), 1)
            assert received.get_nowait() == SOUND * 15
            if mute:
                room.emit("track_muted", room.remote_participants["A"], room.mic("A"))
            name = "A" if mute else "B"
            bridge.set_floor(name)
            room.connect_mic(name).send(SOUND * 17 + QUIET * 30)
            assert await asyncio.wait_for(received.get(), 1) == SOUND * 17

    asyncio.run(scenario())


def test_live_preroll_is_bounded_and_private_to_turn(monkeypatch):
    async def scenario():
        received = asyncio.Queue()

        async def capture(pcm):
            received.put_nowait(pcm)
            return None

        room, bridge = setup_bridge(monkeypatch, capture, new_vad=lambda: lambda p: p == SOUND)
        soft = b"\x02\x00" * 320
        async with bridge:
            bridge.set_floor("A")
            old = room.connect_mic("A")
            old.send(soft * 12)
            await asyncio.wait_for(old.frames.join(), 1)
            bridge.set_floor("B")
            current = room.connect_mic("B")
            current.send(SOUND * 15 + QUIET * 30)
            assert await asyncio.wait_for(received.get(), 1) == SOUND * 15
            current.send(soft * 12 + SOUND * 15 + QUIET * 30)
            assert await asyncio.wait_for(received.get(), 1) == soft * 10 + SOUND * 15
            current.send(soft * 10 + SOUND * 250)
            assert await asyncio.wait_for(received.get(), 1) == SOUND * 250

    asyncio.run(scenario())


def test_heartbeat_tracks_turns_and_connection(monkeypatch):
    async def scenario():
        room, bridge = setup_bridge(monkeypatch, None)
        monkeypatch.setattr("live.livekit_bridge.HEARTBEAT_SECONDS", 0.025)

        async def beat():
            event = await asyncio.wait_for(room.packets.get(), 1)
            assert event["topic"] == "rs.heartbeat"
            assert event["room_epoch"] == event["data"]["epoch"] == 9
            assert event["data"]["last_seq"] == event["seq"] - 1
            return event

        async with bridge:
            idle = await beat()
            assert idle["speaker_epoch"] == 0
            assert idle["data"]["status"] == "idle"
            assert idle["data"]["active_speaker_id"] is None
            for epoch, name in enumerate(("A", "B"), 1):
                if name == "B":
                    room.emit("participant_disconnected", room.remote_participants["A"])
                room.active(name)
                track = room.connect_mic(name)
                assert (await beat())["data"]["status"] == "idle"
                track.send(QUIET)
                event = await beat()
                assert event["speaker_epoch"] == epoch
                assert event["data"]["active_speaker_id"] == str(ROSTER[name])
                assert event["data"]["status"] == "listening"
            room.emit("reconnecting")
            await asyncio.sleep(0.06)
            assert room.packets.empty()
            room.emit("reconnected")
            resumed = await beat()
            assert resumed["speaker_epoch"] == 2
            assert resumed["data"]["active_speaker_id"] is None
            room.emit("disconnected", None)
            await asyncio.sleep(0.06)
            assert room.packets.empty()

    asyncio.run(scenario())


def test_heartbeat_waits_for_caption_and_recovers_from_failed_send(monkeypatch):
    async def scenario():
        async def recognize(_):
            return "dua"

        room, bridge = setup_bridge(monkeypatch, recognize)
        monkeypatch.setattr("live.livekit_bridge.HEARTBEAT_SECONDS", 0.03)
        publish = room.publish_data
        started, release = asyncio.Event(), asyncio.Event()
        failed = False

        async def delayed(payload, *, reliable, topic):
            nonlocal failed
            if topic == "rs.caption.final":
                started.set()
                await release.wait()
            elif not failed:
                failed = True
                raise RuntimeError("offline")
            await publish(payload, reliable=reliable, topic=topic)

        room.publish_data = delayed
        async with bridge:
            room.active("A")
            room.connect_mic("A").send(SOUND * 15 + QUIET * 30)
            await asyncio.wait_for(started.wait(), 1)
            await asyncio.sleep(0.07)
            assert not failed and room.packets.empty()
            release.set()
            caption = await asyncio.wait_for(room.packets.get(), 1)
            pulse = await asyncio.wait_for(room.packets.get(), 1)
            assert caption["topic"] == "rs.caption.final"
            assert failed and pulse["topic"] == "rs.heartbeat"
            assert pulse["data"]["last_seq"] == caption["seq"] < pulse["seq"]
        await asyncio.sleep(0.07)
        assert room.packets.empty()

    asyncio.run(scenario())


def test_heartbeat_does_not_release_old_caption_after_speaker_leaves(monkeypatch):
    async def scenario():
        started, release, recognized = asyncio.Event(), asyncio.Event(), asyncio.Event()

        async def recognize(_):
            recognized.set()
            return "dua"

        room, bridge = setup_bridge(monkeypatch, recognize)
        monkeypatch.setattr("live.livekit_bridge.HEARTBEAT_SECONDS", 0.05)
        publish = room.publish_data

        async def delayed(payload, *, reliable, topic):
            if topic == "rs.heartbeat":
                started.set()
                await release.wait()
            await publish(payload, reliable=reliable, topic=topic)

        room.publish_data = delayed
        async with bridge:
            room.active("A")
            track = room.connect_mic("A")
            await asyncio.wait_for(started.wait(), 1)
            track.send(SOUND * 15 + QUIET * 30)
            await asyncio.wait_for(recognized.wait(), 1)
            room.emit("participant_disconnected", room.remote_participants["A"])
            room.active("B")
            release.set()
            first = await asyncio.wait_for(room.packets.get(), 1)
            second = await asyncio.wait_for(room.packets.get(), 1)
            assert first["topic"] == second["topic"] == "rs.heartbeat"
            assert second["data"]["active_speaker_id"] == str(ROSTER["B"])
            assert second["data"]["last_seq"] == first["seq"]

    asyncio.run(scenario())


def test_host_floor_starts_without_speaker_event_and_blocks_overrides(monkeypatch):
    async def scenario():
        room, bridge = setup_bridge(monkeypatch, None)
        async with bridge:
            assert bridge.set_floor("A")
            room.connect_mic("A")
            room.active("B")
            await asyncio.sleep(0.03)
            assert bridge.set_floor("A")
            assert room.mic("A").requests == [True]
            assert room.mic("B").requests == []
            assert bridge.set_floor("B")
            assert room.mic("A").requests == [True, False]
            assert not bridge.set_floor("unknown")
            assert room.mic("B").requests == [True, False]
            assert room.mic("unknown").requests == []
            room.mic("B").muted = True
            assert not bridge.set_floor("B")
            room.mic("B").muted = False
            room.mic("B").source = rtc.TrackSource.SOURCE_SCREENSHARE_AUDIO
            assert not bridge.set_floor("B")
            assert bridge.set_floor("A")
            bridge.set_floor(None)
            room.active("A")
            assert bridge.audio.turn is None
            assert room.mic("A").requests == [True, False, True, False]

    asyncio.run(scenario())


def test_host_floor_only_accepts_commands_in_connected_session(monkeypatch):
    async def scenario():
        room, bridge = setup_bridge(monkeypatch, None)
        assert not bridge.set_floor("A")
        async with bridge:
            room.emit("reconnecting")
            assert not bridge.set_floor("A")
            room.emit("reconnected")
            assert bridge.set_floor("A")
        assert not bridge.set_floor("A")
        assert room.mic("A").requests == [True, False]

    asyncio.run(scenario())


@pytest.mark.parametrize("loss", ["mute", "roster", "reconnect", "leave", "revoke"])
def test_host_floor_discards_pending_work(monkeypatch, loss):
    async def scenario():
        started, resume = asyncio.Event(), asyncio.Event()

        async def recognize(pcm):
            started.set()
            await resume.wait()
            return "stale"

        room, bridge = setup_bridge(monkeypatch, recognize)
        async with bridge:
            assert bridge.set_floor("A")
            stream = room.connect_mic("A")
            stream.send((SOUND * 15 + QUIET * 30) * 2)
            await asyncio.wait_for(started.wait(), 2)
            user = room.remote_participants["A"]
            if loss == "mute":
                room.emit("track_muted", user, room.mic("A"))
            elif loss == "roster":
                del bridge.roster["A"]
                room.active("B")
            elif loss == "reconnect":
                room.emit("reconnecting")
                room.emit("reconnected")
            elif loss == "leave":
                room.emit("participant_disconnected", user)
            else:
                bridge.set_floor(None)
            assert bridge._jobs.empty()
            resume.set()
            room.active("A")
            await asyncio.sleep(0.02)
            assert bridge.audio.turn is None
            assert stream.closed and room.packets.empty()

    asyncio.run(scenario())


def test_host_floor_retry_after_failed_subscription(monkeypatch):
    async def scenario():
        room, bridge = setup_bridge(monkeypatch, None)
        async with bridge:
            mic = room.mic("A")
            mic.sid = "mic-A"
            assert bridge.set_floor("A")
            user = room.remote_participants["A"]
            room.emit("track_subscription_failed", user, "other", "failed")
            assert bridge.audio.turn is not None
            room.emit("track_subscription_failed", user, mic.sid, "failed")
            assert bridge.audio.turn is None
            assert bridge.set_floor("A")
            assert mic.requests == [True, False, True]

    asyncio.run(scenario())


def test_host_floor_rapid_reselection_survives_late_unsubscribe(monkeypatch):
    async def scenario():
        async def recognize(pcm):
            return "current"

        room, bridge = setup_bridge(monkeypatch, recognize)
        async with bridge:
            for name in "ABA":
                assert bridge.set_floor(name)
            first = room.connect_mic("A")
            room.emit("track_unsubscribed", first, room.mic("A"), room.remote_participants["A"])
            assert bridge.audio.turn is not None
            current = room.connect_mic("A")
            current.send(SOUND * 20 + QUIET * 30)
            event = await asyncio.wait_for(room.packets.get(), 2)
            assert event["data"]["speaker_id"] == str(ROSTER["A"])
            assert event["data"]["text_id"] == "current"

    asyncio.run(scenario())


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


def test_filtered_noise_does_not_report_a_bot_failure(monkeypatch):
    async def scenario():
        async def recognize(pcm):
            return None if len(pcm) == 640 * 15 else "dua"

        room, bridge = setup_bridge(monkeypatch, recognize)
        async with bridge:
            room.active("A")
            track = room.connect_mic("A")
            track.send(SOUND * 15 + QUIET * 30 + SOUND * 20 + QUIET * 30)
            event = await asyncio.wait_for(room.packets.get(), 1)
            assert event["topic"] == "rs.caption.final"
            assert event["data"]["text_id"] == "dua"
            assert event["seq"] == 1

    asyncio.run(scenario())


def test_blank_and_stt_error_do_not_make_fake_captions(monkeypatch):
    async def scenario():
        async def recognize(pcm):
            if pcm == QUIET * 10 + SOUND * 15:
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


async def replay(monkeypatch, recognize, samples, expected, *, new_vad=synthetic_vad):
    room, bridge = setup_bridge(monkeypatch, recognize, new_vad=new_vad)
    events = []
    async with bridge:
        for number, name in enumerate(("A", "B"), 1):
            room.active(name)
            if number == 2:
                await asyncio.sleep(0.03)
            assert room.mic(name).requests == [True]
            track = room.connect_mic(name)
            track.send(samples[number - 1] + QUIET * 45)
            async with asyncio.timeout(20):
                event = await room.packets.get()
                while event["topic"] == "rs.heartbeat":
                    event = await room.packets.get()
            data = event["data"]
            assert event["schema_version"] == 1
            assert event["topic"] == "rs.caption.final"
            assert event["room_id"] == str(ROOM_ID) and event["room_epoch"] == 9
            assert event["seq"] == data["seq"]
            assert not events or event["seq"] > events[-1]["seq"]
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


AUDIO = local.ROOT / "raw-datasets/s1-11/audio"
RECORDINGS = [AUDIO / "dua.wav", AUDIO / "dua-czechcamp.wav"]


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


def test_offline_room_rejects_noise_before_transcription(monkeypatch):
    async def scenario():
        calls = []

        async def recognize(pcm):
            calls.append(len(pcm))
            return "salah"

        room, bridge = setup_bridge(monkeypatch, recognize, new_vad=local.new_vad)
        async with bridge:
            room.active("A")
            track = room.connect_mic("A")
            track.send(QUIET * 50 + SOUND * 80 + QUIET * 50)
            await asyncio.wait_for(track.frames.join(), 2)
            await asyncio.sleep(0)
            assert calls == []
            assert room.packets.empty()

    asyncio.run(scenario())


def test_public_audio_demo(monkeypatch):
    """The two recordings say the same word. Compare PCM to catch swapped tracks."""
    if not all(path.is_file() for path in [local.CLI, local.WEIGHTS, *RECORDINGS]):
        pytest.skip("Demo lokal memerlukan dua WAV publik dan Whisper Base ID di raw-datasets")
    print("\nS2-01 | LiveKit offline | WebRTC VAD | Whisper Base ID | dua rekaman publik")
    samples = [b"".join(local.wav_frames(path)) for path in RECORDINGS]
    assert samples[0] != samples[1]
    received = []

    async def recognize(pcm):
        received.append(pcm)
        started = time.perf_counter()
        text = await local.transcribe(pcm)
        elapsed = time.perf_counter() - started
        duration = len(pcm) / 32000
        print(f"Audio {duration:.2f} s | Whisper lokal {elapsed * 1000:.0f} ms | RTF {elapsed / duration:.2f}")
        return text

    asyncio.run(replay(monkeypatch, recognize, samples, ["2", "2"], new_vad=local.new_vad))
    assert len(received) == 2
    for index, segment in enumerate(received):
        # VAD trims leading and trailing silence. Speech must still belong to its own track.
        assert segment in samples[index] + QUIET * 45
        assert segment not in samples[1 - index] + QUIET * 45
    print("Audio tiap giliran cocok dengan sumber. Dua subtitle terkirim ke penerima uji.")


def test_room_requires_registry_for_non_default_context():
    with pytest.raises(UnknownContextError):
        build_translator(
            rules=(), manifest={}, variant="local", rig_version="rig1",
            library_version="v1", context_id="pti_basic",
        )


def test_live_translation_publishes_animation_plan_and_text_only_fallback(monkeypatch):
    rules = (
        Rule(("uji urutan",), "test:pti_os", "local", "approved", "fixture-review",
             following_gloss_ids=("test:next",)),
        Rule(
            ("sistem operasi", "operating system"),
            "test:pti_os",
            "local",
            "approved",
            "fixture-review",
            context_id="pti_basic",
            concept_id="pti.sistem_operasi",
        ),
    )
    manifest = {
        "test:pti_os": Clip("pti_os_v1", 1400, "rs-humanoid-v1", "rs-lib-1", "local", "approved"),
        "test:next": Clip("next_v1", 800, "rs-humanoid-v1", "rs-lib-1", "local", "approved"),
    }
    allowed = frozenset({"general", "pti_basic"})

    with pytest.raises(UnknownContextError):
        build_translator(
            rules=rules,
            manifest=manifest,
            variant="local",
            rig_version="rs-humanoid-v1",
            library_version="rs-lib-1",
            context_id="invalid_ctx",
            allowed_contexts=allowed,
        )

    async def scenario(context_id: str, utterance: str):
        translator = build_translator(
            rules=rules,
            manifest=manifest,
            variant="local",
            rig_version="rs-humanoid-v1",
            library_version="rs-lib-1",
            context_id=context_id,
            allowed_contexts=allowed,
            glossary_version="0.1.0",
        )

        async def recognize(_pcm):
            return utterance

        room, bridge = setup_bridge(monkeypatch, recognize, translate=translator)
        async with bridge:
            room.active("A")
            track = room.connect_mic("A")
            track.send(SOUND * 15 + QUIET * 30)
            caption = await asyncio.wait_for(room.packets.get(), 2)
            followup = await asyncio.wait_for(room.packets.get(), 2)
            return caption, followup

    # Matching topic context emits caption + animation plan.
    caption, plan = asyncio.run(scenario("pti_basic", "Operating system."))
    assert caption["topic"] == "rs.caption.final"
    assert caption["seq"] == 1
    assert caption["data"]["text_id"] == "Operating system."
    assert caption["data"]["mode"] is None
    assert plan["topic"] == "rs.animation.plan"
    assert plan["seq"] == 2
    assert plan["data"]["segment_id"] == caption["data"]["segment_id"]
    assert plan["data"]["rig_version"] == "rs-humanoid-v1"
    assert plan["data"]["library_version"] == "rs-lib-1"
    assert plan["data"]["cues"] == [
        {"clip_id": "pti_os_v1", "at_ms": 0, "duration_ms": 1400, "transition_ms": 0}
    ]
    assert datetime.fromisoformat(plan["data"]["starts_at"]) < datetime.fromisoformat(
        plan["data"]["expires_at"]
    )

    caption, plan = asyncio.run(scenario("general", "uji urutan"))
    assert plan["data"]["segment_id"] == caption["data"]["segment_id"]
    assert plan["data"]["cues"] == [
        {"clip_id": "pti_os_v1", "at_ms": 0, "duration_ms": 1400, "transition_ms": 0},
        {"clip_id": "next_v1", "at_ms": 1400, "duration_ms": 800, "transition_ms": 120},
    ]

    # Same phrase in 'general' context falls back to text_only status.
    caption2, status2 = asyncio.run(scenario("general", "Operating system."))
    assert caption2["topic"] == "rs.caption.final"
    assert status2["topic"] == "rs.status"
    assert status2["seq"] == 2
    assert status2["data"]["segment_id"] == caption2["data"]["segment_id"]
    assert status2["data"]["status"] == "text_only"
    assert status2["data"]["reason"] == "no_supported_sign"
    assert status2["data"]["epoch"] == 9


def test_hung_plan_and_status_release_worker_before_next_caption(monkeypatch):
    async def scenario():
        async def recognize(pcm):
            return "dua"

        translator = build_translator(
            rules=[Rule(("dua",), "two", "local", "approved", "fixture")],
            manifest={"two": Clip("two", 1000, "rig", "lib", "local", "approved")},
            variant="local", rig_version="rig", library_version="lib",
        )
        room, bridge = setup_bridge(monkeypatch, recognize, translate=translator)
        publish = room.publish_data
        blocked = []

        async def hang(payload, *, reliable, topic):
            if topic in ("rs.animation.plan", "rs.status"):
                blocked.append(topic)
                await asyncio.Event().wait()
            await publish(payload, reliable=reliable, topic=topic)

        monkeypatch.setattr(room, "publish_data", hang)
        async with bridge:
            bridge.set_floor("A")
            track = room.connect_mic("A")
            for _ in range(2):
                track.send(SOUND * 15 + QUIET * 30)
                packet = await asyncio.wait_for(room.packets.get(), 1)
                assert packet["topic"] == "rs.caption.final"
            assert blocked[:2] == ["rs.animation.plan", "rs.status"]

    asyncio.run(scenario())


@pytest.mark.parametrize("disconnect", [False, True])
def test_failed_plan_reports_disruption_only_for_current_speaker(monkeypatch, disconnect):
    translator = build_translator(
        rules=(Rule(("dua",), "test:two", "local", "approved", "fixture-review"),),
        manifest={"test:two": Clip("two_v1", 1967, "rig1", "v1", "local", "approved")},
        variant="local",
        rig_version="rig1",
        library_version="v1",
    )

    async def recognize(_pcm):
        return "dua"

    async def scenario():
        room, bridge = setup_bridge(monkeypatch, recognize, translate=translator)
        publish = room.publish_data
        failed = asyncio.Event()

        async def fail_plan(payload, *, reliable, topic):
            if topic == "rs.animation.plan":
                if disconnect:
                    room.emit("participant_disconnected", room.remote_participants["A"])
                failed.set()
                raise RuntimeError("Plan transport unavailable")
            await publish(payload, reliable=reliable, topic=topic)

        monkeypatch.setattr(room, "publish_data", fail_plan)
        async with bridge:
            room.active("A")
            room.connect_mic("A").send(SOUND * 15 + QUIET * 30)
            caption = await asyncio.wait_for(room.packets.get(), 2)
            assert caption["topic"] == "rs.caption.final"
            await asyncio.wait_for(failed.wait(), 2)
            if disconnect:
                assert room.packets.empty()
                return
            status = await asyncio.wait_for(room.packets.get(), 2)
            assert status["topic"] == "rs.status"
            assert status["data"]["segment_id"] == caption["data"]["segment_id"]
            assert status["data"]["status"] == "disrupted"
            assert status["data"]["reason"] == "bot_error"

    asyncio.run(scenario())


def test_unrecognized_translation_after_caption_reports_bot_error(monkeypatch):
    translator = build_translator(
        rules=(), manifest={}, variant="local", rig_version="rig1", library_version="v1",
    )

    async def recognize(_pcm):
        return "dua"

    async def scenario():
        room, bridge = setup_bridge(monkeypatch, recognize, translate=lambda _: translator(""))
        async with bridge:
            room.active("A")
            room.connect_mic("A").send(SOUND * 15 + QUIET * 30)
            caption = await asyncio.wait_for(room.packets.get(), 2)
            status = await asyncio.wait_for(room.packets.get(), 2)
            assert caption["topic"] == "rs.caption.final"
            assert caption["data"]["text_id"] == "dua"
            assert status["topic"] == "rs.status"
            assert status["data"]["segment_id"] == caption["data"]["segment_id"]
            assert status["data"]["status"] == "disrupted"
            assert status["data"]["reason"] == "bot_error"

    asyncio.run(scenario())


def test_live_translation_drops_late_segment_with_late_segment_status(monkeypatch):
    rules = (Rule(("dua", "2"), "test:two", "local", "approved", "fixture-review"),)
    manifest = {"test:two": Clip("two_v1", 1967, "rs-humanoid-v1", "rs-lib-1", "local", "approved")}
    translator = build_translator(
        rules=rules,
        manifest=manifest,
        variant="local",
        rig_version="rs-humanoid-v1",
        library_version="rs-lib-1",
    )

    base = datetime(2027, 1, 3, 2, 0, 0, tzinfo=UTC)
    now = [base]

    async def recognize(_pcm):
        # Advance clock past the 8-second TTL while STT runs.
        now[0] = base + timedelta(seconds=9)
        return "dua"

    async def scenario():
        room, bridge = setup_bridge(
            monkeypatch, recognize, translate=translator, clock=lambda: now[0]
        )
        async with bridge:
            room.active("A")
            track = room.connect_mic("A")
            track.send(SOUND * 15 + QUIET * 30)
            caption = await asyncio.wait_for(room.packets.get(), 2)
            status = await asyncio.wait_for(room.packets.get(), 2)
            assert caption["topic"] == "rs.caption.final"
            assert status["topic"] == "rs.status"
            assert status["data"]["segment_id"] == caption["data"]["segment_id"]
            assert status["data"]["status"] == "text_only"
            assert status["data"]["reason"] == "late_segment"
            assert room.packets.empty()

    asyncio.run(scenario())


def test_live_translation_aborts_stale_plan_on_speaker_switch(monkeypatch):
    rules = (Rule(("dua", "2"), "test:two", "local", "approved", "fixture-review"),)
    manifest = {"test:two": Clip("two_v1", 1967, "rs-humanoid-v1", "rs-lib-1", "local", "approved")}
    translator = build_translator(
        rules=rules,
        manifest=manifest,
        variant="local",
        rig_version="rs-humanoid-v1",
        library_version="rs-lib-1",
    )

    async def scenario():
        room = None

        def switching_translate(text: str):
            # Simulate speaker switching away before the animation plan is published.
            room.active("B")
            bridge._select(room.remote_participants["B"], room.mic("B"))
            return translator(text)

        async def recognize(_pcm):
            return "dua"

        room, bridge = setup_bridge(monkeypatch, recognize, translate=switching_translate)
        async with bridge:
            room.active("A")
            track = room.connect_mic("A")
            track.send(SOUND * 15 + QUIET * 30)
            caption = await asyncio.wait_for(room.packets.get(), 2)
            assert caption["topic"] == "rs.caption.final"
            await asyncio.sleep(0.05)
            # No stale rs.animation.plan from speaker A may be emitted after switching to B.
            assert room.packets.empty()

    asyncio.run(scenario())
