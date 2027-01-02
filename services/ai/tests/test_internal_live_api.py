from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from datetime import UTC, datetime
from types import SimpleNamespace
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from app import main as app_main
from app.live_manager import LiveBotManager
from live.livekit_bridge import LiveKitBridge
from live.segmenter import Segment, Turn
from translation.resolver import Resolution


class _FakeBridge:
    def __init__(self, initial_seq: int = 0, audio_ready: bool = False):
        self._speaker_epoch = 0
        self._last_sent = initial_seq
        self.audio_ready = audio_ready
        self.recent_segments: list[dict] = []
        self.roster: dict[str, UUID] = {}
        self.audio = SimpleNamespace(turn=None)

    def snapshot_state(self) -> dict:
        return {
            "last_seq": self._last_sent if self._last_sent > 0 else None,
            "status": "listening" if self.audio_ready else "idle",
            "reason": None,
            "recent_segments": list(self.recent_segments),
        }


class _FakeSession:
    def __init__(self, room_id: UUID, room_epoch: int, *, initial_seq: int = 0, bridge: _FakeBridge | None = None):
        self.room_id = room_id
        self.room_epoch = room_epoch
        self.initial_seq = initial_seq
        self.bridge = bridge
        self.invalidated = asyncio.Event()
        self.floor_calls: list[tuple[UUID, int, UUID | None]] = []

    def set_floor(self, room_id: UUID, epoch: int, participant: UUID | None) -> bool:
        if self.invalidated.is_set() or room_id != self.room_id or epoch != self.room_epoch:
            return False
        self.floor_calls.append((room_id, epoch, participant))
        # Match real LiveKitBridge.set_floor(None) returning False after releasing mic.
        return participant is not None

    def invalidate(self) -> None:
        self.invalidated.set()


def test_internal_live_endpoints_fail_closed_without_or_with_wrong_token(monkeypatch):
    monkeypatch.delenv("INTERNAL_API_TOKEN", raising=False)
    client = TestClient(app_main.app)

    room_id = str(uuid4())
    res_unconfigured = client.get(f"/internal/v1/live/sessions/{room_id}")
    assert res_unconfigured.status_code == 503

    monkeypatch.setenv("INTERNAL_API_TOKEN", "secret-internal-token-12345")
    res_missing = client.get(f"/internal/v1/live/sessions/{room_id}")
    assert res_missing.status_code == 401

    res_wrong = client.get(
        f"/internal/v1/live/sessions/{room_id}",
        headers={"X-Internal-Token": "wrong-token"},
    )
    assert res_wrong.status_code == 401


