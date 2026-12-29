/**
 * SHARED LOCAL PREVIEW MEETINGS STORE (WBS S2-06 / FR-13)
 *
 * Satu sumber metadata pratinjau lintas halaman (Beranda, Jadwal, Pre-Join, dan
 * Ruang Live) agar judul dan context_id pilihan host tetap konsisten sepanjang
 * alur buat pertemuan -> Pre-Join -> Live Room sebelum backend S2-02/S2-06
 * terhubung. Saat terintegrasi penuh, seluruh halaman akan membaca metadata
 * tepercaya langsung dari server API (/api/v1/meetings/*).
 */

import {
  FIXTURE_MEETINGS,
  type FixtureMeeting,
} from "../fixtures/non-private-samples"
import {
  DEFAULT_LEARNING_CONTEXT,
  LEARNING_CONTEXT_OPTIONS,
  MAX_LIVE_PARTICIPANTS,
  isValidMeetingCode,
  normalizeMeetingCode,
  resolveFixtureMeetingByCode,
  type LearningContextId,
  type ResolvedMeetingPreview,
} from "./contracts"

const STORAGE_KEY = "ruangsetara.s2_06.preview_meetings.v1"
const UPDATE_EVENT = "ruangsetara:preview-meetings-updated"
const RESERVED_CODES = new Set(["RS7K4M2P", "RSWAIT01", "RSFULL10", "RS9N3T8Q"])
const VALID_CONTEXT_IDS = new Set<string>(
  LEARNING_CONTEXT_OPTIONS.map((item) => item.id)
)

const SERVER_SNAPSHOT: FixtureMeeting[] = FIXTURE_MEETINGS

let memoryFallback: FixtureMeeting[] | null = null
let cachedRaw: string | null = null
let cachedMeetings: FixtureMeeting[] = SERVER_SNAPSHOT
let storageSyncDirty = false

export interface CreatePreviewMeetingInput {
  code?: string
  title: string
  contextId: LearningContextId
  scheduleLabel: string
  role?: "Host" | "Peserta"
  status?: "Dijadwalkan" | "Berlangsung"
  participantNote?: string
}

export function isLearningContextId(value: unknown): value is LearningContextId {
  return typeof value === "string" && VALID_CONTEXT_IDS.has(value)
}

function sanitizeStoredMeeting(input: unknown): FixtureMeeting | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return null
  }
  const raw = input as Record<string, unknown>
  if (typeof raw.id !== "string" || !raw.id.trim()) return null
  if (typeof raw.code !== "string") return null
  const code = normalizeMeetingCode(raw.code)
  if (!isValidMeetingCode(code)) return null
  if (typeof raw.title !== "string" || !raw.title.trim()) return null

  const contextId: LearningContextId = isLearningContextId(raw.contextId)
    ? raw.contextId
    : DEFAULT_LEARNING_CONTEXT
  const role: "Host" | "Peserta" =
    raw.role === "Peserta" ? "Peserta" : "Host"
  const status: FixtureMeeting["status"] =
    raw.status === "Berlangsung" || raw.status === "Selesai"
      ? raw.status
      : "Dijadwalkan"
  const statusTone: FixtureMeeting["statusTone"] =
    status === "Berlangsung"
      ? "active"
      : status === "Selesai"
        ? "neutral"
        : "waiting"

  return {
    id: raw.id.trim(),
    code,
    title: raw.title.trim().slice(0, 120),
    contextId,
    scheduleLabel:
      typeof raw.scheduleLabel === "string" && raw.scheduleLabel.trim()
        ? raw.scheduleLabel.trim()
        : "Hari ini",
    role,
    status,
    statusTone,
    participantNote:
      typeof raw.participantNote === "string" && raw.participantNote.trim()
        ? raw.participantNote.trim()
        : "Maks. 10 peserta termasuk host",
  }
}

