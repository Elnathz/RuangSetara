/**
 * STUDIO CLIENT API (WBS S2-08 -> Backend S2-05)
 *
 * Klien mandiri (same-origin, credentials: "same-origin", cache: "no-store")
 * untuk seluruh endpoint Studio S2-05 dan kontrak studio-v1.md tanpa
 * bergantung pada file lintas-PR.
 */

import {
  readLearningContext,
  type LearningContextId,
} from "@/features/live/contracts"
import {
  STUDIO_STATUS_META,
  type StudioAssetStatus,
  type StudioJobStage,
  type StudioJobStatus,
  type StudioManifest,
  type StudioMediaFormat,
} from "./contracts"
import { normalizeStudioManifest } from "./studio-player-sync"

export type StudioApiErrorCode =
  | "AUTH_REQUIRED"
  | "FORBIDDEN"
  | "INVALID_INPUT"
  | "RESOURCE_NOT_FOUND"
  | "CONFLICT"
  | "UPLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA"
  | "DURATION_LIMIT"
  | "NO_SPEECH"
  | "STORAGE_CAPACITY"
  | "RATE_LIMITED"
  | "PROVIDER_UNAVAILABLE"
  | "INTERNAL_ERROR"
  | "NETWORK_ERROR"
  | "ABORTED"
  | string

export type StudioApiResult<T> =
  | {
      ok: true
      status: number
      data: T
      requestId: string | null
    }
  | {
      ok: false
      status: number
      code: StudioApiErrorCode
      message: string
      retryable: boolean
      requestId: string | null
      retryAfterSeconds?: number
    }

export interface ServerStudioAssetListItem {
  asset_id: string
  title: string
  topic: string | null
  description: string | null
  context_id: LearningContextId
  source_format: StudioMediaFormat
  bytes: number
  duration_ms: number | null
  status: StudioAssetStatus
  can_retry: boolean
  created_at: string
  updated_at: string
}

export interface ServerStudioJobSummary {
  job_id: string
  status: StudioJobStatus
  stage: StudioJobStage | null
  progress: number | null
  error_code: string | null
}

export interface ServerStudioAssetDetail extends ServerStudioAssetListItem {
  job: ServerStudioJobSummary | null
}

export interface StudioUploadInitPayload {
  title: string
  topic?: string | null
  description?: string | null
  context_id: LearningContextId
  original_name: string
  format: "mp4" | "mp3" | "wav"
  bytes: number
}

export interface StudioUploadInitResponse {
  asset_id: string
  context_id: LearningContextId
  status: StudioAssetStatus
  upload_url: string
  upload_token: string
  max_bytes: number
  max_duration_ms: number
  expires_at: string
}

export interface StudioAssetPatchPayload {
  title?: string
  topic?: string | null
  description?: string | null
}

export interface StudioAssetPatchResponse {
  asset_id: string
  title: string
  topic: string | null
  description: string | null
  context_id: LearningContextId
  status: StudioAssetStatus
  updated_at: string
}

export interface StudioAssetDeleteResponse {
  asset_id: string
  status: StudioAssetStatus
}

const INTERNAL_ORIGIN = "https://ruangsetara.internal"
const STUDIO_RETURN_PATTERNS = [
  /^\/studio$/,
  /^\/studio\/upload$/,
  /^\/studio\/[A-Za-z0-9_-]{1,64}$/,
]
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const VALID_STATUS_SET = new Set<StudioAssetStatus>([
  "uploading",
  "queued",
  "processing",
  "ready",
  "failed",
  "deleting",
])
const VALID_JOB_STATUS_SET = new Set<StudioJobStatus>([
  "queued",
  "running",
  "paused",
  "ready",
  "failed",
  "cancelled",
])
const VALID_STAGE_SET = new Set<StudioJobStage>([
  "validating",
  "extracting_audio",
  "stt",
  "translating",
  "saving_manifest",
])

export function isStudioUuid(value: string): boolean {
  return UUID_PATTERN.test(value.trim())
}

export function normalizeStudioContextId(value: unknown): LearningContextId {
  return readLearningContext(value)
}

export function normalizeStudioAssetStatus(value: unknown): StudioAssetStatus {
  return typeof value === "string" &&
    VALID_STATUS_SET.has(value as StudioAssetStatus)
    ? (value as StudioAssetStatus)
    : "queued"
}

