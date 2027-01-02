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
  verifyStudioSourceViaAi,
} from "@/lib/server/studio-queue"
import {
  SupabaseConfigError,
  createSupabaseAdminClient,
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

    // Verify actual source file availability on the private media volume before
    // accepting retry (packages/contracts/studio-v1.md:18).
    const { data: assetRow, error: assetLookupError } = await supabase
      .from("studio_assets")
      .select("id, source_key, status, source_verified_at")
      .eq("id", id)
      .eq("owner_id", user.id)
      .is("deleted_at", null)
      .maybeSingle<{
        id: string
        source_key: string | null
        status: string
        source_verified_at: string | null
      }>()

    if (assetLookupError) {
      return apiError(
        "INTERNAL_ERROR",
        "Gagal memeriksa ketersediaan sumber materi Studio.",
        { status: 500, retryable: true, requestId }
      )
    }

    if (!assetRow || assetRow.status === "deleting") {
      return apiError("RESOURCE_NOT_FOUND", "Materi Studio tidak ditemukan.", {
        status: 404,
        requestId,
      })
    }

    // Check idempotency replay first so replaying an existing Idempotency-Key does not
    // fail on transient AI volume checks; for any new retry attempt, strictly require
    // status='failed' + verified source and verify actual disk availability before RPC.
    const { data: existingIdemJob, error: existingIdemError } = await supabase
      .from("studio_jobs")
      .select("id, asset_id")
      .eq("owner_id", user.id)
      .eq("idempotency_key", idem.key)
      .maybeSingle<{ id: string; asset_id: string }>()

    if (existingIdemError) {
      return apiError(
        "INTERNAL_ERROR",
        "Gagal memeriksa kunci idempotensi ulang proses Studio.",
        { status: 500, retryable: true, requestId }
      )
    }

    const isIdempotencyReplay = existingIdemJob !== null

    if (!isIdempotencyReplay) {
      if (assetRow.status !== "failed") {
        return apiError(
          "CONFLICT",
          "Hanya materi Studio dengan status gagal yang dapat diproses ulang.",
          { status: 409, retryable: false, requestId }
        )
      }
      if (assetRow.source_verified_at === null) {
        return apiError(
          "CONFLICT",
          "Sumber materi belum terverifikasi. Unggah ulang berkas baru.",
          { status: 409, retryable: false, requestId }
        )
      }

      const sourceCheck = await verifyStudioSourceViaAi(assetRow.source_key, {
        requestId,
      })
      if (!sourceCheck.ok) {
        if (sourceCheck.kind === "missing") {
          return apiError(
            "CONFLICT",
            "Berkas sumber materi sudah tidak tersedia di penyimpanan. Unggah ulang berkas baru.",
            { status: 409, retryable: false, requestId }
          )
        }
        return apiError(
          "PROVIDER_UNAVAILABLE",
          "Layanan penyimpanan media sementara tidak dapat dijangkau. Coba lagi sebentar.",
          { status: 503, retryable: true, requestId }
        )
      }
    }

    const admin = createSupabaseAdminClient()
    const { data: rows, error: rpcError } = await admin
      .rpc("retry_studio_asset", {
        p_asset_id: id,
        p_owner_id: user.id,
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
