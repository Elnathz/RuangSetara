/**
 * LIVE DATACHANNEL PROTOCOL & WATCHDOG STATE MACHINE (WBS S2-12)
 *
 * Modul murni tanpa ketergantungan DOM, React, Three.js, atau livekit-client
 * agar dapat diuji secara deterministik di Node dan dipakai langsung oleh
 * LiveKit Room Controller & ruang Live (/live/[id]).
 *
 * Selaras dengan:
 * - packages/contracts/live-v1.md (envelope v1, batas 12 KiB, bot_identity,
 *   room_epoch/speaker_epoch/seq, watchdog 6 detik, batas tunggu 8 detik,
 *   antrean visual maks 2 segmen, reconnect snapshot resync)
 * - PR #32 (cue-sequencer.ts: tenggat mulai min(expires_at, spoken_end_at + 8000 ms))
 * - PR #37 (transisi warmup model Whisper Small ID <= 20 detik sebelum watchdog)
 * - PR #41 & Issue #33 (pemisahan indikator "Giliran bicara diberikan (menunggu
 *   mikrofon siap)" vs "Mikrofon siap · Mendengarkan")
 */

import { SUPPORTED_RIG_VERSION } from "@/features/avatar/contracts"
import {
  LIVE_SEGMENT_MAX_START_AGE_MS,
  buildCueSequenceFromLivePlan,
  computeServerClockOffsetMs,
  estimateServerNowMs,
  resolveLiveStartDeadlineMs,
  shouldAcceptLiveSequence,
  type AvatarCueSequence,
  type LivePlanCueInput,
} from "@/features/avatar/cue-sequencer"
import type { LiveTranslationStatus } from "./contracts"

export const LIVE_PACKET_MAX_BYTES = 12 * 1024
export const LIVE_BOT_WATCHDOG_MS = 6_000
export const LIVE_BOT_WARMUP_TIMEOUT_MS = 20_000
export const LIVE_CAPTION_WAIT_TIMEOUT_MS = LIVE_SEGMENT_MAX_START_AGE_MS
export const LIVE_MAX_VISUAL_QUEUE_SEGMENTS = 2
export const LIVE_MAX_CAPTION_HISTORY = 40
export const LIVE_MAX_DEDUPE_EVENT_IDS = 512

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export type LiveBotTopic =
  | "rs.heartbeat"
  | "rs.caption.final"
  | "rs.animation.plan"
  | "rs.status"

export type LiveStatusReason =
  | "no_supported_sign"
  | "late_segment"
  | "stt_unrecognized"
  | "bot_error"
  | null

const VALID_TOPICS = new Set<LiveBotTopic>([
  "rs.heartbeat",
  "rs.caption.final",
  "rs.animation.plan",
  "rs.status",
])

const VALID_STATUSES = new Set<LiveTranslationStatus>([
  "idle",
  "listening",
  "translating",
  "signing",
  "text_only",
  "disrupted",
])

const VALID_REASONS = new Set<string>([
  "no_supported_sign",
  "late_segment",
  "stt_unrecognized",
  "bot_error",
])

export interface LiveEnvelopeBase<TTopic extends LiveBotTopic, TData> {
  schema_version: 1
  event_id: string
  room_id: string
  room_epoch: number
  speaker_epoch: number
  seq: number
  topic: TTopic
  sent_at: string
  data: TData
}

export interface LiveHeartbeatPayload {
  epoch: number
  status: LiveTranslationStatus
  active_speaker_id: string | null
  last_seq: number | null
}

export interface LiveCaptionFinalPayload {
  segment_id: string
  seq: number
  text_id: string
  spoken_end_at: string
  speaker_id: string
  speaker_epoch: number
  mode: "supported" | "partial" | "text_only" | "unrecognized" | null
}

export interface LiveAnimationPlanPayload {
  segment_id: string
  library_version: string
  rig_version: string
  starts_at: string
  expires_at: string
  cues: LivePlanCueInput[]
}

export interface LiveStatusPayload {
  segment_id: string | null
  speaker_id: string | null
  epoch: number
  status: LiveTranslationStatus
  reason: LiveStatusReason
}

export type LiveBotPacket =
  | LiveEnvelopeBase<"rs.heartbeat", LiveHeartbeatPayload>
  | LiveEnvelopeBase<"rs.caption.final", LiveCaptionFinalPayload>
  | LiveEnvelopeBase<"rs.animation.plan", LiveAnimationPlanPayload>
  | LiveEnvelopeBase<"rs.status", LiveStatusPayload>

export type ParseLivePacketResult =
  | { ok: true; packet: LiveBotPacket }
  | {
      ok: false
      reason:
        | "oversized"
        | "invalid_utf8"
        | "invalid_json"
        | "invalid_schema"
        | "unsupported_version"
        | "unsupported_topic"
        | "epoch_mismatch"
    }

export interface LiveSnapshotSegmentInput {
  segment_id: string
  seq: number
  text_id: string
  spoken_end_at: string
  speaker_id: string
  speaker_epoch: number
  mode: "supported" | "partial" | "text_only" | "unrecognized" | null
  animation_plan: LiveAnimationPlanPayload | null
}

export interface LiveSnapshotSyncInput {
  room_id: string
  bot_identity: string | null
  server_now: string
  room_epoch: number
  speaker_epoch: number
  last_seq: number | null
  active_speaker_id: string | null
  status: LiveTranslationStatus
  reason: string | null
  recent_segments: readonly LiveSnapshotSegmentInput[]
}

export interface LiveCaptionRecord {
  segmentId: string
  seq: number
  roomEpoch: number
  speakerEpoch: number
  speakerId: string
  textId: string
  spokenEndAtIso: string
  spokenEndAtMs: number
  waitDeadlineMs: number
  mode: "supported" | "partial" | "text_only" | "unrecognized" | null
  reason: LiveStatusReason
  closedByTimeout: boolean
}