def test_internal_live_session_lifecycle_start_speaker_status_stop(monkeypatch):
    monkeypatch.setenv("INTERNAL_API_TOKEN", "secret-internal-token-12345")
    created_sessions: list[_FakeSession] = []

    @asynccontextmanager
    async def fake_bot_session(**kwargs):
        sess = _FakeSession(
            kwargs["room_id"],
            kwargs["room_epoch"],
            initial_seq=kwargs.get("initial_seq", 0),
        )
        created_sessions.append(sess)
        try:
            yield sess
        finally:
            sess.invalidate()

    manager = LiveBotManager(
        session_factory=fake_bot_session,
        catalog_loader=lambda: ((), {}, "v1"),
    )
    monkeypatch.setattr(app_main, "live_manager", manager)

    headers = {"X-Internal-Token": "secret-internal-token-12345"}
    room_id = uuid4()
    speaker_id = uuid4()

    with TestClient(app_main.app) as client:
        res_start = client.post(
            "/internal/v1/live/sessions",
            headers=headers,
            json={
                "room_id": str(room_id),
                "room_epoch": 1,
                "livekit_url": "wss://livekit.example.invalid",
                "bot_token": "header.payload.signature",
                "participants": [str(speaker_id)],
                "context_id": "ipa_wujud",
            },
        )
        assert res_start.status_code == 200
        body = res_start.json()["data"]
        # Joining the room without mic audio frames reports live-v1 "idle", never "ready" or "listening".
        assert body["status"] == "idle"
        assert body["reason"] is None
        assert body["bot_identity"] == f"rs-bot-{room_id}"
        assert body["room_epoch"] == 1
        assert body["last_seq"] is None
        assert body["recent_segments"] == []

        # Set active speaker floor
        res_speaker = client.post(
            f"/internal/v1/live/sessions/{room_id}/speaker",
            headers=headers,
            json={"room_epoch": 1, "speaker_id": str(speaker_id)},
        )
        assert res_speaker.status_code == 200
        sp = res_speaker.json()["data"]
        assert sp["accepted"] is True
        assert sp["active_speaker_id"] == str(speaker_id)
        assert sp["speaker_epoch"] == 1
        assert sp["status"] == "idle"

        # Stale room_epoch rejected cleanly with live-v1 disrupted/bot_error
        res_stale = client.post(
            f"/internal/v1/live/sessions/{room_id}/speaker",
            headers=headers,
            json={"room_epoch": 99, "speaker_id": None},
        )
        assert res_stale.status_code == 200
        assert res_stale.json()["data"]["accepted"] is False
        assert res_stale.json()["data"]["status"] == "disrupted"
        assert res_stale.json()["data"]["reason"] == "bot_error"

        # Status reflects active speaker
        res_status = client.get(f"/internal/v1/live/sessions/{room_id}", headers=headers)
        assert res_status.status_code == 200
        assert res_status.json()["data"]["active_speaker_id"] == str(speaker_id)

        # Revoking speaker floor (speaker_id=None) clears active_speaker_id even though bridge returns False
        res_revoke = client.post(
            f"/internal/v1/live/sessions/{room_id}/speaker",
            headers=headers,
            json={"room_epoch": 1, "speaker_id": None},
        )
        assert res_revoke.status_code == 200
        rev = res_revoke.json()["data"]
        assert rev["accepted"] is True
        assert rev["active_speaker_id"] is None

        # Stop session cleanly
        res_stop = client.delete(f"/internal/v1/live/sessions/{room_id}", headers=headers)
        assert res_stop.status_code == 200
        assert res_stop.json()["data"]["stopped"] is True
        assert created_sessions[0].invalidated.is_set()

        # Status after stop returns disrupted/bot_error (no active bot for room)
        res_after = client.get(f"/internal/v1/live/sessions/{room_id}", headers=headers)
        assert res_after.status_code == 200
        assert res_after.json()["data"]["status"] == "disrupted"
        assert res_after.json()["data"]["reason"] == "bot_error"


def test_internal_live_session_handles_bot_connect_failure_gracefully(monkeypatch):
    monkeypatch.setenv("INTERNAL_API_TOKEN", "secret-internal-token-12345")

    @asynccontextmanager
    async def failing_bot_session(**_kwargs):
        raise ConnectionError("LiveKit unreachable")
        yield  # pragma: no cover

    manager = LiveBotManager(
        session_factory=failing_bot_session,
        catalog_loader=lambda: ((), {}, "v1"),
    )
    monkeypatch.setattr(app_main, "live_manager", manager)

    headers = {"X-Internal-Token": "secret-internal-token-12345"}
    room_id = uuid4()

    with TestClient(app_main.app) as client:
        res_start = client.post(
            "/internal/v1/live/sessions",
            headers=headers,
            json={
                "room_id": str(room_id),
                "room_epoch": 1,
                "livekit_url": "wss://livekit.example.invalid",
                "bot_token": "header.payload.signature",
                "participants": [],
                "context_id": "general",
            },
        )
        assert res_start.status_code == 503

        res_status = client.get(f"/internal/v1/live/sessions/{room_id}", headers=headers)
        assert res_status.status_code == 200
        assert res_status.json()["data"]["status"] == "disrupted"
        assert res_status.json()["data"]["reason"] == "bot_error"


def test_internal_live_session_returns_400_on_validation_value_error(monkeypatch):
    monkeypatch.setenv("INTERNAL_API_TOKEN", "secret-internal-token-12345")

    @asynccontextmanager
    async def invalid_url_session(**_kwargs):
        raise ValueError("Invalid LiveKit endpoint or missing bot token")
        yield  # pragma: no cover

    manager = LiveBotManager(
        session_factory=invalid_url_session,
        catalog_loader=lambda: ((), {}, "v1"),
    )
    monkeypatch.setattr(app_main, "live_manager", manager)

    headers = {"X-Internal-Token": "secret-internal-token-12345"}
    with TestClient(app_main.app) as client:
        res = client.post(
            "/internal/v1/live/sessions",
            headers=headers,
            json={
                "room_id": str(uuid4()),
                "room_epoch": 1,
                "livekit_url": "http://bad.example.invalid",
                "bot_token": "header.payload.signature",
                "participants": [],
                "context_id": "general",
            },
        )
        assert res.status_code == 400


