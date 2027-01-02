/**
 * MEETINGS & DASHBOARD STUDIO CLIENT API (WBS S2-06)
 *
 * Konsumen resmi untuk 9 endpoint S2-02 (/api/v1/meetings/*)
 * serta daftar aset Studio S2-05 (/api/v1/studio/assets) untuk Beranda.
 */

import { apiRequest, type ApiResult } from "../api/client"
import {
  readLearningContext,
  type LearningContextId,
  type LiveRole,
  type LiveTranslationStatus,
} from "./contracts"

export type ServerMeetingStatus =
  | "scheduled"
  | "active"
  | "ended"
  | "cancelled"

export interface ServerMeeting {
  id: string
  code: string
  join_url: string
  title: string
  description: string | null
  context_id: LearningContextId
  scheduled_at: string | null
  planned_minutes: number | null
  status: ServerMeetingStatus
  role: LiveRole
  started_at?: string | null
  ended_at?: string | null
  created_at: string
  updated_at?: string
}

export interface ResolvedServerMeeting {
  id: string
  code: string
  title: string
  context_id: LearningContextId
  scheduled_at: string | null
  planned_minutes: number | null
  status: ServerMeetingStatus
  role: LiveRole
  participant_count: number
  max_participants: number
}

export interface StartMeetingResponse {
  id: string
  status: ServerMeetingStatus
  room_epoch: number
  context_id: LearningContextId
  started_at: string
}

export interface JoinMeetingResponse {
  meeting_id: string
  status: "active"
  context_id: LearningContextId
  room_epoch: number
  livekit_url: string
  token: string
  identity: string
  role: LiveRole
  expires_in_s: number
}

export interface StoredMeetingJoinTicket extends JoinMeetingResponse {
  code: string
  title: string
  issued_at_ms: number
}

export interface CreateServerMeetingPayload {
  title: string
  description?: string | null
  scheduled_at?: string | null
  planned_minutes?: number | null
  context_id: LearningContextId
}

export interface PatchServerMeetingPayload {
  title?: string
  description?: string | null
  scheduled_at?: string | null
  planned_minutes?: number | null
  context_id?: LearningContextId
}

export interface DashboardStudioAssetItem {
  asset_id: string
  title: string
  topic: string | null
  description: string | null
  context_id: string
  source_format: string
  bytes: number
  duration_ms: number | null
  status: string
  can_retry: boolean
  created_at: string
  updated_at: string
}

export type ServerRepeatStatus = "pending" | "acknowledged" | "closed"

export interface ServerRepeatItem {
  request_id: string
  requester_id: string
  requester_name: string
  segment_id: string | null
  context_text: string | null
  speaker_name: string | null
  status: ServerRepeatStatus
  created_at: string
  acknowledged_at: string | null
  closed_at: string | null
}

export interface CreateRepeatRequestPayload {
  request_id?: string | null
  last_seen_segment_id?: string | null
}

export interface CreateRepeatRequestResponse extends ServerRepeatItem {
  deduped: boolean
}

export interface ServerSnapshotParticipant {
  id: string
  display_name: string
  role: LiveRole
}

export interface ServerSnapshotSegment {
  segment_id: string
  seq: number
  text_id: string
  spoken_end_at: string
  speaker_id: string
  speaker_epoch: number
  mode: "signing" | "text_only" | null
  animation_plan?: unknown
}

export interface ServerMeetingSnapshot {
  room_id: string
  context_id: LearningContextId
  bot_identity: string | null
  server_now: string
  room_epoch: number
  speaker_epoch: number
  last_seq: number | null
  active_speaker_id: string | null
  status: LiveTranslationStatus
  reason: string | null
  participants: ServerSnapshotParticipant[]
  raised_hands?: ServerHandRaiseEntry[]
  recent_segments: ServerSnapshotSegment[]
  repeat: {
    my_pending: ServerRepeatItem | null
    host_queue: ServerRepeatItem[]
  }
}

export interface ServerHandRaiseEntry {
  user_id: string
  display_name: string
  raised: boolean
  updated_at: string
}