export interface LiveQueuedVisualPlan {
  segmentId: string
  libraryVersion: string
  sequence: AvatarCueSequence
}

export type LiveTurnIndicatorState =
  | "bot_unavailable"
  | "warming_up"
  | "idle"
  | "turn_assigned_waiting_mic"
  | "mic_ready_listening"
  | "translating"
  | "signing"
  | "text_only"
  | "disrupted"

export interface LiveTurnIndicator {
  state: LiveTurnIndicatorState
  label: string
  helper: string
  tone: "waiting" | "processing" | "ready" | "warning" | "error"
}

export interface LiveDataChannelState {
  roomId: string
  botIdentity: string | null
  roomEpoch: number
  speakerEpoch: number
  lastSeq: number | null
  serverClockOffsetMs: number
  activeSpeakerId: string | null
  status: LiveTranslationStatus
  reason: LiveStatusReason
  botHasRespondedOnEpoch: boolean
  watchdogExpired: boolean
  needsSnapshotResync: boolean
  activeSegmentId: string | null
  captions: readonly LiveCaptionRecord[]
  visualQueue: readonly LiveQueuedVisualPlan[]
  activeSequence: AvatarCueSequence | null
  turnIndicator: LiveTurnIndicator
}

export interface LiveIngestResult {
  accepted: boolean
  reason?:
    | "unverified_publisher"
    | "bot_unavailable"
    | "room_mismatch"
    | "older_room_epoch"
    | "newer_room_epoch"
    | "awaiting_snapshot_resync"
    | "duplicate_event"
    | "stale_seq"
    | "stale_speaker_epoch"
    | "orphan_or_closed_segment"
    | "expired_plan"
    | "rig_mismatch"
    | "empty_plan"
    | ParseLivePacketResult extends { ok: false; reason: infer R }
      ? R
      : string
  needsSnapshotResync: boolean
  speakerSwitched: boolean
  watchdogReset: boolean
  state: LiveDataChannelState
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value)
}

function isValidIsoTimestamp(value: unknown): value is string {
  if (typeof value !== "string" || value.trim().length < 10) return false
  const ms = Date.parse(value)
  return Number.isFinite(ms)
}

function isValidUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value.trim())
}

function isNonNegativeInt(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    Number.isFinite(value) &&
    value >= 0
  )
}

function normalizeReason(value: unknown): LiveStatusReason {
  if (value === null || value === undefined) return null
  if (typeof value === "string" && VALID_REASONS.has(value)) {
    return value as LiveStatusReason
  }
  return null
}

