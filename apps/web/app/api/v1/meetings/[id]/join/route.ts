import {
  apiError,
  apiSuccess,
  createRequestId,
  isSameOriginRequest,
} from "@/lib/server/api-response"
import {
  LiveKitConfigError,
  createLiveKitJoinToken,
  getLiveKitConfig,
} from "@/lib/server/livekit"
import { isValidUuid } from "@/lib/server/meeting-validation"
import { mutationRateLimiter } from "@/lib/server/rate-limit"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
  ensureUserProfile,
} from "@/lib/server/supabase"

interface SeatReservationRow {
  meeting_id: string
  role: "host" | "participant"
  provider_room: string
  room_epoch: number
  context_id: string
  reserved_until: string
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
        "Silakan masuk untuk bergabung ke pertemuan.",
        { status: 401, requestId }
      )
    }

    const rateCheck = mutationRateLimiter.check(`meetings_join:${user.id}`)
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

    // Fail fast before reserving a seat if LiveKit is not configured.
    getLiveKitConfig()

    const { data, error } = await supabase
      .rpc("reserve_meeting_seat", { p_meeting_id: id })
      .returns<SeatReservationRow[]>()

    if (error) {
      const msg = error.message ?? ""
      if (msg.includes("RESOURCE_NOT_FOUND")) {
        return apiError("RESOURCE_NOT_FOUND", "Pertemuan tidak ditemukan.", {
          status: 404,
          requestId,
        })
      }
      if (msg.includes("ROOM_NOT_ACTIVE")) {
        return apiError(
          "ROOM_NOT_ACTIVE",
          "Pertemuan belum dimulai oleh host atau sudah berakhir.",
          { status: 409, requestId }
        )
      }
      if (msg.includes("ROOM_EJECTED")) {
        return apiError(
          "ROOM_EJECTED",
          "Anda tidak dapat bergabung kembali karena telah dikeluarkan oleh host.",
          { status: 403, requestId }
        )
      }
      if (msg.includes("ROOM_FULL")) {
        return apiError(
          "ROOM_FULL",
          "Pertemuan sudah penuh (maksimal 10 peserta termasuk host).",
          { status: 409, retryable: true, requestId }
        )
      }
      return apiError("INTERNAL_ERROR", "Gagal memesan kursi pertemuan.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    const seat = Array.isArray(data) ? data[0] : null
    if (!seat || !seat.provider_room) {
      return apiError("ROOM_NOT_ACTIVE", "Ruang pertemuan belum siap dimasuki.", {
        status: 409,
        requestId,
      })
    }

    let displayName = "Pengguna RuangSetara"
    try {
      const profile = await ensureUserProfile(supabase, user)
      if (profile?.display_name) {
        displayName = profile.display_name
      }
    } catch {
      // Fall back to default label if profile read is temporarily unavailable.
    }

    const { token, livekitUrl, expiresInSeconds } = await createLiveKitJoinToken({
      roomName: seat.provider_room,
      userId: user.id,
      displayName,
      role: seat.role,
    })

    return apiSuccess(
      {
        meeting_id: seat.meeting_id,
        status: "active",
        context_id: seat.context_id,
        room_epoch: seat.room_epoch,
        livekit_url: livekitUrl,
        token,
        identity: user.id,
        role: seat.role,
        expires_in_s: expiresInSeconds,
      },
      { status: 200, requestId }
    )
  } catch (err) {
    if (err instanceof LiveKitConfigError) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Layanan LiveKit belum dikonfigurasi pada server.",
        { status: 503, retryable: true, requestId }
      )
    }
    if (err instanceof SupabaseConfigError) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Layanan basis data belum dikonfigurasi pada server.",
        { status: 503, retryable: true, requestId }
      )
    }
    return apiError(
      "INTERNAL_ERROR",
      "Terjadi gangguan saat bergabung ke pertemuan.",
      { status: 500, retryable: true, requestId }
    )
  }
}
