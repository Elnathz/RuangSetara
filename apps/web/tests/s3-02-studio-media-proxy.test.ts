import assert from "node:assert/strict"
import test from "node:test"

import {
  evaluateStudioMediaAccess,
  proxyStudioMediaFromAi,
  sanitizeRangeHeader,
  validateStudioMediaSourceKey,
  type StudioMediaAssetRow,
} from "../lib/server/studio-media.ts"

const BASE_ASSET: StudioMediaAssetRow = {
  id: "00000000-0000-4000-8000-000000000401",
  owner_id: "00000000-0000-4000-8000-000000000101",
  status: "ready",
  source_key: "staging/00000000-0000-4000-8000-000000000101/00000000-0000-4000-8000-000000000401.mp4",
  source_format: "mp4",
  source_verified_at: "2027-01-01T12:00:00.000Z",
  deleted_at: null,
}

test("validateStudioMediaSourceKey allows safe media keys and rejects traversal or unsupported extensions", () => {
  assert.equal(
    validateStudioMediaSourceKey("staging/owner/asset.mp4"),
    "staging/owner/asset.mp4"
  )
  assert.equal(
    validateStudioMediaSourceKey("staging/owner/asset.MP3"),
    "staging/owner/asset.MP3"
  )
  assert.equal(
    validateStudioMediaSourceKey("staging/owner/asset.wav"),
    "staging/owner/asset.wav"
  )

  for (const bad of [
    null,
    "",
    "../etc/passwd",
    "/etc/passwd",
    "staging/../../secret.mp4",
    "staging/owner/note.txt",
    "staging/owner/manifest.json",
    "C:\\secret.mp4",
    "staging/owner/a\0b.mp4",
  ]) {
    assert.equal(validateStudioMediaSourceKey(bad), null)
  }
})

test("evaluateStudioMediaAccess blocks missing, deleting, unverified, and uploading assets fail-closed", () => {
  const ready = evaluateStudioMediaAccess(BASE_ASSET)
  assert.equal(ready.ok, true)

  const missing = evaluateStudioMediaAccess(null)
  assert.equal(missing.ok, false)
  if (!missing.ok) assert.equal(missing.status, 404)

  const deleting = evaluateStudioMediaAccess({ ...BASE_ASSET, status: "deleting" })
  assert.equal(deleting.ok, false)
  if (!deleting.ok) assert.equal(deleting.status, 404)

  const softDeleted = evaluateStudioMediaAccess({
    ...BASE_ASSET,
    deleted_at: "2027-01-01T13:00:00.000Z",
  })
  assert.equal(softDeleted.ok, false)
  if (!softDeleted.ok) assert.equal(softDeleted.status, 404)

  const uploading = evaluateStudioMediaAccess({
    ...BASE_ASSET,
    status: "uploading",
    source_verified_at: null,
  })
  assert.equal(uploading.ok, false)
  if (!uploading.ok) {
    assert.equal(uploading.status, 409)
    assert.equal(uploading.retryable, true)
  }

  const badKey = evaluateStudioMediaAccess({
    ...BASE_ASSET,
    source_key: "../outside.mp4",
  })
  assert.equal(badKey.ok, false)
  if (!badKey.ok) assert.equal(badKey.status, 404)
})

