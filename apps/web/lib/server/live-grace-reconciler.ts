import { stopAiLiveSession } from "./ai-live-client.ts"
import { handRaiseStore } from "./hand-raise-store.ts"
import { deleteLiveKitRoom } from "./livekit.ts"
import { smartRepeatStore } from "./repeat-store.ts"

// TDD §7.1 (line 312): 90-second grace period for rooms without an active human/host,
// and automatic reconciliation when pending reservations expire without a new webhook.
export const LIVE_HOST_GRACE_MS = 90_000
export const RESERVATION_EXPIRY_BUFFER_MS = 1_000

export type GraceReconcileMeetingRead =
  | {
      kind: "found"
      id: string
      status: string
      roomEpoch: number
      providerRoom: string | null
    }
  | { kind: "not_found" }
  | { kind: "error" }

export type GraceReconcileRosterRead =
  | {
      kind: "ok"
      joinedCount: number
      unexpiredReservedCount: number
      latestReservedUntilIso: string | null
    }
  | { kind: "error" }

export interface GraceReconcileDeps {
  nowMs?: () => number
  readMeeting: (meetingId: string) => Promise<GraceReconcileMeetingRead>
  readActiveRoster: (
    meetingId: string,
    nowIso: string
  ) => Promise<GraceReconcileRosterRead>
  clearEphemeralStores: (meetingId: string) => void
  stopBot: (meetingId: string, requestId: string) => Promise<unknown>
  endMeetingAndUnlock: (params: {
    meetingId: string
    roomEpoch: number
    providerRoom: string
  }) => Promise<unknown>
  deleteLiveKitRoom: (providerRoom: string) => Promise<unknown>
  reschedule: (delayMs: number) => void
}

export type GraceReconcileOutcome =
  | { action: "skip_not_active" }
  | { action: "skip_epoch_mismatch" }
  | { action: "skip_humans_present"; joinedCount: number }
  | { action: "rescheduled_for_reservation_expiry"; delayMs: number }
  | { action: "ended_empty_room" }
  | { action: "skip_error" }

export function computeReservationExpiryDelayMs(
  latestReservedUntilIso: string | null,
  nowMs: number
): number {
  if (!latestReservedUntilIso) {
    return LIVE_HOST_GRACE_MS
  }
  const expiresAtMs = Date.parse(latestReservedUntilIso)
  if (!Number.isFinite(expiresAtMs)) {
    return LIVE_HOST_GRACE_MS
  }
  const remaining = expiresAtMs - nowMs + RESERVATION_EXPIRY_BUFFER_MS
  return Math.max(RESERVATION_EXPIRY_BUFFER_MS, Math.min(LIVE_HOST_GRACE_MS, remaining))
}

export async function reconcileLiveRoomAfterGrace(
  params: {
    meetingId: string
    roomEpoch: number
    providerRoom?: string | null
    requestId: string
  },
  deps: GraceReconcileDeps
): Promise<GraceReconcileOutcome> {
  const meeting = await deps.readMeeting(params.meetingId)
  if (meeting.kind === "error") {
    return { action: "skip_error" }
  }
  if (meeting.kind === "not_found" || meeting.status !== "active") {
    return { action: "skip_not_active" }
  }
  if (meeting.roomEpoch !== params.roomEpoch) {
    return { action: "skip_epoch_mismatch" }
  }

  const nowMs = deps.nowMs ? deps.nowMs() : Date.now()
  const nowIso = new Date(nowMs).toISOString()
  const roster = await deps.readActiveRoster(params.meetingId, nowIso)
  if (roster.kind === "error") {
    return { action: "skip_error" }
  }

  if (roster.joinedCount > 0) {
    return { action: "skip_humans_present", joinedCount: roster.joinedCount }
  }

  if (roster.unexpiredReservedCount > 0) {
    const delayMs = computeReservationExpiryDelayMs(
      roster.latestReservedUntilIso,
      nowMs
    )
    deps.reschedule(delayMs)
    return { action: "rescheduled_for_reservation_expiry", delayMs }
  }

  deps.clearEphemeralStores(params.meetingId)

  try {
    await deps.stopBot(params.meetingId, params.requestId)
  } catch {
    // Best-effort: still release DB slot & LiveKit room even if AI service is temporarily unreachable.
  }

  const effectiveProviderRoom = meeting.providerRoom ?? params.providerRoom ?? null
  if (effectiveProviderRoom) {
    try {
      await deps.endMeetingAndUnlock({
        meetingId: params.meetingId,
        roomEpoch: params.roomEpoch,
        providerRoom: effectiveProviderRoom,
      })
    } catch {
      // Best-effort; idempotent RPC can be retried on subsequent reconciliation.
    }

    try {
      await deps.deleteLiveKitRoom(effectiveProviderRoom)
    } catch {
      // Best-effort; room may already be closed on LiveKit.
    }
  }

  return { action: "ended_empty_room" }
}

interface PendingGraceEntry {
  roomEpoch: number
  timer: ReturnType<typeof setTimeout>
}

export class LiveGraceReconciler {
  private readonly pending = new Map<string, PendingGraceEntry>()

