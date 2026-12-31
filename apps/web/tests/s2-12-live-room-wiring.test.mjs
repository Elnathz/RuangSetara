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
  applyServerMediaIntentOnReconnect,
  createLiveMediaToggleSeqTracker,
  decodeLiveChatPacket,
  dispatchLiveChatMessage,
  dispatchLiveMediaToggle,
  encodeLiveChatPacket,
  evaluateSpeakerFloorResponse,
  resolveEffectiveLiveMediaState,
  resolveLiveAvatarPresentation,
  resolveMeetingMediaIntent,
  shouldAdvanceLiveQueueOnCueEvent,
  toLiveSnapshotSyncInput,
  updateMeetingMediaIntent,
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

test("S2-12 PR #50 review #1: per-meeting media intent keeps muted mic/camera off across ticket replacement and transport reconnect without publishing tracks", async () => {
  const prejoinSelection = {
    micEnabled: true,
    cameraEnabled: true,
    audioDeviceId: "mic-1",
    videoDeviceId: "cam-1",
  }

  // Initial entry for ROOM_ID inherits Pre-Join ON selection
  let intent = resolveMeetingMediaIntent(null, ROOM_ID, prejoinSelection)
  assert.equal(intent.micEnabled, true)
  assert.equal(intent.cameraEnabled, true)

  // Track published calls across Room #1 (initial ticket) and Room #2 (forced new ticket)
  const room2PublishCalls = []
  const makeFakeRoom = (publishLog) => {
    const listeners = new Map()
    const pubs = new Map()
    const room = {
      state: ConnectionState.Disconnected,
      remoteParticipants: new Map(),
      localParticipant: {
        identity: HOST_ID,
        trackPublications: pubs,
        isCameraEnabled: false,
        isMicrophoneEnabled: false,
        isScreenShareEnabled: false,
        setCameraEnabled: async (enabled, opts) => {
          publishLog.push({ kind: "camera", enabled, opts })
          room.localParticipant.isCameraEnabled = enabled
          if (enabled) {
            pubs.set("cam", {
              source: Track.Source.Camera,
              isMuted: false,
              track: { kind: "video" },
            })
          } else {
            pubs.delete("cam")
          }
          return undefined
        },
        setMicrophoneEnabled: async (enabled, opts) => {
          publishLog.push({ kind: "mic", enabled, opts })
          room.localParticipant.isMicrophoneEnabled = enabled
          if (enabled) {
            pubs.set("mic", {
              source: Track.Source.Microphone,
              isMuted: false,
              track: { kind: "audio" },
            })
          } else {
            pubs.delete("mic")
          }
          return undefined
        },
        setScreenShareEnabled: async () => undefined,
        publishData: async () => {},
      },
      on(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, new Set())
        listeners.get(ev).add(fn)
      },
      off(ev, fn) {
        listeners.get(ev)?.delete(fn)
      },
      emit(ev, ...args) {
        for (const fn of listeners.get(ev) ?? []) fn(...args)
      },
      async connect() {
        room.state = ConnectionState.Connected
      },
      async disconnect() {
        room.state = ConnectionState.Disconnected
      },
    }
    return room
  }

  const room1Calls = []
  const room1 = makeFakeRoom(room1Calls)
  let transportReconnectedCount = 0
  const ctrl1 = createLiveKitRoomController(
    {
      onReconnected: () => {
        transportReconnectedCount += 1
      },
    },
    { createRoom: () => room1 }
  )
  assert.equal(
    await ctrl1.connect({ url: "wss://lk.example.test", token: "ticket-1" }),
    true
  )
  if (intent.cameraEnabled) {
    await ctrl1.setCameraEnabled(true, intent.videoDeviceId)
  }
  if (intent.micEnabled) {
    await ctrl1.setMicEnabled(true, intent.audioDeviceId)
  }
  assert.equal(ctrl1.getLocalMediaState().cameraEnabled, true)
  assert.equal(ctrl1.getLocalMediaState().micEnabled, true)

  // User turns BOTH mic and camera OFF during the meeting
  intent = updateMeetingMediaIntent(intent, { micEnabled: false })
  await ctrl1.setMicEnabled(false)
  intent = updateMeetingMediaIntent(intent, { cameraEnabled: false })
  await ctrl1.setCameraEnabled(false)
  assert.equal(ctrl1.getLocalMediaState().micEnabled, false)
  assert.equal(ctrl1.getLocalMediaState().cameraEnabled, false)

  // Transport reconnect on the same room keeps both OFF (no publish calls)
  const callsBeforeTransportReconnect = room1Calls.length
  room1.emit(RoomEvent.Reconnecting)
  room1.emit(RoomEvent.Reconnected)
  assert.equal(transportReconnectedCount, 1)
  assert.equal(room1Calls.length, callsBeforeTransportReconnect)

  // Force ticket replacement (dispose ctrl1, connect ctrl2 with fresh ticket)
  await ctrl1.dispose()
  const room2 = makeFakeRoom(room2PublishCalls)
  const ctrl2 = createLiveKitRoomController({}, { createRoom: () => room2 })
  assert.equal(
    await ctrl2.connect({ url: "wss://lk.example.test", token: "ticket-2" }),
    true
  )
  // Even though Pre-Join localStorage still has micEnabled/cameraEnabled = true,
  // resolveMeetingMediaIntent preserves the in-room OFF intent for ROOM_ID.
  const intentAfterTicketReplace = resolveMeetingMediaIntent(
    intent,
    ROOM_ID,
    prejoinSelection
  )
  if (intentAfterTicketReplace.cameraEnabled) {
    await ctrl2.setCameraEnabled(true, intentAfterTicketReplace.videoDeviceId)
  }
  if (intentAfterTicketReplace.micEnabled) {
    await ctrl2.setMicEnabled(true, intentAfterTicketReplace.audioDeviceId)
  }
  assert.equal(room2PublishCalls.length, 0)
  assert.equal(ctrl2.getLocalMediaState().micEnabled, false)
  assert.equal(ctrl2.getLocalMediaState().cameraEnabled, false)

  // Navigating to a brand new meetingId re-initializes cleanly from Pre-Join
  const otherMeetingId = "00000000-0000-4000-8000-000000000199"
  const otherIntent = resolveMeetingMediaIntent(
    intentAfterTicketReplace,
    otherMeetingId,
    prejoinSelection
  )
  assert.equal(otherIntent.meetingId, otherMeetingId)
  assert.equal(otherIntent.micEnabled, true)
  assert.equal(otherIntent.cameraEnabled, true)
  await ctrl2.dispose()
})

