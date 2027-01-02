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

const {
  JOIN_TICKET_MAX_REUSE_SECONDS,
  isJoinTicketExpired,
  loadMeetingJoinTicket,
  saveMeetingJoinTicket,
} = await import("../features/live/meetings-api.ts")
const {
  DEFAULT_SEAT_RECOVERY_COOLDOWN_MS,
  createLiveSeatRecoveryController,
  createSnapshotPollCoordinator,
  mergeServerRosterWithHands,
  resolveParticipantsPanelViewState,
  resolveSnapshotPollOutcome,
} = await import("../features/live/room-controls-helpers.ts")
const {
  decodeLiveChatPacket,
  encodeLiveChatPacket,
  reconcileChatMessageSenders,
  resolveLiveAvatarPresentation,
} = await import("../features/live/live-room-bridge-helpers.ts")
const { createLiveDataChannelSession } = await import(
  "../features/live/live-datachannel.ts"
)

const MEETING_ID = "00000000-0000-4000-8000-000000000101"
const HOST_ID = "00000000-0000-4000-8000-000000000301"
const IQBAL_ID = "00000000-0000-4000-8000-000000000302"
const FARROS_ID = "00000000-0000-4000-8000-000000000303"
const BOT_ID = `rs-bot-${MEETING_ID}`

function makeSnapshotSuccess(participants) {
  return {
    ok: true,
    status: 200,
    requestId: "r-ok",
    data: {
      room_id: MEETING_ID,
      context_id: "ipa_wujud",
      bot_identity: null,
      server_now: "2027-01-02T08:00:00Z",
      room_epoch: 1,
      speaker_epoch: 0,
      last_seq: null,
      active_speaker_id: null,
      status: "disrupted",
      reason: "bot_error",
      participants,
      raised_hands: [],
      recent_segments: [],
      repeat: { my_pending: null, host_queue: [] },
    },
  }
}

function makeForbiddenSeatResult() {
  return {
    ok: false,
    status: 403,
    code: "FORBIDDEN",
    message: "Anda tidak sedang berada di dalam sesi pertemuan aktif.",
    retryable: false,
    requestId: "r-403",
  }
}

test("join ticket expiry enforces 45s reuse cap, respects shorter JWT TTL buffer, and evicts stale sessionStorage entries", () => {
  const issuedAt = 1_700_000_000_000

  assert.equal(JOIN_TICKET_MAX_REUSE_SECONDS, 45)
  assert.equal(
    isJoinTicketExpired(
      { issued_at_ms: issuedAt, expires_in_s: 120 },
      issuedAt + 44_999
    ),
    false
  )
  assert.equal(
    isJoinTicketExpired(
      { issued_at_ms: issuedAt, expires_in_s: 120 },
      issuedAt + 45_000
    ),
    true
  )
  // Shorter JWT TTL (30s) expires at 30 - 15 = 15s
  assert.equal(
    isJoinTicketExpired(
      { issued_at_ms: issuedAt, expires_in_s: 30 },
      issuedAt + 14_999
    ),
    false
  )
  assert.equal(
    isJoinTicketExpired(
      { issued_at_ms: issuedAt, expires_in_s: 30 },
      issuedAt + 15_000
    ),
    true
  )
  // Legacy un-timestamped entry is treated as expired
  assert.equal(isJoinTicketExpired({ expires_in_s: 120 }, issuedAt), true)

  // Verify loadMeetingJoinTicket evicts expired entries from sessionStorage
  const store = new Map()
  const prevWindow = globalThis.window
  globalThis.window = {
    sessionStorage: {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => {
        store.set(k, String(v))
      },
      removeItem: (k) => {
        store.delete(k)
      },
    },
  }
  try {
    saveMeetingJoinTicket({
      meeting_id: MEETING_ID,
      status: "active",
      context_id: "ipa_wujud",
      room_epoch: 1,
      livekit_url: "wss://livekit.example.invalid",
      token: "jwt-fresh",
      identity: IQBAL_ID,
      role: "participant",
      expires_in_s: 120,
      code: "QMBPFMZ4",
      title: "QA Staging",
      issued_at_ms: issuedAt,
    })

    const fresh = loadMeetingJoinTicket(MEETING_ID, issuedAt + 10_000)
    assert.equal(fresh?.token, "jwt-fresh")

    const expired = loadMeetingJoinTicket(MEETING_ID, issuedAt + 46_000)
    assert.equal(expired, null)
    assert.equal(store.size, 0)
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window
    } else {
      globalThis.window = prevWindow
    }
  }
})