def test_stop_session_cancels_inflight_slow_start_without_blocking():
    async def scenario():
        connect_started = asyncio.Event()

        @asynccontextmanager
        async def slow_connect_session(**kwargs):
            connect_started.set()
            await asyncio.sleep(10)
            yield _FakeSession(kwargs["room_id"], kwargs["room_epoch"])

        manager = LiveBotManager(
            session_factory=slow_connect_session,
            catalog_loader=lambda: ((), {}, "v1"),
        )
        room_id = uuid4()
        start_task = asyncio.create_task(
            manager.start_session(
                room_id=room_id,
                room_epoch=1,
                livekit_url="wss://livekit.example.invalid",
                bot_token="header.payload.signature",
                participants=[],
                context_id="general",
            )
        )
        await asyncio.wait_for(connect_started.wait(), timeout=0.5)
        stopped = await asyncio.wait_for(manager.stop_session(room_id=room_id), timeout=0.5)
        assert stopped["stopped"] is True
        try:
            await asyncio.wait_for(start_task, timeout=0.5)
            assert False, "Expected cancelled start_session to raise RuntimeError"
        except RuntimeError:
            pass
        status = await manager.get_status(room_id=room_id)
        assert status["status"] == "disrupted"
        assert status["reason"] == "bot_error"

    asyncio.run(scenario())


def test_out_of_order_start_does_not_overwrite_newer_start():
    async def scenario():
        room_a, room_b, room_c = uuid4(), uuid4(), uuid4()
        a_cleanup_started = asyncio.Event()
        release_a_cleanup = asyncio.Event()

        @asynccontextmanager
        async def controlled_session(**kwargs):
            rid = kwargs["room_id"]
            sess = _FakeSession(rid, kwargs["room_epoch"])
            try:
                yield sess
            finally:
                sess.invalidate()
                if rid == room_a:
                    a_cleanup_started.set()
                    await release_a_cleanup.wait()

        manager = LiveBotManager(
            session_factory=controlled_session,
            catalog_loader=lambda: ((), {}, "v1"),
        )
        await manager.start_session(
            room_id=room_a,
            room_epoch=1,
            livekit_url="wss://livekit.example.invalid",
            bot_token="header.payload.signature",
            participants=[],
            context_id="general",
        )

        # Start B detaches A and blocks waiting for A's slow cleanup.
        task_b = asyncio.create_task(
            manager.start_session(
                room_id=room_b,
                room_epoch=1,
                livekit_url="wss://livekit.example.invalid",
                bot_token="header.payload.signature",
                participants=[],
                context_id="general",
            )
        )
        await asyncio.wait_for(a_cleanup_started.wait(), timeout=0.5)

        # Newer start C arrives while B is still waiting for A to finish cleanup.
        res_c = await asyncio.wait_for(
            manager.start_session(
                room_id=room_c,
                room_epoch=1,
                livekit_url="wss://livekit.example.invalid",
                bot_token="header.payload.signature",
                participants=[],
                context_id="general",
            ),
            timeout=0.5,
        )
        assert res_c["room_id"] == str(room_c)

        # Release A's cleanup; stale B must be rejected and must NOT overwrite C.
        release_a_cleanup.set()
        try:
            await asyncio.wait_for(task_b, timeout=0.5)
            assert False, "Expected stale start_session B to be rejected"
        except RuntimeError:
            pass

        status_c = await manager.get_status(room_id=room_c)
        assert status_c["room_id"] == str(room_c)
        assert status_c["status"] == "idle"
        await manager.shutdown()

    asyncio.run(scenario())


