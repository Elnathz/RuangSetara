/**
 * STUDIO PLAYER SYNC & CLIP LOADER (WBS S2-13)
 *
 * Modul murni tanpa ketergantungan Three.js atau DOM untuk:
 * 1. Binary search O(log n) segmen & cue Studio pada interval [start, end)
 * 2. Validasi kompatibilitas rig_version & library_version manifest
 * 3. Cache + prefetch klip animasi per clip_id dengan fallback fail-closed
 * 4. Resolusi status subtitle & avatar jujur untuk mode supported, partial,
 *    text_only, dan unrecognized sesuai packages/contracts/studio-v1.md dan TDD 11.3.
 */

import {
  SUPPORTED_RIG_VERSION,
  validateCanonicalClip,
  type AvatarTranslationStatus,
  type CanonicalClipData,
} from "@/features/avatar/contracts"
import type { CueSequenceClipsMap } from "@/features/avatar/cue-sequencer"
import {
  STUDIO_SEGMENT_MODE_META,
  STUDIO_SUPPORTED_RIG_VERSION,
  type StudioAnimationCue,
  type StudioManifest,
  type StudioManifestSegment,
  type StudioSegmentMode,
} from "./contracts"

const SAFE_SLUG_PATTERN = /^[A-Za-z0-9._-]{1,128}$/
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export const STUDIO_DEFAULT_CLIP_BASE_PATH = "/animations"

export type StudioClipLoadStatus =
  | "idle"
  | "loading"
  | "ready"
  | "missing"
  | "rig_mismatch"
  | "invalid"
  | "error"

export interface StudioManifestCompatibility {
  rigCompatible: boolean
  libraryDeclared: boolean
  canPlayCues: boolean
  reason: "ok" | "rig_mismatch" | "missing_library_version"
  message: string | null
}

export interface StudioClipCacheSnapshot {
  clipsById: CueSequenceClipsMap
  statusByClipId: Readonly<Record<string, StudioClipLoadStatus>>
  loadingClipIds: readonly string[]
  missingClipIds: readonly string[]
  mismatchClipIds: readonly string[]
}

export interface StudioClipCache {
  ensureClips: (
    libraryVersion: string,
    clipIds: readonly string[],
    signal?: AbortSignal
  ) => Promise<StudioClipCacheSnapshot>
  getSnapshot: (libraryVersion: string) => StudioClipCacheSnapshot
  resetErrors: (libraryVersion?: string) => void
}

export interface StudioPlaybackPresentation {
  subtitleKind: "caption" | "unrecognized" | "idle"
  subtitleText: string
  translationStatus: AvatarTranslationStatus
  badgeLabel: string
  badgeClass: string
  avatarHelperText: string
  shouldFreezeAvatar: boolean
  canAnimateCurrentCue: boolean
}

export function buildStudioMediaUrl(assetId: string): string | null {
  const trimmed = assetId.trim()
  if (!UUID_PATTERN.test(trimmed)) return null
  return `/api/v1/studio/assets/${encodeURIComponent(trimmed)}/media`
}

export function resolveStudioClipUrl(
  libraryVersion: string,
  clipId: string,
  basePath = STUDIO_DEFAULT_CLIP_BASE_PATH
): string | null {
  const safeLib = libraryVersion.trim()
  const safeClip = clipId.trim()
  if (!SAFE_SLUG_PATTERN.test(safeLib) || !SAFE_SLUG_PATTERN.test(safeClip)) {
    return null
  }
  const cleanBase = basePath.endsWith("/") ? basePath.slice(0, -1) : basePath
  if (!cleanBase.startsWith("/") || cleanBase.startsWith("//")) {
    return null
  }
  return `${cleanBase}/${encodeURIComponent(safeLib)}/${encodeURIComponent(safeClip)}.json`
}

