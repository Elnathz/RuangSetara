import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { registerHooks } from "node:module"
import { dirname, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"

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

const { ConnectionState, RoomEvent, Track } = await import("livekit-client")
const {
  decodeLiveChatPacket,
  encodeLiveChatPacket,
  resolveLiveAvatarPresentation,
  shouldAdvanceLiveQueueOnCueEvent,
  toLiveSnapshotSyncInput,
} = await import("../features/live/live-room-bridge-helpers.ts")
const { createLiveDataChannelSession } = await import(
  "../features/live/live-datachannel.ts"
)
const {
  EMPTY_LOCAL_MEDIA_STATE,
  createLiveKitRoomController,
} = await import("../features/live/livekit-room-controller.ts")
const {
  getMeetingSnapshot,
  normalizeServerLiveStatus,
  setMeetingActiveSpeaker,
} = await import("../features/live/meetings-api.ts")

const ROOM_ID = "00000000-0000-4000-8000-000000000101"
const HOST_ID = "00000000-0000-4000-8000-000000000301"
const PARTICIPANT_ID = "00000000-0000-4000-8000-000000000302"
const SEG_1 = "00000000-0000-4000-8000-000000000201"
const BOT_ID = `rs-bot-${ROOM_ID}`

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  })
}

test("S2-12 LiveRoom bridge chat codec resolves verified sender/role from server roster and rejects bot or spoofed payloads", () => {
  const roster = [
    { id: HOST_ID, display_name: "Bu Sari", role: "host" },
    { id: PARTICIPANT_ID, display_name: "Budi", role: "participant" },
  ]

  const encoded = encodeLiveChatPacket({
    id: "chat-1",
    text: "  Halo semua, suara sudah jelas?  ",
    sentAtIso: "2027-01-03T02:05:00.000Z",
  })
  assert.ok(encoded)

  const decoded = decodeLiveChatPacket({
    payload: encoded,
    publisherIdentity: HOST_ID,
    roster,
    botIdentity: BOT_ID,
  })
  assert.ok(decoded)
  assert.equal(decoded.id, "chat-1")
  assert.equal(decoded.senderName, "Bu Sari")
  assert.equal(decoded.senderRole, "host")
  assert.equal(decoded.text, "Halo semua, suara sudah jelas?")

  // Participant cannot spoof host role via payload; role always comes from roster + verified publisherIdentity
  const spoofPayload = new TextEncoder().encode(
    JSON.stringify({
      schema_version: 1,
      id: "chat-2",
      text: "Tes",
      senderRole: "host",
      senderName: "Bu Sari",
    })
  )
  const decodedParticipant = decodeLiveChatPacket({
    payload: spoofPayload,
    publisherIdentity: PARTICIPANT_ID,
    roster,
    botIdentity: BOT_ID,
  })
  assert.equal(decodedParticipant?.senderName, "Budi")
  assert.equal(decodedParticipant?.senderRole, "participant")

  // Reject packets from bot identity or empty/oversized messages
  assert.equal(
    decodeLiveChatPacket({
      payload: encoded,
      publisherIdentity: BOT_ID,
      roster,
      botIdentity: BOT_ID,
    }),
    null
  )
  assert.equal(
    encodeLiveChatPacket({ id: "chat-empty", text: "   " }),
    null
  )
  assert.equal(
    encodeLiveChatPacket({ id: "chat-big", text: "a".repeat(600) }),
    null
  )
})