def test_stop_during_previous_session_cleanup_cancels_pending_start():
    async def scenario():
        room_a, room_b = uuid4(), uuid4()
        a_cleanup_started = asyncio.Event()
        release_a_cleanup = asyncio.Event()
        started_rooms: list[UUID] = []

        @asynccontextmanager
        async def controlled_session(**kwargs):
            rid = kwargs["room_id"]
            started_rooms.append(rid)
            sess = _FakeSession(rid, kwargs["room_epoch"])
            try:
                yield sess
            finally:
                sess.invalidate()
                if rid == room_a:
                    a_cleanup_started.set()
                    await release_a_cleanup.wait()

        manager = LiveBotManager(
            session_factory=controlled_session,
            catalog_loader=lambda: ((), {}, "v1"),
        )
        await manager.start_session(
            room_id=room_a,
            room_epoch=1,
            livekit_url="wss://livekit.example.invalid",
            bot_token="header.payload.signature",
            participants=[],
            context_id="general",
        )

        task_b = asyncio.create_task(
            manager.start_session(
                room_id=room_b,
                room_epoch=1,
                livekit_url="wss://livekit.example.invalid",
                bot_token="header.payload.signature",
                participants=[],
                context_id="general",
            )
        )
        await asyncio.wait_for(a_cleanup_started.wait(), timeout=0.5)

        # DELETE B arrives while B is waiting for A to stop.
        stop_res = await asyncio.wait_for(manager.stop_session(room_id=room_b), timeout=0.5)
        assert stop_res["stopped"] is True

        release_a_cleanup.set()
        try:
            await asyncio.wait_for(task_b, timeout=0.5)
            assert False, "Expected cancelled start_session B to raise RuntimeError"
        except RuntimeError:
            pass

        assert room_b not in started_rooms
        await manager.shutdown()

    asyncio.run(scenario())


def test_restart_same_epoch_preserves_monotonic_seq_and_speaker_epoch_after_disconnect():
    async def scenario():
        room_id = uuid4()
        seen_watermarks: list[tuple[int, int]] = []
        created: list[tuple[_FakeSession, _FakeBridge]] = []

        @asynccontextmanager
        async def seq_tracking_session(**kwargs):
            init_seq = kwargs.get("initial_seq", 0)
            init_sp = kwargs.get("initial_speaker_epoch", 0)
            seen_watermarks.append((init_seq, init_sp))
            bridge = _FakeBridge(initial_seq=init_seq, audio_ready=False)
            bridge._speaker_epoch = init_sp
            sess = _FakeSession(
                kwargs["room_id"],
                kwargs["room_epoch"],
                initial_seq=init_seq,
                bridge=bridge,
            )
            created.append((sess, bridge))
            try:
                yield sess
            finally:
                sess.invalidate()

        manager = LiveBotManager(
            session_factory=seq_tracking_session,
            catalog_loader=lambda: ((), {}, "v1"),
        )

        await manager.start_session(
            room_id=room_id,
            room_epoch=1,
            livekit_url="wss://livekit.example.invalid",
            bot_token="header.payload.signature",
            participants=[],
            context_id="general",
        )

        # Advance bridge seq & speaker_epoch without polling get_status, then trigger unexpected disconnect.
        first_sess, first_bridge = created[0]
        first_bridge._last_sent = 15
        first_bridge._speaker_epoch = 4
        first_sess.invalidate()
        await asyncio.sleep(0.05)

        second = await manager.start_session(
            room_id=room_id,
            room_epoch=1,
            livekit_url="wss://livekit.example.invalid",
            bot_token="header.payload.signature",
            participants=[],
            context_id="general",
        )
        assert seen_watermarks == [(0, 0), (15, 4)]
        assert second["last_seq"] == 15
        assert second["speaker_epoch"] == 4
        await manager.shutdown()

    asyncio.run(scenario())


