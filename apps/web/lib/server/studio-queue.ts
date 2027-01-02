import { randomUUID } from "node:crypto"
import { isAbsolute, posix } from "node:path"
import type { ApiErrorCode } from "./api-response.ts"

export interface StudioManifestCue {
  clip_id: string
  t_start_ms: number
  t_end_ms: number
  transition_ms: number
}

export interface StudioManifestSegment {
  segment_id: string
  start_ms: number
  end_ms: number
  text_id: string
  mode: "supported" | "partial" | "text_only" | "unrecognized"
  cues: StudioManifestCue[]
}

export interface StudioManifestPayload {
  schema_version: 1
  asset_id: string
  context_id: string
  result_version: number
  engine_version: string
  glossary_version: string
  library_version: string
  rig_version: string
  duration_ms: number
  segments: StudioManifestSegment[]
}

export interface StudioResultRow {
  id: string
  asset_id: string
  version: number
  engine_version: string
  glossary_version: string
  library_version: string
  rig_version: string
  duration_ms: number
}

export interface StudioSegmentRow {
  id: string
  seq: number
  start_ms: number
  end_ms: number
  text_id: string
  mode: string
  timeline_json: unknown
}

const SAFE_IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9._:-]{1,128}$/
const POSITIVE_INT_RE = /^[1-9]\d{0,8}$/

export function parseRetryIdempotencyKey(
  rawHeader: string | null | undefined
): { ok: true; key: string } | { ok: false; message: string } {
  if (rawHeader === null || rawHeader === undefined || rawHeader.trim() === "") {
    return { ok: true, key: `retry-${randomUUID()}` }
  }
  const trimmed = rawHeader.trim()
  if (!SAFE_IDEMPOTENCY_KEY_RE.test(trimmed)) {
    return {
      ok: false,
      message: "Header Idempotency-Key harus 1-128 karakter alfanumerik, titik, garis bawah, titik dua, atau strip.",
    }
  }
  return { ok: true, key: trimmed }
}

export function parseManifestVersionParam(
  rawVersion: string | null | undefined
): { ok: true; version: number | null } | { ok: false; message: string } {
  if (rawVersion === null || rawVersion === undefined || rawVersion.trim() === "") {
    return { ok: true, version: null }
  }
  const trimmed = rawVersion.trim()
  if (!POSITIVE_INT_RE.test(trimmed)) {
    return {
      ok: false,
      message: "Parameter version harus berupa bilangan bulat positif.",
    }
  }
  return { ok: true, version: Number.parseInt(trimmed, 10) }
}

function normalizeCues(raw: unknown): StudioManifestCue[] {
  if (!Array.isArray(raw)) return []
  const cues: StudioManifestCue[] = []
  for (const item of raw) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const clipId = typeof rec.clip_id === "string" ? rec.clip_id.trim() : ""
    const tStart = typeof rec.t_start_ms === "number" ? Math.trunc(rec.t_start_ms) : NaN
    const tEnd = typeof rec.t_end_ms === "number" ? Math.trunc(rec.t_end_ms) : NaN
    const transition =
      typeof rec.transition_ms === "number" && Number.isFinite(rec.transition_ms)
        ? Math.max(0, Math.trunc(rec.transition_ms))
        : 0
    if (!clipId || !Number.isFinite(tStart) || !Number.isFinite(tEnd) || tStart < 0 || tEnd <= tStart) {
      continue
    }
    cues.push({
      clip_id: clipId,
      t_start_ms: tStart,
      t_end_ms: tEnd,
      transition_ms: transition,
    })
  }
  return cues
}

function normalizeSegmentMode(
  raw: string
): "supported" | "partial" | "text_only" | "unrecognized" {
  if (
    raw === "supported" ||
    raw === "partial" ||
    raw === "text_only" ||
    raw === "unrecognized"
  ) {
    return raw
  }
  return "text_only"
}