test("snapshot coordinator automatically recovers expired DB seat on 403 FORBIDDEN without flashing notice, prevents infinite loops, and allows manual refresh override", async () => {
  assert.equal(
    resolveSnapshotPollOutcome(makeForbiddenSeatResult()).action,
    "rejoin_seat"
  )

  // 1. Happy path: 403 FORBIDDEN -> onRecoverSeat returns "recovered" -> immediate re-fetch returns 200 OK
  {
    let fetchCalls = 0
    let recoverCalls = 0
    const applied = []
    const notices = []
    let nowMs = 100_000
    const timers = new Set()
    let nextTimerId = 1

    const coordinator = createSnapshotPollCoordinator({
      baseIntervalMs: 4000,
      now: () => nowMs,
      fetcher: async () => {
        fetchCalls += 1
        if (fetchCalls === 1) return makeForbiddenSeatResult()
        return makeSnapshotSuccess([
          { id: IQBAL_ID, display_name: "Muhammad Iqbal", role: "participant" },
          { id: FARROS_ID, display_name: "Farros", role: "participant" },
        ])
      },
      onRecoverSeat: async () => {
        recoverCalls += 1
        return "recovered"
      },
      onApply: (snap) => applied.push(snap.participants.length),
      onNotice: (msg) => notices.push(msg),
      onTerminal: () => {
        assert.fail("should not trigger terminal on successful recovery")
      },
      setTimer: () => {
        const id = nextTimerId++
        timers.add(id)
        return id
      },
      clearTimer: (id) => timers.delete(id),
    })

    const step = await coordinator.runPoll()
    assert.equal(step.kind, "applied")
    assert.equal(fetchCalls, 2)
    assert.equal(recoverCalls, 1)
    assert.deepEqual(applied, [2])
    assert.deepEqual(notices, [])
    assert.equal(timers.size, 1)
    coordinator.dispose()
  }

  // 2. Anti-loop & cooldown: persistent 403 stops after 1 recovery per cycle, respects cooldown on poll, bypasses cooldown on manual refresh
  {
    let recoverCalls = 0
    const notices = []
    let nowMs = 200_000

    const coordinator = createSnapshotPollCoordinator({
      baseIntervalMs: 4000,
      seatRecoveryCooldownMs: DEFAULT_SEAT_RECOVERY_COOLDOWN_MS,
      now: () => nowMs,
      fetcher: async () => makeForbiddenSeatResult(),
      onRecoverSeat: async () => {
        recoverCalls += 1
        return "recovered"
      },
      onApply: () => {},
      onNotice: (msg) => notices.push(msg),
      onTerminal: () => {},
      setTimer: () => 1,
      clearTimer: () => {},
    })

    const first = await coordinator.runPoll()
    assert.equal(first.kind, "retry")
    assert.equal(recoverCalls, 1)
    assert.equal(notices.length, 1)

    // Next automatic poll 5s later (inside 25s cooldown) must NOT spam onRecoverSeat
    nowMs += 5_000
    const second = await coordinator.runPoll()
    assert.equal(second.kind, "retry")
    assert.equal(recoverCalls, 1)

    // Automatic sync triggers (e.g. onReconnected / needsSnapshotResync) must ALSO respect 25s cooldown
    nowMs += 5_000
    const autoSync = await coordinator.runSyncRefresh()
    assert.equal(autoSync.kind, "retry")
    assert.equal(recoverCalls, 1)

    // Manual refresh ("Muat ulang" click) bypasses cooldown and retries recovery once
    const manual = await coordinator.runManualRefresh()
    assert.equal(manual.kind, "retry")
    assert.equal(recoverCalls, 2)
    coordinator.dispose()
  }

  // 3. Terminal recovery (e.g. POST /join returns ROOM_EJECTED or ROOM_NOT_ACTIVE) stops polling cleanly
  {
    const timers = new Set()
    let nextTimerId = 1
    const coordinator = createSnapshotPollCoordinator({
      baseIntervalMs: 4000,
      fetcher: async () => makeForbiddenSeatResult(),
      onRecoverSeat: async () => "terminal",
      onApply: () => {},
      onNotice: () => {},
      onTerminal: () => {},
      setTimer: () => {
        const id = nextTimerId++
        timers.add(id)
        return id
      },
      clearTimer: (id) => timers.delete(id),
    })

    const res = await coordinator.runPoll()
    assert.equal(res.kind, "terminal")
    assert.equal(coordinator.isStopped(), true)
    assert.equal(timers.size, 0)
  }
})

