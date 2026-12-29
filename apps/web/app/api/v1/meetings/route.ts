import {
  apiError,
  apiSuccess,
  createRequestId,
  isSameOriginRequest,
  parseJsonBody,
} from "@/lib/server/api-response"
import {
  generateMeetingCode,
  validateCreateMeetingInput,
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
  started_at: string | null
  ended_at: string | null
  created_at: string
  updated_at: string
}

const MEETING_SELECT =
  "id, host_id, code, title, description, context_id, scheduled_at, planned_minutes, status, started_at, ended_at, created_at, updated_at"

const MAX_CODE_RETRIES = 5

export async function GET(): Promise<Response> {
  const requestId = createRequestId()

  try {
    const supabase = await createSupabaseServerClient()
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser()

    if (authError || !user) {
      return apiError("AUTH_REQUIRED", "Silakan masuk untuk melihat daftar pertemuan.", {
        status: 401,
        requestId,
      })
    }

    const [{ data: meetings, error }, { data: hiddenRows, error: hiddenError }] =
      await Promise.all([
        supabase
          .from("meetings")
          .select(MEETING_SELECT)
          .order("created_at", { ascending: false })
          .limit(50)
          .returns<MeetingRow[]>(),
        supabase
          .from("meeting_members")
          .select("meeting_id")
          .eq("user_id", user.id)
          .not("hidden_at", "is", null)
          .returns<{ meeting_id: string }[]>(),
      ])

    if (error || hiddenError) {
      return apiError("INTERNAL_ERROR", "Gagal memuat daftar pertemuan.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    const hiddenIds = new Set((hiddenRows ?? []).map((r) => r.meeting_id))
    const items = (meetings ?? [])
      .filter((m) => !hiddenIds.has(m.id))
      .map((m) => ({
      id: m.id,
      code: m.code,
      join_url: `/join/${m.code}`,
      title: m.title,
      description: m.description,
      context_id: m.context_id,
      scheduled_at: m.scheduled_at,
      planned_minutes: m.planned_minutes,
      status: m.status,
      role: m.host_id === user.id ? ("host" as const) : ("participant" as const),
      started_at: m.started_at,
      ended_at: m.ended_at,
      created_at: m.created_at,
    }))

    return apiSuccess({ meetings: items }, { status: 200, requestId })
  } catch (err) {
    if (err instanceof SupabaseConfigError) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Layanan basis data belum dikonfigurasi pada server.",
        { status: 503, retryable: true, requestId }
      )
    }
    return apiError("INTERNAL_ERROR", "Terjadi gangguan saat memuat pertemuan.", {
      status: 500,
      retryable: true,
      requestId,
    })
  }
}

export async function POST(request: Request): Promise<Response> {
  const requestId = createRequestId()

  if (!isSameOriginRequest(request)) {
    return apiError("FORBIDDEN", "Permintaan lintas asal tidak diizinkan.", {
      status: 403,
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

  const validated = validateCreateMeetingInput(parsed.value)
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
      return apiError("AUTH_REQUIRED", "Silakan masuk untuk membuat pertemuan.", {
        status: 401,
        requestId,
      })
    }

    const rateCheck = mutationRateLimiter.check(`meetings_create:${user.id}`)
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

    for (let attempt = 0; attempt < MAX_CODE_RETRIES; attempt++) {
      const code = generateMeetingCode(8)
      const { data: created, error } = await supabase
        .from("meetings")
        .insert({
          host_id: user.id,
          code,
          title: validated.data.title,
          description: validated.data.description,
          scheduled_at: validated.data.scheduled_at,
          planned_minutes: validated.data.planned_minutes,
          context_id: validated.data.context_id,
        })
        .select(MEETING_SELECT)
        .single<MeetingRow>()

      if (!error && created) {
        return apiSuccess(
          {
            id: created.id,
            code: created.code,
            join_url: `/join/${created.code}`,
            title: created.title,
            description: created.description,
            context_id: created.context_id,
            scheduled_at: created.scheduled_at,
            planned_minutes: created.planned_minutes,
            status: created.status,
            role: "host" as const,
            created_at: created.created_at,
          },
          { status: 201, requestId }
        )
      }

      if (error?.code === "23505") {
        // Unique code collision — retry with a fresh cryptographic code.
        continue
      }

      return apiError("INTERNAL_ERROR", "Gagal membuat pertemuan baru.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    return apiError(
      "CONFLICT",
      "Gagal menghasilkan kode pertemuan unik. Silakan coba lagi.",
      { status: 409, retryable: true, requestId }
    )
  } catch (err) {
    if (err instanceof SupabaseConfigError) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Layanan basis data belum dikonfigurasi pada server.",
        { status: 503, retryable: true, requestId }
      )
    }
    return apiError("INTERNAL_ERROR", "Terjadi gangguan saat membuat pertemuan.", {
      status: 500,
      retryable: true,
      requestId,
    })
  }
}
