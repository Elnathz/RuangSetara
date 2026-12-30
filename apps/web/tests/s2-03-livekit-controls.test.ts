import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import test from "node:test"
import { AccessToken } from "livekit-server-sdk"

import { HandRaiseStore } from "../lib/server/hand-raise-store.ts"
import {
  isLiveKitNotFoundError,
  verifyAndParseLiveKitWebhook,
} from "../lib/server/livekit.ts"
import {
  parseWebhookEventTimestamp,
  readTextWithByteLimit,
  validateEjectInput,
  validateHandRaiseInput,
} from "../lib/server/meeting-controls-validation.ts"

const MIGRATION_PATH = resolve(
  import.meta.dirname,
  "../../../supabase/migrations/20261229000005_livekit_webhook_and_eject_rpcs.sql"
)

const TEST_KEY = "APIkeyWebhookSynthetic"
const TEST_SECRET = "SecretWebhookSyntheticWithSufficientEntropy12345"

async function signWebhookBody(
  body: string,
  apiKey = TEST_KEY,
  apiSecret = TEST_SECRET
): Promise<string> {
  const token = new AccessToken(apiKey, apiSecret, { ttl: 60 })
  token.sha256 = createHash("sha256").update(body).digest("base64")
  return token.toJwt()
}

test("SQL migration enforces strict service_role webhook isolation, RLS, lock order, and eject guards", () => {
  const sql = readFileSync(MIGRATION_PATH, "utf8")

  assert.match(sql, /ALTER TABLE public\.meeting_members\s+ADD COLUMN IF NOT EXISTS last_provider_event_at timestamptz/)
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.livekit_webhook_events/)
  assert.match(sql, /ALTER TABLE public\.livekit_webhook_events ENABLE ROW LEVEL SECURITY/)
  assert.match(sql, /ALTER TABLE public\.livekit_webhook_events FORCE ROW LEVEL SECURITY/)
  assert.match(sql, /REVOKE ALL ON public\.livekit_webhook_events FROM PUBLIC, anon, authenticated/)

  // Webhook processor & kick-completion MUST be service_role only (never callable by authenticated/anon)
  assert.match(
    sql,
    /REVOKE EXECUTE ON FUNCTION public\.process_livekit_webhook_event\(text, text, text, text, timestamptz, text\)\s+FROM PUBLIC, anon, authenticated/
  )
  assert.match(
    sql,
    /GRANT EXECUTE ON FUNCTION public\.process_livekit_webhook_event\(text, text, text, text, timestamptz, text\)\s+TO service_role/
  )
  assert.match(
    sql,
    /REVOKE EXECUTE ON FUNCTION public\.mark_livekit_webhook_kick_completed\(text\)\s+FROM PUBLIC, anon, authenticated/
  )
  assert.match(
    sql,
    /GRANT EXECUTE ON FUNCTION public\.mark_livekit_webhook_kick_completed\(text\)\s+TO service_role/
  )

  // Eject RPC blocks self-eject, non-host, and non-active rooms
  assert.match(sql, /IF p_target_user_id = v_uid THEN/)
  assert.match(sql, /IF v_meeting\.host_id <> v_uid THEN/)
  assert.match(sql, /IF v_meeting\.status <> 'active' THEN/)

  // Webhook ignores bot, blocks unauthorized/ejected/full/ended joins, supports kick retry & per-SID ledger
  assert.match(sql, /rs-bot-%/)
  assert.match(sql, /duplicate_kick_retry/)
  assert.match(sql, /duplicate_kick_superseded/)
  assert.match(sql, /room_ended_blocked/)
  assert.match(sql, /joined_concurrent_sid/)
  assert.match(sql, /unauthorized_blocked/)
  assert.match(sql, /ejected_blocked/)
  assert.match(sql, /room_full_blocked/)
  assert.match(sql, /ignored_not_joined/)
  assert.match(sql, /ignored_stale/)
  assert.match(sql, /left_ambiguous_reconcile/)
  assert.match(sql, /reconcile_livekit_participant_absent/)
  assert.match(
    sql,
    /IF v_sid IS NULL\s+OR v_open_null_joins > 0\s+OR v_unmatched_null_leaves > 0 THEN\s+v_outcome := 'left_ambiguous_reconcile';/
  )
  assert.match(sql, /idx_livekit_webhook_events_sid_lookup/)

  // Epoch-bound provider_room prevents stale room_finished from ending newer active sessions
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.start_meeting_with_lock/)
  assert.match(sql, /'rs-room-' \|\| p_meeting_id::text \|\| '-e' \|\| v_next_epoch::text/)
  const rollbackOverride = sql.match(/CREATE OR REPLACE FUNCTION public\.rollback_meeting_start[\s\S]*?\$\$;/i)
  assert.ok(rollbackOverride, "Missing rollback_meeting_start override in 000005")
  assert.match(rollbackOverride[0], /provider_room = NULL/)
  assert.doesNotMatch(rollbackOverride[0], /room_epoch\s*=/)
})

