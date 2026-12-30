import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { registerHooks } from "node:module"
import { dirname, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"
import { ConnectionState, RoomEvent, Track } from "livekit-client"

const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const rel = specifier.slice(2)
      for (const suffix of ["", ".ts", ".tsx", "/index.ts"]) {
        const candidate = resolve(WEB_ROOT, `${rel}${suffix}`)
        if (existsSync(candidate)) {
          return nextResolve(pathToFileURL(candidate).href, context)
        }
      }
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !specifier.endsWith(".ts") &&
      !specifier.endsWith(".js") &&
      !specifier.endsWith(".mjs") &&
      context.parentURL
    ) {
      const base = resolve(dirname(fileURLToPath(context.parentURL)), specifier)
      for (const suffix of [".ts", ".tsx", "/index.ts"]) {
        const candidate = `${base}${suffix}`
        if (existsSync(candidate)) {
          return nextResolve(pathToFileURL(candidate).href, context)
        }
      }
    }
    return nextResolve(specifier, context)
  },
})

const {
  LIVE_BOT_WARMUP_TIMEOUT_MS,
  LIVE_BOT_WATCHDOG_MS,
  LIVE_PACKET_MAX_BYTES,
  createLiveDataChannelSession,
  parseLiveBotPacket,
  resolveLiveTurnIndicator,
} = await import("../features/live/live-datachannel.ts")

const {
  createLiveKitRoomController,
  isSafeLiveKitUrl,
} = await import("../features/live/livekit-room-controller.ts")

const ROOM_ID = "00000000-0000-4000-8000-000000000101"
const BOT_ID = `rs-bot-${ROOM_ID}`
const SPEAKER_A = "00000000-0000-4000-8000-000000000301"
const SPEAKER_B = "00000000-0000-4000-8000-000000000302"
const SEG_1 = "00000000-0000-4000-8000-000000000201"
const SEG_2 = "00000000-0000-4000-8000-000000000202"
const SEG_3 = "00000000-0000-4000-8000-000000000203"

let eventCounter = 1
function nextEventId() {
  const hex = String(eventCounter++).padStart(12, "0")
  return `00000000-0000-4000-8000-${hex}`
}

function encodePacket(obj) {
  return new TextEncoder().encode(JSON.stringify(obj))
}

function makeSnapshot(overrides = {}) {
  return {
    room_id: ROOM_ID,
    bot_identity: BOT_ID,
    server_now: "2027-01-03T02:00:00.000Z",
    room_epoch: 2,
    speaker_epoch: 7,
    last_seq: 40,
    active_speaker_id: SPEAKER_A,
    status: "idle",
    reason: null,
    recent_segments: [],
    ...overrides,
  }
}

test("S2-12 parseLiveBotPacket enforces 12 KiB limit, schema v1, topic allowlist, and epoch consistency", () => {
  const oversized = new Uint8Array(LIVE_PACKET_MAX_BYTES + 1)
  assert.equal(parseLiveBotPacket(oversized).ok, false)
  assert.equal(parseLiveBotPacket(oversized).reason, "oversized")

  assert.equal(parseLiveBotPacket("{not json").reason, "invalid_json")
  assert.equal(
    parseLiveBotPacket(
      JSON.stringify({ schema_version: 2, topic: "rs.heartbeat" })
    ).reason,
    "unsupported_version"
  )
  assert.equal(
    parseLiveBotPacket(
      JSON.stringify({ schema_version: 1, topic: "chat.message" })
    ).reason,
    "unsupported_topic"
  )

  // Epoch mismatch inside rs.heartbeat must be rejected
  const badEpoch = parseLiveBotPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 41,
      topic: "rs.heartbeat",
      sent_at: "2027-01-03T02:00:01Z",
      data: {
        epoch: 1,
        status: "listening",
        active_speaker_id: SPEAKER_A,
        last_seq: 40,
      },
    })
  )
  assert.equal(badEpoch.ok, false)
  assert.equal(badEpoch.reason, "epoch_mismatch")

  // Valid rs.caption.final parses cleanly
  const validCaption = parseLiveBotPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 41,
      topic: "rs.caption.final",
      sent_at: "2027-01-03T02:00:01Z",
      data: {
        segment_id: SEG_1,
        seq: 41,
        text_id: "Mari belajar",
        spoken_end_at: "2027-01-03T02:00:00Z",
        speaker_id: SPEAKER_A,
        speaker_epoch: 7,
        mode: null,
      },
    })
  )
  assert.equal(validCaption.ok, true)
})