def test_livekit_bridge_snapshot_state_tracks_caption_plan_and_honest_status():
    async def scenario():
        room_id = uuid4()
        speaker_id = uuid4()
        published: list[tuple[str, bytes]] = []

        async def publish_data(packet: bytes, *, reliable: bool, topic: str) -> None:
            published.append((topic, packet))

        fake_speaker = SimpleNamespace(identity=str(speaker_id), track_publications={})
        fake_room = SimpleNamespace(
            on=lambda *_: None,
            off=lambda *_: None,
            remote_participants={str(speaker_id): fake_speaker},
            local_participant=SimpleNamespace(publish_data=publish_data),
        )
        fixed_now = datetime(2027, 1, 3, 2, 0, 1, tzinfo=UTC)

        def fake_translate(_text: str) -> Resolution:
            return Resolution(
                subtitle="halo",
                mode="supported",
                cues=[
                    {
                        "clip_id": "halo",
                        "at_ms": 0,
                        "duration_ms": 1200,
                        "transition_ms": 100,
                    }
                ],
                versions={"library_version": "rs-lib-v1", "rig_version": "rs-humanoid-v1"},
            )

        bridge = LiveKitBridge(
            fake_room,
            room_id=room_id,
            room_epoch=2,
            roster={str(speaker_id): speaker_id},
            new_vad=lambda: (lambda _frame: False),
            transcribe=lambda _pcm: asyncio.sleep(0, result="halo"),
            translate=fake_translate,
            clock=lambda: fixed_now,
            initial_seq=40,
        )

        # Before any audio frame arrives, status must be "idle", never "listening" or "ready".
        snap_before = bridge.snapshot_state()
        assert snap_before["status"] == "idle"
        assert snap_before["last_seq"] == 40
        assert snap_before["recent_segments"] == []

        # Authorize speaker turn and publish a caption + animation plan.
        bridge._speaker = fake_speaker
        bridge.audio.select(str(speaker_id))
        turn = bridge.audio.turn
        assert isinstance(turn, Turn)
        bridge._ready_turn = turn
        assert bridge.snapshot_state()["status"] == "listening"

        seg = Segment(turn=turn, pcm=b"\x00" * 640, start_ms=0, end_ms=500)
        spoken_end = datetime(2027, 1, 3, 2, 0, 0, tzinfo=UTC)
        await bridge._publish(seg, spoken_end, "halo", None)

        snap_after = bridge.snapshot_state()
        assert snap_after["last_seq"] == 42
        assert snap_after["status"] == "signing"
        assert len(snap_after["recent_segments"]) == 1
        rec = snap_after["recent_segments"][0]
        assert rec["seq"] == 41
        assert rec["text_id"] == "halo"
        assert rec["spoken_end_at"] == spoken_end.isoformat()
        assert rec["mode"] == "supported"
        assert rec["animation_plan"] is not None
        assert rec["animation_plan"]["expires_at"] == "2027-01-03T02:00:08+00:00"
        assert rec["animation_plan"]["cues"][0]["clip_id"] == "halo"

    asyncio.run(scenario())


def test_concurrent_identical_starts_coalesce_to_single_factory_call():
    async def scenario():
        room_id = uuid4()
        factory_calls = 0
        connect_started = asyncio.Event()
        release_connect = asyncio.Event()

        @asynccontextmanager
        async def slow_connect_session(**kwargs):
            nonlocal factory_calls
            factory_calls += 1
            connect_started.set()
            await release_connect.wait()
            yield _FakeSession(kwargs["room_id"], kwargs["room_epoch"])

        manager = LiveBotManager(
            session_factory=slow_connect_session,
            catalog_loader=lambda: ((), {}, "v1"),
        )

        t1 = asyncio.create_task(
            manager.start_session(
                room_id=room_id,
                room_epoch=1,
                livekit_url="wss://livekit.example.invalid",
                bot_token="header.payload.signature",
                participants=[],
                context_id="general",
                attempt_id="att-1",
            )
        )
        await asyncio.wait_for(connect_started.wait(), timeout=0.5)

        t2 = asyncio.create_task(
            manager.start_session(
                room_id=room_id,
                room_epoch=1,
                livekit_url="wss://livekit.example.invalid",
                bot_token="header.payload.signature",
                participants=[],
                context_id="general",
                attempt_id="att-2",
            )
        )
        await asyncio.sleep(0.02)
        release_connect.set()

        r1, r2 = await asyncio.wait_for(asyncio.gather(t1, t2), timeout=0.5)
        assert factory_calls == 1
        assert r1["room_epoch"] == 1
        assert r2["room_epoch"] == 1
        assert r1["status"] == "idle"
        assert r2["status"] == "idle"
        await manager.shutdown()

    asyncio.run(scenario())


