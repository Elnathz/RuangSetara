import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import test from "node:test"

import {
  getStudioAssetDetailForUser,
  listStudioAssetsForUser,
  type StudioAssetRecord,
} from "../lib/server/studio-assets-service.ts"
import {
  MAX_STUDIO_UPLOAD_BYTES,
  computeCanRetry,
  computeWorstCaseReservationBytes,
  detectMagicMediaFormat,
  sanitizeOriginalFilename,
  signUploadCapabilityToken,
  validateStudioAssetPatchInput,
  validateStudioUploadInitInput,
  verifyUploadCapabilityToken,
} from "../lib/server/studio-validation.ts"

const STUDIO_RPC_PATH = resolve(
  import.meta.dirname,
  "../../../supabase/migrations/20261229000004_studio_upload_rpcs.sql"
)

test("SQL Studio RPC migration defines reserve_studio_upload, release_expired_studio_uploads, and soft_delete_studio_asset with hardened grants", () => {
  const sql = readFileSync(STUDIO_RPC_PATH, "utf8")
  assert.match(sql, /ADD COLUMN IF NOT EXISTS source_verified_at timestamptz/)
  assert.match(sql, /REVOKE UPDATE \(deleted_at\) ON public\.studio_assets FROM authenticated/)
  assert.match(sql, /CREATE INDEX IF NOT EXISTS idx_studio_assets_uploading_created_at/)
  assert.match(sql, /IF p_source_format IS NULL OR p_source_format NOT IN/)
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.reserve_studio_upload/)
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.release_expired_studio_uploads/)
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.soft_delete_studio_asset/)
  assert.match(sql, /REVOKE EXECUTE ON FUNCTION public\.reserve_studio_upload/)
  assert.match(
    sql,
    /REVOKE EXECUTE ON FUNCTION public\.release_expired_studio_uploads\(integer\) FROM PUBLIC, anon, authenticated/
  )
  assert.match(
    sql,
    /GRANT EXECUTE ON FUNCTION public\.release_expired_studio_uploads\(integer\) TO service_role/
  )
  assert.match(sql, /REVOKE EXECUTE ON FUNCTION public\.soft_delete_studio_asset/)
  assert.match(sql, /UPLOAD_LIMIT_REACHED/)
  assert.match(sql, /lease_until = NULL/)
  assert.match(sql, /SET search_path = ''/)
})

test("validateStudioUploadInitInput enforces 150 MB limit, MP4/MP3/WAV, context_id, and filename sanitization", () => {
  const ok = validateStudioUploadInitInput({
    title: "  Materi Perubahan Wujud  ",
    topic: "IPA",
    context_id: "ipa_wujud",
    format: "MP4",
    bytes: 5_000_000,
    original_name: "../../etc/passwd\\video-uji.mp4",
  })
  assert.equal(ok.ok, true)
  if (ok.ok) {
    assert.equal(ok.data.title, "Materi Perubahan Wujud")
    assert.equal(ok.data.format, "mp4")
    assert.equal(ok.data.media_type, "video")
    assert.equal(ok.data.context_id, "ipa_wujud")
    assert.equal(ok.data.original_name, "video-uji.mp4")
  }

  const tooLarge = validateStudioUploadInitInput({
    title: "Besar",
    format: "mp4",
    bytes: MAX_STUDIO_UPLOAD_BYTES + 1,
  })
  assert.equal(tooLarge.ok, false)
  if (!tooLarge.ok) {
    assert.equal(tooLarge.code, "UPLOAD_TOO_LARGE")
    assert.equal(tooLarge.status, 413)
  }

  const unsupported = validateStudioUploadInitInput({
    title: "WebM",
    format: "webm",
    bytes: 1024,
  })
  assert.equal(unsupported.ok, false)
  if (!unsupported.ok) {
    assert.equal(unsupported.code, "UNSUPPORTED_MEDIA")
    assert.equal(unsupported.status, 415)
  }

  const nulTitle = validateStudioUploadInitInput({
    title: "Materi\u0000Evil",
    format: "mp4",
    bytes: 1024,
  })
  assert.equal(nulTitle.ok, false)

  assert.equal(sanitizeOriginalFilename("..\\..\\evil\x00name.wav"), "evilname.wav")
  assert.equal(computeWorstCaseReservationBytes(10_000_000), 130_000_000)
})