test("S2-12 DataChannel session verifies bot_identity, blocks spoofed packets, distinguishes warmup/turn-assigned/listening, and enforces 6s watchdog", () => {
  const t0 = Date.parse("2027-01-03T02:00:00.000Z")
  const session = createLiveDataChannelSession({ roomId: ROOM_ID, nowMs: t0 })

  // Before bot responds on epoch, indicator shows warming_up (PR #37 Whisper Small ID load)
  const hydrated = session.applySnapshot(makeSnapshot(), t0)
  assert.equal(hydrated.turnIndicator.state, "warming_up")
  assert.equal(hydrated.watchdogExpired, false)

  // Spoofed packet from a human participant must be rejected and NOT reset watchdog
  const spoofed = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 41,
      topic: "rs.heartbeat",
      sent_at: "2027-01-03T02:00:01Z",
      data: {
        epoch: 2,
        status: "listening",
        active_speaker_id: SPEAKER_A,
        last_seq: 40,
      },
    }),
    SPEAKER_A,
    t0 + 1000
  )
  assert.equal(spoofed.accepted, false)
  assert.equal(spoofed.reason, "unverified_publisher")
  assert.equal(spoofed.watchdogReset, false)

  // Verified bot heartbeat with status="idle" + active_speaker_id != null (PR #41 / Issue #33)
  const hbWaitingMic = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 41,
      topic: "rs.heartbeat",
      sent_at: "2027-01-03T02:00:02Z",
      data: {
        epoch: 2,
        status: "idle",
        active_speaker_id: SPEAKER_A,
        last_seq: 40,
      },
    }),
    BOT_ID,
    t0 + 2000
  )
  assert.equal(hbWaitingMic.accepted, true)
  assert.equal(hbWaitingMic.watchdogReset, true)
  assert.equal(
    hbWaitingMic.state.turnIndicator.state,
    "turn_assigned_waiting_mic"
  )
  assert.match(
    hbWaitingMic.state.turnIndicator.label,
    /Giliran bicara diberikan/
  )

  // Verified bot heartbeat once first audio frame arrives (status="listening")
  const hbListening = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 42,
      topic: "rs.heartbeat",
      sent_at: "2027-01-03T02:00:04Z",
      data: {
        epoch: 2,
        status: "listening",
        active_speaker_id: SPEAKER_A,
        last_seq: 41,
      },
    }),
    BOT_ID,
    t0 + 4000
  )
  assert.equal(hbListening.accepted, true)
  assert.equal(hbListening.state.turnIndicator.state, "mic_ready_listening")

  // Older room_epoch packet must NOT reset the 6s watchdog
  const oldEpoch = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 1,
      speaker_epoch: 7,
      seq: 99,
      topic: "rs.heartbeat",
      sent_at: "2027-01-03T02:00:09Z",
      data: {
        epoch: 1,
        status: "listening",
        active_speaker_id: SPEAKER_A,
        last_seq: 98,
      },
    }),
    BOT_ID,
    t0 + 9000
  )
  assert.equal(oldEpoch.accepted, false)
  assert.equal(oldEpoch.reason, "older_room_epoch")
  assert.equal(oldEpoch.watchdogReset, false)

  // At t0 + 10000 (6000ms since last valid packet at t0 + 4000): still OK; at +10001 (> 6000ms): trips!
  assert.equal(session.tick(t0 + 4000 + LIVE_BOT_WATCHDOG_MS).watchdogTripped, false)
  const tripped = session.tick(t0 + 4000 + LIVE_BOT_WATCHDOG_MS + 1)
  assert.equal(tripped.watchdogTripped, true)
  assert.equal(tripped.state.watchdogExpired, true)
  assert.equal(tripped.state.status, "disrupted")
  assert.equal(tripped.state.reason, "bot_error")

  // Warmup ceiling test on a fresh session where bot never sends a packet for > 20s
  const deadSession = createLiveDataChannelSession({ roomId: ROOM_ID, nowMs: t0 })
  deadSession.applySnapshot(makeSnapshot(), t0)
  assert.equal(
    deadSession.tick(t0 + LIVE_BOT_WARMUP_TIMEOUT_MS).watchdogTripped,
    false
  )
  const deadTrip = deadSession.tick(t0 + LIVE_BOT_WARMUP_TIMEOUT_MS + 1)
  assert.equal(deadTrip.watchdogTripped, true)
  assert.equal(deadTrip.state.status, "disrupted")

  // bot_identity: null immediately reports bot_unavailable
  const noBotIndicator = resolveLiveTurnIndicator({
    botIdentity: null,
    botHasRespondedOnEpoch: false,
    watchdogExpired: false,
    status: "disrupted",
    reason: "bot_error",
    activeSpeakerId: null,
  })
  assert.equal(noBotIndicator.state, "bot_unavailable")
})