def test_stale_room_epoch_rejected_without_stopping_active_session():
    async def scenario():
        room_id = uuid4()
        sessions: list[_FakeSession] = []

        @asynccontextmanager
        async def fake_session(**kwargs):
            sess = _FakeSession(kwargs["room_id"], kwargs["room_epoch"])
            sessions.append(sess)
            try:
                yield sess
            finally:
                sess.invalidate()

        manager = LiveBotManager(
            session_factory=fake_session,
            catalog_loader=lambda: ((), {}, "v1"),
        )

        res2 = await manager.start_session(
            room_id=room_id,
            room_epoch=2,
            livekit_url="wss://livekit.example.invalid",
            bot_token="header.payload.signature",
            participants=[],
            context_id="general",
        )
        assert res2["room_epoch"] == 2

        try:
            await manager.start_session(
                room_id=room_id,
                room_epoch=1,
                livekit_url="wss://livekit.example.invalid",
                bot_token="header.payload.signature",
                participants=[],
                context_id="general",
            )
            assert False, "Expected stale room_epoch=1 to raise ValueError"
        except ValueError:
            pass

        # Active epoch=2 session must remain untouched and healthy
        assert len(sessions) == 1
        assert not sessions[0].invalidated.is_set()
        status = await manager.get_status(room_id=room_id)
        assert status["room_epoch"] == 2
        assert status["status"] == "idle"
        await manager.shutdown()

    asyncio.run(scenario())


def test_cross_manager_restart_and_delayed_attempt_delete_preserves_bot_b():
    async def scenario():
        room_id = uuid4()
        provider_room = f"rs-room-{room_id}-e1"
        seen_provider_rooms: list[str | None] = []

        @asynccontextmanager
        async def fake_session(**kwargs):
            seen_provider_rooms.append(kwargs.get("provider_room"))
            bridge = _FakeBridge(initial_seq=1, audio_ready=True)
            sess = _FakeSession(kwargs["room_id"], kwargs["room_epoch"], bridge=bridge)
            try:
                yield sess
            finally:
                sess.invalidate()

        # Process A (Manager A) runs epoch=1 with attempt_id="att-a"
        manager_a = LiveBotManager(
            session_factory=fake_session,
            catalog_loader=lambda: ((), {}, "v1"),
        )
        res_a = await manager_a.start_session(
            room_id=room_id,
            room_epoch=1,
            livekit_url="wss://livekit.example.invalid",
            bot_token="header.payload.signature",
            participants=[],
            context_id="general",
            attempt_id="att-a",
            provider_room=provider_room,
        )
        assert res_a["room_epoch"] == 1
        assert res_a["last_seq"] == 1

        # Process replaced by a brand-new Manager B (zero shared memory) with bumped epoch=2
        manager_b = LiveBotManager(
            session_factory=fake_session,
            catalog_loader=lambda: ((), {}, "v1"),
        )
        res_b = await manager_b.start_session(
            room_id=room_id,
            room_epoch=2,
            livekit_url="wss://livekit.example.invalid",
            bot_token="header.payload.signature",
            participants=[],
            context_id="general",
            attempt_id="att-b",
            provider_room=provider_room,
        )
        assert res_b["room_epoch"] == 2
        assert res_b["last_seq"] == 1
        assert seen_provider_rooms == [provider_room, provider_room]

        # Delayed DELETE from old attempt A arrives AFTER bot B is active (both epoch=1 and even epoch=2)
        del_old_epoch = await manager_b.stop_session(
            room_id=room_id, room_epoch=1, attempt_id="att-a"
        )
        assert del_old_epoch["stopped"] is False

        del_wrong_attempt = await manager_b.stop_session(
            room_id=room_id, room_epoch=2, attempt_id="att-a"
        )
        assert del_wrong_attempt["stopped"] is False

        # Bot B must remain alive and healthy
        status_b = await manager_b.get_status(room_id=room_id)
        assert status_b["room_epoch"] == 2
        assert status_b["last_seq"] == 1
        assert status_b["status"] == "listening"

        await manager_a.shutdown()
        await manager_b.shutdown()

    asyncio.run(scenario())


