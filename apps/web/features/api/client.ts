/**
 * SAME-ORIGIN CLIENT API HELPER (WBS S2-06)
 *
 * Mem-parsing amplop respons standar server:
 * - Sukses: { data, request_id } atau 204 No Content
 * - Error:  { error: { code, message, retryable }, request_id }
 */

export type ApiErrorCode =
  | "AUTH_REQUIRED"
  | "FORBIDDEN"
  | "INVALID_INPUT"
  | "RESOURCE_NOT_FOUND"
  | "CONFLICT"
  | "ROOM_NOT_ACTIVE"
  | "ROOM_FULL"
  | "ROOM_EJECTED"
  | "RATE_LIMITED"
  | "PROVIDER_UNAVAILABLE"
  | "INTERNAL_ERROR"
  | "NETWORK_ERROR"
  | string

export type ApiResult<T> =
  | {
      ok: true
      status: number
      data: T
      requestId: string | null
    }
  | {
      ok: false
      status: number
      code: ApiErrorCode
      message: string
      retryable: boolean
      requestId: string | null
      retryAfterSeconds?: number
    }

const INTERNAL_ORIGIN = "https://ruangsetara.internal"
const ALLOWED_EXACT_RETURN_PATHS = new Set([
  "/",
  "/dashboard",
  "/live",
  "/studio",
  "/studio/upload",
  "/settings",
  "/avatar",
])
const ALLOWED_DYNAMIC_RETURN_PATTERNS = [
  /^\/join\/[A-Za-z0-9_-]{4,64}$/,
  /^\/live\/[A-Za-z0-9_-]{1,64}$/,
  /^\/studio\/[A-Za-z0-9_-]{1,64}$/,
]

export function sanitizeReturnTo(raw: string | null | undefined): string {
  if (!raw) return "/dashboard"
  const trimmed = raw.trim()
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    return "/dashboard"
  }

  try {
    const parsed = new URL(trimmed, INTERNAL_ORIGIN)
    if (parsed.origin !== INTERNAL_ORIGIN) return "/dashboard"
    if (parsed.username || parsed.password) return "/dashboard"

    const pathname = parsed.pathname
    const isAllowed =
      ALLOWED_EXACT_RETURN_PATHS.has(pathname) ||
      ALLOWED_DYNAMIC_RETURN_PATTERNS.some((pattern) => pattern.test(pathname))

    if (!isAllowed) return "/dashboard"
    return `${pathname}${parsed.search}${parsed.hash}`
  } catch {
    return "/dashboard"
  }
}

export function buildLoginRedirectHref(returnToPath: string): string {
  const safe = sanitizeReturnTo(returnToPath)
  if (safe === "/dashboard") {
    return "/login?returnTo=%2Fdashboard"
  }
  return `/login?returnTo=${encodeURIComponent(safe)}`
}

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "PUT" | "DELETE"
  body?: unknown
  headers?: Record<string, string>
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<ApiResult<T>> {
  const {
    method = "GET",
    body,
    headers: extraHeaders,
    signal,
    fetchImpl = fetch,
  } = options
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...extraHeaders,
  }
  if (body !== undefined) {
    headers["Content-Type"] = "application/json"
  }

  let response: Response
  try {
    response = await fetchImpl(path, {
      method,
      credentials: "same-origin",
      cache: "no-store",
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    })
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      return {
        ok: false,
        status: 0,
        code: "ABORTED",
        message: "Permintaan dibatalkan.",
        retryable: true,
        requestId: null,
      }
    }
    return {
      ok: false,
      status: 0,
      code: "NETWORK_ERROR",
      message:
        "Tidak dapat terhubung ke server RuangSetara. Periksa koneksi internet Anda lalu coba lagi.",
      retryable: true,
      requestId: null,
    }
  }

  const headerRequestId = response.headers.get("X-Request-Id")

  if (response.status === 204) {
    return {
      ok: true,
      status: 204,
      data: undefined as T,
      requestId: headerRequestId,
    }
  }

  let parsed: unknown = null
  try {
    parsed = await response.json()
  } catch {
    parsed = null
  }

  const record =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null

  const requestId =
    typeof record?.request_id === "string"
      ? record.request_id
      : headerRequestId

  if (response.ok) {
    if (record && "data" in record) {
      return {
        ok: true,
        status: response.status,
        data: record.data as T,
        requestId,
      }
    }
    return {
      ok: true,
      status: response.status,
      data: parsed as T,
      requestId,
    }
  }

  const errObj =
    record?.error &&
    typeof record.error === "object" &&
    !Array.isArray(record.error)
      ? (record.error as Record<string, unknown>)
      : null

  const code: ApiErrorCode =
    typeof errObj?.code === "string"
      ? errObj.code
      : response.status === 401
        ? "AUTH_REQUIRED"
        : response.status === 403
          ? "FORBIDDEN"
          : response.status === 404
            ? "RESOURCE_NOT_FOUND"
            : response.status === 429
              ? "RATE_LIMITED"
              : response.status === 503
                ? "PROVIDER_UNAVAILABLE"
                : "INTERNAL_ERROR"

  const message =
    typeof errObj?.message === "string" && errObj.message.trim().length > 0
      ? errObj.message.trim()
      : response.status === 401
        ? "Sesi masuk diperlukan. Silakan masuk terlebih dahulu."
        : response.status === 503
          ? "Layanan server sementara tidak tersedia. Silakan coba lagi."
          : "Terjadi gangguan saat memproses permintaan."

  const retryable =
    typeof errObj?.retryable === "boolean"
      ? errObj.retryable
      : response.status >= 500 || response.status === 429

  const retryAfterRaw = response.headers.get("Retry-After")
  const retryAfterParsed = retryAfterRaw ? Number.parseInt(retryAfterRaw, 10) : NaN

  return {
    ok: false,
    status: response.status,
    code,
    message,
    retryable,
    requestId,
    retryAfterSeconds: Number.isFinite(retryAfterParsed)
      ? retryAfterParsed
      : undefined,
  }
}
