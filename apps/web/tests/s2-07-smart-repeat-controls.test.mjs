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
  acknowledgeRepeatRequest,
  closeRepeatRequest,
  createRepeatRequest,
  ejectMeetingParticipant,
  getMeetingSnapshot,
  isUuidString,
  setMeetingHandRaise,
} = await import("../features/live/meetings-api.ts")
const {
  DEFAULT_SNAPSHOT_POLL_MS,
  createSnapshotPollCoordinator,
  generateClientRequestUuid,
  getRepeatStatusCopy,
  mergeServerRosterWithHands,
  reconcileServerRepeatState,
  resolveRepeatSubmitGuard,
  resolveSnapshotPollOutcome,
} = await import("../features/live/room-controls-helpers.ts")
const { createMediaLifecycleGuard } = await import(
  "../features/live/media-lifecycle-guard.ts"
)

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...extraHeaders,
    },
  })
}

const MEETING_ID = "00000000-0000-4000-8000-000000000101"
const HOST_ID = "00000000-0000-4000-8000-000000000301"
const PARTICIPANT_ID = "00000000-0000-4000-8000-000000000302"
const SEGMENT_ID = "00000000-0000-4000-8000-000000000202"
const REQ_ID = "00000000-0000-4000-8000-000000000801"

test("createRepeatRequest sends request_id + Idempotency-Key without trusted caption text, supporting context, general, dedupe, and 429 cooldown", async () => {
  // 1. With segment context (201 created)
  const reqUuid = generateClientRequestUuid()
  assert.equal(isUuidString(reqUuid), true)

  const created = await createRepeatRequest(
    MEETING_ID,
    { request_id: reqUuid, last_seen_segment_id: SEGMENT_ID },
    {
      fetchImpl: async (url, init) => {
        assert.equal(url, `/api/v1/meetings/${MEETING_ID}/repeat`)
        assert.equal(init.method, "POST")
        assert.equal(init.headers["Idempotency-Key"], reqUuid)
        const body = JSON.parse(init.body)
        assert.deepEqual(body, {
          request_id: reqUuid,
          last_seen_segment_id: SEGMENT_ID,
        })
        assert.equal("context_text" in body, false)
        return jsonResponse(
          {
            data: {
              request_id: reqUuid,
              requester_id: PARTICIPANT_ID,
              requester_name: "Peserta A",
              segment_id: SEGMENT_ID,
              context_text: null,
              speaker_name: null,
              status: "pending",
              created_at: "2026-12-30T07:00:00Z",
              acknowledged_at: null,
              closed_at: null,
              deduped: false,
            },
            request_id: "r-rep-1",
          },
          201
        )
      },
    }
  )
  assert.equal(created.ok, true)
  assert.equal(created.status, 201)
  assert.equal(created.data.deduped, false)
  assert.equal(created.data.segment_id, SEGMENT_ID)

  // 2. General repeat request without segment context (200 deduped)
  const generalDeduped = await createRepeatRequest(
    MEETING_ID,
    { request_id: REQ_ID, last_seen_segment_id: null },
    {
      fetchImpl: async (_url, init) => {
        const body = JSON.parse(init.body)
        assert.equal(body.last_seen_segment_id, null)
        return jsonResponse(
          {
            data: {
              request_id: REQ_ID,
              requester_id: PARTICIPANT_ID,
              requester_name: "Peserta A",
              segment_id: null,
              context_text: null,
              speaker_name: null,
              status: "pending",
              created_at: "2026-12-30T07:00:02Z",
              acknowledged_at: null,
              closed_at: null,
              deduped: true,
            },
            request_id: "r-rep-2",
          },
          200
        )
      },
    }
  )
  assert.equal(generalDeduped.ok, true)
  assert.equal(generalDeduped.status, 200)
  assert.equal(generalDeduped.data.deduped, true)
  assert.equal(generalDeduped.data.segment_id, null)

  // 3. Cooldown 429 parses Retry-After
  const cooledDown = await createRepeatRequest(
    MEETING_ID,
    { request_id: REQ_ID, last_seen_segment_id: null },
    {
      fetchImpl: async () =>
        jsonResponse(
          {
            error: {
              code: "RATE_LIMITED",
              message: "Tunggu beberapa detik sebelum mengirim Minta Ulang baru.",
              retryable: true,
            },
            request_id: "r-429",
          },
          429,
          { "Retry-After": "5" }
        ),
    }
  )
  assert.equal(cooledDown.ok, false)
  assert.equal(cooledDown.status, 429)
  assert.equal(cooledDown.retryAfterSeconds, 5)
})

