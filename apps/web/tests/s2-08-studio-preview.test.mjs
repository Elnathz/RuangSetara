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
      const candidate = resolve(WEB_ROOT, `${specifier.slice(2)}.ts`)
      if (existsSync(candidate)) {
        return nextResolve(pathToFileURL(candidate).href, context)
      }
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !specifier.endsWith(".ts") &&
      !specifier.endsWith(".js") &&
      !specifier.endsWith(".mjs") &&
      context.parentURL
    ) {
      const candidate = resolve(
        dirname(fileURLToPath(context.parentURL)),
        `${specifier}.ts`
      )
      if (existsSync(candidate)) {
        return nextResolve(pathToFileURL(candidate).href, context)
      }
    }
    return nextResolve(specifier, context)
  },
})

const {
  STUDIO_MAX_DURATION_SECONDS,
  STUDIO_MAX_UPLOAD_BYTES,
  buildPreviewManifestForContext,
  computeStudioCanRetry,
  findActiveCueAtMs,
  findActiveSegmentAtMs,
  validateStudioUploadFile,
} = await import("../features/studio/contracts.ts")
const {
  advanceStudioPreviewAssetToReady,
  canRetryStudioAsset,
  createStudioPreviewAsset,
  findStudioPreviewAsset,
  getStudioPreviewAssetsSnapshot,
  isStudioPreviewStorageDegraded,
  removeStudioPreviewAsset,
  resetStudioPreviewStoreForTests,
} = await import("../features/studio/preview-studio-store.ts")

test("validateStudioUploadFile enforces MP4/MP3/WAV, 150 MB size limit, and 10-minute duration limit", () => {
  const okMp4 = validateStudioUploadFile({
    name: "materi.mp4",
    sizeBytes: 12_000_000,
    durationSec: 420,
  })
  assert.equal(okMp4.ok, true)
  if (okMp4.ok) {
    assert.equal(okMp4.format, "MP4")
    assert.equal(okMp4.mediaKind, "VIDEO")
  }

  const badExt = validateStudioUploadFile({
    name: "catatan.pdf",
    sizeBytes: 500_000,
  })
  assert.equal(badExt.ok, false)
  if (!badExt.ok) assert.equal(badExt.code, "UNSUPPORTED_MEDIA")

  const tooLarge = validateStudioUploadFile({
    name: "video-besar.mp4",
    sizeBytes: STUDIO_MAX_UPLOAD_BYTES + 1,
  })
  assert.equal(tooLarge.ok, false)
  if (!tooLarge.ok) assert.equal(tooLarge.code, "UPLOAD_TOO_LARGE")

  const tooLong = validateStudioUploadFile({
    name: "kuliah-panjang.mp3",
    sizeBytes: 15_000_000,
    durationSec: STUDIO_MAX_DURATION_SECONDS + 1,
  })
  assert.equal(tooLong.ok, false)
  if (!tooLong.ok) assert.equal(tooLong.code, "DURATION_LIMIT")
})

test("computeStudioCanRetry follows fail-closed studio-v1.md rules", () => {
  assert.equal(
    computeStudioCanRetry({
      status: "failed",
      sourceVerified: true,
      errorCode: "PROVIDER_UNAVAILABLE",
      hasOtherActiveJob: false,
    }),
    true
  )
  // Permanent error NO_SPEECH must never allow retry
  assert.equal(
    computeStudioCanRetry({
      status: "failed",
      sourceVerified: true,
      errorCode: "NO_SPEECH",
      hasOtherActiveJob: false,
    }),
    false
  )
  // Unverified source or another active job must block retry
  assert.equal(
    computeStudioCanRetry({
      status: "failed",
      sourceVerified: false,
      errorCode: "PROVIDER_UNAVAILABLE",
      hasOtherActiveJob: false,
    }),
    false
  )
  assert.equal(
    computeStudioCanRetry({
      status: "failed",
      sourceVerified: true,
      errorCode: "PROVIDER_UNAVAILABLE",
      hasOtherActiveJob: true,
    }),
    false
  )
})

test("manifest interval lookup uses half-open [start_ms, end_ms) and isolates 4 FR-13 contexts", () => {
  const ptiManifest = buildPreviewManifestForContext("a1", "pti_basic", 30)
  const ipaManifest = buildPreviewManifestForContext("a2", "ipa_wujud", 30)

  assert.equal(ptiManifest.context_id, "pti_basic")
  assert.equal(ptiManifest.glossary_version, "0.2.0")
  assert.match(ptiManifest.segments[0].text_id, /perangkat keras/i)
  assert.ok(ptiManifest.segments.every((s) => s.mode === "text_only" && !s.cues.length))
  const old = buildPreviewManifestForContext("old", "db_basic", 30)
  assert.equal(old.context_id, "db_basic")
  assert.match(old.segments[0].text_id, /basis data/i)
  assert.equal(
    ptiManifest.segments.some((s) => s.text_id.toLowerCase().includes("mencair")),
    false
  )

  const segAtStart = findActiveSegmentAtMs(ipaManifest.segments, 5000)
  assert.equal(segAtStart?.segment_id, "a2-seg-2")
  const cueAtStart = findActiveCueAtMs(segAtStart, 5200)
  assert.equal(cueAtStart?.clip_id, "fixture_padat_cair_mencair")
  const cueAtExclusiveEnd = findActiveCueAtMs(segAtStart, 10400)
  assert.equal(cueAtExclusiveEnd, null)
})

test("preview studio store persists contextId, enforces 1 active job rule, and survives QuotaExceededError", () => {
  const prevWindow = globalThis.window
  const storageMap = new Map()
  let failWrites = false

  globalThis.window = {
    localStorage: {
      getItem(key) {
        return storageMap.has(key) ? storageMap.get(key) : null
      },
      setItem(key, value) {
        if (failWrites) throw new Error("QuotaExceededError")
        storageMap.set(key, String(value))
      },
      removeItem(key) {
        storageMap.delete(key)
      },
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true
    },
  }

  try {
    resetStudioPreviewStoreForTests()

    // Initial permanent failure NO_SPEECH cannot retry
    const failedAsset = findStudioPreviewAsset("studio-preview-failed")
    assert.ok(failedAsset)
    assert.equal(
      canRetryStudioAsset(failedAsset, getStudioPreviewAssetsSnapshot()),
      false
    )

    // Create a pti_basic asset while another processing job exists -> enters queued
    failWrites = true
    const created = createStudioPreviewAsset({
      title: "Praktikum PTI",
      contextId: "pti_basic",
      format: "MP4",
      durationSec: 120,
      sizeBytes: 22_000_000,
    })

    assert.equal(created.contextId, "pti_basic")
    assert.equal(created.status, "queued")
    assert.equal(isStudioPreviewStorageDegraded(), true)
    assert.equal(findStudioPreviewAsset(created.id)?.contextId, "pti_basic")

    advanceStudioPreviewAssetToReady(created.id)
    assert.equal(findStudioPreviewAsset(created.id)?.status, "ready")

    removeStudioPreviewAsset(created.id)
    assert.equal(findStudioPreviewAsset(created.id), null)
  } finally {
    resetStudioPreviewStoreForTests()
    if (prevWindow === undefined) {
      delete globalThis.window
    } else {
      globalThis.window = prevWindow
    }
  }
})
