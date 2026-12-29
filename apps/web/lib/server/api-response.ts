import { randomUUID } from "node:crypto"

export type ApiErrorCode =
  | "INVALID_INPUT"
  | "AUTH_REQUIRED"
  | "FORBIDDEN"
  | "RESOURCE_NOT_FOUND"
  | "CONFLICT"
  | "ROOM_NOT_ACTIVE"
  | "ROOM_FULL"
  | "ROOM_EJECTED"
  | "STORAGE_CAPACITY"
  | "UPLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA"
  | "DURATION_LIMIT"
  | "NO_SPEECH"
  | "JOB_BUSY"
  | "RATE_LIMITED"
  | "PROVIDER_UNAVAILABLE"
  | "INTERNAL_ERROR"

export interface ApiSuccessEnvelope<T> {
  data: T
  request_id: string
}

export interface ApiErrorEnvelope {
  error: {
    code: ApiErrorCode
    message: string
    retryable: boolean
  }
  request_id: string
}

export function createRequestId(): string {
  return randomUUID()
}

function mergeNoStoreHeaders(headers?: HeadersInit): Headers {
  const merged = new Headers(headers)
  if (!merged.has("Cache-Control")) {
    merged.set("Cache-Control", "no-store")
  }
  return merged
}

export function apiSuccess<T>(
  data: T,
  options: {
    status?: number
    requestId?: string
    headers?: HeadersInit
  } = {}
): Response {
  const requestId = options.requestId ?? createRequestId()
  const body: ApiSuccessEnvelope<T> = {
    data,
    request_id: requestId,
  }
  const headers = mergeNoStoreHeaders(options.headers)
  headers.set("X-Request-Id", requestId)

  return Response.json(body, {
    status: options.status ?? 200,
    headers,
  })
}

export function apiError(
  code: ApiErrorCode,
  message: string,
  options: {
    status: number
    retryable?: boolean
    requestId?: string
    headers?: HeadersInit
  }
): Response {
  const requestId = options.requestId ?? createRequestId()
  const body: ApiErrorEnvelope = {
    error: {
      code,
      message,
      retryable: options.retryable ?? false,
    },
    request_id: requestId,
  }
  const headers = mergeNoStoreHeaders(options.headers)
  headers.set("X-Request-Id", requestId)

  return Response.json(body, {
    status: options.status,
    headers,
  })
}

function resolveAllowedOrigins(request: Request): Set<string> {
  const allowed = new Set<string>()

  const appUrl = process.env.APP_URL?.trim()
  if (appUrl) {
    try {
      allowed.add(new URL(appUrl).origin)
    } catch {
      // Ignore malformed APP_URL; fall back to request host header.
    }
  }

  try {
    allowed.add(new URL(request.url).origin)
  } catch {
    // Ignore if request.url is non-standard.
  }

  const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host")
  if (host) {
    const proto =
      request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim() ||
      (request.url.startsWith("https://") ? "https" : "http")
    try {
      allowed.add(new URL(`${proto}://${host.split(",")[0].trim()}`).origin)
    } catch {
      // Ignore malformed host header.
    }
  }

  return allowed
}

export function isSameOriginRequest(request: Request): boolean {
  const originHeader = request.headers.get("origin")
  if (originHeader) {
    try {
      const origin = new URL(originHeader).origin
      return resolveAllowedOrigins(request).has(origin)
    } catch {
      return false
    }
  }

  const fetchSite = request.headers.get("sec-fetch-site")
  if (fetchSite && fetchSite !== "same-origin" && fetchSite !== "none") {
    return false
  }

  return true
}

export async function parseJsonBody(
  request: Request
): Promise<{ ok: true; value: unknown } | { ok: false }> {
  try {
    const value: unknown = await request.json()
    return { ok: true, value }
  } catch {
    return { ok: false }
  }
}