test("S2-12 PR #50 review #2: HTTP 200 with accepted=false reports rejection without success aria-live announcement and triggers snapshot resync", async () => {
  const rejectedRes = await setMeetingActiveSpeaker(ROOM_ID, PARTICIPANT_ID, {
    fetchImpl: async () =>
      jsonResponse({
        data: {
          meeting_id: ROOM_ID,
          room_epoch: 2,
          active_speaker_id: HOST_ID,
          speaker_epoch: 4,
          accepted: false,
          status: "listening",
          reason: null,
        },
        request_id: "r-sp-reject",
      }),
  })
  assert.equal(rejectedRes.ok, true)
  assert.equal(rejectedRes.data.accepted, false)

  const outcome = evaluateSpeakerFloorResponse(rejectedRes, PARTICIPANT_ID)
  assert.equal(outcome.kind, "rejected")
  assert.equal(outcome.shouldSyncSnapshot, true)
  assert.ok(outcome.notice && outcome.notice.includes("ditolak"))
  assert.doesNotMatch(outcome.announcement, /diperbarui|berhasil|dicabut/i)

  const acceptedOutcome = evaluateSpeakerFloorResponse(
    {
      ok: true,
      status: 200,
      requestId: "r-sp-ok",
      data: {
        meeting_id: ROOM_ID,
        room_epoch: 2,
        active_speaker_id: PARTICIPANT_ID,
        speaker_epoch: 5,
        accepted: true,
        status: "listening",
        reason: null,
      },
    },
    PARTICIPANT_ID
  )
  assert.equal(acceptedOutcome.kind, "accepted")
  assert.equal(acceptedOutcome.notice, null)
  assert.equal(acceptedOutcome.shouldSyncSnapshot, true)
  assert.match(acceptedOutcome.announcement, /diperbarui/i)
})

