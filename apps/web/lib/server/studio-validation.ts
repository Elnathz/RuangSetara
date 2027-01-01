import { createHmac, timingSafeEqual } from "node:crypto"
import {
  ALLOWED_CONTEXT_IDS,
  type LearningContextId,
} from "./meeting-validation.ts"

export type StudioSourceFormat = "mp4" | "mp3" | "wav"
export type StudioMediaType = "video" | "audio"
export type StudioAssetStatus =
  | "uploading"
  | "queued"
  | "processing"
  | "ready"
  | "failed"
  | "deleting"

export const MAX_STUDIO_UPLOAD_BYTES = 150_000_000
export const MAX_STUDIO_DURATION_MS = 600_000
export const DEFAULT_MEDIA_BUDGET_BYTES = 15_000_000_000
// Upload capability token gives a 5-minute window to start PUT /uploads/{asset_id},
// while DB reservation reaper TTL is 20 minutes (5m start + 10m transfer + 5m buffer).
export const UPLOAD_TOKEN_TTL_MS = 5 * 60 * 1_000

const ALLOWED_MP4_MAJOR_BRANDS = new Set([
  "isom",
  "iso2",
  "iso3",
  "iso4",
  "iso5",
  "iso6",
  "mp41",
  "mp42",
  "avc1",
  "M4V ",
  "M4A ",
  "dash",
  "msnv",
  "f4v ",
])

const ALLOWED_FORMATS = new Set<StudioSourceFormat>(["mp4", "mp3", "wav"])
const RETRYABLE_STUDIO_ERRORS = new Set([
  "PROVIDER_UNAVAILABLE",
  "WORKER_RESTART",
  "TRANSIENT_FAILURE",
  "INTERNAL_ERROR",
])
const ALLOWED_PATCH_KEYS = new Set(["title", "topic", "description"])

export interface StudioUploadInitInput {
  title: string
  topic: string | null
  description: string | null
  context_id: LearningContextId
  original_name: string
  format: StudioSourceFormat
  media_type: StudioMediaType
  bytes: number
}

export interface StudioAssetPatchInput {
  title?: string
  topic?: string | null
  description?: string | null
}

export type StudioValidationResult<T> =
  | { ok: true; data: T }
  | {
      ok: false
      code: "INVALID_INPUT" | "UPLOAD_TOO_LARGE" | "UNSUPPORTED_MEDIA"
      status: number
      message: string
    }

export class UploadSigningConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "UploadSigningConfigError"
  }
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function sanitizeOriginalFilename(raw: string): string {
  // Strip any directory segments, null bytes, and control characters (TDD §17.1).
  const base = raw.split(/[\\/]/).pop() ?? ""
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, "").trim()
  return cleaned.slice(0, 255)
}

export function computeWorstCaseReservationBytes(bytes: number): number {
  // TDD §18.2: 3x source size + 100 MB temp headroom.
  return bytes * 3 + 100_000_000
}

export function validateStudioUploadInitInput(
  raw: unknown
): StudioValidationResult<StudioUploadInitInput> {
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      status: 400,
      message: "Format permintaan unggahan Studio tidak valid.",
    }
  }

  const title = typeof raw.title === "string" ? raw.title.trim() : ""
  if (title.length < 1 || title.length > 120 || title.includes("\u0000")) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      status: 400,
      message: "Judul materi wajib diisi (1 hingga 120 karakter) tanpa karakter NUL.",
    }
  }

  let topic: string | null = null
  if (raw.topic !== undefined && raw.topic !== null) {
    if (typeof raw.topic !== "string") {
      return {
        ok: false,
        code: "INVALID_INPUT",
        status: 400,
        message: "Topik materi harus berupa teks.",
      }
    }
    const trimmed = raw.topic.trim()
    if (trimmed.length > 100 || trimmed.includes("\u0000")) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        status: 400,
        message: "Topik materi maksimal 100 karakter tanpa karakter NUL.",
      }
    }
    topic = trimmed.length > 0 ? trimmed : null
  }

  let description: string | null = null
  if (raw.description !== undefined && raw.description !== null) {
    if (typeof raw.description !== "string") {
      return {
        ok: false,
        code: "INVALID_INPUT",
        status: 400,
        message: "Deskripsi materi harus berupa teks.",
      }
    }
    const trimmed = raw.description.trim()
    if (trimmed.length > 500 || trimmed.includes("\u0000")) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        status: 400,
        message: "Deskripsi materi maksimal 500 karakter tanpa karakter NUL.",
      }
    }
    description = trimmed.length > 0 ? trimmed : null
  }

  let contextId: LearningContextId = "general"
  if (raw.context_id !== undefined && raw.context_id !== null && raw.context_id !== "") {
    if (
      typeof raw.context_id !== "string" ||
      !ALLOWED_CONTEXT_IDS.has(raw.context_id as LearningContextId)
    ) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        status: 400,
        message:
          "Konteks belajar tidak valid. Pilih general, ipa_wujud, math_bangun_datar, atau pti_basic.",
      }
    }
    contextId = raw.context_id as LearningContextId
  }

  const rawFormat =
    typeof raw.format === "string" ? raw.format.trim().toLowerCase() : ""
  if (!ALLOWED_FORMATS.has(rawFormat as StudioSourceFormat)) {
    return {
      ok: false,
      code: "UNSUPPORTED_MEDIA",
      status: 415,
      message: "Pilih file MP4, MP3, atau WAV.",
    }
  }
  const format = rawFormat as StudioSourceFormat

  if (typeof raw.bytes !== "number" || !Number.isInteger(raw.bytes) || raw.bytes < 1) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      status: 400,
      message: "Ukuran file (bytes) harus berupa bilangan bulat positif.",
    }
  }
  if (raw.bytes > MAX_STUDIO_UPLOAD_BYTES) {
    return {
      ok: false,
      code: "UPLOAD_TOO_LARGE",
      status: 413,
      message: "Ukuran file melebihi batas maksimal 150 MB.",
    }
  }

  const rawName =
    typeof raw.original_name === "string" && raw.original_name.trim().length > 0
      ? sanitizeOriginalFilename(raw.original_name)
      : `materi.${format}`
  const originalName = rawName.length > 0 ? rawName : `materi.${format}`

  return {
    ok: true,
    data: {
      title,
      topic,
      description,
      context_id: contextId,
      original_name: originalName,
      format,
      media_type: format === "mp4" ? "video" : "audio",
      bytes: raw.bytes,
    },
  }
}

