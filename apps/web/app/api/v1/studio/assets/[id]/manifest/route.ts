import {
  apiError,
  apiSuccess,
  createRequestId,
} from "@/lib/server/api-response"
import { isValidUuid } from "@/lib/server/meeting-validation"
import {
  buildStudioManifestPayload,
  parseManifestVersionParam,
  type StudioResultRow,
  type StudioSegmentRow,
} from "@/lib/server/studio-queue"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

interface StudioAssetManifestLookup {
  id: string
  context_id: string
  status: string
  current_result_id: string | null
}

export async function GET(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<Response> {
  const requestId = createRequestId()

  const { id } = await context.params
  if (!isValidUuid(id)) {
    return apiError("INVALID_INPUT", "ID materi Studio tidak valid.", {
      status: 400,
      requestId,
    })
  }

  const url = new URL(request.url)
  const parsedVersion = parseManifestVersionParam(url.searchParams.get("version"))
  if (!parsedVersion.ok) {
    return apiError("INVALID_INPUT", parsedVersion.message, {
      status: 400,
      requestId,
    })
  }

  try {
    const supabase = await createSupabaseServerClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return apiError(
        "AUTH_REQUIRED",
        "Silakan masuk untuk membuka manifest materi Studio.",
        { status: 401, requestId }
      )
    }

    const { data: asset, error: assetError } = await supabase
      .from("studio_assets")
      .select("id, context_id, status, current_result_id")
      .eq("id", id)
      .eq("owner_id", user.id)
      .is("deleted_at", null)
      .maybeSingle<StudioAssetManifestLookup>()

    if (assetError) {
      return apiError(
        "INTERNAL_ERROR",
        "Gagal memeriksa materi Studio.",
        { status: 500, retryable: true, requestId }
      )
    }

    if (!asset || asset.status === "deleting") {
      return apiError("RESOURCE_NOT_FOUND", "Materi Studio tidak ditemukan.", {
        status: 404,
        requestId,
      })
    }

    let resultQuery = supabase
      .from("studio_results")
      .select(
        "id, asset_id, version, engine_version, glossary_version, library_version, rig_version, duration_ms"
      )
      .eq("asset_id", asset.id)

    if (parsedVersion.version !== null) {
      resultQuery = resultQuery.eq("version", parsedVersion.version)
    } else if (asset.current_result_id) {
      resultQuery = resultQuery.eq("id", asset.current_result_id)
    } else {
      const isPendingProcessing =
        asset.status === "uploading" ||
        asset.status === "queued" ||
        asset.status === "processing"
      return apiError(
        "CONFLICT",
        "Manifest hasil materi Studio belum tersedia.",
        { status: 409, retryable: isPendingProcessing, requestId }
      )
    }

    const { data: result, error: resultError } =
      await resultQuery.maybeSingle<StudioResultRow>()

    if (resultError) {
      return apiError(
        "INTERNAL_ERROR",
        "Gagal memuat versi hasil materi Studio.",
        { status: 500, retryable: true, requestId }
      )
    }

    if (!result) {
      return apiError(
        parsedVersion.version !== null ? "RESOURCE_NOT_FOUND" : "CONFLICT",
        parsedVersion.version !== null
          ? "Versi manifest materi Studio tidak ditemukan."
          : "Manifest hasil materi Studio belum tersedia.",
        {
          status: parsedVersion.version !== null ? 404 : 409,
          retryable: parsedVersion.version === null,
          requestId,
        }
      )
    }

    const { data: segmentRows, error: segmentsError } = await supabase
      .from("studio_segments")
      .select("id, seq, start_ms, end_ms, text_id, mode, timeline_json")
      .eq("result_id", result.id)
      .order("seq", { ascending: true })
      .returns<StudioSegmentRow[]>()

    if (segmentsError) {
      return apiError(
        "INTERNAL_ERROR",
        "Gagal memuat segmen manifest materi Studio.",
        { status: 500, retryable: true, requestId }
      )
    }

    if (!segmentRows || segmentRows.length === 0) {
      return apiError(
        "RESOURCE_NOT_FOUND",
        "Manifest materi Studio tidak ditemukan atau sedang dihapus.",
        { status: 404, requestId }
      )
    }

    const manifest = buildStudioManifestPayload({
      assetId: asset.id,
      contextId: asset.context_id,
      result,
      segments: segmentRows,
    })

    return apiSuccess(manifest, { status: 200, requestId })
  } catch (err) {
    if (err instanceof SupabaseConfigError) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Layanan basis data belum dikonfigurasi pada server.",
        { status: 503, retryable: true, requestId }
      )
    }
    return apiError(
      "INTERNAL_ERROR",
      "Terjadi gangguan saat memuat manifest materi Studio.",
      { status: 500, retryable: true, requestId }
    )
  }
}
