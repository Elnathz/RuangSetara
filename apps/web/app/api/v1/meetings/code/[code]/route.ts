import {
  apiError,
  apiSuccess,
  createRequestId,
} from "@/lib/server/api-response"
import {
  isValidMeetingCode,
  normalizeMeetingCode,
} from "@/lib/server/meeting-validation"
import { codeResolveRateLimiter } from "@/lib/server/rate-limit"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

interface ResolvedMeetingRow {
  id: string
  code: string
  title: string
  context_id: string
  scheduled_at: string | null
  planned_minutes: number | null
  status: string
  is_host: boolean
  participant_count: number
  max_participants: number
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ code: string }> }
): Promise<Response> {
  const requestId = createRequestId()
  const { code: rawCode } = await context.params
  const code = normalizeMeetingCode(rawCode)

  if (!isValidMeetingCode(code)) {
    return apiError(
      "INVALID_INPUT",
      "Format kode pertemuan tidak valid (6 hingga 12 huruf/angka).",
      { status: 400, requestId }
    )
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
        "Silakan masuk terlebih dahulu untuk memeriksa kode pertemuan.",
        { status: 401, requestId }
      )
    }

    const rateCheck = codeResolveRateLimiter.check(`code:${user.id}`)
    if (!rateCheck.allowed) {
      return apiError(
        "RATE_LIMITED",
        "Terlalu banyak pencarian kode pertemuan. Coba lagi sebentar lagi.",
        {
          status: 429,
          retryable: true,
          requestId,
          headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
        }
      )
    }

    const { data, error } = await supabase
      .rpc("resolve_meeting_by_code", { p_code: code })
      .returns<ResolvedMeetingRow[]>()

    if (error) {
      return apiError("INTERNAL_ERROR", "Gagal memeriksa kode pertemuan.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    const row = Array.isArray(data) ? data[0] : null
    if (!row) {
      return apiError(
        "RESOURCE_NOT_FOUND",
        "Kode pertemuan tidak ditemukan.",
        { status: 404, requestId }
      )
    }

    return apiSuccess(
      {
        id: row.id,
        code: row.code,
        title: row.title,
        context_id: row.context_id,
        scheduled_at: row.scheduled_at,
        planned_minutes: row.planned_minutes,
        status: row.status,
        role: row.is_host ? ("host" as const) : ("participant" as const),
        participant_count: row.participant_count,
        max_participants: row.max_participants,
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
      "Terjadi gangguan saat memeriksa kode pertemuan.",
      { status: 500, retryable: true, requestId }
    )
  }
}