export function validateStudioAssetPatchInput(
  raw: unknown
): StudioValidationResult<StudioAssetPatchInput> {
  if (!isPlainObject(raw)) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      status: 400,
      message: "Format pembaruan materi tidak valid.",
    }
  }

  const keys = Object.keys(raw)
  if (keys.length === 0) {
    return {
      ok: false,
      code: "INVALID_INPUT",
      status: 400,
      message: "Tidak ada perubahan materi yang dikirim.",
    }
  }

  for (const key of keys) {
    if (!ALLOWED_PATCH_KEYS.has(key)) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        status: 400,
        message: `Field '${key}' tidak diizinkan untuk diubah.`,
      }
    }
  }

  const patch: StudioAssetPatchInput = {}

  if ("title" in raw) {
    if (typeof raw.title !== "string") {
      return {
        ok: false,
        code: "INVALID_INPUT",
        status: 400,
        message: "Judul materi harus berupa teks.",
      }
    }
    const trimmed = raw.title.trim()
    if (trimmed.length < 1 || trimmed.length > 120 || trimmed.includes("\u0000")) {
      return {
        ok: false,
        code: "INVALID_INPUT",
        status: 400,
        message: "Judul materi wajib 1 hingga 120 karakter tanpa karakter NUL.",
      }
    }
    patch.title = trimmed
  }

  if ("topic" in raw) {
    if (raw.topic === null) {
      patch.topic = null
    } else if (typeof raw.topic === "string") {
      const trimmed = raw.topic.trim()
      if (trimmed.length > 100 || trimmed.includes("\u0000")) {
        return {
          ok: false,
          code: "INVALID_INPUT",
          status: 400,
          message: "Topik materi maksimal 100 karakter tanpa karakter NUL.",
        }
      }
      patch.topic = trimmed.length > 0 ? trimmed : null
    } else {
      return {
        ok: false,
        code: "INVALID_INPUT",
        status: 400,
        message: "Topik materi harus berupa teks atau null.",
      }
    }
  }

  if ("description" in raw) {
    if (raw.description === null) {
      patch.description = null
    } else if (typeof raw.description === "string") {
      const trimmed = raw.description.trim()
      if (trimmed.length > 500 || trimmed.includes("\u0000")) {
        return {
          ok: false,
          code: "INVALID_INPUT",
          status: 400,
          message: "Deskripsi materi maksimal 500 karakter tanpa karakter NUL.",
        }
      }
      patch.description = trimmed.length > 0 ? trimmed : null
    } else {
      return {
        ok: false,
        code: "INVALID_INPUT",
        status: 400,
        message: "Deskripsi materi harus berupa teks atau null.",
      }
    }
  }

  return { ok: true, data: patch }
}

/**
 * Inspect binary magic bytes to verify MP4, WAV, or MP3 headers (TDD §17.1).
 */
