import {
  apiError,
  apiSuccess,
  createRequestId,
} from "@/lib/server/api-response"
import { getAuthorizedMeetingMember } from "@/lib/server/meeting-access"
import { isValidUuid } from "@/lib/server/meeting-validation"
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

    const access = await getAuthorizedMeetingMember(supabase, id, user.id)
    if (!access.ok) {
      return apiError(access.code, access.message, {
        status: access.status,
        requestId,
      })
    }

    const { meeting, role } = access.ctx
    const repeatState = smartRepeatStore.getSnapshotState(
      id,
      user.id,
      role === "host"
    )

    // Graceful fallback snapshot when AI worker bridge (S3-01) is not active yet:
    // always return HTTP 200 from authoritative DB + transient repeat state.
    return apiSuccess(
      {
        room_id: meeting.id,
        context_id: meeting.context_id,
        bot_identity: null,
        server_now: new Date().toISOString(),
        room_epoch: meeting.room_epoch,
        speaker_epoch: 0,
        last_seq: null,
        active_speaker_id: null,
        status: meeting.status === "active" ? "idle" : "disrupted",
        reason: meeting.status === "active" ? null : "bot_error",
        participants: [],
        recent_segments: [],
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
