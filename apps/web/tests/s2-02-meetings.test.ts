import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import test from "node:test"

import {
  buildProviderRoomName,
  createLiveKitJoinToken,
} from "../lib/server/livekit.ts"
import {
  generateMeetingCode,
  isValidMeetingCode,
  isValidUuid,
  normalizeMeetingCode,
  validateCreateMeetingInput,
  validatePatchMeetingInput,
} from "../lib/server/meeting-validation.ts"

const RPC_MIGRATION_PATH = resolve(
  import.meta.dirname,
  "../../../supabase/migrations/20261229000002_meeting_rpc_helpers.sql"
)

test("SQL RPC migration defines all 7 atomic meeting helpers with hardened search_path", () => {
  const sql = readFileSync(RPC_MIGRATION_PATH, "utf8")
  const requiredFns = [
    "public.resolve_meeting_by_code",
    "public.start_meeting_with_lock",
    "public.rollback_meeting_start",
    "public.reserve_meeting_seat",
    "public.end_meeting_with_unlock",
    "public.leave_meeting_self",
    "public.hide_meeting_history_self",
  ]
  for (const fn of requiredFns) {
    assert.match(sql, new RegExp(`CREATE OR REPLACE FUNCTION ${fn.replace(".", "\\.")}`))
    assert.match(sql, new RegExp(`REVOKE EXECUTE ON FUNCTION ${fn.replace(".", "\\.")}`))
    assert.match(sql, new RegExp(`GRANT EXECUTE ON FUNCTION ${fn.replace(".", "\\.")}`))
  }
  assert.match(sql, /SET search_path = ''/)

  // Verify rollback preserves monotonic room_epoch and refuses rollback once participants/host joined
  const rollbackMatch = sql.match(/CREATE OR REPLACE FUNCTION public\.rollback_meeting_start[\s\S]*?\$\$;/i)
  assert.ok(rollbackMatch, "Missing rollback_meeting_start definition")
  assert.doesNotMatch(rollbackMatch[0], /room_epoch\s*=/, "rollback_meeting_start must never decrement room_epoch")
  assert.match(rollbackMatch[0], /mm\.user_id <> v_uid OR mm\.first_joined_at IS NOT NULL/)

  // Verify end_meeting_with_unlock rejects scheduled/cancelled meetings
  const endMatch = sql.match(/CREATE OR REPLACE FUNCTION public\.end_meeting_with_unlock[\s\S]*?\$\$;/i)
  assert.ok(endMatch, "Missing end_meeting_with_unlock definition")
  assert.match(endMatch[0], /v_meeting\.status IN \('scheduled', 'cancelled'\)/)

  // Verify start_meeting_with_lock supports idempotent active start and increments epoch
  const startMatch = sql.match(/CREATE OR REPLACE FUNCTION public\.start_meeting_with_lock[\s\S]*?\$\$;/i)
  assert.ok(startMatch, "Missing start_meeting_with_lock definition")
  assert.match(startMatch[0], /IF v_meeting\.status = 'active'/)
  assert.match(startMatch[0], /room_epoch = m\.room_epoch \+ 1/)
})

test("generateMeetingCode produces 8-char unambiguous base32 codes", () => {
  for (let i = 0; i < 20; i++) {
    const code = generateMeetingCode()
    assert.equal(code.length, 8)
    assert.equal(isValidMeetingCode(code), true)
    assert.doesNotMatch(code, /[01IO]/)
  }
  assert.equal(normalizeMeetingCode("  rs7k4m2p "), "RS7K4M2P")
  assert.equal(isValidMeetingCode("BAD!"), false)
  assert.equal(isValidUuid("00000000-0000-4000-8000-000000000101"), true)
  assert.equal(isValidUuid("not-a-uuid"), false)
})