test("host ack/close repeat, hand raise, eject (204 & 503 retryable), and snapshot APIs follow S2-03 & S2-04 contracts", async () => {
  // 1. Host ack
  const acked = await acknowledgeRepeatRequest(MEETING_ID, REQ_ID, {
    fetchImpl: async (url, init) => {
      assert.equal(url, `/api/v1/meetings/${MEETING_ID}/repeat/${REQ_ID}/ack`)
      assert.equal(init.method, "POST")
      return jsonResponse({
        data: {
          request_id: REQ_ID,
          requester_id: PARTICIPANT_ID,
          requester_name: "Peserta A",
          segment_id: SEGMENT_ID,
          context_text: null,
          speaker_name: null,
          status: "acknowledged",
          created_at: "2026-12-30T07:00:00Z",
          acknowledged_at: "2026-12-30T07:00:05Z",
          closed_at: null,
        },
        request_id: "r-ack",
      })
    },
  })
  assert.equal(acked.ok, true)
  assert.equal(acked.data.status, "acknowledged")

  // 2. Non-host forbidden on close
  const nonHostClose = await closeRepeatRequest(MEETING_ID, REQ_ID, {
    fetchImpl: async () =>
      jsonResponse(
        {
          error: {
            code: "FORBIDDEN",
            message: "Hanya host yang dapat menyelesaikan permintaan Minta Ulang.",
            retryable: false,
          },
          request_id: "r-403",
        },
        403
      ),
  })
  assert.equal(nonHostClose.ok, false)
  assert.equal(nonHostClose.code, "FORBIDDEN")

  // 3. Hand raise returns raised_hands[] and surfaces ROOM_EJECTED
  const raised = await setMeetingHandRaise(MEETING_ID, true, {
    fetchImpl: async (url, init) => {
      assert.equal(url, `/api/v1/meetings/${MEETING_ID}/hand`)
      assert.deepEqual(JSON.parse(init.body), { raised: true })
      return jsonResponse({
        data: {
          meeting_id: MEETING_ID,
          user_id: PARTICIPANT_ID,
          display_name: "Peserta A",
          raised: true,
          updated_at: "2026-12-30T07:01:00Z",
          raised_hands: [
            {
              user_id: PARTICIPANT_ID,
              display_name: "Peserta A",
              raised: true,
              updated_at: "2026-12-30T07:01:00Z",
            },
          ],
        },
        request_id: "r-hand",
      })
    },
  })
  assert.equal(raised.ok, true)
  assert.equal(raised.data.raised, true)
  assert.equal(raised.data.raised_hands.length, 1)

  const ejectedHand = await setMeetingHandRaise(MEETING_ID, true, {
    fetchImpl: async () =>
      jsonResponse(
        {
          error: {
            code: "ROOM_EJECTED",
            message: "Anda telah dikeluarkan oleh host.",
            retryable: false,
          },
          request_id: "r-ej",
        },
        403
      ),
  })
  assert.equal(ejectedHand.ok, false)
  assert.equal(ejectedHand.code, "ROOM_EJECTED")

  // 4. Eject participant returns 204 or retryable 503
  const ejectedOk = await ejectMeetingParticipant(MEETING_ID, PARTICIPANT_ID, {
    fetchImpl: async (url, init) => {
      assert.equal(url, `/api/v1/meetings/${MEETING_ID}/eject`)
      assert.deepEqual(JSON.parse(init.body), { target_user_id: PARTICIPANT_ID })
      return new Response(null, { status: 204, headers: { "X-Request-Id": "r-204" } })
    },
  })
  assert.equal(ejectedOk.ok, true)
  assert.equal(ejectedOk.status, 204)

  const ejectedRetryable = await ejectMeetingParticipant(
    MEETING_ID,
    PARTICIPANT_ID,
    {
      fetchImpl: async () =>
        jsonResponse(
          {
            error: {
              code: "PROVIDER_UNAVAILABLE",
              message: "Peserta diblokir, tetapi gagal diputus dari LiveKit.",
              retryable: true,
            },
            request_id: "r-503",
          },
          503
        ),
    }
  )
  assert.equal(ejectedRetryable.ok, false)
  assert.equal(ejectedRetryable.status, 503)
  assert.equal(ejectedRetryable.retryable, true)

  // 5. Snapshot parses roster + repeat queue
  const snap = await getMeetingSnapshot(MEETING_ID, {
    fetchImpl: async (url) => {
      assert.equal(url, `/api/v1/meetings/${MEETING_ID}/snapshot`)
      return jsonResponse({
        data: {
          room_id: MEETING_ID,
          context_id: "ipa_wujud",
          bot_identity: null,
          server_now: "2026-12-30T07:02:00Z",
          room_epoch: 1,
          speaker_epoch: 0,
          last_seq: null,
          active_speaker_id: HOST_ID,
          status: "disrupted",
          reason: "bot_error",
          participants: [
            { id: HOST_ID, display_name: "Pengajar", role: "host" },
            { id: PARTICIPANT_ID, display_name: "Peserta A", role: "participant" },
          ],
          recent_segments: [],
          repeat: { my_pending: null, host_queue: [] },
        },
        request_id: "r-snap",
      })
    },
  })
  assert.equal(snap.ok, true)
  assert.equal(snap.data.participants.length, 2)
  assert.equal(snap.data.context_id, "ipa_wujud")
})