export function normalizeStudioFormat(value: unknown): StudioMediaFormat {
  const upper = typeof value === "string" ? value.trim().toUpperCase() : ""
  if (upper === "MP4" || upper === "MP3" || upper === "WAV") {
    return upper
  }
  return "MP4"
}

export function buildStudioLoginRedirectHref(returnToPath: string): string {
  const trimmed = returnToPath.trim()
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    return "/login?returnTo=%2Fstudio"
  }
  try {
    const parsed = new URL(trimmed, INTERNAL_ORIGIN)
    if (parsed.origin !== INTERNAL_ORIGIN || parsed.username || parsed.password) {
      return "/login?returnTo=%2Fstudio"
    }
    const allowed = STUDIO_RETURN_PATTERNS.some((p) => p.test(parsed.pathname))
    if (!allowed) {
      return "/login?returnTo=%2Fstudio"
    }
    return `/login?returnTo=${encodeURIComponent(`${parsed.pathname}${parsed.search}`)}`
  } catch {
    return "/login?returnTo=%2Fstudio"
  }
}

export function isSafeStudioUploadUrl(url: string): boolean {
  const trimmed = url.trim()
  return (
    trimmed.startsWith("/uploads/") &&
    !trimmed.startsWith("//") &&
    !trimmed.includes("\\") &&
    !/[\u0000-\u001f\u007f]/.test(trimmed)
  )
}

export function shouldPollStudioAsset(status: StudioAssetStatus): boolean {
  return status === "uploading" || status === "queued" || status === "processing"
}

/**
 * Selaras dengan tabel perilaku browser di packages/contracts/studio-v1.md:
 * saat job berstatus paused (baik aset queued maupun processing), tampilkan Menunggu.
 */
export function getStudioDisplayStatusMeta(
  status: StudioAssetStatus,
  jobStatus?: StudioJobStatus | string | null
): { label: string; badgeClass: string; thumbBgClass: string } {
  if ((status === "processing" || status === "queued") && jobStatus === "paused") {
    return {
      label: "Menunggu",
      badgeClass: "bg-[#fef3c7] text-[#92400e]",
      thumbBgClass: STUDIO_STATUS_META.queued.thumbBgClass,
    }
  }
  return STUDIO_STATUS_META[status] ?? STUDIO_STATUS_META.queued
}

export function getStudioErrorFriendlyMessage(
  errorCode: string | null | undefined
): string {
  switch ((errorCode ?? "").trim().toUpperCase()) {
    case "NO_SPEECH":
      return "Tidak terdeteksi ucapan Bahasa Indonesia yang jelas pada berkas media ini. Unggah file lain dengan suara pembicara yang terdengar jelas."
    case "UNSUPPORTED_MEDIA":
      return "Format media tidak didukung atau berkas tidak valid. Pilih file MP4, MP3, atau WAV yang utuh."
    case "DURATION_LIMIT":
      return "Durasi berkas melebihi batas maksimal 10 menit untuk Studio P0. Potong durasi lalu unggah ulang."
    case "UPLOAD_TOO_LARGE":
      return "Ukuran berkas melebihi batas maksimal 150 MB. Perkecil ukuran file lalu unggah ulang."
    case "PROVIDER_UNAVAILABLE":
      return "Layanan pemrosesan sementara tidak tersedia. Anda dapat mencoba memproses ulang bila sumber masih tersedia."
    case "WORKER_RESTART":
    case "TRANSIENT_FAILURE":
      return "Pemrosesan terhenti sementara karena gangguan sistem. Anda dapat mencoba memproses ulang."
    default:
      return "Pemrosesan materi gagal diselesaikan. Periksa berkas media atau coba lagi nanti."
  }
}