test("S2-12 DataChannel enforces 8s wait timeout, rejects late plans, caps queue at 2, cancels on speaker switch, and triggers snapshot resync on newer room_epoch", () => {
  const t0 = Date.parse("2027-01-03T02:00:10.000Z")
  const session = createLiveDataChannelSession({ roomId: ROOM_ID, nowMs: t0 })
  session.applySnapshot(
    makeSnapshot({
      server_now: "2027-01-03T02:00:10.000Z",
      last_seq: 42,
    }),
    t0
  )

  // live-v1.md Contoh 2 & 3: caption with mode: null at spoken_end_at 02:00:10Z
  const captionEvtId = nextEventId()
  const capRes = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: captionEvtId,
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 43,
      topic: "rs.caption.final",
      sent_at: "2027-01-03T02:00:11.000Z",
      data: {
        segment_id: SEG_2,
        seq: 43,
        text_id: "Perhatikan proses sublimasi",
        spoken_end_at: "2027-01-03T02:00:10.000Z",
        speaker_id: SPEAKER_A,
        speaker_epoch: 7,
        mode: null,
      },
    }),
    BOT_ID,
    t0 + 1000
  )
  assert.equal(capRes.accepted, true)
  assert.equal(capRes.state.status, "translating")

  // Duplicate event_id is ignored
  const dupRes = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: captionEvtId,
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 43,
      topic: "rs.caption.final",
      sent_at: "2027-01-03T02:00:11.000Z",
      data: {
        segment_id: SEG_2,
        seq: 43,
        text_id: "Perhatikan proses sublimasi",
        spoken_end_at: "2027-01-03T02:00:10.000Z",
        speaker_id: SPEAKER_A,
        speaker_epoch: 7,
        mode: null,
      },
    }),
    BOT_ID,
    t0 + 1200
  )
  assert.equal(dupRes.accepted, false)
  assert.equal(dupRes.reason, "duplicate_event")

  // Bot heartbeat at t0 + 5000 keeps 6s watchdog green while SEG_2 awaits its 8s translation deadline
  const hbAlive = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 44,
      topic: "rs.heartbeat",
      sent_at: "2027-01-03T02:00:15.000Z",
      data: {
        epoch: 2,
        status: "listening",
        active_speaker_id: SPEAKER_A,
        last_seq: 43,
      },
    }),
    BOT_ID,
    t0 + 5000
  )
  assert.equal(hbAlive.accepted, true)
  assert.equal(hbAlive.state.status, "translating")

  // At 02:00:18.000Z (spoken_end_at + 8000ms), 8s timeout closes SEG_2 to text_only (late_segment)
  const timeoutTick = session.tick(t0 + 8000)
  assert.deepEqual(timeoutTick.timedOutSegmentIds, [SEG_2])
  assert.equal(timeoutTick.watchdogTripped, false)
  assert.equal(timeoutTick.state.status, "text_only")
  assert.equal(timeoutTick.state.reason, "late_segment")

  // Late animation plan arriving at 02:00:18.100Z (even though expires_at is 02:00:19Z) MUST be ignored!
  const latePlan = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 45,
      topic: "rs.animation.plan",
      sent_at: "2027-01-03T02:00:17.000Z",
      data: {
        segment_id: SEG_2,
        library_version: "rs-fixture-1",
        rig_version: "rs-humanoid-v1",
        starts_at: "2027-01-03T02:00:17.300Z",
        expires_at: "2027-01-03T02:00:19.000Z",
        cues: [
          {
            clip_id: "fixture_clip_terlambat",
            at_ms: 0,
            duration_ms: 900,
            transition_ms: 100,
          },
        ],
      },
    }),
    BOT_ID,
    t0 + 8100
  )
  assert.equal(latePlan.accepted, false)
  assert.equal(latePlan.reason, "orphan_or_closed_segment")
  assert.equal(latePlan.state.visualQueue.length, 0)

  // Now send a fresh caption + plan for SEG_1 and verify heartbeat does NOT wipe signing status
  const t1 = Date.parse("2027-01-03T02:00:20.000Z")
  session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 46,
      topic: "rs.caption.final",
      sent_at: "2027-01-03T02:00:20.000Z",
      data: {
        segment_id: SEG_1,
        seq: 46,
        text_id: "Mari belajar",
        spoken_end_at: "2027-01-03T02:00:19.500Z",
        speaker_id: SPEAKER_A,
        speaker_epoch: 7,
        mode: null,
      },
    }),
    BOT_ID,
    t1
  )
  const validPlan = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 47,
      topic: "rs.animation.plan",
      sent_at: "2027-01-03T02:00:20.500Z",
      data: {
        segment_id: SEG_1,
        library_version: "rs-fixture-1",
        rig_version: "rs-humanoid-v1",
        starts_at: "2027-01-03T02:00:20.600Z",
        expires_at: "2027-01-03T02:00:27.500Z",
        cues: [
          {
            clip_id: "fixture_mari_belajar",
            at_ms: 0,
            duration_ms: 1300,
            transition_ms: 0,
          },
        ],
      },
    }),
    BOT_ID,
    t1 + 500
  )
  assert.equal(validPlan.accepted, true)
  assert.equal(validPlan.state.status, "signing")
  assert.equal(validPlan.state.visualQueue.length, 1)

  const consumed = session.consumeNextQueuedSequence(t1 + 600)
  assert.equal(consumed?.segmentId, SEG_1)

  // Heartbeat while signing must keep status="signing" (not overwrite back to "listening")
  const hbDuringSigning = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 48,
      topic: "rs.heartbeat",
      sent_at: "2027-01-03T02:00:21.000Z",
      data: {
        epoch: 2,
        status: "listening",
        active_speaker_id: SPEAKER_A,
        last_seq: 47,
      },
    }),
    BOT_ID,
    t1 + 1000
  )
  assert.equal(hbDuringSigning.state.status, "signing")

  // live-v1.md Contoh 4: Speaker switch (speaker_epoch 7 -> 8) cancels active sequence immediately
  const switchRes = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 8,
      seq: 49,
      topic: "rs.caption.final",
      sent_at: "2027-01-03T02:00:22.000Z",
      data: {
        segment_id: SEG_3,
        seq: 49,
        text_id: "Apakah es mencair termasuk perubahan wujud",
        spoken_end_at: "2027-01-03T02:00:21.500Z",
        speaker_id: SPEAKER_B,
        speaker_epoch: 8,
        mode: null,
      },
    }),
    BOT_ID,
    t1 + 2000
  )
  assert.equal(switchRes.accepted, true)
  assert.equal(switchRes.speakerSwitched, true)
  assert.equal(switchRes.state.speakerEpoch, 8)
  assert.equal(switchRes.state.activeSequence, null)
  assert.equal(switchRes.state.visualQueue.length, 0)

  // Newer room_epoch from verified bot clears queues and requests snapshot resync
  const newerEpoch = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 3,
      speaker_epoch: 0,
      seq: 1,
      topic: "rs.heartbeat",
      sent_at: "2027-01-03T02:00:25.000Z",
      data: {
        epoch: 3,
        status: "idle",
        active_speaker_id: null,
        last_seq: null,
      },
    }),
    BOT_ID,
    t1 + 5000
  )
  assert.equal(newerEpoch.accepted, false)
  assert.equal(newerEpoch.reason, "newer_room_epoch")
  assert.equal(newerEpoch.needsSnapshotResync, true)
  assert.equal(newerEpoch.state.captions.length, 0)
  assert.equal(newerEpoch.state.visualQueue.length, 0)
})

