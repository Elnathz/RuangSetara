import assert from "node:assert/strict"
import test from "node:test"
import type { SupabaseClient } from "@supabase/supabase-js"

import { getAuthorizedMeetingMember } from "../lib/server/meeting-access.ts"
import { SmartRepeatStore } from "../lib/server/repeat-store.ts"

const ROOM_ID = "00000000-0000-4000-8000-000000000101"
const HOST_ID = "00000000-0000-4000-8000-000000000301"
const USER_A = "00000000-0000-4000-8000-000000000302"
const USER_B = "00000000-0000-4000-8000-000000000303"
const SEG_1 = "00000000-0000-4000-8000-000000000201"
const SEG_2 = "00000000-0000-4000-8000-000000000202"

test("SmartRepeatStore deduplicates same segment and enforces 5s cooldown for distinct requests", () => {
  const store = new SmartRepeatStore()
  const t0 = 1_700_000_000_000

  const first = store.createOrDedupe(
    {
      roomId: ROOM_ID,
      requesterId: USER_A,
      requesterName: "Peserta A",
      segmentId: SEG_1,
    },
    t0
  )
  assert.equal(first.kind, "created")
  if (first.kind !== "created") return
  assert.equal(first.item.status, "pending")
  assert.equal(first.item.segment_id, SEG_1)

  // Duplicate on same pending segment returns existing request (deduped)
  const dup = store.createOrDedupe(
    {
      roomId: ROOM_ID,
      requesterId: USER_A,
      requesterName: "Peserta A",
      segmentId: SEG_1,
    },
    t0 + 2_000
  )
  assert.equal(dup.kind, "deduped")
  if (dup.kind === "deduped") {
    assert.equal(dup.item.request_id, first.item.request_id)
  }

  // Distinct segment within 5s hits cooldown
  const cooling = store.createOrDedupe(
    {
      roomId: ROOM_ID,
      requesterId: USER_A,
      requesterName: "Peserta A",
      segmentId: SEG_2,
    },
    t0 + 3_000
  )
  assert.equal(cooling.kind, "cooldown")

  // Distinct segment after 5s succeeds
  const second = store.createOrDedupe(
    {
      roomId: ROOM_ID,
      requesterId: USER_A,
      requesterName: "Peserta A",
      segmentId: SEG_2,
    },
    t0 + 6_000
  )
  assert.equal(second.kind, "created")
})

test("SmartRepeatStore deduplicates generic (null segment) requests within 30s bucket", () => {
  const store = new SmartRepeatStore()
  const t0 = 1_700_000_000_000

  const first = store.createOrDedupe(
    {
      roomId: ROOM_ID,
      requesterId: USER_A,
      requesterName: "Peserta A",
      segmentId: null,
    },
    t0
  )
  assert.equal(first.kind, "created")

  const dupWithin30s = store.createOrDedupe(
    {
      roomId: ROOM_ID,
      requesterId: USER_A,
      requesterName: "Peserta A",
      segmentId: null,
    },
    t0 + 15_000
  )
  assert.equal(dupWithin30s.kind, "deduped")

  const after30s = store.createOrDedupe(
    {
      roomId: ROOM_ID,
      requesterId: USER_A,
      requesterName: "Peserta A",
      segmentId: null,
    },
    t0 + 31_000
  )
  assert.equal(after30s.kind, "created")
})