test("S2-12 normalizeServerLiveStatus, getMeetingSnapshot, and setMeetingActiveSpeaker align with S3-01 & live-v1 contracts", async () => {
  assert.equal(normalizeServerLiveStatus("listening", HOST_ID), "listening")
  assert.equal(normalizeServerLiveStatus("ready", HOST_ID), "listening")
  assert.equal(normalizeServerLiveStatus("ready", null), "idle")
  assert.equal(normalizeServerLiveStatus("unknown_status", HOST_ID), "disrupted")

  const snap = await getMeetingSnapshot(ROOM_ID, {
    fetchImpl: async () =>
      jsonResponse({
        data: {
          room_id: ROOM_ID,
          context_id: "ipa_wujud",
          bot_identity: BOT_ID,
          server_now: "2027-01-03T02:00:00.000Z",
          room_epoch: 2,
          speaker_epoch: 4,
          last_seq: 12,
          active_speaker_id: HOST_ID,
          status: "ready",
          reason: null,
          participants: [{ id: HOST_ID, display_name: "Bu Sari", role: "host" }],
          recent_segments: [],
          repeat: { my_pending: null, host_queue: [] },
        },
        request_id: "r-snap-ready",
      }),
  })
  assert.equal(snap.ok, true)
  assert.equal(snap.data.status, "listening")

  // POST /api/v1/meetings/:id/speaker assigns floor or revokes floor (null)
  const assignRes = await setMeetingActiveSpeaker(ROOM_ID, PARTICIPANT_ID, {
    fetchImpl: async (url, init) => {
      assert.equal(url, `/api/v1/meetings/${ROOM_ID}/speaker`)
      assert.equal(init.method, "POST")
      assert.deepEqual(JSON.parse(init.body), { speaker_id: PARTICIPANT_ID })
      return jsonResponse({
        data: {
          meeting_id: ROOM_ID,
          room_epoch: 2,
          active_speaker_id: PARTICIPANT_ID,
          speaker_epoch: 5,
          accepted: true,
          status: "ready",
          reason: null,
        },
        request_id: "r-sp-1",
      })
    },
  })
  assert.equal(assignRes.ok, true)
  assert.equal(assignRes.data.active_speaker_id, PARTICIPANT_ID)
  assert.equal(assignRes.data.speaker_epoch, 5)

  const revokeRes = await setMeetingActiveSpeaker(ROOM_ID, null, {
    fetchImpl: async (_url, init) => {
      assert.deepEqual(JSON.parse(init.body), { speaker_id: null })
      return jsonResponse({
        data: {
          meeting_id: ROOM_ID,
          room_epoch: 2,
          active_speaker_id: null,
          speaker_epoch: 5,
          accepted: true,
          status: "ready",
          reason: null,
        },
        request_id: "r-sp-2",
      })
    },
  })
  assert.equal(revokeRes.ok, true)
  assert.equal(revokeRes.data.active_speaker_id, null)
})

test("S2-12 LiveAvatarPresentation maps snapshot + DataChannel + missing clip + WebGL fallback honestly and advances queue on cue completion", () => {
  const t0 = Date.parse("2027-01-03T02:00:00.000Z")
  const roster = [
    { id: HOST_ID, display_name: "Bu Sari", role: "host" },
    { id: PARTICIPANT_ID, display_name: "Budi", role: "participant" },
  ]
  const dc = createLiveDataChannelSession({ roomId: ROOM_ID, nowMs: t0 })

  const serverSnap = {
    room_id: ROOM_ID,
    context_id: "ipa_wujud",
    bot_identity: BOT_ID,
    server_now: "2027-01-03T02:00:00.000Z",
    room_epoch: 2,
    speaker_epoch: 3,
    last_seq: 10,
    active_speaker_id: HOST_ID,
    status: "listening",
    reason: null,
    participants: roster,
    recent_segments: [
      {
        segment_id: SEG_1,
        seq: 10,
        text_id: "Perhatikan perubahan wujud es menjadi air",
        spoken_end_at: "2027-01-03T01:59:59.000Z",
        speaker_id: HOST_ID,
        speaker_epoch: 3,
        mode: "supported",
        animation_plan: {
          segment_id: SEG_1,
          library_version: "rs-lib-1",
          rig_version: "rs-humanoid-v1",
          starts_at: "2027-01-03T02:00:00.100Z",
          expires_at: "2027-01-03T02:00:07.000Z",
          cues: [
            {
              clip_id: "bisindo_es",
              at_ms: 0,
              duration_ms: 1200,
              transition_ms: 0,
            },
          ],
        },
      },
    ],
    repeat: { my_pending: null, host_queue: [] },
  }

  dc.applySnapshot(toLiveSnapshotSyncInput(serverSnap), t0)
  const consumed = dc.consumeNextQueuedSequence(t0 + 100)
  assert.equal(consumed?.segmentId, SEG_1)

  const stateSigning = dc.getState()
  // 1. Missing clip forces honest text_only status while preserving Indonesian subtitle
  const missingClipView = resolveLiveAvatarPresentation({
    isServerMeeting: true,
    dcState: stateSigning,
    roster,
    fallbackStatus: "idle",
    fallbackSegment: {
      segment_id: "fallback",
      text_id: "Fallback",
      speaker_name: "Demo",
    },
    activeSequenceClipStatuses: ["missing"],
    avatarEngineFallback: false,
  })
  assert.equal(missingClipView.effectiveStatus, "text_only")
  assert.equal(missingClipView.subtitleSpeakerName, "Bu Sari")
  assert.equal(
    missingClipView.subtitleText,
    "Perhatikan perubahan wujud es menjadi air"
  )

  // 2. Ready clip shows signing; WebGL fallback keeps subtitle intact
  const webglFallbackView = resolveLiveAvatarPresentation({
    isServerMeeting: true,
    dcState: stateSigning,
    roster,
    fallbackStatus: "idle",
    fallbackSegment: {
      segment_id: "fallback",
      text_id: "Fallback",
      speaker_name: "Demo",
    },
    activeSequenceClipStatuses: ["ready"],
    avatarEngineFallback: true,
  })
  assert.equal(webglFallbackView.effectiveStatus, "signing")
  assert.equal(
    webglFallbackView.subtitleText,
    "Perhatikan perubahan wujud es menjadi air"
  )
  assert.match(webglFallbackView.avatarHelperText, /Tampilan 3D tidak tersedia/)

  // 3. Queue advancement predicate
  assert.equal(
    shouldAdvanceLiveQueueOnCueEvent({
      mode: "neutral",
      activeCueIndex: null,
      activeClipId: null,
      reason: "completed",
      effectiveTransitionMs: 0,
    }),
    true
  )
  assert.equal(
    shouldAdvanceLiveQueueOnCueEvent({
      mode: "active",
      activeCueIndex: 0,
      activeClipId: "bisindo_es",
      effectiveTransitionMs: 0,
    }),
    false
  )
})