test("verifyAndParseLiveKitWebhook accepts valid signature and rejects tampered body, wrong secret, or missing header", async () => {
  const payload = JSON.stringify({
    id: "EV_0001",
    event: "participant_joined",
    createdAt: "1798542900",
    room: { name: "rs-room-00000000-0000-4000-8000-000000000101" },
    participant: { identity: "00000000-0000-4000-8000-000000000302" },
  })
  const authHeader = await signWebhookBody(payload)

  const parsed = await verifyAndParseLiveKitWebhook(payload, authHeader, {
    apiKey: TEST_KEY,
    apiSecret: TEST_SECRET,
  })
  assert.equal(parsed.id, "EV_0001")
  assert.equal(parsed.event, "participant_joined")
  assert.equal(parsed.room?.name, "rs-room-00000000-0000-4000-8000-000000000101")
  assert.equal(parsed.participant?.identity, "00000000-0000-4000-8000-000000000302")

  const tamperedBody = payload.replace("EV_0001", "EV_9999")
  await assert.rejects(() =>
    verifyAndParseLiveKitWebhook(tamperedBody, authHeader, {
      apiKey: TEST_KEY,
      apiSecret: TEST_SECRET,
    })
  )

  const wrongSecretHeader = await signWebhookBody(payload, TEST_KEY, "WrongSecretValueWithSufficientEntropy999999")
  await assert.rejects(() =>
    verifyAndParseLiveKitWebhook(payload, wrongSecretHeader, {
      apiKey: TEST_KEY,
      apiSecret: TEST_SECRET,
    })
  )

  await assert.rejects(() =>
    verifyAndParseLiveKitWebhook(payload, "", {
      apiKey: TEST_KEY,
      apiSecret: TEST_SECRET,
    })
  )
})

test("validateEjectInput and validateHandRaiseInput enforce strict allowlists and anti-spoof", () => {
  const validEject = validateEjectInput({
    target_user_id: "00000000-0000-4000-8000-000000000302",
  })
  assert.equal(validEject.ok, true)

  assert.equal(validateEjectInput({ target_user_id: "bad-id" }).ok, false)
  assert.equal(
    validateEjectInput({
      target_user_id: "00000000-0000-4000-8000-000000000302",
      host_id: "00000000-0000-4000-8000-000000000301",
    }).ok,
    false
  )

  assert.deepEqual(validateHandRaiseInput({ raised: true }), {
    ok: true,
    data: { raised: true },
  })
  assert.deepEqual(validateHandRaiseInput({ raised: false }), {
    ok: true,
    data: { raised: false },
  })
  assert.equal(validateHandRaiseInput({ raised: "true" }).ok, false)
  assert.equal(
    validateHandRaiseInput({
      raised: true,
      user_id: "00000000-0000-4000-8000-000000000302",
    }).ok,
    false
  )
})

test("parseWebhookEventTimestamp handles bigint, number, string, and invalid timestamps", () => {
  assert.equal(parseWebhookEventTimestamp(BigInt(1798542900)), "2026-12-29T11:15:00.000Z")
  assert.equal(parseWebhookEventTimestamp(1798542900), "2026-12-29T11:15:00.000Z")
  assert.equal(parseWebhookEventTimestamp("1798542900"), "2026-12-29T11:15:00.000Z")
  assert.equal(parseWebhookEventTimestamp(0.5), null)
  assert.equal(parseWebhookEventTimestamp(BigInt(0)), null)
  assert.equal(parseWebhookEventTimestamp(-5), null)
  assert.equal(parseWebhookEventTimestamp("invalid"), null)
  assert.equal(parseWebhookEventTimestamp(undefined), null)
})

