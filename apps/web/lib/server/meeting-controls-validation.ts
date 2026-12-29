import { isValidUuid } from "./meeting-validation.ts"

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; message: string }

const ALLOWED_EJECT_KEYS = new Set(["target_user_id"])
const ALLOWED_HAND_KEYS = new Set(["raised"])

export function validateEjectInput(
  raw: unknown
): ValidationResult<{ target_user_id: string }> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, message: "Format permintaan pengeluaran peserta tidak valid." }
  }

  const obj = raw as Record<string, unknown>
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_EJECT_KEYS.has(key)) {
      return { ok: false, message: `Field '${key}' tidak diizinkan.` }
    }
  }

  if (typeof obj.target_user_id !== "string") {
    return { ok: false, message: "target_user_id wajib diisi." }
  }

  const targetUserId = obj.target_user_id.trim()
  if (!isValidUuid(targetUserId)) {
    return { ok: false, message: "target_user_id harus berupa UUID yang valid." }
  }

  return { ok: true, data: { target_user_id: targetUserId } }
}

export function validateHandRaiseInput(
  raw: unknown
): ValidationResult<{ raised: boolean }> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, message: "Format permintaan angkat tangan tidak valid." }
  }

  const obj = raw as Record<string, unknown>
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_HAND_KEYS.has(key)) {
      return { ok: false, message: `Field '${key}' tidak diizinkan.` }
    }
  }

  if (typeof obj.raised !== "boolean") {
    return { ok: false, message: "raised harus berupa boolean (true/false)." }
  }

  return { ok: true, data: { raised: obj.raised } }
}

export function parseWebhookEventTimestamp(
  createdAt: bigint | number | string | null | undefined
): string | null {
  if (createdAt === null || createdAt === undefined) return null

  let seconds: number
  if (typeof createdAt === "bigint") {
    seconds = Number(createdAt)
  } else if (typeof createdAt === "number") {
    seconds = createdAt
  } else if (typeof createdAt === "string" && /^\d+$/.test(createdAt.trim())) {
    seconds = Number(createdAt.trim())
  } else {
    return null
  }

  const truncated = Math.trunc(seconds)
  if (!Number.isFinite(seconds) || truncated <= 0 || truncated > 4_102_444_800) {
    return null
  }

  return new Date(truncated * 1_000).toISOString()
}

export async function readTextWithByteLimit(
  request: Request,
  maxBytes: number
): Promise<{ ok: true; text: string } | { ok: false }> {
  if (!request.body) {
    return { ok: true, text: "" }
  }

  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value) continue
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => {})
        return { ok: false }
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }

  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }

  return { ok: true, text: new TextDecoder("utf-8").decode(merged) }
}