export function parseLiveBotPacket(
  raw: Uint8Array | string
): ParseLivePacketResult {
  let text: string
  if (typeof raw === "string") {
    const byteLen = new TextEncoder().encode(raw).byteLength
    if (byteLen > LIVE_PACKET_MAX_BYTES) {
      return { ok: false, reason: "oversized" }
    }
    text = raw
  } else {
    if (raw.byteLength > LIVE_PACKET_MAX_BYTES) {
      return { ok: false, reason: "oversized" }
    }
    try {
      text = new TextDecoder("utf-8", { fatal: true }).decode(raw)
    } catch {
      return { ok: false, reason: "invalid_utf8" }
    }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, reason: "invalid_json" }
  }

  if (!isRecord(parsed)) {
    return { ok: false, reason: "invalid_schema" }
  }

  if (parsed.schema_version !== 1) {
    return { ok: false, reason: "unsupported_version" }
  }

  const topic = parsed.topic
  if (typeof topic !== "string" || !VALID_TOPICS.has(topic as LiveBotTopic)) {
    return { ok: false, reason: "unsupported_topic" }
  }

  if (
    !isValidUuid(parsed.event_id) ||
    !isValidUuid(parsed.room_id) ||
    !isNonNegativeInt(parsed.room_epoch) ||
    parsed.room_epoch < 1 ||
    !isNonNegativeInt(parsed.speaker_epoch) ||
    !isNonNegativeInt(parsed.seq) ||
    !isValidIsoTimestamp(parsed.sent_at) ||
    !isRecord(parsed.data)
  ) {
    return { ok: false, reason: "invalid_schema" }
  }

  const base = {
    schema_version: 1 as const,
    event_id: parsed.event_id.trim().toLowerCase(),
    room_id: parsed.room_id.trim().toLowerCase(),
    room_epoch: parsed.room_epoch,
    speaker_epoch: parsed.speaker_epoch,
    seq: parsed.seq,
    sent_at: parsed.sent_at,
  }
  const data = parsed.data

  if (topic === "rs.heartbeat") {
    if (
      !isNonNegativeInt(data.epoch) ||
      data.epoch !== base.room_epoch
    ) {
      return { ok: false, reason: "epoch_mismatch" }
    }
    if (
      typeof data.status !== "string" ||
      !VALID_STATUSES.has(data.status as LiveTranslationStatus)
    ) {
      return { ok: false, reason: "invalid_schema" }
    }
    const activeSpeaker =
      data.active_speaker_id === null || data.active_speaker_id === undefined
        ? null
        : typeof data.active_speaker_id === "string" &&
            data.active_speaker_id.trim().length > 0
          ? data.active_speaker_id.trim()
          : null
    const lastSeq =
      data.last_seq === null || data.last_seq === undefined
        ? null
        : isNonNegativeInt(data.last_seq)
          ? data.last_seq
          : -1
    if (lastSeq === -1) {
      return { ok: false, reason: "invalid_schema" }
    }
    return {
      ok: true,
      packet: {
        ...base,
        topic: "rs.heartbeat",
        data: {
          epoch: data.epoch,
          status: data.status as LiveTranslationStatus,
          active_speaker_id: activeSpeaker,
          last_seq: lastSeq,
        },
      },
    }
  }

  if (topic === "rs.caption.final") {
    if (
      !isValidUuid(data.segment_id) ||
      !isNonNegativeInt(data.seq) ||
      data.seq !== base.seq ||
      !isNonNegativeInt(data.speaker_epoch) ||
      data.speaker_epoch !== base.speaker_epoch ||
      typeof data.text_id !== "string" ||
      !isValidIsoTimestamp(data.spoken_end_at) ||
      typeof data.speaker_id !== "string" ||
      data.speaker_id.trim().length === 0
    ) {
      return { ok: false, reason: "invalid_schema" }
    }
    const mode = data.mode ?? null
    if (
      mode !== null &&
      mode !== "supported" &&
      mode !== "partial" &&
      mode !== "text_only" &&
      mode !== "unrecognized"
    ) {
      return { ok: false, reason: "invalid_schema" }
    }
    return {
      ok: true,
      packet: {
        ...base,
        topic: "rs.caption.final",
        data: {
          segment_id: data.segment_id.trim().toLowerCase(),
          seq: data.seq,
          text_id: data.text_id,
          spoken_end_at: data.spoken_end_at,
          speaker_id: data.speaker_id.trim(),
          speaker_epoch: data.speaker_epoch,
          mode,
        },
      },
    }
  }

  if (topic === "rs.animation.plan") {
    if (
      !isValidUuid(data.segment_id) ||
      typeof data.library_version !== "string" ||
      data.library_version.trim().length === 0 ||
      typeof data.rig_version !== "string" ||
      data.rig_version.trim().length === 0 ||
      !isValidIsoTimestamp(data.starts_at) ||
      !isValidIsoTimestamp(data.expires_at) ||
      !Array.isArray(data.cues)
    ) {
      return { ok: false, reason: "invalid_schema" }
    }

    const cues: LivePlanCueInput[] = []
    for (const item of data.cues) {
      if (!isRecord(item)) {
        return { ok: false, reason: "invalid_schema" }
      }
      if (
        typeof item.clip_id !== "string" ||
        item.clip_id.trim().length === 0 ||
        !isNonNegativeInt(item.at_ms) ||
        !isNonNegativeInt(item.duration_ms) ||
        item.duration_ms <= 0 ||
        !isNonNegativeInt(item.transition_ms)
      ) {
        return { ok: false, reason: "invalid_schema" }
      }
      cues.push({
        clip_id: item.clip_id.trim(),
        at_ms: item.at_ms,
        duration_ms: item.duration_ms,
        transition_ms: item.transition_ms,
      })
    }

    return {
      ok: true,
      packet: {
        ...base,
        topic: "rs.animation.plan",
        data: {
          segment_id: data.segment_id.trim().toLowerCase(),
          library_version: data.library_version.trim(),
          rig_version: data.rig_version.trim(),
          starts_at: data.starts_at,
          expires_at: data.expires_at,
          cues,
        },
      },
    }
  }

  // rs.status
  if (!isNonNegativeInt(data.epoch) || data.epoch !== base.room_epoch) {
    return { ok: false, reason: "epoch_mismatch" }
  }
  if (
    typeof data.status !== "string" ||
    !VALID_STATUSES.has(data.status as LiveTranslationStatus)
  ) {
    return { ok: false, reason: "invalid_schema" }
  }
  if (!("reason" in data)) {
    return { ok: false, reason: "invalid_schema" }
  }
  if (
    data.reason !== null &&
    (typeof data.reason !== "string" || !VALID_REASONS.has(data.reason))
  ) {
    return { ok: false, reason: "invalid_schema" }
  }
  const segmentId =
    data.segment_id === null || data.segment_id === undefined
      ? null
      : isValidUuid(data.segment_id)
        ? data.segment_id.trim().toLowerCase()
        : "INVALID"
  if (segmentId === "INVALID") {
    return { ok: false, reason: "invalid_schema" }
  }
  const speakerId =
    data.speaker_id === null || data.speaker_id === undefined
      ? null
      : typeof data.speaker_id === "string" && data.speaker_id.trim().length > 0
        ? data.speaker_id.trim()
        : null

  return {
    ok: true,
    packet: {
      ...base,
      topic: "rs.status",
      data: {
        segment_id: segmentId,
        speaker_id: speakerId,
        epoch: data.epoch,
        status: data.status as LiveTranslationStatus,
        reason: normalizeReason(data.reason),
      },
    },
  }
}

/**
 * Memetakan status bot & pembicara aktif ke indikator UI Live yang jujur
 * (Issue #33, PR #37, PR #41):
 * - Membedakan "Menyiapkan penerjemah Live..." saat model baru warmup
 * - Membedakan "Giliran bicara diberikan (menunggu mikrofon siap)" dari
 *   "Mikrofon siap · Mendengarkan"
 */
