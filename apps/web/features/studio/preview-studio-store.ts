/**
 * SHARED LOCAL PREVIEW STUDIO STORE (WBS S2-08)
 *
 * Satu sumber daftar aset Studio lintas halaman (/studio, /studio/upload, dan
 * /studio/[id]) sebelum sambungan API S2-05 & S2-11 aktif.
 * Menjaga aturan fail-closed can_retry, batas 1 pekerjaan aktif per akun,
 * persistensi context_id FR-13, serta fallback memori otoritatif saat
 * localStorage browser penuh (QuotaExceededError).
 */

import {
  DEFAULT_LEARNING_CONTEXT,
  LEARNING_CONTEXT_OPTIONS,
  type LearningContextId,
} from "@/features/live/contracts"
import {
  computeStudioCanRetry,
  isActiveStudioStatus,
  type StudioAssetStatus,
  type StudioErrorCode,
  type StudioMediaFormat,
  type StudioPreviewAsset,
} from "./contracts"

const STORAGE_KEY = "ruangsetara.s2_08.preview_studio_assets.v1"
const UPDATE_EVENT = "ruangsetara:preview-studio-updated"
const VALID_CONTEXT_IDS = new Set<string>(
  LEARNING_CONTEXT_OPTIONS.map((item) => item.id)
)

export const INITIAL_STUDIO_PREVIEW_ASSETS: StudioPreviewAsset[] = [
  {
    id: "studio-preview-ipa",
    title: "Perubahan Wujud Benda: IPA SMP",
    topic: "IPA: Perubahan Wujud Benda",
    description: "Contoh materi pratinjau perubahan zat padat, cair, dan gas.",
    contextId: "ipa_wujud",
    format: "MP4",
    mediaKind: "VIDEO",
    durationSec: 28,
    sizeBytes: 82_000_000,
    createdLabel: "27 Des 2026",
    status: "ready",
    sourceVerified: true,
    queuePosition: null,
    errorMessage: null,
    job: {
      job_id: "job-preview-ipa-1",
      status: "ready",
      stage: "saving_manifest",
      progress: 100,
      error_code: null,
    },
  },
  {
    id: "studio-preview-math",
    title: "Pengantar Bangun Datar Kelas 7",
    topic: "Matematika: Bangun Datar",
    description: "Pembahasan keliling dan luas persegi serta segitiga.",
    contextId: "math_bangun_datar",
    format: "MP4",
    mediaKind: "VIDEO",
    durationSec: 318,
    sizeBytes: 54_000_000,
    createdLabel: "26 Des 2026",
    status: "processing",
    sourceVerified: true,
    queuePosition: null,
    errorMessage: null,
    job: {
      job_id: "job-preview-math-1",
      status: "running",
      stage: "stt",
      progress: null,
      error_code: null,
    },
  },
  {
    id: "studio-preview-db",
    title: "Dasar Tabel dan Kunci Utama",
    topic: "Informatika: Dasar Basis Data",
    description: "Pengenalan tabel, baris, kolom, dan kunci utama basis data.",
    contextId: "db_basic",
    format: "MP3",
    mediaKind: "AUDIO",
    durationSec: 245,
    sizeBytes: 12_000_000,
    createdLabel: "25 Des 2026",
    status: "queued",
    sourceVerified: true,
    queuePosition: 1,
    errorMessage: null,
    job: {
      job_id: "job-preview-db-1",
      status: "queued",
      stage: null,
      progress: null,
      error_code: null,
    },
  },
  {
    id: "studio-preview-failed",
    title: "Rekaman Diskusi Tanpa Suara",
    topic: "Uji kondisi gagal permanen",
    description: "Contoh berkas audio tanpa ucapan Bahasa Indonesia.",
    contextId: "general",
    format: "WAV",
    mediaKind: "AUDIO",
    durationSec: 70,
    sizeBytes: 6_400_000,
    createdLabel: "24 Des 2026",
    status: "failed",
    sourceVerified: true,
    queuePosition: null,
    errorMessage: "Gagal: ucapan Bahasa Indonesia tidak terdeteksi (NO_SPEECH).",
    job: {
      job_id: "job-preview-failed-1",
      status: "failed",
      stage: "stt",
      progress: null,
      error_code: "NO_SPEECH",
    },
  },
]

const SERVER_SNAPSHOT: StudioPreviewAsset[] = INITIAL_STUDIO_PREVIEW_ASSETS

let memoryFallback: StudioPreviewAsset[] | null = null
let cachedRaw: string | null = null
let cachedAssets: StudioPreviewAsset[] = SERVER_SNAPSHOT
let storageSyncDirty = false
const sessionObjectUrls = new Map<string, string>()

function isContextId(value: unknown): value is LearningContextId {
  return typeof value === "string" && VALID_CONTEXT_IDS.has(value)
}

