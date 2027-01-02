import {
  shouldStopLiveBotAfterWebhookLeave,
  stopAiLiveSession,
} from "./ai-live-client.ts"
import { handRaiseStore } from "./hand-raise-store.ts"
import { deleteLiveKitRoom } from "./livekit.ts"
import { smartRepeatStore } from "./repeat-store.ts"

// TDD §7.1 (line 312): 90-second grace period for rooms without an active human/host,
// and automatic reconciliation when pending reservations expire without a new webhook.
export const LIVE_HOST_GRACE_MS = 90_000
export const RESERVATION_EXPIRY_BUFFER_MS = 1_000
export const GRACE_ERROR_RETRY_DELAY_MS = 15_000
export const MAX_GRACE_ERROR_RETRIES = 3

export type AtomicGraceCloseResult =
  | { kind: "ended"; providerRoom: string | null }
  | { kind: "skip_not_active" }
  | { kind: "skip_epoch_mismatch" }
  | { kind: "skip_humans_present"; joinedCount: number }
  | { kind: "pending_reservation"; latestReservedUntilIso: string | null }
  | { kind: "error" }

export interface GraceReconcileDeps {
  nowMs?: () => number
  maxErrorRetries?: number
  errorRetryDelayMs?: number
  /**
   * Atomically checks meeting status='active', matching roomEpoch, 0 joined humans,
   * and 0 unexpired reservations inside one DB transaction, and transitions the
   * meeting to 'ended' + unlocks system_capacity.active_room_id before any
   * external side effects (stopBot / deleteLiveKitRoom) are executed.
   */
  tryAtomicClose: (params: {
    meetingId: string
    roomEpoch: number
  }) => Promise<AtomicGraceCloseResult>
  clearEphemeralStores: (meetingId: string) => void
  stopBot: (meetingId: string, requestId: string) => Promise<unknown>
  deleteLiveKitRoom: (providerRoom: string) => Promise<unknown>
  reschedule: (delayMs: number, nextErrorAttempt: number) => void
}

