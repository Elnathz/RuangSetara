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
  buildStudioMediaUrl,
  checkStudioManifestCompatibility,
  clampStudioTimeMs,
  collectPrefetchClipIds,
  createStudioClipCache,
  findActiveCueBinary,
  findActiveSegmentBinary,
  findActiveSegmentIndexBinary,
  normalizeStudioManifest,
  resolveRepeatSegmentTargetMs,
  resolveStudioClipUrl,
  resolveStudioPlaybackPresentation,
} = await import("../features/studio/studio-player-sync.ts")

const { fetchStudioManifest } = await import(
  "../features/studio/studio-api.ts"
)
const { buildCueSequenceFromStudioManifest, evaluateCueSequenceAt } =
  await import("../features/avatar/cue-sequencer.ts")

function makeValidClip(clipId, rigVersion = "rs-humanoid-v1") {
  return {
    clip_id: clipId,
    rig_version: rigVersion,
    duration_ms: 1400,
    fps_source: 30,
    tracks: [
      {
        bone: "rightHand",
        t_ms: [0, 700, 1400],
        q_xyzw: [
          [0, 0, 0, 1],
          [0, 0.258819, 0, 0.965926],
          [0, 0, 0, 1],
        ],
      },
    ],
    expression_tracks: [],
    review_status: "approved",
  }
}

const SAMPLE_MANIFEST = {
  schema_version: 1,
  asset_id: "00000000-0000-4000-8000-000000000401",
  context_id: "ipa_wujud",
  result_version: 2,
  engine_version: "rs-engine-1",
  glossary_version: "0.2.0",
  library_version: "rs-lib-1",
  rig_version: "rs-humanoid-v1",
  duration_ms: 15000,
  segments: [
    {
      segment_id: "seg-1",
      start_ms: 1000,
      end_ms: 4000,
      text_id: "Es batu mulai mencair.",
      mode: "supported",
      cues: [
        {
          clip_id: "clip_es",
          t_start_ms: 1100,
          t_end_ms: 2300,
          transition_ms: 0,
        },
        {
          clip_id: "clip_mencair",
          t_start_ms: 2300,
          t_end_ms: 3700,
          transition_ms: 160,
        },
      ],
    },
    {
      segment_id: "seg-2",
      start_ms: 5000,
      end_ms: 8000,
      text_id: "Proses sublimasi langsung ke gas.",
      mode: "text_only",
      cues: [],
    },
    {
      segment_id: "seg-3",
      start_ms: 8500,
      end_ms: 11500,
      text_id: "Air dingin membeku di freezer.",
      mode: "partial",
      cues: [
        {
          clip_id: "clip_membeku",
          t_start_ms: 9000,
          t_end_ms: 10400,
          transition_ms: 120,
        },
      ],
    },
    {
      segment_id: "seg-4",
      start_ms: 12000,
      end_ms: 14500,
      text_id: "teks ini harus dibuang untuk unrecognized",
      mode: "unrecognized",
      cues: [
        {
          clip_id: "clip_invalid_in_unrecognized",
          t_start_ms: 12100,
          t_end_ms: 13000,
          transition_ms: 0,
        },
      ],
    },
  ],
}

test("S2-13 URL builders reject invalid UUIDs and path traversal", () => {
  assert.equal(
    buildStudioMediaUrl("00000000-0000-4000-8000-000000000401"),
    "/api/v1/studio/assets/00000000-0000-4000-8000-000000000401/media"
  )
  assert.equal(buildStudioMediaUrl("../etc/passwd"), null)
  assert.equal(buildStudioMediaUrl("not-a-uuid"), null)

  assert.equal(
    resolveStudioClipUrl("rs-lib-1", "clip_mencair"),
    "/animations/rs-lib-1/clip_mencair.json"
  )
  assert.equal(resolveStudioClipUrl("rs-lib-1", "../secret"), null)
  assert.equal(resolveStudioClipUrl("rs/lib", "clip_a"), null)
  assert.equal(resolveStudioClipUrl("rs-lib-1", "clip_a", "//evil.com"), null)
})