export function buildStudioManifestPayload(params: {
  assetId: string
  contextId: string
  result: StudioResultRow
  segments: StudioSegmentRow[]
}): StudioManifestPayload {
  const ordered = [...params.segments].sort((a, b) => a.seq - b.seq)
  return {
    schema_version: 1,
    asset_id: params.assetId,
    context_id: params.contextId,
    result_version: params.result.version,
    engine_version: params.result.engine_version,
    glossary_version: params.result.glossary_version,
    library_version: params.result.library_version,
    rig_version: params.result.rig_version,
    duration_ms: params.result.duration_ms,
    segments: ordered.map((seg) => ({
      segment_id: seg.id,
      start_ms: seg.start_ms,
      end_ms: seg.end_ms,
      text_id: seg.text_id,
      mode: normalizeSegmentMode(seg.mode),
      cues: normalizeCues(seg.timeline_json),
    })),
  }
}

export interface StudioSourceVerifyConfig {
  baseUrl?: string
  internalToken?: string
  requestId?: string
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

export type StudioSourceVerifyResult =
  | { ok: true; size: number }
  | { ok: false; kind: "missing" | "unavailable"; reason: string }

export function validateStudioSourceKey(sourceKey: string | null | undefined): string | null {
  const key = (sourceKey ?? "").trim()
  if (
    !key ||
    key.length > 512 ||
    key.includes("\0") ||
    isAbsolute(key) ||
    key.startsWith("\\")
  ) {
    return null
  }
  const normalized = posix.normalize(key.replace(/\\/g, "/"))
  if (
    !normalized ||
    normalized.length > 512 ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.startsWith("/")
  ) {
    return null
  }
  return normalized
}

export async function verifyStudioSourceViaAi(
  sourceKey: string | null | undefined,
  config?: StudioSourceVerifyConfig
): Promise<StudioSourceVerifyResult> {
  const normalizedKey = validateStudioSourceKey(sourceKey)
  if (!normalizedKey) {
    return { ok: false, kind: "missing", reason: "invalid_source_key" }
  }

  const baseUrl = (
    config?.baseUrl ??
    process.env.AI_INTERNAL_URL ??
    "http://ai:8000"
  )
    .trim()
    .replace(/\/+$/, "")
  const internalToken = (
    config?.internalToken ??
    process.env.INTERNAL_API_TOKEN ??
    ""
  ).trim()

  if (!baseUrl || !internalToken) {
    return { ok: false, kind: "unavailable", reason: "storage_check_unconfigured" }
  }

  const headers: Record<string, string> = {
    "X-Internal-Token": internalToken,
    Accept: "application/json",
  }
  if (config?.requestId) {
    headers["X-Request-Id"] = config.requestId
  }

  try {
    const response = await (config?.fetchImpl ?? fetch)(
      `${baseUrl}/internal/v1/studio/sources/verify?source_key=${encodeURIComponent(normalizedKey)}`,
      {
        method: "GET",
        headers,
        signal: AbortSignal.timeout(config?.timeoutMs ?? 4_000),
      }
    )

    if (!response.ok) {
      return { ok: false, kind: "unavailable", reason: `http_${response.status}` }
    }

    const parsed = (await response.json()) as {
      data?: { exists?: boolean; size?: number; reason?: string }
    }
    const data = parsed?.data
    if (!data || typeof data.exists !== "boolean") {
      return { ok: false, kind: "unavailable", reason: "malformed_response" }
    }
    if (data.exists) {
      return { ok: true, size: typeof data.size === "number" ? data.size : 0 }
    }
    return {
      ok: false,
      kind: "missing",
      reason: typeof data.reason === "string" ? data.reason : "source_missing",
    }
  } catch {
    return { ok: false, kind: "unavailable", reason: "ai_service_unreachable" }
  }
}

export interface MappedRpcError {
  code: ApiErrorCode
  message: string
  status: number
  retryable: boolean
}

export function mapStudioRetryRpcError(errorMessage: string | undefined): MappedRpcError {
  const msg = (errorMessage ?? "").trim()
  if (msg.includes("AUTH_REQUIRED")) {
    return {
      code: "AUTH_REQUIRED",
      message: "Silakan masuk untuk mencoba ulang pemrosesan materi.",
      status: 401,
      retryable: false,
    }
  }
  if (msg.includes("RESOURCE_NOT_FOUND")) {
    return {
      code: "RESOURCE_NOT_FOUND",
      message: "Materi Studio tidak ditemukan.",
      status: 404,
      retryable: false,
    }
  }
  if (msg.includes("IDEMPOTENCY_CONFLICT")) {
    return {
      code: "CONFLICT",
      message: "Idempotency-Key sudah digunakan untuk permintaan lain.",
      status: 409,
      retryable: false,
    }
  }
  if (msg.includes("CONFLICT_ACTIVE_JOB")) {
    return {
      code: "CONFLICT",
      message: "Masih ada pemrosesan Studio lain yang aktif pada akun ini. Tunggu hingga selesai.",
      status: 409,
      retryable: true,
    }
  }
  if (msg.includes("SOURCE_UNAVAILABLE")) {
    return {
      code: "CONFLICT",
      message: "Berkas sumber materi sudah tidak tersedia. Unggah ulang berkas baru.",
      status: 409,
      retryable: false,
    }
  }
  if (msg.includes("INVALID_STATE") || msg.includes("RETRY_NOT_ALLOWED")) {
    return {
      code: "CONFLICT",
      message: "Materi ini tidak memenuhi syarat untuk dicoba ulang.",
      status: 409,
      retryable: false,
    }
  }
  if (msg.includes("INVALID_INPUT")) {
    return {
      code: "INVALID_INPUT",
      message: "Permintaan coba ulang tidak valid.",
      status: 400,
      retryable: false,
    }
  }
  return {
    code: "INTERNAL_ERROR",
    message: "Gagal menjadwalkan ulang pemrosesan materi Studio.",
    status: 500,
    retryable: true,
  }
}

export interface StudioRetryPrecheckAsset {
  id: string
  source_key: string | null
  status: string
  source_verified_at: string | null
}

export interface StudioRetryExistingIdemJob {
  id: string
  asset_id: string
  kind: string
}

export type StudioRetryPrecheckResult =
  | { ok: true; mode: "replay" | "new" }
  | {
      ok: false
      code: ApiErrorCode
      status: number
      retryable: boolean
      message: string
    }

/**
 * Evaluates idempotency replay vs conflict vs fresh disk source verification
 * before invoking the atomic service_role `retry_studio_asset` RPC.
 */
export async function evaluateStudioRetryPrecheck(params: {
  asset: StudioRetryPrecheckAsset
  existingIdemJob: StudioRetryExistingIdemJob | null
  verifySource: (
    sourceKey: string | null
  ) => Promise<StudioSourceVerifyResult>
}): Promise<StudioRetryPrecheckResult> {
  const { asset, existingIdemJob, verifySource } = params

  if (existingIdemJob) {
    if (
      existingIdemJob.asset_id !== asset.id ||
      existingIdemJob.kind !== "retry"
    ) {
      const mapped = mapStudioRetryRpcError("IDEMPOTENCY_CONFLICT")
      return { ok: false, ...mapped }
    }
    return { ok: true, mode: "replay" }
  }

  if (asset.status !== "failed") {
    return {
      ok: false,
      code: "CONFLICT",
      status: 409,
      retryable: false,
      message:
        "Hanya materi Studio dengan status gagal yang dapat diproses ulang.",
    }
  }

  if (asset.source_verified_at === null) {
    return {
      ok: false,
      code: "CONFLICT",
      status: 409,
      retryable: false,
      message: "Sumber materi belum terverifikasi. Unggah ulang berkas baru.",
    }
  }

  const sourceCheck = await verifySource(asset.source_key)
  if (!sourceCheck.ok) {
    if (sourceCheck.kind === "missing") {
      return {
        ok: false,
        code: "CONFLICT",
        status: 409,
        retryable: false,
        message:
          "Berkas sumber materi sudah tidak tersedia di penyimpanan. Unggah ulang berkas baru.",
      }
    }
    return {
      ok: false,
      code: "PROVIDER_UNAVAILABLE",
      status: 503,
      retryable: true,
      message:
        "Layanan penyimpanan media sementara tidak dapat dijangkau. Coba lagi sebentar.",
    }
  }

  return { ok: true, mode: "new" }
}
