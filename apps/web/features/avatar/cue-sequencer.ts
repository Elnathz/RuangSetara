/**
 * AVATAR MULTI-CUE SEQUENCER & TRANSITION MATH (WBS S2-12 / S2-13 / Issue #27)
 *
 * Modul murni tanpa ketergantungan Three.js atau DOM agar dapat diuji secara
 * deterministik di Node serta dipakai ulang oleh Live Room (S2-12), Studio
 * Player (S2-13), dan ruang uji /avatar.
 *
 * Selaras dengan:
 * - packages/contracts/live-v1.md & PR #29 (cues[{ clip_id, at_ms, duration_ms, transition_ms }])
 * - packages/contracts/studio-v1.md (segments[].cues[{ clip_id, t_start_ms, t_end_ms, transition_ms }])
 * - Issue #27 (fade netral 120 ms, sambungan langsung antarklip tanpa fade netral ganda,
 *   menghormati transition_ms eksplisit termasuk 0, opsi pembanding 120 / 160 / 200 ms)
 */

import {
  SUPPORTED_RIG_VERSION,
  type CanonicalBoneTrack,
  type CanonicalClipData,
  type CanonicalExpressionTrack,
} from "./contracts"

export const DEFAULT_NEUTRAL_FADE_MS = 120
export const DIRECT_JOIN_GAP_TOLERANCE_MS = 1
export const LIVE_SEGMENT_MAX_START_AGE_MS = 8000
export const ISSUE_27_TRANSITION_PRESETS = [0, 120, 160, 200] as const

export type QuaternionTuple = [number, number, number, number]

export interface LivePlanCueInput {
  clip_id: string
  at_ms: number
  duration_ms: number
  transition_ms: number
}

export interface LiveAnimationPlanInput {
  segment_id: string
  library_version?: string
  rig_version: string
  starts_at?: string | null
  expires_at?: string | null
  spoken_end_at?: string | null
  cues: readonly LivePlanCueInput[]
}

export interface StudioManifestCueInput {
  clip_id: string
  t_start_ms: number
  t_end_ms: number
  transition_ms: number
}

export interface StudioManifestInput {
  asset_id: string
  library_version?: string
  rig_version: string
  duration_ms: number
  segments: ReadonlyArray<{
    segment_id: string
    cues: readonly StudioManifestCueInput[]
  }>
}

export interface SequencedCueItem {
  clip_id: string
  start_ms: number
  end_ms: number
  duration_ms: number
  transition_ms: number
}

export interface AvatarCueSequence {
  id: string
  source: "live" | "studio" | "preview"
  rig_version: string
  library_version?: string
  total_duration_ms: number
  cues: SequencedCueItem[]
  room_epoch?: number
  speaker_epoch?: number
  seq?: number
  starts_at_ms?: number | null
  spoken_end_at_ms?: number | null
  expires_at_ms?: number | null
  /** Tenggat mulai efektif: min(expires_at, spoken_end_at + 8000 ms) sesuai live-v1.md. */
  start_deadline_ms?: number | null
}

export type CueSequenceClipsMap = Readonly<Record<string, CanonicalClipData>>

export type LiveCancellationReason =
  | "speaker_changed"
  | "room_epoch_changed"
  | "session_ended"

export interface LiveContextGuard {
  roomEpoch?: number | null
  speakerEpoch?: number | null
  sessionActive?: boolean
}

export type CueBlendInstruction =
  | { kind: "none" }
  | { kind: "neutral_fade"; weight: number }
  | {
      kind: "direct_join"
      fromClip: CanonicalClipData
      fromTimeMs: number
      alpha: number
      effectiveTransitionMs: number
    }

export type CueEvaluationResult =
  | {
      mode: "neutral"
      reason:
        | "idle"
        | "rig_mismatch"
        | "missing_clip"
        | "expired"
        | "gap"
        | "completed"
        | LiveCancellationReason
      activeCueIndex: null
      activeClipId: null
      effectiveTransitionMs: 0
    }
  | {
      mode: "active"
      activeCueIndex: number
      activeClipId: string
      localTimeMs: number
      cue: SequencedCueItem
      clip: CanonicalClipData
      blend: CueBlendInstruction
      effectiveTransitionMs: number
    }

