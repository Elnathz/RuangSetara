import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import test from "node:test"

import {
  buildStudioManifestPayload,
  evaluateStudioRetryPrecheck,
  mapStudioRetryRpcError,
  parseManifestVersionParam,
  parseRetryIdempotencyKey,
  verifyStudioSourceViaAi,
} from "../lib/server/studio-queue.ts"

const MIGRATION_PATH = resolve(
  import.meta.dirname,
  "../../../supabase/migrations/20261230000006_studio_job_queue_rpcs.sql"
)

test("S2-11 SQL migration defines all 10 queue/recovery RPCs with SKIP LOCKED, Live priority, and strict grants", () => {
  const sql = readFileSync(MIGRATION_PATH, "utf8")

  assert.match(sql, /ADD COLUMN IF NOT EXISTS capacity_released_at timestamptz/)
  assert.match(sql, /ADD COLUMN IF NOT EXISTS claim_token uuid/)
  assert.match(sql, /STALE_CLAIM/)
  assert.match(sql, /EMPTY_SEGMENTS/)
  assert.match(sql, /OVERLAPPING_SEGMENTS/)
  assert.match(sql, /INVALID_CUE_TIMING/)
  assert.match(sql, /idx_studio_jobs_claimable/)
  assert.match(sql, /idx_studio_jobs_running_lease/)

  // All expected RPCs exist with SECURITY DEFINER + SET search_path = ''
  const expectedRpcs = [
    "enqueue_studio_upload",
    "fail_studio_upload",
    "retry_studio_asset",
    "claim_next_studio_job",
    "heartbeat_studio_job",
    "pause_studio_job_for_live",
    "recover_expired_studio_jobs",
    "commit_studio_job_result",
    "fail_studio_job",
    "finalize_deleted_studio_asset",
  ]
  for (const fn of expectedRpcs) {
    assert.match(sql, new RegExp(`CREATE OR REPLACE FUNCTION public\\.${fn}\\b`))
  }

  // Worker RPCs & retry_studio_asset must be service_role only
  assert.match(
    sql,
    /REVOKE EXECUTE ON FUNCTION public\.claim_next_studio_job\(integer\)\s+FROM PUBLIC, anon, authenticated/
  )
  assert.match(
    sql,
    /GRANT EXECUTE ON FUNCTION public\.claim_next_studio_job\(integer\)\s+TO service_role/
  )
  assert.match(
    sql,
    /REVOKE EXECUTE ON FUNCTION public\.commit_studio_job_result\([^)]+\)\s+FROM PUBLIC, anon, authenticated/
  )
  assert.match(
    sql,
    /REVOKE EXECUTE ON FUNCTION public\.retry_studio_asset\(uuid, uuid, text\) FROM PUBLIC, anon, authenticated/
  )
  assert.match(
    sql,
    /GRANT EXECUTE ON FUNCTION public\.retry_studio_asset\(uuid, uuid, text\) TO service_role/
  )

  // Queue semantics: SKIP LOCKED, Live priority, progress cap <100 before commit, permanent errors never retried
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.reserve_studio_upload\b/)
  assert.match(sql, /FOR UPDATE SKIP LOCKED/)
  assert.match(sql, /IF v_capacity\.active_room_id IS NOT NULL THEN/)
  assert.match(sql, /least\(99, greatest\(0, p_progress\)\)/)
  assert.match(sql, /RAISE EXCEPTION 'ASSET_DELETING'/)
  assert.match(sql, /RAISE EXCEPTION 'JOB_NOT_RUNNING'/)
  assert.match(sql, /RAISE EXCEPTION 'LEASE_EXPIRED'/)
  assert.match(sql, /'NO_SPEECH'/)
  assert.match(sql, /'WORKER_RESTART'/)

  // Post-lock lease checks must use clock_timestamp() and reject NULL or <= v_now consistently
  assert.match(sql, /v_now := clock_timestamp\(\)/)
  assert.equal(
    (sql.match(/IF v_job\.lease_until IS NULL OR v_job\.lease_until <= v_now THEN/g) ?? []).length,
    4
  )

  // finalize_deleted_studio_asset must purge metadata + cascade transcripts/results/jobs idempotently (FR-10/T11)
  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_studio_assets_pending_delete/)
  assert.match(sql, /SET current_result_id = NULL/)
  assert.match(sql, /DELETE FROM public\.studio_assets a\s+WHERE a\.id = p_asset_id/)
  assert.match(sql, /IF NOT FOUND THEN\s+RETURN QUERY SELECT p_asset_id, 0::bigint/)
  assert.doesNotMatch(sql, /lease_until\s*<=?\s*now\(\)/)
})

