/**
 * LIVE ROOM BRIDGE HELPERS (WBS S2-12)
 *
 * Pure, DOM-free helpers that bridge ServerMeetingSnapshot, LiveKit DataChannel
 * chat/bot packets, clip cache readiness, and honest Live UI presentation so
 * every edge case can be verified deterministically in Node.
 */

import type { SequenceCueChangeEvent } from "@/features/avatar/vrm-engine"
import type {
  LiveChatMessage,
  LiveRole,
  LiveTranslationStatus,
} from "./contracts"
import { LIVE_STATUS_META, MAX_CHAT_LENGTH } from "./contracts"
import type {
  LiveAnimationPlanPayload,
  LiveDataChannelState,
  LiveSnapshotSyncInput,
  LiveTurnIndicator,
} from "./live-datachannel"
import type {
  ServerMeetingSnapshot,
  ServerSnapshotParticipant,
} from "./meetings-api"
import type { StudioClipLoadStatus } from "@/features/studio/studio-player-sync"

export const LIVE_CHAT_TOPIC = "chat.message"
export const LIVE_CHAT_MAX_BYTES = 4096

export interface LiveChatWirePayload {
  schema_version: 1
  id: string
  text: string
  sent_at: string
}

function formatIsoClock(iso: string): string {
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) {
    const now = new Date()
    return `${String(now.getHours()).padStart(2, "0")}.${String(now.getMinutes()).padStart(2, "0")}`
  }
  return `${String(parsed.getHours()).padStart(2, "0")}.${String(parsed.getMinutes()).padStart(2, "0")}`
}

export function encodeLiveChatPacket(params: {
  id: string
  text: string
  sentAtIso?: string
}): Uint8Array | null {
  const trimmedText = params.text.trim()
  const cleanId = params.id.trim()
  if (!cleanId || !trimmedText || trimmedText.length > MAX_CHAT_LENGTH) {
    return null
  }
  const payload: LiveChatWirePayload = {
    schema_version: 1,
    id: cleanId,
    text: trimmedText,
    sent_at: params.sentAtIso ?? new Date().toISOString(),
  }
  const bytes = new TextEncoder().encode(JSON.stringify(payload))
  if (bytes.byteLength === 0 || bytes.byteLength > LIVE_CHAT_MAX_BYTES) {
    return null
  }
  return bytes
}

export function decodeLiveChatPacket(params: {
  payload: Uint8Array
  publisherIdentity: string | null | undefined
  roster: readonly ServerSnapshotParticipant[]
  botIdentity?: string | null
}): LiveChatMessage | null {
  if (
    params.payload.byteLength === 0 ||
    params.payload.byteLength > LIVE_CHAT_MAX_BYTES
  ) {
    return null
  }
  const publisherId = params.publisherIdentity?.trim() ?? ""
  if (!publisherId) {
    return null
  }
  if (
    params.botIdentity &&
    publisherId.toLowerCase() === params.botIdentity.trim().toLowerCase()
  ) {
    return null
  }

  let parsed: unknown
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      params.payload
    )
    parsed = JSON.parse(text)
  } catch {
    return null
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null
  }
  const rec = parsed as Record<string, unknown>
  if (rec.schema_version !== 1) return null
  if (typeof rec.id !== "string" || rec.id.trim().length === 0) return null
  if (typeof rec.text !== "string") return null
  const cleanText = rec.text.trim()
  if (cleanText.length === 0 || cleanText.length > MAX_CHAT_LENGTH) {
    return null
  }

  // Always derive sender display name and role from verified publisherIdentity + server roster
  const member = params.roster.find(
    (entry) => entry.id.toLowerCase() === publisherId.toLowerCase()
  )
  const senderName = member?.display_name || "Peserta"
  const senderRole: LiveRole = member?.role === "host" ? "host" : "participant"
  const sentAtIso =
    typeof rec.sent_at === "string" ? rec.sent_at : new Date().toISOString()

  return {
    id: rec.id.trim(),
    senderId: publisherId.toLowerCase(),
    senderName,
    senderRole,
    text: cleanText,
    sentAtLabel: formatIsoClock(sentAtIso),
  }
}