test("decodeLiveChatPacket and reconcileChatMessageSenders fall back to verified LiveKit participant name while keeping host role strictly server-authoritative", () => {
  const encoded = encodeLiveChatPacket({
    id: "chat-farros-1",
    text: "Halo semua!",
    sentAtIso: "2027-01-02T08:05:00.000Z",
  })
  assert.ok(encoded)

  // Snapshot roster only has Iqbal, but LiveKit remoteParticipants already has Farros
  const staleRoster = [
    { id: IQBAL_ID, display_name: "Muhammad Iqbal Junialdi", role: "participant" },
  ]
  const liveRemotes = [
    { identity: FARROS_ID, name: "Farros Rifantiarno Ramadhani" },
  ]

  const decoded = decodeLiveChatPacket({
    payload: encoded,
    publisherIdentity: FARROS_ID,
    roster: staleRoster,
    remoteParticipants: liveRemotes,
    botIdentity: null,
  })
  assert.ok(decoded)
  assert.equal(decoded.senderName, "Farros Rifantiarno Ramadhani")
  assert.equal(decoded.senderRole, "participant")

  // Never show raw UUID if LiveKit participant name fell back to identity
  const uuidNameDecoded = decodeLiveChatPacket({
    payload: encoded,
    publisherIdentity: FARROS_ID,
    roster: [],
    remoteParticipants: [{ identity: FARROS_ID, name: FARROS_ID }],
  })
  assert.equal(uuidNameDecoded?.senderName, "Peserta")

  // Reject rs-bot-* prefix even before botIdentity arrives in snapshot
  assert.equal(
    decodeLiveChatPacket({
      payload: encoded,
      publisherIdentity: BOT_ID,
      roster: [],
      remoteParticipants: [{ identity: BOT_ID, name: "AI Bot" }],
      botIdentity: null,
    }),
    null
  )

  // Reconcile existing "Peserta" chat messages once LiveKit remote or server roster arrives
  const initialMessages = [
    {
      id: "chat-early",
      senderId: FARROS_ID,
      senderName: "Peserta",
      senderRole: "participant",
      text: "Tes dulu",
      sentAtLabel: "15.10",
    },
  ]
  const afterLiveKit = reconcileChatMessageSenders(
    initialMessages,
    staleRoster,
    liveRemotes
  )
  assert.equal(afterLiveKit[0].senderName, "Farros Rifantiarno Ramadhani")
  assert.equal(afterLiveKit[0].senderRole, "participant")

  // Unchanged reconciliation preserves array reference
  assert.equal(
    reconcileChatMessageSenders(afterLiveKit, staleRoster, liveRemotes),
    afterLiveKit
  )

  // Once authoritative server roster arrives with host role, role is upgraded cleanly
  const afterRoster = reconcileChatMessageSenders(
    afterLiveKit,
    [
      ...staleRoster,
      { id: FARROS_ID, display_name: "Farros R.", role: "host" },
    ],
    liveRemotes
  )
  assert.equal(afterRoster[0].senderName, "Farros R.")
  assert.equal(afterRoster[0].senderRole, "host")
})

