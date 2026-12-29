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
  | { ok: false; code: "RESOURCE_NOT_FOUND" | "FORBIDDEN" | "ROOM_EJECTED"; status: number; message: string }

export async function getAuthorizedMeetingMember(
  supabase: SupabaseClient,
  meetingId: string,
  userId: string
): Promise<MeetingAccessResult> {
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
    return { ok: true, ctx: { meeting, role: "host" } }
  }

  const { data: member, error: memberError } = await supabase
    .from("meeting_members")
    .select("role, state")
    .eq("meeting_id", meetingId)
    .eq("user_id", userId)
    .maybeSingle<{ role: "host" | "participant"; state: string }>()

  if (memberError) {
    throw memberError
  }

  if (!member) {
    return {
      ok: false,
      code: "FORBIDDEN",
      status: 403,
      message: "Anda bukan anggota pertemuan ini.",
    }
  }

  if (member.state === "ejected") {
    return {
      ok: false,
      code: "ROOM_EJECTED",
      status: 403,
      message: "Akses pertemuan Anda telah dicabut oleh host.",
    }
  }

  return { ok: true, ctx: { meeting, role: "participant" } }
}