test("isLiveKitNotFoundError matches only 404/not_found and surfaces transient/auth failures", () => {
  assert.equal(isLiveKitNotFoundError({ status: 404 }), true)
  assert.equal(isLiveKitNotFoundError({ code: "not_found" }), true)
  assert.equal(isLiveKitNotFoundError({ status: 401, code: "unauthenticated" }), false)
  assert.equal(isLiveKitNotFoundError({ status: 500, code: "internal" }), false)
  assert.equal(isLiveKitNotFoundError(new Error("network timeout")), false)
  assert.equal(isLiveKitNotFoundError(null), false)
})

test("readTextWithByteLimit reads valid chunked body and aborts oversized stream without buffering all bytes", async () => {
  let chunksProduced = 0
  const okStream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('{"ok":'))
      controller.enqueue(new TextEncoder().encode("true}"))
      controller.close()
    },
  })
  const okRes = await readTextWithByteLimit(
    new Request("https://example.test/webhook", {
      method: "POST",
      body: okStream,
      duplex: "half",
    } as RequestInit),
    16
  )
  assert.deepEqual(okRes, { ok: true, text: '{"ok":true}' })

  const hugeStream = new ReadableStream<Uint8Array>({
    pull(controller) {
      chunksProduced += 1
      controller.enqueue(new Uint8Array(64))
      if (chunksProduced >= 100) {
        controller.close()
      }
    },
  })
  const overRes = await readTextWithByteLimit(
    new Request("https://example.test/webhook", {
      method: "POST",
      body: hugeStream,
      duplex: "half",
    } as RequestInit),
    100
  )
  assert.deepEqual(overRes, { ok: false })
  assert.ok(chunksProduced < 10, `Expected early abort, got ${chunksProduced} chunks`)
})

test("HandRaiseStore tracks FIFO hands, clears on lower/eject/end, and enforces room cap & TTL", () => {
  const store = new HandRaiseStore()
  const room = "00000000-0000-4000-8000-000000000101"
  const userA = "00000000-0000-4000-8000-000000000302"
  const userB = "00000000-0000-4000-8000-000000000303"
  const t0 = 1_700_000_000_000

  const r1 = store.setHand(
    { roomId: room, userId: userA, displayName: "Siswa A", raised: true },
    t0
  )
  assert.equal(r1.entry.raised, true)
  assert.equal(r1.raisedHands.length, 1)

  const r2 = store.setHand(
    { roomId: room, userId: userB, displayName: "Siswa B", raised: true },
    t0 + 1_000
  )
  assert.deepEqual(
    r2.raisedHands.map((h) => h.user_id),
    [userA, userB]
  )

  store.clearUser(room, userA)
  assert.deepEqual(
    store.listRaisedHands(room, t0 + 1_500).map((h) => h.user_id),
    [userB]
  )

  store.setHand(
    { roomId: room, userId: userB, displayName: "Siswa B", raised: false },
    t0 + 2_000
  )
  assert.deepEqual(store.listRaisedHands(room, t0 + 2_000), [])

  // Lowering hand on non-existent room must not evict an active room when at 200 cap
  const lowerMissing = store.setHand(
    {
      roomId: "room-missing",
      userId: userA,
      displayName: "Siswa A",
      raised: false,
    },
    t0 + 2_010
  )
  assert.equal(lowerMissing.ok, true)

  // Room cap 200 and idle TTL pruning
  for (let i = 0; i < 201; i++) {
    store.setHand(
      {
        roomId: `room-${i}`,
        userId: userA,
        displayName: "Siswa A",
        raised: true,
      },
      t0 + i * 10
    )
  }
  assert.equal(store.listRaisedHands("room-0", t0 + 2_100).length, 0)
  assert.equal(store.listRaisedHands("room-200", t0 + 2_100).length, 1)

  // Lowering on missing room while at full 200 must keep room-1 intact
  store.setHand(
    { roomId: "room-nonexistent", userId: userA, displayName: "Siswa A", raised: false },
    t0 + 2_500
  )
  assert.equal(store.listRaisedHands("room-1", t0 + 2_500).length, 1)

  // Max 11 hands per room reports ok=false instead of lying raised=true
  for (let i = 0; i < 11; i++) {
    const okRes = store.setHand(
      { roomId: "room-cap", userId: `u-${i}`, displayName: `U${i}`, raised: true },
      t0 + 3_000 + i
    )
    assert.equal(okRes.ok, true)
  }
  const twelfth = store.setHand(
    { roomId: "room-cap", userId: "u-11", displayName: "U11", raised: true },
    t0 + 3_100
  )
  assert.equal(twelfth.ok, false)
  assert.equal(twelfth.entry.raised, false)

  // listRaisedHands keeps room alive within 5h TTL and prunes expired rooms after 5h
  assert.equal(
    store.listRaisedHands("room-200", t0 + 4 * 60 * 60 * 1_000).length,
    1
  )
  assert.equal(
    store.listRaisedHands("room-200", t0 + 6 * 60 * 60 * 1_000).length,
    0
  )

  store.clearRoom("room-cap")
  assert.deepEqual(store.listRaisedHands("room-cap", t0 + 3_200), [])
})

