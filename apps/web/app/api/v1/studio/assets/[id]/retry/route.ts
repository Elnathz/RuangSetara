import {
  apiError,
  apiSuccess,
  createRequestId,
  isSameOriginRequest,
} from "@/lib/server/api-response"
import { isValidUuid } from "@/lib/server/meeting-validation"
import { mutationRateLimiter } from "@/lib/server/rate-limit"
import {
  mapStudioRetryRpcError,
  parseRetryIdempotencyKey,
} from "@/lib/server/studio-queue"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
  ensureUserProfile,
} from "@/lib/server/supabase"

interface RetryStudioRpcRow {
  job_id: string
  asset_id: string
  status: string
  context_id: string
  was_existing: boolean
}

export async function POST(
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

  const idem = parseRetryIdempotencyKey(request.headers.get("idempotency-key"))
  if (!idem.ok) {
    return apiError("INVALID_INPUT", idem.message, {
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
        "Silakan masuk untuk mencoba ulang pemrosesan materi.",
        { status: 401, requestId }
      )
    }

    const limit = mutationRateLimiter.check(`studio-retry:${user.id}`)
    if (!limit.allowed) {
      return apiError(
        "RATE_LIMITED",
        "Terlalu banyak permintaan coba ulang. Coba lagi sebentar.",
        {
          status: 429,
          retryable: true,
          requestId,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        }
      )
    }

    await ensureUserProfile(supabase, user)

    const { data: rows, error: rpcError } = await supabase
      .rpc("retry_studio_asset", {
        p_asset_id: id,
        p_idempotency_key: idem.key,
      })
      .returns<RetryStudioRpcRow[]>()

    if (rpcError) {
      const mapped = mapStudioRetryRpcError(rpcError.message)
      return apiError(mapped.code, mapped.message, {
        status: mapped.status,
        retryable: mapped.retryable,
        requestId,
      })
    }

    const row = Array.isArray(rows) ? rows[0] : null
    if (!row) {
      return apiError(
        "INTERNAL_ERROR",
        "Gagal menjadwalkan ulang pemrosesan materi Studio.",
        { status: 500, retryable: true, requestId }
      )
    }

    return apiSuccess(
      {
        job_id: row.job_id,
        asset_id: row.asset_id,
        status: row.status,
        context_id: row.context_id,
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
      "Terjadi gangguan saat mencoba ulang pemrosesan materi Studio.",
      { status: 500, retryable: true, requestId }
    )
  }
}
