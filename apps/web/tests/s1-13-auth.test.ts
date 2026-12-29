import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import test from "node:test"

import {
  apiError,
  apiSuccess,
  isSameOriginRequest,
} from "../lib/server/api-response.ts"
import {
  validateLoginInput,
  validateProfilePatchInput,
  validateSignupInput,
} from "../lib/server/auth-validation.ts"
import {
  SlidingWindowRateLimiter,
  extractClientIp,
} from "../lib/server/rate-limit.ts"

const MIGRATION_PATH = resolve(
  import.meta.dirname,
  "../../../supabase/migrations/20261229000001_init_p0_schema_and_rls.sql"
)

test("SQL migration defines all 8 P0 tables with default-deny RLS and FR-13 context_id", () => {
  const sql = readFileSync(MIGRATION_PATH, "utf8")

  const requiredTables = [
    "public.profiles",
    "public.meetings",
    "public.meeting_members",
    "public.studio_assets",
    "public.studio_jobs",
    "public.studio_results",
    "public.studio_segments",
    "public.system_capacity",
  ]

  for (const table of requiredTables) {
    assert.match(sql, new RegExp(`CREATE TABLE IF NOT EXISTS ${table.replace(".", "\\.")}`), `Missing table ${table}`)
    assert.match(sql, new RegExp(`ALTER TABLE ${table.replace(".", "\\.")} ENABLE ROW LEVEL SECURITY`), `Missing ENABLE RLS on ${table}`)
    assert.match(sql, new RegExp(`ALTER TABLE ${table.replace(".", "\\.")} FORCE ROW LEVEL SECURITY`), `Missing FORCE RLS on ${table}`)
  }

  assert.match(sql, /'general',\s*'ipa_wujud',\s*'math_bangun_datar',\s*'db_basic'/)
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.handle_new_user\(\)/)
  assert.match(sql, /ON CONFLICT \(id\) DO NOTHING/)
  assert.match(sql, /CREATE UNIQUE INDEX IF NOT EXISTS idx_studio_jobs_one_active_per_owner/)
  assert.match(sql, /REVOKE ALL ON public\.system_capacity FROM anon, authenticated/)
  assert.match(sql, /REVOKE INSERT, UPDATE ON public\.meetings FROM authenticated/)
  assert.match(sql, /GRANT INSERT \(host_id, code, title, description, context_id, scheduled_at, planned_minutes\)/)
  assert.match(sql, /AND status = 'scheduled'\s+AND room_epoch = 0\s+AND provider_room IS NULL/)
  assert.match(sql, /guard_meeting_context_immutable/)
  assert.match(sql, /guard_studio_asset_context_immutable/)
})

test("validateSignupInput accepts valid registration and rejects weak/malformed fields", () => {
  const ok = validateSignupInput({
    name: "  Ilham Maulana  ",
    email: "  ILHAM@Example.ID ",
    password: "password-aman-12",
  })
  assert.equal(ok.ok, true)
  if (ok.ok) {
    assert.equal(ok.data.name, "Ilham Maulana")
    assert.equal(ok.data.email, "ilham@example.id")
    assert.equal(ok.data.password, "password-aman-12")
  }

  assert.equal(validateSignupInput({ name: "", email: "a@b.id", password: "password123" }).ok, false)
  assert.equal(validateSignupInput({ name: "Ilham", email: "bukan-email", password: "password123" }).ok, false)
  assert.equal(validateSignupInput({ name: "Ilham", email: "a@b.id", password: "short" }).ok, false)
  assert.equal(validateSignupInput(null).ok, false)
})

test("validateLoginInput normalizes email and requires password", () => {
  const ok = validateLoginInput({ email: " User@Domain.ID ", password: "secret" })
  assert.equal(ok.ok, true)
  if (ok.ok) {
    assert.equal(ok.data.email, "user@domain.id")
  }
  assert.equal(validateLoginInput({ email: "user@domain.id", password: "" }).ok, false)
  assert.equal(validateLoginInput({ email: "invalid", password: "secret" }).ok, false)
})

