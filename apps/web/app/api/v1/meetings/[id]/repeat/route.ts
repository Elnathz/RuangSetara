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

const MAX_REPEAT_BODY_BYTES = 16 * 1024

async function readBoundedText(request: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get("content-length") ?? "0")
  if (Number.isFinite(declared) && declared > maxBytes) {
    return null
  }
  if (!request.body) {
    return ""
  }
  const reader = request.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value) continue
    total += value.byteLength
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined)
      return null
    }
    chunks.push(value)
  }
  return Buffer.concat(chunks).toString("utf8")
}

function parseRepeatBody(raw: unknown):
  | {
      ok: true
      requestId: string | null
      lastSeenSegmentId: string | null
    }
  | { ok: false; message: string } {
  if (raw === null || raw === undefined) {
    return { ok: true, requestId: null, lastSeenSegmentId: null }
  }
  if (typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, message: "Format permintaan Minta Ulang tidak valid." }
  }

  const obj = raw as Record<string, unknown>

  let requestId: string | null = null
  if (obj.request_id !== undefined && obj.request_id !== null && obj.request_id !== "") {
    if (typeof obj.request_id !== "string" || !isValidUuid(obj.request_id.trim())) {
      return { ok: false, message: "request_id harus berupa UUID yang valid." }
    }
    requestId = obj.request_id.trim()
  }

  let lastSeenSegmentId: string | null = null
  if (
    obj.last_seen_segment_id !== undefined &&
    obj.last_seen_segment_id !== null &&
    obj.last_seen_segment_id !== ""
  ) {
    if (
      typeof obj.last_seen_segment_id !== "string" ||
      !isValidUuid(obj.last_seen_segment_id.trim())
    ) {
      return {
        ok: false,
        message: "last_seen_segment_id harus berupa UUID yang valid.",
      }
    }
    lastSeenSegmentId = obj.last_seen_segment_id.trim()
  }

  return { ok: true, requestId, lastSeenSegmentId }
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
        "Silakan masuk untuk mengirim permintaan Minta Ulang.",
        { status: 401, requestId }
      )
    }

    const rateCheck = mutationRateLimiter.check(`repeat:${user.id}`)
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

    const rawBodyText = await readBoundedText(request, MAX_REPEAT_BODY_BYTES)
    if (rawBodyText === null) {
      return apiError("INVALID_INPUT", "Ukuran isi permintaan terlalu besar.", {
        status: 413,
        requestId,
      })
    }

    let rawBody: unknown = {}
    const rawText = rawBodyText.trim()
    if (rawText.length > 0) {
      try {
        rawBody = JSON.parse(rawText) as unknown
      } catch {
        return apiError("INVALID_INPUT", "Isi permintaan harus berupa JSON yang valid.", {
          status: 400,
          requestId,
        })
      }
    }

    const validated = parseRepeatBody(rawBody)
    if (!validated.ok) {
      return apiError("INVALID_INPUT", validated.message, {
        status: 400,
        requestId,
      })
    }

    // TDD §15.1: Also accept Idempotency-Key header as fallback for request_id.
    let effectiveRequestId = validated.requestId
    const idempotencyHeader = request.headers.get("idempotency-key")?.trim()
    if (!effectiveRequestId && idempotencyHeader) {
      if (!isValidUuid(idempotencyHeader)) {
        return apiError(
          "INVALID_INPUT",
          "Header Idempotency-Key harus berupa UUID yang valid.",
          { status: 400, requestId }
        )
      }
      effectiveRequestId = idempotencyHeader
    }

    const [access, profileResult] = await Promise.all([
      getAuthorizedMeetingMember(supabase, id, user.id, {
        requireActiveSeat: true,
      }),
      supabase
        .from("profiles")
        .select("display_name")
        .eq("id", user.id)
        .maybeSingle<{ display_name: string }>(),
    ])
    if (!access.ok) {
      return apiError(access.code, access.message, {
        status: access.status,
        requestId,
      })
    }

    if (access.ctx.meeting.status !== "active") {
      return apiError(
        "ROOM_NOT_ACTIVE",
        "Minta Ulang hanya tersedia saat pertemuan sedang berlangsung.",
        { status: 409, requestId }
      )
    }

    const metadataName =
      typeof user.user_metadata?.display_name === "string"
        ? user.user_metadata.display_name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 80)
        : ""
    const requesterName =
      profileResult.data?.display_name?.trim().slice(0, 80) ||
      metadataName ||
      "Peserta RuangSetara"

    // TDD §4.2: Client may send a segment cursor, never trusted caption text.
    const outcome = smartRepeatStore.createOrDedupe({
      roomId: access.ctx.meeting.id,
      requesterId: user.id.toLowerCase(),
      requesterName,
      requestId: effectiveRequestId?.toLowerCase() ?? null,
      segmentId: validated.lastSeenSegmentId?.toLowerCase() ?? null,
      contextText: null,
      speakerName: null,
    })

    if (outcome.kind === "conflict") {
      return apiError(
        "CONFLICT",
        "request_id atau Idempotency-Key sudah digunakan dengan payload berbeda.",
        { status: 409, requestId }
      )
    }

    if (outcome.kind === "cooldown") {
      return apiError(
        "RATE_LIMITED",
        "Tunggu beberapa detik sebelum mengirim Minta Ulang baru.",
        {
          status: 429,
          retryable: true,
          requestId,
          headers: { "Retry-After": String(outcome.retryAfterSeconds) },
        }
      )
    }

    if (outcome.kind === "queue_full") {
      return apiError(
        "CONFLICT",
        "Antrean Minta Ulang aktif pada ruang ini sudah penuh (maksimal 200). Tunggu host menutup permintaan sebelumnya.",
        { status: 409, retryable: true, requestId }
      )
    }

    return apiSuccess(
      {
        ...outcome.item,
        deduped: outcome.kind === "deduped",
      },
      { status: outcome.kind === "created" ? 201 : 200, requestId }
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
      "Terjadi gangguan saat mengirim permintaan Minta Ulang.",
      { status: 500, retryable: true, requestId }
    )
  }
}
