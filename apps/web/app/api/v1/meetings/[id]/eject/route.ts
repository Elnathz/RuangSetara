import {
  apiError,
  createRequestId,
  isSameOriginRequest,
  parseJsonBody,
} from "@/lib/server/api-response"
import { handRaiseStore } from "@/lib/server/hand-raise-store"
import { smartRepeatStore } from "@/lib/server/repeat-store"
import { removeLiveKitParticipant } from "@/lib/server/livekit"
import { validateEjectInput } from "@/lib/server/meeting-controls-validation"
import { isValidUuid } from "@/lib/server/meeting-validation"
import { mutationRateLimiter } from "@/lib/server/rate-limit"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

interface EjectMemberRow {
  meeting_id: string
  target_user_id: string
  provider_room: string | null
  state: string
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
        "Silakan masuk untuk mengeluarkan peserta.",
        { status: 401, requestId }
      )
    }

    const rateCheck = mutationRateLimiter.check(`eject:${user.id}`)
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

    const parsed = await parseJsonBody(request)
    if (!parsed.ok) {
      return apiError("INVALID_INPUT", "Isi permintaan harus berupa JSON yang valid.", {
        status: 400,
        requestId,
      })
    }

    const validated = validateEjectInput(parsed.value)
    if (!validated.ok) {
      return apiError("INVALID_INPUT", validated.message, {
        status: 400,
        requestId,
      })
    }

    const { data, error } = await supabase
      .rpc("eject_meeting_member", {
        p_meeting_id: id,
        p_target_user_id: validated.data.target_user_id,
      })
      .returns<EjectMemberRow[]>()

    if (error) {
      const msg = error.message ?? ""
      if (msg.includes("RESOURCE_NOT_FOUND")) {
        return apiError(
          "RESOURCE_NOT_FOUND",
          "Pertemuan atau peserta tidak ditemukan.",
          { status: 404, requestId }
        )
      }
      if (msg.includes("FORBIDDEN")) {
        return apiError(
          "FORBIDDEN",
          "Hanya host yang dapat mengeluarkan peserta.",
          { status: 403, requestId }
        )
      }
      if (msg.includes("ROOM_NOT_ACTIVE")) {
        return apiError(
          "ROOM_NOT_ACTIVE",
          "Peserta hanya dapat dikeluarkan saat pertemuan sedang berlangsung.",
          { status: 409, requestId }
        )
      }
      if (msg.includes("INVALID_INPUT")) {
        return apiError(
          "INVALID_INPUT",
          "Host tidak dapat mengeluarkan dirinya sendiri.",
          { status: 400, requestId }
        )
      }
      return apiError("INTERNAL_ERROR", "Gagal mengeluarkan peserta.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    const row = Array.isArray(data) ? data[0] : null
    if (!row) {
      return apiError("INTERNAL_ERROR", "Status pengeluaran peserta tidak tersedia.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    handRaiseStore.clearUser(id.toLowerCase(), row.target_user_id.toLowerCase())
    smartRepeatStore.clearUser(id.toLowerCase(), row.target_user_id.toLowerCase())

    if (row.provider_room) {
      try {
        await removeLiveKitParticipant(row.provider_room, row.target_user_id)
      } catch {
        return apiError(
          "PROVIDER_UNAVAILABLE",
          "Peserta telah diblokir dari masuk ulang, tetapi gagal diputus dari ruang LiveKit. Silakan coba lagi.",
          { status: 503, retryable: true, requestId }
        )
      }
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
    return apiError("INTERNAL_ERROR", "Terjadi gangguan saat mengeluarkan peserta.", {
      status: 500,
      retryable: true,
      requestId,
    })
  }
}