test("SmartRepeatStore supports idempotent request_id, ack/close transitions, and host vs participant snapshots", () => {
  const store = new SmartRepeatStore()
  const t0 = 1_700_000_000_000
  const reqId = "00000000-0000-4000-8000-000000000801"

  const r1 = store.createOrDedupe(
    {
      roomId: ROOM_ID,
      requesterId: USER_A,
      requesterName: "Peserta A",
      requestId: reqId,
      segmentId: SEG_1,
    },
    t0
  )
  assert.equal(r1.kind, "created")

  const r2 = store.createOrDedupe(
    {
      roomId: ROOM_ID,
      requesterId: USER_B,
      requesterName: "Peserta B",
      segmentId: SEG_2,
    },
    t0 + 1_000
  )
  assert.equal(r2.kind, "created")

  // Idempotent retry with identical payload returns deduped
  const retrySame = store.createOrDedupe(
    {
      roomId: ROOM_ID,
      requesterId: USER_A,
      requesterName: "Peserta A",
      requestId: reqId,
      segmentId: SEG_1,
    },
    t0 + 2_000
  )
  assert.equal(retrySame.kind, "deduped")
  if (retrySame.kind === "deduped") {
    assert.equal(retrySame.item.request_id, reqId)
  }

  // Same request_id with different payload must return conflict (TDD §15.1)
  const retryMismatch = store.createOrDedupe(
    {
      roomId: ROOM_ID,
      requesterId: USER_A,
      requesterName: "Peserta A",
      requestId: reqId,
      segmentId: SEG_2,
    },
    t0 + 2_100
  )
  assert.equal(retryMismatch.kind, "conflict")

  // Cross-user request_id collision must return conflict
  const crossUserCollision = store.createOrDedupe(
    {
      roomId: ROOM_ID,
      requesterId: USER_B,
      requesterName: "Peserta B",
      requestId: reqId,
      segmentId: SEG_1,
    },
    t0 + 2_200
  )
  assert.equal(crossUserCollision.kind, "conflict")

  // Participant snapshot hides host_queue; host snapshot returns FIFO queue
  const participantSnap = store.getSnapshotState(ROOM_ID, USER_A, false, t0 + 2_500)
  assert.equal(participantSnap.my_pending?.request_id, reqId)
  assert.deepEqual(participantSnap.host_queue, [])

  const hostSnap = store.getSnapshotState(ROOM_ID, HOST_ID, true, t0 + 2_600)
  assert.equal(hostSnap.host_queue.length, 2)
  assert.equal(hostSnap.host_queue[0]?.request_id, reqId)

  // Acknowledge -> Close (idempotent) -> Ack after close rejected
  const ack = store.acknowledge(ROOM_ID, reqId, t0 + 3_000)
  assert.equal(ack.ok, true)
  if (ack.ok) {
    assert.equal(ack.item.status, "acknowledged")
    assert.ok(ack.item.acknowledged_at)
  }

  const closed1 = store.close(ROOM_ID, reqId, t0 + 4_000)
  assert.equal(closed1.ok, true)
  if (closed1.ok) assert.equal(closed1.item.status, "closed")

  const closed2 = store.close(ROOM_ID, reqId, t0 + 5_000)
  assert.equal(closed2.ok, true)

  const ackAfterClose = store.acknowledge(ROOM_ID, reqId, t0 + 6_000)
  assert.equal(ackAfterClose.ok, false)
  if (!ackAfterClose.ok) assert.equal(ackAfterClose.code, "CONFLICT")

  // clearRoom wipes transient memory
  store.clearRoom(ROOM_ID)
  assert.deepEqual(store.getSnapshotState(ROOM_ID, HOST_ID, true), {
    my_pending: null,
    host_queue: [],
  })
})

