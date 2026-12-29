import {
  apiError,
  apiSuccess,
  createRequestId,
  isSameOriginRequest,
  parseJsonBody,
} from "@/lib/server/api-response"
import { isValidUuid } from "@/lib/server/meeting-validation"
import { mutationRateLimiter } from "@/lib/server/rate-limit"
import {
  computeCanRetry,
  validateStudioAssetPatchInput,
} from "@/lib/server/studio-validation"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

interface AssetDetailRow {
  id: string
  title: string
  topic: string | null
  description: string | null
  context_id: string
  source_format: string
  bytes: number
  duration_ms: number | null
  status: string
  source_verified_at: string | null
  created_at: string
  updated_at: string
}

interface LatestJobRow {
  id: string
  status: string
  stage: string | null
  progress: number | null
  error_code: string | null
}

export async function GET(
  _request: Request,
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

  try {
    const supabase = await createSupabaseServerClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return apiError(
        "AUTH_REQUIRED",
        "Silakan masuk untuk melihat detail materi Studio.",
        { status: 401, requestId }
      )
    }

    const { data: asset, error: assetError } = await supabase
      .from("studio_assets")
      .select(
        "id, title, topic, description, context_id, source_format, bytes, duration_ms, status, source_verified_at, created_at, updated_at"
      )
      .eq("id", id)
      .maybeSingle<AssetDetailRow>()

    if (assetError) {
      return apiError("INTERNAL_ERROR", "Gagal memuat detail materi Studio.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    if (!asset) {
      return apiError("RESOURCE_NOT_FOUND", "Materi Studio tidak ditemukan.", {
        status: 404,
        requestId,
      })
    }

    const [
      { data: latestJob, error: jobError },
      { data: activeJobs, error: activeJobError },
    ] = await Promise.all([
      supabase
        .from("studio_jobs")
        .select("id, status, stage, progress, error_code")
        .eq("asset_id", id)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .limit(1)
        .maybeSingle<LatestJobRow>(),
      asset.status === "failed"
        ? supabase
            .from("studio_jobs")
            .select("id")
            .eq("owner_id", user.id)
            .neq("asset_id", id)
            .in("status", ["queued", "running", "paused"])
            .limit(1)
            .returns<{ id: string }[]>()
        : Promise.resolve({ data: [] as { id: string }[], error: null }),
    ])

    if (jobError || activeJobError) {
      return apiError("INTERNAL_ERROR", "Gagal memuat status pemrosesan Studio.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    const canRetry = computeCanRetry({
      status: asset.status,
      errorCode: latestJob?.error_code ?? null,
      sourceVerified: asset.source_verified_at !== null,
      hasOtherActiveJob: (activeJobs ?? []).length > 0,
    })

    // studio-v1.md contract: never leak lease_until, checkpoint_key, or internal file paths.
    return apiSuccess(
      {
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
      },
      { status: 200, requestId }
    )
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
      "Terjadi gangguan saat memuat detail materi Studio.",
      { status: 500, retryable: true, requestId }
    )
  }
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<Response> {
  const requestId = createRequestId()

  if (!isSameOriginRequest(request)) {
    return apiError("FORBIDDEN", "Permintaan lintas asal tidak diizinkan.", {
      status: 403,
      requestId,
    })
  }

  const { id } = await context.params
  if (!isValidUuid(id)) {
    return apiError("INVALID_INPUT", "ID materi Studio tidak valid.", {
      status: 400,
      requestId,
    })
  }

  const parsed = await parseJsonBody(request)
  if (!parsed.ok) {
    return apiError("INVALID_INPUT", "Isi permintaan harus berupa JSON yang valid.", {
      status: 400,
      requestId,
    })
  }

  const validated = validateStudioAssetPatchInput(parsed.value)
  if (!validated.ok) {
    return apiError(validated.code, validated.message, {
      status: validated.status,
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
      return apiError("AUTH_REQUIRED", "Silakan masuk untuk mengubah materi Studio.", {
        status: 401,
        requestId,
      })
    }

    const rateCheck = mutationRateLimiter.check(`studio:patch:${user.id}`)
    if (!rateCheck.allowed) {
      return apiError(
        "RATE_LIMITED",
        "Terlalu banyak pembaruan materi. Silakan tunggu sebentar.",
        {
          status: 429,
          retryable: true,
          requestId,
          headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
        }
      )
    }

    const { data: updated, error } = await supabase
      .from("studio_assets")
      .update(validated.data)
      .eq("id", id)
      .eq("owner_id", user.id)
      .select(
        "id, title, topic, description, context_id, source_format, bytes, duration_ms, status, updated_at"
      )
      .maybeSingle<Omit<AssetDetailRow, "created_at" | "source_verified_at">>()

    if (error) {
      return apiError("INTERNAL_ERROR", "Gagal memperbarui materi Studio.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    if (!updated) {
      return apiError("RESOURCE_NOT_FOUND", "Materi Studio tidak ditemukan.", {
        status: 404,
        requestId,
      })
    }

    return apiSuccess(
      {
        asset_id: updated.id,
        title: updated.title,
        topic: updated.topic,
        description: updated.description,
        context_id: updated.context_id,
        status: updated.status,
        updated_at: updated.updated_at,
      },
      { status: 200, requestId }
    )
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
      "Terjadi gangguan saat memperbarui materi Studio.",
      { status: 500, retryable: true, requestId }
    )
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<Response> {
  const requestId = createRequestId()

  if (!isSameOriginRequest(request)) {
    return apiError("FORBIDDEN", "Permintaan lintas asal tidak diizinkan.", {
      status: 403,
      requestId,
    })
  }

  const { id } = await context.params
  if (!isValidUuid(id)) {
    return apiError("INVALID_INPUT", "ID materi Studio tidak valid.", {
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
      return apiError("AUTH_REQUIRED", "Silakan masuk untuk menghapus materi Studio.", {
        status: 401,
        requestId,
      })
    }

    const rateCheck = mutationRateLimiter.check(`studio:delete:${user.id}`)
    if (!rateCheck.allowed) {
      return apiError(
        "RATE_LIMITED",
        "Terlalu banyak permintaan hapus. Silakan tunggu sebentar.",
        {
          status: 429,
          retryable: true,
          requestId,
          headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
        }
      )
    }

    const { data, error } = await supabase
      .rpc("soft_delete_studio_asset", { p_asset_id: id })
      .returns<{ asset_id: string; status: string }[]>()

    if (error) {
      if ((error.message ?? "").includes("RESOURCE_NOT_FOUND")) {
        return apiError("RESOURCE_NOT_FOUND", "Materi Studio tidak ditemukan.", {
          status: 404,
          requestId,
        })
      }
      return apiError("INTERNAL_ERROR", "Gagal menghapus materi Studio.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    const row = Array.isArray(data) ? data[0] : null
    return apiSuccess(
      {
        asset_id: row?.asset_id ?? id,
        status: row?.status ?? "deleting",
      },
      { status: 202, requestId }
    )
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
      "Terjadi gangguan saat menghapus materi Studio.",
      { status: 500, retryable: true, requestId }
    )
  }
}