test("validateStudioAssetPatchInput rejects immutable context_id and server-managed fields", () => {
  const ok = validateStudioAssetPatchInput({ title: "Judul Baru", topic: "Basis Data" })
  assert.equal(ok.ok, true)

  assert.equal(validateStudioAssetPatchInput({ context_id: "general" }).ok, false)
  assert.equal(validateStudioAssetPatchInput({ status: "ready" }).ok, false)
  assert.equal(validateStudioAssetPatchInput({ bytes: 10 }).ok, false)
  assert.equal(validateStudioAssetPatchInput({}).ok, false)
})

test("detectMagicMediaFormat verifies MP4, WAV, MP3 headers and rejects spoofed files", () => {
  const mp4 = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d])
  assert.equal(detectMagicMediaFormat(mp4), "mp4")

  const wav = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x41, 0x56, 0x45])
  assert.equal(detectMagicMediaFormat(wav), "wav")

  const mp3Id3 = new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00])
  assert.equal(detectMagicMediaFormat(mp3Id3), "mp3")

  const mp3Frame = new Uint8Array([0xff, 0xfb, 0x90, 0x64])
  assert.equal(detectMagicMediaFormat(mp3Frame), "mp3")

  // Spoofed / non-MP4 / malformed headers must all be rejected
  assert.equal(detectMagicMediaFormat(new TextEncoder().encode("<html><script>alert(1)</script></html>")), null)
  assert.equal(detectMagicMediaFormat(new TextEncoder().encode("AAAAftypisom")), null)
  assert.equal(detectMagicMediaFormat(new TextEncoder().encode("<svgftypmp42")), null)
  // .mov (qt  ), .heic, .avif are ISO BMFF but NOT allowed MP4 brands
  assert.equal(
    detectMagicMediaFormat(new Uint8Array([0x00, 0x00, 0x00, 0x14, 0x66, 0x74, 0x79, 0x70, 0x71, 0x74, 0x20, 0x20])),
    null
  )
  assert.equal(
    detectMagicMediaFormat(new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63])),
    null
  )
  assert.equal(
    detectMagicMediaFormat(new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x61, 0x76, 0x69, 0x66])),
    null
  )
  // Truncated/spoofed ID3 & invalid syncsafe MSB
  assert.equal(detectMagicMediaFormat(new TextEncoder().encode("ID3 ")), null)
  assert.equal(
    detectMagicMediaFormat(new Uint8Array([0x49, 0x44, 0x33, 0x03, 0x00, 0x00, 0x80, 0x00, 0x00, 0x00])),
    null
  )
  // Raw MPEG Layer III forbidden bitrate (0xF) and reserved sample rate (0x3)
  assert.equal(detectMagicMediaFormat(new Uint8Array([0xff, 0xfb, 0xf0, 0x00])), null)
  assert.equal(detectMagicMediaFormat(new Uint8Array([0xff, 0xfb, 0x9c, 0x00])), null)
})

