import {
  buildActiveMeetingMembersFilter,
  shouldStopLiveBotAfterWebhookLeave,
  stopAiLiveSession,
} from "@/lib/server/ai-live-client"
import {
  apiError,
  apiSuccess,
  createRequestId,
} from "@/lib/server/api-response"
import { handRaiseStore } from "@/lib/server/hand-raise-store"
import {
  LIVE_HOST_GRACE_MS,
  liveGraceReconciler,
  scheduleLiveRoomGraceReconciliation,
} from "@/lib/server/live-grace-reconciler"
import { smartRepeatStore } from "@/lib/server/repeat-store"
import {
  LiveKitConfigError,
  isLiveKitParticipantPresent,
  removeLiveKitParticipant,
  verifyAndParseLiveKitWebhook,
} from "@/lib/server/livekit"
import {
  parseWebhookEventTimestamp,
  readTextWithByteLimit,
} from "@/lib/server/meeting-controls-validation"
import {
  SupabaseConfigError,
  createSupabaseAdminClient,
} from "@/lib/server/supabase"

const MAX_WEBHOOK_BODY_BYTES = 256 * 1024

interface WebhookProcessRow {
  outcome: string
  meeting_id: string | null
  room_name: string | null
  participant_identity: string | null
  should_kick: boolean
  room_epoch: number | null
}

