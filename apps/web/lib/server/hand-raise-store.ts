export interface HandRaiseEntry {
  user_id: string
  display_name: string
  raised: boolean
  updated_at: string
  updated_at_ms: number
}

export interface HandRaisePublicEntry {
  user_id: string
  display_name: string
  raised: boolean
  updated_at: string
}

// Ephemeral per-room hand-raise state (TDD §7.3); never persisted as academic logs.
const ROOM_IDLE_TTL_MS = 2 * 60 * 60 * 1_000
const MAX_ACTIVE_ROOMS = 200
const MAX_HANDS_PER_ROOM = 11

interface RoomHandBucket {
  hands: Map<string, HandRaiseEntry>
  touchedAtMs: number
}

function toPublicEntry(entry: HandRaiseEntry): HandRaisePublicEntry {
  return {
    user_id: entry.user_id,
    display_name: entry.display_name,
    raised: entry.raised,
    updated_at: entry.updated_at,
  }
}

export class HandRaiseStore {
  private readonly rooms = new Map<string, RoomHandBucket>()

  setHand(
    params: {
      roomId: string
      userId: string
      displayName: string
      raised: boolean
    },
    nowMs = Date.now()
  ): {
    ok: boolean
    entry: HandRaisePublicEntry
    raisedHands: HandRaisePublicEntry[]
  } {
    this.pruneExpiredRooms(nowMs)

    const updatedAt = new Date(nowMs).toISOString()
    const publicEntry: HandRaisePublicEntry = {
      user_id: params.userId,
      display_name: params.displayName,
      raised: params.raised,
      updated_at: updatedAt,
    }

    if (!params.raised) {
      this.clearUser(params.roomId, params.userId)
      return {
        ok: true,
        entry: publicEntry,
        raisedHands: this.listRaisedHands(params.roomId, nowMs),
      }
    }

    let bucket = this.rooms.get(params.roomId)
    if (!bucket) {
      if (this.rooms.size >= MAX_ACTIVE_ROOMS) {
        this.evictOldestIdleRoom()
      }
      bucket = { hands: new Map(), touchedAtMs: nowMs }
      this.rooms.set(params.roomId, bucket)
    } else {
      bucket.touchedAtMs = nowMs
    }

    if (!bucket.hands.has(params.userId) && bucket.hands.size >= MAX_HANDS_PER_ROOM) {
      return {
        ok: false,
        entry: { ...publicEntry, raised: false },
        raisedHands: this.listRaisedHands(params.roomId, nowMs),
      }
    }

    bucket.hands.set(params.userId, {
      ...publicEntry,
      updated_at_ms: nowMs,
    })

    return {
      ok: true,
      entry: publicEntry,
      raisedHands: this.listRaisedHands(params.roomId, nowMs),
    }
  }

  listRaisedHands(roomId: string, nowMs = Date.now()): HandRaisePublicEntry[] {
    this.pruneExpiredRooms(nowMs)
    const bucket = this.rooms.get(roomId)
    if (!bucket) return []

    return [...bucket.hands.values()]
      .sort((a, b) => a.updated_at_ms - b.updated_at_ms)
      .map(toPublicEntry)
  }

  clearUser(roomId: string, userId: string): void {
    const bucket = this.rooms.get(roomId)
    if (!bucket) return
    bucket.hands.delete(userId)
    if (bucket.hands.size === 0) {
      this.rooms.delete(roomId)
    }
  }

  clearRoom(roomId: string): void {
    this.rooms.delete(roomId)
  }

  resetAll(): void {
    this.rooms.clear()
  }

  private pruneExpiredRooms(nowMs: number): void {
    for (const [roomId, bucket] of this.rooms.entries()) {
      if (nowMs - bucket.touchedAtMs > ROOM_IDLE_TTL_MS) {
        this.rooms.delete(roomId)
      }
    }
  }

  private evictOldestIdleRoom(): void {
    let oldestId: string | null = null
    let oldestTs = Infinity
    for (const [roomId, bucket] of this.rooms.entries()) {
      if (bucket.touchedAtMs < oldestTs) {
        oldestTs = bucket.touchedAtMs
        oldestId = roomId
      }
    }
    if (oldestId !== null) {
      this.rooms.delete(oldestId)
    }
  }
}

const globalForHandRaiseStore = globalThis as typeof globalThis & {
  __rsHandRaiseStore?: HandRaiseStore
}

export const handRaiseStore =
  globalForHandRaiseStore.__rsHandRaiseStore ??
  (globalForHandRaiseStore.__rsHandRaiseStore = new HandRaiseStore())
