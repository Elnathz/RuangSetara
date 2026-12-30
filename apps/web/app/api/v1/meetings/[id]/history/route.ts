import {
  apiError,
  createRequestId,
  isSameOriginRequest,
} from "@/lib/server/api-response"
import { isValidUuid } from "@/lib/server/meeting-validation"
import { mutationRateLimiter } from "@/lib/server/rate-limit"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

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
    return apiError("INVALID_INPUT", "ID pertemuan tidak valid.", {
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
        "Silakan masuk untuk menghapus riwayat pertemuan.",
        { status: 401, requestId }
      )
    }

    const rateCheck = mutationRateLimiter.check(`meetings_history:${user.id}`)
    if (!rateCheck.allowed) {
      return apiError(
        "RATE_LIMITED",
        "Terlalu banyak permintaan. Silakan tunggu sebentar.",
        {
          status: 429,
          retryable: true,
          requestId,
          headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
        }
      )
    }

    const { error } = await supabase.rpc("hide_meeting_history_self", {
      p_meeting_id: id,
    })

    if (error) {
      const msg = error.message ?? ""
      if (msg.includes("RESOURCE_NOT_FOUND")) {
        return apiError("RESOURCE_NOT_FOUND", "Pertemuan tidak ditemukan.", {
          status: 404,
          requestId,
        })
      }
      if (msg.includes("CONFLICT")) {
        return apiError(
          "CONFLICT",
          "Pertemuan yang sedang berlangsung tidak dapat dihapus dari riwayat.",
          { status: 409, requestId }
        )
      }
      return apiError("INTERNAL_ERROR", "Gagal menyembunyikan riwayat pertemuan.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    return new Response(null, {
      status: 204,
      headers: {
        "Cache-Control": "no-store",
        "X-Request-Id": requestId,
      },
    })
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
      "Terjadi gangguan saat menyembunyikan riwayat pertemuan.",
      { status: 500, retryable: true, requestId }
    )
  }
}