test("proxyStudioMediaFromAi streams 200, 206 Range, 416, and HEAD with private security headers", async () => {
  const calls: Array<{ url: string; method: string; headers: Headers }> = []
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    const headers = new Headers(init?.headers)
    calls.push({ url, method, headers })

    const range = headers.get("range")
    if (range === "bytes=0-3") {
      return new Response("abcd", {
        status: 206,
        headers: {
          "Content-Type": "video/mp4",
          "Content-Length": "4",
          "Content-Range": "bytes 0-3/10",
          "Accept-Ranges": "bytes",
        },
      })
    }
    if (range === "bytes=99-100") {
      return new Response("out of range", {
        status: 416,
        headers: {
          "Content-Length": "12",
          "Content-Range": "bytes */10",
        },
      })
    }
    return new Response(method === "HEAD" ? null : "0123456789", {
      status: 200,
      headers: {
        "Content-Type": "video/mp4",
        "Content-Length": "10",
        "Accept-Ranges": "bytes",
      },
    })
  }

  const cfg = {
    baseUrl: "http://ai:8000",
    internalToken: "test-secret-token",
    fetchImpl: mockFetch,
  }

  // 206 Partial Content Range seek
  const rangeRes = await proxyStudioMediaFromAi({
    sourceKey: "staging/owner/video.mp4",
    method: "GET",
    rangeHeader: "bytes=0-3",
    requestId: "req-range-1",
    config: cfg,
  })
  assert.equal(rangeRes.status, 206)
  assert.equal(await rangeRes.text(), "abcd")
  assert.equal(rangeRes.headers.get("content-type"), "video/mp4")
  assert.equal(rangeRes.headers.get("content-range"), "bytes 0-3/10")
  assert.equal(rangeRes.headers.get("content-length"), "4")
  assert.equal(rangeRes.headers.get("accept-ranges"), "bytes")
  assert.equal(rangeRes.headers.get("cache-control"), "private, no-store")
  assert.equal(rangeRes.headers.get("x-content-type-options"), "nosniff")
  assert.equal(rangeRes.headers.get("x-request-id"), "req-range-1")

  assert.equal(calls[0].headers.get("x-internal-token"), "test-secret-token")
  assert.equal(calls[0].headers.get("range"), "bytes=0-3")
  assert.match(calls[0].url, /\/internal\/v1\/studio\/sources\/stream\?source_key=/)

  // 416 Range Not Satisfiable
  const oobRes = await proxyStudioMediaFromAi({
    sourceKey: "staging/owner/video.mp4",
    method: "GET",
    rangeHeader: "bytes=99-100",
    requestId: "req-416",
    config: cfg,
  })
  assert.equal(oobRes.status, 416)
  assert.equal(oobRes.headers.get("content-length"), "0")
  assert.equal(oobRes.headers.get("content-range"), "bytes */10")
  assert.equal(oobRes.headers.get("cache-control"), "private, no-store")
  assert.equal((await oobRes.arrayBuffer()).byteLength, 0)

  // HEAD request returns headers and empty body
  const headRes = await proxyStudioMediaFromAi({
    sourceKey: "staging/owner/video.mp4",
    method: "HEAD",
    requestId: "req-head",
    config: cfg,
  })
  assert.equal(headRes.status, 200)
  assert.equal(await headRes.text(), "")
  assert.equal(headRes.headers.get("content-length"), "10")
})

test("proxyStudioMediaFromAi fails closed on missing token and maps 404/415/503/network cleanly", async () => {
  const unconfigured = await proxyStudioMediaFromAi({
    sourceKey: "staging/owner/video.mp4",
    method: "GET",
    requestId: "req-unconf",
    config: { baseUrl: "http://ai:8000", internalToken: "" },
  })
  assert.equal(unconfigured.status, 503)

  const notFound = await proxyStudioMediaFromAi({
    sourceKey: "staging/owner/missing.mp4",
    method: "GET",
    requestId: "req-404",
    config: {
      baseUrl: "http://ai:8000",
      internalToken: "tok",
      fetchImpl: async () => new Response("missing", { status: 404 }),
    },
  })
  assert.equal(notFound.status, 404)

  const badType = await proxyStudioMediaFromAi({
    sourceKey: "staging/owner/bad.mp4",
    method: "GET",
    requestId: "req-415",
    config: {
      baseUrl: "http://ai:8000",
      internalToken: "tok",
      fetchImpl: async () => new Response("unsupported", { status: 415 }),
    },
  })
  assert.equal(badType.status, 415)

  const netErr = await proxyStudioMediaFromAi({
    sourceKey: "staging/owner/video.mp4",
    method: "GET",
    requestId: "req-net",
    config: {
      baseUrl: "http://ai:8000",
      internalToken: "tok",
      fetchImpl: async () => {
        throw new Error("ECONNREFUSED")
      },
    },
  })
  assert.equal(netErr.status, 503)

  assert.equal(sanitizeRangeHeader("bytes=0-100"), "bytes=0-100")
  assert.equal(sanitizeRangeHeader("bytes=0-1\r\nX-Inject: 1"), null)
})