def test_get_status_reports_starting_flag_during_inflight_connect():
    async def scenario():
        room_id = uuid4()
        connect_started = asyncio.Event()
        release_connect = asyncio.Event()

        @asynccontextmanager
        async def slow_session(**kwargs):
            connect_started.set()
            await release_connect.wait()
            yield _FakeSession(kwargs["room_id"], kwargs["room_epoch"])

        manager = LiveBotManager(
            session_factory=slow_session,
            catalog_loader=lambda: ((), {}, "v1"),
        )
        start_task = asyncio.create_task(
            manager.start_session(
                room_id=room_id,
                room_epoch=2,
                livekit_url="wss://livekit.example.invalid",
                bot_token="header.payload.signature",
                participants=[],
                context_id="general",
            )
        )
        await asyncio.wait_for(connect_started.wait(), timeout=0.5)

        mid_status = await manager.get_status(room_id=room_id)
        assert mid_status["starting"] is True
        assert mid_status["room_epoch"] == 2
        assert mid_status["status"] == "disrupted"

        release_connect.set()
        await asyncio.wait_for(start_task, timeout=0.5)

        ready_status = await manager.get_status(room_id=room_id)
        assert ready_status["starting"] is False
        assert ready_status["status"] == "idle"
        await manager.shutdown()

    asyncio.run(scenario())


def test_catalog_loader_exception_wakes_coalesced_waiter_immediately():
    async def scenario():
        room_a, room_b = uuid4(), uuid4()
        a_cleanup_started = asyncio.Event()
        release_a_cleanup = asyncio.Event()

        @asynccontextmanager
        async def controlled_session(**kwargs):
            sess = _FakeSession(kwargs["room_id"], kwargs["room_epoch"])
            try:
                yield sess
            finally:
                sess.invalidate()
                if kwargs["room_id"] == room_a:
                    a_cleanup_started.set()
                    await release_a_cleanup.wait()

        call_count = 0

        def flaky_catalog():
            nonlocal call_count
            call_count += 1
            if call_count >= 2:
                raise RuntimeError("catalog broken")
            return (), {}, "v1"

        manager = LiveBotManager(
            session_factory=controlled_session,
            catalog_loader=flaky_catalog,
            startup_timeout=5.0,
        )
        await manager.start_session(
            room_id=room_a,
            room_epoch=1,
            livekit_url="wss://livekit.example.invalid",
            bot_token="header.payload.signature",
            participants=[],
            context_id="general",
        )

        t1 = asyncio.create_task(
            manager.start_session(
                room_id=room_b,
                room_epoch=1,
                livekit_url="wss://livekit.example.invalid",
                bot_token="header.payload.signature",
                participants=[],
                context_id="general",
            )
        )
        await asyncio.wait_for(a_cleanup_started.wait(), timeout=0.5)
        t2 = asyncio.create_task(
            manager.start_session(
                room_id=room_b,
                room_epoch=1,
                livekit_url="wss://livekit.example.invalid",
                bot_token="header.payload.signature",
                participants=[],
                context_id="general",
            )
        )
        await asyncio.sleep(0.02)
        release_a_cleanup.set()

        # Both callers must fail fast (well under startup_timeout=5.0s).
        for task in (t1, t2):
            try:
                await asyncio.wait_for(task, timeout=0.5)
                assert False, "Expected RuntimeError from catalog failure"
            except RuntimeError:
                pass
        await manager.shutdown()

    asyncio.run(scenario())


def test_late_start_after_terminal_stop_does_not_disrupt_room_b():
    """PR #47 review #1: stop(A) before start(A) -> start(B) -> late start(A) must keep B idle."""
    async def scenario():
        room_a = uuid4()
        room_b = uuid4()
        sessions: dict[UUID, _FakeSession] = {}

        @asynccontextmanager
        async def fake_session(**kwargs):
            rid = kwargs["room_id"]
            if rid == room_a:
                raise RuntimeError("late connect A should never even be invoked")
            sess = _FakeSession(rid, kwargs["room_epoch"])
            sessions[rid] = sess
            try:
                yield sess
            finally:
                sess.invalidate()

        manager = LiveBotManager(
            session_factory=fake_session,
            catalog_loader=lambda: ((), {}, "v1"),
        )

        # 1. Terminal stop for room A arrives before POST start(A) ever reached AI.
        stop_a = await manager.stop_session(room_id=room_a)
        assert stop_a["stopped"] is False

        # 2. Room B starts cleanly and enters idle state.
        start_b = await manager.start_session(
            room_id=room_b,
            room_epoch=1,
            livekit_url="wss://livekit.example.invalid",
            bot_token="header.payload.signature",
            participants=[],
            context_id="general",
        )
        assert start_b["status"] == "idle"
        assert not sessions[room_b].invalidated.is_set()

        # 3. Delayed start for room A arrives: must be rejected BEFORE detaching room B!
        try:
            await manager.start_session(
                room_id=room_a,
                room_epoch=1,
                livekit_url="wss://livekit.example.invalid",
                bot_token="header.payload.signature",
                participants=[],
                context_id="general",
            )
            assert False, "Expected ValueError for terminally closed room A"
        except ValueError as exc:
            assert "closed" in str(exc).lower()

        # 4. Room B MUST remain active and idle (never disrupted).
        status_b = await manager.get_status(room_id=room_b)
        assert status_b["status"] == "idle"
        assert status_b["room_epoch"] == 1
        assert not sessions[room_b].invalidated.is_set()

        await manager.shutdown()

    asyncio.run(scenario())