export function resolveLiveTurnIndicator(params: {
  botIdentity: string | null
  botHasRespondedOnEpoch: boolean
  watchdogExpired: boolean
  status: LiveTranslationStatus
  reason: LiveStatusReason
  activeSpeakerId: string | null
}): LiveTurnIndicator {
  const {
    botIdentity,
    botHasRespondedOnEpoch,
    watchdogExpired,
    status,
    reason,
    activeSpeakerId,
  } = params

  if (!botIdentity) {
    return {
      state: "bot_unavailable",
      label: "Terjemahan terganggu",
      helper:
        "Layanan bot penerjemah Live belum terhubung ke ruang ini. Video, audio, dan chat tetap aktif.",
      tone: "error",
    }
  }

  if (watchdogExpired) {
    return {
      state: "disrupted",
      label: "Terjemahan terganggu",
      helper:
        "Sinyal bot penerjemah tidak diterima lebih dari 6 detik. Video, audio pertemuan, dan chat tetap berfungsi.",
      tone: "error",
    }
  }

  if (!botHasRespondedOnEpoch && status !== "disrupted") {
    return {
      state: "warming_up",
      label: "Menyiapkan penerjemah Live",
      helper:
        "Bot penerjemah sedang memuat model bahasa Indonesia. Subtitle akan tampil segera setelah siap.",
      tone: "processing",
    }
  }

  if (status === "disrupted") {
    return {
      state: "disrupted",
      label: "Terjemahan terganggu",
      helper:
        reason === "stt_unrecognized"
          ? "Ucapan pada potongan terakhir tidak dapat dikenali oleh sistem."
          : "Layanan penerjemahan mengalami gangguan sementara. Video, audio, dan chat tetap aktif.",
      tone: "error",
    }
  }

  if (status === "signing") {
    return {
      state: "signing",
      label: "Menampilkan isyarat",
      helper: "Avatar sedang memperagakan isyarat BISINDO bersama subtitle Bahasa Indonesia.",
      tone: "ready",
    }
  }

  if (status === "translating") {
    return {
      state: "translating",
      label: "Menyusun isyarat",
      helper: "Mencocokkan ucapan terakhir dengan pustaka isyarat BISINDO yang lolos tinjauan.",
      tone: "processing",
    }
  }

  if (status === "text_only") {
    return {
      state: "text_only",
      label: "Teks ditampilkan",
      helper:
        reason === "late_segment"
          ? "Batas waktu animasi terlewati. Subtitle Bahasa Indonesia tetap ditampilkan dan avatar pada posisi netral."
          : "Padanan isyarat belum tersedia. Subtitle Bahasa Indonesia tetap ditampilkan dan avatar pada posisi netral.",
      tone: "warning",
    }
  }

  if (status === "listening") {
    return {
      state: "mic_ready_listening",
      label: "Mikrofon siap · Mendengarkan",
      helper:
        "Frame audio pembicara aktif sudah diterima bot. Subtitle dan isyarat akan tampil otomatis.",
      tone: "processing",
    }
  }

  if (activeSpeakerId) {
    return {
      state: "turn_assigned_waiting_mic",
      label: "Giliran bicara diberikan (menunggu mikrofon siap)",
      helper:
        "Pembicara aktif telah ditetapkan. Menunggu mikrofon aktif dan frame audio pertama diterima bot.",
      tone: "waiting",
    }
  }

  return {
    state: "idle",
    label: "Menunggu ucapan",
    helper: "Avatar berada pada posisi netral sambil menunggu pembicara aktif.",
    tone: "waiting",
  }
}

export interface LiveDataChannelSession {
  applySnapshot: (
    snapshot: LiveSnapshotSyncInput,
    nowMs?: number
  ) => LiveDataChannelState
  ingestPacket: (
    raw: Uint8Array | string,
    publisherIdentity: string | null | undefined,
    nowMs?: number
  ) => LiveIngestResult
  tick: (nowMs?: number) => {
    changed: boolean
    timedOutSegmentIds: string[]
    watchdogTripped: boolean
    state: LiveDataChannelState
  }
  consumeNextQueuedSequence: (nowMs?: number) => LiveQueuedVisualPlan | null
  clearActiveSequence: () => LiveDataChannelState
  getState: () => LiveDataChannelState
}