test("S2-12 LiveKitRoomController validates URLs, relays verified DataChannel packets, handles reconnect, and cleans up stale connects", async () => {
  assert.equal(isSafeLiveKitUrl("wss://livekit.ruangsetara.biz.id"), true)
  assert.equal(isSafeLiveKitUrl("ws://127.0.0.1:7880"), true)
  assert.equal(isSafeLiveKitUrl("ws://localhost:7880"), true)
  assert.equal(isSafeLiveKitUrl("ws://insecure.example.com"), false)
  assert.equal(isSafeLiveKitUrl("https://livekit.example.com"), false)
  assert.equal(isSafeLiveKitUrl("wss://user:pass@livekit.example.com"), false)

  function createFakeRoom(options = {}) {
    const listeners = new Map()
    const remoteParticipants = new Map()
    let disconnectedCount = 0
    const publishedData = []
    let camState = false
    let micState = false
    let screenState = false

    const adapter = {
      state: ConnectionState.Disconnected,
      remoteParticipants,
      localParticipant: {
        identity: SPEAKER_A,
        setCameraEnabled: async (enabled) => {
          camState = enabled
          return undefined
        },
        setMicrophoneEnabled: async (enabled) => {
          micState = enabled
          return undefined
        },
        setScreenShareEnabled: async (enabled) => {
          screenState = enabled
          return undefined
        },
        publishData: async (data, opts) => {
          publishedData.push({ data, opts })
        },
      },
      on(event, fn) {
        if (!listeners.has(event)) listeners.set(event, new Set())
        listeners.get(event).add(fn)
      },
      off(event, fn) {
        listeners.get(event)?.delete(fn)
      },
      async connect() {
        if (options.connectPromise) {
          await options.connectPromise
        }
        adapter.state = ConnectionState.Connected
      },
      async disconnect() {
        disconnectedCount += 1
        adapter.state = ConnectionState.Disconnected
      },
      emit(event, ...args) {
        for (const fn of listeners.get(event) ?? []) {
          fn(...args)
        }
      },
      getStats: () => ({
        disconnectedCount,
        publishedData,
        camState,
        micState,
        screenState,
      }),
    }
    return adapter
  }

  // 1. Normal connect -> remote tracks -> DataChannel -> chat publish -> reconnect -> disconnect
  const statuses = []
  const receivedData = []
  const remoteSnapshots = []
  let reconnectedCount = 0
  const fakeRoom = createFakeRoom()

  const controller = createLiveKitRoomController(
    {
      onConnectionStatusChange: (s) => statuses.push(s),
      onDataReceived: (evt) => receivedData.push(evt),
      onRemoteParticipantsChange: (list) => remoteSnapshots.push(list),
      onReconnected: () => {
        reconnectedCount += 1
      },
    },
    { createRoom: () => fakeRoom }
  )

  const ok = await controller.connect({
    url: "wss://livekit.ruangsetara.biz.id",
    token: "signed-jwt-token",
  })
  assert.equal(ok, true)
  assert.equal(controller.getConnectionStatus(), "connected")
  assert.deepEqual(statuses, ["connecting", "connected"])

  // Add remote participant with camera & audio tracks
  const fakeCamTrack = { sid: "TR_CAM" }
  const fakeAudTrack = { sid: "TR_AUD" }
  fakeRoom.remoteParticipants.set(SPEAKER_B, {
    identity: SPEAKER_B,
    name: "Peserta B",
    trackPublications: new Map([
      [
        "cam",
        {
          source: Track.Source.Camera,
          isMuted: false,
          isSubscribed: true,
          track: fakeCamTrack,
        },
      ],
      [
        "mic",
        {
          source: Track.Source.Microphone,
          isMuted: false,
          isSubscribed: true,
          track: fakeAudTrack,
        },
      ],
    ]),
  })
  fakeRoom.emit(RoomEvent.TrackSubscribed)
  const lastRemote = remoteSnapshots[remoteSnapshots.length - 1]
  assert.equal(lastRemote.length, 1)
  assert.equal(lastRemote[0].identity, SPEAKER_B)
  assert.equal(lastRemote[0].cameraTrack, fakeCamTrack)
  assert.equal(lastRemote[0].audioTrack, fakeAudTrack)

  // DataChannel packet relay preserves publisher identity and topic
  const rawPayload = new TextEncoder().encode('{"hello":1}')
  fakeRoom.emit(
    RoomEvent.DataReceived,
    rawPayload,
    { identity: BOT_ID },
    undefined,
    "rs.heartbeat"
  )
  assert.equal(receivedData.length, 1)
  assert.equal(receivedData[0].participantIdentity, BOT_ID)
  assert.equal(receivedData[0].topic, "rs.heartbeat")

  // Local media & chat publish
  assert.equal(await controller.setCameraEnabled(true), true)
  assert.equal(await controller.setMicEnabled(true), true)
  assert.equal(await controller.setScreenShareEnabled(true), true)
  assert.equal(
    await controller.publishChatPacket(new TextEncoder().encode("Halo")),
    true
  )
  assert.equal(fakeRoom.getStats().publishedData[0].opts.topic, "chat.message")

  // Reconnecting -> Reconnected fires onReconnected so UI refetches /snapshot
  fakeRoom.emit(RoomEvent.Reconnecting)
  assert.equal(controller.getConnectionStatus(), "reconnecting")
  fakeRoom.emit(RoomEvent.Reconnected)
  assert.equal(controller.getConnectionStatus(), "connected")
  assert.equal(reconnectedCount, 1)

  await controller.disconnect()
  assert.equal(controller.getConnectionStatus(), "disconnected")
  assert.equal(fakeRoom.getStats().disconnectedCount, 1)

  // 2. Disconnect while connect() is still pending cleans up the late-connected room
  let finishPendingConnect
  const pendingRoom = createFakeRoom({
    connectPromise: new Promise((resolve) => {
      finishPendingConnect = resolve
    }),
  })
  const controller2 = createLiveKitRoomController(
    {},
    { createRoom: () => pendingRoom }
  )
  const pendingPromise = controller2.connect({
    url: "wss://livekit.ruangsetara.biz.id",
    token: "jwt-2",
  })
  await controller2.dispose()
  finishPendingConnect()
  const lateConnectResult = await pendingPromise
  assert.equal(lateConnectResult, false)
  assert.equal(pendingRoom.getStats().disconnectedCount >= 1, true)
})

