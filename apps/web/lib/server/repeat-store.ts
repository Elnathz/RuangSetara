import { randomUUID } from "node:crypto"

export type RepeatRequestStatus = "pending" | "acknowledged" | "closed"

export interface RepeatRequestRecord {
  request_id: string
  room_id: string
  requester_id: string
  requester_name: string
  segment_id: string | null
  context_text: string | null
  speaker_name: string | null
  status: RepeatRequestStatus
  created_at: string
  acknowledged_at: string | null
  closed_at: string | null
  created_at_ms: number
}

export interface RepeatPublicItem {
  request_id: string
  requester_id: string
  requester_name: string
  segment_id: string | null
  context_text: string | null
  speaker_name: string | null
  status: RepeatRequestStatus
  created_at: string
  acknowledged_at: string | null
  closed_at: string | null
}

export type CreateRepeatOutcome =
  | { kind: "created"; item: RepeatPublicItem }
  | { kind: "deduped"; item: RepeatPublicItem }
  | { kind: "conflict" }
  | { kind: "cooldown"; retryAfterSeconds: number }
  | { kind: "queue_full" }

export type TransitionRepeatOutcome =
  | { ok: true; item: RepeatPublicItem }
  | { ok: false; code: "RESOURCE_NOT_FOUND" | "CONFLICT" }

// TDD §13: 30s generic bucket dedupe, 5s cooldown, transient in-memory per room (no DB persistence).
const GENERIC_DEDUPE_WINDOW_MS = 30_000
const REQUESTER_COOLDOWN_MS = 5_000
const ROOM_IDLE_TTL_MS = 5 * 60 * 60 * 1_000
const MAX_REQUESTS_PER_ROOM = 200
const MAX_ACTIVE_ROOMS = 200

function normalizeId(value: string): string {
  return value.trim().toLowerCase()
}

function normalizeOptionalId(value?: string | null): string | null {
  const trimmed = value?.trim()
  return trimmed ? trimmed.toLowerCase() : null
}

interface RoomRepeatBucket {
  requests: RepeatRequestRecord[]
  lastCreatedByUser: Map<string, number>
  touchedAtMs: number
}

function toPublicItem(rec: RepeatRequestRecord): RepeatPublicItem {
  return {
    request_id: rec.request_id,
    requester_id: rec.requester_id,
    requester_name: rec.requester_name,
    segment_id: rec.segment_id,
    context_text: rec.context_text,
    speaker_name: rec.speaker_name,
    status: rec.status,
    created_at: rec.created_at,
    acknowledged_at: rec.acknowledged_at,
    closed_at: rec.closed_at,
  }
}

export class SmartRepeatStore {
  private readonly rooms = new Map<string, RoomRepeatBucket>()

  createOrDedupe(
    params: {
      roomId: string
      requesterId: string
      requesterName: string
      requestId?: string | null
      segmentId?: string | null
      contextText?: string | null
      speakerName?: string | null
    },
    nowMs = Date.now()
  ): CreateRepeatOutcome {
    this.pruneExpiredRooms(nowMs)
    const roomId = normalizeId(params.roomId)
    const requesterId = normalizeId(params.requesterId)
    const bucket = this.getOrCreateBucket(roomId, nowMs)

    const requestedId = normalizeOptionalId(params.requestId)
    const segmentId = normalizeOptionalId(params.segmentId)

    if (requestedId) {
      const byId = bucket.requests.find((item) => item.request_id === requestedId)
      if (byId) {
        // Reject cross-user request_id collision or same-key payload mismatch (TDD §15.1).
        if (
          byId.requester_id !== requesterId ||
          byId.segment_id !== segmentId
        ) {
          return { kind: "conflict" }
        }
        return { kind: "deduped", item: toPublicItem(byId) }
      }
    }

    // Deduplicate pending requests from the same requester on the same segment
    // or within the 30-second generic bucket (TDD §13).
    const existingPending = bucket.requests.find((item) => {
      if (item.requester_id !== requesterId || item.status !== "pending") {
        return false
      }
      if (segmentId !== null) {
        return item.segment_id === segmentId
      }
      return (
        item.segment_id === null &&
        nowMs - item.created_at_ms < GENERIC_DEDUPE_WINDOW_MS
      )
    })

    if (existingPending) {
      return { kind: "deduped", item: toPublicItem(existingPending) }
    }

    // 5-second cooldown for creating a new distinct request per requester.
    const lastCreated = bucket.lastCreatedByUser.get(requesterId)
    if (lastCreated !== undefined && nowMs - lastCreated < REQUESTER_COOLDOWN_MS) {
      const retryMs = Math.max(1_000, REQUESTER_COOLDOWN_MS - (nowMs - lastCreated))
      return { kind: "cooldown", retryAfterSeconds: Math.ceil(retryMs / 1_000) }
    }

    // Protect active (pending/acknowledged) items at capacity: evict oldest closed item first;
    // if all 200 slots are active, reject cleanly without dropping any active request.
    if (bucket.requests.length >= MAX_REQUESTS_PER_ROOM) {
      const oldestClosedIndex = bucket.requests.findIndex(
        (item) => item.status === "closed"
      )
      if (oldestClosedIndex === -1) {
        return { kind: "queue_full" }
      }
      bucket.requests.splice(oldestClosedIndex, 1)
    }

    const record: RepeatRequestRecord = {
      request_id: requestedId ?? randomUUID(),
      room_id: roomId,
      requester_id: requesterId,
      requester_name: params.requesterName,
      segment_id: segmentId,
      context_text: params.contextText?.trim() || null,
      speaker_name: params.speakerName?.trim() || null,
      status: "pending",
      created_at: new Date(nowMs).toISOString(),
      acknowledged_at: null,
      closed_at: null,
      created_at_ms: nowMs,
    }

    bucket.requests.push(record)
    bucket.lastCreatedByUser.set(requesterId, nowMs)

    return { kind: "created", item: toPublicItem(record) }
  }

