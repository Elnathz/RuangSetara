import type { SupabaseClient } from "@supabase/supabase-js"

export interface AuthorizedMeetingContext {
  meeting: {
    id: string
    host_id: string
    status: string
    context_id: string
    room_epoch: number
    provider_room: string | null
  }
  role: "host" | "participant"
}

export type MeetingAccessResult =
  | { ok: true; ctx: AuthorizedMeetingContext }
  | {
      ok: false
      code: "RESOURCE_NOT_FOUND" | "FORBIDDEN" | "ROOM_EJECTED" | "ROOM_NOT_ACTIVE"
      status: number
      message: string
    }

export async function getAuthorizedMeetingMember(
  supabase: SupabaseClient,
  meetingId: string,
  userId: string,
  options: { requireActiveSeat?: boolean } = {}
): Promise<MeetingAccessResult> {
  // Check own membership first so ejected users receive 403 ROOM_EJECTED
  // instead of 404 (meetings RLS hides rows from ejected members).
  const { data: member, error: memberError } = await supabase
    .from("meeting_members")
    .select("role, state, reserved_until")
    .eq("meeting_id", meetingId)
    .eq("user_id", userId)
    .maybeSingle<{
      role: "host" | "participant"
      state: string
      reserved_until: string | null
    }>()

  if (memberError) {
    throw memberError
  }

  if (member?.state === "ejected") {
    return {
      ok: false,
      code: "ROOM_EJECTED",
      status: 403,
      message: "Akses pertemuan Anda telah dicabut oleh host.",
    }
  }

  const { data: meeting, error: meetingError } = await supabase
    .from("meetings")
    .select("id, host_id, status, context_id, room_epoch, provider_room")
    .eq("id", meetingId)
    .maybeSingle<AuthorizedMeetingContext["meeting"]>()

  if (meetingError) {
    throw meetingError
  }

  if (!meeting) {
    return {
      ok: false,
      code: "RESOURCE_NOT_FOUND",
      status: 404,
      message: "Pertemuan tidak ditemukan.",
    }
  }

  if (meeting.host_id === userId) {
    if (options.requireActiveSeat && meeting.status !== "active") {
      return {
        ok: false,
        code: "ROOM_NOT_ACTIVE",
        status: 409,
        message: "Pertemuan sedang tidak aktif.",
      }
    }
    return { ok: true, ctx: { meeting, role: "host" } }
  }

  if (!member) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "Anda bukan anggota pertemuan ini.",
    }
  }

  if (options.requireActiveSeat) {
    if (meeting.status !== "active") {
      return {
        ok: false,
        code: "ROOM_NOT_ACTIVE",
        status: 409,
        message: "Pertemuan sedang tidak aktif.",
      }
    }

    const hasActiveReservation =
      member.state === "reserved" &&
      member.reserved_until !== null &&
      Date.parse(member.reserved_until) > Date.now()

    if (member.state !== "joined" && !hasActiveReservation) {
      return {
        ok: false,
        code: "FORBIDDEN",
        status: 403,
        message: "Anda tidak sedang berada di dalam sesi pertemuan aktif.",
      }
    }
  }

  return { ok: true, ctx: { meeting, role: "participant" } }
}