export function checkStudioManifestCompatibility(
  manifest: Pick<StudioManifest, "rig_version" | "library_version"> | null
): StudioManifestCompatibility {
  if (!manifest) {
    return {
      rigCompatible: true,
      libraryDeclared: false,
      canPlayCues: false,
      reason: "missing_library_version",
      message: null,
    }
  }

  const rig = (manifest.rig_version ?? "").trim()
  if (rig !== STUDIO_SUPPORTED_RIG_VERSION || rig !== SUPPORTED_RIG_VERSION) {
    return {
      rigCompatible: false,
      libraryDeclared: Boolean((manifest.library_version ?? "").trim()),
      canPlayCues: false,
      reason: "rig_mismatch",
      message: `Manifest menggunakan rig "${rig || "tidak dikenal"}", sedangkan pemutar mendukung "${STUDIO_SUPPORTED_RIG_VERSION}". Subtitle Bahasa Indonesia tetap ditampilkan.`,
    }
  }

  const lib = (manifest.library_version ?? "").trim()
  if (!lib) {
    return {
      rigCompatible: true,
      libraryDeclared: false,
      canPlayCues: false,
      reason: "missing_library_version",
      message:
        "Manifest tidak mencantumkan versi pustaka isyarat (library_version). Avatar tetap pada posisi netral dan subtitle tetap ditampilkan.",
    }
  }

  return {
    rigCompatible: true,
    libraryDeclared: true,
    canPlayCues: true,
    reason: "ok",
    message: null,
  }
}

const VALID_SEGMENT_MODES = new Set<StudioSegmentMode>([
  "supported",
  "partial",
  "text_only",
  "unrecognized",
])

/**
 * Menormalkan manifest hasil server agar segmen & cue terurut naik,
 * tidak tumpang tindih, dan durasi total konsisten.
 */
export function normalizeStudioManifest(raw: StudioManifest): StudioManifest {
  const sanitizedSegments: StudioManifestSegment[] = []

  const rawSegments = Array.isArray(raw.segments) ? raw.segments : []
  const sortedRaw = [...rawSegments]
    .filter(
      (seg) =>
        seg &&
        typeof seg.segment_id === "string" &&
        Number.isFinite(seg.start_ms) &&
        Number.isFinite(seg.end_ms) &&
        seg.start_ms >= 0 &&
        seg.end_ms > seg.start_ms
    )
    .sort((a, b) => a.start_ms - b.start_ms)

  for (const seg of sortedRaw) {
    const startMs = Math.round(seg.start_ms)
    const endMs = Math.round(seg.end_ms)
    if (endMs <= startMs) {
      continue
    }
    const prev = sanitizedSegments[sanitizedSegments.length - 1]
    if (prev && startMs < prev.end_ms) {
      continue
    }

    const mode: StudioSegmentMode = VALID_SEGMENT_MODES.has(seg.mode)
      ? seg.mode
      : "text_only"

    const rawCues =
      mode === "text_only" || mode === "unrecognized" || !Array.isArray(seg.cues)
        ? []
        : seg.cues

    const sortedCues = [...rawCues]
      .filter(
        (cue) =>
          cue &&
          typeof cue.clip_id === "string" &&
          cue.clip_id.trim().length > 0 &&
          Number.isFinite(cue.t_start_ms) &&
          Number.isFinite(cue.t_end_ms) &&
          cue.t_start_ms >= 0 &&
          cue.t_end_ms > cue.t_start_ms
      )
      .map((cue) => ({
        clip_id: cue.clip_id.trim(),
        t_start_ms: Math.round(cue.t_start_ms),
        t_end_ms: Math.round(cue.t_end_ms),
        transition_ms:
          Number.isFinite(cue.transition_ms) && cue.transition_ms >= 0
            ? Math.round(cue.transition_ms)
            : 0,
      }))
      .filter(
        (cue) =>
          cue.t_end_ms > cue.t_start_ms &&
          cue.t_start_ms >= startMs &&
          cue.t_end_ms <= endMs
      )
      .sort((a, b) => a.t_start_ms - b.t_start_ms)

    const validCues: StudioAnimationCue[] = []
    for (const cue of sortedCues) {
      const prevCue = validCues[validCues.length - 1]
      if (prevCue && cue.t_start_ms < prevCue.t_end_ms) {
        continue
      }
      validCues.push(cue)
    }

    sanitizedSegments.push({
      segment_id: seg.segment_id,
      start_ms: startMs,
      end_ms: endMs,
      text_id:
        mode === "unrecognized"
          ? ""
          : typeof seg.text_id === "string"
            ? seg.text_id
            : "",
      mode,
      cues: validCues,
    })
  }

  const lastSegmentEnd =
    sanitizedSegments.length > 0
      ? sanitizedSegments[sanitizedSegments.length - 1].end_ms
      : 0
  const declaredDuration =
    Number.isFinite(raw.duration_ms) && raw.duration_ms > 0
      ? Math.round(raw.duration_ms)
      : 0

  return {
    ...raw,
    duration_ms: Math.max(declaredDuration, lastSegmentEnd),
    segments: sanitizedSegments,
  }
}

