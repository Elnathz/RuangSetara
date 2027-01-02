import assert from "node:assert/strict"
import test from "node:test"

import {
  buildActiveMeetingMembersFilter,
  getAiLiveSessionStatus,
  normalizeLiveBridgeStatus,
  reconcileActiveMeetingBotStart,
  setAiLiveSpeaker,
  shouldStopLiveBotAfterWebhookLeave,
  startAiLiveSession,
  stopAiLiveSession,
  validateSpeakerFloorInput,
  type AiLiveSessionStatus,
} from "../lib/server/ai-live-client.ts"
import {
  GRACE_ERROR_RETRY_DELAY_MS,
  LIVE_HOST_GRACE_MS,
  LiveGraceReconciler,
  MAX_GRACE_ERROR_RETRIES,
  computeReservationExpiryDelayMs,
  reconcileLiveRoomAfterGrace,
  reconcileWebhookParticipantLeft,
} from "../lib/server/live-grace-reconciler.ts"
import { createLiveKitBotToken } from "../lib/server/livekit.ts"

const TEST_URL = "wss://livekit.example.invalid"
const TEST_KEY = "APIkeySyntheticBotTest"
const TEST_SECRET = "SecretSyntheticBotTestWithSufficientEntropy12345"

function decodeJwtPayload(jwt: string): Record<string, unknown> {
  const parts = jwt.split(".")
  assert.equal(parts.length, 3)
  return JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Record<
    string,
    unknown
  >
}

test("createLiveKitBotToken issues subscribe-only + publishData JWT matching services/ai/live/session.py", async () => {
  const roomId = "00000000-0000-4000-8000-000000000901"
  const providerRoom = `rs-room-${roomId}-e2`
  const res = await createLiveKitBotToken(
    { roomId, providerRoom },
    { url: TEST_URL, apiKey: TEST_KEY, apiSecret: TEST_SECRET }
  )

  assert.equal(res.identity, `rs-bot-${roomId}`)
  assert.equal(res.livekitUrl, TEST_URL)

  const payload = decodeJwtPayload(res.token)
  assert.equal(payload.sub, `rs-bot-${roomId}`)
  const video = payload.video as Record<string, unknown>
  assert.equal(video.room, providerRoom)
  assert.equal(video.roomJoin, true)
  assert.equal(video.canPublish, false)
  assert.equal(video.canSubscribe, true)
  assert.equal(video.canPublishData, true)
})

test("validateSpeakerFloorInput accepts UUID or null, optional room_epoch, and rejects extra fields or invalid values", () => {
  assert.deepEqual(validateSpeakerFloorInput({ speaker_id: null }), {
    ok: true,
    speakerId: null,
    roomEpoch: null,
  })
  assert.deepEqual(
    validateSpeakerFloorInput({
      speaker_id: " 00000000-0000-4000-8000-ABCDEF000902 ",
      room_epoch: 2,
    }),
    {
      ok: true,
      speakerId: "00000000-0000-4000-8000-abcdef000902",
      roomEpoch: 2,
    }
  )

  assert.equal(validateSpeakerFloorInput({ speaker_id: "not-a-uuid" }).ok, false)
  assert.equal(validateSpeakerFloorInput({ speaker_id: null, room_epoch: 0 }).ok, false)
  assert.equal(validateSpeakerFloorInput({ speaker_id: null, room_epoch: "2" }).ok, false)
  assert.equal(
    validateSpeakerFloorInput({ speaker_id: null, role: "host" }).ok,
    false
  )
  assert.equal(validateSpeakerFloorInput([]).ok, false)
})