test("S2-12 PR #50 review #3: server chat preserves draft and refuses fake append when offline or publishChatPacket returns false, then succeeds on retry", async () => {
  const baseParams = {
    draft: "Apakah suara saya terdengar jelas?",
    isServerMeeting: true,
    messageId: "chat-retry-1",
    senderId: HOST_ID,
    senderName: "Bu Sari",
    senderRole: "host",
    nowMs: Date.parse("2027-01-03T02:10:00.000Z"),
    sentAtLabel: "09.10",
  }

  // 1. Offline: preserves draft and offers retry
  const offlineOutcome = await dispatchLiveChatMessage({
    ...baseParams,
    isConnected: false,
    publishPacket: undefined,
  })
  assert.equal(offlineOutcome.ok, false)
  assert.equal(offlineOutcome.retryable, true)
  assert.equal(offlineOutcome.preservedDraft, baseParams.draft)

  // 2. publishPacket returns false: preserves draft and offers retry
  const failedPublishOutcome = await dispatchLiveChatMessage({
    ...baseParams,
    isConnected: true,
    publishPacket: async () => false,
  })
  assert.equal(failedPublishOutcome.ok, false)
  assert.equal(failedPublishOutcome.retryable, true)
  assert.equal(failedPublishOutcome.preservedDraft, baseParams.draft)

  // 3. Retry succeeds: returns verified message & published bytes decode cleanly
  let publishedBytes = null
  const retryOutcome = await dispatchLiveChatMessage({
    ...baseParams,
    isConnected: true,
    publishPacket: async (bytes) => {
      publishedBytes = bytes
      return true
    },
  })
  assert.equal(retryOutcome.ok, true)
  assert.equal(retryOutcome.message.text, baseParams.draft)
  assert.ok(publishedBytes instanceof Uint8Array)
  const decoded = decodeLiveChatPacket({
    payload: publishedBytes,
    publisherIdentity: HOST_ID,
    roster: [{ id: HOST_ID, display_name: "Bu Sari", role: "host" }],
    botIdentity: BOT_ID,
  })
  assert.equal(decoded?.text, baseParams.draft)
})

test("S2-12 PR #50 review #4: initial LiveKit connect failure transitions status away from connected with actionable error", async () => {
  const statusHistory = []
  const controller = createLiveKitRoomController(
    {
      onConnectionStatusChange: (status, err) =>
        statusHistory.push({ status, err }),
    },
    {
      createRoom: () => ({
        state: ConnectionState.Disconnected,
        remoteParticipants: new Map(),
        localParticipant: {
          identity: HOST_ID,
          setCameraEnabled: async () => undefined,
          setMicrophoneEnabled: async () => undefined,
          setScreenShareEnabled: async () => undefined,
          publishData: async () => {},
        },
        on() {},
        off() {},
        async connect() {
          throw new Error("LiveKit handshake refused")
        },
        async disconnect() {},
      }),
    }
  )

  const ok = await controller.connect({
    url: "wss://lk.example.test",
    token: "bad-ticket",
  })
  assert.equal(ok, false)
  const last = statusHistory[statusHistory.length - 1]
  assert.equal(last.status, "error")
  assert.match(last.err ?? "", /handshake refused/i)
  await controller.dispose()
})

