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
  createStudioMediaPlaybackController,
  findActiveCueBinary,
  findActiveSegmentBinary,
  findActiveSegmentIndexBinary,
  normalizeStudioManifest,
  resolveRepeatSegmentTargetMs,
  resolveStudioClipUrl,
  resolveStudioPlaybackPresentation,
  shouldRunManifestFallbackClock,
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

test("S2-13 PR #40 review #1: clip cache rejects valid JSON whose clip_id does not match requested clip_id", async () => {
  const cache = createStudioClipCache({
    fetchImpl: async () =>
      new Response(JSON.stringify(makeValidClip("clip_B")), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
  })

  const snap = await cache.ensureClips("rs-lib-1", ["clip_A"])
  assert.equal(snap.statusByClipId.clip_A, "invalid")
  assert.equal(snap.clipsById.clip_A, undefined)
  assert.equal(snap.clipsById.clip_B, undefined)

  const okCompat = checkStudioManifestCompatibility(SAMPLE_MANIFEST)
  const presentation = resolveStudioPlaybackPresentation({
    compatibility: okCompat,
    activeSegment: SAMPLE_MANIFEST.segments[0],
    activeCue: SAMPLE_MANIFEST.segments[0].cues[0],
    activeClipStatus: snap.statusByClipId.clip_A,
    avatarEnabled: true,
    avatarEngineFallback: false,
    isPlaying: true,
    isBuffering: false,
  })
  assert.equal(presentation.translationStatus, "text_only")
  assert.equal(presentation.canAnimateCurrentCue, false)
  assert.equal(presentation.subtitleText, "Es batu mulai mencair.")
})

test("S2-13 PR #40 review #2: normalizeStudioManifest drops out-of-bounds cues and zero-duration rounded cues/segments", () => {
  const manifestWithOverflowCue = {
    ...SAMPLE_MANIFEST,
    duration_ms: 2000,
    segments: [
      {
        segment_id: "seg-zero-rounded",
        start_ms: 0.1,
        end_ms: 0.4,
        text_id: "Terlalu pendek setelah pembulatan",
        mode: "supported",
        cues: [],
      },
      {
        segment_id: "seg-A",
        start_ms: 0,
        end_ms: 1000,
        text_id: "Segmen A dengan cue keluar batas",
        mode: "supported",
        cues: [
          {
            clip_id: "clip_inside",
            t_start_ms: 100,
            t_end_ms: 500,
            transition_ms: 0,
          },
          {
            clip_id: "clip_zero_rounded",
            t_start_ms: 500.1,
            t_end_ms: 500.4,
            transition_ms: 0,
          },
          {
            clip_id: "clip_crossing_boundary",
            t_start_ms: 800,
            t_end_ms: 1200,
            transition_ms: 0,
          },
          {
            clip_id: "clip_outside_in_seg_B",
            t_start_ms: 1100,
            t_end_ms: 1800,
            transition_ms: 0,
          },
        ],
      },
      {
        segment_id: "seg-B",
        start_ms: 1000,
        end_ms: 2000,
        text_id: "Segmen B teks saja",
        mode: "text_only",
        cues: [],
      },
    ],
  }

  const normalized = normalizeStudioManifest(manifestWithOverflowCue)
  assert.deepEqual(
    normalized.segments.map((s) => s.segment_id),
    ["seg-A", "seg-B"]
  )
  assert.deepEqual(
    normalized.segments[0].cues.map((c) => c.clip_id),
    ["clip_inside"]
  )

  const sequence = buildCueSequenceFromStudioManifest(normalized)
  const clipsById = {
    clip_inside: makeValidClip("clip_inside"),
    clip_crossing_boundary: makeValidClip("clip_crossing_boundary"),
    clip_outside_in_seg_B: makeValidClip("clip_outside_in_seg_B"),
  }
  // Inside seg-B (text_only), avatar must stay neutral and never play leaked cues from seg-A
  const evalInSegB = evaluateCueSequenceAt(sequence, 1300, clipsById)
  assert.equal(evalInSegB.mode, "neutral")
  assert.equal(evalInSegB.reason, "gap")
})

test("S2-13 PR #40 review #3: aborting ensureClips then immediately re-requesting starts a fresh fetch and isolates old finally", async () => {
  let fetchCount = 0
  let resolveFirstLate
  let resolveSecond

  const fakeFetch = (_url, init) => {
    fetchCount += 1
    const attempt = fetchCount
    if (attempt === 1) {
      return new Promise((resolve, reject) => {
        resolveFirstLate = resolve
        init?.signal?.addEventListener(
          "abort",
          () => {
            // Delay the abort rejection slightly so attempt 2 is already inFlight when attempt 1 finally runs
            setTimeout(() => {
              reject(new DOMException("Aborted", "AbortError"))
            }, 15)
          },
          { once: true }
        )
      })
    }
    return new Promise((resolve) => {
      resolveSecond = () =>
        resolve(
          new Response(JSON.stringify(makeValidClip("clip_A")), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          })
        )
    })
  }

  const cache = createStudioClipCache({ fetchImpl: fakeFetch })

  const ctrl1 = new AbortController()
  const p1 = cache.ensureClips("rs-lib-1", ["clip_A"], ctrl1.signal)
  assert.equal(fetchCount, 1)

  // Abort caller 1, then immediately start caller 2 with a fresh signal
  ctrl1.abort()
  const ctrl2 = new AbortController()
  const p2 = cache.ensureClips("rs-lib-1", ["clip_A"], ctrl2.signal)

  // Caller 2 must immediately start a second fetch instead of awaiting cancelled attempt 1
  assert.equal(fetchCount, 2)

  // Wait long enough for attempt 1's delayed abort & finally to execute while attempt 2 is still in-flight
  await p1
  await new Promise((r) => setTimeout(r, 35))

  // A third caller joining while attempt 2 is still in-flight must share attempt 2 (not spawn attempt 3)
  const p3 = cache.ensureClips("rs-lib-1", ["clip_A"])
  assert.equal(fetchCount, 2)

  // Complete attempt 2
  resolveSecond()
  const [snap2, snap3] = await Promise.all([p2, p3])
  assert.equal(snap2.statusByClipId.clip_A, "ready")
  assert.equal(snap2.clipsById.clip_A?.clip_id, "clip_A")
  assert.equal(snap3.statusByClipId.clip_A, "ready")
  assert.ok(resolveFirstLate)
})