test("validateCreateMeetingInput defaults context_id to general and enforces FR-13 allowlist", () => {
  const defaulted = validateCreateMeetingInput({
    title: "  Diskusi Kelas  ",
  })
  assert.equal(defaulted.ok, true)
  if (defaulted.ok) {
    assert.equal(defaulted.data.title, "Diskusi Kelas")
    assert.equal(defaulted.data.context_id, "general")
    assert.equal(defaulted.data.description, null)
  }

  const withContext = validateCreateMeetingInput({
    title: "IPA SMP",
    context_id: "ipa_wujud",
    planned_minutes: 45,
    scheduled_at: "2027-01-03T02:00:00Z",
  })
  assert.equal(withContext.ok, true)
  if (withContext.ok) {
    assert.equal(withContext.data.context_id, "ipa_wujud")
    assert.equal(withContext.data.planned_minutes, 45)
  }

  assert.equal(
    validateCreateMeetingInput({ title: "Test", context_id: "unknown_topic" }).ok,
    false
  )
  assert.equal(validateCreateMeetingInput({ title: "" }).ok, false)
  assert.equal(validateCreateMeetingInput({ title: "Test", planned_minutes: 3 }).ok, false)
})

test("validatePatchMeetingInput enforces strict allowlist and rejects status/host_id injection", () => {
  const ok = validatePatchMeetingInput({
    title: "Judul Baru",
    context_id: "math_bangun_datar",
  })
  assert.equal(ok.ok, true)

  assert.equal(validatePatchMeetingInput({}).ok, false)
  assert.equal(validatePatchMeetingInput({ status: "active" }).ok, false)
  assert.equal(validatePatchMeetingInput({ host_id: "fake" }).ok, false)
  assert.equal(validatePatchMeetingInput({ context_id: "invalid" }).ok, false)
})

test("createLiveKitJoinToken issues scoped JWT with user UUID identity and 120s TTL", async () => {
  const prevUrl = process.env.LIVEKIT_URL
  const prevKey = process.env.LIVEKIT_API_KEY
  const prevSecret = process.env.LIVEKIT_API_SECRET

  process.env.LIVEKIT_URL = "wss://dev.livekit.example"
  process.env.LIVEKIT_API_KEY = "APIkeySyntheticTest"
  process.env.LIVEKIT_API_SECRET = "SecretSyntheticTestKeyWithEnoughEntropy123456"

  try {
    const roomName = buildProviderRoomName("00000000-0000-4000-8000-000000000101")
    const result = await createLiveKitJoinToken({
      roomName,
      userId: "00000000-0000-4000-8000-000000000301",
      displayName: "Pengajar Contoh",
      role: "host",
    })
    assert.equal(result.livekitUrl, "wss://dev.livekit.example")
    assert.equal(result.expiresInSeconds, 120)

    const parts = result.token.split(".")
    assert.equal(parts.length, 3)
    const payload = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8")) as {
      sub: string
      name: string
      metadata: string
      exp: number
      nbf: number
      video: { room: string; roomJoin: boolean }
    }
    assert.equal(payload.sub, "00000000-0000-4000-8000-000000000301")
    assert.equal(payload.name, "Pengajar Contoh")
    assert.equal(JSON.parse(payload.metadata).role, "host")
    assert.equal(payload.video.room, roomName)
    assert.equal(payload.video.roomJoin, true)
    assert.equal(payload.exp - payload.nbf, 120)
  } finally {
    if (prevUrl === undefined) delete process.env.LIVEKIT_URL
    else process.env.LIVEKIT_URL = prevUrl
    if (prevKey === undefined) delete process.env.LIVEKIT_API_KEY
    else process.env.LIVEKIT_API_KEY = prevKey
    if (prevSecret === undefined) delete process.env.LIVEKIT_API_SECRET
    else process.env.LIVEKIT_API_SECRET = prevSecret
  }
})

test("accept all current contexts and reject retired context on new writes", () => {
  for (const context_id of ["general", "ipa_wujud", "math_bangun_datar", "pti_basic"]) {
    assert.equal(validateCreateMeetingInput({ title: "Materi", context_id }).ok, true)
    assert.equal(validatePatchMeetingInput({ context_id }).ok, true)
  }
  assert.equal(validateCreateMeetingInput({ title: "Lama", context_id: "db_basic" }).ok, false)
  assert.equal(validatePatchMeetingInput({ context_id: "db_basic" }).ok, false)
  assert.equal(validatePatchMeetingInput({ title: "Judul baru" }).ok, true)
})
