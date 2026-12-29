import assert from "node:assert/strict"
import test from "node:test"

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
  const participantSnap = store.getSnapshotState(ROOM_ID, USER_A, false)
  assert.equal(participantSnap.my_pending?.request_id, reqId)
  assert.deepEqual(participantSnap.host_queue, [])

  const hostSnap = store.getSnapshotState(ROOM_ID, HOST_ID, true)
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
