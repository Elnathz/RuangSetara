import {
  apiError,
  apiSuccess,
  createRequestId,
  isSameOriginRequest,
  parseJsonBody,
} from "@/lib/server/api-response"
import {
  isValidUuid,
  validatePatchMeetingInput,
} from "@/lib/server/meeting-validation"
import { mutationRateLimiter } from "@/lib/server/rate-limit"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

interface MeetingRow {
  id: string
  host_id: string
  code: string
  title: string
  description: string | null
  context_id: string
  scheduled_at: string | null
  planned_minutes: number | null
  status: string
  updated_at: string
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
    return apiError("INVALID_INPUT", "ID pertemuan tidak valid.", {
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

  const validated = validatePatchMeetingInput(parsed.value)
  if (!validated.ok) {
    return apiError("INVALID_INPUT", validated.message, {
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
      return apiError("AUTH_REQUIRED", "Silakan masuk untuk mengubah pertemuan.", {
        status: 401,
        requestId,
      })
    }

    const rateCheck = mutationRateLimiter.check(`meetings_patch:${user.id}`)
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
      return apiError("INTERNAL_ERROR", "Gagal memeriksa data pertemuan.", {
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
      return apiError("FORBIDDEN", "Hanya host yang dapat mengubah jadwal pertemuan.", {
        status: 403,
        requestId,
      })
    }

    if (existing.status !== "scheduled") {
      return apiError(
        "CONFLICT",
        "Pertemuan hanya dapat diubah sebelum dimulai (status terjadwal).",
        { status: 409, requestId }
      )
    }

    const { data: updated, error: updateError } = await supabase
      .from("meetings")
      .update(validated.data)
      .eq("id", id)
      .eq("host_id", user.id)
      .eq("status", "scheduled")
      .select(
        "id, host_id, code, title, description, context_id, scheduled_at, planned_minutes, status, updated_at"
      )
      .single<MeetingRow>()

    if (updateError || !updated) {
      return apiError("CONFLICT", "Pertemuan tidak dapat diubah pada status saat ini.", {
        status: 409,
        requestId,
      })
    }

    return apiSuccess(
      {
        id: updated.id,
        code: updated.code,
        title: updated.title,
        description: updated.description,
        context_id: updated.context_id,
        scheduled_at: updated.scheduled_at,
        planned_minutes: updated.planned_minutes,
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
    return apiError("INTERNAL_ERROR", "Terjadi gangguan saat mengubah pertemuan.", {
      status: 500,
      retryable: true,
      requestId,
    })
  }
}