export function clampStudioTimeMs(timeMs: number, durationMs: number): number {
  if (!Number.isFinite(timeMs) || timeMs <= 0) return 0
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 0
  return Math.min(Math.round(durationMs), Math.round(timeMs))
}

/**
 * Binary search O(log n) pada segmen terurut dengan interval [start_ms, end_ms).
 */
export function findActiveSegmentIndexBinary(
  segments: readonly StudioManifestSegment[],
  timeMs: number
): number {
  if (!Number.isFinite(timeMs) || timeMs < 0 || segments.length === 0) {
    return -1
  }

  let lo = 0
  let hi = segments.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const seg = segments[mid]
    if (timeMs < seg.start_ms) {
      hi = mid - 1
    } else if (timeMs >= seg.end_ms) {
      lo = mid + 1
    } else {
      return mid
    }
  }
  return -1
}

export function findActiveSegmentBinary(
  segments: readonly StudioManifestSegment[],
  timeMs: number
): StudioManifestSegment | null {
  const idx = findActiveSegmentIndexBinary(segments, timeMs)
  return idx >= 0 ? segments[idx] : null
}

/**
 * Binary search O(log n) pada cue terurut dengan interval [t_start_ms, t_end_ms).
 */
export function findActiveCueBinary(
  segment: StudioManifestSegment | null,
  timeMs: number
): StudioAnimationCue | null {
  if (!segment || segment.cues.length === 0 || !Number.isFinite(timeMs)) {
    return null
  }

  const cues = segment.cues
  let lo = 0
  let hi = cues.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >> 1
    const cue = cues[mid]
    if (timeMs < cue.t_start_ms) {
      hi = mid - 1
    } else if (timeMs >= cue.t_end_ms) {
      lo = mid + 1
    } else {
      return cue
    }
  }
  return null
}

/**
 * Menentukan titik ulang saat pengguna menekan "Ulangi segmen":
 * - Jika sedang di dalam segmen aktif, ulangi dari start_ms segmen itu.
 * - Jika berada di jeda antar segmen, ulangi segmen terakhir yang baru saja lewat.
 * - Jika sebelum segmen pertama, lompat ke segmen pertama.
 */
export function resolveRepeatSegmentTargetMs(
  segments: readonly StudioManifestSegment[],
  currentMs: number
): number | null {
  if (segments.length === 0) return null
  const activeIdx = findActiveSegmentIndexBinary(segments, currentMs)
  if (activeIdx >= 0) {
    return segments[activeIdx].start_ms
  }

  let previousSeg: StudioManifestSegment | null = null
  for (const seg of segments) {
    if (seg.start_ms <= currentMs) {
      previousSeg = seg
    } else {
      break
    }
  }
  return previousSeg ? previousSeg.start_ms : segments[0].start_ms
}

/**
 * Mengumpulkan daftar clip_id unik pada segmen aktif + segmen berikutnya
 * untuk prefetch tanpa memblokir awal pemutaran.
 */
export function collectPrefetchClipIds(
  segments: readonly StudioManifestSegment[],
  timeMs: number,
  lookaheadSegments = 2
): string[] {
  if (segments.length === 0) return []

  let anchorIdx = findActiveSegmentIndexBinary(segments, timeMs)
  if (anchorIdx < 0) {
    anchorIdx = segments.findIndex((seg) => seg.start_ms >= timeMs)
    if (anchorIdx < 0) {
      return []
    }
  }

  const endIdx = Math.min(
    segments.length - 1,
    anchorIdx + Math.max(0, lookaheadSegments)
  )
  const seen = new Set<string>()
  const result: string[] = []
  for (let i = anchorIdx; i <= endIdx; i += 1) {
    const seg = segments[i]
    if (seg.mode === "text_only" || seg.mode === "unrecognized") continue
    for (const cue of seg.cues) {
      if (!seen.has(cue.clip_id)) {
        seen.add(cue.clip_id)
        result.push(cue.clip_id)
      }
    }
  }
  return result
}

