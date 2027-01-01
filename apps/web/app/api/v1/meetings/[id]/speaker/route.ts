import {
  normalizeLiveBridgeStatus,
  setAiLiveSpeaker,
  validateSpeakerFloorInput,
} from "@/lib/server/ai-live-client"
import {
  apiError,
  apiSuccess,
  createRequestId,
  isSameOriginRequest,
} from "@/lib/server/api-response"
import { getAuthorizedMeetingMember } from "@/lib/server/meeting-access"
import { readTextWithByteLimit } from "@/lib/server/meeting-controls-validation"
import { isValidUuid } from "@/lib/server/meeting-validation"
import { mutationRateLimiter } from "@/lib/server/rate-limit"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

const MAX_SPEAKER_BODY_BYTES = 4 * 1024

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
        "Silakan masuk untuk mengatur pembicara aktif.",
        { status: 401, requestId }
      )
    }

    const limit = mutationRateLimiter.check(`live-speaker:${user.id}`)
    if (!limit.allowed) {
      return apiError(
        "RATE_LIMITED",
        "Terlalu banyak permintaan perubahan pembicara. Coba lagi sebentar.",
        {
          status: 429,
          retryable: true,
          requestId,
          headers: { "Retry-After": String(limit.retryAfterSeconds) },
        }
      )
    }

    const bodyRead = await readTextWithByteLimit(request, MAX_SPEAKER_BODY_BYTES)
    if (!bodyRead.ok) {
      return apiError("INVALID_INPUT", "Ukuran body permintaan terlalu besar.", {
        status: 413,
        requestId,
      })
    }

    let rawBody: unknown
    try {
      rawBody = bodyRead.text.trim().length > 0 ? JSON.parse(bodyRead.text) : {}
    } catch {
      return apiError("INVALID_INPUT", "Body permintaan harus berupa JSON valid.", {
        status: 400,
        requestId,
      })
    }

    const validated = validateSpeakerFloorInput(rawBody)
    if (!validated.ok) {
      return apiError("INVALID_INPUT", validated.message, {
        status: 400,
        requestId,
      })
    }

    const access = await getAuthorizedMeetingMember(supabase, id, user.id, {
      requireActiveSeat: true,
    })
    if (!access.ok) {
      return apiError(access.code, access.message, {
        status: access.status,
        retryable: access.status >= 500,
        requestId,
      })
    }

    const { meeting, role } = access.ctx
    if (role !== "host") {
      return apiError(
        "FORBIDDEN",
        "Hanya host yang dapat mengatur pembicara aktif.",
        { status: 403, requestId }
      )
    }

    if (
      validated.roomEpoch !== null &&
      validated.roomEpoch !== meeting.room_epoch
    ) {
      return apiError(
        "CONFLICT",
        "Epoch ruang sudah berubah. Muat ulang snapshot sebelum mengganti pembicara.",
        { status: 409, retryable: true, requestId }
      )
    }

    const { data: rosterRows, error: rosterError } = await supabase
      .rpc("get_meeting_roster", { p_meeting_id: meeting.id })
      .returns<{ id: string; display_name: string; role: string }[]>()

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
        "Gagal memverifikasi daftar peserta aktif.",
        { status: 500, retryable: true, requestId }
      )
    }

    const roster = Array.isArray(rosterRows) ? rosterRows : []
    const participantIds = roster.map((member) => member.id.toLowerCase())

    if (validated.speakerId !== null && !participantIds.includes(validated.speakerId)) {
      return apiError(
        "INVALID_INPUT",
        "Peserta yang dipilih sedang tidak aktif di dalam pertemuan.",
        { status: 400, requestId }
      )
    }

    const aiRes = await setAiLiveSpeaker({
      roomId: meeting.id,
      roomEpoch: meeting.room_epoch,
      speakerId: validated.speakerId,
      participants: participantIds,
      requestId,
    })

    if (!aiRes.ok) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Layanan penerjemahan AI sedang terganggu. Media pertemuan tetap aktif.",
        { status: 503, retryable: true, requestId }
      )
    }

    const normalized = normalizeLiveBridgeStatus(
      aiRes.data.status,
      aiRes.data.reason
    )

    return apiSuccess(
      {
        meeting_id: meeting.id,
        room_epoch: aiRes.data.room_epoch,
        active_speaker_id: aiRes.data.active_speaker_id,
        speaker_epoch: aiRes.data.speaker_epoch,
        accepted: aiRes.data.accepted,
        status: normalized.status,
        reason: normalized.reason,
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
      "Terjadi gangguan saat mengatur pembicara aktif.",
      { status: 500, retryable: true, requestId }
    )
  }
}