test("S2-12 PR #50 review #5: clicking mic/camera/screen during server reconnect never opens local getUserMedia and reconciles published LiveKit tracks on reconnect", async () => {
  let getUserMediaCalls = 0
  let getDisplayMediaCalls = 0
  const openedLocalTracks = []

  const previewMedia = {
    micEnabled: false,
    cameraEnabled: false,
    screenActive: false,
    toggleMic: async () => {
      getUserMediaCalls += 1
      openedLocalTracks.push({ kind: "audio", active: true })
      previewMedia.micEnabled = !previewMedia.micEnabled
    },
    toggleCamera: async () => {
      getUserMediaCalls += 1
      openedLocalTracks.push({ kind: "video", active: true })
      previewMedia.cameraEnabled = !previewMedia.cameraEnabled
    },
    toggleScreenShare: async () => {
      getDisplayMediaCalls += 1
      openedLocalTracks.push({ kind: "screen", active: true })
      previewMedia.screenActive = !previewMedia.screenActive
    },
  }

  const listeners = new Map()
  const pubs = new Map()
  const livekitCalls = []
  let livekitStatus = "disconnected"
  let localLiveKitMedia = EMPTY_LOCAL_MEDIA_STATE

  const fakeRoom = {
    state: ConnectionState.Disconnected,
    remoteParticipants: new Map(),
    localParticipant: {
      identity: HOST_ID,
      trackPublications: pubs,
      isCameraEnabled: false,
      isMicrophoneEnabled: false,
      isScreenShareEnabled: false,
      setCameraEnabled: async (enabled, opts) => {
        livekitCalls.push({ kind: "camera", enabled, opts })
        fakeRoom.localParticipant.isCameraEnabled = enabled
        if (enabled) {
          pubs.set("cam", {
            source: Track.Source.Camera,
            isMuted: false,
            track: { kind: "video", sid: "LK_CAM" },
          })
        } else {
          pubs.delete("cam")
        }
        return undefined
      },
      setMicrophoneEnabled: async (enabled, opts) => {
        livekitCalls.push({ kind: "mic", enabled, opts })
        fakeRoom.localParticipant.isMicrophoneEnabled = enabled
        if (enabled) {
          pubs.set("mic", {
            source: Track.Source.Microphone,
            isMuted: false,
            track: { kind: "audio", sid: "LK_MIC" },
          })
        } else {
          pubs.delete("mic")
        }
        return undefined
      },
      setScreenShareEnabled: async () => undefined,
      publishData: async () => {},
    },
    on(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, new Set())
      listeners.get(ev).add(fn)
    },
    off(ev, fn) {
      listeners.get(ev)?.delete(fn)
    },
    emit(ev, ...args) {
      for (const fn of listeners.get(ev) ?? []) fn(...args)
    },
    async connect() {
      fakeRoom.state = ConnectionState.Connected
    },
    async disconnect() {
      fakeRoom.state = ConnectionState.Disconnected
    },
  }

  let intent = resolveMeetingMediaIntent(null, ROOM_ID, {
    micEnabled: true,
    cameraEnabled: true,
    audioDeviceId: "mic-1",
    videoDeviceId: "cam-1",
  })
  const seqTracker = createLiveMediaToggleSeqTracker()
  const getIntent = () => intent
  const commitIntentPatch = (patch) => {
    intent = updateMeetingMediaIntent(intent, patch)
    return intent
  }

  let reconnectApplyPromise = Promise.resolve({
    cameraApplied: false,
    micApplied: false,
  })

  const controller = createLiveKitRoomController(
    {
      onConnectionStatusChange: (status) => {
        livekitStatus = status
      },
      onLocalMediaChange: (local) => {
        localLiveKitMedia = local
      },
      onReconnected: () => {
        reconnectApplyPromise = applyServerMediaIntentOnReconnect({
          controller,
          getIntent,
          seqTracker,
          isControllerActive: () => true,
        })
      },
    },
    { createRoom: () => fakeRoom }
  )

  assert.equal(
    await controller.connect({ url: "wss://lk.example.test", token: "jwt-1" }),
    true
  )
  await controller.setCameraEnabled(true, intent.videoDeviceId)
  await controller.setMicEnabled(true, intent.audioDeviceId)
  assert.equal(livekitStatus, "connected")
  assert.equal(pubs.size, 2)

  // Drop transport into reconnecting
  fakeRoom.state = ConnectionState.Reconnecting
  fakeRoom.emit(RoomEvent.Reconnecting)
  assert.equal(livekitStatus, "reconnecting")

  // UI must still reflect server intent (ON, ON), NOT reset preview state (OFF, OFF)
  const whileReconnecting = resolveEffectiveLiveMediaState({
    isServerMeeting: true,
    livekitStatus,
    localLiveKitMedia,
    serverMediaIntent: intent,
    previewMedia,
  })
  assert.equal(whileReconnecting.micEnabled, true)
  assert.equal(whileReconnecting.cameraEnabled, true)
  assert.equal(whileReconnecting.screenShareDisabled, true)

  // Click Mic OFF, Camera OFF, and Screen Share while reconnecting
  const micOffOutcome = await dispatchLiveMediaToggle({
    kind: "mic",
    isServerMeeting: true,
    livekitStatus,
    currentEnabled: whileReconnecting.micEnabled,
    deviceId: intent.audioDeviceId,
    getIntent,
    commitIntentPatch,
    seqTracker,
    liveKitController: controller,
    previewMedia,
  })
  assert.equal(micOffOutcome.route, "queued_for_reconnect")

  const camOffOutcome = await dispatchLiveMediaToggle({
    kind: "camera",
    isServerMeeting: true,
    livekitStatus,
    currentEnabled: whileReconnecting.cameraEnabled,
    deviceId: intent.videoDeviceId,
    getIntent,
    commitIntentPatch,
    seqTracker,
    liveKitController: controller,
    previewMedia,
  })
  assert.equal(camOffOutcome.route, "queued_for_reconnect")

  const screenOutcome = await dispatchLiveMediaToggle({
    kind: "screen",
    isServerMeeting: true,
    livekitStatus,
    currentEnabled: false,
    getIntent,
    commitIntentPatch,
    seqTracker,
    liveKitController: controller,
    previewMedia,
  })
  assert.equal(screenOutcome.route, "blocked_reconnecting")

  // Zero local preview getUserMedia / getDisplayMedia calls or leaked local tracks
  assert.equal(getUserMediaCalls, 0)
  assert.equal(getDisplayMediaCalls, 0)
  assert.equal(openedLocalTracks.length, 0)

  const queuedView = resolveEffectiveLiveMediaState({
    isServerMeeting: true,
    livekitStatus,
    localLiveKitMedia,
    serverMediaIntent: intent,
    previewMedia,
  })
  assert.equal(queuedView.micEnabled, false)
  assert.equal(queuedView.cameraEnabled, false)

  // Reconnect completes: queued OFF intent is applied to LiveKit publications
  fakeRoom.state = ConnectionState.Connected
  fakeRoom.emit(RoomEvent.Reconnected)
  await reconnectApplyPromise

  assert.equal(livekitStatus, "connected")
  assert.equal(getUserMediaCalls, 0)
  assert.equal(openedLocalTracks.length, 0)
  assert.equal(controller.getLocalMediaState().micEnabled, false)
  assert.equal(controller.getLocalMediaState().cameraEnabled, false)
  assert.equal(pubs.size, 0)

  // Second reconnect cycle: toggle Mic ON & Camera ON while reconnecting -> published after reconnect
  fakeRoom.state = ConnectionState.Reconnecting
  fakeRoom.emit(RoomEvent.Reconnecting)

  await dispatchLiveMediaToggle({
    kind: "mic",
    isServerMeeting: true,
    livekitStatus,
    currentEnabled: false,
    deviceId: "mic-1",
    getIntent,
    commitIntentPatch,
    seqTracker,
    liveKitController: controller,
    previewMedia,
  })

  await dispatchLiveMediaToggle({
    kind: "camera",
    isServerMeeting: true,
    livekitStatus,
    currentEnabled: false,
    deviceId: "cam-1",
    getIntent,
    commitIntentPatch,
    seqTracker,
    liveKitController: controller,
    previewMedia,
  })

  assert.equal(getUserMediaCalls, 0)
  assert.equal(openedLocalTracks.length, 0)

  fakeRoom.state = ConnectionState.Connected
  fakeRoom.emit(RoomEvent.Reconnected)
  await reconnectApplyPromise

  assert.equal(getUserMediaCalls, 0)
  assert.equal(controller.getLocalMediaState().micEnabled, true)
  assert.equal(controller.getLocalMediaState().cameraEnabled, true)
  assert.equal(pubs.size, 2)
  await controller.dispose()
})

