import {
  getAiLiveSessionStatus,
  normalizeLiveBridgeStatus,
} from "@/lib/server/ai-live-client"
import {
  apiError,
  apiSuccess,
  createRequestId,
} from "@/lib/server/api-response"
import { handRaiseStore } from "@/lib/server/hand-raise-store"
import { getAuthorizedMeetingMember } from "@/lib/server/meeting-access"
import { isValidUuid } from "@/lib/server/meeting-validation"
import { mutationRateLimiter } from "@/lib/server/rate-limit"
import { smartRepeatStore } from "@/lib/server/repeat-store"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
): Promise<Response> {
  const requestId = createRequestId()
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
        "Silakan masuk untuk mengambil snapshot pertemuan.",
        { status: 401, requestId }
      )
    }

    const rateCheck = mutationRateLimiter.check(`snapshot:${user.id}`)
    if (!rateCheck.allowed) {
      return apiError(
        "RATE_LIMITED",
        "Terlalu banyak permintaan snapshot. Silakan tunggu sebentar.",
        {
          status: 429,
          retryable: true,
          requestId,
          headers: { "Retry-After": String(rateCheck.retryAfterSeconds) },
        }
      )
    }

    const access = await getAuthorizedMeetingMember(supabase, id, user.id, {
      requireActiveSeat: true,
    })
    if (!access.ok) {
      return apiError(access.code, access.message, {
        status: access.status,
        requestId,
      })
    }

    const { meeting, role } = access.ctx
    if (meeting.status !== "active") {
      return apiError(
        "ROOM_NOT_ACTIVE",
        "Snapshot Live hanya tersedia saat pertemuan sedang berlangsung.",
        { status: 409, requestId }
      )
    }

    const repeatState = smartRepeatStore.getSnapshotState(
      meeting.id,
      user.id.toLowerCase(),
      role === "host"
    )

    const { data: rosterRows, error: rosterError } = await supabase
      .rpc("get_meeting_roster", { p_meeting_id: meeting.id })
      .returns<{ id: string; display_name: string; role: "host" | "participant" }[]>()

    if (rosterError) {
      const msg = rosterError.message ?? ""
      if (rosterError.code === "42501" || msg.includes("FORBIDDEN")) {
        return apiError(
          "ROOM_NOT_ACTIVE",
          "Sesi pertemuan sudah tidak aktif atau akses Anda berubah.",
          { status: 409, requestId }
        )
      }
      return apiError(
        "INTERNAL_ERROR",
        "Gagal memuat daftar peserta pertemuan.",
        { status: 500, retryable: true, requestId }
      )
    }

    const participants = Array.isArray(rosterRows) ? rosterRows : []
    const activeParticipantIds = new Set(
      participants.map((p) => p.id.toLowerCase())
    )
    const raisedHands = handRaiseStore
      .listRaisedHands(meeting.id)
      .filter((entry) => activeParticipantIds.has(entry.user_id.toLowerCase()))

    const aiStatusRes = await getAiLiveSessionStatus({
      roomId: meeting.id,
      requestId,
    })

    const normalizedAi =
      aiStatusRes.ok && aiStatusRes.data.room_epoch === meeting.room_epoch
        ? normalizeLiveBridgeStatus(aiStatusRes.data.status, aiStatusRes.data.reason)
        : { status: "disrupted" as const, reason: "bot_error" as const }

    const aiLive =
      aiStatusRes.ok &&
      aiStatusRes.data.room_epoch === meeting.room_epoch &&
      normalizedAi.status !== "disrupted"
        ? aiStatusRes.data
        : null

    const lastSeq =
      aiLive && typeof aiLive.last_seq === "number" && aiLive.last_seq > 0
        ? aiLive.last_seq
        : null
    const recentSegments =
      aiLive && Array.isArray(aiLive.recent_segments)
        ? aiLive.recent_segments.slice(-2)
        : []

    return apiSuccess(
      {
        room_id: meeting.id,
        context_id: meeting.context_id,
        bot_identity: aiLive?.bot_identity ?? null,
        server_now: new Date().toISOString(),
        room_epoch: meeting.room_epoch,
        speaker_epoch: aiLive?.speaker_epoch ?? 0,
        last_seq: lastSeq,
        active_speaker_id: aiLive?.active_speaker_id ?? null,
        status: normalizedAi.status,
        reason: normalizedAi.reason,
        participants,
        raised_hands: raisedHands,
        recent_segments: recentSegments,
        repeat: repeatState,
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
      "Terjadi gangguan saat memuat snapshot pertemuan.",
      { status: 500, retryable: true, requestId }
    )
  }
}