test("parseRetryIdempotencyKey generates fallback key and rejects unsafe characters", () => {
  const autoKey = parseRetryIdempotencyKey(null)
  assert.equal(autoKey.ok, true)
  if (autoKey.ok) {
    assert.match(autoKey.key, /^retry-[0-9a-f-]{36}$/)
  }

  const valid = parseRetryIdempotencyKey("  retry_asset:01-abc.99  ")
  assert.deepEqual(valid, { ok: true, key: "retry_asset:01-abc.99" })

  assert.equal(parseRetryIdempotencyKey("bad key with spaces").ok, false)
  assert.equal(parseRetryIdempotencyKey("a".repeat(129)).ok, false)
  assert.equal(parseRetryIdempotencyKey("bad\nkey").ok, false)
})

test("parseManifestVersionParam accepts null or positive integers and rejects invalid values", () => {
  assert.deepEqual(parseManifestVersionParam(null), { ok: true, version: null })
  assert.deepEqual(parseManifestVersionParam(""), { ok: true, version: null })
  assert.deepEqual(parseManifestVersionParam("3"), { ok: true, version: 3 })

  assert.equal(parseManifestVersionParam("0").ok, false)
  assert.equal(parseManifestVersionParam("-1").ok, false)
  assert.equal(parseManifestVersionParam("1.5").ok, false)
  assert.equal(parseManifestVersionParam("abc").ok, false)
})

test("buildStudioManifestPayload maps DB rows to studio-v1.md manifest sorted by seq", () => {
  const manifest = buildStudioManifestPayload({
    assetId: "00000000-0000-4000-8000-000000000401",
    contextId: "ipa_wujud",
    result: {
      id: "00000000-0000-4000-8000-000000000501",
      asset_id: "00000000-0000-4000-8000-000000000401",
      version: 2,
      engine_version: "rs-whisper-1",
      glossary_version: "0.1.0",
      library_version: "rs-lib-1",
      rig_version: "rs-humanoid-v1",
      duration_ms: 9000,
    },
    segments: [
      {
        id: "00000000-0000-4000-8000-000000000702",
        seq: 2,
        start_ms: 4000,
        end_ms: 6600,
        text_id: "Perhatikan proses sublimasi",
        mode: "text_only",
        timeline_json: [],
      },
      {
        id: "00000000-0000-4000-8000-000000000701",
        seq: 1,
        start_ms: 1000,
        end_ms: 3500,
        text_id: "Mari belajar",
        mode: "supported",
        timeline_json: [
          {
            clip_id: "fixture_mari_belajar",
            t_start_ms: 1000,
            t_end_ms: 2300,
            transition_ms: 100,
          },
          { clip_id: "", t_start_ms: 100, t_end_ms: 200 },
          { clip_id: "neg_start", t_start_ms: -10, t_end_ms: 200 },
          { clip_id: "bad_range", t_start_ms: 500, t_end_ms: 400 },
        ],
      },
    ],
  })

  assert.equal(manifest.schema_version, 1)
  assert.equal(manifest.result_version, 2)
  assert.equal(manifest.context_id, "ipa_wujud")
  assert.equal(manifest.segments.length, 2)
  assert.equal(manifest.segments[0].segment_id, "00000000-0000-4000-8000-000000000701")
  assert.deepEqual(manifest.segments[0].cues, [
    {
      clip_id: "fixture_mari_belajar",
      t_start_ms: 1000,
      t_end_ms: 2300,
      transition_ms: 100,
    },
  ])
  assert.equal(manifest.segments[1].mode, "text_only")
  assert.deepEqual(manifest.segments[1].cues, [])
})

test("mapStudioRetryRpcError maps all DB exceptions to accurate HTTP statuses", () => {
  assert.equal(mapStudioRetryRpcError("AUTH_REQUIRED").status, 401)
  assert.equal(mapStudioRetryRpcError("RESOURCE_NOT_FOUND").status, 404)
  assert.equal(mapStudioRetryRpcError("IDEMPOTENCY_CONFLICT").status, 409)
  assert.equal(mapStudioRetryRpcError("CONFLICT_ACTIVE_JOB").retryable, true)
  assert.equal(mapStudioRetryRpcError("SOURCE_UNAVAILABLE").status, 409)
  assert.equal(mapStudioRetryRpcError("RETRY_NOT_ALLOWED").status, 409)
  assert.equal(mapStudioRetryRpcError("INVALID_INPUT").status, 400)
  assert.equal(mapStudioRetryRpcError("unexpected").status, 500)
})

