import { isAbsolute, posix } from "node:path"
import { apiError } from "./api-response.ts"

const ALLOWED_MEDIA_EXTENSIONS = new Set([".mp4", ".mp3", ".wav"])
const MAX_RANGE_HEADER_LENGTH = 128

export interface StudioMediaAssetRow {
  id: string
  owner_id: string
  status: string
  source_key: string | null
  source_format: string
  source_verified_at: string | null
  deleted_at: string | null
}

export type StudioMediaAccessDecision =
  | { ok: true; sourceKey: string }
  | {
      ok: false
      status: 404 | 409
      code: "RESOURCE_NOT_FOUND" | "CONFLICT"
      message: string
      retryable: boolean
    }

export function validateStudioMediaSourceKey(
  sourceKey: string | null | undefined
): string | null {
  const key = (sourceKey ?? "").trim()
  if (
    !key ||
    key.length > 512 ||
    key.includes("\0") ||
    isAbsolute(key) ||
    key.startsWith("\\") ||
    /^[A-Za-z]:/.test(key)
  ) {
    return null
  }
  const normalized = posix.normalize(key.replace(/\\/g, "/"))
  if (
    !normalized ||
    normalized === "." ||
    normalized === ".." ||
    normalized.startsWith("../") ||
    normalized.startsWith("/")
  ) {
    return null
  }
  const dotIdx = normalized.lastIndexOf(".")
  const ext = dotIdx >= 0 ? normalized.slice(dotIdx).toLowerCase() : ""
  if (!ALLOWED_MEDIA_EXTENSIONS.has(ext)) {
    return null
  }
  return normalized
}

export function evaluateStudioMediaAccess(
  asset: StudioMediaAssetRow | null | undefined
): StudioMediaAccessDecision {
  if (!asset || asset.deleted_at !== null || asset.status === "deleting") {
    return {
      ok: false,
      status: 404,
      code: "RESOURCE_NOT_FOUND",
      message: "Materi Studio tidak ditemukan.",
      retryable: false,
    }
  }

  if (asset.status === "uploading" || asset.source_verified_at === null) {
    return {
      ok: false,
      status: 409,
      code: "CONFLICT",
      message: "Berkas media materi Studio belum selesai diverifikasi.",
      retryable: true,
    }
  }

  const normalizedKey = validateStudioMediaSourceKey(asset.source_key)
  if (!normalizedKey) {
    return {
      ok: false,
      status: 404,
      code: "RESOURCE_NOT_FOUND",
      message: "Berkas sumber media Studio tidak tersedia.",
      retryable: false,
    }
  }

  return { ok: true, sourceKey: normalizedKey }
}

export interface ProxyStudioMediaConfig {
  baseUrl?: string
  internalToken?: string
  fetchImpl?: typeof fetch
  signal?: AbortSignal
}

export function sanitizeRangeHeader(raw: string | null | undefined): string | null {
  if (!raw) return null
  const trimmed = raw.trim()
  if (
    !trimmed ||
    trimmed.length > MAX_RANGE_HEADER_LENGTH ||
    /[\r\n]/.test(trimmed)
  ) {
    return null
  }
  return trimmed
}

export async function proxyStudioMediaFromAi(params: {
  sourceKey: string
  method: "GET" | "HEAD"
  rangeHeader?: string | null
  requestId: string
  config?: ProxyStudioMediaConfig
}): Promise<Response> {
  const normalizedKey = validateStudioMediaSourceKey(params.sourceKey)
  if (!normalizedKey) {
    return apiError(
      "RESOURCE_NOT_FOUND",
      "Berkas sumber media Studio tidak tersedia.",
      { status: 404, requestId: params.requestId }
    )
  }

  const baseUrl = (
    params.config?.baseUrl ??
    process.env.AI_INTERNAL_URL ??
    "http://ai:8000"
  )
    .trim()
    .replace(/\/+$/, "")

  const internalToken = (
    params.config?.internalToken ??
    process.env.INTERNAL_API_TOKEN ??
    ""
  ).trim()

  if (!baseUrl || !internalToken) {
    return apiError(
      "PROVIDER_UNAVAILABLE",
      "Layanan penyimpanan media Studio belum dikonfigurasi pada server.",
      { status: 503, retryable: true, requestId: params.requestId }
    )
  }

  const upstreamHeaders: Record<string, string> = {
    "X-Internal-Token": internalToken,
    "X-Request-Id": params.requestId,
  }
  const safeRange = sanitizeRangeHeader(params.rangeHeader)
  if (safeRange) {
    upstreamHeaders.Range = safeRange
  }

  const url = `${baseUrl}/internal/v1/studio/sources/stream?source_key=${encodeURIComponent(
    normalizedKey
  )}`

  let upstream: Response
  try {
    upstream = await (params.config?.fetchImpl ?? fetch)(url, {
      method: params.method,
      headers: upstreamHeaders,
      signal: params.config?.signal,
      cache: "no-store",
    })
  } catch {
    return apiError(
      "PROVIDER_UNAVAILABLE",
      "Layanan penyimpanan media sementara tidak dapat dijangkau.",
      { status: 503, retryable: true, requestId: params.requestId }
    )
  }

  if (upstream.status === 200 || upstream.status === 206 || upstream.status === 416) {
    const outHeaders = new Headers({
      "Accept-Ranges": "bytes",
      "Cache-Control": "private, no-store",
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      "X-Request-Id": params.requestId,
    })

    const contentType = upstream.headers.get("content-type")
    if (contentType) outHeaders.set("Content-Type", contentType)

    const contentLength = upstream.headers.get("content-length")
    if (upstream.status === 416) {
      outHeaders.set("Content-Length", "0")
    } else if (contentLength !== null) {
      outHeaders.set("Content-Length", contentLength)
    }

    const contentRange = upstream.headers.get("content-range")
    if (contentRange) outHeaders.set("Content-Range", contentRange)

    const body =
      params.method === "HEAD" || upstream.status === 416 ? null : upstream.body
    if (body === null && upstream.body) {
      void upstream.body.cancel().catch(() => {})
    }

    return new Response(body, {
      status: upstream.status,
      headers: outHeaders,
    })
  }

  if (upstream.body) {
    void upstream.body.cancel().catch(() => {})
  }

  if (upstream.status === 404) {
    return apiError(
      "RESOURCE_NOT_FOUND",
      "Berkas media Studio tidak ditemukan di penyimpanan.",
      { status: 404, requestId: params.requestId }
    )
  }

  if (upstream.status === 415) {
    return apiError(
      "UNSUPPORTED_MEDIA",
      "Format berkas media Studio tidak didukung untuk pemutaran.",
      { status: 415, requestId: params.requestId }
    )
  }

  return apiError(
    "PROVIDER_UNAVAILABLE",
    "Layanan penyimpanan media sementara tidak dapat dijangkau.",
    { status: 503, retryable: true, requestId: params.requestId }
  )
}