test("computeCanRetry is fail-closed and follows studio-v1.md retryable vs non-retryable rules", () => {
  assert.equal(
    computeCanRetry({
      status: "failed",
      errorCode: "PROVIDER_UNAVAILABLE",
      sourceVerified: true,
      hasOtherActiveJob: false,
    }),
    true
  )
  assert.equal(
    computeCanRetry({
      status: "failed",
      errorCode: null,
      sourceVerified: true,
      hasOtherActiveJob: false,
    }),
    false
  )
  assert.equal(
    computeCanRetry({
      status: "failed",
      errorCode: "PROVIDER_UNAVAILABLE",
      sourceVerified: false,
      hasOtherActiveJob: false,
    }),
    false
  )
  assert.equal(
    computeCanRetry({
      status: "failed",
      errorCode: "PROVIDER_UNAVAILABLE",
      sourceVerified: true,
      hasOtherActiveJob: true,
    }),
    false
  )
  assert.equal(
    computeCanRetry({
      status: "failed",
      errorCode: "NO_SPEECH",
      sourceVerified: true,
      hasOtherActiveJob: false,
    }),
    false
  )
  assert.equal(
    computeCanRetry({
      status: "failed",
      errorCode: "UNSUPPORTED_MEDIA",
      sourceVerified: true,
      hasOtherActiveJob: false,
    }),
    false
  )
  assert.equal(
    computeCanRetry({
      status: "failed",
      errorCode: "DURATION_LIMIT",
      sourceVerified: true,
      hasOtherActiveJob: false,
    }),
    false
  )
  assert.equal(
    computeCanRetry({
      status: "failed",
      errorCode: "UPLOAD_TOO_LARGE",
      sourceVerified: true,
      hasOtherActiveJob: false,
    }),
    false
  )
  assert.equal(
    computeCanRetry({
      status: "failed",
      errorCode: "INVALID_INPUT",
      sourceVerified: true,
      hasOtherActiveJob: false,
    }),
    false
  )
  assert.equal(
    computeCanRetry({
      status: "failed",
      errorCode: "   ",
      sourceVerified: true,
      hasOtherActiveJob: false,
    }),
    false
  )
  assert.equal(
    computeCanRetry({
      status: "ready",
      errorCode: null,
      sourceVerified: true,
      hasOtherActiveJob: false,
    }),
    false
  )
})

test("signUploadCapabilityToken and verifyUploadCapabilityToken reject tampering and expiry", () => {
  const prev = process.env.UPLOAD_SIGNING_KEY
  process.env.UPLOAD_SIGNING_KEY = "synthetic-test-upload-signing-key-2026"

  try {
    const now = 1_700_000_000_000
    const token = signUploadCapabilityToken({
      jti: "00000000-0000-4000-8000-000000000901",
      asset_id: "00000000-0000-4000-8000-000000000401",
      owner_id: "00000000-0000-4000-8000-000000000301",
      format: "mp4",
      max_bytes: 5_000_000,
      exp_ms: now + 60_000,
    })

    const verified = verifyUploadCapabilityToken(token, now + 1_000)
    assert.equal(verified?.jti, "00000000-0000-4000-8000-000000000901")
    assert.equal(verified?.asset_id, "00000000-0000-4000-8000-000000000401")
    assert.equal(verified?.format, "mp4")

    // Tampered token rejected
    assert.equal(verifyUploadCapabilityToken(token + "x", now + 1_000), null)
    // Expired token rejected
    assert.equal(verifyUploadCapabilityToken(token, now + 61_000), null)
    // Malformed claim payloads rejected per claim even if validly signed
    const missingJtiToken = signUploadCapabilityToken({
      jti: "",
      asset_id: "00000000-0000-4000-8000-000000000401",
      owner_id: "00000000-0000-4000-8000-000000000301",
      format: "mp4",
      max_bytes: 5_000_000,
      exp_ms: now + 60_000,
    })
    assert.equal(verifyUploadCapabilityToken(missingJtiToken, now + 1_000), null)

    const nanExpToken = signUploadCapabilityToken({
      jti: "00000000-0000-4000-8000-000000000902",
      asset_id: "00000000-0000-4000-8000-000000000401",
      owner_id: "00000000-0000-4000-8000-000000000301",
      format: "mp4",
      max_bytes: 5_000_000,
      exp_ms: Number.NaN,
    })
    assert.equal(verifyUploadCapabilityToken(nanExpToken, now + 1_000), null)
  } finally {
    if (prev === undefined) delete process.env.UPLOAD_SIGNING_KEY
    else process.env.UPLOAD_SIGNING_KEY = prev
  }
})

function makeAssetRecord(overrides: Partial<StudioAssetRecord> = {}): StudioAssetRecord {
  return {
    id: "00000000-0000-4000-8000-000000000401",
    title: "Materi IPA",
    topic: "Perubahan Wujud",
    description: "Ringkasan",
    context_id: "ipa_wujud",
    source_format: "mp4",
    bytes: 2_000_000,
    duration_ms: 120_000,
    status: "failed",
    source_verified_at: "2026-12-29T10:00:00Z",
    created_at: "2026-12-29T09:55:00Z",
    updated_at: "2026-12-29T10:05:00Z",
    ...overrides,
  }
}