test("validateProfilePatchInput enforces strict allowlist and rejects privilege/ownership fields", () => {
  const ok = validateProfilePatchInput({
    display_name: "  Pengajar Baru ",
    preferred_avatar: "character_2",
    avatar_enabled: true,
    captions_enabled: true,
    avatar_size: 2,
    caption_size: 1,
    sound_enabled: false,
  })
  assert.equal(ok.ok, true)
  if (ok.ok) {
    assert.equal(ok.data.display_name, "Pengajar Baru")
    assert.equal(ok.data.avatar_size, 2)
  }

  assert.equal(validateProfilePatchInput({}).ok, false)
  assert.equal(validateProfilePatchInput({ id: "00000000-0000-4000-8000-000000000001" }).ok, false)
  assert.equal(validateProfilePatchInput({ role: "admin" }).ok, false)
  assert.equal(validateProfilePatchInput({ owner_id: "fake" }).ok, false)
  assert.equal(validateProfilePatchInput({ avatar_size: 3 }).ok, false)
  assert.equal(validateProfilePatchInput({ preferred_avatar: "character_9" }).ok, false)
})

test("apiSuccess and apiError return TDD §15.1 envelopes with Cache-Control no-store", async () => {
  const okRes = apiSuccess({ hello: "world" }, { status: 201 })
  assert.equal(okRes.status, 201)
  assert.equal(okRes.headers.get("cache-control"), "no-store")
  const okJson = (await okRes.json()) as { data: { hello: string }; request_id: string }
  assert.equal(okJson.data.hello, "world")
  assert.ok(okJson.request_id.length > 0)

  const errRes = apiError("AUTH_REQUIRED", "Email atau kata sandi tidak sesuai.", {
    status: 401,
    retryable: false,
  })
  assert.equal(errRes.status, 401)
  const errJson = (await errRes.json()) as {
    error: { code: string; message: string; retryable: boolean }
    request_id: string
  }
  assert.equal(errJson.error.code, "AUTH_REQUIRED")
  assert.equal(errJson.error.retryable, false)
  assert.ok(errJson.request_id.length > 0)
})

test("isSameOriginRequest blocks cross-origin mutations and allows same-origin", () => {
  const sameOrigin = new Request("https://dev.ruangsetara.my.id/api/v1/auth/login", {
    method: "POST",
    headers: { origin: "https://dev.ruangsetara.my.id" },
  })
  assert.equal(isSameOriginRequest(sameOrigin), true)

  const crossOrigin = new Request("https://dev.ruangsetara.my.id/api/v1/auth/login", {
    method: "POST",
    headers: { origin: "https://evil.example" },
  })
  assert.equal(isSameOriginRequest(crossOrigin), false)

  const crossSiteFetch = new Request("https://dev.ruangsetara.my.id/api/v1/auth/login", {
    method: "POST",
    headers: { "sec-fetch-site": "cross-site" },
  })
  assert.equal(isSameOriginRequest(crossSiteFetch), false)
})

test("SlidingWindowRateLimiter enforces 10 attempts per 5 minutes and recovers after window", () => {
  const limiter = new SlidingWindowRateLimiter(10, 300_000)
  const start = 1_700_000_000_000

  for (let i = 0; i < 10; i++) {
    const res = limiter.check("login:1.2.3.4:user@example.id", start + i * 1_000)
    assert.equal(res.allowed, true)
  }

  const blocked = limiter.check("login:1.2.3.4:user@example.id", start + 10_000)
  assert.equal(blocked.allowed, false)
  assert.ok(blocked.retryAfterSeconds > 0)

  const afterWindow = limiter.check("login:1.2.3.4:user@example.id", start + 301_000)
  assert.equal(afterWindow.allowed, true)

  const req = new Request("http://localhost:3000/api/v1/auth/login", {
    headers: { "x-forwarded-for": "203.0.113.5, 10.0.0.1" },
  })
  assert.equal(extractClientIp(req), "203.0.113.5")
})