export function detectMagicMediaFormat(
  bytes: Uint8Array
): StudioSourceFormat | null {
  if (bytes.length < 4) return null

  // WAV: "RIFF" at 0..4 and "WAVE" at 8..12
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x41 &&
    bytes[10] === 0x56 &&
    bytes[11] === 0x45
  ) {
    return "wav"
  }

  // MP4 / ISO BMFF: valid ftyp box size (>= 16, <= 65536), "ftyp" at 4..8, and allowlisted MP4 major brand at 8..12
  if (
    bytes.length >= 12 &&
    bytes[4] === 0x66 &&
    bytes[5] === 0x74 &&
    bytes[6] === 0x79 &&
    bytes[7] === 0x70
  ) {
    const boxSize =
      ((bytes[0]! << 24) | (bytes[1]! << 16) | (bytes[2]! << 8) | bytes[3]!) >>> 0
    if (boxSize >= 16 && boxSize <= 65_536) {
      const majorBrand = String.fromCharCode(
        bytes[8]!,
        bytes[9]!,
        bytes[10]!,
        bytes[11]!
      )
      if (ALLOWED_MP4_MAJOR_BRANDS.has(majorBrand)) {
        return "mp4"
      }
    }
  }

  // MP3 with full 10-byte ID3v2 header: "ID3", valid version (2..4, rev != 0xFF), syncsafe size (MSB = 0)
  if (
    bytes.length >= 10 &&
    bytes[0] === 0x49 &&
    bytes[1] === 0x44 &&
    bytes[2] === 0x33 &&
    bytes[3]! >= 2 &&
    bytes[3]! <= 4 &&
    bytes[4]! !== 0xff &&
    (bytes[6]! & 0x80) === 0 &&
    (bytes[7]! & 0x80) === 0 &&
    (bytes[8]! & 0x80) === 0 &&
    (bytes[9]! & 0x80) === 0
  ) {
    return "mp3"
  }

  // MP3 raw MPEG audio frame sync: 11 set bits, valid version, Layer III, non-forbidden bitrate (0xF) & sample rate (0x3)
  if (
    bytes[0] === 0xff &&
    (bytes[1]! & 0xe0) === 0xe0 &&
    (bytes[1]! & 0x18) !== 0x08 &&
    (bytes[1]! & 0x06) === 0x02 &&
    (bytes[2]! & 0xf0) !== 0xf0 &&
    (bytes[2]! & 0x0c) !== 0x0c
  ) {
    return "mp3"
  }

  return null
}

/**
 * studio-v1.md: Fail-closed retry eligibility.
 * Returns true only when status is failed, errorCode is present and transient,
 * source presence is verified by the server/volume service, and the account has
 * no other active job (queued/running/paused).
 */
export function computeCanRetry(params: {
  status: string
  errorCode: string | null
  sourceVerified: boolean
  hasOtherActiveJob: boolean
}): boolean {
  if (params.status !== "failed") return false
  if (!params.sourceVerified) return false
  if (params.hasOtherActiveJob) return false
  const normalizedCode = params.errorCode?.trim() ?? ""
  return normalizedCode.length > 0 && RETRYABLE_STUDIO_ERRORS.has(normalizedCode)
}

export interface UploadCapabilityPayload {
  jti: string
  asset_id: string
  owner_id: string
  format: StudioSourceFormat
  max_bytes: number
  exp_ms: number
}

export function getUploadSigningKey(): string {
  const key = process.env.UPLOAD_SIGNING_KEY?.trim()
  if (!key || key.length < 16) {
    throw new UploadSigningConfigError(
      "UPLOAD_SIGNING_KEY belum dikonfigurasi pada server."
    )
  }
  return key
}

export function signUploadCapabilityToken(
  payload: UploadCapabilityPayload
): string {
  const secret = getUploadSigningKey()
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url")
  const sig = createHmac("sha256", secret).update(encoded).digest("base64url")
  return `${encoded}.${sig}`
}

export function verifyUploadCapabilityToken(
  token: string,
  nowMs = Date.now()
): UploadCapabilityPayload | null {
  const secret = getUploadSigningKey()
  const parts = token.split(".")
  if (parts.length !== 2) return null

  const [encoded, providedSig] = parts
  if (!encoded || !providedSig) return null

  const expectedSig = createHmac("sha256", secret)
    .update(encoded)
    .digest("base64url")

  const a = Buffer.from(providedSig, "utf8")
  const b = Buffer.from(expectedSig, "utf8")
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return null
  }

  try {
    const raw = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as unknown
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      return null
    }
    const parsed = raw as Record<string, unknown>
    if (
      typeof parsed.jti !== "string" ||
      parsed.jti.trim().length === 0 ||
      typeof parsed.asset_id !== "string" ||
      parsed.asset_id.trim().length === 0 ||
      typeof parsed.owner_id !== "string" ||
      parsed.owner_id.trim().length === 0 ||
      typeof parsed.format !== "string" ||
      !ALLOWED_FORMATS.has(parsed.format as StudioSourceFormat) ||
      typeof parsed.max_bytes !== "number" ||
      !Number.isInteger(parsed.max_bytes) ||
      parsed.max_bytes < 1 ||
      parsed.max_bytes > MAX_STUDIO_UPLOAD_BYTES ||
      typeof parsed.exp_ms !== "number" ||
      !Number.isFinite(parsed.exp_ms) ||
      parsed.exp_ms <= nowMs
    ) {
      return null
    }
    return {
      jti: parsed.jti.trim(),
      asset_id: parsed.asset_id.trim(),
      owner_id: parsed.owner_id.trim(),
      format: parsed.format as StudioSourceFormat,
      max_bytes: parsed.max_bytes,
      exp_ms: parsed.exp_ms,
    }
  } catch {
    return null
  }
}