export function formatStudioDateLabel(iso: string | null | undefined): string {
  if (!iso) return "Baru saja"
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return "Baru saja"
  try {
    return new Intl.DateTimeFormat("id-ID", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(parsed)
  } catch {
    return parsed.toISOString().slice(0, 16).replace("T", " ")
  }
}

export function validateStudioMetadataInput(input: {
  title: string
  topic?: string
  description?: string
}):
  | {
      ok: true
      data: { title: string; topic: string | null; description: string | null }
    }
  | { ok: false; field: "title" | "topic" | "description"; message: string } {
  const title = input.title.trim()
  if (title.length < 1 || title.length > 120 || title.includes("\u0000")) {
    return {
      ok: false,
      field: "title",
      message: "Judul materi wajib diisi (1 sampai 120 karakter).",
    }
  }
  const topicRaw = (input.topic ?? "").trim()
  if (topicRaw.length > 100 || topicRaw.includes("\u0000")) {
    return {
      ok: false,
      field: "topic",
      message: "Topik materi maksimal 100 karakter.",
    }
  }
  const descRaw = (input.description ?? "").trim()
  if (descRaw.length > 500 || descRaw.includes("\u0000")) {
    return {
      ok: false,
      field: "description",
      message: "Deskripsi materi maksimal 500 karakter.",
    }
  }
  return {
    ok: true,
    data: {
      title,
      topic: topicRaw.length > 0 ? topicRaw : null,
      description: descRaw.length > 0 ? descRaw : null,
    },
  }
}

export interface StudioRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE"
  body?: unknown
  signal?: AbortSignal
  fetchImpl?: typeof fetch
}

