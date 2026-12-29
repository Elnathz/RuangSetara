/**
 * MEETINGS & DASHBOARD STUDIO CLIENT API (WBS S2-06)
 *
 * Konsumen resmi untuk 9 endpoint S2-02 (/api/v1/meetings/*)
 * serta daftar aset Studio S2-05 (/api/v1/studio/assets) untuk Beranda.
 */

import { apiRequest, type ApiResult } from "../api/client"
import {
  DEFAULT_LEARNING_CONTEXT,
  LEARNING_CONTEXT_OPTIONS,
  type LearningContextId,
  type LiveRole,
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

const VALID_CONTEXT_SET = new Set<string>(
  LEARNING_CONTEXT_OPTIONS.map((item) => item.id)
)
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const TICKET_STORAGE_PREFIX = "ruangsetara.join_ticket."

export function isUuidString(value: string): boolean {
  return UUID_PATTERN.test(value.trim())
}

export function normalizeLearningContextId(value: unknown): LearningContextId {
  return typeof value === "string" && VALID_CONTEXT_SET.has(value)
    ? (value as LearningContextId)
    : DEFAULT_LEARNING_CONTEXT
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
  fetchImpl?: typeof fetch
): Promise<ApiResult<JoinMeetingResponse>> {
  const res = await apiRequest<JoinMeetingResponse>(
    `/api/v1/meetings/${encodeURIComponent(id)}/join`,
    { method: "POST", fetchImpl }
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
  meetingId: string
): StoredMeetingJoinTicket | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.sessionStorage.getItem(
      `${TICKET_STORAGE_PREFIX}${meetingId.trim().toLowerCase()}`
    )
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoredMeetingJoinTicket>
    if (
      !parsed ||
      typeof parsed.meeting_id !== "string" ||
      typeof parsed.token !== "string" ||
      typeof parsed.role !== "string"
    ) {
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