test("S2-12 PR #42 review #1: holds old room_epoch packets and playback while needsSnapshotResync is active until snapshot satisfies newer epoch", () => {
  const t0 = Date.parse("2027-01-03T02:00:00.000Z")
  const session = createLiveDataChannelSession({ roomId: ROOM_ID, nowMs: t0 })

  // Start on room_epoch 2
  session.applySnapshot(
    {
      room_id: ROOM_ID,
      bot_identity: BOT_ID,
      server_now: "2027-01-03T02:00:00.000Z",
      room_epoch: 2,
      speaker_epoch: 5,
      last_seq: 40,
      active_speaker_id: SPEAKER_A,
      status: "listening",
      reason: null,
      recent_segments: [],
    },
    t0
  )

  // Verified packet arrives with room_epoch 3 -> clears queues and activates needsSnapshotResync
  const epoch3Signal = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 3,
      speaker_epoch: 0,
      seq: 1,
      topic: "rs.heartbeat",
      sent_at: "2027-01-03T02:00:01.000Z",
      data: {
        epoch: 3,
        status: "idle",
        active_speaker_id: null,
        last_seq: null,
      },
    }),
    BOT_ID,
    t0 + 1000
  )
  assert.equal(epoch3Signal.accepted, false)
  assert.equal(epoch3Signal.reason, "newer_room_epoch")
  assert.equal(epoch3Signal.needsSnapshotResync, true)

  // Before snapshot 3 arrives, old room_epoch 2 caption 41 and plan 42 arrive -> MUST be rejected
  const staleCap41 = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 5,
      seq: 41,
      topic: "rs.caption.final",
      sent_at: "2027-01-03T02:00:01.200Z",
      data: {
        segment_id: SEG_1,
        seq: 41,
        text_id: "Segmen lama epoch 2",
        spoken_end_at: "2027-01-03T02:00:01.000Z",
        speaker_id: SPEAKER_A,
        speaker_epoch: 5,
        mode: null,
      },
    }),
    BOT_ID,
    t0 + 1200
  )
  assert.equal(staleCap41.accepted, false)
  assert.equal(staleCap41.reason, "awaiting_snapshot_resync")
  assert.equal(staleCap41.needsSnapshotResync, true)

  const stalePlan42 = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 5,
      seq: 42,
      topic: "rs.animation.plan",
      sent_at: "2027-01-03T02:00:01.400Z",
      data: {
        segment_id: SEG_1,
        rig_version: "rs-humanoid-v1",
        library_version: "rs-lib-1",
        starts_at: "2027-01-03T02:00:01.500Z",
        expires_at: "2027-01-03T02:00:09.000Z",
        cues: [
          {
            clip_id: "bisindo_halo",
            at_ms: 0,
            duration_ms: 900,
            transition_ms: 0,
          },
        ],
      },
    }),
    BOT_ID,
    t0 + 1400
  )
  assert.equal(stalePlan42.accepted, false)
  assert.equal(stalePlan42.reason, "awaiting_snapshot_resync")
  assert.equal(session.getState().visualQueue.length, 0)
  assert.equal(session.consumeNextQueuedSequence(t0 + 1500), null)

  // Stale snapshot still at room_epoch 2 must NOT satisfy resync
  const staleSnap = session.applySnapshot(
    {
      room_id: ROOM_ID,
      bot_identity: BOT_ID,
      server_now: "2027-01-03T02:00:01.600Z",
      room_epoch: 2,
      speaker_epoch: 5,
      last_seq: 42,
      active_speaker_id: SPEAKER_A,
      status: "signing",
      reason: null,
      recent_segments: [],
    },
    t0 + 1600
  )
  assert.equal(staleSnap.needsSnapshotResync, true)
  assert.equal(staleSnap.roomEpoch, 2)

  // Fresh snapshot for room_epoch 3 satisfies resync and restores playback readiness
  const freshSnap = session.applySnapshot(
    {
      room_id: ROOM_ID,
      bot_identity: BOT_ID,
      server_now: "2027-01-03T02:00:02.000Z",
      room_epoch: 3,
      speaker_epoch: 1,
      last_seq: 1,
      active_speaker_id: SPEAKER_B,
      status: "listening",
      reason: null,
      recent_segments: [],
    },
    t0 + 2000
  )
  assert.equal(freshSnap.needsSnapshotResync, false)
  assert.equal(freshSnap.roomEpoch, 3)
  assert.equal(freshSnap.speakerEpoch, 1)
  assert.equal(freshSnap.activeSpeakerId, SPEAKER_B)
})

