/**
 * LIVE ROOM SMART REPEAT & CONTROLS HELPERS (WBS S2-07 / S2-03)
 *
 * Modul murni tanpa ketergantungan DOM/React agar alur Minta Ulang (konteks &
 * permintaan umum, anti-duplikasi, cooldown 429, transisi host/peserta),
 * penggabungan roster + angkat tangan, dan backoff polling snapshot dapat diuji
 * secara deterministik di Node.
 */

import type { ApiResult } from "../api/client"
import type { LiveParticipant, LiveRepeatRequest, LiveRole } from "./contracts"
import type {
  ServerHandRaiseEntry,
  ServerMeetingSnapshot,
  ServerRepeatItem,
  ServerSnapshotParticipant,
} from "./meetings-api"

export const DEFAULT_SNAPSHOT_POLL_MS = 4000
export const REPEAT_COOLDOWN_FALLBACK_SECONDS = 5

export function generateClientRequestUuid(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID().toLowerCase()
  }
  const hex = () => Math.floor(Math.random() * 16).toString(16)
  const block = (n: number) => Array.from({ length: n }, hex).join("")
  const variant = ((Math.floor(Math.random() * 4) + 8) & 0xf).toString(16)
  return `${block(8)}-${block(4)}-4${block(3)}-${variant}${block(3)}-${block(12)}`
}

export function formatIsoTimeHm(iso: string | null | undefined): string {
  if (!iso) return "--.--"
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return "--.--"
  const hh = String(parsed.getHours()).padStart(2, "0")
  const mm = String(parsed.getMinutes()).padStart(2, "0")
  return `${hh}.${mm}`
}

export function toLiveRepeatRequest(item: ServerRepeatItem): LiveRepeatRequest {
  return {
    requestId: item.request_id,
    requesterId: item.requester_id,
    requesterName: item.requester_name,
    segmentId: item.segment_id,
    contextText: item.context_text,
    speakerName: item.speaker_name,
    createdAtLabel: formatIsoTimeHm(item.created_at),
    status: item.status,
  }
}

export function mergeServerRosterWithHands(params: {
  participants: readonly ServerSnapshotParticipant[]
  raisedHands: readonly ServerHandRaiseEntry[]
  selfUserId: string | null
  activeSpeakerId: string | null
  selfMicEnabled: boolean
  selfCameraEnabled: boolean
}): LiveParticipant[] {
  const selfLower = params.selfUserId?.trim().toLowerCase() ?? null
  const speakerLower = params.activeSpeakerId?.trim().toLowerCase() ?? null
  const raisedSet = new Set(
    params.raisedHands
      .filter((entry) => entry.raised)
      .map((entry) => entry.user_id.trim().toLowerCase())
  )

  return params.participants.map((member) => {
    const idLower = member.id.trim().toLowerCase()
    const isSelf = selfLower !== null && idLower === selfLower
    return {
      id: member.id,
      displayName: isSelf ? `${member.display_name} (Anda)` : member.display_name,
      role: member.role,
      isSelf,
      isSpeaking: speakerLower !== null && idLower === speakerLower,
      micEnabled: isSelf ? params.selfMicEnabled : false,
      cameraEnabled: isSelf ? params.selfCameraEnabled : false,
      handRaised: raisedSet.has(idLower),
    }
  })
}

export interface RepeatReconcileResult {
  items: LiveRepeatRequest[]
  myActiveRequest: ServerRepeatItem | null
  participantJustClosedId: string | null
  participantJustAcknowledgedId: string | null
}

/**
 * Menyelaraskan state Minta Ulang antara snapshot server dan arsip lokal sesi aktif:
 * - Host melihat antrean FIFO `host_queue` (pending & acknowledged) diikuti item
 *   yang baru saja ditutup pada sesi ini.
 * - Peserta melihat `my_pending` (pending atau acknowledged). Jika permintaan
 *   yang sebelumnya aktif hilang dari `my_pending` di snapshot baru, artinya host
 *   telah menutupnya -> tampilkan status selesai dan beri notifikasi aksesibel.
 */