export interface SetHandRaiseResponse {
  meeting_id: string
  user_id: string
  display_name: string
  raised: boolean
  updated_at: string
  raised_hands: ServerHandRaiseEntry[]
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const TICKET_STORAGE_PREFIX = "ruangsetara.join_ticket."
export const JOIN_TICKET_EXPIRY_BUFFER_SECONDS = 15
export const JOIN_TICKET_MAX_REUSE_SECONDS = 45

export function isJoinTicketExpired(
  ticket: Partial<Pick<StoredMeetingJoinTicket, "issued_at_ms" | "expires_in_s">>,
  nowMs = Date.now()
): boolean {
  if (
    typeof ticket.issued_at_ms !== "number" ||
    !Number.isFinite(ticket.issued_at_ms) ||
    ticket.issued_at_ms <= 0
  ) {
    return true
  }
  const rawExpiresSec =
    typeof ticket.expires_in_s === "number" &&
    Number.isFinite(ticket.expires_in_s) &&
    ticket.expires_in_s > 0
      ? ticket.expires_in_s
      : JOIN_TICKET_MAX_REUSE_SECONDS + JOIN_TICKET_EXPIRY_BUFFER_SECONDS
  const safeWindowSec = Math.min(
    JOIN_TICKET_MAX_REUSE_SECONDS,
    Math.max(0, rawExpiresSec - JOIN_TICKET_EXPIRY_BUFFER_SECONDS)
  )
  return nowMs >= ticket.issued_at_ms + safeWindowSec * 1000
}

export function isUuidString(value: string): boolean {
  return UUID_PATTERN.test(value.trim())
}

export function normalizeLearningContextId(value: unknown): LearningContextId {
  return readLearningContext(value)
}

export function mapServerMeetingStatusLabel(status: ServerMeetingStatus): string {
  switch (status) {
    case "active":
      return "Berlangsung"
    case "scheduled":
      return "Dijadwalkan"
    case "ended":
      return "Selesai"
    case "cancelled":
      return "Dibatalkan"
    default:
      return "Dijadwalkan"
  }
}

export function isUpcomingMeetingStatus(status: ServerMeetingStatus): boolean {
  return status === "scheduled" || status === "active"
}

export function formatMeetingScheduleLabel(
  scheduledAt: string | null,
  plannedMinutes: number | null,
  createdAt?: string
): string {
  const targetIso = scheduledAt ?? createdAt ?? null
  let datePart = "Jadwal fleksibel"
  if (targetIso) {
    const parsed = new Date(targetIso)
    if (!Number.isNaN(parsed.getTime())) {
      try {
        datePart = new Intl.DateTimeFormat("id-ID", {
          day: "2-digit",
          month: "short",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }).format(parsed)
      } catch {
        datePart = parsed.toISOString().slice(0, 16).replace("T", " ")
      }
    }
  }
  if (typeof plannedMinutes === "number" && plannedMinutes > 0) {
    return `${datePart} · ${plannedMinutes} menit`
  }
  return datePart
}

export function combineDateAndTimeToIso(
  dateStr: string,
  timeStr: string
): string | null {
  const d = dateStr.trim()
  const t = timeStr.trim()
  if (!d && !t) return null
  if (!d) return null
  const combined = new Date(`${d}T${t || "09:00"}:00`)
  if (Number.isNaN(combined.getTime())) return null
  return combined.toISOString()
}

export function splitIsoToLocalDateAndTime(iso: string | null): {
  date: string
  time: string
} {
  if (!iso) return { date: "", time: "" }
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return { date: "", time: "" }
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, "0")
  const dd = String(d.getDate()).padStart(2, "0")
  const hh = String(d.getHours()).padStart(2, "0")
  const min = String(d.getMinutes()).padStart(2, "0")
  return {
    date: `${yyyy}-${mm}-${dd}`,
    time: `${hh}:${min}`,
  }
}

export function parsePlannedMinutesInput(
  raw: string
): { ok: true; value: number | null } | { ok: false; message: string } {
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, value: null }
  if (!/^\d+$/.test(trimmed)) {
    return {
      ok: false,
      message: "Estimasi durasi harus berupa angka bulat dalam menit (5 sampai 240).",
    }
  }
  const num = Number.parseInt(trimmed, 10)
  if (!Number.isInteger(num) || num < 5 || num > 240) {
    return {
      ok: false,
      message: "Estimasi durasi harus antara 5 hingga 240 menit.",
    }
  }
  return { ok: true, value: num }
}