export async function POST(request: Request): Promise<Response> {
  const requestId = createRequestId()

  const contentLengthHeader = request.headers.get("content-length")
  if (contentLengthHeader) {
    const parsedLength = Number(contentLengthHeader)
    if (Number.isFinite(parsedLength) && parsedLength > MAX_WEBHOOK_BODY_BYTES) {
      return apiError("INVALID_INPUT", "Payload webhook terlalu besar.", {
        status: 413,
        requestId,
      })
    }
  }

  const authHeader =
    request.headers.get("authorization")?.trim() ||
    request.headers.get("authorize")?.trim() ||
    ""

  if (!authHeader) {
    return apiError("AUTH_REQUIRED", "Tanda tangan webhook tidak ditemukan.", {
      status: 401,
      requestId,
    })
  }

  let rawBody: string
  try {
    const bodyRead = await readTextWithByteLimit(request, MAX_WEBHOOK_BODY_BYTES)
    if (!bodyRead.ok) {
      return apiError("INVALID_INPUT", "Payload webhook terlalu besar.", {
        status: 413,
        requestId,
      })
    }
    rawBody = bodyRead.text
  } catch {
    return apiError("INVALID_INPUT", "Gagal membaca isi payload webhook.", {
      status: 400,
      requestId,
    })
  }

  let event
  try {
    // Signature must be verified against the exact raw body before parsing or touching DB.
    event = await verifyAndParseLiveKitWebhook(rawBody, authHeader)
  } catch (err) {
    if (err instanceof LiveKitConfigError) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Layanan LiveKit belum dikonfigurasi pada server.",
        { status: 503, retryable: true, requestId }
      )
    }
    if (
      err instanceof SyntaxError ||
      (err instanceof Error && /cannot (?:parse|decode)|invalid json|proto/i.test(err.message))
    ) {
      return apiError("INVALID_INPUT", "Format payload webhook tidak valid.", {
        status: 400,
        requestId,
      })
    }
    return apiError("AUTH_REQUIRED", "Tanda tangan webhook LiveKit tidak valid.", {
      status: 401,
      requestId,
    })
  }

  const eventId = event.id?.trim() ?? ""
  const eventType = event.event?.trim() ?? ""
  if (!eventId || eventId.length > 128 || !eventType) {
    return apiError("INVALID_INPUT", "Payload event webhook tidak lengkap atau tidak valid.", {
      status: 400,
      requestId,
    })
  }

  const roomName = event.room?.name?.trim() || null
  const participantIdentity = event.participant?.identity?.trim() || null
  const participantSid = event.participant?.sid?.trim() || null
  const eventCreatedAt = parseWebhookEventTimestamp(event.createdAt)

  try {
    const adminSupabase = createSupabaseAdminClient()
    const { data, error } = await adminSupabase
      .rpc("process_livekit_webhook_event_with_epoch", {
        p_event_id: eventId,
        p_event_type: eventType,
        p_room_name: roomName,
        p_participant_identity: participantIdentity,
        p_event_created_at: eventCreatedAt,
        p_participant_sid: participantSid,
      })
      .returns<WebhookProcessRow[]>()

    if (error) {
      return apiError("INTERNAL_ERROR", "Gagal memproses event webhook LiveKit.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    const row = Array.isArray(data) ? data[0] : null
    if (!row) {
      return apiError("INTERNAL_ERROR", "Respons pemrosesan webhook kosong.", {
        status: 500,
        retryable: true,
        requestId,
      })
    }

    let finalOutcome = row.outcome
    let eventRoomEpoch = row.room_epoch

    // Revoke unauthorized / ejected / over-capacity / closed-room joins on the SFU.
    // Surface transient failures as 503 so LiveKit retries and completes the pending kick.
    if (row.should_kick && row.room_name && row.participant_identity) {
      try {
        await removeLiveKitParticipant(row.room_name, row.participant_identity)
      } catch {
        return apiError(
          "PROVIDER_UNAVAILABLE",
          "Gagal memutus peserta tidak sah dari ruang LiveKit; menunggu percobaan ulang.",
          { status: 503, retryable: true, requestId }
        )
      }

      const { error: markError } = await adminSupabase.rpc(
        "mark_livekit_webhook_kick_completed",
        { p_event_id: eventId }
      )
      if (markError) {
        return apiError(
          "INTERNAL_ERROR",
          "Gagal mencatat penyelesaian pemutusan peserta webhook.",
          { status: 500, retryable: true, requestId }
        )
      }

      if (row.meeting_id) {
        handRaiseStore.clearUser(row.meeting_id, row.participant_identity)
        smartRepeatStore.clearUser(row.meeting_id, row.participant_identity)
      }
    } else if (eventType === "room_finished" && row.outcome === "room_ended" && row.meeting_id) {
      liveGraceReconciler.cancel(row.meeting_id)
      handRaiseStore.clearRoom(row.meeting_id)
      smartRepeatStore.clearRoom(row.meeting_id)
      await stopAiLiveSession({ roomId: row.meeting_id, requestId })
    } else if (eventType === "participant_joined" && row.outcome === "joined" && row.meeting_id) {
      liveGraceReconciler.cancel(row.meeting_id)
    } else if (
      eventType === "participant_left" &&
      row.outcome === "left" &&
      row.meeting_id &&
      row.participant_identity
    ) {
      handRaiseStore.clearUser(row.meeting_id, row.participant_identity)
      smartRepeatStore.clearUser(row.meeting_id, row.participant_identity)
    } else if (
      eventType === "participant_left" &&
      row.outcome === "left_ambiguous_reconcile" &&
      row.room_name &&
      row.participant_identity
    ) {
      // Confirm against LiveKit provider roster before releasing seat on ambiguous leave
      // (e.g., null-SID join followed by named-SID leave, or foreign-SID delayed leave).
      let stillPresent: boolean
      try {
        stillPresent = await isLiveKitParticipantPresent(
          row.room_name,
          row.participant_identity
        )
      } catch (lkErr) {
        if (lkErr instanceof LiveKitConfigError) {
          stillPresent = true
        } else {
          return apiError(
            "PROVIDER_UNAVAILABLE",
            "Gagal memverifikasi roster LiveKit untuk rekonsiliasi peserta keluar.",
            { status: 503, retryable: true, requestId }
          )
        }
      }

      if (!stillPresent) {
        const { data: recRows, error: recError } = await adminSupabase
          .rpc("reconcile_livekit_participant_absent_with_epoch", {
            p_event_id: eventId,
          })
          .returns<
            {
              outcome: string
              meeting_id: string | null
              participant_identity: string | null
              room_epoch: number | null
            }[]
          >()

        if (recError) {
          return apiError(
            "INTERNAL_ERROR",
            "Gagal merekonsiliasi status peserta keluar.",
            { status: 500, retryable: true, requestId }
          )
        }

        const rec = Array.isArray(recRows) ? recRows[0] : null
        if (rec?.room_epoch != null && rec.room_epoch > 0) {
          eventRoomEpoch = rec.room_epoch
        }
        if (rec?.outcome === "left") {
          finalOutcome = "left"
          if (rec.meeting_id && rec.participant_identity) {
            handRaiseStore.clearUser(rec.meeting_id, rec.participant_identity)
            smartRepeatStore.clearUser(rec.meeting_id, rec.participant_identity)
          }
        } else {
          finalOutcome = rec?.outcome ?? "left_other_sid_active"
        }
      } else {
        finalOutcome = "left_other_sid_active"
      }
    }

    // Reconcile when the last human participant leaves while the AI bot is still in the room,
    // including the normal UI leave flow where POST /leave already set state='left'
    // (finalOutcome='ignored_not_joined'), while ignoring expired 'reserved' seats.
    // - If the meeting is no longer active and 0 active members remain: stop the bot immediately.
    // - If the meeting is still active with 0 joined humans: keep the bot alive during the
    //   90s host reconnect grace window (TDD §7.1 line 312) and schedule reconciliation for
    //   at least LIVE_HOST_GRACE_MS (or reservation expiry if later), so returning hosts
    //   recover seamlessly while abandoned rooms & expired reservations always release the slot.
    if (
      eventType === "participant_left" &&
      (finalOutcome === "left" ||
        finalOutcome === "ignored_not_joined" ||
        finalOutcome === "ignored_ejected") &&
      row.meeting_id
    ) {
      const nowIso = new Date().toISOString()
      const { data: activeRows, error: countError } = await adminSupabase
        .from("meeting_members")
        .select("state, reserved_until")
        .eq("meeting_id", row.meeting_id)
        .or(buildActiveMeetingMembersFilter(nowIso))
        .returns<Array<{ state: string; reserved_until: string | null }>>()

      if (countError) {
        // Transient DB read failure: pin the fallback grace timer to the authoritative
        // room_epoch returned by the webhook transaction so a later epoch can never be closed.
        if (eventRoomEpoch != null && eventRoomEpoch > 0) {
          scheduleLiveRoomGraceReconciliation({
            meetingId: row.meeting_id,
            roomEpoch: eventRoomEpoch,
            providerRoom: row.room_name,
            delayMs: LIVE_HOST_GRACE_MS,
            requestId,
          })
        }
      } else {
        const rows = activeRows ?? []
        const activeMemberCount = rows.length
        const joinedCount = rows.filter((r) => r.state === "joined").length

        if (joinedCount === 0) {
          const { data: mRow, error: mError } = await adminSupabase
            .from("meetings")
            .select("status, room_epoch, provider_room")
            .eq("id", row.meeting_id)
            .maybeSingle<{
              status: string
              room_epoch: number
              provider_room: string | null
            }>()

          if (mError) {
            // Transient DB read failure: do not tombstone an active room's AI bot;
            // schedule epoch-pinned grace reconciliation using the webhook's room_epoch.
            if (eventRoomEpoch != null && eventRoomEpoch > 0) {
              scheduleLiveRoomGraceReconciliation({
                meetingId: row.meeting_id,
                roomEpoch: eventRoomEpoch,
                providerRoom: row.room_name,
                delayMs: LIVE_HOST_GRACE_MS,
                requestId,
              })
            }
          } else if (mRow && mRow.status === "active") {
            scheduleLiveRoomGraceReconciliation({
              meetingId: row.meeting_id,
              roomEpoch: mRow.room_epoch,
              providerRoom: mRow.provider_room ?? row.room_name,
              delayMs: LIVE_HOST_GRACE_MS,
              requestId,
            })
          } else if (
            shouldStopLiveBotAfterWebhookLeave({
              eventType,
              finalOutcome,
              meetingId: row.meeting_id,
              activeMemberCount,
              countError,
            })
          ) {
            await stopAiLiveSession({ roomId: row.meeting_id, requestId })
          }
        }
      }
    }

    return apiSuccess(
      {
        event_id: eventId,
        outcome: finalOutcome,
      },
      { status: 200, requestId }
    )
  } catch (err) {
    if (err instanceof SupabaseConfigError) {
      return apiError(
        "PROVIDER_UNAVAILABLE",
        "Layanan basis data admin belum dikonfigurasi pada server.",
        { status: 503, retryable: true, requestId }
      )
    }
    return apiError("INTERNAL_ERROR", "Terjadi gangguan saat memproses webhook.", {
      status: 500,
      retryable: true,
      requestId,
    })
  }
}