  schedule(params: {
    meetingId: string
    roomEpoch: number
    providerRoom?: string | null
    delayMs: number
    requestId: string
    run: () => Promise<unknown>
  }): void {
    const key = params.meetingId.trim().toLowerCase()
    if (!key) return

    const existing = this.pending.get(key)
    if (existing) {
      if (params.roomEpoch < existing.roomEpoch) {
        return
      }
      clearTimeout(existing.timer)
      this.pending.delete(key)
    }

    const safeDelay = Math.max(0, Math.floor(params.delayMs))
    const timer = setTimeout(() => {
      const current = this.pending.get(key)
      if (!current || current.timer !== timer) {
        return
      }
      this.pending.delete(key)
      void params.run().catch(() => {
        // Never allow unhandled rejection from background timer.
      })
    }, safeDelay)

    if (typeof timer === "object" && timer !== null && "unref" in timer) {
      ;(timer as { unref?: () => void }).unref?.()
    }

    this.pending.set(key, {
      roomEpoch: params.roomEpoch,
      timer,
    })
  }

  cancel(meetingId: string): void {
    const key = meetingId.trim().toLowerCase()
    const existing = this.pending.get(key)
    if (!existing) return
    clearTimeout(existing.timer)
    this.pending.delete(key)
  }

  hasPending(meetingId: string): boolean {
    return this.pending.has(meetingId.trim().toLowerCase())
  }

  clearAll(): void {
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer)
    }
    this.pending.clear()
  }
}

const globalForGrace = globalThis as unknown as {
  __ruangsetaraLiveGraceReconciler?: LiveGraceReconciler
}

export const liveGraceReconciler =
  globalForGrace.__ruangsetaraLiveGraceReconciler ??
  (globalForGrace.__ruangsetaraLiveGraceReconciler = new LiveGraceReconciler())

export function scheduleLiveRoomGraceReconciliation(params: {
  meetingId: string
  roomEpoch: number
  providerRoom?: string | null
  delayMs?: number
  requestId: string
}): void {
  const delayMs = params.delayMs ?? LIVE_HOST_GRACE_MS

  const runOnce = async () => {
    const { createSupabaseAdminClient } = await import("./supabase")
    const adminSupabase = createSupabaseAdminClient()
    await reconcileLiveRoomAfterGrace(
      {
        meetingId: params.meetingId,
        roomEpoch: params.roomEpoch,
        providerRoom: params.providerRoom ?? null,
        requestId: params.requestId,
      },
      {
        async readMeeting(meetingId) {
          const { data, error } = await adminSupabase
            .from("meetings")
            .select("id, status, room_epoch, provider_room")
            .eq("id", meetingId)
            .maybeSingle<{
              id: string
              status: string
              room_epoch: number
              provider_room: string | null
            }>()
          if (error) return { kind: "error" }
          if (!data) return { kind: "not_found" }
          return {
            kind: "found",
            id: data.id,
            status: data.status,
            roomEpoch: data.room_epoch,
            providerRoom: data.provider_room,
          }
        },
        async readActiveRoster(meetingId, nowIso) {
          const { data, error } = await adminSupabase
            .from("meeting_members")
            .select("state, reserved_until")
            .eq("meeting_id", meetingId)
            .or(`state.eq.joined,and(state.eq.reserved,reserved_until.gt.${nowIso})`)
            .returns<Array<{ state: string; reserved_until: string | null }>>()
          if (error) return { kind: "error" }
          const rows = data ?? []
          let joinedCount = 0
          let unexpiredReservedCount = 0
          let latestReservedUntilIso: string | null = null
          let latestMs = -1
          for (const row of rows) {
            if (row.state === "joined") {
              joinedCount += 1
            } else if (row.state === "reserved") {
              unexpiredReservedCount += 1
              if (row.reserved_until) {
                const ms = Date.parse(row.reserved_until)
                if (Number.isFinite(ms) && ms > latestMs) {
                  latestMs = ms
                  latestReservedUntilIso = row.reserved_until
                }
              }
            }
          }
          return {
            kind: "ok",
            joinedCount,
            unexpiredReservedCount,
            latestReservedUntilIso,
          }
        },
        clearEphemeralStores(meetingId) {
          handRaiseStore.clearRoom(meetingId)
          smartRepeatStore.clearRoom(meetingId)
        },
        stopBot(meetingId, reqId) {
          return stopAiLiveSession({ roomId: meetingId, requestId: reqId })
        },
        async endMeetingAndUnlock({ meetingId, roomEpoch, providerRoom }) {
          const { error } = await adminSupabase.rpc(
            "process_livekit_webhook_event",
            {
              p_event_id: `grace-reconcile:${meetingId}:epoch-${roomEpoch}`,
              p_event_type: "room_finished",
              p_room_name: providerRoom,
              p_participant_identity: null,
              p_event_created_at: new Date().toISOString(),
              p_participant_sid: null,
            }
          )
          if (error) {
            throw error
          }
        },
        deleteLiveKitRoom(providerRoom) {
          return deleteLiveKitRoom(providerRoom)
        },
        reschedule(nextDelayMs) {
          scheduleLiveRoomGraceReconciliation({
            meetingId: params.meetingId,
            roomEpoch: params.roomEpoch,
            providerRoom: params.providerRoom ?? null,
            delayMs: nextDelayMs,
            requestId: params.requestId,
          })
        },
      }
    )
  }

  liveGraceReconciler.schedule({
    meetingId: params.meetingId,
    roomEpoch: params.roomEpoch,
    providerRoom: params.providerRoom ?? null,
    delayMs,
    requestId: params.requestId,
    run: runOnce,
  })
}