test("verifyStudioSourceViaAi verifies via AI service and distinguishes missing source vs access outage", async () => {
  const mockFetch: typeof fetch = async (input, init) => {
    const url = new URL(String(input))
    const headers = new Headers(init?.headers)
    assert.equal(headers.get("X-Internal-Token"), "test-internal-token")
    const key = url.searchParams.get("source_key")
    if (key === "uploads/ok.mp4") {
      return new Response(JSON.stringify({ data: { exists: true, size: 1234 } }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }
    if (key === "uploads/missing.mp4") {
      return new Response(
        JSON.stringify({ data: { exists: false, reason: "source_missing" } }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    }
    return new Response("Storage unavailable", { status: 503 })
  }

  const cfg = {
    baseUrl: "http://ai:8000",
    internalToken: "test-internal-token",
    fetchImpl: mockFetch,
  }

  const okRes = await verifyStudioSourceViaAi("uploads/ok.mp4", cfg)
  assert.deepEqual(okRes, { ok: true, size: 1234 })

  const missingRes = await verifyStudioSourceViaAi("uploads/missing.mp4", cfg)
  assert.deepEqual(missingRes, {
    ok: false,
    kind: "missing",
    reason: "source_missing",
  })

  // Transient 503 from AI volume service must return kind="unavailable" (503 retryable), NOT "missing" (409)
  const outageRes = await verifyStudioSourceViaAi("uploads/outage.mp4", cfg)
  assert.equal(outageRes.ok, false)
  if (!outageRes.ok) {
    assert.equal(outageRes.kind, "unavailable")
  }

  // Network error also maps to kind="unavailable"
  const netErr = await verifyStudioSourceViaAi("uploads/ok.mp4", {
    baseUrl: "http://ai:8000",
    internalToken: "test-internal-token",
    fetchImpl: async () => {
      throw new Error("ECONNREFUSED")
    },
  })
  assert.equal(netErr.ok, false)
  if (!netErr.ok) {
    assert.equal(netErr.kind, "unavailable")
  }

  // Path traversal & absolute paths rejected locally as kind="missing"
  for (const bad of ["../etc/passwd", "/etc/passwd", "", "a/../../b"]) {
    const res = await verifyStudioSourceViaAi(bad, cfg)
    assert.equal(res.ok, false)
    if (!res.ok) {
      assert.equal(res.kind, "missing")
    }
  }
})

test("evaluateStudioRetryPrecheck covers retry replay while verifier offline (202), initial/other-asset key conflicts (409) without verifier, and new key with unreadable source (503)", async () => {
  const assetA = {
    id: "11111111-1111-4111-8111-000000000001",
    source_key: "uploads/u1/a.mp4",
    status: "failed",
    source_verified_at: "2027-01-02T01:00:00Z",
  }
  const assetBId = "11111111-1111-4111-8111-000000000002"

  let verifierCalls = 0
  const offlineVerifier = async () => {
    verifierCalls += 1
    return {
      ok: false as const,
      kind: "unavailable" as const,
      reason: "storage_503",
    }
  }

  // 1. Replay of same retry job while verifier is offline -> proceeds to RPC (202) without calling verifier.
  const replayRes = await evaluateStudioRetryPrecheck({
    asset: assetA,
    existingIdemJob: {
      id: "22222222-2222-4222-8222-000000000001",
      asset_id: assetA.id,
      kind: "retry",
    },
    verifySource: offlineVerifier,
  })
  assert.deepEqual(replayRes, { ok: true, mode: "replay" })
  assert.equal(verifierCalls, 0)

  // 2. Idempotency key from initial job -> 409 conflict without calling verifier.
  const initialConflict = await evaluateStudioRetryPrecheck({
    asset: assetA,
    existingIdemJob: {
      id: "22222222-2222-4222-8222-000000000002",
      asset_id: assetA.id,
      kind: "initial",
    },
    verifySource: offlineVerifier,
  })
  assert.equal(initialConflict.ok, false)
  if (!initialConflict.ok) {
    assert.equal(initialConflict.status, 409)
    assert.equal(initialConflict.code, "CONFLICT")
  }
  assert.equal(verifierCalls, 0)

  // 3. Idempotency key from another asset of same user -> 409 conflict without calling verifier.
  const otherAssetConflict = await evaluateStudioRetryPrecheck({
    asset: assetA,
    existingIdemJob: {
      id: "22222222-2222-4222-8222-000000000003",
      asset_id: assetBId,
      kind: "retry",
    },
    verifySource: offlineVerifier,
  })
  assert.equal(otherAssetConflict.ok, false)
  if (!otherAssetConflict.ok) {
    assert.equal(otherAssetConflict.status, 409)
    assert.equal(otherAssetConflict.code, "CONFLICT")
  }
  assert.equal(verifierCalls, 0)

  // 4. Fresh key with unreadable storage -> calls verifier once and returns 503 (never reaches RPC).
  const newKeyOutage = await evaluateStudioRetryPrecheck({
    asset: assetA,
    existingIdemJob: null,
    verifySource: offlineVerifier,
  })
  assert.equal(newKeyOutage.ok, false)
  if (!newKeyOutage.ok) {
    assert.equal(newKeyOutage.status, 503)
    assert.equal(newKeyOutage.code, "PROVIDER_UNAVAILABLE")
    assert.equal(newKeyOutage.retryable, true)
  }
  assert.equal(verifierCalls, 1)
})