export function reconcileServerRepeatState(params: {
  role: LiveRole
  snapshotRepeat: ServerMeetingSnapshot["repeat"]
  previousMyPending: ServerRepeatItem | null
  closedArchive: readonly LiveRepeatRequest[]
}): RepeatReconcileResult {
  const { role, snapshotRepeat, previousMyPending, closedArchive } = params
  const nextMyPending = snapshotRepeat.my_pending ?? null

  let participantJustClosedId: string | null = null
  let participantJustAcknowledgedId: string | null = null

  if (previousMyPending) {
    if (!nextMyPending) {
      participantJustClosedId = previousMyPending.request_id
    } else if (
      nextMyPending.request_id === previousMyPending.request_id &&
      previousMyPending.status === "pending" &&
      nextMyPending.status === "acknowledged"
    ) {
      participantJustAcknowledgedId = nextMyPending.request_id
    }
  }

  const nextClosedArchive: LiveRepeatRequest[] = [...closedArchive]
  if (
    participantJustClosedId &&
    previousMyPending &&
    !nextClosedArchive.some((item) => item.requestId === participantJustClosedId)
  ) {
    nextClosedArchive.unshift({
      ...toLiveRepeatRequest(previousMyPending),
      status: "closed",
    })
  }

  if (role === "host") {
    const activeItems = snapshotRepeat.host_queue.map(toLiveRepeatRequest)
    const activeIds = new Set(activeItems.map((item) => item.requestId))
    const archivedOnly = nextClosedArchive
      .filter((item) => !activeIds.has(item.requestId))
      .slice(0, 10)
    return {
      items: [...activeItems, ...archivedOnly],
      myActiveRequest: nextMyPending,
      participantJustClosedId,
      participantJustAcknowledgedId,
    }
  }

  const participantItems: LiveRepeatRequest[] = []
  const seen = new Set<string>()
  if (nextMyPending) {
    const mapped = toLiveRepeatRequest(nextMyPending)
    participantItems.push(mapped)
    seen.add(mapped.requestId)
  }
  for (const archived of nextClosedArchive) {
    if (!seen.has(archived.requestId)) {
      participantItems.push(archived)
      seen.add(archived.requestId)
    }
    if (participantItems.length >= 6) break
  }

  return {
    items: participantItems,
    myActiveRequest: nextMyPending,
    participantJustClosedId,
    participantJustAcknowledgedId,
  }
}

export type RepeatSubmitGuardResult =
  | { allowed: true }
  | {
      allowed: false
      reason: "in_flight" | "cooldown" | "already_pending"
      remainingSeconds?: number
      message: string
    }

export function resolveRepeatSubmitGuard(params: {
  inFlight: boolean
  cooldownUntilMs: number
  nowMs: number
  myActiveRequest: ServerRepeatItem | null
  targetSegmentId: string | null
}): RepeatSubmitGuardResult {
  if (params.inFlight) {
    return {
      allowed: false,
      reason: "in_flight",
      message: "Sedang mengirim permintaan Minta Ulang...",
    }
  }

  if (params.cooldownUntilMs > params.nowMs) {
    const remainingSeconds = Math.max(
      1,
      Math.ceil((params.cooldownUntilMs - params.nowMs) / 1000)
    )
    return {
      allowed: false,
      reason: "cooldown",
      remainingSeconds,
      message: `Tunggu ${remainingSeconds} detik sebelum mengirim Minta Ulang baru.`,
    }
  }

  if (
    params.myActiveRequest &&
    params.myActiveRequest.status === "pending" &&
    (params.myActiveRequest.segment_id ?? null) ===
      (params.targetSegmentId ?? null)
  ) {
    return {
      allowed: false,
      reason: "already_pending",
      message:
        "Permintaan Minta Ulang yang sama sudah tercatat dan sedang menunggu tanggapan host.",
    }
  }

  return { allowed: true }
}

export type SnapshotPollOutcome =
  | { action: "apply"; snapshot: ServerMeetingSnapshot; nextDelayMs: number }
  | { action: "redirect_login" }
  | { action: "ejected"; message: string }
  | { action: "room_ended"; message: string }
  | { action: "backoff"; nextDelayMs: number; message: string }
  | { action: "retry"; nextDelayMs: number; message: string }

export function resolveSnapshotPollOutcome(
  result: ApiResult<ServerMeetingSnapshot>,
  baseIntervalMs = DEFAULT_SNAPSHOT_POLL_MS
): SnapshotPollOutcome {
  if (result.ok) {
    return {
      action: "apply",
      snapshot: result.data,
      nextDelayMs: baseIntervalMs,
    }
  }

  if (result.status === 401 || result.code === "AUTH_REQUIRED") {
    return { action: "redirect_login" }
  }

  if (result.code === "ROOM_EJECTED") {
    return {
      action: "ejected",
      message:
        result.message ||
        "Anda telah dikeluarkan oleh host dan tidak dapat berinteraksi di ruang ini.",
    }
  }

  if (result.code === "ROOM_NOT_ACTIVE") {
    return {
      action: "room_ended",
      message:
        result.message || "Pertemuan sudah berakhir atau tidak lagi aktif.",
    }
  }

  if (result.status === 429 || result.code === "RATE_LIMITED") {
    const retryMs =
      (result.retryAfterSeconds ?? REPEAT_COOLDOWN_FALLBACK_SECONDS) * 1000
    return {
      action: "backoff",
      nextDelayMs: Math.max(baseIntervalMs, retryMs),
      message: result.message,
    }
  }

  return {
    action: "retry",
    nextDelayMs: Math.min(15000, baseIntervalMs * 2),
    message: result.message,
  }
}

export function getRepeatStatusCopy(status: LiveRepeatRequest["status"]): {
  tone: "warning" | "processing" | "ready"
  label: string
  participantDetail: string
} {
  switch (status) {
    case "pending":
      return {
        tone: "warning",
        label: "Menunggu host",
        participantDetail: "Permintaan sudah masuk ke antrean host.",
      }
    case "acknowledged":
      return {
        tone: "processing",
        label: "Ditanggapi host",
        participantDetail: "Host telah melihat permintaan Anda dan sedang mengulang penjelasan.",
      }
    case "closed":
      return {
        tone: "ready",
        label: "Selesai",
        participantDetail: "Permintaan Minta Ulang telah ditandai selesai oleh host.",
      }
  }
}