test("S2-13 manifest normalization & O(log n) binary search honor half-open [start, end) intervals", () => {
  const normalized = normalizeStudioManifest({
    ...SAMPLE_MANIFEST,
    segments: [...SAMPLE_MANIFEST.segments].reverse(),
  })

  assert.deepEqual(
    normalized.segments.map((s) => s.segment_id),
    ["seg-1", "seg-2", "seg-3", "seg-4"]
  )
  // Unrecognized segment must drop fabricated text_id and cues
  assert.equal(normalized.segments[3].text_id, "")
  assert.deepEqual(normalized.segments[3].cues, [])

  // Gap before first segment
  assert.equal(findActiveSegmentIndexBinary(normalized.segments, 999), -1)
  // Inclusive start
  assert.equal(findActiveSegmentBinary(normalized.segments, 1000)?.segment_id, "seg-1")
  // Exclusive end
  assert.equal(findActiveSegmentBinary(normalized.segments, 4000), null)
  // Gap between seg-1 and seg-2
  assert.equal(findActiveSegmentBinary(normalized.segments, 4500), null)
  // Boundary between direct-join cues inside seg-1: [1100, 2300) and [2300, 3700)
  const seg1 = normalized.segments[0]
  assert.equal(findActiveCueBinary(seg1, 1099), null)
  assert.equal(findActiveCueBinary(seg1, 1100)?.clip_id, "clip_es")
  assert.equal(findActiveCueBinary(seg1, 2299)?.clip_id, "clip_es")
  assert.equal(findActiveCueBinary(seg1, 2300)?.clip_id, "clip_mencair")
  assert.equal(findActiveCueBinary(seg1, 3700), null)

  // Repeat active segment / repeat previous passed segment during gap / jump to first before start
  assert.equal(resolveRepeatSegmentTargetMs(normalized.segments, 2600), 1000)
  assert.equal(resolveRepeatSegmentTargetMs(normalized.segments, 4500), 1000)
  assert.equal(resolveRepeatSegmentTargetMs(normalized.segments, 200), 1000)
  assert.equal(resolveRepeatSegmentTargetMs(normalized.segments, 9500), 8500)
  assert.equal(clampStudioTimeMs(-50, 15000), 0)
  assert.equal(clampStudioTimeMs(99999, 15000), 15000)
})

test("S2-13 compatibility guard fails closed on rig_version mismatch or missing library_version", () => {
  const ok = checkStudioManifestCompatibility(SAMPLE_MANIFEST)
  assert.equal(ok.canPlayCues, true)
  assert.equal(ok.reason, "ok")

  const badRig = checkStudioManifestCompatibility({
    ...SAMPLE_MANIFEST,
    rig_version: "rs-humanoid-v99",
  })
  assert.equal(badRig.canPlayCues, false)
  assert.equal(badRig.reason, "rig_mismatch")
  assert.match(badRig.message ?? "", /Subtitle Bahasa Indonesia tetap/)

  const missingLib = checkStudioManifestCompatibility({
    ...SAMPLE_MANIFEST,
    library_version: "   ",
  })
  assert.equal(missingLib.canPlayCues, false)
  assert.equal(missingLib.reason, "missing_library_version")
})

test("S2-13 clip cache deduplicates requests, validates clips, and fails closed on 404 or rig mismatch", async () => {
  const requestedUrls = []
  const fakeFetch = async (url) => {
    requestedUrls.push(String(url))
    if (String(url).endsWith("/clip_es.json")) {
      return new Response(JSON.stringify(makeValidClip("clip_es")), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    }
    if (String(url).endsWith("/clip_mencair.json")) {
      return new Response(
        JSON.stringify(makeValidClip("clip_mencair", "rs-humanoid-v0")),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }
      )
    }
    return new Response("Not Found", { status: 404 })
  }

  const cache = createStudioClipCache({ fetchImpl: fakeFetch })
  const normalized = normalizeStudioManifest(SAMPLE_MANIFEST)
  const prefetchIds = collectPrefetchClipIds(normalized.segments, 1200, 2)
  assert.deepEqual(prefetchIds, ["clip_es", "clip_mencair", "clip_membeku"])

  // Fire two concurrent ensureClips calls to verify in-flight deduplication
  const [snap1, snap2] = await Promise.all([
    cache.ensureClips("rs-lib-1", prefetchIds),
    cache.ensureClips("rs-lib-1", prefetchIds),
  ])

  assert.equal(requestedUrls.length, 3)
  assert.equal(snap1.statusByClipId.clip_es, "ready")
  assert.equal(snap1.statusByClipId.clip_mencair, "rig_mismatch")
  assert.equal(snap1.statusByClipId.clip_membeku, "missing")
  assert.ok(snap2.clipsById.clip_es)
  assert.equal(snap2.clipsById.clip_mencair, undefined)
  assert.deepEqual(snap2.missingClipIds, ["clip_membeku"])
  assert.deepEqual(snap2.mismatchClipIds, ["clip_mencair"])

  // Subsequent ensureClips does not re-fetch cached ready/missing/mismatch clips
  await cache.ensureClips("rs-lib-1", prefetchIds)
  assert.equal(requestedUrls.length, 3)

  // Verify sequencer evaluates seek deterministically with loaded & missing clips (zero stale pose)
  const sequence = buildCueSequenceFromStudioManifest(normalized)
  const evalReady = evaluateCueSequenceAt(sequence, 1500, snap2.clipsById)
  assert.equal(evalReady.mode, "active")
  assert.equal(evalReady.activeClipId, "clip_es")

  const evalMismatch = evaluateCueSequenceAt(sequence, 2600, snap2.clipsById)
  assert.equal(evalMismatch.mode, "neutral")
  assert.equal(evalMismatch.reason, "missing_clip")

  const evalTextOnlyGap = evaluateCueSequenceAt(sequence, 6000, snap2.clipsById)
  assert.equal(evalTextOnlyGap.mode, "neutral")
  assert.equal(evalTextOnlyGap.reason, "gap")
})