export async function studioApiRequest<T>(
  path: string,
  options: StudioRequestOptions = {}
): Promise<StudioApiResult<T>> {
  const { method = "GET", body, signal, fetchImpl = fetch } = options
  const headers: Record<string, string> = {
    Accept: "application/json",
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
    typeof record?.request_id === "string" ? record.request_id : headerRequestId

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

  const code: StudioApiErrorCode =
    typeof errObj?.code === "string"
      ? errObj.code
      : response.status === 401
        ? "AUTH_REQUIRED"
        : response.status === 403
          ? "FORBIDDEN"
          : response.status === 404
            ? "RESOURCE_NOT_FOUND"
            : response.status === 413
              ? "UPLOAD_TOO_LARGE"
              : response.status === 415
                ? "UNSUPPORTED_MEDIA"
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
          ? "Layanan Studio sementara tidak tersedia pada server. Silakan coba lagi."
          : "Terjadi gangguan saat memproses permintaan Studio."

  const retryable =
    typeof errObj?.retryable === "boolean"
      ? errObj.retryable
      : response.status >= 500 || response.status === 429

  const retryAfterRaw = response.headers.get("Retry-After")
  const retryAfterParsed = retryAfterRaw
    ? Number.parseInt(retryAfterRaw, 10)
    : NaN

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

function normalizeAssetListItem(raw: Record<string, unknown>): ServerStudioAssetListItem {
  return {
    asset_id: String(raw.asset_id ?? ""),
    title: String(raw.title ?? "Materi Studio"),
    topic: typeof raw.topic === "string" ? raw.topic : null,
    description: typeof raw.description === "string" ? raw.description : null,
    context_id: normalizeStudioContextId(raw.context_id),
    source_format: normalizeStudioFormat(raw.source_format),
    bytes: typeof raw.bytes === "number" && Number.isFinite(raw.bytes) ? raw.bytes : 0,
    duration_ms:
      typeof raw.duration_ms === "number" && Number.isFinite(raw.duration_ms)
        ? raw.duration_ms
        : null,
    status: normalizeStudioAssetStatus(raw.status),
    can_retry: raw.can_retry === true,
    created_at: typeof raw.created_at === "string" ? raw.created_at : "",
    updated_at: typeof raw.updated_at === "string" ? raw.updated_at : "",
  }
}

function normalizeJobSummary(raw: unknown): ServerStudioJobSummary | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const r = raw as Record<string, unknown>
  const status: StudioJobStatus =
    typeof r.status === "string" &&
    VALID_JOB_STATUS_SET.has(r.status as StudioJobStatus)
      ? (r.status as StudioJobStatus)
      : "queued"
  const stage: StudioJobStage | null =
    typeof r.stage === "string" && VALID_STAGE_SET.has(r.stage as StudioJobStage)
      ? (r.stage as StudioJobStage)
      : null
  const progress =
    typeof r.progress === "number" && Number.isFinite(r.progress)
      ? Math.max(0, Math.min(100, Math.round(r.progress)))
      : null
  const error_code =
    typeof r.error_code === "string" && r.error_code.trim().length > 0
      ? r.error_code.trim()
      : null

  return {
    job_id: String(r.job_id ?? ""),
    status,
    stage,
    progress,
    error_code,
  }
}

export interface StudioAssetsPage {
  assets: ServerStudioAssetListItem[]
  nextCursor: string | null
}

export async function listStudioAssetsPage(
  params?: {
    search?: string
    status?: StudioAssetStatus | ""
    cursor?: string | null
  },
  options?: { signal?: AbortSignal; fetchImpl?: typeof fetch }
): Promise<StudioApiResult<StudioAssetsPage>> {
  const qs = new URLSearchParams()
  if (params?.search?.trim()) {
    qs.set("search", params.search.trim().slice(0, 80))
  }
  if (params?.status) {
    qs.set("status", params.status)
  }
  if (params?.cursor?.trim()) {
    qs.set("cursor", params.cursor.trim())
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : ""
  const res = await studioApiRequest<{
    assets: Record<string, unknown>[]
    next_cursor?: string | null
  }>(`/api/v1/studio/assets${suffix}`, {
    method: "GET",
    signal: options?.signal,
    fetchImpl: options?.fetchImpl,
  })
  if (!res.ok) return res
  const items = Array.isArray(res.data?.assets)
    ? res.data.assets.map((item) => normalizeAssetListItem(item))
    : []
  const nextCursor =
    typeof res.data?.next_cursor === "string" &&
    res.data.next_cursor.trim().length > 0
      ? res.data.next_cursor.trim()
      : null
  return { ...res, data: { assets: items, nextCursor } }
}

export async function listStudioAssets(
  params?: { search?: string; status?: StudioAssetStatus | "" },
  options?: { signal?: AbortSignal; fetchImpl?: typeof fetch }
): Promise<StudioApiResult<ServerStudioAssetListItem[]>> {
  const res = await listStudioAssetsPage(params, options)
  if (!res.ok) return res
  return { ...res, data: res.data.assets }
}

export async function initStudioUpload(
  payload: StudioUploadInitPayload,
  options?: { signal?: AbortSignal; fetchImpl?: typeof fetch }
): Promise<StudioApiResult<StudioUploadInitResponse>> {
  const res = await studioApiRequest<Record<string, unknown>>(
    "/api/v1/studio/uploads",
    {
      method: "POST",
      body: {
        title: payload.title.trim(),
        topic: payload.topic?.trim() ? payload.topic.trim() : null,
        description: payload.description?.trim()
          ? payload.description.trim()
          : null,
        context_id: payload.context_id,
        original_name: payload.original_name,
        format: payload.format,
        bytes: payload.bytes,
      },
      signal: options?.signal,
      fetchImpl: options?.fetchImpl,
    }
  )
  if (!res.ok) return res
  return {
    ...res,
    data: {
      asset_id: String(res.data.asset_id ?? ""),
      context_id: normalizeStudioContextId(res.data.context_id),
      status: normalizeStudioAssetStatus(res.data.status),
      upload_url: String(res.data.upload_url ?? ""),
      upload_token: String(res.data.upload_token ?? ""),
      max_bytes:
        typeof res.data.max_bytes === "number" ? res.data.max_bytes : 150_000_000,
      max_duration_ms:
        typeof res.data.max_duration_ms === "number"
          ? res.data.max_duration_ms
          : 600_000,
      expires_at: String(res.data.expires_at ?? ""),
    },
  }
}

export function uploadStudioBinary(params: {
  uploadUrl: string
  uploadToken: string
  file: Blob
  contentType?: string
  onProgress?: (loadedBytes: number, totalBytes: number) => void
  signal?: AbortSignal
}): Promise<StudioApiResult<{ uploadedBytes: number }>> {
  if (!isSafeStudioUploadUrl(params.uploadUrl)) {
    return Promise.resolve({
      ok: false,
      status: 400,
      code: "INVALID_INPUT",
      message: "URL tujuan unggahan tidak valid.",
      retryable: false,
      requestId: null,
    })
  }

  if (typeof XMLHttpRequest === "undefined") {
    return Promise.resolve({
      ok: false,
      status: 0,
      code: "PROVIDER_UNAVAILABLE",
      message: "Browser tidak mendukung transfer unggahan dengan pelacakan progres.",
      retryable: false,
      requestId: null,
    })
  }

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest()
    let settled = false

    const finish = (result: StudioApiResult<{ uploadedBytes: number }>) => {
      if (settled) return
      settled = true
      if (params.signal) {
        params.signal.removeEventListener("abort", handleAbort)
      }
      resolve(result)
    }

    const handleAbort = () => {
      xhr.abort()
      finish({
        ok: false,
        status: 0,
        code: "ABORTED",
        message: "Pengiriman berkas dibatalkan oleh pengguna.",
        retryable: true,
        requestId: null,
      })
    }

    if (params.signal?.aborted) {
      finish({
        ok: false,
        status: 0,
        code: "ABORTED",
        message: "Pengiriman berkas dibatalkan oleh pengguna.",
        retryable: true,
        requestId: null,
      })
      return
    }

    params.signal?.addEventListener("abort", handleAbort)

    xhr.open("PUT", params.uploadUrl, true)
    xhr.withCredentials = false
    xhr.setRequestHeader("Authorization", `Bearer ${params.uploadToken}`)
    if (params.contentType) {
      xhr.setRequestHeader("Content-Type", params.contentType)
    }

    xhr.upload.onprogress = (event) => {
      const total = event.lengthComputable ? event.total : params.file.size
      params.onProgress?.(event.loaded, total)
    }

    xhr.onload = () => {
      const reqId = xhr.getResponseHeader("X-Request-Id")
      if (xhr.status >= 200 && xhr.status < 300) {
        params.onProgress?.(params.file.size, params.file.size)
        finish({
          ok: true,
          status: xhr.status,
          data: { uploadedBytes: params.file.size },
          requestId: reqId,
        })
        return
      }

      let serverMessage = ""
      let serverCode: StudioApiErrorCode =
        xhr.status === 401 || xhr.status === 403
          ? "AUTH_REQUIRED"
          : xhr.status === 404
            ? "PROVIDER_UNAVAILABLE"
            : xhr.status === 413
              ? "UPLOAD_TOO_LARGE"
              : xhr.status === 415
                ? "UNSUPPORTED_MEDIA"
                : xhr.status === 502 || xhr.status === 503
                  ? "PROVIDER_UNAVAILABLE"
                  : "INTERNAL_ERROR"
      try {
        const parsed = JSON.parse(xhr.responseText) as {
          error?: { code?: string; message?: string }
        }
        if (parsed?.error?.code) serverCode = parsed.error.code
        if (parsed?.error?.message) serverMessage = parsed.error.message
      } catch {
        // Non-JSON proxy/gateway response (e.g. Next.js 404 or Nginx 502)
      }

      const fallbackMessage =
        xhr.status === 404 || xhr.status === 502 || xhr.status === 503
          ? "Layanan penerima berkas (/uploads) belum aktif di server ini. Reservasi materi sudah tercatat dan dapat dicoba unggah ulang saat layanan media tersedia."
          : xhr.status === 401 || xhr.status === 403
            ? "Token unggahan sudah kedaluwarsa (batas 5 menit). Mulai ulang pengiriman berkas."
            : xhr.status === 413
              ? "Ukuran berkas ditolak karena melebihi batas 150 MB."
              : xhr.status === 415
                ? "Isi berkas tidak cocok dengan format MP4, MP3, atau WAV yang valid."
                : "Pengiriman berkas ke server gagal. Silakan coba lagi."

      finish({
        ok: false,
        status: xhr.status,
        code: serverCode,
        message: serverMessage || fallbackMessage,
        retryable: xhr.status >= 500 || xhr.status === 404 || xhr.status === 429,
        requestId: reqId,
      })
    }

    xhr.onerror = () => {
      finish({
        ok: false,
        status: 0,
        code: "NETWORK_ERROR",
        message:
          "Koneksi terputus saat mengirim berkas. Periksa internet Anda lalu coba unggah ulang.",
        retryable: true,
        requestId: null,
      })
    }

    xhr.onabort = () => {
      finish({
        ok: false,
        status: 0,
        code: "ABORTED",
        message: "Pengiriman berkas dibatalkan.",
        retryable: true,
        requestId: null,
      })
    }

    xhr.send(params.file)
  })
}