test("S2-12 LiveKitRoomController tracks local camera/mic/screen tracks and resets local media on disconnect", async () => {
  const listeners = new Map()
  const localPublications = new Map()
  const localMediaHistory = []
  const fakeCamTrack = { kind: "video", sid: "LK_LOCAL_CAM" }
  const fakeScreenTrack = { kind: "video", sid: "LK_LOCAL_SCREEN" }

  const fakeRoom = {
    state: ConnectionState.Disconnected,
    remoteParticipants: new Map(),
    localParticipant: {
      identity: HOST_ID,
      trackPublications: localPublications,
      isCameraEnabled: false,
      isMicrophoneEnabled: false,
      isScreenShareEnabled: false,
      setCameraEnabled: async (enabled) => {
        fakeRoom.localParticipant.isCameraEnabled = enabled
        if (enabled) {
          localPublications.set("cam", {
            source: Track.Source.Camera,
            isMuted: false,
            track: fakeCamTrack,
          })
        } else {
          localPublications.delete("cam")
        }
        return undefined
      },
      setMicrophoneEnabled: async (enabled) => {
        fakeRoom.localParticipant.isMicrophoneEnabled = enabled
        if (enabled) {
          localPublications.set("mic", {
            source: Track.Source.Microphone,
            isMuted: false,
            track: { kind: "audio" },
          })
        } else {
          localPublications.delete("mic")
        }
        return undefined
      },
      setScreenShareEnabled: async (enabled) => {
        fakeRoom.localParticipant.isScreenShareEnabled = enabled
        if (enabled) {
          localPublications.set("screen", {
            source: Track.Source.ScreenShare,
            isMuted: false,
            track: fakeScreenTrack,
          })
        } else {
          localPublications.delete("screen")
        }
        return undefined
      },
      publishData: async () => {},
    },
    on(event, fn) {
      if (!listeners.has(event)) listeners.set(event, new Set())
      listeners.get(event).add(fn)
    },
    off(event, fn) {
      listeners.get(event)?.delete(fn)
    },
    async connect() {
      fakeRoom.state = ConnectionState.Connected
    },
    async disconnect() {
      fakeRoom.state = ConnectionState.Disconnected
    },
  }

  const controller = createLiveKitRoomController(
    {
      onLocalMediaChange: (local) => localMediaHistory.push(local),
    },
    { createRoom: () => fakeRoom }
  )

  assert.equal(
    await controller.connect({
      url: "wss://livekit.ruangsetara.biz.id",
      token: "jwt-local-test",
    }),
    true
  )
  await controller.setCameraEnabled(true)
  await controller.setMicEnabled(true)
  await controller.setScreenShareEnabled(true)

  const activeLocal = controller.getLocalMediaState()
  assert.equal(activeLocal.cameraEnabled, true)
  assert.equal(activeLocal.cameraTrack, fakeCamTrack)
  assert.equal(activeLocal.micEnabled, true)
  assert.equal(activeLocal.screenEnabled, true)
  assert.equal(activeLocal.screenTrack, fakeScreenTrack)

  await controller.disconnect()
  assert.deepEqual(
    localMediaHistory[localMediaHistory.length - 1],
    EMPTY_LOCAL_MEDIA_STATE
  )
  assert.ok(RoomEvent.LocalTrackPublished)
})