test("mergeServerRosterWithHands includes connected human LiveKit participants when snapshot roster lags while excluding bots and preserving authoritative server roles", () => {
  // Server roster lags (only Iqbal), while LiveKit has Farros + AI bot
  const merged = mergeServerRosterWithHands({
    participants: [
      { id: IQBAL_ID, display_name: "Muhammad Iqbal Junialdi", role: "participant" },
    ],
    raisedHands: [],
    selfUserId: IQBAL_ID,
    activeSpeakerId: FARROS_ID,
    selfMicEnabled: true,
    selfCameraEnabled: false,
    remoteMediaParticipants: [
      {
        identity: FARROS_ID,
        name: "Farros Rifantiarno Ramadhani",
        cameraMuted: false,
        micMuted: false,
      },
      {
        identity: BOT_ID,
        name: "RuangSetara Bot",
        cameraMuted: true,
        micMuted: true,
      },
    ],
    botIdentity: null,
    selfDisplayName: "Muhammad Iqbal Junialdi",
    selfRole: "participant",
  })

  assert.equal(merged.length, 2)
  assert.equal(merged[0].id, IQBAL_ID)
  assert.equal(merged[0].displayName, "Muhammad Iqbal Junialdi (Anda)")
  assert.equal(merged[1].id, FARROS_ID)
  assert.equal(merged[1].displayName, "Farros Rifantiarno Ramadhani")
  assert.equal(merged[1].role, "participant")
  assert.equal(merged[1].cameraEnabled, true)
  assert.equal(merged[1].micEnabled, true)
  assert.equal(merged[1].isSpeaking, true)

  // Empty server roster before first snapshot still shows self + remote without duplicates
  const beforeSnapshot = mergeServerRosterWithHands({
    participants: [],
    raisedHands: [],
    selfUserId: HOST_ID,
    activeSpeakerId: null,
    selfMicEnabled: false,
    selfCameraEnabled: true,
    remoteMediaParticipants: [
      {
        identity: HOST_ID,
        name: "Host Duplicate",
        cameraMuted: false,
        micMuted: false,
      },
      {
        identity: FARROS_ID,
        name: "Farros Rifantiarno Ramadhani",
        cameraMuted: true,
        micMuted: false,
      },
    ],
    selfDisplayName: "Pengajar",
    selfRole: "host",
  })
  assert.equal(beforeSnapshot.length, 2)
  assert.equal(beforeSnapshot[0].displayName, "Pengajar (Anda)")
  assert.equal(beforeSnapshot[0].role, "host")
  assert.equal(beforeSnapshot[1].displayName, "Farros Rifantiarno Ramadhani")
})

test("resolveLiveAvatarPresentation falls back to LiveKit participant name for subtitle speaker when snapshot roster lags", () => {
  const dc = createLiveDataChannelSession({ roomId: MEETING_ID, nowMs: 1_000 })
  dc.applySnapshot(
    {
      room_id: MEETING_ID,
      bot_identity: BOT_ID,
      server_now: "2027-01-02T08:00:00Z",
      room_epoch: 1,
      speaker_epoch: 1,
      last_seq: 1,
      active_speaker_id: FARROS_ID,
      status: "listening",
      reason: null,
      recent_segments: [],
    },
    1_000
  )

  const pres = resolveLiveAvatarPresentation({
    isServerMeeting: true,
    dcState: dc.getState(),
    roster: [{ id: IQBAL_ID, display_name: "Iqbal", role: "participant" }],
    remoteParticipants: [
      { identity: FARROS_ID, name: "Farros Rifantiarno Ramadhani" },
    ],
    fallbackStatus: "idle",
    fallbackSegment: {
      segment_id: "seg-0",
      text_id: "Contoh",
      speaker_name: "Pembicara",
    },
    activeSequenceClipStatuses: [],
    avatarEngineFallback: false,
  })
  assert.equal(pres.subtitleSpeakerName, "Farros Rifantiarno Ramadhani")
})