function parseStoredMeetings(raw: string | null): FixtureMeeting[] {
  if (!raw) return SERVER_SNAPSHOT
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return SERVER_SNAPSHOT
    const valid = parsed
      .map(sanitizeStoredMeeting)
      .filter((item): item is FixtureMeeting => item !== null)
    return valid
  } catch {
    return SERVER_SNAPSHOT
  }
}

function readStorageRaw(): string | null {
  if (typeof window === "undefined") return null
  try {
    return window.localStorage.getItem(STORAGE_KEY)
  } catch {
    return null
  }
}

function writeMeetings(next: FixtureMeeting[]): boolean {
  memoryFallback = next
  cachedMeetings = next

  if (typeof window === "undefined") {
    return true
  }

  let persisted = false
  try {
    const serialized = JSON.stringify(next)
    window.localStorage.setItem(STORAGE_KEY, serialized)
    cachedRaw = serialized
    storageSyncDirty = false
    persisted = true
  } catch {
    // Keep authoritative in-memory state when browser storage quota is full
    // so stale localStorage.getItem() data never overwrites newly created sessions.
    storageSyncDirty = true
  }

  window.dispatchEvent(new Event(UPDATE_EVENT))
  return persisted
}

export function getPreviewMeetingsSnapshot(): FixtureMeeting[] {
  if (typeof window === "undefined") {
    return memoryFallback ?? SERVER_SNAPSHOT
  }
  if (storageSyncDirty && memoryFallback !== null) {
    return memoryFallback
  }
  const raw = readStorageRaw()
  if (raw === null) {
    if (memoryFallback !== null) {
      return memoryFallback
    }
    cachedRaw = null
    cachedMeetings = SERVER_SNAPSHOT
    return cachedMeetings
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw
    cachedMeetings = parseStoredMeetings(raw)
    memoryFallback = cachedMeetings
  }
  return cachedMeetings
}

export function getServerPreviewMeetingsSnapshot(): FixtureMeeting[] {
  return SERVER_SNAPSHOT
}

export function isPreviewStorageDegraded(): boolean {
  return storageSyncDirty
}

export function subscribePreviewMeetings(listener: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {}
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== STORAGE_KEY) {
      return
    }
    // Preserve this tab's authoritative unsaved state if localStorage quota writes failed here.
    if (storageSyncDirty) {
      return
    }
    // Clear memoryFallback when another tab clears localStorage or removes this key.
    if (event.key === null || event.newValue === null) {
      memoryFallback = null
      cachedRaw = null
      cachedMeetings = SERVER_SNAPSHOT
    }
    listener()
  }
  window.addEventListener("storage", onStorage)
  window.addEventListener(UPDATE_EVENT, listener)
  return () => {
    window.removeEventListener("storage", onStorage)
    window.removeEventListener(UPDATE_EVENT, listener)
  }
}

export function generatePreviewMeetingCode(
  existing: ReadonlyArray<Pick<FixtureMeeting, "code">> = getPreviewMeetingsSnapshot()
): string {
  const taken = new Set<string>(RESERVED_CODES)
  for (const item of existing) {
    taken.add(normalizeMeetingCode(item.code))
  }
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  for (let attempt = 0; attempt < 20; attempt += 1) {
    let out = "RS"
    for (let i = 0; i < 6; i += 1) {
      out += alphabet[Math.floor(Math.random() * alphabet.length)]
    }
    if (!taken.has(out)) return out
  }
  return `RS${Date.now().toString(36).slice(-6).toUpperCase()}`
}