  acknowledge(
    roomId: string,
    requestId: string,
    nowMs = Date.now()
  ): TransitionRepeatOutcome {
    const normalizedRoomId = normalizeId(roomId)
    const normalizedRequestId = normalizeId(requestId)
    const bucket = this.getLiveBucket(normalizedRoomId, nowMs)
    if (!bucket) return { ok: false, code: "RESOURCE_NOT_FOUND" }

    const record = bucket.requests.find(
      (item) => item.request_id === normalizedRequestId
    )
    if (!record) return { ok: false, code: "RESOURCE_NOT_FOUND" }

    if (record.status === "closed") {
      return { ok: false, code: "CONFLICT" }
    }

    if (record.status === "pending") {
      record.status = "acknowledged"
      record.acknowledged_at = new Date(nowMs).toISOString()
    }

    return { ok: true, item: toPublicItem(record) }
  }

  close(
    roomId: string,
    requestId: string,
    nowMs = Date.now()
  ): TransitionRepeatOutcome {
    const normalizedRoomId = normalizeId(roomId)
    const normalizedRequestId = normalizeId(requestId)
    const bucket = this.getLiveBucket(normalizedRoomId, nowMs)
    if (!bucket) return { ok: false, code: "RESOURCE_NOT_FOUND" }

    const record = bucket.requests.find(
      (item) => item.request_id === normalizedRequestId
    )
    if (!record) return { ok: false, code: "RESOURCE_NOT_FOUND" }

    // Idempotent close (TDD §15.2).
    if (record.status !== "closed") {
      record.status = "closed"
      record.closed_at = new Date(nowMs).toISOString()
    }

    return { ok: true, item: toPublicItem(record) }
  }

  getSnapshotState(
    roomId: string,
    viewerId: string,
    isHost: boolean,
    nowMs = Date.now()
  ): {
    my_pending: RepeatPublicItem | null
    host_queue: RepeatPublicItem[]
  } {
    const normalizedRoomId = normalizeId(roomId)
    const normalizedViewerId = normalizeId(viewerId)
    const bucket = this.getLiveBucket(normalizedRoomId, nowMs)
    if (!bucket) {
      return { my_pending: null, host_queue: [] }
    }

    const ownActive = [...bucket.requests]
      .reverse()
      .find(
        (item) =>
          item.requester_id === normalizedViewerId &&
          (item.status === "pending" || item.status === "acknowledged")
      )

    const hostQueue = isHost
      ? bucket.requests
          .filter(
            (item) =>
              item.status === "pending" || item.status === "acknowledged"
          )
          .map(toPublicItem)
      : []

    return {
      my_pending: ownActive ? toPublicItem(ownActive) : null,
      host_queue: hostQueue,
    }
  }

  clearUser(roomId: string, userId: string): void {
    const normalizedRoomId = normalizeId(roomId)
    const normalizedUserId = normalizeId(userId)
    const bucket = this.rooms.get(normalizedRoomId)
    if (!bucket) return
    bucket.requests = bucket.requests.filter(
      (item) => item.requester_id !== normalizedUserId
    )
    bucket.lastCreatedByUser.delete(normalizedUserId)
    if (bucket.requests.length === 0 && bucket.lastCreatedByUser.size === 0) {
      this.rooms.delete(normalizedRoomId)
    }
  }

  clearRoom(roomId: string): void {
    this.rooms.delete(normalizeId(roomId))
  }

  resetAll(): void {
    this.rooms.clear()
  }

  private getLiveBucket(roomId: string, nowMs: number): RoomRepeatBucket | null {
    const bucket = this.rooms.get(roomId)
    if (!bucket) return null
    if (nowMs - bucket.touchedAtMs > ROOM_IDLE_TTL_MS) {
      this.rooms.delete(roomId)
      return null
    }
    bucket.touchedAtMs = nowMs
    return bucket
  }

  private getOrCreateBucket(roomId: string, nowMs: number): RoomRepeatBucket {
    let bucket = this.rooms.get(roomId)
    if (!bucket) {
      if (this.rooms.size >= MAX_ACTIVE_ROOMS) {
        let oldestRoomId: string | null = null
        let oldestTouched = Number.POSITIVE_INFINITY
        for (const [existingId, existingBucket] of this.rooms.entries()) {
          if (existingBucket.touchedAtMs < oldestTouched) {
            oldestTouched = existingBucket.touchedAtMs
            oldestRoomId = existingId
          }
        }
        if (oldestRoomId !== null) {
          this.rooms.delete(oldestRoomId)
        }
      }
      bucket = {
        requests: [],
        lastCreatedByUser: new Map(),
        touchedAtMs: nowMs,
      }
      this.rooms.set(roomId, bucket)
    } else {
      bucket.touchedAtMs = nowMs
    }
    return bucket
  }

  private pruneExpiredRooms(nowMs: number): void {
    for (const [roomId, bucket] of this.rooms.entries()) {
      if (nowMs - bucket.touchedAtMs > ROOM_IDLE_TTL_MS) {
        this.rooms.delete(roomId)
      }
    }
  }
}

const globalForRepeatStore = globalThis as typeof globalThis & {
  __rsSmartRepeatStore?: SmartRepeatStore
}

export const smartRepeatStore =
  globalForRepeatStore.__rsSmartRepeatStore ??
  (globalForRepeatStore.__rsSmartRepeatStore = new SmartRepeatStore())