export async function listMeetings(
  fetchImpl?: typeof fetch
): Promise<ApiResult<ServerMeeting[]>> {
  const res = await apiRequest<{ meetings: ServerMeeting[] }>(
    "/api/v1/meetings",
    { method: "GET", fetchImpl }
  )
  if (!res.ok) return res
  const normalized = (res.data.meetings ?? []).map((item) => ({
    ...item,
    context_id: normalizeLearningContextId(item.context_id),
  }))
  return { ...res, data: normalized }
}

export async function createMeeting(
  payload: CreateServerMeetingPayload,
  fetchImpl?: typeof fetch
): Promise<ApiResult<ServerMeeting>> {
  const res = await apiRequest<ServerMeeting>("/api/v1/meetings", {
    method: "POST",
    body: {
      title: payload.title.trim(),
      description: payload.description?.trim() ? payload.description.trim() : null,
      scheduled_at: payload.scheduled_at ?? null,
      planned_minutes: payload.planned_minutes ?? null,
      context_id: payload.context_id,
    },
    fetchImpl,
  })
  if (!res.ok) return res
  return {
    ...res,
    data: {
      ...res.data,
      context_id: normalizeLearningContextId(res.data.context_id),
    },
  }
}

export async function updateMeeting(
  id: string,
  payload: PatchServerMeetingPayload,
  fetchImpl?: typeof fetch
): Promise<ApiResult<ServerMeeting>> {
  const res = await apiRequest<ServerMeeting>(
    `/api/v1/meetings/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body: payload,
      fetchImpl,
    }
  )
  if (!res.ok) return res
  return {
    ...res,
    data: {
      ...res.data,
      context_id: normalizeLearningContextId(res.data.context_id),
    },
  }
}

export async function cancelMeeting(
  id: string,
  fetchImpl?: typeof fetch
): Promise<ApiResult<{ id: string; status: string }>> {
  return apiRequest<{ id: string; status: string }>(
    `/api/v1/meetings/${encodeURIComponent(id)}/cancel`,
    { method: "POST", fetchImpl }
  )
}

export async function hideMeetingHistory(
  id: string,
  fetchImpl?: typeof fetch
): Promise<ApiResult<void>> {
  return apiRequest<void>(
    `/api/v1/meetings/${encodeURIComponent(id)}/history`,
    { method: "DELETE", fetchImpl }
  )
}

export async function resolveMeetingByCode(
  code: string,
  fetchImpl?: typeof fetch
): Promise<ApiResult<ResolvedServerMeeting>> {
  const res = await apiRequest<ResolvedServerMeeting>(
    `/api/v1/meetings/code/${encodeURIComponent(code.trim().toUpperCase())}`,
    { method: "GET", fetchImpl }
  )
  if (!res.ok) return res
  return {
    ...res,
    data: {
      ...res.data,
      context_id: normalizeLearningContextId(res.data.context_id),
    },
  }
}

export async function startMeeting(
  id: string,
  fetchImpl?: typeof fetch
): Promise<ApiResult<StartMeetingResponse>> {
  return apiRequest<StartMeetingResponse>(
    `/api/v1/meetings/${encodeURIComponent(id)}/start`,
    { method: "POST", fetchImpl }
  )
}

export async function joinMeeting(
  id: string,
  options?: typeof fetch | { signal?: AbortSignal; fetchImpl?: typeof fetch }
): Promise<ApiResult<JoinMeetingResponse>> {
  const fetchImpl = typeof options === "function" ? options : options?.fetchImpl
  const signal = typeof options === "function" ? undefined : options?.signal
  const res = await apiRequest<JoinMeetingResponse>(
    `/api/v1/meetings/${encodeURIComponent(id)}/join`,
    { method: "POST", signal, fetchImpl }
  )
  if (!res.ok) return res
  return {
    ...res,
    data: {
      ...res.data,
      context_id: normalizeLearningContextId(res.data.context_id),
    },
  }
}

export async function leaveMeeting(
  id: string,
  fetchImpl?: typeof fetch
): Promise<ApiResult<void>> {
  return apiRequest<void>(
    `/api/v1/meetings/${encodeURIComponent(id)}/leave`,
    { method: "POST", fetchImpl }
  )
}

export async function endMeeting(
  id: string,
  fetchImpl?: typeof fetch
): Promise<ApiResult<{ id: string; status: string; ended_at: string }>> {
  return apiRequest<{ id: string; status: string; ended_at: string }>(
    `/api/v1/meetings/${encodeURIComponent(id)}/end`,
    { method: "POST", fetchImpl }
  )
}

export interface SetActiveSpeakerResponse {
  meeting_id: string
  room_epoch: number
  active_speaker_id: string | null
  speaker_epoch: number
  accepted: boolean
  status: string
  reason: string | null
}

const VALID_LIVE_STATUS_SET = new Set<LiveTranslationStatus>([
  "idle",
  "listening",
  "translating",
  "signing",
  "text_only",
  "disrupted",
])

export function normalizeServerLiveStatus(
  rawStatus: unknown,
  activeSpeakerId: string | null
): LiveTranslationStatus {
  if (
    typeof rawStatus === "string" &&
    VALID_LIVE_STATUS_SET.has(rawStatus as LiveTranslationStatus)
  ) {
    return rawStatus as LiveTranslationStatus
  }
  if (rawStatus === "ready") {
    return activeSpeakerId ? "listening" : "idle"
  }
  return "disrupted"
}

export async function getMeetingSnapshot(
  id: string,
  options?: { signal?: AbortSignal; fetchImpl?: typeof fetch }
): Promise<ApiResult<ServerMeetingSnapshot>> {
  const res = await apiRequest<ServerMeetingSnapshot>(
    `/api/v1/meetings/${encodeURIComponent(id)}/snapshot`,
    {
      method: "GET",
      signal: options?.signal,
      fetchImpl: options?.fetchImpl,
    }
  )
  if (!res.ok) return res
  const activeSpeakerId =
    typeof res.data.active_speaker_id === "string" &&
    res.data.active_speaker_id.trim().length > 0
      ? res.data.active_speaker_id.trim()
      : null
  return {
    ...res,
    data: {
      ...res.data,
      active_speaker_id: activeSpeakerId,
      status: normalizeServerLiveStatus(res.data.status, activeSpeakerId),
      context_id: normalizeLearningContextId(res.data.context_id),
      participants: Array.isArray(res.data.participants)
        ? res.data.participants
        : [],
      raised_hands: Array.isArray(res.data.raised_hands)
        ? res.data.raised_hands
        : undefined,
      recent_segments: Array.isArray(res.data.recent_segments)
        ? res.data.recent_segments
        : [],
      repeat: {
        my_pending: res.data.repeat?.my_pending ?? null,
        host_queue: Array.isArray(res.data.repeat?.host_queue)
          ? res.data.repeat.host_queue
          : [],
      },
    },
  }
}

export async function createRepeatRequest(
  id: string,
  payload: CreateRepeatRequestPayload,
  options?: { fetchImpl?: typeof fetch }
): Promise<ApiResult<CreateRepeatRequestResponse>> {
  const body: Record<string, string | null> = {}
  const headers: Record<string, string> = {}

  if (payload.request_id && isUuidString(payload.request_id)) {
    const cleanReqId = payload.request_id.trim().toLowerCase()
    body.request_id = cleanReqId
    headers["Idempotency-Key"] = cleanReqId
  }

  if (
    payload.last_seen_segment_id &&
    isUuidString(payload.last_seen_segment_id)
  ) {
    body.last_seen_segment_id = payload.last_seen_segment_id.trim().toLowerCase()
  } else {
    body.last_seen_segment_id = null
  }

  return apiRequest<CreateRepeatRequestResponse>(
    `/api/v1/meetings/${encodeURIComponent(id)}/repeat`,
    {
      method: "POST",
      body,
      headers,
      fetchImpl: options?.fetchImpl,
    }
  )
}

export async function acknowledgeRepeatRequest(
  meetingId: string,
  requestId: string,
  options?: { fetchImpl?: typeof fetch }
): Promise<ApiResult<ServerRepeatItem>> {
  return apiRequest<ServerRepeatItem>(
    `/api/v1/meetings/${encodeURIComponent(meetingId)}/repeat/${encodeURIComponent(requestId)}/ack`,
    {
      method: "POST",
      fetchImpl: options?.fetchImpl,
    }
  )
}

export async function closeRepeatRequest(
  meetingId: string,
  requestId: string,
  options?: { fetchImpl?: typeof fetch }
): Promise<ApiResult<ServerRepeatItem>> {
  return apiRequest<ServerRepeatItem>(
    `/api/v1/meetings/${encodeURIComponent(meetingId)}/repeat/${encodeURIComponent(requestId)}/close`,
    {
      method: "POST",
      fetchImpl: options?.fetchImpl,
    }
  )
}

export async function setMeetingHandRaise(
  meetingId: string,
  raised: boolean,
  options?: { fetchImpl?: typeof fetch }
): Promise<ApiResult<SetHandRaiseResponse>> {
  return apiRequest<SetHandRaiseResponse>(
    `/api/v1/meetings/${encodeURIComponent(meetingId)}/hand`,
    {
      method: "POST",
      body: { raised },
      fetchImpl: options?.fetchImpl,
    }
  )
}

export async function ejectMeetingParticipant(
  meetingId: string,
  targetUserId: string,
  options?: { fetchImpl?: typeof fetch }
): Promise<ApiResult<void>> {
  return apiRequest<void>(
    `/api/v1/meetings/${encodeURIComponent(meetingId)}/eject`,
    {
      method: "POST",
      body: { target_user_id: targetUserId.trim().toLowerCase() },
      fetchImpl: options?.fetchImpl,
    }
  )
}

export async function setMeetingActiveSpeaker(
  meetingId: string,
  speakerId: string | null,
  options?: { fetchImpl?: typeof fetch }
): Promise<ApiResult<SetActiveSpeakerResponse>> {
  const normalized =
    speakerId && speakerId.trim().length > 0
      ? speakerId.trim().toLowerCase()
      : null
  return apiRequest<SetActiveSpeakerResponse>(
    `/api/v1/meetings/${encodeURIComponent(meetingId)}/speaker`,
    {
      method: "POST",
      body: { speaker_id: normalized },
      fetchImpl: options?.fetchImpl,
    }
  )
}

export async function listRecentStudioAssets(
  fetchImpl?: typeof fetch
): Promise<ApiResult<DashboardStudioAssetItem[]>> {
  const res = await apiRequest<{ assets: DashboardStudioAssetItem[] }>(
    "/api/v1/studio/assets",
    { method: "GET", fetchImpl }
  )
  if (!res.ok) return res
  return { ...res, data: res.data.assets ?? [] }
}

export function saveMeetingJoinTicket(ticket: StoredMeetingJoinTicket): void {
  if (typeof window === "undefined") return
  try {
    window.sessionStorage.setItem(
      `${TICKET_STORAGE_PREFIX}${ticket.meeting_id.toLowerCase()}`,
      JSON.stringify(ticket)
    )
  } catch {
    // sessionStorage unavailable
  }
}

export function loadMeetingJoinTicket(
  meetingId: string,
  nowMs = Date.now()
): StoredMeetingJoinTicket | null {
  if (typeof window === "undefined") return null
  const storageKey = `${TICKET_STORAGE_PREFIX}${meetingId.trim().toLowerCase()}`
  try {
    const raw = window.sessionStorage.getItem(storageKey)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredMeetingJoinTicket>
    if (
      !parsed ||
      typeof parsed.meeting_id !== "string" ||
      typeof parsed.token !== "string" ||
      typeof parsed.role !== "string" ||
      isJoinTicketExpired(parsed, nowMs)
    ) {
      window.sessionStorage.removeItem(storageKey)
      return null
    }
    return {
      ...(parsed as StoredMeetingJoinTicket),
      context_id: normalizeLearningContextId(parsed.context_id),
    }
  } catch {
    return null
  }
}

export function clearMeetingJoinTicket(meetingId: string): void {
  if (typeof window === "undefined") return
  try {
    window.sessionStorage.removeItem(
      `${TICKET_STORAGE_PREFIX}${meetingId.trim().toLowerCase()}`
    )
  } catch {
    // ignore
  }
}