test("S2-13 presentation resolver handles supported, partial, text_only, unrecognized, buffering, and WebGL fallback honestly", () => {
  const normalized = normalizeStudioManifest(SAMPLE_MANIFEST)
  const okCompat = checkStudioManifestCompatibility(normalized)

  // Supported + clip ready + playing
  const pSupported = resolveStudioPlaybackPresentation({
    compatibility: okCompat,
    activeSegment: normalized.segments[0],
    activeCue: normalized.segments[0].cues[0],
    activeClipStatus: "ready",
    avatarEnabled: true,
    avatarEngineFallback: false,
    isPlaying: true,
    isBuffering: false,
  })
  assert.equal(pSupported.subtitleKind, "caption")
  assert.equal(pSupported.subtitleText, "Es batu mulai mencair.")
  assert.equal(pSupported.translationStatus, "signing")
  assert.equal(pSupported.shouldFreezeAvatar, false)
  assert.equal(pSupported.canAnimateCurrentCue, true)

  // Buffering freezes avatar while preserving subtitle
  const pBuffering = resolveStudioPlaybackPresentation({
    compatibility: okCompat,
    activeSegment: normalized.segments[0],
    activeCue: normalized.segments[0].cues[0],
    activeClipStatus: "ready",
    avatarEnabled: true,
    avatarEngineFallback: false,
    isPlaying: true,
    isBuffering: true,
  })
  assert.equal(pBuffering.shouldFreezeAvatar, true)
  assert.equal(pBuffering.badgeLabel, "Menyangga media")
  assert.equal(pBuffering.subtitleText, "Es batu mulai mencair.")

  // Missing clip falls back to text_only honestly
  const pMissing = resolveStudioPlaybackPresentation({
    compatibility: okCompat,
    activeSegment: normalized.segments[0],
    activeCue: normalized.segments[0].cues[0],
    activeClipStatus: "missing",
    avatarEnabled: true,
    avatarEngineFallback: false,
    isPlaying: true,
    isBuffering: false,
  })
  assert.equal(pMissing.translationStatus, "text_only")
  assert.equal(pMissing.canAnimateCurrentCue, false)
  assert.equal(pMissing.subtitleText, "Es batu mulai mencair.")

  // text_only segment
  const pTextOnly = resolveStudioPlaybackPresentation({
    compatibility: okCompat,
    activeSegment: normalized.segments[1],
    activeCue: null,
    activeClipStatus: "idle",
    avatarEnabled: true,
    avatarEngineFallback: false,
    isPlaying: true,
    isBuffering: false,
  })
  assert.equal(pTextOnly.translationStatus, "text_only")
  assert.equal(pTextOnly.badgeLabel, "Teks ditampilkan")

  // partial segment with cue ready
  const pPartial = resolveStudioPlaybackPresentation({
    compatibility: okCompat,
    activeSegment: normalized.segments[2],
    activeCue: normalized.segments[2].cues[0],
    activeClipStatus: "ready",
    avatarEnabled: true,
    avatarEngineFallback: false,
    isPlaying: true,
    isBuffering: false,
  })
  assert.equal(pPartial.translationStatus, "signing")
  assert.equal(pPartial.badgeLabel, "Sebagian tersedia")

  // unrecognized segment NEVER fabricates subtitle text
  const pUnrecognized = resolveStudioPlaybackPresentation({
    compatibility: okCompat,
    activeSegment: normalized.segments[3],
    activeCue: null,
    activeClipStatus: "idle",
    avatarEnabled: true,
    avatarEngineFallback: false,
    isPlaying: true,
    isBuffering: false,
  })
  assert.equal(pUnrecognized.subtitleKind, "unrecognized")
  assert.equal(pUnrecognized.translationStatus, "disrupted")
  assert.doesNotMatch(pUnrecognized.subtitleText, /teks ini harus dibuang/)

  // WebGL fallback keeps subtitle visible
  const pWebGlFallback = resolveStudioPlaybackPresentation({
    compatibility: okCompat,
    activeSegment: normalized.segments[0],
    activeCue: normalized.segments[0].cues[0],
    activeClipStatus: "ready",
    avatarEnabled: true,
    avatarEngineFallback: true,
    isPlaying: true,
    isBuffering: false,
  })
  assert.equal(pWebGlFallback.translationStatus, "disrupted")
  assert.equal(pWebGlFallback.subtitleText, "Es batu mulai mencair.")
  assert.equal(pWebGlFallback.shouldFreezeAvatar, true)
})

test("S2-13 fetchStudioManifest supports optional version query and normalizes segments", async () => {
  let calledUrl = ""
  const res = await fetchStudioManifest(
    "00000000-0000-4000-8000-000000000401",
    {
      version: 2,
      fetchImpl: async (url) => {
        calledUrl = String(url)
        return new Response(JSON.stringify({ data: SAMPLE_MANIFEST }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })
      },
    }
  )
  assert.equal(
    calledUrl,
    "/api/v1/studio/assets/00000000-0000-4000-8000-000000000401/manifest?version=2"
  )
  assert.equal(res.ok, true)
  if (res.ok) {
    assert.equal(res.data.segments.length, 4)
    assert.equal(res.data.segments[3].text_id, "")
  }
})
