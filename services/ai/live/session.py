"""Internal bot lifecycle. Only a trusted server may supply connection and floor data."""

import asyncio
from collections.abc import AsyncIterator, Mapping, Sequence
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlsplit
from uuid import UUID

from livekit import rtc

from live.livekit_bridge import LiveKitBridge, build_translator
from stt.local import SpeechWorker, new_vad
from translation.resolver import Clip, Rule, load_contexts


def _registry_path() -> Path:
    # The image copies assets to /app/assets; the checkout keeps them at repo root.
    root = Path(__file__).resolve().parents[1]
    relative = Path("assets/catalog/contexts.json")
    return (
        root / relative if (root / relative).is_file() else root.parents[1] / relative
    )


class BotSession:
    """Scope server floor decisions to this connection, including after reconnect."""

    def __init__(self, bridge: LiveKitBridge):
        self.bridge = bridge
        self.invalidated = asyncio.Event()

    def set_floor(self, room_id: UUID, epoch: int, participant: UUID | None) -> bool:
        if (
            self.invalidated.is_set()
            or str(room_id) != self.bridge.room_id
            or type(epoch) is not int
            or epoch != self.bridge.room_epoch
        ):
            return False
        return self.bridge.set_floor(
            str(participant) if isinstance(participant, UUID) else None
        )

    def invalidate(self, *_):
        self.invalidated.set()
        self.bridge.invalidate()


@asynccontextmanager
async def bot_session(
    *,
    url: str,
    token: str,
    room_id: UUID,
    room_epoch: int,
    participants: Sequence[UUID],
    context_id: str,
    worker: SpeechWorker,
    rules: Sequence[Rule],
    manifest: Mapping[str, Clip],
    variant: str,
    rig_version: str,
    library_version: str,
    glossary_version: str = "",
    initial_seq: int = 0,
    initial_speaker_epoch: int = 0,
    provider_room: str | None = None,
) -> AsyncIterator[BotSession]:
    """Join with a server-issued token. Exit on invalidation and get a fresh roster.

    This adapter never accepts browser control packets or signs its own tokens.
    A change to the trusted roster or meeting context requires a new session.
    """
    endpoint = urlsplit(url)
    loopback = endpoint.hostname in {"127.0.0.1", "::1", "localhost"}
    if (
        not endpoint.hostname
        or endpoint.username is not None
        or endpoint.query
        or endpoint.fragment
        or endpoint.scheme not in ({"ws", "wss"} if loopback else {"wss"})
        or not token.strip()
    ):
        raise ValueError("Invalid LiveKit endpoint or missing bot token")
    if not isinstance(room_id, UUID) or type(room_epoch) is not int or room_epoch < 1:
        raise ValueError("Invalid room or epoch")
    if len(participants) > 10 or not all(isinstance(uid, UUID) for uid in participants):
        raise ValueError("Invalid participant roster")
    roster = {str(uid): uid for uid in participants}
    if len(roster) != len(participants):
        raise ValueError("Duplicate participant")
    translate = build_translator(
        rules=tuple(rules),
        manifest=dict(manifest),
        variant=variant,
        rig_version=rig_version,
        library_version=library_version,
        context_id=context_id,
        allowed_contexts=load_contexts(_registry_path()).readable_context_ids,
        glossary_version=glossary_version,
    )
    async with worker.live_session() as recognize:
        room = rtc.Room()
        try:
            async with asyncio.timeout(15):
                await room.connect(
                    url, token, options=rtc.RoomOptions(auto_subscribe=False)
                )
            bot = room.local_participant
            grants = bot.permissions
            expected_room = provider_room or f"rs-room-{room_id}-e{room_epoch}"
            if (
                not expected_room.startswith(f"rs-room-{room_id}-e")
                or room.name != expected_room
                or bot.identity != f"rs-bot-{room_id}"
                or grants.can_publish
                or not grants.can_subscribe
                or not grants.can_publish_data
            ):
                raise PermissionError(
                    "Unexpected LiveKit room, identity or bot permissions"
                )
            async with LiveKitBridge(
                room,
                room_id=room_id,
                room_epoch=room_epoch,
                roster=roster,
                # Limit long background activations without changing Studio.
                new_vad=lambda: new_vad(mode=2),
                transcribe=recognize,
                translate=translate,
                initial_seq=initial_seq,
                initial_speaker_epoch=initial_speaker_epoch,
            ) as bridge:
                bridge.set_floor(None)
                session = BotSession(bridge)

                def permissions_changed(participant, _grants):
                    if participant.identity == bot.identity:
                        session.invalidate()
                    elif not _grants.can_publish:
                        revoke(participant)

                def revoke(participant):
                    # A reconnect with the same UUID needs fresh server confirmation.
                    roster.pop(participant.identity, None)
                    turn = bridge.audio.turn
                    if turn and turn.speaker_id == participant.identity:
                        bridge.set_floor(None)

                listeners = {
                    "reconnecting": session.invalidate,
                    "disconnected": session.invalidate,
                    "participant_disconnected": revoke,
                    "participant_permissions_changed": permissions_changed,
                }
                for event, callback in listeners.items():
                    room.on(event, callback)
                try:
                    yield session
                finally:
                    session.invalidate()
                    for event, callback in listeners.items():
                        room.off(event, callback)
        finally:
            await room.disconnect()