test("S2-12 PR #50 review #6: overlapping camera/mic toggles and late same-device responses merge per-device patches only and never re-enable muted mic on reconnect", async () => {
  const createDeferred = () => {
    let resolvePromise
    const promise = new Promise((res) => {
      resolvePromise = res
    })
    return { promise, resolve: resolvePromise }
  }

  const listeners = new Map()
  const pubs = new Map()
  const micSpyCalls = []
  let pendingCameraOff = null
  let pendingMicOn = null

  const fakeRoom = {
    state: ConnectionState.Disconnected,
    remoteParticipants: new Map(),
    localParticipant: {
      identity: HOST_ID,
      trackPublications: pubs,
      isCameraEnabled: false,
      isMicrophoneEnabled: false,
      isScreenShareEnabled: false,
      setCameraEnabled: async (enabled) => {
        if (!enabled && pendingCameraOff) {
          await pendingCameraOff.promise
        }
        fakeRoom.localParticipant.isCameraEnabled = enabled
        if (enabled) {
          pubs.set("cam", {
            source: Track.Source.Camera,
            isMuted: false,
            track: { kind: "video", sid: "LK_CAM" },
          })
        } else {
          pubs.delete("cam")
        }
        return undefined
      },
      setMicrophoneEnabled: async (enabled) => {
        micSpyCalls.push(enabled)
        if (enabled && pendingMicOn) {
          const gate = pendingMicOn
          pendingMicOn = null
          await gate.promise
        }
        fakeRoom.localParticipant.isMicrophoneEnabled = enabled
        if (enabled) {
          pubs.set("mic", {
            source: Track.Source.Microphone,
            isMuted: false,
            track: { kind: "audio", sid: "LK_MIC" },
          })
        } else {
          pubs.delete("mic")
        }
        return undefined
      },
      setScreenShareEnabled: async () => undefined,
      publishData: async () => {},
    },
    on(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, new Set())
      listeners.get(ev).add(fn)
    },
    off(ev, fn) {
      listeners.get(ev)?.delete(fn)
    },
    emit(ev, ...args) {
      for (const fn of listeners.get(ev) ?? []) fn(...args)
    },
    async connect() {
      fakeRoom.state = ConnectionState.Connected
    },
    async disconnect() {
      fakeRoom.state = ConnectionState.Disconnected
    },
  }

  let livekitStatus = "disconnected"
  let intent = resolveMeetingMediaIntent(null, ROOM_ID, {
    micEnabled: true,
    cameraEnabled: true,
    audioDeviceId: "mic-1",
    videoDeviceId: "cam-1",
  })
  const seqTracker = createLiveMediaToggleSeqTracker()
  const getIntent = () => intent
  const commitIntentPatch = (patch) => {
    intent = updateMeetingMediaIntent(intent, patch)
    return intent
  }

  const previewMedia = {
    toggleMic: async () => {
      throw new Error("preview toggleMic must never be called")
    },
    toggleCamera: async () => {
      throw new Error("preview toggleCamera must never be called")
    },
    toggleScreenShare: async () => {
      throw new Error("preview toggleScreenShare must never be called")
    },
  }

  let reconnectApplyPromise = Promise.resolve({
    cameraApplied: false,
    micApplied: false,
  })

  const controller = createLiveKitRoomController(
    {
      onConnectionStatusChange: (status) => {
        livekitStatus = status
      },
      onReconnected: () => {
        reconnectApplyPromise = applyServerMediaIntentOnReconnect({
          controller,
          getIntent,
          seqTracker,
          isControllerActive: () => true,
        })
      },
    },
    { createRoom: () => fakeRoom }
  )

  // Start with BOTH mic and camera active
  assert.equal(
    await controller.connect({ url: "wss://lk.example.test", token: "jwt-r6" }),
    true
  )
  await controller.setCameraEnabled(true, "cam-1")
  await controller.setMicEnabled(true, "mic-1")
  assert.equal(pubs.size, 2)
  micSpyCalls.length = 0

  // 1) Start delayed setCameraEnabled(false) while mic is still true
  pendingCameraOff = createDeferred()
  const cameraOffPromise = dispatchLiveMediaToggle({
    kind: "camera",
    isServerMeeting: true,
    livekitStatus,
    currentEnabled: true,
    deviceId: "cam-1",
    getIntent,
    commitIntentPatch,
    seqTracker,
    liveKitController: controller,
    previewMedia,
  })

  // 2) While camera OFF is pending, complete setMicEnabled(false) first
  const micOffOutcome = await dispatchLiveMediaToggle({
    kind: "mic",
    isServerMeeting: true,
    livekitStatus,
    currentEnabled: true,
    deviceId: "mic-1",
    getIntent,
    commitIntentPatch,
    seqTracker,
    liveKitController: controller,
    previewMedia,
  })
  assert.equal(micOffOutcome.ok, true)
  assert.equal(getIntent().micEnabled, false)
  assert.equal(getIntent().cameraEnabled, false)

  // 3) Resolve delayed camera OFF promise: must NOT revert micEnabled back to true
  pendingCameraOff.resolve()
  const cameraOffOutcome = await cameraOffPromise
  assert.equal(cameraOffOutcome.ok, true)
  assert.equal(cameraOffOutcome.stale, false)
  assert.equal(getIntent().cameraEnabled, false)
  assert.equal(getIntent().micEnabled, false)

  // 4) Reconnect: spy verifies setMicEnabled(true) is NEVER called
  const micCallsBeforeReconnect = micSpyCalls.length
  fakeRoom.state = ConnectionState.Reconnecting
  fakeRoom.emit(RoomEvent.Reconnecting)
  fakeRoom.state = ConnectionState.Connected
  fakeRoom.emit(RoomEvent.Reconnected)
  await reconnectApplyPromise

  assert.equal(micSpyCalls.length, micCallsBeforeReconnect)
  assert.deepEqual(micSpyCalls, [false])
  assert.equal(controller.getLocalMediaState().micEnabled, false)
  assert.equal(controller.getLocalMediaState().cameraEnabled, false)
  assert.equal(pubs.size, 0)

  // 5) Late same-device response: start slow Mic ON (seq=1), then fast Mic OFF (seq=2)
  const micOnGate = createDeferred()
  pendingMicOn = micOnGate
  const slowMicOnPromise = dispatchLiveMediaToggle({
    kind: "mic",
    isServerMeeting: true,
    livekitStatus,
    currentEnabled: false,
    deviceId: "mic-1",
    getIntent,
    commitIntentPatch,
    seqTracker,
    liveKitController: controller,
    previewMedia,
  })

  const fastMicOffOutcome = await dispatchLiveMediaToggle({
    kind: "mic",
    isServerMeeting: true,
    livekitStatus,
    currentEnabled: true,
    deviceId: "mic-1",
    getIntent,
    commitIntentPatch,
    seqTracker,
    liveKitController: controller,
    previewMedia,
  })
  assert.equal(fastMicOffOutcome.stale, false)
  assert.equal(getIntent().micEnabled, false)

  // Resolve slow Mic ON LATE -> marked stale, intent stays false, LiveKit reconciled back to false
  micOnGate.resolve()
  const slowMicOnOutcome = await slowMicOnPromise
  assert.equal(slowMicOnOutcome.stale, true)
  assert.equal(slowMicOnOutcome.intentPatch, null)
  assert.equal(getIntent().micEnabled, false)
  assert.equal(controller.getLocalMediaState().micEnabled, false)
  assert.equal(pubs.size, 0)

  // Reconnect again -> mic stays OFF and setMicEnabled(true) is never called
  const micCallsBeforeSecondReconnect = micSpyCalls.length
  fakeRoom.state = ConnectionState.Reconnecting
  fakeRoom.emit(RoomEvent.Reconnecting)
  fakeRoom.state = ConnectionState.Connected
  fakeRoom.emit(RoomEvent.Reconnected)
  await reconnectApplyPromise

  assert.equal(micSpyCalls.length, micCallsBeforeSecondReconnect)
  assert.equal(controller.getLocalMediaState().micEnabled, false)
  assert.equal(pubs.size, 0)
  await controller.dispose()
})

