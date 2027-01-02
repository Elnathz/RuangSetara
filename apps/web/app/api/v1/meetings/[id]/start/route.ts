import {
  getAiLiveSessionStatus,
  normalizeLiveBridgeStatus,
  reconcileActiveMeetingBotStart,
  startAiLiveSession,
} from "@/lib/server/ai-live-client"
import {
  apiError,
  apiSuccess,
  createRequestId,
  isSameOriginRequest,
} from "@/lib/server/api-response"
import {
  LIVE_HOST_GRACE_MS,
  scheduleLiveRoomGraceReconciliation,
} from "@/lib/server/live-grace-reconciler"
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
    // For retries on an already-active meeting, distinguish healthy / uncertain (timeout/503) /
    // confirmed-missing states and verify DB status === "active" + valid epoch before starting a new bot.
    let effectiveRoomEpoch = row.room_epoch
    let translationStatus: "ready" | "disrupted" = "disrupted"
    try {
      const startBotForEpoch = async (targetEpoch: number) => {
        const botCreds = await createLiveKitBotToken({
          roomId: row.id,
          providerRoom: row.provider_room,
        })
        return startAiLiveSession({
          roomId: row.id,
          roomEpoch: targetEpoch,
          providerRoom: row.provider_room,
          livekitUrl: botCreds.livekitUrl,
          botToken: botCreds.token,
          participants: [user.id],
          contextId: row.context_id,
          requestId,
        })
      }

      if (row.was_already_active) {
        const admin = createSupabaseAdminClient()
        const reconciled = await reconcileActiveMeetingBotStart({
          initialRoomEpoch: row.room_epoch,
          getStatus: () =>
            getAiLiveSessionStatus({
              roomId: row.id,
              requestId,
            }),
          bumpEpoch: async (expectedEpoch) => {
            const { data: bumped, error: bumpError } = await admin
              .from("meetings")
              .update({ room_epoch: expectedEpoch + 1 })
              .eq("id", row.id)
              .eq("status", "active")
              .eq("room_epoch", expectedEpoch)
              .select("room_epoch, status")
              .maybeSingle<{ room_epoch: number; status: string }>()
            if (bumpError) {
              return { kind: "error" }
            }
            if (!bumped) {
              return { kind: "not_updated" }
            }
            if (
              bumped.status === "active" &&
              Number.isInteger(bumped.room_epoch) &&
              bumped.room_epoch >= 1
            ) {
              // Persist the bumped epoch immediately so downstream errors never return a stale epoch.
              effectiveRoomEpoch = bumped.room_epoch
            }
            return {
              kind: "updated",
              roomEpoch: bumped.room_epoch,
              status: bumped.status,
            }
          },
          readCurrentMeeting: async () => {
            const { data: current, error: readError } = await admin
              .from("meetings")
              .select("room_epoch, status")
              .eq("id", row.id)
              .maybeSingle<{ room_epoch: number; status: string }>()
            if (readError) {
              return { kind: "error" }
            }
            if (!current) {
              return { kind: "not_found" }
            }
            return {
              kind: "found",
              roomEpoch: current.room_epoch,
              status: current.status,
            }
          },
          startBot: startBotForEpoch,
        })

        if (reconciled.action === "skip_not_active") {
          return apiError(
            "ROOM_NOT_ACTIVE",
            "Pertemuan sudah berakhir atau dibatalkan dan tidak dapat dimulai kembali.",
            { status: 409, requestId }
          )
        }
        effectiveRoomEpoch = reconciled.roomEpoch
        translationStatus = reconciled.translationStatus
      } else {
        const aiRes = await startBotForEpoch(effectiveRoomEpoch)
        if (
          aiRes.ok &&
          normalizeLiveBridgeStatus(aiRes.data.status, aiRes.data.reason).status !==
            "disrupted"
        ) {
          translationStatus = "ready"
        }
      }
    } catch (aiErr) {
      if (aiErr instanceof SupabaseConfigError) {
        console.error("[meetings/start] SUPABASE_SECRET_KEY missing during active retry reconciliation")
      }
      translationStatus = "disrupted"
    }

    scheduleLiveRoomGraceReconciliation({
      meetingId: row.id,
      roomEpoch: effectiveRoomEpoch,
      providerRoom: row.provider_room,
      delayMs: LIVE_HOST_GRACE_MS,
      requestId,
    })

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