export function createStudioClipCache(options?: {
  fetchImpl?: typeof fetch
  resolveUrl?: (libraryVersion: string, clipId: string) => string | null
}): StudioClipCache {
  const fetchImpl = options?.fetchImpl ?? fetch
  const resolveUrl = options?.resolveUrl ?? resolveStudioClipUrl

  interface InFlightEntry {
    controller: AbortController
    promise: Promise<void>
    waiters: number
    aborted: boolean
  }

  const clips = new Map<string, CanonicalClipData>()
  const statuses = new Map<string, StudioClipLoadStatus>()
  const inFlight = new Map<string, InFlightEntry>()

  function makeKey(libraryVersion: string, clipId: string): string {
    return `${libraryVersion.trim()}::${clipId.trim()}`
  }

  function getSnapshot(libraryVersion: string): StudioClipCacheSnapshot {
    const prefix = `${libraryVersion.trim()}::`
    const clipsById: Record<string, CanonicalClipData> = {}
    const statusByClipId: Record<string, StudioClipLoadStatus> = {}
    const loadingClipIds: string[] = []
    const missingClipIds: string[] = []
    const mismatchClipIds: string[] = []

    for (const [key, status] of statuses.entries()) {
      if (!key.startsWith(prefix)) continue
      const clipId = key.slice(prefix.length)
      statusByClipId[clipId] = status
      if (status === "ready") {
        const data = clips.get(key)
        if (data) clipsById[clipId] = data
      } else if (status === "loading") {
        loadingClipIds.push(clipId)
      } else if (status === "missing") {
        missingClipIds.push(clipId)
      } else if (status === "rig_mismatch") {
        mismatchClipIds.push(clipId)
      }
    }

    return {
      clipsById,
      statusByClipId,
      loadingClipIds,
      missingClipIds,
      mismatchClipIds,
    }
  }

  async function loadOne(
    libraryVersion: string,
    clipId: string,
    signal?: AbortSignal
  ): Promise<void> {
    if (signal?.aborted) {
      return
    }

    const requestedClipId = clipId.trim()
    const key = makeKey(libraryVersion, requestedClipId)
    const existingStatus = statuses.get(key)
    if (
      existingStatus === "ready" ||
      existingStatus === "missing" ||
      existingStatus === "rig_mismatch" ||
      existingStatus === "invalid"
    ) {
      return
    }

    const url = resolveUrl(libraryVersion, requestedClipId)
    if (!url) {
      statuses.set(key, "invalid")
      return
    }

    let entry = inFlight.get(key)
    if (!entry || entry.aborted || entry.controller.signal.aborted) {
      const controller = new AbortController()
      const nextEntry: InFlightEntry = {
        controller,
        promise: Promise.resolve(),
        waiters: 0,
        aborted: false,
      }
      statuses.set(key, "loading")
      nextEntry.promise = (async () => {
        try {
          const res = await fetchImpl(url, {
            method: "GET",
            credentials: "same-origin",
            headers: { Accept: "application/json" },
            signal: controller.signal,
          })

          if (inFlight.get(key) !== nextEntry || nextEntry.aborted) {
            return
          }

          if (res.status === 404 || res.status === 410) {
            statuses.set(key, "missing")
            return
          }
          if (!res.ok) {
            statuses.set(key, "error")
            return
          }

          const parsed: unknown = await res.json()
          if (inFlight.get(key) !== nextEntry || nextEntry.aborted) {
            return
          }

          const validated = validateCanonicalClip(parsed)
          if (!validated.ok) {
            statuses.set(
              key,
              validated.reason === "rig_mismatch" ? "rig_mismatch" : "invalid"
            )
            return
          }

          if (validated.clip.clip_id !== requestedClipId) {
            statuses.set(key, "invalid")
            return
          }

          clips.set(key, validated.clip)
          statuses.set(key, "ready")
        } catch (err) {
          if (inFlight.get(key) !== nextEntry) {
            return
          }
          if (
            nextEntry.aborted ||
            controller.signal.aborted ||
            (err instanceof DOMException && err.name === "AbortError")
          ) {
            if (statuses.get(key) === "loading") {
              statuses.delete(key)
            }
            return
          }
          statuses.set(key, "error")
        } finally {
          if (inFlight.get(key) === nextEntry) {
            inFlight.delete(key)
          }
        }
      })()
      inFlight.set(key, nextEntry)
      entry = nextEntry
    }

    const activeEntry = entry
    activeEntry.waiters += 1
    let detached = false

    const detachOnAbort = () => {
      if (detached) return
      detached = true
      activeEntry.waiters = Math.max(0, activeEntry.waiters - 1)
      if (activeEntry.waiters === 0 && inFlight.get(key) === activeEntry) {
        activeEntry.aborted = true
        inFlight.delete(key)
        if (statuses.get(key) === "loading") {
          statuses.delete(key)
        }
        activeEntry.controller.abort()
      }
    }

    if (!signal) {
      try {
        await activeEntry.promise
      } finally {
        if (!detached) {
          detached = true
          activeEntry.waiters = Math.max(0, activeEntry.waiters - 1)
        }
      }
      return
    }

    await new Promise<void>((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        signal.removeEventListener("abort", onAbort)
        resolve()
      }
      const onAbort = () => {
        detachOnAbort()
        finish()
      }
      if (signal.aborted) {
        onAbort()
        return
      }
      signal.addEventListener("abort", onAbort, { once: true })
      void activeEntry.promise.finally(() => {
        if (!detached) {
          detached = true
          activeEntry.waiters = Math.max(0, activeEntry.waiters - 1)
        }
        finish()
      })
    })
  }

  async function ensureClips(
    libraryVersion: string,
    clipIds: readonly string[],
    signal?: AbortSignal
  ): Promise<StudioClipCacheSnapshot> {
    const safeLib = libraryVersion.trim()
    if (!safeLib || clipIds.length === 0) {
      return getSnapshot(safeLib)
    }

    const unique = Array.from(
      new Set(clipIds.map((id) => id.trim()).filter(Boolean))
    )
    await Promise.all(unique.map((clipId) => loadOne(safeLib, clipId, signal)))
    return getSnapshot(safeLib)
  }

  function resetErrors(libraryVersion?: string): void {
    const prefix = libraryVersion ? `${libraryVersion.trim()}::` : null
    for (const [key, status] of statuses.entries()) {
      if (prefix && !key.startsWith(prefix)) continue
      if (status === "error") {
        statuses.delete(key)
      }
    }
  }

  return {
    ensureClips,
    getSnapshot,
    resetErrors,
  }
}