test("ai-live-client sends X-Internal-Token & X-Request-Id and degrades gracefully on failures", async () => {
  const calls: Array<{ url: string; method: string; headers: Headers; body: string | null }> = []
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    const headers = new Headers(init?.headers)
    const body = typeof init?.body === "string" ? init.body : null
    calls.push({ url, method, headers, body })

    if (url.endsWith("/internal/v1/live/sessions") && method === "POST") {
      return new Response(
        JSON.stringify({
          data: {
            room_id: "00000000-0000-4000-8000-000000000901",
            room_epoch: 1,
            bot_identity: "rs-bot-00000000-0000-4000-8000-000000000901",
            active_speaker_id: null,
            speaker_epoch: 0,
            last_seq: null,
            recent_segments: [],
            status: "idle",
            reason: null,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    }

    if (url.includes("/speaker")) {
      return new Response(
        JSON.stringify({
          data: {
            room_id: "00000000-0000-4000-8000-000000000901",
            room_epoch: 1,
            active_speaker_id: "00000000-0000-4000-8000-000000000902",
            speaker_epoch: 1,
            accepted: true,
            status: "idle",
            reason: null,
          },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    }

    if (method === "DELETE") {
      return new Response(
        JSON.stringify({
          data: { room_id: "00000000-0000-4000-8000-000000000901", stopped: true },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    }

    return new Response("Service Unavailable", { status: 503 })
  }

  const cfg = {
    baseUrl: "http://ai:8000/",
    internalToken: "test-internal-secret",
    fetchImpl: mockFetch,
  }

  const startRes = await startAiLiveSession(
    {
      roomId: "00000000-0000-4000-8000-000000000901",
      roomEpoch: 1,
      livekitUrl: TEST_URL,
      botToken: "header.payload.sig",
      participants: ["00000000-0000-4000-8000-000000000902"],
      contextId: "general",
      requestId: "req-1",
    },
    cfg
  )
  assert.equal(startRes.ok, true)
  assert.equal(calls[0].headers.get("X-Internal-Token"), "test-internal-secret")
  assert.equal(calls[0].headers.get("X-Request-Id"), "req-1")

  const speakerRes = await setAiLiveSpeaker(
    {
      roomId: "00000000-0000-4000-8000-000000000901",
      roomEpoch: 1,
      speakerId: "00000000-0000-4000-8000-000000000902",
      requestId: "req-2",
    },
    cfg
  )
  assert.equal(speakerRes.ok, true)

  const stopRes = await stopAiLiveSession(
    { roomId: "00000000-0000-4000-8000-000000000901", roomEpoch: 1, requestId: "req-3" },
    cfg
  )
  assert.equal(stopRes.ok, true)

  // Degraded AI service (503) returns ok=false instead of throwing
  const degradedRes = await getAiLiveSessionStatus(
    { roomId: "00000000-0000-4000-8000-000000000901" },
    cfg
  )
  assert.equal(degradedRes.ok, false)
  if (!degradedRes.ok) {
    assert.equal(degradedRes.status, 503)
    assert.equal(degradedRes.reason, "bot_error")
  }

  // Missing INTERNAL_API_TOKEN fails closed without calling fetch
  const unconfigured = await getAiLiveSessionStatus(
    { roomId: "00000000-0000-4000-8000-000000000901" },
    { baseUrl: "http://ai:8000", internalToken: "", fetchImpl: mockFetch }
  )
  assert.equal(unconfigured.ok, false)
})

test("normalizeLiveBridgeStatus enforces live-v1.md status enum and normalizes bot reasons to bot_error", () => {
  assert.deepEqual(normalizeLiveBridgeStatus("idle", null), {
    status: "idle",
    reason: null,
  })
  assert.deepEqual(normalizeLiveBridgeStatus("listening", "bot_error"), {
    status: "listening",
    reason: null,
  })
  assert.deepEqual(normalizeLiveBridgeStatus("text_only", "no_supported_sign"), {
    status: "text_only",
    reason: "no_supported_sign",
  })
  assert.deepEqual(normalizeLiveBridgeStatus("disrupted", "stt_unrecognized"), {
    status: "disrupted",
    reason: "stt_unrecognized",
  })
  // Internal bot disruption codes must be normalized to "bot_error"
  for (const internalReason of [
    "bot_disconnected",
    "bot_timeout",
    "bot_stopped",
    "bot_not_active",
    null,
  ]) {
    assert.deepEqual(normalizeLiveBridgeStatus("disrupted", internalReason), {
      status: "disrupted",
      reason: "bot_error",
    })
  }
  // Non-contract statuses such as legacy "ready" or "starting" fail closed to disrupted/bot_error
  assert.deepEqual(normalizeLiveBridgeStatus("ready", null), {
    status: "disrupted",
    reason: "bot_error",
  })
  assert.deepEqual(normalizeLiveBridgeStatus("starting", null), {
    status: "disrupted",
    reason: "bot_error",
  })
})

test("startAiLiveSession sends attempt-scoped DELETE stop reconciliation on timeout to prevent killing newer retries", async () => {
  const calls: Array<{ method: string; url: string; body: string | null }> = []
  const mockFetch: typeof fetch = async (input, init) => {
    const method = init?.method ?? "GET"
    const url = String(input)
    const body = typeof init?.body === "string" ? init.body : null
    calls.push({ method, url, body })

    if (method === "POST") {
      const err = new Error("The operation was aborted due to timeout")
      err.name = "TimeoutError"
      throw err
    }

    return new Response(
      JSON.stringify({ data: { room_id: "00000000-0000-4000-8000-000000000901", stopped: true } }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    )
  }

  const res = await startAiLiveSession(
    {
      roomId: "00000000-0000-4000-8000-000000000901",
      roomEpoch: 3,
      providerRoom: "rs-room-00000000-0000-4000-8000-000000000901-e1",
      attemptId: "attempt-timeout-1",
      livekitUrl: TEST_URL,
      botToken: "header.payload.sig",
      participants: [],
      contextId: "general",
      requestId: "req-timeout",
    },
    {
      baseUrl: "http://ai:8000",
      internalToken: "test-secret",
      fetchImpl: mockFetch,
      startTimeoutMs: 50,
    }
  )

  assert.equal(res.ok, false)
  assert.equal(calls.length, 2)
  assert.equal(calls[0].method, "POST")
  const postPayload = JSON.parse(calls[0].body ?? "{}") as Record<string, unknown>
  assert.equal(postPayload.attempt_id, "attempt-timeout-1")
  assert.equal(
    postPayload.provider_room,
    "rs-room-00000000-0000-4000-8000-000000000901-e1"
  )
  assert.equal(calls[1].method, "DELETE")
  assert.ok(
    calls[1].url.endsWith(
      "/internal/v1/live/sessions/00000000-0000-4000-8000-000000000901?room_epoch=3&attempt_id=attempt-timeout-1"
    )
  )
})

function makeAiStatus(overrides: Partial<AiLiveSessionStatus>): AiLiveSessionStatus {
  return {
    room_id: "00000000-0000-4000-8000-000000000901",
    room_epoch: 1,
    bot_identity: "rs-bot-00000000-0000-4000-8000-000000000901",
    active_speaker_id: null,
    speaker_epoch: 0,
    last_seq: null,
    recent_segments: [],
    status: "idle",
    reason: null,
    ...overrides,
  }
}

test("reconcileActiveMeetingBotStart never bumps epoch or replaces healthy bot on GET timeout/503", async () => {
  for (const failure of [
    { ok: false as const, status: 503, reason: "bot_error" as const, timedOut: true },
    { ok: false as const, status: 503, reason: "bot_error" as const },
  ]) {
    let bumpCalls = 0
    let startCalls = 0
    const res = await reconcileActiveMeetingBotStart({
      initialRoomEpoch: 2,
      getStatus: async () => failure,
      bumpEpoch: async () => {
        bumpCalls += 1
        return { kind: "updated", roomEpoch: 3, status: "active" }
      },
      readCurrentMeeting: async () => ({ kind: "found", roomEpoch: 2, status: "active" }),
      startBot: async () => {
        startCalls += 1
        return { ok: true, data: makeAiStatus({ room_epoch: 3 }) }
      },
    })

    assert.equal(res.action, "skip_uncertain")
    assert.equal(res.roomEpoch, 2)
    assert.equal(res.translationStatus, "disrupted")
    assert.equal(bumpCalls, 0)
    assert.equal(startCalls, 0)
  }
})

test("reconcileActiveMeetingBotStart skips bot start when meeting ended concurrently or DB read/write fails", async () => {
  // 1. Meeting ended concurrently with retry (CAS returns 0 rows, re-read shows ended)
  let startCalls = 0
  const endedRes = await reconcileActiveMeetingBotStart({
    initialRoomEpoch: 2,
    getStatus: async () => ({
      ok: true,
      data: makeAiStatus({ room_epoch: null, bot_identity: null, status: "disrupted", reason: "bot_error" }),
    }),
    bumpEpoch: async () => ({ kind: "not_updated" }),
    readCurrentMeeting: async () => ({ kind: "found", roomEpoch: 2, status: "ended" }),
    startBot: async () => {
      startCalls += 1
      return { ok: true, data: makeAiStatus({ room_epoch: 3 }) }
    },
  })
  assert.equal(endedRes.action, "skip_not_active")
  assert.equal(endedRes.roomEpoch, 2)
  assert.equal(startCalls, 0)

  // 2. DB write failure on CAS UPDATE
  const writeErrRes = await reconcileActiveMeetingBotStart({
    initialRoomEpoch: 2,
    getStatus: async () => ({
      ok: true,
      data: makeAiStatus({ room_epoch: 2, status: "disrupted", reason: "bot_error" }),
    }),
    bumpEpoch: async () => ({ kind: "error" }),
    readCurrentMeeting: async () => ({ kind: "found", roomEpoch: 2, status: "active" }),
    startBot: async () => {
      startCalls += 1
      return { ok: true, data: makeAiStatus({ room_epoch: 3 }) }
    },
  })
  assert.equal(writeErrRes.action, "skip_db_error")
  assert.equal(writeErrRes.roomEpoch, 2)
  assert.equal(startCalls, 0)

  // 3. DB read failure after 0-row CAS UPDATE
  const readErrRes = await reconcileActiveMeetingBotStart({
    initialRoomEpoch: 2,
    getStatus: async () => ({
      ok: true,
      data: makeAiStatus({ room_epoch: null, bot_identity: null, status: "disrupted", reason: "bot_error" }),
    }),
    bumpEpoch: async () => ({ kind: "not_updated" }),
    readCurrentMeeting: async () => ({ kind: "error" }),
    startBot: async () => {
      startCalls += 1
      return { ok: true, data: makeAiStatus({ room_epoch: 3 }) }
    },
  })
  assert.equal(readErrRes.action, "skip_db_error")
  assert.equal(readErrRes.roomEpoch, 2)
  assert.equal(startCalls, 0)

  // 4. Another concurrent retry already bumped room_epoch while meeting stayed active
  const raceRes = await reconcileActiveMeetingBotStart({
    initialRoomEpoch: 2,
    getStatus: async () => ({
      ok: true,
      data: makeAiStatus({ room_epoch: null, bot_identity: null, status: "disrupted", reason: "bot_error" }),
    }),
    bumpEpoch: async () => ({ kind: "not_updated" }),
    readCurrentMeeting: async () => ({ kind: "found", roomEpoch: 3, status: "active" }),
    startBot: async () => {
      startCalls += 1
      return { ok: true, data: makeAiStatus({ room_epoch: 3 }) }
    },
  })
  assert.equal(raceRes.action, "skip_concurrent_bump")
  assert.equal(raceRes.roomEpoch, 3)
  assert.equal(startCalls, 0)
})

test("reconcileActiveMeetingBotStart bumps epoch and restarts only when bot is confirmed missing/disrupted and CAS succeeds", async () => {
  const startedEpochs: number[] = []
  const res = await reconcileActiveMeetingBotStart({
    initialRoomEpoch: 2,
    getStatus: async () => ({
      ok: true,
      data: makeAiStatus({ room_epoch: null, bot_identity: null, status: "disrupted", reason: "bot_error" }),
    }),
    bumpEpoch: async (expected) => {
      assert.equal(expected, 2)
      return { kind: "updated", roomEpoch: 3, status: "active" }
    },
    readCurrentMeeting: async () => ({ kind: "found", roomEpoch: 3, status: "active" }),
    startBot: async (epoch) => {
      startedEpochs.push(epoch)
      return { ok: true, data: makeAiStatus({ room_epoch: epoch, status: "idle" }) }
    },
  })

  assert.equal(res.action, "restarted")
  assert.equal(res.roomEpoch, 3)
  assert.equal(res.translationStatus, "ready")
  assert.deepEqual(startedEpochs, [3])
})

test("reconcileActiveMeetingBotStart protects in-flight startup, keeps healthy sessions, and preserves bumped epoch if startBot throws", async () => {
  // 1. In-flight starting bot must not be bumped or restarted
  let bumpCalls = 0
  let startCalls = 0
  const startingRes = await reconcileActiveMeetingBotStart({
    initialRoomEpoch: 2,
    getStatus: async () => ({
      ok: true,
      data: makeAiStatus({
        room_epoch: 2,
        status: "disrupted",
        reason: "bot_error",
        starting: true,
      }),
    }),
    bumpEpoch: async () => {
      bumpCalls += 1
      return { kind: "updated", roomEpoch: 3, status: "active" }
    },
    readCurrentMeeting: async () => ({ kind: "found", roomEpoch: 2, status: "active" }),
    startBot: async () => {
      startCalls += 1
      return { ok: true, data: makeAiStatus({ room_epoch: 3 }) }
    },
  })
  assert.equal(startingRes.action, "skip_starting")
  assert.equal(startingRes.roomEpoch, 2)
  assert.equal(bumpCalls, 0)
  assert.equal(startCalls, 0)

  // 2. Healthy same-epoch or higher-epoch bot stays untouched
  for (const epoch of [2, 3]) {
    const healthyRes = await reconcileActiveMeetingBotStart({
      initialRoomEpoch: 2,
      getStatus: async () => ({
        ok: true,
        data: makeAiStatus({ room_epoch: epoch, status: "idle" }),
      }),
      bumpEpoch: async () => {
        bumpCalls += 1
        return { kind: "updated", roomEpoch: epoch + 1, status: "active" }
      },
      readCurrentMeeting: async () => ({ kind: "found", roomEpoch: epoch, status: "active" }),
      startBot: async () => {
        startCalls += 1
        return { ok: true, data: makeAiStatus({ room_epoch: epoch + 1 }) }
      },
    })
    assert.equal(healthyRes.action, "keep_healthy")
    assert.equal(healthyRes.roomEpoch, epoch)
    assert.equal(healthyRes.translationStatus, "ready")
  }
  assert.equal(bumpCalls, 0)
  assert.equal(startCalls, 0)

  // 3. bumpEpoch returning non-active status skips startBot
  const bumpEndedRes = await reconcileActiveMeetingBotStart({
    initialRoomEpoch: 2,
    getStatus: async () => ({
      ok: true,
      data: makeAiStatus({ room_epoch: null, bot_identity: null, status: "disrupted", reason: "bot_error" }),
    }),
    bumpEpoch: async () => ({ kind: "updated", roomEpoch: 3, status: "ended" }),
    readCurrentMeeting: async () => ({ kind: "found", roomEpoch: 3, status: "ended" }),
    startBot: async () => {
      startCalls += 1
      return { ok: true, data: makeAiStatus({ room_epoch: 3 }) }
    },
  })
  assert.equal(bumpEndedRes.action, "skip_not_active")
  assert.equal(startCalls, 0)

  // 4. readCurrentMeeting -> not_found skips startBot
  const notFoundRes = await reconcileActiveMeetingBotStart({
    initialRoomEpoch: 2,
    getStatus: async () => ({
      ok: true,
      data: makeAiStatus({ room_epoch: null, bot_identity: null, status: "disrupted", reason: "bot_error" }),
    }),
    bumpEpoch: async () => ({ kind: "not_updated" }),
    readCurrentMeeting: async () => ({ kind: "not_found" }),
    startBot: async () => {
      startCalls += 1
      return { ok: true, data: makeAiStatus({ room_epoch: 3 }) }
    },
  })
  assert.equal(notFoundRes.action, "skip_db_error")
  assert.equal(startCalls, 0)

  // 5. startBot throwing after CAS commit preserves the bumped epoch (3, not stale 2)
  const thrownRes = await reconcileActiveMeetingBotStart({
    initialRoomEpoch: 2,
    getStatus: async () => ({
      ok: true,
      data: makeAiStatus({ room_epoch: null, bot_identity: null, status: "disrupted", reason: "bot_error" }),
    }),
    bumpEpoch: async () => ({ kind: "updated", roomEpoch: 3, status: "active" }),
    readCurrentMeeting: async () => ({ kind: "found", roomEpoch: 3, status: "active" }),
    startBot: async () => {
      throw new Error("LiveKit token creation failed")
    },
  })
  assert.equal(thrownRes.action, "restarted")
  assert.equal(thrownRes.roomEpoch, 3)
  assert.equal(thrownRes.translationStatus, "disrupted")
})

test("webhook participant_left bot cleanup handles ignored_not_joined and filters expired reservations", () => {
  const nowIso = "2027-01-01T17:30:00.000Z"
  assert.equal(
    buildActiveMeetingMembersFilter(nowIso),
    `state.eq.joined,and(state.eq.reserved,reserved_until.gt.${nowIso})`
  )

  const meetingId = "00000000-0000-4000-8000-000000000901"

  // Normal UI leave (POST /leave already set state='left') arrives as ignored_not_joined
  assert.equal(
    shouldStopLiveBotAfterWebhookLeave({
      eventType: "participant_left",
      finalOutcome: "ignored_not_joined",
      meetingId,
      activeMemberCount: 0,
      countError: null,
    }),
    true
  )

  // Direct LiveKit disconnect arrives as left; ejected leave arrives as ignored_ejected
  assert.equal(
    shouldStopLiveBotAfterWebhookLeave({
      eventType: "participant_left",
      finalOutcome: "left",
      meetingId,
      activeMemberCount: 0,
      countError: null,
    }),
    true
  )
  assert.equal(
    shouldStopLiveBotAfterWebhookLeave({
      eventType: "participant_left",
      finalOutcome: "ignored_ejected",
      meetingId,
      activeMemberCount: 0,
      countError: null,
    }),
    true
  )

  // Must NOT stop bot on DB count error, remaining active/valid-reserved member, other outcomes, or missing meetingId
  assert.equal(
    shouldStopLiveBotAfterWebhookLeave({
      eventType: "participant_left",
      finalOutcome: "ignored_not_joined",
      meetingId,
      activeMemberCount: 0,
      countError: { message: "db timeout" },
    }),
    false
  )
  assert.equal(
    shouldStopLiveBotAfterWebhookLeave({
      eventType: "participant_left",
      finalOutcome: "left",
      meetingId,
      activeMemberCount: 1,
      countError: null,
    }),
    false
  )
  assert.equal(
    shouldStopLiveBotAfterWebhookLeave({
      eventType: "participant_left",
      finalOutcome: "left_other_sid_active",
      meetingId,
      activeMemberCount: 0,
      countError: null,
    }),
    false
  )
  assert.equal(
    shouldStopLiveBotAfterWebhookLeave({
      eventType: "participant_left",
      finalOutcome: "ignored_not_joined",
      meetingId: null,
      activeMemberCount: 0,
      countError: null,
    }),
    false
  )
})

test("grace reconciliation: host never joins -> atomic DB close runs BEFORE stopBot & deleteLiveKitRoom", async () => {
  const reconciler = new LiveGraceReconciler()
  const meetingId = "00000000-0000-4000-8000-000000000911"
  const providerRoom = `rs_${meetingId}`
  const events: string[] = []

  let doneResolve: (() => void) | null = null
  const donePromise = new Promise<void>((resolve) => {
    doneResolve = resolve
  })

  reconciler.schedule({
    meetingId,
    roomEpoch: 1,
    providerRoom,
    delayMs: 15,
    requestId: "req-host-never-joined",
    run: async () => {
      const outcome = await reconcileLiveRoomAfterGrace(
        {
          meetingId,
          roomEpoch: 1,
          providerRoom,
          requestId: "req-host-never-joined",
        },
        {
          tryAtomicClose: async ({ meetingId: id, roomEpoch }) => {
            events.push(`atomicClose:${id}:e${roomEpoch}`)
            return { kind: "ended", providerRoom }
          },
          clearEphemeralStores: (id) => events.push(`clear:${id}`),
          stopBot: async (id) => {
            events.push(`stopBot:${id}`)
          },
          deleteLiveKitRoom: async (pr) => {
            events.push(`deleteLK:${pr}`)
          },
          reschedule: () => {
            events.push("unexpected-reschedule")
          },
        }
      )
      assert.equal(outcome.action, "ended_empty_room")
      doneResolve?.()
    },
  })

  assert.equal(reconciler.hasPending(meetingId), true)
  await donePromise
  assert.equal(reconciler.hasPending(meetingId), false)
  // Atomic DB transition MUST happen BEFORE stopBot and deleteLiveKitRoom.
  assert.deepEqual(events, [
    `atomicClose:${meetingId}:e1`,
    `clear:${meetingId}`,
    `stopBot:${meetingId}`,
    `deleteLK:${providerRoom}`,
  ])
})

test("grace reconciliation: pending reservation expires without new webhook -> reschedules then closes room", async () => {
  const meetingId = "00000000-0000-4000-8000-000000000912"
  const providerRoom = `rs_${meetingId}`
  const baseNowMs = Date.parse("2027-01-02T05:00:00.000Z")
  const reservedUntilIso = "2027-01-02T05:00:25.000Z"

  assert.equal(
    computeReservationExpiryDelayMs(reservedUntilIso, baseNowMs),
    26_000
  )

  const events: string[] = []
  let rescheduleCall: { delayMs: number; nextErrorAttempt: number } | null = null

  // Pass 1: reservation still valid (25s left) -> reschedules without touching bot or LiveKit.
  const first = await reconcileLiveRoomAfterGrace(
    {
      meetingId,
      roomEpoch: 2,
      providerRoom,
      requestId: "req-res-exp-1",
    },
    {
      nowMs: () => baseNowMs,
      tryAtomicClose: async () => ({
        kind: "pending_reservation",
        latestReservedUntilIso: reservedUntilIso,
      }),
      clearEphemeralStores: () => events.push("clear"),
      stopBot: async () => {
        events.push("stopBot")
      },
      deleteLiveKitRoom: async () => {
        events.push("deleteLK")
      },
      reschedule: (delayMs, nextErrorAttempt) => {
        rescheduleCall = { delayMs, nextErrorAttempt }
      },
    }
  )
  assert.equal(first.action, "rescheduled_for_reservation_expiry")
  assert.deepEqual(rescheduleCall, { delayMs: 26_000, nextErrorAttempt: 0 })
  assert.equal(events.length, 0)

  // Pass 2: after 26s, no new webhook arrived; atomic close succeeds -> stops bot & deletes LiveKit room.
  const second = await reconcileLiveRoomAfterGrace(
    {
      meetingId,
      roomEpoch: 2,
      providerRoom,
      requestId: "req-res-exp-2",
    },
    {
      nowMs: () => baseNowMs + 26_000,
      tryAtomicClose: async () => {
        events.push("atomicClose")
        return { kind: "ended", providerRoom }
      },
      clearEphemeralStores: () => events.push("clear"),
      stopBot: async () => {
        events.push("stopBot")
      },
      deleteLiveKitRoom: async () => {
        events.push("deleteLK")
      },
      reschedule: () => {
        events.push("unexpected-reschedule")
      },
    }
  )
  assert.equal(second.action, "ended_empty_room")
  assert.deepEqual(events, ["atomicClose", "clear", "stopBot", "deleteLK"])
})

test("grace reconciliation: participant returning during in-flight callback & stale epoch never stop bot or delete room", async () => {
  assert.equal(LIVE_HOST_GRACE_MS, 90_000)
  const reconciler = new LiveGraceReconciler()
  const meetingId = "00000000-0000-4000-8000-000000000913"
  const providerRoom = `rs_${meetingId}`
  let timerFired = false

  // 1. Host returns before 90s -> webhook cancels timer cleanly.
  reconciler.schedule({
    meetingId,
    roomEpoch: 1,
    providerRoom,
    delayMs: 30,
    requestId: "req-host-returns",
    run: async () => {
      timerFired = true
    },
  })
  assert.equal(reconciler.hasPending(meetingId), true)
  reconciler.cancel(meetingId)
  assert.equal(reconciler.hasPending(meetingId), false)
  await new Promise((r) => setTimeout(r, 50))
  assert.equal(timerFired, false)

  // 2. Participant returns while timer callback is already in-flight -> atomic DB check rejects close.
  const events: string[] = []
  let releaseAtomicRpc: (() => void) | null = null
  const inFlightPromise = reconcileLiveRoomAfterGrace(
    {
      meetingId,
      roomEpoch: 1,
      providerRoom,
      requestId: "req-concurrent-return",
    },
    {
      tryAtomicClose: async () => {
        await new Promise<void>((resolve) => {
          releaseAtomicRpc = resolve
        })
        return { kind: "skip_humans_present", joinedCount: 1 }
      },
      clearEphemeralStores: () => events.push("clear"),
      stopBot: async () => {
        events.push("stopBot")
      },
      deleteLiveKitRoom: async () => {
        events.push("deleteLK")
      },
      reschedule: () => events.push("reschedule"),
    }
  )
  // Simulate cancel arriving while callback is already running; atomic RPC resolves with humans present.
  reconciler.cancel(meetingId)
  releaseAtomicRpc!()
  const presentOutcome = await inFlightPromise
  assert.equal(presentOutcome.action, "skip_humans_present")
  assert.equal(events.length, 0)

  // 3. Stale epoch timer must NOT close a newer room_epoch.
  const staleOutcome = await reconcileLiveRoomAfterGrace(
    {
      meetingId,
      roomEpoch: 1,
      providerRoom,
      requestId: "req-stale-epoch",
    },
    {
      tryAtomicClose: async () => ({ kind: "skip_epoch_mismatch" }),
      clearEphemeralStores: () => events.push("clear"),
      stopBot: async () => {
        events.push("stopBot")
      },
      deleteLiveKitRoom: async () => {
        events.push("deleteLK")
      },
      reschedule: () => events.push("reschedule"),
    }
  )
  assert.equal(staleOutcome.action, "skip_epoch_mismatch")
  assert.equal(events.length, 0)
})

test("grace reconciliation: RPC failure never touches bot or LiveKit and schedules bounded retries", async () => {
  const meetingId = "00000000-0000-4000-8000-000000000914"
  const providerRoom = `rs_${meetingId}`
  const sideEffects: string[] = []
  const retries: Array<{ delayMs: number; nextErrorAttempt: number }> = []

  // Attempts 0, 1, 2 -> reschedule bounded retries (up to MAX_GRACE_ERROR_RETRIES = 3)
  for (let attempt = 0; attempt < MAX_GRACE_ERROR_RETRIES; attempt++) {
    const res = await reconcileLiveRoomAfterGrace(
      {
        meetingId,
        roomEpoch: 1,
        providerRoom,
        requestId: `req-rpc-err-${attempt}`,
        errorAttempt: attempt,
      },
      {
        tryAtomicClose: async () => {
          if (attempt === 1) throw new Error("transient network error")
          return { kind: "error" }
        },
        clearEphemeralStores: () => sideEffects.push("clear"),
        stopBot: async () => {
          sideEffects.push("stopBot")
        },
        deleteLiveKitRoom: async () => {
          sideEffects.push("deleteLK")
        },
        reschedule: (delayMs, nextErrorAttempt) => {
          retries.push({ delayMs, nextErrorAttempt })
        },
      }
    )
    assert.equal(res.action, "rescheduled_after_error")
  }

  assert.equal(retries.length, MAX_GRACE_ERROR_RETRIES)
  assert.deepEqual(retries, [
    { delayMs: GRACE_ERROR_RETRY_DELAY_MS, nextErrorAttempt: 1 },
    { delayMs: GRACE_ERROR_RETRY_DELAY_MS, nextErrorAttempt: 2 },
    { delayMs: GRACE_ERROR_RETRY_DELAY_MS, nextErrorAttempt: 3 },
  ])
  assert.equal(sideEffects.length, 0)

  // Attempt 3 (exhausted) -> stops retrying cleanly without touching bot or LiveKit.
  const exhausted = await reconcileLiveRoomAfterGrace(
    {
      meetingId,
      roomEpoch: 1,
      providerRoom,
      requestId: "req-rpc-err-exhausted",
      errorAttempt: MAX_GRACE_ERROR_RETRIES,
    },
    {
      tryAtomicClose: async () => ({ kind: "error" }),
      clearEphemeralStores: () => sideEffects.push("clear"),
      stopBot: async () => {
        sideEffects.push("stopBot")
      },
      deleteLiveKitRoom: async () => {
        sideEffects.push("deleteLK")
      },
      reschedule: () => {
        sideEffects.push("unexpected-retry")
      },
    }
  )
  assert.equal(exhausted.action, "skip_error_exhausted")
  assert.equal(sideEffects.length, 0)
})

test("LiveGraceReconciler generation guard prevents zombie timers after cancel() and protects fresh 90s timers from stale reschedules", async () => {
  const reconciler = new LiveGraceReconciler()
  const meetingId = "00000000-0000-4000-8000-000000000915"
  let releaseFirstRpc: (() => void) | null = null
  let firstStartedResolve: (() => void) | null = null
  const firstStarted = new Promise<void>((resolve) => {
    firstStartedResolve = resolve
  })
  let firstFinishedResolve: (() => void) | null = null
  const firstFinished = new Promise<void>((resolve) => {
    firstFinishedResolve = resolve
  })

  // Case 1: cancel() arrives while timer #1 callback is awaiting DB -> reschedule MUST be dropped (no zombie timer).
  reconciler.schedule({
    meetingId,
    roomEpoch: 1,
    delayMs: 10,
    requestId: "req-gen-1",
    run: async (myGen) => {
      firstStartedResolve?.()
      await new Promise<void>((resolve) => {
        releaseFirstRpc = resolve
      })
      const armed = reconciler.schedule({
        meetingId,
        roomEpoch: 1,
        delayMs: 20,
        requestId: "req-gen-1-retry",
        expectedGeneration: myGen,
        run: async () => {},
      })
      assert.equal(armed, null)
      firstFinishedResolve?.()
    },
  })

  await firstStarted
  reconciler.cancel(meetingId)
  releaseFirstRpc!()
  await firstFinished
  assert.equal(reconciler.hasPending(meetingId), false)

  // Case 2: fresh 90s timer #2 (same roomEpoch) is scheduled while timer #1 is in flight -> stale 2s reschedule MUST NOT overwrite timer #2.
  let releaseOldRpc: (() => void) | null = null
  let oldStartedResolve: (() => void) | null = null
  const oldStarted = new Promise<void>((resolve) => {
    oldStartedResolve = resolve
  })
  let oldFinishedResolve: (() => void) | null = null
  const oldFinished = new Promise<void>((resolve) => {
    oldFinishedResolve = resolve
  })
  let staleFired = false

  reconciler.schedule({
    meetingId,
    roomEpoch: 2,
    delayMs: 10,
    requestId: "req-old-in-flight",
    run: async (oldGen) => {
      oldStartedResolve?.()
      await new Promise<void>((resolve) => {
        releaseOldRpc = resolve
      })
      const armed = reconciler.schedule({
        meetingId,
        roomEpoch: 2,
        delayMs: 15,
        requestId: "req-stale-2s",
        expectedGeneration: oldGen,
        run: async () => {
          staleFired = true
        },
      })
      assert.equal(armed, null)
      oldFinishedResolve?.()
    },
  })

  await oldStarted
  const freshGen = reconciler.schedule({
    meetingId,
    roomEpoch: 2,
    delayMs: 60_000,
    requestId: "req-fresh-90s",
    run: async () => {},
  })
  assert.ok(freshGen !== null)
  releaseOldRpc!()
  await oldFinished

  await new Promise((r) => setTimeout(r, 40))
  assert.equal(staleFired, false)
  assert.equal(reconciler.hasPending(meetingId), true)
  assert.equal(reconciler.getGeneration(meetingId), freshGen)
  reconciler.clearAll()
})

test("cross-instance epoch-pinned fallback via reconcileWebhookParticipantLeft: forced member-read failure on epoch 1 cannot close bumped epoch 2, while unchanged epoch 1 cleans up after DB recovers", async () => {
  const meetingId = "00000000-0000-4000-8000-000000000916"
  const providerRoom = `rs_${meetingId}`

  // Separate reconciler instance A simulates a different web worker holding the epoch-1 fallback timer.
  const processA = new LiveGraceReconciler()
  let currentDbEpoch = 1
  let dbActive = true
  let slotUnlocked = false
  const sideEffects: string[] = []

  let bumpedDoneResolve: (() => void) | null = null
  const bumpedDone = new Promise<void>((resolve) => {
    bumpedDoneResolve = resolve
  })

  // Guard: invalid epoch <= 0 is rejected by schedule()
  assert.equal(
    processA.schedule({
      meetingId,
      roomEpoch: 0,
      providerRoom,
      delayMs: 5,
      requestId: "req-invalid-epoch",
      run: async () => {},
    }),
    null
  )

  // 1. Force member read failure right after participant_left on epoch 1 through the real webhook handler.
  const hookRes1 = await reconcileWebhookParticipantLeft(
    {
      eventType: "participant_left",
      finalOutcome: "left",
      meetingId,
      roomName: providerRoom,
      eventRoomEpoch: 1,
      requestId: "req-epoch1-fallback-bumped",
      graceDelayMs: 25,
    },
    {
      readActiveMembers: async () => ({ ok: false, error: new Error("transient member read failure") }),
      readMeeting: async () => {
        throw new Error("should not be called after member read failure")
      },
      scheduleGrace: (s) => {
        processA.schedule({
          meetingId: s.meetingId,
          roomEpoch: s.roomEpoch,
          providerRoom: s.providerRoom,
          delayMs: s.delayMs,
          requestId: s.requestId,
          run: async () => {
            const outcome = await reconcileLiveRoomAfterGrace(
              {
                meetingId: s.meetingId,
                roomEpoch: s.roomEpoch,
                providerRoom: s.providerRoom,
                requestId: s.requestId,
              },
              {
                tryAtomicClose: async ({ roomEpoch }) => {
                  if (!dbActive) return { kind: "skip_not_active" }
                  if (roomEpoch !== currentDbEpoch) {
                    return { kind: "skip_epoch_mismatch" }
                  }
                  dbActive = false
                  slotUnlocked = true
                  return { kind: "ended", providerRoom }
                },
                clearEphemeralStores: () => sideEffects.push("clear"),
                stopBot: async () => {
                  sideEffects.push("stopBot")
                },
                deleteLiveKitRoom: async () => {
                  sideEffects.push("deleteLK")
                },
                reschedule: () => {
                  sideEffects.push("reschedule")
                },
              }
            )
            assert.equal(outcome.action, "skip_epoch_mismatch")
            bumpedDoneResolve?.()
          },
        })
      },
      stopBot: async () => {
        sideEffects.push("unexpected-immediate-stopBot")
      },
    }
  )
  assert.deepEqual(hookRes1, { action: "scheduled_grace_fallback", roomEpoch: 1 })

  // Start bumps meeting to epoch 2 before processA's old timer fires!
  currentDbEpoch = 2
  await bumpedDone
  assert.equal(dbActive, true)
  assert.equal(slotUnlocked, false)
  assert.equal(sideEffects.length, 0)

  // 2. Concurrent epoch advance before mRow read (eventRoomEpoch=1, mRow.room_epoch=2):
  // pre-existing epoch-2 timer owned by start MUST remain completely intact (same generation).
  const startEpoch2Gen = processA.schedule({
    meetingId,
    roomEpoch: 2,
    providerRoom,
    delayMs: 60_000,
    requestId: "req-start-epoch2-timer",
    run: async () => {},
  })
  assert.ok(startEpoch2Gen !== null)

  const staleAdvanceRes = await reconcileWebhookParticipantLeft(
    {
      eventType: "participant_left",
      finalOutcome: "ignored_not_joined",
      meetingId,
      roomName: providerRoom,
      eventRoomEpoch: 1,
      requestId: "req-stale-epoch-advance",
      graceDelayMs: 25,
    },
    {
      readActiveMembers: async () => ({ ok: true, rows: [] }),
      readMeeting: async () => ({
        ok: true,
        row: { status: "active", room_epoch: 2, provider_room: providerRoom },
      }),
      scheduleGrace: (s) => {
        processA.schedule({
          meetingId: s.meetingId,
          roomEpoch: s.roomEpoch,
          providerRoom: s.providerRoom,
          delayMs: s.delayMs,
          requestId: s.requestId,
          run: async () => {},
        })
        sideEffects.push("unexpected-overwrite-epoch2")
      },
      stopBot: async () => {
        sideEffects.push("unexpected-stopBot")
      },
    }
  )
  assert.deepEqual(staleAdvanceRes, {
    action: "skip_epoch_advanced",
    eventRoomEpoch: 1,
    currentRoomEpoch: 2,
  })
  assert.equal(processA.getGeneration(meetingId), startEpoch2Gen)
  assert.equal(processA.hasPending(meetingId), true)
  assert.equal(sideEffects.length, 0)
  processA.clearAll()

  // 2b. Matching active epoch (eventRoomEpoch=1, mRow.room_epoch=1) schedules grace timer cleanly.
  const scheduledForEpoch1: number[] = []
  const matchingRes = await reconcileWebhookParticipantLeft(
    {
      eventType: "participant_left",
      finalOutcome: "left",
      meetingId,
      roomName: providerRoom,
      eventRoomEpoch: 1,
      requestId: "req-matching-epoch1",
      graceDelayMs: 25,
    },
    {
      readActiveMembers: async () => ({ ok: true, rows: [] }),
      readMeeting: async () => ({
        ok: true,
        row: { status: "active", room_epoch: 1, provider_room: providerRoom },
      }),
      scheduleGrace: (s) => {
        scheduledForEpoch1.push(s.roomEpoch)
      },
      stopBot: async () => {
        sideEffects.push("unexpected-stopBot")
      },
    }
  )
  assert.deepEqual(matchingRes, { action: "scheduled_grace", roomEpoch: 1 })
  assert.deepEqual(scheduledForEpoch1, [1])
  assert.equal(sideEffects.length, 0)

  // 3. Repeat WITHOUT epoch bump (meeting stays at epoch 1) -> once DB recovers, cleanup closes room & unlocks slot!
  currentDbEpoch = 1
  const processB = new LiveGraceReconciler()
  let cleanDoneResolve: (() => void) | null = null
  const cleanDone = new Promise<void>((resolve) => {
    cleanDoneResolve = resolve
  })

  const hookRes2 = await reconcileWebhookParticipantLeft(
    {
      eventType: "participant_left",
      finalOutcome: "ignored_ejected",
      meetingId,
      roomName: providerRoom,
      eventRoomEpoch: 1,
      requestId: "req-epoch1-fallback-recover",
      graceDelayMs: 15,
    },
    {
      readActiveMembers: async () => ({ ok: false, error: new Error("transient DB outage") }),
      readMeeting: async () => ({ ok: false, error: new Error("unreachable") }),
      scheduleGrace: (s) => {
        processB.schedule({
          meetingId: s.meetingId,
          roomEpoch: s.roomEpoch,
          providerRoom: s.providerRoom,
          delayMs: s.delayMs,
          requestId: s.requestId,
          run: async () => {
            const outcome = await reconcileLiveRoomAfterGrace(
              {
                meetingId: s.meetingId,
                roomEpoch: s.roomEpoch,
                providerRoom: s.providerRoom,
                requestId: s.requestId,
              },
              {
                tryAtomicClose: async ({ roomEpoch }) => {
                  if (!dbActive) return { kind: "skip_not_active" }
                  if (roomEpoch !== currentDbEpoch) {
                    return { kind: "skip_epoch_mismatch" }
                  }
                  dbActive = false
                  slotUnlocked = true
                  return { kind: "ended", providerRoom }
                },
                clearEphemeralStores: () => sideEffects.push("clear"),
                stopBot: async () => {
                  sideEffects.push("stopBot")
                },
                deleteLiveKitRoom: async () => {
                  sideEffects.push("deleteLK")
                },
                reschedule: () => {
                  sideEffects.push("reschedule")
                },
              }
            )
            assert.equal(outcome.action, "ended_empty_room")
            cleanDoneResolve?.()
          },
        })
      },
      stopBot: async () => {
        sideEffects.push("unexpected-immediate-stopBot")
      },
    }
  )
  assert.deepEqual(hookRes2, { action: "scheduled_grace_fallback", roomEpoch: 1 })

  await cleanDone
  assert.equal(dbActive, false)
  assert.equal(slotUnlocked, true)
  assert.deepEqual(sideEffects, ["clear", "stopBot", "deleteLK"])
})