export interface EvaluateCueSequenceOptions {
  /** Override transisi sambungan langsung untuk uji pembanding Issue #27 (0 / 120 / 160 / 200 ms). */
  transitionOverrideMs?: number | null
  /** Durasi fade masuk/keluar pose netral (bawaan 120 ms). */
  neutralFadeMs?: number
  /**
   * Estimasi waktu server (epoch ms) saat slot pemutaran benar-benar tersedia untuk memulai
   * rencana Live. Hanya menolak rencana yang belum sempat mulai pada atau sesudah tenggat;
   * rencana yang mulai sebelum tenggat tidak dipotong di tengah isyarat.
   */
  startedAtServerMs?: number | null
  /** Guard konteks Live untuk tetap membatalkan isyarat saat ganti pembicara atau sesi berakhir. */
  activeRoomEpoch?: number | null
  activeSpeakerEpoch?: number | null
  sessionActive?: boolean
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(1, Math.max(0, value))
}

export function smoothstep(t: number): number {
  const u = clamp01(t)
  return u * u * (3 - 2 * u)
}

export function normalizeQuaternion(q: QuaternionTuple): QuaternionTuple {
  const norm = Math.hypot(q[0], q[1], q[2], q[3])
  if (!Number.isFinite(norm) || norm < 1e-8) {
    return [0, 0, 0, 1]
  }
  return [q[0] / norm, q[1] / norm, q[2] / norm, q[3] / norm]
}

export function slerpQuaternionTuple(
  aRaw: QuaternionTuple,
  bRaw: QuaternionTuple,
  t: number
): QuaternionTuple {
  const u = clamp01(t)
  const a = normalizeQuaternion(aRaw)
  let bx = bRaw[0]
  let by = bRaw[1]
  let bz = bRaw[2]
  let bw = bRaw[3]
  const bNorm = Math.hypot(bx, by, bz, bw)
  if (bNorm < 1e-8) {
    bx = 0
    by = 0
    bz = 0
    bw = 1
  } else {
    bx /= bNorm
    by /= bNorm
    bz /= bNorm
    bw /= bNorm
  }

  let dot = a[0] * bx + a[1] * by + a[2] * bz + a[3] * bw
  if (dot < 0) {
    dot = -dot
    bx = -bx
    by = -by
    bz = -bz
    bw = -bw
  }

  if (dot > 0.9995) {
    return normalizeQuaternion([
      a[0] + (bx - a[0]) * u,
      a[1] + (by - a[1]) * u,
      a[2] + (bz - a[2]) * u,
      a[3] + (bw - a[3]) * u,
    ])
  }

  const theta0 = Math.acos(Math.min(1, Math.max(-1, dot)))
  const sinTheta0 = Math.sin(theta0)
  const theta = theta0 * u
  const sinTheta = Math.sin(theta)
  const s0 = Math.cos(theta) - (dot * sinTheta) / sinTheta0
  const s1 = sinTheta / sinTheta0

  return normalizeQuaternion([
    s0 * a[0] + s1 * bx,
    s0 * a[1] + s1 * by,
    s0 * a[2] + s1 * bz,
    s0 * a[3] + s1 * bw,
  ])
}

export function quaternionAngleDeg(
  aRaw: QuaternionTuple,
  bRaw: QuaternionTuple
): number {
  const a = normalizeQuaternion(aRaw)
  const b = normalizeQuaternion(bRaw)
  const dot = Math.min(
    1,
    Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])
  )
  return (2 * Math.acos(dot) * 180) / Math.PI
}

export function sampleBoneTrackTuple(
  track: CanonicalBoneTrack,
  timeMs: number
): QuaternionTuple {
  const { t_ms: times, q_xyzw: quats } = track
  if (times.length === 1 || timeMs <= times[0]) {
    return normalizeQuaternion(quats[0])
  }
  const lastIdx = times.length - 1
  if (timeMs >= times[lastIdx]) {
    return normalizeQuaternion(quats[lastIdx])
  }

  let lo = 0
  let hi = lastIdx
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (times[mid] <= timeMs) {
      lo = mid
    } else {
      hi = mid
    }
  }

  const t0 = times[lo]
  const t1 = times[lo + 1]
  const span = t1 - t0
  const alpha = span > 0 ? clamp01((timeMs - t0) / span) : 0
  return slerpQuaternionTuple(quats[lo], quats[lo + 1], alpha)
}

