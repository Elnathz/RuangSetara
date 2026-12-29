import {
  apiError,
  apiSuccess,
  createRequestId,
} from "@/lib/server/api-response"
import {
  computeCanRetry,
  type StudioAssetStatus,
} from "@/lib/server/studio-validation"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

interface AssetListRow {
  id: string
  title: string
  topic: string | null
  description: string | null
  context_id: string
  source_format: string
  bytes: number
  duration_ms: number | null
  status: StudioAssetStatus
  created_at: string
  updated_at: string
}

const VALID_STATUS_FILTERS = new Set<StudioAssetStatus>([
  "uploading",
  "queued",
  "processing",
  "ready",
  "failed",
  "deleting",
])

export async function GET(request: Request): Promise<Response> {
  const requestId = createRequestId()

  try {
    const supabase = await createSupabaseServerClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return apiError(
        "AUTH_REQUIRED",
        "Silakan masuk untuk melihat koleksi Studio.",
        { status: 401, requestId }
      )
    }

    const url = new URL(request.url)
    const search = url.searchParams.get("search")?.trim() ?? ""
    const statusParam = url.searchParams.get("status")?.trim() ?? ""

    let query = supabase
      .from("studio_assets")
      .select(
        "id, title, topic, description, context_id, source_format, bytes, duration_ms, status, created_at, updated_at"
      )
      .order("created_at", { ascending: false })
      .limit(50)

    if (statusParam) {
      if (!VALID_STATUS_FILTERS.has(statusParam as StudioAssetStatus)) {
        return apiError("INVALID_INPUT", "Filter status Studio tidak valid.", {
          status: 400,
          requestId,
        })
      }
      query = query.eq("status", statusParam)
    }

    if (search.length > 0) {
      const escaped = search.replace(/[%_,()*\\]/g, "").slice(0, 80)
      if (escaped.length > 0) {
        query = query.or(`title.ilike.%${escaped}%,topic.ilike.%${escaped}%`)
      }
    }

    const { data: rows, error } = await query.returns<AssetListRow[]>()
    if (error) {
      return apiError("INTERNAL_ERROR", "Gagal memuat koleksi Studio.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    const failedIds = (rows ?? [])
      .filter((r) => r.status === "failed")
      .map((r) => r.id)

    const latestErrorByAsset = new Map<string, string | null>()
    if (failedIds.length > 0) {
      const { data: jobRows, error: jobError } = await supabase
        .from("studio_jobs")
        .select("asset_id, error_code")
        .in("asset_id", failedIds)
        .order("created_at", { ascending: false })
        .returns<{ asset_id: string; error_code: string | null }[]>()

      if (jobError) {
        return apiError("INTERNAL_ERROR", "Gagal memuat status pemrosesan Studio.", {
          status: 500,
          retryable: true,
          requestId,
        })
      }

      for (const job of jobRows ?? []) {
        if (!latestErrorByAsset.has(job.asset_id)) {
          latestErrorByAsset.set(job.asset_id, job.error_code)
        }
      }
    }

    const assets = (rows ?? []).map((row) => ({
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
        hasSource: row.status !== "deleting",
      }),
      created_at: row.created_at,
      updated_at: row.updated_at,
    }))

    return apiSuccess({ assets }, { status: 200, requestId })
  } catch (err) {
    if (err instanceof SupabaseConfigError) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Layanan basis data belum dikonfigurasi pada server.",
        { status: 503, retryable: true, requestId }
      )
    }
    return apiError("INTERNAL_ERROR", "Terjadi gangguan saat memuat koleksi Studio.", {
      status: 500,
      retryable: true,
      requestId,
    })
  }
}
