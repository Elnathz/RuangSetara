import assert from "node:assert/strict"
import test from "node:test"
import {
  STUDIO_COLLECTION_PAGE_SIZE,
  buildStudioAssetCursorOrFilter,
  encodeStudioAssetCursor,
  listStudioAssetsForUser,
  parseStudioAssetCursor,
  type StudioAssetRecord,
} from "../lib/server/studio-assets-service.ts"

function makeAssetRecord(index: number, overrides: Partial<StudioAssetRecord> = {}): StudioAssetRecord {
  const sec = String(59 - (index % 60)).padStart(2, "0")
  const idSuffix = String(index + 1).padStart(12, "0")
  return {
    id: `11111111-1111-4111-8111-${idSuffix}`,
    title: `Materi ${index + 1}`,
    topic: "Pengantar TI",
    description: "Ringkasan materi",
    context_id: "pti_basic",
    source_format: "mp4",
    bytes: 1_048_576,
    duration_ms: 45_000,
    status: "ready",
    source_verified_at: "2027-01-02T01:00:00.000Z",
    created_at: `2027-01-02T00:00:${sec}.000Z`,
    updated_at: `2027-01-02T01:00:${sec}.000Z`,
    ...overrides,
  }
}

test("Studio collection cursor roundtrips valid ISO timestamp (Z and +00:00 microseconds) + UUID and builds safe PostgREST keyset filter", () => {
  for (const ts of [
    "2027-01-02T04:15:30.123Z",
    "2027-01-02T04:15:30.123456+00:00",
  ]) {
    const input = {
      updated_at: ts,
      id: "11111111-1111-4111-8111-000000000020",
    }
    const encoded = encodeStudioAssetCursor(input)
    const parsed = parseStudioAssetCursor(encoded)
    assert.deepEqual(parsed, input)
    assert.equal(
      buildStudioAssetCursorOrFilter(parsed!),
      `updated_at.lt.${ts},and(updated_at.eq.${ts},id.lt.11111111-1111-4111-8111-000000000020)`
    )
  }
})

test("parseStudioAssetCursor rejects malformed, tampered, extra-field, and injection payloads", () => {
  const encodeRaw = (obj: unknown) =>
    Buffer.from(JSON.stringify(obj), "utf8").toString("base64url")

  const badCursors = [
    "",
    "   ",
    "not-valid-base64!!!",
    "a".repeat(257),
    encodeRaw(null),
    encodeRaw([]),
    encodeRaw({ updated_at: "2027-01-02T00:00:00Z" }),
    encodeRaw({
      updated_at: "2027-01-02T00:00:00Z",
      id: "11111111-1111-4111-8111-000000000001",
      extra: "nope",
    }),
    encodeRaw({
      updated_at: "2027-01-02T00:00:00Z,id.gt.0",
      id: "11111111-1111-4111-8111-000000000001",
    }),
    encodeRaw({
      updated_at: "2027-99-99T00:00:00Z",
      id: "11111111-1111-4111-8111-000000000001",
    }),
    encodeRaw({
      updated_at: "2027-02-31T00:00:00Z",
      id: "11111111-1111-4111-8111-000000000001",
    }),
    encodeRaw({
      updated_at: "2027-01-02T00:00:00Z",
      id: "not-a-uuid",
    }),
  ]

  for (const cursor of badCursors) {
    assert.equal(parseStudioAssetCursor(cursor), null, `expected null for ${cursor}`)
  }
})

test("listStudioAssetsForUser slices 21 fetched rows to page size 20, omits lookahead row from failed-job lookup, and emits next_cursor", async () => {
  assert.equal(STUDIO_COLLECTION_PAGE_SIZE, 20)
  const rows = Array.from({ length: 21 }, (_, idx) =>
    makeAssetRecord(idx, {
      status: idx === 20 ? "failed" : "ready",
    })
  )

  let queriedFailedIds: string[] = []
  const result = await listStudioAssetsForUser({
    async fetchAssets() {
      return rows
    },
    async fetchFailedJobErrors(failedIds) {
      queriedFailedIds = failedIds
      return []
    },
    async hasActiveJobForOwner() {
      return false
    },
  })

  assert.equal(result.assets.length, 20)
  assert.deepEqual(queriedFailedIds, [])
  assert.ok(result.next_cursor, "expected non-null next_cursor when 21 rows fetched")
  const decoded = parseStudioAssetCursor(result.next_cursor!)
  assert.deepEqual(decoded, {
    updated_at: rows[19].updated_at,
    id: rows[19].id,
  })
})

test("listStudioAssetsForUser returns next_cursor=null when fetched rows fit within page size", async () => {
  const rows = Array.from({ length: 5 }, (_, idx) => makeAssetRecord(idx))
  const result = await listStudioAssetsForUser({
    async fetchAssets() {
      return rows
    },
    async fetchFailedJobErrors() {
      return []
    },
    async hasActiveJobForOwner() {
      return false
    },
  })

  assert.equal(result.assets.length, 5)
  assert.equal(result.next_cursor, null)
})
