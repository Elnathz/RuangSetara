from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from uuid import UUID, uuid4

from fastapi.testclient import TestClient

from app import main as app_main
from app.live_manager import LiveBotManager


class _FakeSession:
    def __init__(self, room_id: UUID, room_epoch: int):
        self.room_id = room_id
        self.room_epoch = room_epoch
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
        sess = _FakeSession(kwargs["room_id"], kwargs["room_epoch"])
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
        assert body["status"] == "ready"
        assert body["bot_identity"] == f"rs-bot-{room_id}"
        assert body["room_epoch"] == 1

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

        # Stale room_epoch rejected cleanly
        res_stale = client.post(
            f"/internal/v1/live/sessions/{room_id}/speaker",
            headers=headers,
            json={"room_epoch": 99, "speaker_id": None},
        )
        assert res_stale.status_code == 200
        assert res_stale.json()["data"]["accepted"] is False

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

        # Status after stop returns idle
        res_after = client.get(f"/internal/v1/live/sessions/{room_id}", headers=headers)
        assert res_after.status_code == 200
        assert res_after.json()["data"]["status"] == "idle"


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
        assert status["status"] == "idle"

    asyncio.run(scenario())