export function sampleExpressionTrackValue(
  track: CanonicalExpressionTrack,
  timeMs: number
): number {
  const { t_ms: times, values } = track
  if (times.length === 1 || timeMs <= times[0]) {
    return clamp01(values[0])
  }
  const lastIdx = times.length - 1
  if (timeMs >= times[lastIdx]) {
    return clamp01(values[lastIdx])
  }

  let lo = 0
  let hi = lastIdx
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (times[mid] <= timeMs) {
      lo = mid
    } else {
      hi = mid
    }
  }

  const t0 = times[lo]
  const t1 = times[lo + 1]
  const span = t1 - t0
  const alpha = span > 0 ? clamp01((timeMs - t0) / span) : 0
  return clamp01(values[lo] + (values[lo + 1] - values[lo]) * alpha)
}

/**
 * Mengukur sudut rotasi lokal maksimum antara pose akhir klip A dan pose awal klip B
 * (selaras dengan metrik jarak pose pada Issue #27).
 */
export function estimateBoundaryPoseDistanceDeg(
  prevClip: CanonicalClipData,
  nextClip: CanonicalClipData
): number {
  const prevMap = new Map<string, CanonicalBoneTrack>()
  for (const track of prevClip.tracks) {
    prevMap.set(track.bone, track)
  }
  const nextMap = new Map<string, CanonicalBoneTrack>()
  for (const track of nextClip.tracks) {
    nextMap.set(track.bone, track)
  }

  const allBones = new Set<string>([...prevMap.keys(), ...nextMap.keys()])
  let maxDeg = 0
  for (const bone of allBones) {
    const prevTrack = prevMap.get(bone)
    const nextTrack = nextMap.get(bone)
    const qPrev: QuaternionTuple = prevTrack
      ? sampleBoneTrackTuple(prevTrack, prevClip.duration_ms)
      : [0, 0, 0, 1]
    const qNext: QuaternionTuple = nextTrack
      ? sampleBoneTrackTuple(nextTrack, 0)
      : [0, 0, 0, 1]
    const deg = quaternionAngleDeg(qPrev, qNext)
    if (deg > maxDeg) {
      maxDeg = deg
    }
  }
  return maxDeg
}

export function resolveDirectJoinTransitionMs(params: {
  cueTransitionMs: number
  prevDurationMs: number
  nextDurationMs: number
  overrideMs?: number | null
}): number {
  const requested =
    params.overrideMs !== undefined && params.overrideMs !== null
      ? Math.max(0, Math.round(params.overrideMs))
      : Math.max(0, Math.round(params.cueTransitionMs))
  if (requested === 0) return 0
  const maxSafe = Math.min(
    Math.floor(params.prevDurationMs / 2),
    Math.floor(params.nextDurationMs / 2)
  )
  return Math.max(0, Math.min(requested, maxSafe))
}

export function resolveNeutralFadeMs(
  durationMs: number,
  neutralFadeMs = DEFAULT_NEUTRAL_FADE_MS
): number {
  const safeBase = Math.max(0, Math.round(neutralFadeMs))
  return Math.max(0, Math.min(safeBase, Math.floor(durationMs / 2)))
}

function parseIsoMs(iso: string | null | undefined): number | null {
  if (!iso) return null
  const parsed = Date.parse(iso)
  return Number.isFinite(parsed) ? parsed : null
}