test("two-account Smart Repeat lifecycle (pending -> acknowledged -> closed), duplicate/cooldown guards, roster hand merge, and snapshot poll backoff", () => {
  const pendingItem = {
    request_id: REQ_ID,
    requester_id: PARTICIPANT_ID,
    requester_name: "Peserta A",
    segment_id: SEGMENT_ID,
    context_text: "Perhatikan proses sublimasi",
    speaker_name: "Pengajar",
    status: "pending",
    created_at: "2026-12-30T07:00:00Z",
    acknowledged_at: null,
    closed_at: null,
  }
  const ackItem = {
    ...pendingItem,
    status: "acknowledged",
    acknowledged_at: "2026-12-30T07:00:08Z",
  }

  // Host sees FIFO queue
  const hostView = reconcileServerRepeatState({
    role: "host",
    snapshotRepeat: { my_pending: null, host_queue: [pendingItem] },
    previousMyPending: null,
    closedArchive: [],
  })
  assert.equal(hostView.items.length, 1)
  assert.equal(hostView.items[0].status, "pending")

  // Participant sees pending -> transitions to acknowledged (fires notification!)
  const partAck = reconcileServerRepeatState({
    role: "participant",
    snapshotRepeat: { my_pending: ackItem, host_queue: [] },
    previousMyPending: pendingItem,
    closedArchive: [],
  })
  assert.equal(partAck.participantJustAcknowledgedId, REQ_ID)
  assert.equal(partAck.participantJustClosedId, null)
  assert.equal(partAck.items[0].status, "acknowledged")
  assert.equal(getRepeatStatusCopy("acknowledged").label, "Ditanggapi host")

  // Host closes -> snapshot my_pending becomes null -> participant sees closed transition!
  const partClosed = reconcileServerRepeatState({
    role: "participant",
    snapshotRepeat: { my_pending: null, host_queue: [] },
    previousMyPending: ackItem,
    closedArchive: [],
  })
  assert.equal(partClosed.participantJustClosedId, REQ_ID)
  assert.equal(partClosed.myActiveRequest, null)
  assert.equal(partClosed.items[0].status, "closed")

  // Duplicate & cooldown submit guards
  assert.equal(
    resolveRepeatSubmitGuard({
      inFlight: true,
      cooldownUntilMs: 0,
      nowMs: 1000,
      myActiveRequest: null,
      targetSegmentId: null,
    }).reason,
    "in_flight"
  )
  const cooldownGuard = resolveRepeatSubmitGuard({
    inFlight: false,
    cooldownUntilMs: 5500,
    nowMs: 2000,
    myActiveRequest: null,
    targetSegmentId: null,
  })
  assert.equal(cooldownGuard.allowed, false)
  assert.equal(cooldownGuard.reason, "cooldown")
  assert.equal(cooldownGuard.remainingSeconds, 4)

  const dupGuard = resolveRepeatSubmitGuard({
    inFlight: false,
    cooldownUntilMs: 0,
    nowMs: 2000,
    myActiveRequest: pendingItem,
    targetSegmentId: SEGMENT_ID,
  })
  assert.equal(dupGuard.allowed, false)
  assert.equal(dupGuard.reason, "already_pending")

  // Different mode (general null vs pending segment) is allowed
  assert.equal(
    resolveRepeatSubmitGuard({
      inFlight: false,
      cooldownUntilMs: 0,
      nowMs: 2000,
      myActiveRequest: pendingItem,
      targetSegmentId: null,
    }).allowed,
    true
  )

  // Roster merge with hands
  const roster = mergeServerRosterWithHands({
    participants: [
      { id: HOST_ID, display_name: "Pengajar", role: "host" },
      { id: PARTICIPANT_ID, display_name: "Peserta A", role: "participant" },
    ],
    raisedHands: [
      {
        user_id: PARTICIPANT_ID,
        display_name: "Peserta A",
        raised: true,
        updated_at: "2026-12-30T07:01:00Z",
      },
    ],
    selfUserId: PARTICIPANT_ID,
    activeSpeakerId: HOST_ID,
    selfMicEnabled: false,
    selfCameraEnabled: true,
  })
  assert.equal(roster[0].isSpeaking, true)
  assert.equal(roster[0].handRaised, false)
  assert.equal(roster[1].isSelf, true)
  assert.equal(roster[1].handRaised, true)
  assert.equal(roster[1].displayName, "Peserta A (Anda)")

  // Snapshot poll outcomes
  assert.equal(
    resolveSnapshotPollOutcome({
      ok: false,
      status: 403,
      code: "ROOM_EJECTED",
      message: "Dikeluarkan",
      retryable: false,
      requestId: null,
    }).action,
    "ejected"
  )
  assert.equal(
    resolveSnapshotPollOutcome({
      ok: false,
      status: 409,
      code: "ROOM_NOT_ACTIVE",
      message: "Selesai",
      retryable: false,
      requestId: null,
    }).action,
    "room_ended"
  )
  const backoff = resolveSnapshotPollOutcome(
    {
      ok: false,
      status: 429,
      code: "RATE_LIMITED",
      message: "Tunggu",
      retryable: true,
      requestId: null,
      retryAfterSeconds: 9,
    },
    DEFAULT_SNAPSHOT_POLL_MS
  )
  assert.equal(backoff.action, "backoff")
  assert.equal(backoff.nextDelayMs, 9000)
})