test("listStudioAssetsForUser computes can_retry across unverified source, active job, and valid transient failure without leaking source_verified_at", async () => {
  const verifiedTransient = makeAssetRecord({ id: "00000000-0000-4000-8000-000000000401" })
  const missingSource = makeAssetRecord({
    id: "00000000-0000-4000-8000-000000000402",
    source_verified_at: null,
  })
  const permanentFail = makeAssetRecord({ id: "00000000-0000-4000-8000-000000000403" })

  const noActive = await listStudioAssetsForUser({
    fetchAssets: async () => [verifiedTransient, missingSource, permanentFail],
    fetchFailedJobErrors: async () => [
      { asset_id: verifiedTransient.id, status: "failed", error_code: "PROVIDER_UNAVAILABLE" },
      { asset_id: missingSource.id, status: "failed", error_code: "PROVIDER_UNAVAILABLE" },
      { asset_id: permanentFail.id, status: "failed", error_code: "NO_SPEECH" },
    ],
    hasActiveJobForOwner: async () => false,
  })

  assert.equal(noActive.assets[0]?.can_retry, true)
  assert.equal(noActive.assets[1]?.can_retry, false)
  assert.equal(noActive.assets[2]?.can_retry, false)
  assert.equal("source_verified_at" in (noActive.assets[0] ?? {}), false)
  assert.equal(JSON.stringify(noActive).includes("source_verified_at"), false)

  // Same verified transient failure becomes can_retry: false when owner has another active job
  const withActive = await listStudioAssetsForUser({
    fetchAssets: async () => [verifiedTransient],
    fetchFailedJobErrors: async () => [
      { asset_id: verifiedTransient.id, status: "failed", error_code: "PROVIDER_UNAVAILABLE" },
    ],
    hasActiveJobForOwner: async () => true,
  })
  assert.equal(withActive.assets[0]?.can_retry, false)
})

test("getStudioAssetDetailForUser computes can_retry across unverified source, active job, and valid transient failure without leaking internal fields", async () => {
  const transientJob = {
    id: "00000000-0000-4000-8000-000000000501",
    status: "failed",
    stage: "stt",
    progress: null,
    error_code: "PROVIDER_UNAVAILABLE",
  }

  // (a) Source missing / unverified -> can_retry: false
  const unverified = await getStudioAssetDetailForUser({
    fetchAsset: async () => makeAssetRecord({ source_verified_at: null }),
    fetchLatestJob: async () => transientJob,
    hasActiveJobForOwner: async () => false,
  })
  assert.equal(unverified?.can_retry, false)

  // (b) Another active job on account -> can_retry: false
  const blockedByActive = await getStudioAssetDetailForUser({
    fetchAsset: async () => makeAssetRecord(),
    fetchLatestJob: async () => transientJob,
    hasActiveJobForOwner: async () => true,
  })
  assert.equal(blockedByActive?.can_retry, false)

  // (c) Transient failure with verified source and no active job -> can_retry: true, no leak
  const retryable = await getStudioAssetDetailForUser({
    fetchAsset: async () => makeAssetRecord(),
    fetchLatestJob: async () => transientJob,
    hasActiveJobForOwner: async () => false,
  })
  assert.equal(retryable?.can_retry, true)
  assert.equal(retryable?.job?.error_code, "PROVIDER_UNAVAILABLE")
  assert.equal("source_verified_at" in (retryable ?? {}), false)
  assert.equal(JSON.stringify(retryable).includes("source_verified_at"), false)

  // (d) Missing asset -> null
  const missing = await getStudioAssetDetailForUser({
    fetchAsset: async () => null,
    fetchLatestJob: async () => null,
    hasActiveJobForOwner: async () => false,
  })
  assert.equal(missing, null)
})

test("accept all current contexts and reject retired context on new writes", () => {
  const asset = { title: "PTI", format: "mp4", bytes: 123 }
  for (const context_id of ["general", "ipa_wujud", "math_bangun_datar", "pti_basic"]) {
    assert.equal(validateStudioUploadInitInput({ ...asset, context_id }).ok, true)
  }
  assert.equal(validateStudioUploadInitInput({ ...asset, context_id: "db_basic" }).ok, false)
})
