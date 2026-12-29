import {
  apiError,
  apiSuccess,
  createRequestId,
  isSameOriginRequest,
  parseJsonBody,
} from "@/lib/server/api-response"
import { handRaiseStore } from "@/lib/server/hand-raise-store"
import { validateHandRaiseInput } from "@/lib/server/meeting-controls-validation"
import { isValidUuid } from "@/lib/server/meeting-validation"
import { mutationRateLimiter } from "@/lib/server/rate-limit"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

interface MemberAccessRow {
  state: "reserved" | "joined" | "left" | "ejected"
  reserved_until: string | null
}

interface MeetingStatusRow {
  id: string
  host_id: string
  status: "scheduled" | "active" | "ended" | "cancelled"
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
        "Silakan masuk untuk menggunakan fitur angkat tangan.",
        { status: 401, requestId }
      )
    }

    const rateCheck = mutationRateLimiter.check(`hand:${user.id}`)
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

    const validated = validateHandRaiseInput(parsed.value)
    if (!validated.ok) {
      return apiError("INVALID_INPUT", validated.message, {
        status: 400,
        requestId,
      })
    }

    // Fetch membership, meeting, and display name concurrently so there is zero
    // await gap (TOCTOU) between authorization checks and handRaiseStore.setHand.
    // Profile is read-only here to avoid upsert side-effects for unauthorized callers.
    const [
      { data: member, error: memberError },
      { data: meeting, error: meetingError },
      profileResult,
    ] = await Promise.all([
      supabase
        .from("meeting_members")
        .select("state, reserved_until")
        .eq("meeting_id", id)
        .eq("user_id", user.id)
        .maybeSingle<MemberAccessRow>(),
      supabase
        .from("meetings")
        .select("id, host_id, status")
        .eq("id", id)
        .maybeSingle<MeetingStatusRow>(),
      validated.data.raised
        ? supabase
            .from("profiles")
            .select("display_name")
            .eq("id", user.id)
            .maybeSingle<{ display_name: string }>()
        : Promise.resolve({ data: null, error: null }),
    ])

    if (memberError || meetingError) {
      return apiError("INTERNAL_ERROR", "Gagal memeriksa status pertemuan.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    // Check membership first so ejected users receive ROOM_EJECTED (403) instead of 404
    // caused by meetings_select_authorized RLS hiding the meeting row.
    if (member?.state === "ejected") {
      return apiError(
        "ROOM_EJECTED",
        "Anda telah dikeluarkan oleh host dan tidak dapat berinteraksi di ruang ini.",
        { status: 403, requestId }
      )
    }

    if (!meeting) {
      return apiError("RESOURCE_NOT_FOUND", "Pertemuan tidak ditemukan.", {
        status: 404,
        requestId,
      })
    }

    if (meeting.status !== "active") {
      return apiError(
        "ROOM_NOT_ACTIVE",
        "Angkat tangan hanya tersedia saat pertemuan sedang berlangsung.",
        { status: 409, requestId }
      )
    }

    const isHost = meeting.host_id === user.id
    const hasActiveSeat =
      member !== null &&
      (member.state === "joined" ||
        (member.state === "reserved" &&
          member.reserved_until !== null &&
          Date.parse(member.reserved_until) > Date.now()))

    if (!isHost && !hasActiveSeat) {
      return apiError(
        "FORBIDDEN",
        "Hanya peserta aktif di ruang ini yang dapat mengangkat tangan.",
        { status: 403, requestId }
      )
    }

    const metadataName =
      typeof user.user_metadata?.display_name === "string"
        ? user.user_metadata.display_name
            .replace(/[\u0000-\u001f\u007f]/g, "")
            .trim()
            .slice(0, 80)
        : ""
    const displayName =
      profileResult.data?.display_name?.trim().slice(0, 80) ||
      metadataName ||
      "Peserta RuangSetara"

    const state = handRaiseStore.setHand({
      roomId: meeting.id,
      userId: user.id.toLowerCase(),
      displayName,
      raised: validated.data.raised,
    })

    if (!state.ok) {
      return apiError(
        "CONFLICT",
        "Antrean angkat tangan pada ruang ini sudah penuh.",
        { status: 409, retryable: true, requestId }
      )
    }

    return apiSuccess(
      {
        meeting_id: meeting.id,
        user_id: state.entry.user_id,
        display_name: state.entry.display_name,
        raised: state.entry.raised,
        updated_at: state.entry.updated_at,
        raised_hands: state.raisedHands,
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
    return apiError("INTERNAL_ERROR", "Terjadi gangguan saat memperbarui angkat tangan.", {
      status: 500,
      retryable: true,
      requestId,
    })
  }
}