test("PR #35 review #1: pending getUserMedia and getDisplayMedia resolving after stopAllMedia/eject/unmount immediately stop all late tracks", async () => {
  const guard = createMediaLifecycleGuard()

  // Simulate prejoin camera+mic getUserMedia still pending when snapshot ejects user
  const camToken = guard.beginCameraRequest()
  assert.ok(camToken)
  const screenToken = guard.beginScreenRequest()
  assert.ok(screenToken)

  // Ejection locks and invalidates all pending media requests before permissions resolve
  guard.invalidateAll({ lock: true })
  assert.equal(guard.isLockedOrDisposed(), true)
  assert.equal(guard.beginCameraRequest(), null)
  assert.equal(guard.beginScreenRequest(), null)

  let camVideoStopped = 0
  let camAudioStopped = 0
  const lateCamStream = {
    getTracks: () => [
      { stop: () => { camVideoStopped += 1 } },
      { stop: () => { camAudioStopped += 1 } },
    ],
  }

  let screenVideoStopped = 0
  const lateScreenStream = {
    getTracks: () => [{ stop: () => { screenVideoStopped += 1 } }],
  }

  const camResult = guard.commitCameraStream(camToken, lateCamStream)
  assert.equal(camResult.accepted, false)
  assert.equal(camVideoStopped, 1)
  assert.equal(camAudioStopped, 1)

  const screenResult = guard.commitScreenStream(screenToken, lateScreenStream)
  assert.equal(screenResult.accepted, false)
  assert.equal(screenVideoStopped, 1)

  // Also test unmount (dispose) while screen share is pending on a fresh guard
  const guard2 = createMediaLifecycleGuard()
  const screenToken2 = guard2.beginScreenRequest()
  guard2.dispose()
  let stoppedOnUnmount = 0
  const lateScreen2 = {
    getTracks: () => [{ stop: () => { stoppedOnUnmount += 1 } }],
  }
  assert.equal(guard2.commitScreenStream(screenToken2, lateScreen2).accepted, false)
  assert.equal(stoppedOnUnmount, 1)
})