test("S2-12 PR #42 review #2: speaker switch via snapshot (even with empty recent_segments) clears queue/activeSequence/activeSegmentId, prevents old caption timeout from clobbering new speaker, and filters historical plans", () => {
  const t0 = Date.parse("2027-01-03T02:00:00.000Z")
  const session = createLiveDataChannelSession({ roomId: ROOM_ID, nowMs: t0 })

  session.applySnapshot(
    {
      room_id: ROOM_ID,
      bot_identity: BOT_ID,
      server_now: "2027-01-03T02:00:00.000Z",
      room_epoch: 2,
      speaker_epoch: 7,
      last_seq: 10,
      active_speaker_id: SPEAKER_A,
      status: "listening",
      reason: null,
      recent_segments: [],
    },
    t0
  )

  // Speaker A (epoch 7) emits caption + queued visual cue AND a second pending (mode: null) caption
  session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 11,
      topic: "rs.caption.final",
      sent_at: "2027-01-03T02:00:01.000Z",
      data: {
        segment_id: SEG_1,
        seq: 11,
        text_id: "Kalimat pertama pembicara A",
        spoken_end_at: "2027-01-03T02:00:01.000Z",
        speaker_id: SPEAKER_A,
        speaker_epoch: 7,
        mode: null,
      },
    }),
    BOT_ID,
    t0 + 1000
  )
  session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 12,
      topic: "rs.animation.plan",
      sent_at: "2027-01-03T02:00:01.200Z",
      data: {
        segment_id: SEG_1,
        rig_version: "rs-humanoid-v1",
        library_version: "rs-lib-1",
        starts_at: "2027-01-03T02:00:01.500Z",
        expires_at: "2027-01-03T02:00:09.000Z",
        cues: [
          {
            clip_id: "bisindo_halo",
            at_ms: 0,
            duration_ms: 900,
            transition_ms: 0,
          },
        ],
      },
    }),
    BOT_ID,
    t0 + 1200
  )
  session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 13,
      topic: "rs.caption.final",
      sent_at: "2027-01-03T02:00:01.500Z",
      data: {
        segment_id: SEG_2,
        seq: 13,
        text_id: "Kalimat kedua pembicara A menunggu isyarat",
        spoken_end_at: "2027-01-03T02:00:01.500Z",
        speaker_id: SPEAKER_A,
        speaker_epoch: 7,
        mode: null,
      },
    }),
    BOT_ID,
    t0 + 1500
  )
  assert.equal(session.getState().visualQueue.length, 1)

  // Snapshot advances to Speaker B (speaker_epoch 8) with empty recent_segments
  const switched = session.applySnapshot(
    {
      room_id: ROOM_ID,
      bot_identity: BOT_ID,
      server_now: "2027-01-03T02:00:02.000Z",
      room_epoch: 2,
      speaker_epoch: 8,
      last_seq: 14,
      active_speaker_id: SPEAKER_B,
      status: "listening",
      reason: null,
      recent_segments: [],
    },
    t0 + 2000
  )
  assert.equal(switched.speakerEpoch, 8)
  assert.equal(switched.visualQueue.length, 0)
  assert.equal(switched.activeSequence, null)
  assert.equal(switched.activeSegmentId, null)
  assert.equal(session.consumeNextQueuedSequence(t0 + 2100), null)

  // Keep bot alive with valid speaker_epoch 8 heartbeat before 8s timeout of Speaker A's SEG_2
  session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 8,
      seq: 15,
      topic: "rs.heartbeat",
      sent_at: "2027-01-03T02:00:07.000Z",
      data: {
        epoch: 2,
        status: "listening",
        active_speaker_id: SPEAKER_B,
        last_seq: 14,
      },
    }),
    BOT_ID,
    t0 + 7000
  )

  // At t0 + 10000ms (> 8s after SEG_2 spoken_end_at), tick() closes old SEG_2 WITHOUT changing Speaker B's listening status
  const afterTick = session.tick(t0 + 10000)
  assert.equal(afterTick.timedOutSegmentIds.includes(SEG_2), true)
  assert.equal(afterTick.state.status, "listening")
  assert.equal(afterTick.state.reason, null)
  assert.equal(afterTick.state.activeSpeakerId, SPEAKER_B)

  // Also test snapshot with historical recent_segments from older speaker_epoch 7 while current is speaker_epoch 9
  const withHistorical = session.applySnapshot(
    {
      room_id: ROOM_ID,
      bot_identity: BOT_ID,
      server_now: "2027-01-03T02:00:11.000Z",
      room_epoch: 2,
      speaker_epoch: 9,
      last_seq: 20,
      active_speaker_id: SPEAKER_B,
      status: "listening",
      reason: null,
      recent_segments: [
        {
          segment_id: SEG_3,
          seq: 18,
          text_id: "Segmen historis pembicara lama",
          spoken_end_at: "2027-01-03T02:00:10.500Z",
          speaker_id: SPEAKER_A,
          speaker_epoch: 7,
          mode: "supported",
          animation_plan: {
            segment_id: SEG_3,
            rig_version: "rs-humanoid-v1",
            library_version: "rs-lib-1",
            starts_at: "2027-01-03T02:00:10.700Z",
            expires_at: "2027-01-03T02:00:18.500Z",
            cues: [
              {
                clip_id: "bisindo_halo",
                at_ms: 0,
                duration_ms: 900,
                transition_ms: 0,
              },
            ],
          },
        },
      ],
    },
    t0 + 11000
  )
  assert.equal(withHistorical.visualQueue.length, 0)
  assert.equal(withHistorical.activeSegmentId, null)
  assert.equal(session.consumeNextQueuedSequence(t0 + 11100), null)
})

