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

  // Direct LiveKit disconnect arrives as left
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