export async function getStudioAssetDetail(
  id: string,
  options?: { signal?: AbortSignal; fetchImpl?: typeof fetch }
): Promise<StudioApiResult<ServerStudioAssetDetail>> {
  const res = await studioApiRequest<Record<string, unknown>>(
    `/api/v1/studio/assets/${encodeURIComponent(id)}`,
    {
      method: "GET",
      signal: options?.signal,
      fetchImpl: options?.fetchImpl,
    }
  )
  if (!res.ok) return res
  return {
    ...res,
    data: {
      ...normalizeAssetListItem(res.data),
      job: normalizeJobSummary(res.data.job),
    },
  }
}

export async function patchStudioAsset(
  id: string,
  patch: StudioAssetPatchPayload,
  options?: { signal?: AbortSignal; fetchImpl?: typeof fetch }
): Promise<StudioApiResult<StudioAssetPatchResponse>> {
  const body: StudioAssetPatchPayload = {}
  if (patch.title !== undefined) body.title = patch.title.trim()
  if (patch.topic !== undefined) {
    body.topic = patch.topic?.trim() ? patch.topic.trim() : null
  }
  if (patch.description !== undefined) {
    body.description = patch.description?.trim()
      ? patch.description.trim()
      : null
  }

  const res = await studioApiRequest<Record<string, unknown>>(
    `/api/v1/studio/assets/${encodeURIComponent(id)}`,
    {
      method: "PATCH",
      body,
      signal: options?.signal,
      fetchImpl: options?.fetchImpl,
    }
  )
  if (!res.ok) return res
  return {
    ...res,
    data: {
      asset_id: String(res.data.asset_id ?? id),
      title: String(res.data.title ?? ""),
      topic: typeof res.data.topic === "string" ? res.data.topic : null,
      description:
        typeof res.data.description === "string" ? res.data.description : null,
      context_id: normalizeStudioContextId(res.data.context_id),
      status: normalizeStudioAssetStatus(res.data.status),
      updated_at: String(res.data.updated_at ?? ""),
    },
  }
}