test("S2-12 PR #42 review #3: rejects stale speaker_epoch across all topics including rs.heartbeat with higher seq", () => {
  const t0 = Date.parse("2027-01-03T02:00:00.000Z")
  const session = createLiveDataChannelSession({ roomId: ROOM_ID, nowMs: t0 })

  session.applySnapshot(
    {
      room_id: ROOM_ID,
      bot_identity: BOT_ID,
      server_now: "2027-01-03T02:00:00.000Z",
      room_epoch: 2,
      speaker_epoch: 8,
      last_seq: 20,
      active_speaker_id: SPEAKER_B,
      status: "listening",
      reason: null,
      recent_segments: [],
    },
    t0
  )

  // Stale heartbeat from speaker_epoch 7 with HIGHER seq 21 must be rejected and NEVER replace SPEAKER_B
  const staleHb = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 21,
      topic: "rs.heartbeat",
      sent_at: "2027-01-03T02:00:02.000Z",
      data: {
        epoch: 2,
        status: "listening",
        active_speaker_id: SPEAKER_A,
        last_seq: 20,
      },
    }),
    BOT_ID,
    t0 + 2000
  )
  assert.equal(staleHb.accepted, false)
  assert.equal(staleHb.reason, "stale_speaker_epoch")
  assert.equal(staleHb.state.speakerEpoch, 8)
  assert.equal(staleHb.state.activeSpeakerId, SPEAKER_B)
  assert.equal(staleHb.state.lastSeq, 20)

  // Stale rs.status from speaker_epoch 7 with higher seq 22 must also be rejected
  const staleStatus = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 7,
      seq: 22,
      topic: "rs.status",
      sent_at: "2027-01-03T02:00:02.500Z",
      data: {
        epoch: 2,
        status: "text_only",
        reason: "no_supported_sign",
        segment_id: null,
        speaker_id: SPEAKER_A,
      },
    }),
    BOT_ID,
    t0 + 2500
  )
  assert.equal(staleStatus.accepted, false)
  assert.equal(staleStatus.reason, "stale_speaker_epoch")
  assert.equal(staleStatus.state.status, "listening")
  assert.equal(staleStatus.state.activeSpeakerId, SPEAKER_B)
})