test("PR #72 review P1: beginExit aborts in-flight seat recovery and ignores late join responses while leave is pending or failed without saving ticket or reconnecting media", async () => {
  const joinPayload = {
    ok: true,
    status: 200,
    requestId: "r-join-late",
    data: {
      meeting_id: MEETING_ID,
      status: "active",
      context_id: "ipa_wujud",
      room_epoch: 1,
      livekit_url: "wss://livekit.example.invalid",
      token: "jwt-late-recovery",
      identity: IQBAL_ID,
      role: "participant",
      expires_in_s: 120,
    },
  }

  // Case A: leave is pending while earlier join resolves late -> abort & zero side effects
  {
    let resolveJoin = null
    let capturedSignal = null
    let lkStatus = "connected"
    let connectCalls = 0
    let mediaPublishCalls = 0
    const savedTickets = []
    const appliedTickets = []
    const roleChanges = []

    const recovery = createLiveSeatRecoveryController({
      join: (signal) => {
        capturedSignal = signal
        return new Promise((resolve) => {
          resolveJoin = resolve
        })
      },
      getTicketMetadata: () => ({ code: "QMBPFMZ4", title: "QA Staging" }),
      getLiveKitStatus: () => lkStatus,
      saveTicket: (ticket) => savedTickets.push(ticket),
      applyTicket: (ticket) => {
        appliedTickets.push(ticket)
        connectCalls += 1
        mediaPublishCalls += 1
      },
      onRoleChange: (r) => roleChanges.push(r),
      onTerminal: () => {
        assert.fail("late discarded join must not re-fire terminal handler")
      },
      now: () => 1_700_000_000_000,
    })

    const recoverPromise = recovery.recoverSeat()
    assert.ok(capturedSignal)
    assert.equal(capturedSignal.aborted, false)

    // User clicks Keluar: exit begins, LiveKit disconnects, leaveMeeting is still pending
    recovery.beginExit()
    lkStatus = "disconnected"
    assert.equal(capturedSignal.aborted, true)
    assert.equal(recovery.isExiting(), true)

    // Late join response resolves anyway (simulating transport finishing after abort)
    resolveJoin(joinPayload)
    const outcome = await recoverPromise
    assert.equal(outcome, "terminal")
    assert.equal(savedTickets.length, 0)
    assert.equal(appliedTickets.length, 0)
    assert.equal(roleChanges.length, 0)
    assert.equal(connectCalls, 0)
    assert.equal(mediaPublishCalls, 0)
  }

  // Case B: leave failed (component stays mounted with leaveError) -> late join still discarded & future recovery blocked
  {
    let joinInvocations = 0
    let resolveJoin = null
    let lkStatus = "connected"
    const savedTickets = []
    const appliedTickets = []

    const recovery = createLiveSeatRecoveryController({
      join: () => {
        joinInvocations += 1
        return new Promise((resolve) => {
          resolveJoin = resolve
        })
      },
      getTicketMetadata: () => ({ code: "QMBPFMZ4", title: "QA Staging" }),
      getLiveKitStatus: () => lkStatus,
      saveTicket: (ticket) => savedTickets.push(ticket),
      applyTicket: (ticket) => appliedTickets.push(ticket),
      onTerminal: () => {},
      isMounted: () => true,
    })

    const firstRecover = recovery.recoverSeat()
    recovery.beginExit()
    lkStatus = "disconnected"

    // Simulated leaveMeeting failure leaves component mounted; late join now arrives
    const leaveFailed = true
    assert.equal(leaveFailed, true)
    resolveJoin(joinPayload)
    assert.equal(await firstRecover, "terminal")
    assert.equal(savedTickets.length, 0)
    assert.equal(appliedTickets.length, 0)

    // Any subsequent seat recovery attempt while in exit/leave-error state is immediately rejected
    assert.equal(await recovery.recoverSeat(), "terminal")
    assert.equal(joinInvocations, 1)
  }

  // Case C: active session (not exiting) renews DB seat without disrupting connected LiveKit, and applies ticket when disconnected
  {
    let lkStatus = "connected"
    const savedTickets = []
    const appliedTickets = []

    const recovery = createLiveSeatRecoveryController({
      join: async () => joinPayload,
      getTicketMetadata: () => ({ code: "QMBPFMZ4", title: "QA Staging" }),
      getLiveKitStatus: () => lkStatus,
      saveTicket: (ticket) => savedTickets.push(ticket),
      applyTicket: (ticket) => appliedTickets.push(ticket),
      onTerminal: () => {},
      now: () => 1_700_000_000_500,
    })

    assert.equal(await recovery.recoverSeat(), "recovered")
    assert.equal(savedTickets.length, 1)
    assert.equal(appliedTickets.length, 0)

    lkStatus = "disconnected"
    assert.equal(await recovery.recoverSeat(), "recovered")
    assert.equal(savedTickets.length, 2)
    assert.equal(appliedTickets.length, 1)
  }
})

test("PR #72 review #3: participants panel renders LiveKit participants immediately before first snapshot instead of blocking loading text", () => {
  // Before first snapshot, 0 participants -> loading placeholder
  assert.equal(
    resolveParticipantsPanelViewState({
      isServerMeeting: true,
      serverSnapshotLoaded: false,
      participantCount: 0,
    }),
    "loading"
  )

  // Before first snapshot, LiveKit already populated 2 participants -> render list with subtle sync note
  assert.equal(
    resolveParticipantsPanelViewState({
      isServerMeeting: true,
      serverSnapshotLoaded: false,
      participantCount: 2,
    }),
    "list_syncing"
  )

  // After snapshot arrives with participants -> clean list_ready
  assert.equal(
    resolveParticipantsPanelViewState({
      isServerMeeting: true,
      serverSnapshotLoaded: true,
      participantCount: 2,
    }),
    "list_ready"
  )

  // After snapshot arrives with 0 participants -> empty state
  assert.equal(
    resolveParticipantsPanelViewState({
      isServerMeeting: true,
      serverSnapshotLoaded: true,
      participantCount: 0,
    }),
    "empty"
  )
})