test("HandRaiseStore normalizes UUID casing, prevents casing-variant eviction DoS, and preserves FIFO on re-raise", () => {
  const store = new HandRaiseStore()
  const roomLower = "00000000-0000-4000-8000-abcdef000101"
  const roomUpper = roomLower.toUpperCase()
  const userA = "00000000-0000-4000-8000-abcdef000301"
  const userB = "00000000-0000-4000-8000-abcdef000302"
  const t0 = 1_700_000_000_000

  store.setHand({ roomId: roomLower, userId: userA, displayName: "A", raised: true }, t0)
  store.setHand({ roomId: roomUpper, userId: userB.toUpperCase(), displayName: "B", raised: true }, t0 + 1_000)

  // Re-raising by A must NOT push A behind B in FIFO order
  const reRaised = store.setHand(
    { roomId: roomUpper, userId: userA.toUpperCase(), displayName: "A", raised: true },
    t0 + 2_000
  )
  assert.deepEqual(
    reRaised.raisedHands.map((h) => h.user_id),
    [userA, userB]
  )

  // 200 casing variants of the same room UUID map to 1 bucket and cannot evict active hands
  for (let i = 0; i < 205; i++) {
    const hex = (i % 2 === 0 ? roomUpper : roomLower)
    store.setHand(
      { roomId: hex, userId: userA, displayName: "A", raised: true },
      t0 + 3_000 + i
    )
  }
  assert.equal(store.listRaisedHands(roomLower, t0 + 4_000).length, 2)

  // clearRoom with lowercase clears bucket created/updated with uppercase
  store.clearRoom(roomLower)
  assert.deepEqual(store.listRaisedHands(roomUpper, t0 + 4_500), [])
})

test("GET /api/v1/meetings/[id]/snapshot exposes active-roster filtered raised_hands for passive host", () => {
  const snapshotPath = resolve(
    import.meta.dirname,
    "../app/api/v1/meetings/[id]/snapshot/route.ts"
  )
  const routeSrc = readFileSync(snapshotPath, "utf8")
  assert.match(routeSrc, /handRaiseStore\s*\.listRaisedHands\(meeting\.id\)/)
  assert.match(routeSrc, /raised_hands:\s*raisedHands/)

  const store = new HandRaiseStore()
  const roomId = "00000000-0000-4000-8000-abcdef000501"
  const participantId = "00000000-0000-4000-8000-abcdef000502"
  const t0 = 1_700_000_000_000

  // Participant raises hand -> passive host reads shared list without posting /hand
  store.setHand(
    { roomId, userId: participantId, displayName: "Peserta A", raised: true },
    t0
  )
  const raised = store.listRaisedHands(roomId, t0 + 1_000)
  assert.equal(raised.length, 1)
  assert.equal(raised[0].user_id, participantId)
  assert.equal(raised[0].raised, true)

  // Participant lowers hand -> passive host sees empty list on next snapshot
  store.setHand(
    { roomId, userId: participantId, displayName: "Peserta A", raised: false },
    t0 + 2_000
  )
  assert.deepEqual(store.listRaisedHands(roomId, t0 + 3_000), [])
})
