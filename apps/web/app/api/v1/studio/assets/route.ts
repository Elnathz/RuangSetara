import {
  apiError,
  apiSuccess,
  createRequestId,
} from "@/lib/server/api-response"
import {
  STUDIO_COLLECTION_PAGE_SIZE,
  buildStudioAssetCursorOrFilter,
  listStudioAssetsForUser,
  parseStudioAssetCursor,
  type StudioAssetRecord,
  type StudioFailedJobErrorRow,
} from "@/lib/server/studio-assets-service"
import type { StudioAssetStatus } from "@/lib/server/studio-validation"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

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
    const cursorParam = url.searchParams.get("cursor")?.trim() ?? ""

    if (statusParam && !VALID_STATUS_FILTERS.has(statusParam as StudioAssetStatus)) {
      return apiError("INVALID_INPUT", "Filter status Studio tidak valid.", {
        status: 400,
        requestId,
      })
    }

    const cursor = cursorParam ? parseStudioAssetCursor(cursorParam) : null
    if (cursorParam && !cursor) {
      return apiError("INVALID_INPUT", "Kursor halaman koleksi Studio tidak valid.", {
        status: 400,
        requestId,
      })
    }

    const result = await listStudioAssetsForUser(
      {
        async fetchAssets() {
          let query = supabase
            .from("studio_assets")
            .select(
              "id, title, topic, description, context_id, source_format, bytes, duration_ms, status, source_verified_at, created_at, updated_at"
            )
            .eq("owner_id", user.id)
            .order("updated_at", { ascending: false })
            .order("id", { ascending: false })
            .limit(STUDIO_COLLECTION_PAGE_SIZE + 1)

          if (statusParam) {
            query = query.eq("status", statusParam)
          }

          if (search.length > 0) {
            const escaped = search
              .replace(/[\u0000-\u001f\u007f%_,()*"\\]/g, "")
              .slice(0, 80)
            if (escaped.length > 0) {
              query = query.or(`title.ilike.%${escaped}%,topic.ilike.%${escaped}%`)
            }
          }

          if (cursor) {
            query = query.or(buildStudioAssetCursorOrFilter(cursor))
          }

          const { data, error } = await query.returns<StudioAssetRecord[]>()
          if (error) throw error
          return data ?? []
        },
        async fetchFailedJobErrors(failedIds) {
          const { data, error } = await supabase
            .from("studio_jobs")
            .select("asset_id, status, error_code")
            .in("asset_id", failedIds)
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .returns<StudioFailedJobErrorRow[]>()
          if (error) throw error
          return data ?? []
        },
        async hasActiveJobForOwner() {
          const { data, error } = await supabase
            .from("studio_jobs")
            .select("id")
            .eq("owner_id", user.id)
            .in("status", ["queued", "running", "paused"])
            .limit(1)
            .returns<{ id: string }[]>()
          if (error) throw error
          return (data ?? []).length > 0
        },
      },
      { pageSize: STUDIO_COLLECTION_PAGE_SIZE }
    )

    return apiSuccess(result, { status: 200, requestId })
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