function sanitizeAndSortCues(
  raw: readonly SequencedCueItem[]
): SequencedCueItem[] {
  const valid = raw
    .filter(
      (cue) =>
        typeof cue.clip_id === "string" &&
        cue.clip_id.trim().length > 0 &&
        Number.isFinite(cue.start_ms) &&
        Number.isFinite(cue.end_ms) &&
        cue.start_ms >= 0 &&
        cue.end_ms > cue.start_ms
    )
    .map((cue) => ({
      clip_id: cue.clip_id.trim(),
      start_ms: Math.round(cue.start_ms),
      end_ms: Math.round(cue.end_ms),
      duration_ms: Math.round(cue.end_ms - cue.start_ms),
      transition_ms:
        Number.isFinite(cue.transition_ms) && cue.transition_ms >= 0
          ? Math.round(cue.transition_ms)
          : 0,
    }))
    .sort((a, b) => a.start_ms - b.start_ms)

  // Drop overlapping malformed cues fail-closed so at most one cue is active at any millisecond.
  const nonOverlapping: SequencedCueItem[] = []
  for (const cue of valid) {
    const prev = nonOverlapping[nonOverlapping.length - 1]
    if (prev && cue.start_ms < prev.end_ms) {
      continue
    }
    nonOverlapping.push(cue)
  }
  return nonOverlapping
}

export function computeServerClockOffsetMs(
  serverNowIso: string | null | undefined,
  clientNowMs = Date.now()
): number | null {
  const serverMs = parseIsoMs(serverNowIso)
  if (serverMs === null || !Number.isFinite(clientNowMs)) return null
  return serverMs - clientNowMs
}

export function estimateServerNowMs(
  serverClockOffsetMs = 0,
  clientNowMs = Date.now()
): number {
  const safeOffset = Number.isFinite(serverClockOffsetMs) ? serverClockOffsetMs : 0
  return clientNowMs + safeOffset
}

export function resolveLiveStartDeadlineMs(
  sequence: Pick<
    AvatarCueSequence,
    "expires_at_ms" | "spoken_end_at_ms" | "start_deadline_ms"
  >
): number | null {
  const candidates: number[] = []
  if (
    typeof sequence.expires_at_ms === "number" &&
    Number.isFinite(sequence.expires_at_ms)
  ) {
    candidates.push(sequence.expires_at_ms)
  }
  if (
    typeof sequence.spoken_end_at_ms === "number" &&
    Number.isFinite(sequence.spoken_end_at_ms)
  ) {
    candidates.push(sequence.spoken_end_at_ms + LIVE_SEGMENT_MAX_START_AGE_MS)
  }
  if (
    typeof sequence.start_deadline_ms === "number" &&
    Number.isFinite(sequence.start_deadline_ms)
  ) {
    candidates.push(sequence.start_deadline_ms)
  }
  if (candidates.length === 0) return null
  return Math.min(...candidates)
}

export function getLiveSequenceCancellationReason(
  sequence: Pick<AvatarCueSequence, "source" | "room_epoch" | "speaker_epoch">,
  context?: LiveContextGuard
): LiveCancellationReason | null {
  if (sequence.source !== "live" || !context) return null
  if (context.sessionActive === false) {
    return "session_ended"
  }
  if (
    typeof context.roomEpoch === "number" &&
    typeof sequence.room_epoch === "number" &&
    context.roomEpoch !== sequence.room_epoch
  ) {
    return "room_epoch_changed"
  }
  if (
    typeof context.speakerEpoch === "number" &&
    typeof sequence.speaker_epoch === "number" &&
    context.speakerEpoch !== sequence.speaker_epoch
  ) {
    return "speaker_changed"
  }
  return null
}

