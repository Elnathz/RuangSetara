import { randomBytes } from "node:crypto"

export type LearningContextId =
  | "general"
  | "ipa_wujud"
  | "math_bangun_datar"
  | "pti_basic"

export const ALLOWED_CONTEXT_IDS: ReadonlySet<LearningContextId> = new Set([
  "general",
  "ipa_wujud",
  "math_bangun_datar",
  "pti_basic",
])

export interface CreateMeetingInput {
  title: string
  description: string | null
  scheduled_at: string | null
  planned_minutes: number | null
  context_id: LearningContextId
}

export interface PatchMeetingInput {
  title?: string
  description?: string | null
  scheduled_at?: string | null
  planned_minutes?: number | null
  context_id?: LearningContextId
}

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; message: string }

// Unambiguous Base32 alphabet (omits 0, 1, I, O) per TDD §7.1 (8 characters).
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
const CODE_PATTERN = /^[A-Z0-9]{6,12}$/
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

const ALLOWED_PATCH_KEYS = new Set([
  "title",
  "description",
  "scheduled_at",
  "planned_minutes",
  "context_id",
])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function generateMeetingCode(length = 8): string {
  const bytes = randomBytes(length)
  let out = ""
  for (let i = 0; i < length; i++) {
    out += CODE_ALPHABET[bytes[i]! % CODE_ALPHABET.length]
  }
  return out
}

export function normalizeMeetingCode(raw: string): string {
  return raw.trim().toUpperCase()
}

export function isValidMeetingCode(code: string): boolean {
  return CODE_PATTERN.test(code)
}

export function isValidUuid(value: string): boolean {
  return UUID_PATTERN.test(value)
}

function parseOptionalIsoDate(
  raw: unknown
): { ok: true; value: string | null } | { ok: false; message: string } {
  if (raw === undefined || raw === null || raw === "") {
    return { ok: true, value: null }
  }
  if (typeof raw !== "string") {
    return { ok: false, message: "Format waktu jadwal tidak valid." }
  }
  const timestamp = Date.parse(raw)
  if (Number.isNaN(timestamp)) {
    return { ok: false, message: "Format waktu jadwal harus berupa ISO 8601 yang valid." }
  }
  return { ok: true, value: new Date(timestamp).toISOString() }
}

function parseOptionalPlannedMinutes(
  raw: unknown
): { ok: true; value: number | null } | { ok: false; message: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, value: null }
  }
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 5 || raw > 240) {
    return {
      ok: false,
      message: "Estimasi durasi harus berupa bilangan bulat antara 5 hingga 240 menit.",
    }
  }
  return { ok: true, value: raw }
}

export function validateCreateMeetingInput(
  raw: unknown
): ValidationResult<CreateMeetingInput> {
  if (!isPlainObject(raw)) {
    return { ok: false, message: "Format permintaan pembuatan pertemuan tidak valid." }
  }

  const title = typeof raw.title === "string" ? raw.title.trim() : ""
  if (title.length < 1 || title.length > 120) {
    return {
      ok: false,
      message: "Judul pertemuan wajib diisi (1 hingga 120 karakter).",
    }
  }

  let description: string | null = null
  if (raw.description !== undefined && raw.description !== null) {
    if (typeof raw.description !== "string") {
      return { ok: false, message: "Deskripsi pertemuan harus berupa teks." }
    }
    const trimmed = raw.description.trim()
    if (trimmed.length > 500) {
      return { ok: false, message: "Deskripsi pertemuan maksimal 500 karakter." }
    }
    description = trimmed.length > 0 ? trimmed : null
  }

  const scheduled = parseOptionalIsoDate(raw.scheduled_at)
  if (!scheduled.ok) return scheduled

  const minutes = parseOptionalPlannedMinutes(raw.planned_minutes)
  if (!minutes.ok) return minutes

  let contextId: LearningContextId = "general"
  if (raw.context_id !== undefined && raw.context_id !== null && raw.context_id !== "") {
    if (
      typeof raw.context_id !== "string" ||
      !ALLOWED_CONTEXT_IDS.has(raw.context_id as LearningContextId)
    ) {
      return {
        ok: false,
        message:
          "Konteks belajar tidak valid. Pilih general, ipa_wujud, math_bangun_datar, atau pti_basic.",
      }
    }
    contextId = raw.context_id as LearningContextId
  }

  return {
    ok: true,
    data: {
      title,
      description,
      scheduled_at: scheduled.value,
      planned_minutes: minutes.value,
      context_id: contextId,
    },
  }
}

export function validatePatchMeetingInput(
  raw: unknown
): ValidationResult<PatchMeetingInput> {
  if (!isPlainObject(raw)) {
    return { ok: false, message: "Format pembaruan pertemuan tidak valid." }
  }

  const keys = Object.keys(raw)
  if (keys.length === 0) {
    return { ok: false, message: "Tidak ada perubahan pertemuan yang dikirim." }
  }

  for (const key of keys) {
    if (!ALLOWED_PATCH_KEYS.has(key)) {
      return {
        ok: false,
        message: `Field '${key}' tidak diizinkan untuk diubah melalui endpoint ini.`,
      }
    }
  }

  const patch: PatchMeetingInput = {}

  if ("title" in raw) {
    if (typeof raw.title !== "string") {
      return { ok: false, message: "Judul pertemuan harus berupa teks." }
    }
    const trimmed = raw.title.trim()
    if (trimmed.length < 1 || trimmed.length > 120) {
      return { ok: false, message: "Judul pertemuan wajib 1 hingga 120 karakter." }
    }
    patch.title = trimmed
  }

  if ("description" in raw) {
    if (raw.description === null) {
      patch.description = null
    } else if (typeof raw.description === "string") {
      const trimmed = raw.description.trim()
      if (trimmed.length > 500) {
        return { ok: false, message: "Deskripsi pertemuan maksimal 500 karakter." }
      }
      patch.description = trimmed.length > 0 ? trimmed : null
    } else {
      return { ok: false, message: "Deskripsi pertemuan harus berupa teks atau null." }
    }
  }

  if ("scheduled_at" in raw) {
    const scheduled = parseOptionalIsoDate(raw.scheduled_at)
    if (!scheduled.ok) return scheduled
    patch.scheduled_at = scheduled.value
  }

  if ("planned_minutes" in raw) {
    const minutes = parseOptionalPlannedMinutes(raw.planned_minutes)
    if (!minutes.ok) return minutes
    patch.planned_minutes = minutes.value
  }

  if ("context_id" in raw) {
    if (
      typeof raw.context_id !== "string" ||
      !ALLOWED_CONTEXT_IDS.has(raw.context_id as LearningContextId)
    ) {
      return {
        ok: false,
        message:
          "Konteks belajar tidak valid. Pilih general, ipa_wujud, math_bangun_datar, atau pti_basic.",
      }
    }
    patch.context_id = raw.context_id as LearningContextId
  }

  return { ok: true, data: patch }
}