function parseSnapshotAnimationPlan(
  raw: unknown
): LiveAnimationPlanPayload | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const rec = raw as Record<string, unknown>
  if (
    typeof rec.segment_id !== "string" ||
    typeof rec.library_version !== "string" ||
    typeof rec.rig_version !== "string" ||
    typeof rec.starts_at !== "string" ||
    typeof rec.expires_at !== "string" ||
    !Array.isArray(rec.cues)
  ) {
    return null
  }
  const cues: LiveAnimationPlanPayload["cues"] = []
  for (const item of rec.cues) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue
    const c = item as Record<string, unknown>
    if (
      typeof c.clip_id !== "string" ||
      typeof c.at_ms !== "number" ||
      typeof c.duration_ms !== "number"
    ) {
      continue
    }
    cues.push({
      clip_id: c.clip_id.trim(),
      at_ms: Math.round(c.at_ms),
      duration_ms: Math.round(c.duration_ms),
      transition_ms:
        typeof c.transition_ms === "number" && Number.isFinite(c.transition_ms)
          ? Math.max(0, Math.round(c.transition_ms))
          : 0,
    })
  }
  if (cues.length === 0) return null
  return {
    segment_id: rec.segment_id.trim().toLowerCase(),
    library_version: rec.library_version.trim(),
    rig_version: rec.rig_version.trim(),
    starts_at: rec.starts_at,
    expires_at: rec.expires_at,
    cues,
  }
}

export function toLiveSnapshotSyncInput(
  snapshot: ServerMeetingSnapshot
): LiveSnapshotSyncInput {
  return {
    room_id: snapshot.room_id,
    bot_identity: snapshot.bot_identity,
    server_now: snapshot.server_now,
    room_epoch: snapshot.room_epoch,
    speaker_epoch: snapshot.speaker_epoch,
    last_seq: snapshot.last_seq,
    active_speaker_id: snapshot.active_speaker_id,
    status: snapshot.status,
    reason: snapshot.reason,
    recent_segments: (snapshot.recent_segments ?? []).map((seg) => {
      const rawMode: string | null = seg.mode
      const normalizedMode:
        | "supported"
        | "partial"
        | "text_only"
        | "unrecognized"
        | null =
        rawMode === "signing"
          ? "supported"
          : rawMode === "supported" ||
              rawMode === "partial" ||
              rawMode === "text_only" ||
              rawMode === "unrecognized" ||
              rawMode === null
            ? rawMode
            : "text_only"
      return {
        segment_id: seg.segment_id,
        seq: seg.seq,
        text_id: seg.text_id,
        spoken_end_at: seg.spoken_end_at,
        speaker_id: seg.speaker_id,
        speaker_epoch: seg.speaker_epoch,
        mode: normalizedMode,
        animation_plan: parseSnapshotAnimationPlan(seg.animation_plan),
      }
    }),
  }
}

export function shouldAdvanceLiveQueueOnCueEvent(
  event: SequenceCueChangeEvent
): boolean {
  if (event.mode !== "neutral") return false
  return (
    event.reason === "completed" ||
    event.reason === "expired" ||
    event.reason === "cancelled" ||
    event.reason === "missing_clip"
  )
}

export interface LiveAvatarPresentation {
  effectiveStatus: LiveTranslationStatus
  badgeLabel: string
  badgeTone: (typeof LIVE_STATUS_META)[LiveTranslationStatus]["tone"]
  turnIndicator: LiveTurnIndicator
  avatarHelperText: string
  subtitleSpeakerName: string
  subtitleText: string | null
  subtitleSegmentId: string | null
  isDisrupted: boolean
}