export function buildCueSequenceFromLivePlan(
  plan: LiveAnimationPlanInput,
  meta?: {
    room_epoch?: number
    speaker_epoch?: number
    seq?: number
    spoken_end_at?: string | null
  }
): AvatarCueSequence {
  const cues = sanitizeAndSortCues(
    (plan.cues ?? []).map((cue) => ({
      clip_id: cue.clip_id,
      start_ms: cue.at_ms,
      end_ms: cue.at_ms + cue.duration_ms,
      duration_ms: cue.duration_ms,
      transition_ms: cue.transition_ms,
    }))
  )
  const totalDurationMs =
    cues.length > 0 ? cues[cues.length - 1].end_ms : 0
  const startsAtMs = parseIsoMs(plan.starts_at)
  const expiresAtMs = parseIsoMs(plan.expires_at)
  const spokenEndAtMs = parseIsoMs(meta?.spoken_end_at ?? plan.spoken_end_at)
  const startDeadlineMs = resolveLiveStartDeadlineMs({
    expires_at_ms: expiresAtMs,
    spoken_end_at_ms: spokenEndAtMs,
  })

  return {
    id: plan.segment_id,
    source: "live",
    rig_version: plan.rig_version,
    library_version: plan.library_version,
    total_duration_ms: totalDurationMs,
    cues,
    room_epoch: meta?.room_epoch,
    speaker_epoch: meta?.speaker_epoch,
    seq: meta?.seq,
    starts_at_ms: startsAtMs,
    spoken_end_at_ms: spokenEndAtMs,
    expires_at_ms: expiresAtMs,
    start_deadline_ms: startDeadlineMs,
  }
}

export function buildCueSequenceFromStudioManifest(
  manifest: StudioManifestInput
): AvatarCueSequence {
  const flattened: SequencedCueItem[] = []
  for (const seg of manifest.segments ?? []) {
    for (const cue of seg.cues ?? []) {
      flattened.push({
        clip_id: cue.clip_id,
        start_ms: cue.t_start_ms,
        end_ms: cue.t_end_ms,
        duration_ms: cue.t_end_ms - cue.t_start_ms,
        transition_ms: cue.transition_ms,
      })
    }
  }
  const cues = sanitizeAndSortCues(flattened)
  const lastCueEnd = cues.length > 0 ? cues[cues.length - 1].end_ms : 0
  const totalDurationMs = Math.max(
    Number.isFinite(manifest.duration_ms) ? Math.round(manifest.duration_ms) : 0,
    lastCueEnd
  )

  return {
    id: manifest.asset_id,
    source: "studio",
    rig_version: manifest.rig_version,
    library_version: manifest.library_version,
    total_duration_ms: totalDurationMs,
    cues,
  }
}

export function buildCueSequenceFromClips(
  clips: readonly CanonicalClipData[],
  options?: {
    id?: string
    transitionMs?: number
    rigVersion?: string
  }
): AvatarCueSequence {
  const requestedTransition =
    options?.transitionMs !== undefined ? Math.max(0, Math.round(options.transitionMs)) : DEFAULT_NEUTRAL_FADE_MS
  const items: SequencedCueItem[] = []
  let cursorMs = 0
  let prevDurationMs = 0

  for (let i = 0; i < clips.length; i += 1) {
    const clip = clips[i]
    const dur = Math.max(1, Math.round(clip.duration_ms))
    const transitionMs =
      i === 0
        ? 0
        : resolveDirectJoinTransitionMs({
            cueTransitionMs: requestedTransition,
            prevDurationMs,
            nextDurationMs: dur,
          })
    items.push({
      clip_id: clip.clip_id,
      start_ms: cursorMs,
      end_ms: cursorMs + dur,
      duration_ms: dur,
      transition_ms: transitionMs,
    })
    cursorMs += dur
    prevDurationMs = dur
  }

  return {
    id: options?.id ?? "preview-sequence",
    source: "preview",
    rig_version: options?.rigVersion ?? SUPPORTED_RIG_VERSION,
    total_duration_ms: cursorMs,
    cues: items,
  }
}

export function shouldAcceptLiveSequence(
  incoming: AvatarCueSequence,
  current: AvatarCueSequence | null,
  serverNowMs = Date.now()
):
  | { accept: true }
  | {
      accept: false
      reason:
        | "rig_mismatch"
        | "expired"
        | "stale_room_epoch"
        | "stale_speaker_epoch"
        | "stale_seq"
    } {
  if (incoming.rig_version !== SUPPORTED_RIG_VERSION) {
    return { accept: false, reason: "rig_mismatch" }
  }
  const startDeadlineMs = resolveLiveStartDeadlineMs(incoming)
  if (startDeadlineMs !== null && serverNowMs >= startDeadlineMs) {
    return { accept: false, reason: "expired" }
  }
  if (
    current &&
    typeof incoming.room_epoch === "number" &&
    typeof current.room_epoch === "number"
  ) {
    if (incoming.room_epoch < current.room_epoch) {
      return { accept: false, reason: "stale_room_epoch" }
    }
    if (incoming.room_epoch > current.room_epoch) {
      return { accept: true }
    }
  }
  if (
    current &&
    typeof incoming.speaker_epoch === "number" &&
    typeof current.speaker_epoch === "number"
  ) {
    if (incoming.speaker_epoch < current.speaker_epoch) {
      return { accept: false, reason: "stale_speaker_epoch" }
    }
    if (
      incoming.speaker_epoch === current.speaker_epoch &&
      typeof incoming.seq === "number" &&
      typeof current.seq === "number" &&
      incoming.seq <= current.seq
    ) {
      return { accept: false, reason: "stale_seq" }
    }
  }
  return { accept: true }
}