export function createPreviewMeeting(
  input: CreatePreviewMeetingInput
): FixtureMeeting {
  const current = getPreviewMeetingsSnapshot()
  const takenCodes = new Set<string>(RESERVED_CODES)
  for (const item of current) {
    takenCodes.add(normalizeMeetingCode(item.code))
  }
  const normalizedCode = input.code ? normalizeMeetingCode(input.code) : ""
  const code =
    normalizedCode &&
    isValidMeetingCode(normalizedCode) &&
    !takenCodes.has(normalizedCode)
      ? normalizedCode
      : generatePreviewMeetingCode(current)

  const status = input.status ?? "Dijadwalkan"
  const role = input.role ?? "Host"
  const created: FixtureMeeting = {
    id: code.toLowerCase(),
    code,
    title: input.title.trim().slice(0, 120),
    contextId: isLearningContextId(input.contextId)
      ? input.contextId
      : DEFAULT_LEARNING_CONTEXT,
    scheduleLabel: input.scheduleLabel.trim() || "Baru dibuat · Hari ini",
    role,
    status,
    statusTone: status === "Berlangsung" ? "active" : "waiting",
    participantNote:
      input.participantNote?.trim() || "Batas sesi: maks. 10 peserta termasuk host",
  }

  const deduped = current.filter(
    (item) => normalizeMeetingCode(item.code) !== code
  )
  writeMeetings([created, ...deduped])
  return created
}

export function removePreviewMeeting(id: string): void {
  const current = getPreviewMeetingsSnapshot()
  writeMeetings(current.filter((item) => item.id !== id))
}

export function markPreviewMeetingEnded(codeOrId: string): void {
  const trimmed = codeOrId.trim()
  if (!trimmed) return
  const normalized = normalizeMeetingCode(trimmed)
  const lower = trimmed.toLowerCase()
  const current = getPreviewMeetingsSnapshot()
  let changed = false
  const next = current.map((item) => {
    if (
      normalizeMeetingCode(item.code) === normalized ||
      item.id.toLowerCase() === lower
    ) {
      if (item.status === "Selesai") return item
      changed = true
      return {
        ...item,
        status: "Selesai" as const,
        statusTone: "neutral" as const,
        participantNote: "Tautan sesi berakhir tidak dapat dimasuki ulang",
      }
    }
    return item
  })
  if (changed) {
    writeMeetings(next)
  }
}

function toResolvedPreview(meeting: FixtureMeeting): ResolvedMeetingPreview {
  const code = normalizeMeetingCode(meeting.code)

  // Preserve deterministic QA states for reserved edge-case fixture codes
  if (code === "RSWAIT01" || code === "RSFULL10" || code === "RS9N3T8Q") {
    return resolveFixtureMeetingByCode(code)
  }

  const availability = meeting.status === "Selesai" ? "ended" : "active"
  return {
    meetingId: meeting.id || code.toLowerCase(),
    code,
    title: meeting.title,
    contextId: meeting.contextId,
    scheduleLabel: meeting.scheduleLabel,
    hostName:
      meeting.role === "Host" ? "Anda (Host)" : "Pengajar Contoh",
    participantCount: code === "RS7K4M2P" ? 6 : 1,
    maxParticipants: MAX_LIVE_PARTICIPANTS,
    availability,
    defaultRole: meeting.role === "Host" ? "host" : "participant",
  }
}

/**
 * Resolve meeting preview metadata from the single shared preview store first
 * (matching by normalized meeting code or meeting id), falling back to static
 * edge-case fixtures for reserved/unknown codes.
 */
export function resolvePreviewMeeting(
  rawCodeOrId: string,
  meetings: ReadonlyArray<FixtureMeeting> = getPreviewMeetingsSnapshot()
): ResolvedMeetingPreview {
  const trimmed = rawCodeOrId.trim()
  const normalized = normalizeMeetingCode(trimmed)
  const lower = trimmed.toLowerCase()

  if (normalized === "RSWAIT01" || normalized === "RSFULL10" || normalized === "RS9N3T8Q") {
    return resolveFixtureMeetingByCode(normalized)
  }

  const matched = meetings.find(
    (item) =>
      normalizeMeetingCode(item.code) === normalized ||
      item.id.toLowerCase() === lower
  )

  if (matched) {
    return toResolvedPreview(matched)
  }

  return resolveFixtureMeetingByCode(rawCodeOrId)
}

export function resetPreviewMeetingsStoreForTests(): void {
  memoryFallback = null
  cachedRaw = null
  cachedMeetings = SERVER_SNAPSHOT
  storageSyncDirty = false
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(STORAGE_KEY)
    } catch {
      // ignore
    }
  }
}