export function createLiveDataChannelSession(params: {
  roomId: string
  initialRoomEpoch?: number
  nowMs?: number
}): LiveDataChannelSession {
  const roomId = params.roomId.trim().toLowerCase()
  let botIdentity: string | null = null
  let roomEpoch = Math.max(0, Math.round(params.initialRoomEpoch ?? 0))
  let speakerEpoch = 0
  let lastSeq: number | null = null
  let serverClockOffsetMs = 0
  let activeSpeakerId: string | null = null
  let status: LiveTranslationStatus = "idle"
  let botHeartbeatStatus: LiveTranslationStatus = "idle"
  let reason: LiveStatusReason = null
  let botHasRespondedOnEpoch = false
  let watchdogExpired = false
  let needsSnapshotResync = false
  let pendingResyncRoomEpoch: number | null = null
  let epochStartedAtMs = params.nowMs ?? Date.now()
  let lastBotPacketAtMs: number | null = null

  let activeSegmentId: string | null = null
  let captions: LiveCaptionRecord[] = []
  const captionsById = new Map<string, LiveCaptionRecord>()
  const closedByTimeoutIds = new Set<string>()
  let visualQueue: LiveQueuedVisualPlan[] = []
  let activeSequence: AvatarCueSequence | null = null

  // Bounded FIFO event_id deduplication set
  const seenEventIds: string[] = []
  const seenEventIdSet = new Set<string>()

  function recordEventId(eventId: string): boolean {
    if (seenEventIdSet.has(eventId)) return false
    seenEventIdSet.add(eventId)
    seenEventIds.push(eventId)
    if (seenEventIds.length > LIVE_MAX_DEDUPE_EVENT_IDS) {
      const oldest = seenEventIds.shift()
      if (oldest) seenEventIdSet.delete(oldest)
    }
    return true
  }

  function clearEpochQueues(nextNowMs: number): void {
    captions = []
    captionsById.clear()
    closedByTimeoutIds.clear()
    visualQueue = []
    activeSequence = null
    activeSegmentId = null
    seenEventIds.length = 0
    seenEventIdSet.clear()
    lastSeq = null
    botHasRespondedOnEpoch = false
    botHeartbeatStatus = "idle"
    watchdogExpired = false
    lastBotPacketAtMs = null
    epochStartedAtMs = nextNowMs
  }

  function cancelVisualsForSpeakerSwitch(): void {
    visualQueue = []
    activeSequence = null
    activeSegmentId = null
  }

  function markSegmentLateTextOnly(segmentId: string): boolean {
    const seg = captionsById.get(segmentId)
    if (!seg) return false
    const wasAlreadyLate =
      seg.mode === "text_only" &&
      seg.reason === "late_segment" &&
      seg.closedByTimeout
    seg.mode = "text_only"
    seg.reason = "late_segment"
    seg.closedByTimeout = true
    closedByTimeoutIds.add(segmentId)

    let transitionedStatus = false
    if (seg.speakerEpoch === speakerEpoch && activeSegmentId === segmentId) {
      if (status !== "text_only" || reason !== "late_segment") {
        status = "text_only"
        reason = "late_segment"
        transitionedStatus = true
      }
      if (activeSequence?.id === segmentId) {
        activeSequence = null
        transitionedStatus = true
      }
    }
    return !wasAlreadyLate || transitionedStatus
  }

  function upsertCaption(
    record: LiveCaptionRecord,
    setAsActive = record.speakerEpoch >= speakerEpoch
  ): void {
    const existingIdx = captions.findIndex(
      (item) => item.segmentId === record.segmentId
    )
    if (existingIdx >= 0) {
      captions[existingIdx] = record
    } else {
      captions.push(record)
      if (captions.length > LIVE_MAX_CAPTION_HISTORY) {
        const evicted = captions.shift()
        if (evicted) {
          captionsById.delete(evicted.segmentId)
          closedByTimeoutIds.delete(evicted.segmentId)
        }
      }
    }
    captionsById.set(record.segmentId, record)
    if (setAsActive) {
      activeSegmentId = record.segmentId
    }
  }

  function enqueueVisualPlan(
    plan: LiveAnimationPlanPayload,
    meta: {
      roomEpoch: number
      speakerEpoch: number
      seq: number
      spokenEndAtIso: string
    },
    nowMs: number
  ):
    | { ok: true }
    | { ok: false; reason: "rig_mismatch" | "expired_plan" | "empty_plan" } {
    if (plan.rig_version !== SUPPORTED_RIG_VERSION) {
      return { ok: false, reason: "rig_mismatch" }
    }
    if (!Array.isArray(plan.cues) || plan.cues.length === 0) {
      return { ok: false, reason: "empty_plan" }
    }

    const sequence = buildCueSequenceFromLivePlan(plan, {
      room_epoch: meta.roomEpoch,
      speaker_epoch: meta.speakerEpoch,
      seq: meta.seq,
      spoken_end_at: meta.spokenEndAtIso,
    })
    if (sequence.cues.length === 0) {
      return { ok: false, reason: "empty_plan" }
    }

    const estimatedServerNow = estimateServerNowMs(serverClockOffsetMs, nowMs)
    const admission = shouldAcceptLiveSequence(
      sequence,
      activeSequence,
      estimatedServerNow
    )
    if (!admission.accept) {
      return {
        ok: false,
        reason:
          admission.reason === "rig_mismatch" ? "rig_mismatch" : "expired_plan",
      }
    }

    // Replace existing plan for same segment_id if any, enforce max 2 segments in queue
    visualQueue = visualQueue.filter((item) => item.segmentId !== plan.segment_id)
    visualQueue.push({
      segmentId: plan.segment_id,
      libraryVersion: plan.library_version,
      sequence,
    })
    while (visualQueue.length > LIVE_MAX_VISUAL_QUEUE_SEGMENTS) {
      visualQueue.shift()
    }
    return { ok: true }
  }

  function getState(): LiveDataChannelState {
    return {
      roomId,
      botIdentity,
      roomEpoch,
      speakerEpoch,
      lastSeq,
      serverClockOffsetMs,
      activeSpeakerId,
      status,
      reason,
      botHasRespondedOnEpoch,
      watchdogExpired,
      needsSnapshotResync,
      activeSegmentId,
      captions: [...captions],
      visualQueue: [...visualQueue],
      activeSequence,
      turnIndicator: resolveLiveTurnIndicator({
        botIdentity,
        botHasRespondedOnEpoch,
        watchdogExpired,
        status,
        reason,
        activeSpeakerId,
      }),
    }
  }

  function applySnapshot(
    snapshot: LiveSnapshotSyncInput,
    nowMs = Date.now()
  ): LiveDataChannelState {
    if (snapshot.room_id.trim().toLowerCase() !== roomId) {
      return getState()
    }

    // Ignore stale snapshot from older room_epoch (including while waiting for a newer resync epoch)
    const minRequiredRoomEpoch =
      pendingResyncRoomEpoch !== null
        ? Math.max(roomEpoch, pendingResyncRoomEpoch)
        : roomEpoch
    if (snapshot.room_epoch < minRequiredRoomEpoch) {
      return getState()
    }

    // Ignore stale snapshot on same room_epoch if we already processed a newer seq
    if (
      snapshot.room_epoch === roomEpoch &&
      snapshot.last_seq !== null &&
      lastSeq !== null &&
      snapshot.last_seq < lastSeq
    ) {
      return getState()
    }

    // Ignore stale snapshot on same room_epoch from an older speaker_epoch
    // (including when last_seq is equal or null due to out-of-order responses)
    if (
      snapshot.room_epoch === roomEpoch &&
      snapshot.speaker_epoch < speakerEpoch
    ) {
      return getState()
    }

    const offset = computeServerClockOffsetMs(snapshot.server_now, nowMs)
    if (offset !== null) {
      serverClockOffsetMs = offset
    }

    const epochChanged = snapshot.room_epoch > roomEpoch
    if (epochChanged) {
      roomEpoch = snapshot.room_epoch
      clearEpochQueues(nowMs)
    }

    botIdentity = snapshot.bot_identity ? snapshot.bot_identity.trim() : null
    const nextSpeakerEpoch = Math.max(
      epochChanged ? 0 : speakerEpoch,
      snapshot.speaker_epoch
    )
    const speakerEpochAdvanced =
      !epochChanged && nextSpeakerEpoch > speakerEpoch
    if (speakerEpochAdvanced) {
      cancelVisualsForSpeakerSwitch()
    }
    speakerEpoch = nextSpeakerEpoch
    if (snapshot.last_seq !== null) {
      lastSeq =
        lastSeq === null
          ? snapshot.last_seq
          : Math.max(lastSeq, snapshot.last_seq)
    }
    activeSpeakerId = snapshot.active_speaker_id
    status = snapshot.status
    reason = normalizeReason(snapshot.reason)
    needsSnapshotResync = false
    pendingResyncRoomEpoch = null

    if (!botIdentity) {
      botHasRespondedOnEpoch = false
      watchdogExpired = false
      status = "disrupted"
      reason = "bot_error"
    }

    const estimatedServerNow = estimateServerNowMs(serverClockOffsetMs, nowMs)
    const sortedSegments = [...(snapshot.recent_segments ?? [])]
      .sort((a, b) => a.seq - b.seq)
      .slice(-LIVE_MAX_VISUAL_QUEUE_SEGMENTS)

    for (const seg of sortedSegments) {
      const spokenMs = Date.parse(seg.spoken_end_at)
      const safeSpokenMs = Number.isFinite(spokenMs)
        ? spokenMs
        : estimatedServerNow
      const waitDeadlineMs = safeSpokenMs + LIVE_CAPTION_WAIT_TIMEOUT_MS
      const isCurrentSpeakerEpoch = seg.speaker_epoch >= speakerEpoch
      const alreadyTimedOut =
        seg.mode === null && estimatedServerNow >= waitDeadlineMs

      const record: LiveCaptionRecord = {
        segmentId: seg.segment_id.trim().toLowerCase(),
        seq: seg.seq,
        roomEpoch,
        speakerEpoch: seg.speaker_epoch,
        speakerId: seg.speaker_id,
        textId: seg.text_id,
        spokenEndAtIso: seg.spoken_end_at,
        spokenEndAtMs: safeSpokenMs,
        waitDeadlineMs,
        mode: alreadyTimedOut ? "text_only" : seg.mode,
        reason: alreadyTimedOut ? "late_segment" : null,
        closedByTimeout: alreadyTimedOut,
      }
      upsertCaption(record, isCurrentSpeakerEpoch)
      if (alreadyTimedOut) {
        closedByTimeoutIds.add(record.segmentId)
        if (isCurrentSpeakerEpoch && activeSegmentId === record.segmentId) {
          status = "text_only"
          reason = "late_segment"
        }
        continue
      }

      // Filter historical visual plans: never enqueue animation plans from older speaker_epoch
      if (seg.animation_plan && isCurrentSpeakerEpoch) {
        const queued = enqueueVisualPlan(
          seg.animation_plan,
          {
            roomEpoch,
            speakerEpoch: seg.speaker_epoch,
            seq: seg.seq,
            spokenEndAtIso: seg.spoken_end_at,
          },
          nowMs
        )
        if (!queued.ok && activeSegmentId === record.segmentId) {
          record.mode = "text_only"
          record.reason =
            queued.reason === "expired_plan"
              ? "late_segment"
              : "no_supported_sign"
          upsertCaption(record, true)
          status = "text_only"
          reason = record.reason
        }
      }
    }

    return getState()
  }

  function ingestPacket(
    raw: Uint8Array | string,
    publisherIdentity: string | null | undefined,
    nowMs = Date.now()
  ): LiveIngestResult {
    const parsed = parseLiveBotPacket(raw)
    if (!parsed.ok) {
      return {
        accepted: false,
        reason: parsed.reason,
        needsSnapshotResync,
        speakerSwitched: false,
        watchdogReset: false,
        state: getState(),
      }
    }

    if (!botIdentity) {
      return {
        accepted: false,
        reason: "bot_unavailable",
        needsSnapshotResync,
        speakerSwitched: false,
        watchdogReset: false,
        state: getState(),
      }
    }

    // Strict publisher verification: only packets from snapshot-verified bot_identity
    if (!publisherIdentity || publisherIdentity.trim() !== botIdentity) {
      return {
        accepted: false,
        reason: "unverified_publisher",
        needsSnapshotResync,
        speakerSwitched: false,
        watchdogReset: false,
        state: getState(),
      }
    }

    const packet = parsed.packet
    if (packet.room_id !== roomId) {
      return {
        accepted: false,
        reason: "room_mismatch",
        needsSnapshotResync,
        speakerSwitched: false,
        watchdogReset: false,
        state: getState(),
      }
    }

    // Older room_epoch: ignore and NEVER reset the 6s watchdog
    if (packet.room_epoch < roomEpoch) {
      return {
        accepted: false,
        reason: "older_room_epoch",
        needsSnapshotResync,
        speakerSwitched: false,
        watchdogReset: false,
        state: getState(),
      }
    }

    // Newer room_epoch from verified bot: clear old queue and hold playback until snapshot satisfies the latest epoch
    if (packet.room_epoch > roomEpoch) {
      clearEpochQueues(nowMs)
      needsSnapshotResync = true
      pendingResyncRoomEpoch = Math.max(
        pendingResyncRoomEpoch ?? 0,
        packet.room_epoch
      )
      return {
        accepted: false,
        reason: "newer_room_epoch",
        needsSnapshotResync: true,
        speakerSwitched: false,
        watchdogReset: false,
        state: getState(),
      }
    }

    // Hold old-epoch packets while waiting for snapshot resync to reach pendingResyncRoomEpoch
    if (needsSnapshotResync) {
      return {
        accepted: false,
        reason: "awaiting_snapshot_resync",
        needsSnapshotResync: true,
        speakerSwitched: false,
        watchdogReset: false,
        state: getState(),
      }
    }

    // Deduplicate by event_id
    if (!recordEventId(packet.event_id)) {
      return {
        accepted: false,
        reason: "duplicate_event",
        needsSnapshotResync,
        speakerSwitched: false,
        watchdogReset: false,
        state: getState(),
      }
    }

    // Valid packet from verified bot on active room_epoch resets the 6s watchdog
    botHasRespondedOnEpoch = true
    watchdogExpired = false
    lastBotPacketAtMs = nowMs

    // Monotonic seq check within same room_epoch
    if (lastSeq !== null && packet.seq <= lastSeq) {
      return {
        accepted: false,
        reason: "stale_seq",
        needsSnapshotResync,
        speakerSwitched: false,
        watchdogReset: true,
        state: getState(),
      }
    }

    // Reject stale speaker_epoch across ALL topics (including rs.heartbeat and rs.status) per live-v1
    let speakerSwitched = false
    if (packet.speaker_epoch < speakerEpoch) {
      return {
        accepted: false,
        reason: "stale_speaker_epoch",
        needsSnapshotResync,
        speakerSwitched: false,
        watchdogReset: true,
        state: getState(),
      }
    } else if (packet.speaker_epoch > speakerEpoch) {
      speakerEpoch = packet.speaker_epoch
      speakerSwitched = true
      cancelVisualsForSpeakerSwitch()
    }

    lastSeq = packet.seq

    if (packet.topic === "rs.heartbeat") {
      activeSpeakerId = packet.data.active_speaker_id
      botHeartbeatStatus = packet.data.status
      const hasActiveSegmentDisplay =
        activeSequence !== null ||
        status === "signing" ||
        status === "translating" ||
        status === "text_only"
      if (speakerSwitched || !hasActiveSegmentDisplay) {
        status = packet.data.status
        if (status !== "disrupted" && status !== "text_only") {
          reason = null
        }
      }
      return {
        accepted: true,
        needsSnapshotResync,
        speakerSwitched,
        watchdogReset: true,
        state: getState(),
      }
    }

    if (packet.topic === "rs.caption.final") {
      const estimatedServerNow = estimateServerNowMs(serverClockOffsetMs, nowMs)
      const spokenMs = Date.parse(packet.data.spoken_end_at)
      const safeSpokenMs = Number.isFinite(spokenMs)
        ? spokenMs
        : estimatedServerNow
      const waitDeadlineMs = safeSpokenMs + LIVE_CAPTION_WAIT_TIMEOUT_MS
      const alreadyTimedOut =
        packet.data.mode === null && estimatedServerNow >= waitDeadlineMs

      const record: LiveCaptionRecord = {
        segmentId: packet.data.segment_id,
        seq: packet.data.seq,
        roomEpoch: packet.room_epoch,
        speakerEpoch: packet.data.speaker_epoch,
        speakerId: packet.data.speaker_id,
        textId: packet.data.text_id,
        spokenEndAtIso: packet.data.spoken_end_at,
        spokenEndAtMs: safeSpokenMs,
        waitDeadlineMs,
        mode: alreadyTimedOut ? "text_only" : packet.data.mode,
        reason: alreadyTimedOut ? "late_segment" : null,
        closedByTimeout: alreadyTimedOut,
      }
      activeSpeakerId = packet.data.speaker_id
      upsertCaption(record)

      if (alreadyTimedOut) {
        closedByTimeoutIds.add(record.segmentId)
        status = "text_only"
        reason = "late_segment"
      } else if (packet.data.mode === null) {
        status = "translating"
        reason = null
      } else if (packet.data.mode === "text_only") {
        status = "text_only"
        reason = "no_supported_sign"
      } else if (packet.data.mode === "unrecognized") {
        status = "disrupted"
        reason = "stt_unrecognized"
      }

      return {
        accepted: true,
        needsSnapshotResync,
        speakerSwitched,
        watchdogReset: true,
        state: getState(),
      }
    }

    if (packet.topic === "rs.animation.plan") {
      const segId = packet.data.segment_id
      const seg = captionsById.get(segId)
      if (!seg || seg.closedByTimeout || closedByTimeoutIds.has(segId)) {
        return {
          accepted: false,
          reason: "orphan_or_closed_segment",
          needsSnapshotResync,
          speakerSwitched,
          watchdogReset: true,
          state: getState(),
        }
      }
      if (seg.speakerEpoch < speakerEpoch) {
        return {
          accepted: false,
          reason: "stale_speaker_epoch",
          needsSnapshotResync,
          speakerSwitched,
          watchdogReset: true,
          state: getState(),
        }
      }

      const queued = enqueueVisualPlan(
        packet.data,
        {
          roomEpoch: packet.room_epoch,
          speakerEpoch: packet.speaker_epoch,
          seq: packet.seq,
          spokenEndAtIso: seg.spokenEndAtIso,
        },
        nowMs
      )

      if (!queued.ok) {
        const nextReason: LiveStatusReason =
          queued.reason === "expired_plan"
            ? "late_segment"
            : "no_supported_sign"
        seg.mode = "text_only"
        seg.reason = nextReason
        if (queued.reason === "expired_plan") {
          seg.closedByTimeout = true
          closedByTimeoutIds.add(segId)
        }
        upsertCaption(seg)
        if (activeSegmentId === segId) {
          status = "text_only"
          reason = nextReason
        }
        return {
          accepted: false,
          reason: queued.reason,
          needsSnapshotResync,
          speakerSwitched,
          watchdogReset: true,
          state: getState(),
        }
      }

      seg.mode = "supported"
      seg.reason = null
      upsertCaption(seg)
      status = "signing"
      reason = null

      return {
        accepted: true,
        needsSnapshotResync,
        speakerSwitched,
        watchdogReset: true,
        state: getState(),
      }
    }

    // rs.status
    if (packet.data.speaker_id !== null) {
      activeSpeakerId = packet.data.speaker_id
    }
    if (packet.data.segment_id) {
      const seg = captionsById.get(packet.data.segment_id)
      if (seg) {
        if (packet.data.status === "text_only") {
          seg.mode = "text_only"
          seg.reason = packet.data.reason ?? "no_supported_sign"
          seg.closedByTimeout = packet.data.reason === "late_segment"
          if (seg.closedByTimeout) closedByTimeoutIds.add(seg.segmentId)
          upsertCaption(seg)
          visualQueue = visualQueue.filter(
            (item) => item.segmentId !== seg.segmentId
          )
          if (activeSequence?.id === seg.segmentId) {
            activeSequence = null
          }
        } else if (packet.data.status === "disrupted") {
          seg.mode = "unrecognized"
          seg.reason = packet.data.reason ?? "bot_error"
          upsertCaption(seg)
          visualQueue = visualQueue.filter(
            (item) => item.segmentId !== seg.segmentId
          )
          if (activeSequence?.id === seg.segmentId) {
            activeSequence = null
          }
        }
      }
    }

    status = packet.data.status
    reason = packet.data.reason

    return {
      accepted: true,
      needsSnapshotResync,
      speakerSwitched,
      watchdogReset: true,
      state: getState(),
    }
  }

  function tick(nowMs = Date.now()) {
    let changed = false
    const timedOutSegmentIds: string[] = []
    let watchdogTripped = false
    const estimatedServerNow = estimateServerNowMs(serverClockOffsetMs, nowMs)

    // 1. Check 8-second wait timeout on pending (mode: null) caption segments
    for (const seg of captions) {
      if (
        seg.mode === null &&
        !seg.closedByTimeout &&
        estimatedServerNow >= seg.waitDeadlineMs
      ) {
        markSegmentLateTextOnly(seg.segmentId)
        timedOutSegmentIds.push(seg.segmentId)
        changed = true
      }
    }

    // 2. Drop unstarted queued plans whose start deadline has already passed, matching consume() text_only/late_segment transition
    const survivingQueue: LiveQueuedVisualPlan[] = []
    for (const item of visualQueue) {
      const deadline = resolveLiveStartDeadlineMs(item.sequence)
      if (deadline !== null && estimatedServerNow >= deadline) {
        markSegmentLateTextOnly(item.segmentId)
        if (!timedOutSegmentIds.includes(item.segmentId)) {
          timedOutSegmentIds.push(item.segmentId)
        }
        changed = true
      } else {
        survivingQueue.push(item)
      }
    }
    visualQueue = survivingQueue

    if (
      changed &&
      status === "signing" &&
      activeSequence === null &&
      visualQueue.length === 0
    ) {
      status = "text_only"
      reason = "late_segment"
    }

    // 3. Check 6-second bot heartbeat watchdog (after first verified packet)
    //    or 20-second startup warmup ceiling (PR #37 Whisper Small ID load)
    if (botIdentity && !watchdogExpired) {
      if (
        botHasRespondedOnEpoch &&
        lastBotPacketAtMs !== null &&
        nowMs - lastBotPacketAtMs > LIVE_BOT_WATCHDOG_MS
      ) {
        watchdogExpired = true
        watchdogTripped = true
        status = "disrupted"
        reason = "bot_error"
        changed = true
      } else if (
        !botHasRespondedOnEpoch &&
        nowMs - epochStartedAtMs > LIVE_BOT_WARMUP_TIMEOUT_MS
      ) {
        watchdogExpired = true
        watchdogTripped = true
        status = "disrupted"
        reason = "bot_error"
        changed = true
      }
    }

    return {
      changed,
      timedOutSegmentIds,
      watchdogTripped,
      state: getState(),
    }
  }

  function consumeNextQueuedSequence(
    nowMs = Date.now()
  ): LiveQueuedVisualPlan | null {
    // Hold playback until snapshot resync satisfies the latest room_epoch
    if (needsSnapshotResync) {
      return null
    }
    const estimatedServerNow = estimateServerNowMs(serverClockOffsetMs, nowMs)
    while (visualQueue.length > 0) {
      const next = visualQueue.shift()!
      if (
        typeof next.sequence.speaker_epoch === "number" &&
        next.sequence.speaker_epoch < speakerEpoch
      ) {
        continue
      }
      const deadline = resolveLiveStartDeadlineMs(next.sequence)
      if (deadline !== null && estimatedServerNow >= deadline) {
        markSegmentLateTextOnly(next.segmentId)
        continue
      }
      activeSequence = next.sequence
      status = "signing"
      reason = null
      return next
    }
    return null
  }

  function clearActiveSequence(): LiveDataChannelState {
    activeSequence = null
    if (status === "signing") {
      status = botHeartbeatStatus
      if (status !== "disrupted" && status !== "text_only") {
        reason = null
      }
    }
    return getState()
  }

  return {
    applySnapshot,
    ingestPacket,
    tick,
    consumeNextQueuedSequence,
    clearActiveSequence,
    getState,
  }
}