function sanitizeStoredAsset(input: unknown): StudioPreviewAsset | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null
  const raw = input as Record<string, unknown>
  if (typeof raw.id !== "string" || !raw.id.trim()) return null
  if (typeof raw.title !== "string" || !raw.title.trim()) return null

  const format: StudioMediaFormat =
    raw.format === "MP3" || raw.format === "WAV" ? raw.format : "MP4"
  const status: StudioAssetStatus =
    raw.status === "uploading" ||
    raw.status === "queued" ||
    raw.status === "processing" ||
    raw.status === "ready" ||
    raw.status === "failed" ||
    raw.status === "deleting"
      ? raw.status
      : "queued"

  const rawJob =
    raw.job && typeof raw.job === "object" && !Array.isArray(raw.job)
      ? (raw.job as Record<string, unknown>)
      : null

  const id = raw.id.trim()
  return {
    id,
    title: raw.title.trim().slice(0, 120),
    topic: typeof raw.topic === "string" ? raw.topic.trim().slice(0, 120) : "",
    description:
      typeof raw.description === "string"
        ? raw.description.trim().slice(0, 300)
        : "",
    contextId: isContextId(raw.contextId)
      ? raw.contextId
      : DEFAULT_LEARNING_CONTEXT,
    format,
    mediaKind: format === "MP4" ? "VIDEO" : "AUDIO",
    durationSec:
      typeof raw.durationSec === "number" && Number.isFinite(raw.durationSec)
        ? Math.max(1, Math.min(600, raw.durationSec))
        : 60,
    sizeBytes:
      typeof raw.sizeBytes === "number" && Number.isFinite(raw.sizeBytes)
        ? Math.max(1, raw.sizeBytes)
        : 1_000_000,
    createdLabel:
      typeof raw.createdLabel === "string" && raw.createdLabel.trim()
        ? raw.createdLabel.trim()
        : "Hari ini",
    status,
    sourceVerified: Boolean(raw.sourceVerified),
    queuePosition:
      typeof raw.queuePosition === "number" && Number.isFinite(raw.queuePosition)
        ? raw.queuePosition
        : null,
    errorMessage:
      typeof raw.errorMessage === "string" && raw.errorMessage.trim()
        ? raw.errorMessage.trim()
        : null,
    job: rawJob
      ? {
          job_id:
            typeof rawJob.job_id === "string" ? rawJob.job_id : `job-${id}`,
          status:
            rawJob.status === "queued" ||
            rawJob.status === "running" ||
            rawJob.status === "paused" ||
            rawJob.status === "ready" ||
            rawJob.status === "failed" ||
            rawJob.status === "cancelled"
              ? rawJob.status
              : "queued",
          stage:
            rawJob.stage === "validating" ||
            rawJob.stage === "extracting_audio" ||
            rawJob.stage === "stt" ||
            rawJob.stage === "translating" ||
            rawJob.stage === "saving_manifest"
              ? rawJob.stage
              : null,
          progress:
            typeof rawJob.progress === "number" &&
            Number.isFinite(rawJob.progress)
              ? rawJob.progress
              : null,
          error_code:
            typeof rawJob.error_code === "string"
              ? (rawJob.error_code as StudioErrorCode)
              : null,
        }
      : null,
    localMediaUrl: sessionObjectUrls.get(id),
  }
}

