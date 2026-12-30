import {
  apiError,
  apiSuccess,
  createRequestId,
  isSameOriginRequest,
} from "@/lib/server/api-response"
import { isValidUuid } from "@/lib/server/meeting-validation"
import { mutationRateLimiter } from "@/lib/server/rate-limit"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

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
      return apiError("AUTH_REQUIRED", "Silakan masuk untuk membatalkan pertemuan.", {
        status: 401,
        requestId,
      })
    }

    const rateCheck = mutationRateLimiter.check(`meetings_cancel:${user.id}`)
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

    const { data: existing, error: fetchError } = await supabase
      .from("meetings")
      .select("id, host_id, status")
      .eq("id", id)
      .maybeSingle<{ id: string; host_id: string; status: string }>()

    if (fetchError) {
      return apiError("INTERNAL_ERROR", "Gagal memeriksa status pertemuan.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    if (!existing) {
      return apiError("RESOURCE_NOT_FOUND", "Pertemuan tidak ditemukan.", {
        status: 404,
        requestId,
      })
    }

    if (existing.host_id !== user.id) {
      return apiError("FORBIDDEN", "Hanya host yang dapat membatalkan pertemuan.", {
        status: 403,
        requestId,
      })
    }

    if (existing.status === "cancelled") {
      return apiSuccess({ id: existing.id, status: "cancelled" }, { status: 200, requestId })
    }

    if (existing.status !== "scheduled") {
      return apiError(
        "CONFLICT",
        "Hanya pertemuan terjadwal yang dapat dibatalkan.",
        { status: 409, requestId }
      )
    }

    const { data: updated, error: updateError } = await supabase
      .from("meetings")
      .update({ status: "cancelled" })
      .eq("id", id)
      .eq("host_id", user.id)
      .eq("status", "scheduled")
      .select("id, status, updated_at")
      .single<{ id: string; status: string; updated_at: string }>()

    if (updateError || !updated) {
      return apiError("CONFLICT", "Pertemuan tidak dapat dibatalkan pada status saat ini.", {
        status: 409,
        requestId,
      })
    }

    return apiSuccess(updated, { status: 200, requestId })
  } catch (err) {
    if (err instanceof SupabaseConfigError) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Layanan basis data belum dikonfigurasi pada server.",
        { status: 503, retryable: true, requestId }
      )
    }
    return apiError("INTERNAL_ERROR", "Terjadi gangguan saat membatalkan pertemuan.", {
      status: 500,
      retryable: true,
      requestId,
    })
  }
}