export async function deleteStudioAsset(
  id: string,
  options?: { signal?: AbortSignal; fetchImpl?: typeof fetch }
): Promise<StudioApiResult<StudioAssetDeleteResponse>> {
  const res = await studioApiRequest<Record<string, unknown>>(
    `/api/v1/studio/assets/${encodeURIComponent(id)}`,
    {
      method: "DELETE",
      signal: options?.signal,
      fetchImpl: options?.fetchImpl,
    }
  )
  if (!res.ok) return res
  return {
    ...res,
    data: {
      asset_id: String(res.data.asset_id ?? id),
      status: normalizeStudioAssetStatus(res.data.status ?? "deleting"),
    },
  }
}

export async function retryStudioAsset(
  id: string,
  options?: { signal?: AbortSignal; fetchImpl?: typeof fetch }
): Promise<StudioApiResult<{ asset_id: string; status: StudioAssetStatus }>> {
  const res = await studioApiRequest<Record<string, unknown>>(
    `/api/v1/studio/assets/${encodeURIComponent(id)}/retry`,
    {
      method: "POST",
      signal: options?.signal,
      fetchImpl: options?.fetchImpl,
    }
  )
  if (!res.ok) return res
  return {
    ...res,
    data: {
      asset_id: String(res.data.asset_id ?? id),
      status: normalizeStudioAssetStatus(res.data.status ?? "queued"),
    },
  }
}

export async function fetchStudioManifest(
  id: string,
  options?: { signal?: AbortSignal; fetchImpl?: typeof fetch; version?: number }
): Promise<StudioApiResult<StudioManifest>> {
  const versionSuffix =
    typeof options?.version === "number" && Number.isInteger(options.version) && options.version > 0
      ? `?version=${options.version}`
      : ""
  const res = await studioApiRequest<StudioManifest>(
    `/api/v1/studio/assets/${encodeURIComponent(id)}/manifest${versionSuffix}`,
    {
      method: "GET",
      signal: options?.signal,
      fetchImpl: options?.fetchImpl,
    }
  )
  if (!res.ok) return res
  return {
    ...res,
    data: normalizeStudioManifest(res.data),
  }
}