export type GraceReconcileOutcome =
  | { action: "skip_not_active" }
  | { action: "skip_epoch_mismatch" }
  | { action: "skip_humans_present"; joinedCount: number }
  | { action: "rescheduled_for_reservation_expiry"; delayMs: number }
  | { action: "rescheduled_after_error"; delayMs: number; nextErrorAttempt: number }
  | { action: "skip_error_exhausted"; errorAttempt: number }
  | { action: "ended_empty_room" }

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
    errorAttempt?: number
  },
  deps: GraceReconcileDeps
): Promise<GraceReconcileOutcome> {
  const errorAttempt = params.errorAttempt ?? 0
  const maxErrorRetries = deps.maxErrorRetries ?? MAX_GRACE_ERROR_RETRIES
  const errorRetryDelayMs = deps.errorRetryDelayMs ?? GRACE_ERROR_RETRY_DELAY_MS

  let atomicResult: AtomicGraceCloseResult
  try {
    atomicResult = await deps.tryAtomicClose({
      meetingId: params.meetingId,
      roomEpoch: params.roomEpoch,
    })
  } catch {
    atomicResult = { kind: "error" }
  }

  if (atomicResult.kind === "error") {
    if (errorAttempt < maxErrorRetries) {
      const nextErrorAttempt = errorAttempt + 1
      deps.reschedule(errorRetryDelayMs, nextErrorAttempt)
      return {
        action: "rescheduled_after_error",
        delayMs: errorRetryDelayMs,
        nextErrorAttempt,
      }
    }
    return { action: "skip_error_exhausted", errorAttempt }
  }

  if (atomicResult.kind === "skip_not_active") {
    return { action: "skip_not_active" }
  }

  if (atomicResult.kind === "skip_epoch_mismatch") {
    return { action: "skip_epoch_mismatch" }
  }

  if (atomicResult.kind === "skip_humans_present") {
    return { action: "skip_humans_present", joinedCount: atomicResult.joinedCount }
  }

  if (atomicResult.kind === "pending_reservation") {
    const nowMs = deps.nowMs ? deps.nowMs() : Date.now()
    const delayMs = computeReservationExpiryDelayMs(
      atomicResult.latestReservedUntilIso,
      nowMs
    )
    deps.reschedule(delayMs, 0)
    return { action: "rescheduled_for_reservation_expiry", delayMs }
  }

  // Only reached AFTER the atomic DB transition to 'ended' + slot unlock succeeded.
  deps.clearEphemeralStores(params.meetingId)

  try {
    await deps.stopBot(params.meetingId, params.requestId)
  } catch {
    // Best-effort: DB room is already ended and global slot unlocked.
  }

  const effectiveProviderRoom =
    atomicResult.providerRoom ?? params.providerRoom ?? null
  if (effectiveProviderRoom) {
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
  generation: number
  timer: ReturnType<typeof setTimeout>
}

export class LiveGraceReconciler {
  private readonly pending = new Map<string, PendingGraceEntry>()
  private readonly generations = new Map<string, number>()

  schedule(params: {
    meetingId: string
    roomEpoch: number
    providerRoom?: string | null
    delayMs: number
    requestId: string
    expectedGeneration?: number
    run: (generation: number) => Promise<unknown>
  }): number | null {
    const key = params.meetingId.trim().toLowerCase()
    if (!key || !Number.isInteger(params.roomEpoch) || params.roomEpoch < 1) {
      return null
    }

    const currentGen = this.generations.get(key) ?? 0
    // Reject stale reschedules from an in-flight callback if cancel() or a newer schedule() ran.
    if (
      params.expectedGeneration !== undefined &&
      currentGen !== params.expectedGeneration
    ) {
      return null
    }

    const existing = this.pending.get(key)
    if (existing) {
      if (params.roomEpoch < existing.roomEpoch) {
        return null
      }
      clearTimeout(existing.timer)
      this.pending.delete(key)
    }

    const myGen = currentGen + 1
    this.generations.set(key, myGen)

    const safeDelay = Math.max(0, Math.floor(params.delayMs))
    const timer = setTimeout(() => {
      const current = this.pending.get(key)
      if (!current || current.timer !== timer || current.generation !== myGen) {
        return
      }
      this.pending.delete(key)
      void params.run(myGen).catch(() => {
        // Never allow unhandled rejection from background timer.
      })
    }, safeDelay)

    if (typeof timer === "object" && timer !== null && "unref" in timer) {
      ;(timer as { unref?: () => void }).unref?.()
    }

    this.pending.set(key, {
      roomEpoch: params.roomEpoch,
      generation: myGen,
      timer,
    })
    return myGen
  }

  cancel(meetingId: string): void {
    const key = meetingId.trim().toLowerCase()
    if (!key) return
    // Always advance generation so any in-flight callback cannot re-arm a zombie timer.
    this.generations.set(key, (this.generations.get(key) ?? 0) + 1)
    const existing = this.pending.get(key)
    if (!existing) return
    clearTimeout(existing.timer)
    this.pending.delete(key)
  }

  hasPending(meetingId: string): boolean {
    return this.pending.has(meetingId.trim().toLowerCase())
  }

  getGeneration(meetingId: string): number {
    return this.generations.get(meetingId.trim().toLowerCase()) ?? 0
  }

  clearAll(): void {
    for (const key of this.pending.keys()) {
      this.generations.set(key, (this.generations.get(key) ?? 0) + 1)
    }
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

interface ReconcileRpcRow {
  outcome: string
  provider_room: string | null
  joined_count: number | null
  latest_reserved_until: string | null
}

export function scheduleLiveRoomGraceReconciliation(params: {
  meetingId: string
  roomEpoch: number
  providerRoom?: string | null
  delayMs?: number
  requestId: string
  errorAttempt?: number
  expectedGeneration?: number
}): void {
  if (!Number.isInteger(params.roomEpoch) || params.roomEpoch < 1) {
    return
  }
  const delayMs = params.delayMs ?? LIVE_HOST_GRACE_MS
  const errorAttempt = params.errorAttempt ?? 0

  const runOnce = async (myGeneration: number) => {
    const { createSupabaseAdminClient } = await import("./supabase")
    const adminSupabase = createSupabaseAdminClient()
    await reconcileLiveRoomAfterGrace(
      {
        meetingId: params.meetingId,
        roomEpoch: params.roomEpoch,
        providerRoom: params.providerRoom ?? null,
        requestId: params.requestId,
        errorAttempt,
      },
      {
        async tryAtomicClose({ meetingId, roomEpoch }) {
          const { data, error } = await adminSupabase
            .rpc("reconcile_empty_meeting_after_grace", {
              p_meeting_id: meetingId,
              p_expected_epoch: roomEpoch,
            })
            .returns<ReconcileRpcRow[]>()

          if (error) {
            return { kind: "error" }
          }
          const row = Array.isArray(data) ? data[0] : null
          if (!row) {
            return { kind: "error" }
          }
          switch (row.outcome) {
            case "ended":
              return { kind: "ended", providerRoom: row.provider_room }
            case "skip_not_active":
              return { kind: "skip_not_active" }
            case "skip_epoch_mismatch":
              return { kind: "skip_epoch_mismatch" }
            case "skip_humans_present":
              return {
                kind: "skip_humans_present",
                joinedCount: row.joined_count ?? 1,
              }
            case "pending_reservation":
              return {
                kind: "pending_reservation",
                latestReservedUntilIso: row.latest_reserved_until,
              }
            default:
              return { kind: "error" }
          }
        },
        clearEphemeralStores(meetingId) {
          handRaiseStore.clearRoom(meetingId)
          smartRepeatStore.clearRoom(meetingId)
        },
        stopBot(meetingId, reqId) {
          return stopAiLiveSession({ roomId: meetingId, requestId: reqId })
        },
        deleteLiveKitRoom(providerRoom) {
          return deleteLiveKitRoom(providerRoom)
        },
        reschedule(nextDelayMs, nextErrorAttempt) {
          scheduleLiveRoomGraceReconciliation({
            meetingId: params.meetingId,
            roomEpoch: params.roomEpoch,
            providerRoom: params.providerRoom ?? null,
            delayMs: nextDelayMs,
            requestId: params.requestId,
            errorAttempt: nextErrorAttempt,
            expectedGeneration: myGeneration,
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
    expectedGeneration: params.expectedGeneration,
    run: runOnce,
  })
}

export type WebhookParticipantLeftOutcome =
  | { action: "ignored" }
  | { action: "humans_still_joined"; joinedCount: number }
  | { action: "scheduled_grace_fallback"; roomEpoch: number }
  | { action: "scheduled_grace"; roomEpoch: number }
  | { action: "skip_epoch_advanced"; eventRoomEpoch: number; currentRoomEpoch: number }
  | { action: "stopped_inactive_bot" }
  | { action: "no_op" }

export interface WebhookParticipantLeftDeps {
  readActiveMembers: () => Promise<
    | { ok: true; rows: Array<{ state: string; reserved_until: string | null }> }
    | { ok: false; error: unknown }
  >
  readMeeting: () => Promise<
    | {
        ok: true
        row: { status: string; room_epoch: number; provider_room: string | null } | null
      }
    | { ok: false; error: unknown }
  >
  scheduleGrace: (params: {
    meetingId: string
    roomEpoch: number
    providerRoom: string | null
    delayMs: number
    requestId: string
  }) => void
  stopBot: (meetingId: string, requestId: string) => Promise<unknown>
}

/**
 * Production webhook participant_left post-processing helper.
 * Pins fallback grace reconciliation to the authoritative room_epoch returned by
 * the webhook transaction when subsequent DB reads fail, never lets a stale-epoch
 * leave overwrite a newer epoch's timer, and stops the bot immediately only when
 * the meeting is no longer active.
 */
export async function reconcileWebhookParticipantLeft(
  params: {
    eventType: string
    finalOutcome: string
    meetingId: string | null | undefined
    roomName: string | null
    eventRoomEpoch: number | null | undefined
    requestId: string
    graceDelayMs?: number
  },
  deps: WebhookParticipantLeftDeps
): Promise<WebhookParticipantLeftOutcome> {
  if (
    params.eventType !== "participant_left" ||
    (params.finalOutcome !== "left" &&
      params.finalOutcome !== "ignored_not_joined" &&
      params.finalOutcome !== "ignored_ejected") ||
    !params.meetingId
  ) {
    return { action: "ignored" }
  }

  const delayMs = params.graceDelayMs ?? LIVE_HOST_GRACE_MS
  const meetingId = params.meetingId
  const eventEpoch =
    params.eventRoomEpoch != null &&
    Number.isInteger(params.eventRoomEpoch) &&
    params.eventRoomEpoch > 0
      ? params.eventRoomEpoch
      : null

  const membersRes = await deps.readActiveMembers()
  if (!membersRes.ok) {
    if (eventEpoch !== null) {
      deps.scheduleGrace({
        meetingId,
        roomEpoch: eventEpoch,
        providerRoom: params.roomName,
        delayMs,
        requestId: params.requestId,
      })
      return { action: "scheduled_grace_fallback", roomEpoch: eventEpoch }
    }
    return { action: "no_op" }
  }

  const activeMemberCount = membersRes.rows.length
  const joinedCount = membersRes.rows.filter((r) => r.state === "joined").length
  if (joinedCount > 0) {
    return { action: "humans_still_joined", joinedCount }
  }

  const meetingRes = await deps.readMeeting()
  if (!meetingRes.ok) {
    if (eventEpoch !== null) {
      deps.scheduleGrace({
        meetingId,
        roomEpoch: eventEpoch,
        providerRoom: params.roomName,
        delayMs,
        requestId: params.requestId,
      })
      return { action: "scheduled_grace_fallback", roomEpoch: eventEpoch }
    }
    return { action: "no_op" }
  }

  const mRow = meetingRes.row
  if (mRow && mRow.status === "active") {
    if (eventEpoch !== null && mRow.room_epoch !== eventEpoch) {
      return {
        action: "skip_epoch_advanced",
        eventRoomEpoch: eventEpoch,
        currentRoomEpoch: mRow.room_epoch,
      }
    }
    const targetEpoch = eventEpoch ?? mRow.room_epoch
    if (Number.isInteger(targetEpoch) && targetEpoch > 0) {
      deps.scheduleGrace({
        meetingId,
        roomEpoch: targetEpoch,
        providerRoom: mRow.provider_room ?? params.roomName,
        delayMs,
        requestId: params.requestId,
      })
      return { action: "scheduled_grace", roomEpoch: targetEpoch }
    }
    return { action: "no_op" }
  }

  if (
    shouldStopLiveBotAfterWebhookLeave({
      eventType: params.eventType,
      finalOutcome: params.finalOutcome,
      meetingId,
      activeMemberCount,
      countError: null,
    })
  ) {
    await deps.stopBot(meetingId, params.requestId)
    return { action: "stopped_inactive_bot" }
  }

  return { action: "no_op" }
}