export function resolveStudioPlaybackPresentation(params: {
  compatibility: StudioManifestCompatibility
  activeSegment: StudioManifestSegment | null
  activeCue: StudioAnimationCue | null
  activeClipStatus: StudioClipLoadStatus
  avatarEnabled: boolean
  avatarEngineFallback: boolean
  isPlaying: boolean
  isBuffering: boolean
}): StudioPlaybackPresentation {
  const {
    compatibility,
    activeSegment,
    activeCue,
    activeClipStatus,
    avatarEnabled,
    avatarEngineFallback,
    isPlaying,
    isBuffering,
  } = params

  const shouldFreezeAvatar = !isPlaying || isBuffering

  // 1. Unrecognized segment: never fabricate subtitle text
  if (activeSegment?.mode === "unrecognized") {
    return {
      subtitleKind: "unrecognized",
      subtitleText:
        "Ucapan pada potongan ini tidak dapat dikenali oleh sistem (status gangguan).",
      translationStatus: "disrupted",
      badgeLabel: STUDIO_SEGMENT_MODE_META.unrecognized.label,
      badgeClass: STUDIO_SEGMENT_MODE_META.unrecognized.badgeClass,
      avatarHelperText:
        "Ucapan pada potongan ini tidak dapat dikenali. Avatar tetap pada posisi netral.",
      shouldFreezeAvatar,
      canAnimateCurrentCue: false,
    }
  }

  // 2. Gap between segments or before/after speech
  if (!activeSegment) {
    return {
      subtitleKind: "idle",
      subtitleText: "Belum ada ucapan pada posisi waktu ini.",
      translationStatus: avatarEngineFallback
        ? "disrupted"
        : avatarEnabled
          ? "idle"
          : "text_only",
      badgeLabel: isBuffering ? "Menyangga media" : "Posisi netral",
      badgeClass: isBuffering
        ? "bg-[#dbeafe] text-[#1d4ed8]"
        : "bg-[#3a3347] text-[#e6deed]",
      avatarHelperText: isBuffering
        ? "Media sedang menyangga. Animasi avatar dijeda sementara."
        : "Avatar menunggu segmen ucapan berikutnya pada posisi netral.",
      shouldFreezeAvatar,
      canAnimateCurrentCue: false,
    }
  }

  const subtitleText = activeSegment.text_id
  const modeMeta = STUDIO_SEGMENT_MODE_META[activeSegment.mode]

  // 3. Avatar disabled or WebGL fallback: keep valid Indonesian subtitle
  if (avatarEngineFallback) {
    return {
      subtitleKind: "caption",
      subtitleText,
      translationStatus: "disrupted",
      badgeLabel: "Fallback teks aktif",
      badgeClass: "bg-[#fef3c7] text-[#92400e]",
      avatarHelperText:
        "Tampilan 3D tidak tersedia. Subtitle Bahasa Indonesia tetap ditampilkan.",
      shouldFreezeAvatar: true,
      canAnimateCurrentCue: false,
    }
  }

  if (!avatarEnabled) {
    return {
      subtitleKind: "caption",
      subtitleText,
      translationStatus: "text_only",
      badgeLabel: modeMeta.label,
      badgeClass: modeMeta.badgeClass,
      avatarHelperText: "Avatar disembunyikan. Subtitle Bahasa Indonesia tetap aktif.",
      shouldFreezeAvatar: true,
      canAnimateCurrentCue: false,
    }
  }

  // 4. Rig or library mismatch: fail closed to neutral + valid subtitle
  if (!compatibility.canPlayCues) {
    return {
      subtitleKind: "caption",
      subtitleText,
      translationStatus: "text_only",
      badgeLabel: "Teks ditampilkan",
      badgeClass: "bg-[#fef3c7] text-[#92400e]",
      avatarHelperText:
        compatibility.message ??
        "Versi rig atau pustaka isyarat tidak kompatibel. Subtitle tetap ditampilkan.",
      shouldFreezeAvatar,
      canAnimateCurrentCue: false,
    }
  }

  // 5. Explicit text_only segment
  if (activeSegment.mode === "text_only") {
    return {
      subtitleKind: "caption",
      subtitleText,
      translationStatus: "text_only",
      badgeLabel: modeMeta.label,
      badgeClass: modeMeta.badgeClass,
      avatarHelperText: modeMeta.helper,
      shouldFreezeAvatar,
      canAnimateCurrentCue: false,
    }
  }

  // 6. Supported / partial segment with active cue
  if (activeCue) {
    if (activeClipStatus === "ready") {
      return {
        subtitleKind: "caption",
        subtitleText,
        translationStatus: "signing",
        badgeLabel: isBuffering ? "Menyangga media" : modeMeta.label,
        badgeClass: isBuffering
          ? "bg-[#dbeafe] text-[#1d4ed8]"
          : modeMeta.badgeClass,
        avatarHelperText: isBuffering
          ? "Media sedang menyangga. Pose avatar ditahan sampai media lanjut."
          : activeSegment.mode === "partial"
            ? "Menampilkan padanan isyarat untuk bagian yang tersedia; kata lainnya tampil di subtitle."
            : `Menampilkan isyarat BISINDO (${activeCue.clip_id}).`,
        shouldFreezeAvatar,
        canAnimateCurrentCue: true,
      }
    }

    if (activeClipStatus === "loading") {
      return {
        subtitleKind: "caption",
        subtitleText,
        translationStatus: "translating",
        badgeLabel: "Memuat isyarat",
        badgeClass: "bg-[#dbeafe] text-[#1d4ed8]",
        avatarHelperText:
          "Memuat klip gerakan BISINDO untuk segmen ini. Subtitle tetap ditampilkan.",
        shouldFreezeAvatar,
        canAnimateCurrentCue: false,
      }
    }

    // Missing clip, rig_mismatch on clip, invalid schema, or fetch error
    return {
      subtitleKind: "caption",
      subtitleText,
      translationStatus: "text_only",
      badgeLabel: "Teks ditampilkan",
      badgeClass: "bg-[#fef3c7] text-[#92400e]",
      avatarHelperText:
        activeClipStatus === "rig_mismatch"
          ? "Klip isyarat tidak cocok dengan rig pemutar. Avatar berada di posisi netral dan subtitle tetap tampil."
          : "Klip isyarat belum tersedia pada pustaka pemutar. Avatar berada di posisi netral dan subtitle tetap tampil.",
      shouldFreezeAvatar,
      canAnimateCurrentCue: false,
    }
  }

  // 7. Supported / partial segment currently between cues (neutral hold)
  return {
    subtitleKind: "caption",
    subtitleText,
    translationStatus: activeSegment.mode === "partial" ? "text_only" : "idle",
    badgeLabel: modeMeta.label,
    badgeClass: modeMeta.badgeClass,
    avatarHelperText:
      activeSegment.mode === "partial"
        ? modeMeta.helper
        : "Avatar berada pada posisi netral di antara jeda isyarat pada segmen ini.",
    shouldFreezeAvatar,
    canAnimateCurrentCue: false,
  }
}
