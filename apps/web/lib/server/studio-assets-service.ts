import { isValidUuid } from "./meeting-validation.ts"
import {
  computeCanRetry,
  type StudioAssetStatus,
} from "./studio-validation.ts"

// TDD §12.3: Collection page size is 20, sorted by updated_at DESC, id DESC.
export const STUDIO_COLLECTION_PAGE_SIZE = 20

const ISO_TIMESTAMP_RE =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(?:Z|[+-]\d{2}:\d{2})$/
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/

function isValidIsoCalendarTimestamp(value: string): boolean {
  const match = ISO_TIMESTAMP_RE.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  const hour = Number(match[4])
  const minute = Number(match[5])
  const second = Number(match[6])
  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return false
  }
  const utcCheck = new Date(Date.UTC(year, month - 1, day))
  if (
    utcCheck.getUTCFullYear() !== year ||
    utcCheck.getUTCMonth() !== month - 1 ||
    utcCheck.getUTCDate() !== day
  ) {
    return false
  }
  return !Number.isNaN(Date.parse(value))
}

export interface StudioAssetCursor {
  updated_at: string
  id: string
}

export function encodeStudioAssetCursor(cursor: StudioAssetCursor): string {
  const payload = JSON.stringify({
    updated_at: cursor.updated_at,
    id: cursor.id,
  })
  return Buffer.from(payload, "utf8").toString("base64url")
}

export function parseStudioAssetCursor(raw: string): StudioAssetCursor | null {
  const trimmed = raw.trim()
  if (trimmed.length === 0 || trimmed.length > 256 || !BASE64URL_RE.test(trimmed)) {
    return null
  }
  try {
    const decoded = Buffer.from(trimmed, "base64url").toString("utf8")
    const parsed: unknown = JSON.parse(decoded)
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return null
    }
    const obj = parsed as Record<string, unknown>
    const keys = Object.keys(obj)
    if (keys.length !== 2 || !("updated_at" in obj) || !("id" in obj)) {
      return null
    }
    if (typeof obj.updated_at !== "string" || typeof obj.id !== "string") {
      return null
    }
    if (!isValidIsoCalendarTimestamp(obj.updated_at)) {
      return null
    }
    if (!isValidUuid(obj.id)) {
      return null
    }
    return { updated_at: obj.updated_at, id: obj.id }
  } catch {
    return null
  }
}

export function buildStudioAssetCursorOrFilter(cursor: StudioAssetCursor): string {
  return `updated_at.lt.${cursor.updated_at},and(updated_at.eq.${cursor.updated_at},id.lt.${cursor.id})`
}

export interface StudioAssetRecord {
  id: string
  title: string
  topic: string | null
  description: string | null
  context_id: string
  source_format: string
  bytes: number
  duration_ms: number | null
  status: StudioAssetStatus | string
  source_verified_at: string | null
  created_at: string
  updated_at: string
}

export interface StudioLatestJobRecord {
  id: string
  status: string
  stage: string | null
  progress: number | null
  error_code: string | null
}

export interface StudioFailedJobErrorRow {
  asset_id: string
  status: string
  error_code: string | null
}

export interface StudioAssetListItem {
  asset_id: string
  title: string
  topic: string | null
  description: string | null
  context_id: string
  source_format: string
  bytes: number
  duration_ms: number | null
  status: StudioAssetStatus | string
  can_retry: boolean
  created_at: string
  updated_at: string
}

export interface StudioAssetDetailPayload extends StudioAssetListItem {
  job: {
    job_id: string
    status: string
    stage: string | null
    progress: number | null
    error_code: string | null
  } | null
}

export interface StudioAssetsListAdapter {
  fetchAssets(): Promise<StudioAssetRecord[]>
  fetchFailedJobErrors(failedAssetIds: string[]): Promise<StudioFailedJobErrorRow[]>
  hasActiveJobForOwner(): Promise<boolean>
}