function parseStoredAssets(raw: string | null): StudioPreviewAsset[] {
  if (!raw) return SERVER_SNAPSHOT
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return SERVER_SNAPSHOT
    return parsed
      .map(sanitizeStoredAsset)
      .filter((item): item is StudioPreviewAsset => item !== null)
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

function writeAssets(next: StudioPreviewAsset[]): boolean {
  memoryFallback = next
  cachedAssets = next

  if (typeof window === "undefined") return true

  let persisted = false
  try {
    // Strip transient blob: URLs before serializing to localStorage
    const serializable = next.map((item) => ({
      ...item,
      localMediaUrl: undefined,
    }))
    const serialized = JSON.stringify(serializable)
    window.localStorage.setItem(STORAGE_KEY, serialized)
    cachedRaw = serialized
    storageSyncDirty = false
    persisted = true
  } catch {
    storageSyncDirty = true
  }

  window.dispatchEvent(new Event(UPDATE_EVENT))
  return persisted
}

export function isStudioPreviewStorageDegraded(): boolean {
  return storageSyncDirty
}

export function getStudioPreviewAssetsSnapshot(): StudioPreviewAsset[] {
  if (typeof window === "undefined") {
    return memoryFallback ?? SERVER_SNAPSHOT
  }
  if (storageSyncDirty && memoryFallback !== null) {
    return memoryFallback
  }
  const raw = readStorageRaw()
  if (raw === null) {
    if (memoryFallback !== null) return memoryFallback
    cachedRaw = null
    cachedAssets = SERVER_SNAPSHOT
    return cachedAssets
  }
  if (raw !== cachedRaw) {
    cachedRaw = raw
    cachedAssets = parseStoredAssets(raw)
    memoryFallback = cachedAssets
  }
  return cachedAssets
}

export function getServerStudioPreviewAssetsSnapshot(): StudioPreviewAsset[] {
  return SERVER_SNAPSHOT
}

export function subscribeStudioPreviewAssets(
  listener: () => void
): () => void {
  if (typeof window === "undefined") return () => {}
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== STORAGE_KEY) return
    if (storageSyncDirty) return
    if (event.key === null || event.newValue === null) {
      memoryFallback = null
      cachedRaw = null
      cachedAssets = SERVER_SNAPSHOT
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

export function canRetryStudioAsset(
  asset: StudioPreviewAsset,
  allAssets: readonly StudioPreviewAsset[]
): boolean {
  const hasOtherActiveJob = allAssets.some(
    (other) => other.id !== asset.id && isActiveStudioStatus(other.status)
  )
  return computeStudioCanRetry({
    status: asset.status,
    sourceVerified: asset.sourceVerified,
    errorCode: asset.job?.error_code ?? null,
    hasOtherActiveJob,
  })
}

export interface CreateStudioPreviewAssetInput {
  title: string
  topic?: string
  description?: string
  contextId: LearningContextId
  format: StudioMediaFormat
  durationSec?: number
  sizeBytes: number
  localMediaUrl?: string
  markReadyForPreview?: boolean
}

export function createStudioPreviewAsset(
  input: CreateStudioPreviewAssetInput
): StudioPreviewAsset {
  const current = getStudioPreviewAssetsSnapshot()
  const hasActiveJob = current.some((item) =>
    isActiveStudioStatus(item.status)
  )
  const id = `studio-local-${Date.now().toString(36)}`
  if (input.localMediaUrl) {
    sessionObjectUrls.set(id, input.localMediaUrl)
  }

  const readyNow = Boolean(input.markReadyForPreview)
  const status: StudioAssetStatus = readyNow
    ? "ready"
    : hasActiveJob
      ? "queued"
      : "processing"
  const queuedCount = current.filter((item) => item.status === "queued").length

  const created: StudioPreviewAsset = {
    id,
    title: input.title.trim().slice(0, 120),
    topic: input.topic?.trim().slice(0, 120) || "",
    description: input.description?.trim().slice(0, 300) || "",
    contextId: isContextId(input.contextId)
      ? input.contextId
      : DEFAULT_LEARNING_CONTEXT,
    format: input.format,
    mediaKind: input.format === "MP4" ? "VIDEO" : "AUDIO",
    durationSec: Math.max(5, Math.min(600, Math.round(input.durationSec ?? 32))),
    sizeBytes: Math.max(1, input.sizeBytes),
    createdLabel: "Baru saja",
    status,
    sourceVerified: true,
    queuePosition: status === "queued" ? queuedCount + 1 : null,
    errorMessage: null,
    job: readyNow
      ? {
          job_id: `job-${id}`,
          status: "ready",
          stage: "saving_manifest",
          progress: 100,
          error_code: null,
        }
      : {
          job_id: `job-${id}`,
          status: status === "queued" ? "queued" : "running",
          stage: status === "queued" ? null : "validating",
          progress: null,
          error_code: null,
        },
    localMediaUrl: input.localMediaUrl,
  }

  writeAssets([created, ...current])
  return created
}

export function retryStudioPreviewAsset(id: string): boolean {
  const current = getStudioPreviewAssetsSnapshot()
  const target = current.find((item) => item.id === id)
  if (!target || !canRetryStudioAsset(target, current)) {
    return false
  }
  const next = current.map((item) => {
    if (item.id !== id) return item
    return {
      ...item,
      status: "processing" as const,
      queuePosition: null,
      errorMessage: null,
      job: {
        job_id: `job-retry-${Date.now().toString(36)}`,
        status: "running" as const,
        stage: "validating" as const,
        progress: null,
        error_code: null,
      },
    }
  })
  writeAssets(next)
  return true
}

export function advanceStudioPreviewAssetToReady(id: string): void {
  const current = getStudioPreviewAssetsSnapshot()
  const next = current.map((item) => {
    if (item.id !== id) return item
    return {
      ...item,
      status: "ready" as const,
      queuePosition: null,
      errorMessage: null,
      job: {
        job_id: item.job?.job_id ?? `job-${id}`,
        status: "ready" as const,
        stage: "saving_manifest" as const,
        progress: 100,
        error_code: null,
      },
    }
  })
  writeAssets(next)
}

export function removeStudioPreviewAsset(id: string): void {
  const blobUrl = sessionObjectUrls.get(id)
  if (blobUrl && typeof URL !== "undefined") {
    try {
      URL.revokeObjectURL(blobUrl)
    } catch {
      // ignore
    }
    sessionObjectUrls.delete(id)
  }
  const current = getStudioPreviewAssetsSnapshot()
  writeAssets(current.filter((item) => item.id !== id))
}

export function findStudioPreviewAsset(
  id: string,
  assets: readonly StudioPreviewAsset[] = getStudioPreviewAssetsSnapshot()
): StudioPreviewAsset | null {
  return assets.find((item) => item.id === id) ?? null
}

export function resetStudioPreviewStoreForTests(): void {
  memoryFallback = null
  cachedRaw = null
  cachedAssets = SERVER_SNAPSHOT
  storageSyncDirty = false
  sessionObjectUrls.clear()
  if (typeof window !== "undefined") {
    try {
      window.localStorage.removeItem(STORAGE_KEY)
    } catch {
      // ignore
    }
  }
}