export function resolveLiveAvatarPresentation(params: {
  isServerMeeting: boolean
  dcState: LiveDataChannelState | null
  roster: readonly ServerSnapshotParticipant[]
  fallbackStatus: LiveTranslationStatus
  fallbackSegment: {
    segment_id: string
    text_id: string
    speaker_name: string
  }
  activeSequenceClipStatuses: ReadonlyArray<StudioClipLoadStatus | undefined>
  avatarEngineFallback: boolean
}): LiveAvatarPresentation {
  if (!params.isServerMeeting || !params.dcState) {
    const meta = LIVE_STATUS_META[params.fallbackStatus]
    return {
      effectiveStatus: params.fallbackStatus,
      badgeLabel: meta.label,
      badgeTone: meta.tone,
      turnIndicator: {
        state: params.fallbackStatus === "disrupted" ? "disrupted" : "idle",
        label:
          params.fallbackStatus === "disrupted"
            ? "Penerjemahan terganggu"
            : "Mode pratinjau lokal",
        helper: meta.helper,
        tone: params.fallbackStatus === "disrupted" ? "error" : "waiting",
      },
      avatarHelperText: params.avatarEngineFallback
        ? "Tampilan 3D tidak tersedia pada perangkat ini. Subtitle Bahasa Indonesia tetap ditampilkan."
        : meta.helper,
      subtitleSpeakerName: params.fallbackSegment.speaker_name,
      subtitleText:
        params.fallbackStatus === "idle"
          ? null
          : params.fallbackStatus === "disrupted"
            ? null
            : params.fallbackSegment.text_id,
      subtitleSegmentId:
        params.fallbackStatus === "idle"
          ? null
          : params.fallbackSegment.segment_id,
      isDisrupted: params.fallbackStatus === "disrupted",
    }
  }

  const { dcState } = params
  const latestCaption =
    dcState.captions.length > 0
      ? dcState.captions[dcState.captions.length - 1]
      : null

  const resolveSpeakerName = (speakerId: string | null): string => {
    if (!speakerId) return "Pembicara Aktif"
    const match = params.roster.find(
      (member) => member.id.toLowerCase() === speakerId.toLowerCase()
    )
    return match?.display_name ?? "Pembicara Aktif"
  }

  const hasActiveSeq = Boolean(dcState.activeSequence)
  const hasMissingOrInvalidClip =
    hasActiveSeq &&
    params.activeSequenceClipStatuses.length > 0 &&
    params.activeSequenceClipStatuses.every(
      (st) =>
        st === "missing" ||
        st === "rig_mismatch" ||
        st === "invalid" ||
        st === "error"
    )
  const isClipStillLoading =
    hasActiveSeq &&
    params.activeSequenceClipStatuses.some((st) => st === "loading")

  let effectiveStatus: LiveTranslationStatus = dcState.status
  if (hasMissingOrInvalidClip && effectiveStatus === "signing") {
    effectiveStatus = "text_only"
  } else if (isClipStillLoading && effectiveStatus === "signing") {
    effectiveStatus = "translating"
  }

  const meta = LIVE_STATUS_META[effectiveStatus]
  let avatarHelperText = dcState.turnIndicator.helper
  if (params.avatarEngineFallback) {
    avatarHelperText =
      "Tampilan 3D tidak tersedia pada perangkat ini. Subtitle Bahasa Indonesia dan audio/video tetap berjalan."
  } else if (hasMissingOrInvalidClip) {
    avatarHelperText =
      "Klip gerakan BISINDO tidak tersedia atau rig tidak cocok. Avatar berada di posisi netral dan subtitle tetap tampil."
  } else if (effectiveStatus === "text_only") {
    avatarHelperText =
      dcState.reason === "late_segment"
        ? "Batas waktu antrean isyarat terlewati. Subtitle Bahasa Indonesia tetap ditampilkan dengan avatar netral."
        : "Padanan isyarat belum tersedia untuk kalimat ini. Subtitle Bahasa Indonesia tetap ditampilkan."
  } else if (effectiveStatus === "signing") {
    avatarHelperText = "Memperagakan isyarat BISINDO selaras dengan ucapan aktif."
  }

  const subtitleSpeakerName = latestCaption
    ? resolveSpeakerName(latestCaption.speakerId)
    : resolveSpeakerName(dcState.activeSpeakerId)

  const subtitleText =
    latestCaption && latestCaption.textId.trim().length > 0
      ? latestCaption.textId
      : null

  return {
    effectiveStatus,
    badgeLabel: meta.label,
    badgeTone: meta.tone,
    turnIndicator: dcState.turnIndicator,
    avatarHelperText,
    subtitleSpeakerName,
    subtitleText,
    subtitleSegmentId: latestCaption?.segmentId ?? null,
    isDisrupted: effectiveStatus === "disrupted",
  }
}