test("PR #35 review #4: React Strict Mode setup -> cleanup -> setup invalidates pending permissions without permanently locking camera or screen share, while keeping eject lock intact", () => {
  const guard = createMediaLifecycleGuard()

  // Strict Mode mount #1: pending camera + screen permissions start before cleanup
  guard.activate()
  const staleCamToken = guard.beginCameraRequest()
  const staleScreenToken = guard.beginScreenRequest()
  assert.ok(staleCamToken)
  assert.ok(staleScreenToken)

  // Strict Mode cleanup #1 invalidates old tokens and disposes temporarily
  guard.dispose()
  assert.equal(guard.isLockedOrDisposed(), true)

  // Strict Mode mount #2 re-activates the same ref guard
  guard.activate()
  assert.equal(guard.isLockedOrDisposed(), false)

  // Late permissions from mount #1 must still be rejected and stopped
  let staleCamStopped = 0
  let staleScreenStopped = 0
  assert.equal(
    guard.commitCameraStream(staleCamToken, {
      getTracks: () => [{ stop: () => { staleCamStopped += 1 } }],
    }).accepted,
    false
  )
  assert.equal(
    guard.commitScreenStream(staleScreenToken, {
      getTracks: () => [{ stop: () => { staleScreenStopped += 1 } }],
    }).accepted,
    false
  )
  assert.equal(staleCamStopped, 1)
  assert.equal(staleScreenStopped, 1)

  // Fresh camera and screen requests on mount #2 must succeed
  const freshCamToken = guard.beginCameraRequest()
  const freshScreenToken = guard.beginScreenRequest()
  assert.ok(freshCamToken)
  assert.ok(freshScreenToken)
  let freshCamStopped = 0
  let freshScreenStopped = 0
  assert.equal(
    guard.commitCameraStream(freshCamToken, {
      getTracks: () => [{ stop: () => { freshCamStopped += 1 } }],
    }).accepted,
    true
  )
  assert.equal(
    guard.commitScreenStream(freshScreenToken, {
      getTracks: () => [{ stop: () => { freshScreenStopped += 1 } }],
    }).accepted,
    true
  )
  assert.equal(freshCamStopped, 0)
  assert.equal(freshScreenStopped, 0)

  // Ejection lock must NEVER be reopened by cleanup -> re-activate
  guard.invalidateAll({ lock: true })
  guard.dispose()
  guard.activate()
  assert.equal(guard.isLockedOrDisposed(), true)
  assert.equal(guard.beginCameraRequest(), null)
  assert.equal(guard.beginScreenRequest(), null)
})