def test_single_attempt_cancel_does_not_terminally_close_room():
    """Cancelling one attempt_id must not block a subsequent start for the same room."""
    async def scenario():
        room_c = uuid4()

        @asynccontextmanager
        async def fake_session(**kwargs):
            sess = _FakeSession(kwargs["room_id"], kwargs["room_epoch"])
            try:
                yield sess
            finally:
                sess.invalidate()

        manager = LiveBotManager(
            session_factory=fake_session,
            catalog_loader=lambda: ((), {}, "v1"),
        )

        # Single-attempt cancel (attempt_id set) when no session exists yet.
        cancel_res = await manager.stop_session(
            room_id=room_c,
            room_epoch=1,
            attempt_id="att-timed-out",
        )
        assert cancel_res["stopped"] is False

        # Subsequent retry for room_c must succeed.
        start_c = await manager.start_session(
            room_id=room_c,
            room_epoch=1,
            livekit_url="wss://livekit.example.invalid",
            bot_token="header.payload.signature",
            participants=[],
            context_id="general",
            attempt_id="att-fresh",
        )
        assert start_c["status"] == "idle"
        await manager.shutdown()

    asyncio.run(scenario())


def test_epoch_scoped_stop_blocks_old_epoch_but_allows_newer_epoch():
    async def scenario():
        room_d = uuid4()

        @asynccontextmanager
        async def fake_session(**kwargs):
            sess = _FakeSession(kwargs["room_id"], kwargs["room_epoch"])
            try:
                yield sess
            finally:
                sess.invalidate()

        manager = LiveBotManager(
            session_factory=fake_session,
            catalog_loader=lambda: ((), {}, "v1"),
        )

        await manager.stop_session(room_id=room_d, room_epoch=1)

        try:
            await manager.start_session(
                room_id=room_d,
                room_epoch=1,
                livekit_url="wss://livekit.example.invalid",
                bot_token="header.payload.signature",
                participants=[],
                context_id="general",
            )
            assert False, "Expected ValueError for closed epoch 1"
        except ValueError:
            pass

        # Newer epoch 2 is still allowed after epoch-scoped stop(epoch=1).
        res = await manager.start_session(
            room_id=room_d,
            room_epoch=2,
            livekit_url="wss://livekit.example.invalid",
            bot_token="header.payload.signature",
            participants=[],
            context_id="general",
        )
        assert res["status"] == "idle"
        assert res["room_epoch"] == 2
        await manager.shutdown()

    asyncio.run(scenario())


def test_http_start_returns_409_conflict_for_closed_room(monkeypatch):
    from app.main import app

    monkeypatch.setenv("INTERNAL_API_TOKEN", "live-test-token")
    room_id = uuid4()
    headers = {"X-Internal-Token": "live-test-token"}
    client = TestClient(app)

    res_stop = client.delete(f"/internal/v1/live/sessions/{room_id}", headers=headers)
    assert res_stop.status_code == 200

    res_start = client.post(
        "/internal/v1/live/sessions",
        headers=headers,
        json={
            "room_id": str(room_id),
            "room_epoch": 1,
            "livekit_url": "wss://livekit.example.invalid",
            "bot_token": "header.payload.signature",
            "participants": [],
            "context_id": "general",
        },
    )
    assert res_start.status_code == 409
    assert res_start.json()["detail"]["code"] == "CONFLICT"
