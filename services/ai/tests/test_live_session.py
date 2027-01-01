"""Local bot boundary tests. No external connections or real credentials."""

import asyncio
from contextlib import asynccontextmanager
from types import SimpleNamespace as NS
from unittest.mock import AsyncMock
from uuid import UUID

import pytest
from livekit import rtc

from live.session import bot_session
from stt import local
from translation.resolver import Clip, Rule

ROOM, USER = UUID(int=1), UUID(int=2)
CONTEXTS = ("general", "ipa_wujud", "math_bangun_datar", "pti_basic", "db_basic")


@pytest.fixture
def setup(monkeypatch):
    room = rtc.EventEmitter()
    room.name = f"rs-room-{ROOM}-e3"
    room.connect = AsyncMock()
    room.disconnect = AsyncMock()
    room.local_participant = NS(
        identity=f"rs-bot-{ROOM}",
        permissions=NS(can_publish=False, can_subscribe=True, can_publish_data=True),
        publish_data=AsyncMock(),
    )
    mic = NS(
        source=rtc.TrackSource.SOURCE_MICROPHONE,
        muted=False,
        set_subscribed=lambda _: None,
    )
    room.remote_participants = {
        str(USER): NS(identity=str(USER), track_publications={"m": mic})
    }
    monkeypatch.setattr(rtc, "Room", lambda: room)
    worker = NS(active=False)

    @asynccontextmanager
    async def reserve():
        worker.active = True
        try:
            yield AsyncMock()
        finally:
            worker.active = False

    worker.live_session = reserve
    params = dict(
        url="ws://127.0.0.1:7880",
        token="test-only",
        room_id=ROOM,
        room_epoch=3,
        participants=[USER],
        context_id="general",
        worker=worker,
        rules=[
            Rule(
                ("kata uji",),
                "demo",
                "test",
                "approved",
                "fixture",
                context_id="pti_basic",
            )
        ],
        manifest={"demo": Clip("clip", 900, "rig", "lib", "test", "approved")},
        variant="test",
        rig_version="rig",
        library_version="lib",
    )
    return room, params


def test_only_bot_uses_stricter_vad_with_fresh_state_per_microphone(setup, monkeypatch):
    _, params = setup
    make_vad = local.webrtcvad.Vad
    modes = []

    def record_mode(mode):
        modes.append(mode)
        return make_vad(mode)

    monkeypatch.setattr(local.webrtcvad, "Vad", record_mode)

    async def scenario():
        async with bot_session(**params) as session:
            first = session.bridge.new_vad()
            second = session.bridge.new_vad()
            assert first is not second
            assert not first(bytes(640)) and not second(bytes(640))
            with pytest.raises(ValueError):
                first(bytes(639))
        assert not local.new_vad()(bytes(640))
        assert modes == [2, 2, 1]

    asyncio.run(scenario())


@pytest.mark.parametrize("context", CONTEXTS)
def test_context_and_room_guard(setup, context):
    room, params = setup

    async def scenario():
        params["context_id"] = context
        async with bot_session(**params) as session:
            assert not room.connect.call_args.kwargs["options"].auto_subscribe
            result = session.bridge.translate("kata uji")
            assert result.context_id == context
            assert bool(result.cues) == (context == "pti_basic")
            assert not session.set_floor(ROOM, 2, USER)
            assert not session.set_floor(USER, 3, USER)
            assert not session.set_floor(ROOM, 3, UUID(int=99))
            assert session.set_floor(ROOM, 3, USER)
            assert not session.bridge.audio_ready
            assert not session.set_floor(ROOM, 3, None)
            assert session.bridge.audio.turn is None
        assert not session.set_floor(ROOM, 3, USER)
        assert not params["worker"].active
        room.disconnect.assert_awaited_once()

    asyncio.run(scenario())


@pytest.mark.parametrize("change", ["identity", "room", "publish", "data", "subscribe"])
def test_wrong_connection_closes_before_audio(setup, change):
    room, params = setup
    bot = room.local_participant
    if change == "identity":
        bot.identity = str(USER)
    elif change == "room":
        room.name = f"rs-room-{ROOM}-e2"
    else:
        setattr(
            bot.permissions,
            "can_publish_data" if change == "data" else f"can_{change}",
            change == "publish",
        )

    async def scenario():
        with pytest.raises(PermissionError):
            async with bot_session(**params):
                pytest.fail("unexpected admission")
        room.disconnect.assert_awaited_once()
        assert not params["worker"].active
        bot.publish_data.assert_not_called()

    asyncio.run(scenario())


@pytest.mark.parametrize(
    "bad",
    [
        {"room_epoch": 0},
        {"room_epoch": True},
        {"context_id": "unknown"},
        {"participants": [USER, USER]},
        {"participants": ["x"]},
        {"token": ""},
        {"url": "ws://example.org"},
        {"participants": [UUID(int=i + 1) for i in range(11)]},
    ],
)
def test_invalid_config_never_connects(setup, bad):
    room, params = setup

    async def scenario():
        with pytest.raises(ValueError):
            async with bot_session(**(params | bad)):
                pytest.fail("invalid configuration")
        room.connect.assert_not_called()

    asyncio.run(scenario())


def test_reconnect_invalidates_old_control(setup, monkeypatch):
    room, params = setup
    monkeypatch.setattr("live.livekit_bridge.HEARTBEAT_SECONDS", 0.01)

    async def scenario():
        async with bot_session(**params) as old:
            assert old.set_floor(ROOM, 3, USER)
            room.emit("reconnecting")
            room.emit("reconnected")
            assert old.invalidated.is_set()
            assert not old.set_floor(ROOM, 3, USER)
            await asyncio.sleep(0.04)
            room.local_participant.publish_data.assert_not_awaited()
        params["room_epoch"] = 4
        room.name = f"rs-room-{ROOM}-e4"
        async with bot_session(**params) as new:
            assert not new.set_floor(ROOM, 3, USER)
            assert new.set_floor(ROOM, 4, USER)
            room.local_participant.permissions.can_subscribe = False
            room.emit(
                "participant_permissions_changed",
                room.local_participant,
                room.local_participant.permissions,
            )
            assert new.invalidated.is_set()
            assert new.bridge.audio.turn is None

    asyncio.run(scenario())


def test_publisher_permission_loss_releases_mic_immediately(setup):
    room, params = setup

    async def scenario():
        async with bot_session(**params) as session:
            assert session.set_floor(ROOM, 3, USER)
            room.emit(
                "participant_permissions_changed",
                room.remote_participants[str(USER)],
                NS(can_publish=False),
            )
            assert session.bridge.audio.turn is None
            assert not session.set_floor(ROOM, 3, USER)

    asyncio.run(scenario())


def test_member_departure_requires_new_roster(setup):
    room, params = setup

    async def scenario():
        async with bot_session(**params) as session:
            assert session.set_floor(ROOM, 3, USER)
            room.emit("participant_disconnected", room.remote_participants[str(USER)])
            assert str(USER) not in session.bridge.roster
            assert session.bridge.audio.turn is None
            assert not session.set_floor(ROOM, 3, USER)

    asyncio.run(scenario())


def test_failed_connection_releases_worker(setup):
    room, params = setup
    room.connect.side_effect = ConnectionError()

    async def scenario():
        with pytest.raises(ConnectionError):
            async with bot_session(**params):
                pytest.fail("connection failed")
        room.disconnect.assert_awaited_once()
        assert not params["worker"].active

    asyncio.run(scenario())