export interface StudioAssetDetailAdapter {
  fetchAsset(): Promise<StudioAssetRecord | null>
  fetchLatestJob(): Promise<StudioLatestJobRecord | null>
  hasActiveJobForOwner(): Promise<boolean>
}

export async function listStudioAssetsForUser(
  adapter: StudioAssetsListAdapter,
  options: { pageSize?: number } = {}
): Promise<{ assets: StudioAssetListItem[]; next_cursor: string | null }> {
  const pageSize =
    options.pageSize && options.pageSize > 0
      ? options.pageSize
      : STUDIO_COLLECTION_PAGE_SIZE

  const fetched = await adapter.fetchAssets()
  const hasMore = fetched.length > pageSize
  const rows = hasMore ? fetched.slice(0, pageSize) : fetched

  const failedIds = rows
    .filter((r) => r.status === "failed")
    .map((r) => r.id)

  const latestErrorByAsset = new Map<string, string | null>()
  let hasActiveJobForOwner = false

  if (failedIds.length > 0) {
    const [jobRows, activeFlag] = await Promise.all([
      adapter.fetchFailedJobErrors(failedIds),
      adapter.hasActiveJobForOwner(),
    ])
    hasActiveJobForOwner = activeFlag
    for (const job of jobRows) {
      if (!latestErrorByAsset.has(job.asset_id)) {
        latestErrorByAsset.set(
          job.asset_id,
          job.status === "failed" ? job.error_code : null
        )
      }
    }
  }

  // studio-v1.md contract: never leak source_verified_at, source_key, lease_until, or checkpoint_key.
  const assets: StudioAssetListItem[] = rows.map((row) => ({
    asset_id: row.id,
    title: row.title,
    topic: row.topic,
    description: row.description,
    context_id: row.context_id,
    source_format: row.source_format,
    bytes: row.bytes,
    duration_ms: row.duration_ms,
    status: row.status,
    can_retry: computeCanRetry({
      status: row.status,
      errorCode: latestErrorByAsset.get(row.id) ?? null,
      sourceVerified: row.source_verified_at !== null,
      hasOtherActiveJob: hasActiveJobForOwner,
    }),
    created_at: row.created_at,
    updated_at: row.updated_at,
  }))

  const lastRow = rows[rows.length - 1]
  const next_cursor =
    hasMore && lastRow
      ? encodeStudioAssetCursor({
          updated_at: lastRow.updated_at,
          id: lastRow.id,
        })
      : null

  return { assets, next_cursor }
}

export async function getStudioAssetDetailForUser(
  adapter: StudioAssetDetailAdapter
): Promise<StudioAssetDetailPayload | null> {
  const asset = await adapter.fetchAsset()
  if (!asset) {
    return null
  }

  const [latestJob, hasActiveJob] = await Promise.all([
    adapter.fetchLatestJob(),
    asset.status === "failed"
      ? adapter.hasActiveJobForOwner()
      : Promise.resolve(false),
  ])

  const canRetry = computeCanRetry({
    status: asset.status,
    errorCode: latestJob?.status === "failed" ? latestJob.error_code : null,
    sourceVerified: asset.source_verified_at !== null,
    hasOtherActiveJob: hasActiveJob,
  })

  // studio-v1.md contract: never leak source_verified_at, source_key, lease_until, or checkpoint_key.
  return {
    asset_id: asset.id,
    title: asset.title,
    topic: asset.topic,
    description: asset.description,
    context_id: asset.context_id,
    source_format: asset.source_format,
    bytes: asset.bytes,
    duration_ms: asset.duration_ms,
    status: asset.status,
    can_retry: canRetry,
    job: latestJob
      ? {
          job_id: latestJob.id,
          status: latestJob.status,
          stage: latestJob.stage,
          progress: latestJob.progress,
          error_code: latestJob.error_code,
        }
      : null,
    created_at: asset.created_at,
    updated_at: asset.updated_at,
  }
}
