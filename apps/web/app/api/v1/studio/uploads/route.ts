import { randomUUID } from "node:crypto"
import {
  apiError,
  apiSuccess,
  createRequestId,
  isSameOriginRequest,
  parseJsonBody,
} from "@/lib/server/api-response"
import { uploadInitRateLimiter } from "@/lib/server/rate-limit"
import {
  MAX_STUDIO_DURATION_MS,
  MAX_STUDIO_UPLOAD_BYTES,
  UPLOAD_TOKEN_TTL_MS,
  UploadSigningConfigError,
  getUploadSigningKey,
  signUploadCapabilityToken,
  validateStudioUploadInitInput,
} from "@/lib/server/studio-validation"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

interface ReserveUploadRow {
  asset_id: string
  context_id: string
  status: string
}

export async function POST(request: Request): Promise<Response> {
  const requestId = createRequestId()

  if (!isSameOriginRequest(request)) {
    return apiError("FORBIDDEN", "Permintaan lintas asal tidak diizinkan.", {
      status: 403,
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
        "Silakan masuk untuk mengunggah materi Studio.",
        { status: 401, requestId }
      )
    }

    const rateCheck = uploadInitRateLimiter.check(`studio:upload:${user.id}`)
    if (!rateCheck.allowed) {
      return apiError(
        "RATE_LIMITED",
        "Terlalu banyak inisialisasi unggahan. Silakan coba lagi sebentar lagi.",
        {
          status: 429,
          retryable: true,
          requestId,
          headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
        }
      )
    }

    const parsed = await parseJsonBody(request)
    if (!parsed.ok) {
      return apiError("INVALID_INPUT", "Isi permintaan harus berupa JSON yang valid.", {
        status: 400,
        requestId,
      })
    }

    const validated = validateStudioUploadInitInput(parsed.value)
    if (!validated.ok) {
      return apiError(validated.code, validated.message, {
        status: validated.status,
        requestId,
      })
    }

    // Fail fast before reserving disk capacity if signing key is missing.
    getUploadSigningKey()

    const { data, error } = await supabase
      .rpc("reserve_studio_upload", {
        p_title: validated.data.title,
        p_topic: validated.data.topic,
        p_description: validated.data.description,
        p_context_id: validated.data.context_id,
        p_original_name: validated.data.original_name,
        p_source_format: validated.data.format,
        p_bytes: validated.data.bytes,
      })
      .returns<ReserveUploadRow[]>()

    if (error) {
      const msg = error.message ?? ""
      if (msg.includes("UPLOAD_LIMIT_REACHED")) {
        return apiError(
          "RATE_LIMITED",
          "Anda masih memiliki 3 unggahan yang belum selesai. Tunggu atau hapus unggahan lama terlebih dahulu.",
          { status: 429, retryable: true, requestId }
        )
      }
      if (msg.includes("STORAGE_CAPACITY")) {
        return apiError(
          "STORAGE_CAPACITY",
          "Kapasitas penyimpanan server sementara penuh. Silakan coba lagi nanti.",
          { status: 503, retryable: true, requestId }
        )
      }
      if (msg.includes("UPLOAD_TOO_LARGE")) {
        return apiError(
          "UPLOAD_TOO_LARGE",
          "Ukuran file melebihi batas maksimal 150 MB.",
          { status: 413, requestId }
        )
      }
      return apiError("INTERNAL_ERROR", "Gagal menyiapkan ruang unggahan Studio.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    const row = Array.isArray(data) ? data[0] : null
    if (!row) {
      return apiError("INTERNAL_ERROR", "Data reservasi unggahan tidak tersedia.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    const expMs = Date.now() + UPLOAD_TOKEN_TTL_MS
    const uploadToken = signUploadCapabilityToken({
      jti: randomUUID(),
      asset_id: row.asset_id,
      owner_id: user.id,
      format: validated.data.format,
      max_bytes: validated.data.bytes,
      exp_ms: expMs,
    })

    return apiSuccess(
      {
        asset_id: row.asset_id,
        context_id: row.context_id,
        status: row.status,
        upload_url: `/uploads/${row.asset_id}`,
        upload_token: uploadToken,
        max_bytes: MAX_STUDIO_UPLOAD_BYTES,
        max_duration_ms: MAX_STUDIO_DURATION_MS,
        expires_at: new Date(expMs).toISOString(),
      },
      { status: 201, requestId }
    )
  } catch (err) {
    if (err instanceof UploadSigningConfigError || err instanceof SupabaseConfigError) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Layanan unggahan Studio belum dikonfigurasi pada server.",
        { status: 503, retryable: true, requestId }
      )
    }
    return apiError(
      "INTERNAL_ERROR",
      "Terjadi gangguan saat menyiapkan unggahan Studio.",
      { status: 500, retryable: true, requestId }
    )
  }
}