test("PR #35 review #2: snapshot poll coordinator keeps exactly one timer alive across both poll/manual-refresh completion orders and stops only on terminal state", async () => {
  function makeSnapshotResult(speakerId) {
    return {
      ok: true,
      status: 200,
      requestId: "r-ok",
      data: {
        room_id: MEETING_ID,
        context_id: "ipa_wujud",
        bot_identity: null,
        server_now: "2026-12-30T09:20:00Z",
        room_epoch: 1,
        speaker_epoch: 0,
        last_seq: null,
        active_speaker_id: speakerId,
        status: "disrupted",
        reason: "bot_error",
        participants: [
          { id: HOST_ID, display_name: "Pengajar", role: "host" },
          { id: PARTICIPANT_ID, display_name: "Peserta A", role: "participant" },
        ],
        raised_hands: [
          {
            user_id: PARTICIPANT_ID,
            display_name: "Peserta A",
            raised: true,
            updated_at: "2026-12-30T09:20:00Z",
          },
        ],
        recent_segments: [],
        repeat: { my_pending: null, host_queue: [] },
      },
    }
  }

  // Order A: Poll #1 starts -> Manual Refresh #2 resolves FIRST -> Stale Poll #1 resolves SECOND
  {
    const resolvers = []
    const appliedSpeakers = []
    const activeTimers = new Set()
    let nextTimerId = 1

    const coordinator = createSnapshotPollCoordinator({
      baseIntervalMs: 4000,
      fetcher: () => new Promise((resolve) => resolvers.push(resolve)),
      onApply: (snap) => appliedSpeakers.push(snap.active_speaker_id),
      onNotice: () => {},
      onTerminal: () => {},
      setTimer: (fn) => {
        const id = nextTimerId++
        activeTimers.add(id)
        void fn
        return id
      },
      clearTimer: (id) => {
        activeTimers.delete(id)
      },
    })

    const pollPromise = coordinator.runPoll()
    const manualPromise = coordinator.runManualRefresh()
    assert.equal(resolvers.length, 2)

    // Manual refresh (#2) finishes first
    resolvers[1](makeSnapshotResult(HOST_ID))
    const manualRes = await manualPromise
    assert.equal(manualRes.kind, "applied")
    assert.equal(activeTimers.size, 1)

    // Older poll (#1) finishes second -> stale, NOT terminal, single timer stays alive!
    resolvers[0](makeSnapshotResult(PARTICIPANT_ID))
    const pollRes = await pollPromise
    assert.equal(pollRes.kind, "stale")
    assert.deepEqual(appliedSpeakers, [HOST_ID])
    assert.equal(activeTimers.size, 1)
    assert.equal(coordinator.hasScheduledTimer(), true)
    assert.equal(coordinator.isStopped(), false)
    coordinator.dispose()
  }

  // Order B: Poll #1 starts -> Manual Refresh #2 starts -> Poll #1 resolves FIRST -> Manual Refresh #2 resolves SECOND
  {
    const resolvers = []
    const appliedSpeakers = []
    const activeTimers = new Set()
    let nextTimerId = 1

    const coordinator = createSnapshotPollCoordinator({
      baseIntervalMs: 4000,
      fetcher: () => new Promise((resolve) => resolvers.push(resolve)),
      onApply: (snap) => appliedSpeakers.push(snap.active_speaker_id),
      onNotice: () => {},
      onTerminal: () => {},
      setTimer: (fn) => {
        const id = nextTimerId++
        activeTimers.add(id)
        void fn
        return id
      },
      clearTimer: (id) => {
        activeTimers.delete(id)
      },
    })

    const pollPromise = coordinator.runPoll()
    const manualPromise = coordinator.runManualRefresh()

    // Poll #1 finishes first while manual #2 is still in flight -> stale, timer stays alive
    resolvers[0](makeSnapshotResult(PARTICIPANT_ID))
    const pollRes = await pollPromise
    assert.equal(pollRes.kind, "stale")
    assert.deepEqual(appliedSpeakers, [])
    assert.equal(activeTimers.size, 1)

    // Manual #2 finishes second -> applied, still exactly 1 timer scheduled
    resolvers[1](makeSnapshotResult(HOST_ID))
    const manualRes = await manualPromise
    assert.equal(manualRes.kind, "applied")
    assert.deepEqual(appliedSpeakers, [HOST_ID])
    assert.equal(activeTimers.size, 1)

    // Terminal ROOM_EJECTED stops coordinator and clears timers
    const termPromise = coordinator.runManualRefresh()
    resolvers[2]({
      ok: false,
      status: 403,
      code: "ROOM_EJECTED",
      message: "Dikeluarkan oleh host.",
      retryable: false,
      requestId: "r-term",
    })
    const termRes = await termPromise
    assert.equal(termRes.kind, "terminal")
    assert.equal(activeTimers.size, 0)
    assert.equal(coordinator.isStopped(), true)
  }
})

test("PR #35 review #3: getMeetingSnapshot preserves shared raised_hands from server so host sees participant hand-raise without pressing a button", async () => {
  const snap = await getMeetingSnapshot(MEETING_ID, {
    fetchImpl: async () =>
      jsonResponse({
        data: {
          room_id: MEETING_ID,
          context_id: "ipa_wujud",
          bot_identity: null,
          server_now: "2026-12-30T09:20:00Z",
          room_epoch: 1,
          speaker_epoch: 0,
          last_seq: null,
          active_speaker_id: HOST_ID,
          status: "disrupted",
          reason: "bot_error",
          participants: [
            { id: HOST_ID, display_name: "Pengajar", role: "host" },
            { id: PARTICIPANT_ID, display_name: "Peserta A", role: "participant" },
          ],
          raised_hands: [
            {
              user_id: PARTICIPANT_ID,
              display_name: "Peserta A",
              raised: true,
              updated_at: "2026-12-30T09:20:00Z",
            },
          ],
          recent_segments: [],
          repeat: { my_pending: null, host_queue: [] },
        },
        request_id: "r-snap-hands",
      }),
  })
  assert.equal(snap.ok, true)
  assert.equal(snap.data.raised_hands?.length, 1)

  const hostRoster = mergeServerRosterWithHands({
    participants: snap.data.participants,
    raisedHands: snap.data.raised_hands ?? [],
    selfUserId: HOST_ID,
    activeSpeakerId: HOST_ID,
    selfMicEnabled: true,
    selfCameraEnabled: true,
  })
  assert.equal(hostRoster[0].handRaised, false)
  assert.equal(hostRoster[1].handRaised, true)
})