test("S2-12 PR #50 review #7: delayed camera publish during reconnect re-checks live intent, per-device sequence, and active controller so mic is never published a third time", async () => {
  const createDeferred = () => {
    let resolvePromise
    const promise = new Promise((res) => {
      resolvePromise = res
    })
    return { promise, resolve: resolvePromise }
  }

  const listeners = new Map()
  const pubs = new Map()
  const micSpyCalls = []
  let pendingCameraOn = null
  let controllerActive = true

  const fakeRoom = {
    state: ConnectionState.Disconnected,
    remoteParticipants: new Map(),
    localParticipant: {
      identity: HOST_ID,
      trackPublications: pubs,
      isCameraEnabled: false,
      isMicrophoneEnabled: false,
      isScreenShareEnabled: false,
      setCameraEnabled: async (enabled) => {
        if (enabled && pendingCameraOn) {
          const gate = pendingCameraOn
          pendingCameraOn = null
          await gate.promise
        }
        fakeRoom.localParticipant.isCameraEnabled = enabled
        if (enabled) {
          pubs.set("cam", {
            source: Track.Source.Camera,
            isMuted: false,
            track: { kind: "video", sid: "LK_CAM_RECON" },
          })
        } else {
          pubs.delete("cam")
        }
        return undefined
      },
      setMicrophoneEnabled: async (enabled) => {
        micSpyCalls.push(enabled)
        fakeRoom.localParticipant.isMicrophoneEnabled = enabled
        if (enabled) {
          pubs.set("mic", {
            source: Track.Source.Microphone,
            isMuted: false,
            track: { kind: "audio", sid: "LK_MIC_RECON" },
          })
        } else {
          pubs.delete("mic")
        }
        return undefined
      },
      setScreenShareEnabled: async () => undefined,
      publishData: async () => {},
    },
    on(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, new Set())
      listeners.get(ev).add(fn)
    },
    off(ev, fn) {
      listeners.get(ev)?.delete(fn)
    },
    emit(ev, ...args) {
      for (const fn of listeners.get(ev) ?? []) fn(...args)
    },
    async connect() {
      fakeRoom.state = ConnectionState.Connected
    },
    async disconnect() {
      fakeRoom.state = ConnectionState.Disconnected
    },
  }

  let livekitStatus = "disconnected"
  // Both camera & mic intent are ON, while LiveKit tracks start OFF
  let intent = resolveMeetingMediaIntent(null, ROOM_ID, {
    micEnabled: true,
    cameraEnabled: true,
    audioDeviceId: "mic-1",
    videoDeviceId: "cam-1",
  })
  const seqTracker = createLiveMediaToggleSeqTracker()
  const getIntent = () => intent
  const commitIntentPatch = (patch) => {
    intent = updateMeetingMediaIntent(intent, patch)
    return intent
  }

  const previewMedia = {
    toggleMic: async () => {
      throw new Error("preview toggleMic must never be called")
    },
    toggleCamera: async () => {
      throw new Error("preview toggleCamera must never be called")
    },
    toggleScreenShare: async () => {
      throw new Error("preview toggleScreenShare must never be called")
    },
  }

  let reconnectApplyPromise = Promise.resolve({
    cameraApplied: false,
    micApplied: false,
  })

  const controller = createLiveKitRoomController(
    {
      onConnectionStatusChange: (status) => {
        livekitStatus = status
      },
      onReconnected: () => {
        reconnectApplyPromise = applyServerMediaIntentOnReconnect({
          controller,
          getIntent,
          seqTracker,
          isControllerActive: () => controllerActive,
        })
      },
    },
    { createRoom: () => fakeRoom }
  )

  assert.equal(
    await controller.connect({ url: "wss://lk.example.test", token: "jwt-r7" }),
    true
  )
  assert.equal(controller.getLocalMediaState().cameraEnabled, false)
  assert.equal(controller.getLocalMediaState().micEnabled, false)

  // Reconnect with delayed setCameraEnabled(true)
  const cameraOnGate = createDeferred()
  pendingCameraOn = cameraOnGate
  fakeRoom.state = ConnectionState.Reconnecting
  fakeRoom.emit(RoomEvent.Reconnecting)
  fakeRoom.state = ConnectionState.Connected
  fakeRoom.emit(RoomEvent.Reconnected)

  // While setCameraEnabled(true) is paused inside reconnect reconciliation,
  // user explicitly turns mic ON then OFF via dispatchLiveMediaToggle.
  await dispatchLiveMediaToggle({
    kind: "mic",
    isServerMeeting: true,
    livekitStatus,
    currentEnabled: false,
    deviceId: "mic-1",
    getIntent,
    commitIntentPatch,
    seqTracker,
    liveKitController: controller,
    previewMedia,
  })
  await dispatchLiveMediaToggle({
    kind: "mic",
    isServerMeeting: true,
    livekitStatus,
    currentEnabled: true,
    deviceId: "mic-1",
    getIntent,
    commitIntentPatch,
    seqTracker,
    liveKitController: controller,
    previewMedia,
  })

  assert.equal(getIntent().micEnabled, false)
  assert.equal(controller.getLocalMediaState().micEnabled, false)

  // Finish delayed camera promise: must NOT invoke a 3rd setMicEnabled(true)
  cameraOnGate.resolve()
  const reconResult = await reconnectApplyPromise

  assert.equal(reconResult.cameraApplied, true)
  assert.equal(reconResult.micApplied, false)
  assert.deepEqual(micSpyCalls, [true, false])
  assert.equal(getIntent().micEnabled, false)
  assert.equal(controller.getLocalMediaState().micEnabled, false)
  assert.equal(pubs.has("mic"), false)
  assert.equal(controller.getLocalMediaState().cameraEnabled, true)
  assert.equal(pubs.has("cam"), true)

  // Second check: if controller becomes inactive while awaiting camera, mic step is aborted
  await controller.setCameraEnabled(false)
  intent = updateMeetingMediaIntent(intent, {
    cameraEnabled: true,
    micEnabled: true,
  })
  const cameraGate2 = createDeferred()
  pendingCameraOn = cameraGate2
  const micCallsBeforeInactive = micSpyCalls.length

  const inactivePromise = applyServerMediaIntentOnReconnect({
    controller,
    getIntent,
    seqTracker,
    isControllerActive: () => controllerActive,
  })
  controllerActive = false
  cameraGate2.resolve()
  const inactiveResult = await inactivePromise

  assert.equal(inactiveResult.cameraApplied, false)
  assert.equal(inactiveResult.micApplied, false)
  assert.equal(micSpyCalls.length, micCallsBeforeInactive)
  await controller.dispose()
})