function getValidClip(
  clipsById: CueSequenceClipsMap,
  clipId: string
): CanonicalClipData | null {
  const clip = clipsById[clipId]
  if (!clip) return null
  if (clip.rig_version !== SUPPORTED_RIG_VERSION) return null
  if (!Number.isFinite(clip.duration_ms) || clip.duration_ms <= 0) return null
  return clip
}

function areDirectlyJoined(
  prevCue: SequencedCueItem | undefined,
  nextCue: SequencedCueItem | undefined
): boolean {
  if (!prevCue || !nextCue) return false
  const gap = nextCue.start_ms - prevCue.end_ms
  return gap >= 0 && gap <= DIRECT_JOIN_GAP_TOLERANCE_MS
}

/**
 * Evaluasi posisi timeline pada timeMs menggunakan interval setengah-terbuka
 * [start_ms, end_ms). Menghindari fade ke netral dua kali pada sambungan
 * langsung dan menghormati transition_ms eksplisit termasuk 0.
 */
export function evaluateCueSequenceAt(
  sequence: AvatarCueSequence,
  timeMs: number,
  clipsById: CueSequenceClipsMap,
  options?: EvaluateCueSequenceOptions
): CueEvaluationResult {
  if (sequence.rig_version !== SUPPORTED_RIG_VERSION) {
    return {
      mode: "neutral",
      reason: "rig_mismatch",
      activeCueIndex: null,
      activeClipId: null,
      effectiveTransitionMs: 0,
    }
  }

  const cancelReason = getLiveSequenceCancellationReason(sequence, {
    roomEpoch: options?.activeRoomEpoch,
    speakerEpoch: options?.activeSpeakerEpoch,
    sessionActive: options?.sessionActive,
  })
  if (cancelReason) {
    return {
      mode: "neutral",
      reason: cancelReason,
      activeCueIndex: null,
      activeClipId: null,
      effectiveTransitionMs: 0,
    }
  }

  if (
    sequence.source === "live" &&
    options?.startedAtServerMs !== undefined &&
    options.startedAtServerMs !== null
  ) {
    const startDeadlineMs = resolveLiveStartDeadlineMs(sequence)
    if (
      startDeadlineMs !== null &&
      options.startedAtServerMs >= startDeadlineMs
    ) {
      return {
        mode: "neutral",
        reason: "expired",
        activeCueIndex: null,
        activeClipId: null,
        effectiveTransitionMs: 0,
      }
    }
  }

  if (!Number.isFinite(timeMs) || timeMs < 0 || sequence.cues.length === 0) {
    return {
      mode: "neutral",
      reason: "idle",
      activeCueIndex: null,
      activeClipId: null,
      effectiveTransitionMs: 0,
    }
  }

  if (timeMs >= sequence.total_duration_ms) {
    return {
      mode: "neutral",
      reason: "completed",
      activeCueIndex: null,
      activeClipId: null,
      effectiveTransitionMs: 0,
    }
  }

  let activeIdx = -1
  for (let i = 0; i < sequence.cues.length; i += 1) {
    const cue = sequence.cues[i]
    if (timeMs >= cue.start_ms && timeMs < cue.end_ms) {
      activeIdx = i
      break
    }
  }

  if (activeIdx === -1) {
    return {
      mode: "neutral",
      reason: "gap",
      activeCueIndex: null,
      activeClipId: null,
      effectiveTransitionMs: 0,
    }
  }

  const cue = sequence.cues[activeIdx]
  const rawClip = clipsById[cue.clip_id]
  if (!rawClip) {
    return {
      mode: "neutral",
      reason: "missing_clip",
      activeCueIndex: null,
      activeClipId: null,
      effectiveTransitionMs: 0,
    }
  }
  if (rawClip.rig_version !== SUPPORTED_RIG_VERSION) {
    return {
      mode: "neutral",
      reason: "rig_mismatch",
      activeCueIndex: null,
      activeClipId: null,
      effectiveTransitionMs: 0,
    }
  }

  const prevCue = activeIdx > 0 ? sequence.cues[activeIdx - 1] : undefined
  const nextCue =
    activeIdx + 1 < sequence.cues.length ? sequence.cues[activeIdx + 1] : undefined

  const prevClip = prevCue ? getValidClip(clipsById, prevCue.clip_id) : null
  const nextClip = nextCue ? getValidClip(clipsById, nextCue.clip_id) : null

  const hasDirectPrev = Boolean(prevClip && areDirectlyJoined(prevCue, cue))
  const hasDirectNext = Boolean(nextClip && areDirectlyJoined(cue, nextCue))

  const localTimeMs = Math.max(0, timeMs - cue.start_ms)
  const neutralFadeMs = resolveNeutralFadeMs(
    cue.duration_ms,
    options?.neutralFadeMs ?? DEFAULT_NEUTRAL_FADE_MS
  )

  const effectiveTransitionMs =
    hasDirectPrev && prevCue
      ? resolveDirectJoinTransitionMs({
          cueTransitionMs: cue.transition_ms,
          prevDurationMs: prevCue.duration_ms,
          nextDurationMs: cue.duration_ms,
          overrideMs: options?.transitionOverrideMs,
        })
      : 0

  // 1. Direct join from previous clip: smoothstep SLERP directly from previous clip's end pose
  //    without fading down to neutral twice. Respects explicit transition_ms === 0.
  if (
    hasDirectPrev &&
    prevClip &&
    effectiveTransitionMs > 0 &&
    localTimeMs < effectiveTransitionMs
  ) {
    return {
      mode: "active",
      activeCueIndex: activeIdx,
      activeClipId: cue.clip_id,
      localTimeMs,
      cue,
      clip: rawClip,
      effectiveTransitionMs,
      blend: {
        kind: "direct_join",
        fromClip: prevClip,
        fromTimeMs: prevClip.duration_ms,
        alpha: smoothstep(localTimeMs / effectiveTransitionMs),
        effectiveTransitionMs,
      },
    }
  }

  // 2. Fade in from neutral ONLY when NOT directly joined to a valid previous cue.
  if (!hasDirectPrev && neutralFadeMs > 0 && localTimeMs < neutralFadeMs) {
    return {
      mode: "active",
      activeCueIndex: activeIdx,
      activeClipId: cue.clip_id,
      localTimeMs,
      cue,
      clip: rawClip,
      effectiveTransitionMs: 0,
      blend: {
        kind: "neutral_fade",
        weight: clamp01(localTimeMs / neutralFadeMs),
      },
    }
  }

  // 3. Fade out to neutral ONLY when NOT directly joined to a valid next cue.
  const remainingMs = Math.max(0, cue.duration_ms - localTimeMs)
  if (!hasDirectNext && neutralFadeMs > 0 && remainingMs < neutralFadeMs) {
    return {
      mode: "active",
      activeCueIndex: activeIdx,
      activeClipId: cue.clip_id,
      localTimeMs,
      cue,
      clip: rawClip,
      effectiveTransitionMs,
      blend: {
        kind: "neutral_fade",
        weight: clamp01(remainingMs / neutralFadeMs),
      },
    }
  }

  return {
    mode: "active",
    activeCueIndex: activeIdx,
    activeClipId: cue.clip_id,
    localTimeMs,
    cue,
    clip: rawClip,
    effectiveTransitionMs,
    blend: { kind: "none" },
  }
}
