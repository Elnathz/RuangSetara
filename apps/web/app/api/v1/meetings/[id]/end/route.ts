import { stopAiLiveSession } from "@/lib/server/ai-live-client"
import {
  apiError,
  apiSuccess,
  createRequestId,
  isSameOriginRequest,
} from "@/lib/server/api-response"
import { handRaiseStore } from "@/lib/server/hand-raise-store"
import { liveGraceReconciler } from "@/lib/server/live-grace-reconciler"
import {
  LiveKitConfigError,
  deleteLiveKitRoom,
} from "@/lib/server/livekit"
import { isValidUuid } from "@/lib/server/meeting-validation"
import { mutationRateLimiter } from "@/lib/server/rate-limit"
import { smartRepeatStore } from "@/lib/server/repeat-store"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

interface EndMeetingRow {
  id: string
  status: string
  provider_room: string | null
  ended_at: string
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
      return apiError("AUTH_REQUIRED", "Silakan masuk untuk mengakhiri pertemuan.", {
        status: 401,
        requestId,
      })
    }

    const rateCheck = mutationRateLimiter.check(`meetings_end:${user.id}`)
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

    const { data, error } = await supabase
      .rpc("end_meeting_with_unlock", { p_meeting_id: id })
      .returns<EndMeetingRow[]>()

    if (error) {
      const msg = error.message ?? ""
      if (msg.includes("RESOURCE_NOT_FOUND")) {
        return apiError("RESOURCE_NOT_FOUND", "Pertemuan tidak ditemukan.", {
          status: 404,
          requestId,
        })
      }
      if (msg.includes("FORBIDDEN")) {
        return apiError("FORBIDDEN", "Hanya host yang dapat mengakhiri pertemuan.", {
          status: 403,
          requestId,
        })
      }
      if (msg.includes("ROOM_NOT_ACTIVE")) {
        return apiError(
          "ROOM_NOT_ACTIVE",
          "Hanya pertemuan aktif atau sudah berakhir yang dapat diakhiri.",
          { status: 409, requestId }
        )
      }
      return apiError("INTERNAL_ERROR", "Gagal mengakhiri pertemuan.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    const row = Array.isArray(data) ? data[0] : null
    if (!row) {
      return apiError("INTERNAL_ERROR", "Status pertemuan tidak tersedia.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    liveGraceReconciler.cancel(row.id)
    smartRepeatStore.clearRoom(row.id)
    handRaiseStore.clearRoom(row.id)
    await stopAiLiveSession({ roomId: row.id, requestId })

    if (row.provider_room) {
      try {
        await deleteLiveKitRoom(row.provider_room)
      } catch (lkErr) {
        if (!(lkErr instanceof LiveKitConfigError)) {
          // Non-fatal: DB is already ended and global lock is released.
        }
      }
    }

    return apiSuccess(
      {
        id: row.id,
        status: row.status,
        ended_at: row.ended_at,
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
    return apiError("INTERNAL_ERROR", "Terjadi gangguan saat mengakhiri pertemuan.", {
      status: 500,
      retryable: true,
      requestId,
    })
  }
}