test("S2-13 PR #40 review #4: delayed audio & video metadata queues Play and segment selection without fake playback, restricts manifest clock to fallback, and handles rejected play()", async () => {
  function makeMockMediaElement(kind, options = {}) {
    const el = {
      kind,
      currentTime: 0,
      duration: options.durationSec ?? 12,
      playbackRate: 1,
      paused: true,
      ended: false,
      playCalls: 0,
      pauseCalls: 0,
      play() {
        el.playCalls += 1
        if (options.rejectPlay) {
          el.paused = true
          return Promise.reject(
            new DOMException("Autoplay blocked", "NotAllowedError")
          )
        }
        el.paused = false
        return Promise.resolve()
      },
      pause() {
        el.pauseCalls += 1
        el.paused = true
      },
    }
    return el
  }

  // Test BOTH audio (MP3/WAV) and video (MP4) with delayed metadata
  for (const kind of ["audio", "video"]) {
    let blockedNotices = 0
    const controller = createStudioMediaPlaybackController({
      onPlayBlocked: () => {
        blockedNotices += 1
      },
    })
    controller.syncContext({
      hasMediaUrl: true,
      manifestDurationMs: 12000,
      assetDurationMs: 12000,
      playbackRate: 1.25,
    })

    const el = makeMockMediaElement(kind, { durationSec: 12 })

    // 1. User clicks Play while metadata is still idle -> never fakes isPlaying or runs fallback clock
    await controller.togglePlay(el)
    let st = controller.getState()
    assert.equal(st.mediaLoadState, "idle")
    assert.equal(st.isPlaying, false)
    assert.equal(st.pendingPlay, true)
    assert.equal(st.isBuffering, true)
    assert.equal(el.playCalls, 0)
    assert.equal(el.paused, true)
    assert.equal(shouldRunManifestFallbackClock(st.mediaLoadState, true), false)

    // Fallback clock step during idle must be a complete no-op
    controller.stepFallbackClock(250)
    assert.equal(controller.getState().currentMs, 0)

    // 2. User also clicks a segment at 4200ms while still idle -> queued, position/status still follows real media
    await controller.seekToMs(4200, { autoPlay: true, el })
    st = controller.getState()
    assert.equal(st.isPlaying, false)
    assert.equal(st.pendingPlay, true)
    assert.equal(st.pendingSeekMs, 4200)
    assert.equal(st.currentMs, 0)
    assert.equal(el.playCalls, 0)

    // 3. Metadata finally arrives -> applies playbackRate, queued seek, and invokes el.play()
    await controller.handleLoadedMetadata(el)
    st = controller.getState()
    assert.equal(st.mediaLoadState, "ready")
    assert.equal(el.playbackRate, 1.25)
    assert.equal(el.currentTime, 4.2)
    assert.equal(el.playCalls, 1)
    assert.equal(el.paused, false)
    assert.equal(st.isPlaying, true)
    assert.equal(st.isBuffering, false)
    assert.equal(st.currentMs, 4200)
    assert.equal(blockedNotices, 0)
  }

  // Test BOTH audio and video when play() is rejected (both after delayed metadata and while ready)
  for (const kind of ["audio", "video"]) {
    let blockedNotices = 0
    const controller = createStudioMediaPlaybackController({
      onPlayBlocked: () => {
        blockedNotices += 1
      },
    })
    controller.syncContext({
      hasMediaUrl: true,
      manifestDurationMs: 10000,
      assetDurationMs: 10000,
      playbackRate: 1,
    })

    const el = makeMockMediaElement(kind, { durationSec: 10, rejectPlay: true })

    // Queue Play + segment seek at 3000ms during idle, then resolve metadata with play() rejected
    await controller.seekToMs(3000, { autoPlay: true, el })
    await controller.handleLoadedMetadata(el)
    let st = controller.getState()
    assert.equal(st.mediaLoadState, "ready")
    assert.equal(el.playCalls, 1)
    assert.equal(el.paused, true)
    assert.equal(st.isPlaying, false)
    assert.equal(st.playBlocked, true)
    assert.equal(st.currentMs, 3000)
    assert.equal(blockedNotices, 1)

    // Direct togglePlay while ready with play() rejected also stays paused and honest
    await controller.togglePlay(el)
    st = controller.getState()
    assert.equal(el.playCalls, 2)
    assert.equal(el.paused, true)
    assert.equal(st.isPlaying, false)
    assert.equal(blockedNotices, 2)
  }

  // Test canceling queued Play during idle before metadata arrives + fallback activation on media error
  {
    const controller = createStudioMediaPlaybackController()
    controller.syncContext({
      hasMediaUrl: true,
      manifestDurationMs: 8000,
      assetDurationMs: 8000,
      playbackRate: 1,
    })
    const el = makeMockMediaElement("audio", { durationSec: 8 })

    await controller.togglePlay(el)
    assert.equal(controller.getState().pendingPlay, true)
    await controller.togglePlay(el) // second click cancels queued play
    assert.equal(controller.getState().pendingPlay, false)
    assert.equal(controller.getState().isBuffering, false)

    await controller.handleLoadedMetadata(el)
    assert.equal(el.playCalls, 0)
    assert.equal(controller.getState().isPlaying, false)

    // Now test media error transitioning queued seek+play into real fallback clock
    const fallbackCtrl = createStudioMediaPlaybackController()
    fallbackCtrl.syncContext({
      hasMediaUrl: true,
      manifestDurationMs: 8000,
      assetDurationMs: 8000,
      playbackRate: 1,
    })
    await fallbackCtrl.seekToMs(2000, { autoPlay: true, el: null })
    assert.equal(fallbackCtrl.getState().isPlaying, false)
    fallbackCtrl.handleMediaError()
    assert.equal(fallbackCtrl.getState().mediaLoadState, "fallback")
    assert.equal(
      shouldRunManifestFallbackClock(
        fallbackCtrl.getState().mediaLoadState,
        true
      ),
      true
    )
    assert.equal(fallbackCtrl.getState().currentMs, 2000)
    assert.equal(fallbackCtrl.getState().isPlaying, true)
    fallbackCtrl.stepFallbackClock(250)
    assert.equal(fallbackCtrl.getState().currentMs, 2250)
  }
})