test("SmartRepeatStore protects active items at 200 cap, evicts closed history first, and preserves oldest pending for host", () => {
  const store = new SmartRepeatStore()
  const t0 = 1_700_000_000_000
  const ids: string[] = []

  for (let i = 0; i < 200; i++) {
    const reqId = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`
    const segId = `00000000-0000-4000-9000-${String(i).padStart(12, "0")}`
    const res = store.createOrDedupe(
      {
        roomId: ROOM_ID,
        requesterId: USER_A,
        requesterName: "Peserta A",
        requestId: reqId,
        segmentId: segId,
      },
      t0 + i * 6_000
    )
    assert.equal(res.kind, "created")
    ids.push(reqId)
  }

  // 201st distinct request while all 200 are active must return queue_full without dropping r0
  const req201 = "00000000-0000-4000-8000-000000000200"
  const seg201 = "00000000-0000-4000-9000-000000000200"
  const blocked = store.createOrDedupe(
    {
      roomId: ROOM_ID,
      requesterId: USER_A,
      requesterName: "Peserta A",
      requestId: req201,
      segmentId: seg201,
    },
    t0 + 200 * 6_000
  )
  assert.equal(blocked.kind, "queue_full")

  // Host queue still starts at r0 and host can acknowledge r0
  const snapBefore = store.getSnapshotState(ROOM_ID, HOST_ID, true, t0 + 200 * 6_000 + 500)
  assert.equal(snapBefore.host_queue.length, 200)
  assert.equal(snapBefore.host_queue[0]?.request_id, ids[0])

  const ack0 = store.acknowledge(ROOM_ID, ids[0]!, t0 + 200 * 6_000 + 1_000)
  assert.equal(ack0.ok, true)
  if (ack0.ok) assert.equal(ack0.item.status, "acknowledged")

  // Still full because r0 is acknowledged (still active)
  const stillBlocked = store.createOrDedupe(
    {
      roomId: ROOM_ID,
      requesterId: USER_A,
      requesterName: "Peserta A",
      requestId: req201,
      segmentId: seg201,
    },
    t0 + 201 * 6_000
  )
  assert.equal(stillBlocked.kind, "queue_full")

  // Closing r0 frees 1 slot by evicting closed history first; 201st request succeeds and r1 remains intact
  const close0 = store.close(ROOM_ID, ids[0]!, t0 + 201 * 6_000 + 1_000)
  assert.equal(close0.ok, true)

  const accepted = store.createOrDedupe(
    {
      roomId: ROOM_ID,
      requesterId: USER_A,
      requesterName: "Peserta A",
      requestId: req201,
      segmentId: seg201,
    },
    t0 + 202 * 6_000
  )
  assert.equal(accepted.kind, "created")

  const snapAfter = store.getSnapshotState(ROOM_ID, HOST_ID, true, t0 + 202 * 6_000 + 500)
  assert.equal(snapAfter.host_queue.length, 200)
  assert.equal(snapAfter.host_queue[0]?.request_id, ids[1])
  assert.equal(snapAfter.host_queue[199]?.request_id, req201)
})

test("SmartRepeatStore normalizes UUID casing across roomId, requestId, segmentId, snapshot, and clearRoom", () => {
  const store = new SmartRepeatStore()
  const t0 = 1_700_000_000_000
  const roomLower = "00000000-0000-4000-8000-abcdef000101"
  const roomUpper = roomLower.toUpperCase()
  const reqLower = "00000000-0000-4000-8000-abcdef000801"
  const reqUpper = reqLower.toUpperCase()
  const segLower = "00000000-0000-4000-8000-abcdef000201"
  const segUpper = segLower.toUpperCase()

  const created = store.createOrDedupe(
    {
      roomId: roomUpper,
      requesterId: USER_A.toUpperCase(),
      requesterName: "Peserta A",
      requestId: reqUpper,
      segmentId: segUpper,
    },
    t0
  )
  assert.equal(created.kind, "created")
  if (created.kind !== "created") return
  assert.equal(created.item.request_id, reqLower)
  assert.equal(created.item.segment_id, segLower)

  // Host querying lowercase roomId sees request created via uppercase roomId
  const hostSnap = store.getSnapshotState(roomLower, HOST_ID, true, t0 + 1_000)
  assert.equal(hostSnap.host_queue.length, 1)
  assert.equal(hostSnap.host_queue[0]?.request_id, reqLower)

  // Same segment with opposite casing dedupes, and distinct segment within 5s hits cooldown
  const dup = store.createOrDedupe(
    {
      roomId: roomLower,
      requesterId: USER_A,
      requesterName: "Peserta A",
      segmentId: segLower,
    },
    t0 + 2_000
  )
  assert.equal(dup.kind, "deduped")

  const cooling = store.createOrDedupe(
    {
      roomId: roomUpper,
      requesterId: USER_A,
      requesterName: "Peserta A",
      segmentId: SEG_2.toUpperCase(),
    },
    t0 + 3_000
  )
  assert.equal(cooling.kind, "cooldown")

  // Ack & close work regardless of casing; clearRoom with lowercase clears bucket
  const ack = store.acknowledge(roomLower, reqUpper, t0 + 4_000)
  assert.equal(ack.ok, true)
  const closed = store.close(roomUpper, reqLower, t0 + 5_000)
  assert.equal(closed.ok, true)

  store.clearRoom(roomLower)
  assert.deepEqual(store.getSnapshotState(roomUpper, HOST_ID, true), {
    my_pending: null,
    host_queue: [],
  })
})

function makeMockSupabase(params: {
  member: { role: "host" | "participant"; state: string; reserved_until: string | null } | null
  meeting: {
    id: string
    host_id: string
    status: string
    context_id: string
    room_epoch: number
    provider_room: string | null
  } | null
}): SupabaseClient {
  return {
    from(table: string) {
      const chain = {
        select() {
          return chain
        },
        eq() {
          return chain
        },
        async maybeSingle() {
          if (table === "meeting_members") {
            return { data: params.member, error: null }
          }
          return { data: params.meeting, error: null }
        },
      }
      return chain
    },
  } as unknown as SupabaseClient
}

test("getAuthorizedMeetingMember returns 409 ROOM_NOT_ACTIVE before active-seat check when meeting ended", async () => {
  const endedMeeting = {
    id: ROOM_ID,
    host_id: HOST_ID,
    status: "ended",
    context_id: "general",
    room_epoch: 1,
    provider_room: `rs-room-${ROOM_ID}`,
  }

  // Participant transitioned to state='left' by end_meeting_with_unlock gets 409 ROOM_NOT_ACTIVE
  const leftOnEnded = await getAuthorizedMeetingMember(
    makeMockSupabase({
      member: { role: "participant", state: "left", reserved_until: null },
      meeting: endedMeeting,
    }),
    ROOM_ID,
    USER_A,
    { requireActiveSeat: true }
  )
  assert.equal(leftOnEnded.ok, false)
  if (!leftOnEnded.ok) {
    assert.equal(leftOnEnded.code, "ROOM_NOT_ACTIVE")
    assert.equal(leftOnEnded.status, 409)
  }

  // Ejected user still gets 403 ROOM_EJECTED even if meeting ended
  const ejectedOnEnded = await getAuthorizedMeetingMember(
    makeMockSupabase({
      member: { role: "participant", state: "ejected", reserved_until: null },
      meeting: endedMeeting,
    }),
    ROOM_ID,
    USER_A,
    { requireActiveSeat: true }
  )
  assert.equal(ejectedOnEnded.ok, false)
  if (!ejectedOnEnded.ok) {
    assert.equal(ejectedOnEnded.code, "ROOM_EJECTED")
    assert.equal(ejectedOnEnded.status, 403)
  }

  // Participant with state='left' while meeting is STILL active gets 403 FORBIDDEN
  const leftOnActive = await getAuthorizedMeetingMember(
    makeMockSupabase({
      member: { role: "participant", state: "left", reserved_until: null },
      meeting: { ...endedMeeting, status: "active" },
    }),
    ROOM_ID,
    USER_A,
    { requireActiveSeat: true }
  )
  assert.equal(leftOnActive.ok, false)
  if (!leftOnActive.ok) {
    assert.equal(leftOnActive.code, "FORBIDDEN")
    assert.equal(leftOnActive.status, 403)
  }
})

test("SmartRepeatStore refreshes 5h idle TTL on snapshot, expires after 5h idle, and bounds rooms at 200", () => {
  const store = new SmartRepeatStore()
  const t0 = 1_700_000_000_000
  const HOUR = 60 * 60 * 1_000

  store.createOrDedupe(
    { roomId: ROOM_ID, requesterId: USER_A, requesterName: "Peserta A" },
    t0
  )

  // Reading snapshot at +4h refreshes touchedAtMs so it survives past +5h
  const snap4h = store.getSnapshotState(ROOM_ID, HOST_ID, true, t0 + 4 * HOUR)
  assert.equal(snap4h.host_queue.length, 1)
  const snap6h = store.getSnapshotState(ROOM_ID, HOST_ID, true, t0 + 6 * HOUR)
  assert.equal(snap6h.host_queue.length, 1)

  // Idle >5h since last touch (+6h -> +11h+1ms) expires bucket cleanly
  const snapExpired = store.getSnapshotState(ROOM_ID, HOST_ID, true, t0 + 11 * HOUR + 1)
  assert.equal(snapExpired.host_queue.length, 0)

  // MAX_ACTIVE_ROOMS = 200 evicts least-recently-touched room
  for (let i = 0; i < 201; i++) {
    const rId = `00000000-0000-4000-8000-${String(i).padStart(12, "0")}`
    store.createOrDedupe(
      { roomId: rId, requesterId: USER_A, requesterName: "Peserta A" },
      t0 + 20 * HOUR + i * 10
    )
  }
  const evictedFirst = store.getSnapshotState(
    "00000000-0000-4000-8000-000000000000",
    HOST_ID,
    true,
    t0 + 20 * HOUR + 3000
  )
  assert.equal(evictedFirst.host_queue.length, 0)
  const keptLatest = store.getSnapshotState(
    "00000000-0000-4000-8000-000000000200",
    HOST_ID,
    true,
    t0 + 20 * HOUR + 3000
  )
  assert.equal(keptLatest.host_queue.length, 1)
})

test("SmartRepeatStore.clearUser removes only target user requests & cooldown with case-insensitive matching", () => {
  const store = new SmartRepeatStore()
  const t0 = 1_700_000_000_000

  store.createOrDedupe(
    { roomId: ROOM_ID.toUpperCase(), requesterId: USER_A.toUpperCase(), requesterName: "A", segmentId: SEG_1 },
    t0
  )
  store.createOrDedupe(
    { roomId: ROOM_ID, requesterId: USER_B, requesterName: "B", segmentId: SEG_2 },
    t0 + 1_000
  )

  store.clearUser(ROOM_ID, USER_A)
  const snap = store.getSnapshotState(ROOM_ID, HOST_ID, true, t0 + 1_500)
  assert.equal(snap.host_queue.length, 1)
  assert.equal(snap.host_queue[0]?.requester_id, USER_B)

  // Clearing USER_B removes the now-empty room bucket cleanly
  store.clearUser(ROOM_ID.toUpperCase(), USER_B.toUpperCase())
  assert.deepEqual(store.getSnapshotState(ROOM_ID, HOST_ID, true, t0 + 2_000), {
    my_pending: null,
    host_queue: [],
  })
})
