import {
  apiError,
  apiSuccess,
  createRequestId,
  isSameOriginRequest,
} from "@/lib/server/api-response"
import { getAuthorizedMeetingMember } from "@/lib/server/meeting-access"
import { isValidUuid } from "@/lib/server/meeting-validation"
import { mutationRateLimiter } from "@/lib/server/rate-limit"
import { smartRepeatStore } from "@/lib/server/repeat-store"
import {
  SupabaseConfigError,
  createSupabaseServerClient,
} from "@/lib/server/supabase"

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string; rid: string }> }
): Promise<Response> {
  const requestId = createRequestId()

  if (!isSameOriginRequest(request)) {
    return apiError("FORBIDDEN", "Permintaan lintas asal tidak diizinkan.", {
      status: 403,
      requestId,
    })
  }

  const { id, rid } = await context.params
  if (!isValidUuid(id) || !isValidUuid(rid)) {
    return apiError("INVALID_INPUT", "ID pertemuan atau permintaan tidak valid.", {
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
        "Silakan masuk untuk menanggapi Minta Ulang.",
        { status: 401, requestId }
      )
    }

    const rateCheck = mutationRateLimiter.check(`repeat:ack:${user.id}`)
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

    const access = await getAuthorizedMeetingMember(supabase, id, user.id)
    if (!access.ok) {
      return apiError(access.code, access.message, {
        status: access.status,
        requestId,
      })
    }

    if (access.ctx.role !== "host") {
      return apiError(
        "FORBIDDEN",
        "Hanya host yang dapat menanggapi permintaan Minta Ulang.",
        { status: 403, requestId }
      )
    }

    if (access.ctx.meeting.status !== "active") {
      return apiError(
        "ROOM_NOT_ACTIVE",
        "Pertemuan sudah tidak aktif.",
        { status: 409, requestId }
      )
    }

    const result = smartRepeatStore.acknowledge(
      access.ctx.meeting.id,
      rid.toLowerCase()
    )
    if (!result.ok) {
      if (result.code === "RESOURCE_NOT_FOUND") {
        return apiError(
          "RESOURCE_NOT_FOUND",
          "Permintaan Minta Ulang tidak ditemukan.",
          { status: 404, requestId }
        )
      }
      return apiError(
        "CONFLICT",
        "Permintaan Minta Ulang sudah ditutup sebelumnya.",
        { status: 409, requestId }
      )
    }

    return apiSuccess(result.item, { status: 200, requestId })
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
      "Terjadi gangguan saat menanggapi Minta Ulang.",
      { status: 500, retryable: true, requestId }
    )
  }
}