test("S2-12 PR #42 review #4: tick() dropping an unstarted queued plan at the 8s deadline transitions status to text_only/late_segment matching consume()", () => {
  const t0 = Date.parse("2027-01-03T02:00:00.000Z")
  const session = createLiveDataChannelSession({ roomId: ROOM_ID, nowMs: t0 })

  session.applySnapshot(
    {
      room_id: ROOM_ID,
      bot_identity: BOT_ID,
      server_now: "2027-01-03T02:00:00.000Z",
      room_epoch: 2,
      speaker_epoch: 3,
      last_seq: 1,
      active_speaker_id: SPEAKER_A,
      status: "listening",
      reason: null,
      recent_segments: [],
    },
    t0
  )

  session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 3,
      seq: 2,
      topic: "rs.caption.final",
      sent_at: "2027-01-03T02:00:00.500Z",
      data: {
        segment_id: SEG_1,
        seq: 2,
        text_id: "Perhatikan proses menyublim",
        spoken_end_at: "2027-01-03T02:00:00.000Z",
        speaker_id: SPEAKER_A,
        speaker_epoch: 3,
        mode: null,
      },
    }),
    BOT_ID,
    t0 + 500
  )
  const planRes = session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 3,
      seq: 3,
      topic: "rs.animation.plan",
      sent_at: "2027-01-03T02:00:01.000Z",
      data: {
        segment_id: SEG_1,
        rig_version: "rs-humanoid-v1",
        library_version: "rs-lib-1",
        starts_at: "2027-01-03T02:00:01.100Z",
        expires_at: "2027-01-03T02:00:08.000Z",
        cues: [
          {
            clip_id: "bisindo_halo",
            at_ms: 0,
            duration_ms: 1500,
            transition_ms: 0,
          },
        ],
      },
    }),
    BOT_ID,
    t0 + 1000
  )
  assert.equal(planRes.accepted, true)
  assert.equal(planRes.state.status, "signing")
  assert.equal(planRes.state.visualQueue.length, 1)
  assert.equal(planRes.state.activeSequence, null)

  // Keep bot alive at t0 + 5000ms so watchdog does not interfere
  session.ingestPacket(
    encodePacket({
      schema_version: 1,
      event_id: nextEventId(),
      room_id: ROOM_ID,
      room_epoch: 2,
      speaker_epoch: 3,
      seq: 4,
      topic: "rs.heartbeat",
      sent_at: "2027-01-03T02:00:05.000Z",
      data: {
        epoch: 2,
        status: "listening",
        active_speaker_id: SPEAKER_A,
        last_seq: 3,
      },
    }),
    BOT_ID,
    t0 + 5000
  )

  // At exact 8s deadline (t0 + 8000ms), tick() drops the unstarted queued plan AND transitions status to text_only/late_segment
  const tickRes = session.tick(t0 + 8000)
  assert.equal(tickRes.changed, true)
  assert.equal(tickRes.timedOutSegmentIds.includes(SEG_1), true)
  assert.equal(tickRes.state.visualQueue.length, 0)
  assert.equal(tickRes.state.status, "text_only")
  assert.equal(tickRes.state.reason, "late_segment")
  assert.equal(tickRes.state.captions[0].mode, "text_only")
  assert.equal(tickRes.state.captions[0].reason, "late_segment")
  assert.equal(tickRes.state.captions[0].closedByTimeout, true)
})

test("S2-12 PR #42 review #5: out-of-order snapshots with older speaker_epoch (equal or null last_seq) are ignored on same room_epoch while newer room_epoch still resets cleanly", () => {
  const t0 = Date.parse("2027-01-03T02:00:00.000Z")
  const session = createLiveDataChannelSession({ roomId: ROOM_ID, nowMs: t0 })

  // Case A: Snapshot B (room_epoch 2, speaker_epoch 8, last_seq 41, listening) arrives before Snapshot A (speaker_epoch 7, last_seq 41, idle)
  const snapB = session.applySnapshot(
    {
      room_id: ROOM_ID,
      bot_identity: BOT_ID,
      server_now: "2027-01-03T02:00:01.000Z",
      room_epoch: 2,
      speaker_epoch: 8,
      last_seq: 41,
      active_speaker_id: SPEAKER_B,
      status: "listening",
      reason: null,
      recent_segments: [],
    },
    t0 + 1000
  )
  assert.equal(snapB.speakerEpoch, 8)
  assert.equal(snapB.activeSpeakerId, SPEAKER_B)
  assert.equal(snapB.status, "listening")

  const staleSnapAEqualSeq = session.applySnapshot(
    {
      room_id: ROOM_ID,
      bot_identity: BOT_ID,
      server_now: "2027-01-03T02:00:00.500Z",
      room_epoch: 2,
      speaker_epoch: 7,
      last_seq: 41,
      active_speaker_id: SPEAKER_A,
      status: "idle",
      reason: null,
      recent_segments: [],
    },
    t0 + 1100
  )
  assert.equal(staleSnapAEqualSeq.speakerEpoch, 8)
  assert.equal(staleSnapAEqualSeq.activeSpeakerId, SPEAKER_B)
  assert.equal(staleSnapAEqualSeq.status, "listening")
  assert.equal(staleSnapAEqualSeq.reason, null)

  // Case B: Out-of-order stale snapshot with last_seq: null must also be ignored
  const staleSnapANullSeq = session.applySnapshot(
    {
      room_id: ROOM_ID,
      bot_identity: BOT_ID,
      server_now: "2027-01-03T02:00:00.200Z",
      room_epoch: 2,
      speaker_epoch: 7,
      last_seq: null,
      active_speaker_id: SPEAKER_A,
      status: "disrupted",
      reason: "bot_error",
      recent_segments: [],
    },
    t0 + 1200
  )
  assert.equal(staleSnapANullSeq.speakerEpoch, 8)
  assert.equal(staleSnapANullSeq.activeSpeakerId, SPEAKER_B)
  assert.equal(staleSnapANullSeq.status, "listening")
  assert.equal(staleSnapANullSeq.reason, null)

  // Case C: Genuine room_epoch increase (2 -> 3) is still allowed to reset speaker_epoch to 0 and status to idle
  const resetEpoch3 = session.applySnapshot(
    {
      room_id: ROOM_ID,
      bot_identity: BOT_ID,
      server_now: "2027-01-03T02:00:02.000Z",
      room_epoch: 3,
      speaker_epoch: 0,
      last_seq: null,
      active_speaker_id: null,
      status: "idle",
      reason: null,
      recent_segments: [],
    },
    t0 + 2000
  )
  assert.equal(resetEpoch3.roomEpoch, 3)
  assert.equal(resetEpoch3.speakerEpoch, 0)
  assert.equal(resetEpoch3.activeSpeakerId, null)
  assert.equal(resetEpoch3.status, "idle")
})
