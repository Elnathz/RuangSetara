import {
  getAiLiveSessionStatus,
  normalizeLiveBridgeStatus,
  startAiLiveSession,
} from "@/lib/server/ai-live-client"
import {
  apiError,
  apiSuccess,
  createRequestId,
  isSameOriginRequest,
} from "@/lib/server/api-response"
import {
  LiveKitConfigError,
  buildProviderRoomName,
  createLiveKitBotToken,
  ensureLiveKitRoom,
  getLiveKitConfig,
} from "@/lib/server/livekit"
import { isValidUuid } from "@/lib/server/meeting-validation"
import { mutationRateLimiter } from "@/lib/server/rate-limit"
import {
  SupabaseConfigError,
  createSupabaseAdminClient,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

interface StartMeetingRow {
  id: string
  status: string
  provider_room: string
  room_epoch: number
  context_id: string
  started_at: string
  was_already_active: boolean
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
      return apiError("AUTH_REQUIRED", "Silakan masuk untuk memulai pertemuan.", {
        status: 401,
        requestId,
      })
    }

    const rateCheck = mutationRateLimiter.check(`meetings_start:${user.id}`)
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

    // Fail fast before mutating DB state if LiveKit is not configured.
    getLiveKitConfig()

    const providerRoom = buildProviderRoomName(id)
    const { data, error } = await supabase
      .rpc("start_meeting_with_lock", {
        p_meeting_id: id,
        p_provider_room: providerRoom,
      })
      .returns<StartMeetingRow[]>()

    if (error) {
      const msg = error.message ?? ""
      if (msg.includes("RESOURCE_NOT_FOUND")) {
        return apiError("RESOURCE_NOT_FOUND", "Pertemuan tidak ditemukan.", {
          status: 404,
          requestId,
        })
      }
      if (msg.includes("FORBIDDEN")) {
        return apiError("FORBIDDEN", "Hanya host yang dapat memulai pertemuan.", {
          status: 403,
          requestId,
        })
      }
      if (msg.includes("ROOM_BUSY")) {
        return apiError(
          "CONFLICT",
          "Saat ini sudah ada satu pertemuan Live aktif. Akhiri sesi tersebut terlebih dahulu.",
          { status: 409, retryable: true, requestId }
        )
      }
      if (msg.includes("ROOM_NOT_ACTIVE")) {
        return apiError(
          "ROOM_NOT_ACTIVE",
          "Pertemuan sudah berakhir atau dibatalkan dan tidak dapat dimulai kembali.",
          { status: 409, requestId }
        )
      }
      return apiError("INTERNAL_ERROR", "Gagal memulai pertemuan.", {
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

    try {
      await ensureLiveKitRoom(row.provider_room)
    } catch (lkErr) {
      // Only roll back to scheduled if this call transitioned the meeting from scheduled -> active.
      if (!row.was_already_active) {
        await supabase.rpc("rollback_meeting_start", { p_meeting_id: id })
      }
      if (lkErr instanceof LiveKitConfigError) {
        return apiError(
          "PROVIDER_UNAVAILABLE",
          "Layanan LiveKit belum dikonfigurasi pada server.",
          { status: 503, retryable: true, requestId }
        )
      }
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Gagal menyiapkan ruang LiveKit. Silakan coba lagi.",
        { status: 503, retryable: true, requestId }
      )
    }

    // Start internal AI translation bot (best-effort: media room stays active if AI is degraded, per TDD §7).
    // Distinguish idempotent retry (already healthy bot on the same room_epoch) from a genuine restart.
    // On a genuine restart of an already-active meeting (e.g. AI process replaced), advance room_epoch
    // in DB while keeping provider_room unchanged so connected human participants stay in LiveKit
    // and clients cleanly reset seq/speaker_epoch per live-v1.md.
    let effectiveRoomEpoch = row.room_epoch
    let translationStatus: "ready" | "disrupted" = "disrupted"
    try {
      let alreadyHealthy = false
      if (row.was_already_active) {
        const existing = await getAiLiveSessionStatus({
          roomId: row.id,
          requestId,
        })
        if (
          existing.ok &&
          existing.data.room_epoch === row.room_epoch &&
          normalizeLiveBridgeStatus(existing.data.status, existing.data.reason).status !==
            "disrupted"
        ) {
          alreadyHealthy = true
          translationStatus = "ready"
        } else {
          const admin = createSupabaseAdminClient()
          const nextEpoch = row.room_epoch + 1
          const { data: bumped } = await admin
            .from("meetings")
            .update({ room_epoch: nextEpoch })
            .eq("id", row.id)
            .eq("status", "active")
            .eq("room_epoch", row.room_epoch)
            .select("room_epoch")
            .maybeSingle<{ room_epoch: number }>()
          if (bumped && typeof bumped.room_epoch === "number") {
            effectiveRoomEpoch = bumped.room_epoch
          } else {
            const { data: current } = await admin
              .from("meetings")
              .select("room_epoch")
              .eq("id", row.id)
              .maybeSingle<{ room_epoch: number }>()
            if (current && typeof current.room_epoch === "number") {
              effectiveRoomEpoch = current.room_epoch
            }
          }
        }
      }

      if (!alreadyHealthy) {
        const botCreds = await createLiveKitBotToken({
          roomId: row.id,
          providerRoom: row.provider_room,
        })
        const aiRes = await startAiLiveSession({
          roomId: row.id,
          roomEpoch: effectiveRoomEpoch,
          providerRoom: row.provider_room,
          livekitUrl: botCreds.livekitUrl,
          botToken: botCreds.token,
          participants: [user.id],
          contextId: row.context_id,
          requestId,
        })
        if (
          aiRes.ok &&
          normalizeLiveBridgeStatus(aiRes.data.status, aiRes.data.reason).status !==
            "disrupted"
        ) {
          translationStatus = "ready"
        }
      }
    } catch {
      translationStatus = "disrupted"
    }

    return apiSuccess(
      {
        id: row.id,
        status: row.status,
        room_epoch: effectiveRoomEpoch,
        context_id: row.context_id,
        started_at: row.started_at,
        translation_status: translationStatus,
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
    return apiError("INTERNAL_ERROR", "Terjadi gangguan saat memulai pertemuan.", {
      status: 500,
      retryable: true,
      requestId,
    })
  }
}
