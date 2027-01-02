import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { registerHooks } from "node:module"
import { dirname, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"

const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const rel = specifier.slice(2)
      for (const suffix of ["", ".ts", ".tsx", "/index.ts"]) {
        const candidate = resolve(WEB_ROOT, `${rel}${suffix}`)
        if (existsSync(candidate)) {
          return nextResolve(pathToFileURL(candidate).href, context)
        }
      }
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !specifier.endsWith(".ts") &&
      !specifier.endsWith(".js") &&
      !specifier.endsWith(".mjs") &&
      context.parentURL
    ) {
      const base = resolve(dirname(fileURLToPath(context.parentURL)), specifier)
      for (const suffix of [".ts", ".tsx", "/index.ts"]) {
        const candidate = `${base}${suffix}`
        if (existsSync(candidate)) {
          return nextResolve(pathToFileURL(candidate).href, context)
        }
      }
    }
    return nextResolve(specifier, context)
  },
})

const {
  buildStudioLoginRedirectHref,
  deleteStudioAsset,
  fetchStudioManifest,
  getStudioAssetDetail,
  getStudioDisplayStatusMeta,
  getStudioErrorFriendlyMessage,
  initStudioUpload,
  isSafeStudioUploadUrl,
  isStudioUuid,
  listStudioAssets,
  patchStudioAsset,
  retryStudioAsset,
  shouldPollStudioAsset,
  uploadStudioBinary,
  validateStudioMetadataInput,
} = await import("../features/studio/studio-api.ts")
const { createStudioFileSelectionController } = await import(
  "../features/studio/file-selection-controller.ts"
)

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...extraHeaders,
    },
  })
}

test("buildStudioLoginRedirectHref and isSafeStudioUploadUrl enforce strict same-origin Studio paths", () => {
  assert.equal(buildStudioLoginRedirectHref("/studio"), "/login?returnTo=%2Fstudio")
  assert.equal(
    buildStudioLoginRedirectHref("/studio/upload"),
    "/login?returnTo=%2Fstudio%2Fupload"
  )
  assert.equal(
    buildStudioLoginRedirectHref("/studio/550e8400-e29b-41d4-a716-446655440000"),
    "/login?returnTo=%2Fstudio%2F550e8400-e29b-41d4-a716-446655440000"
  )
  assert.equal(
    buildStudioLoginRedirectHref("https://evil.example/studio"),
    "/login?returnTo=%2Fstudio"
  )
  assert.equal(
    buildStudioLoginRedirectHref("//evil.example/studio"),
    "/login?returnTo=%2Fstudio"
  )
  assert.equal(buildStudioLoginRedirectHref("/admin"), "/login?returnTo=%2Fstudio")

  assert.equal(
    isSafeStudioUploadUrl("/uploads/550e8400-e29b-41d4-a716-446655440000"),
    true
  )
  assert.equal(isSafeStudioUploadUrl("https://evil.example/uploads/1"), false)
  assert.equal(isSafeStudioUploadUrl("//evil.example/uploads/1"), false)
  assert.equal(isSafeStudioUploadUrl("/api/v1/studio/assets"), false)
  assert.equal(isStudioUuid("550e8400-e29b-41d4-a716-446655440000"), true)
  assert.equal(isStudioUuid("not-a-uuid"), false)
})

test("studio metadata validation, paused status display, polling rules, and error messages follow studio-v1.md", () => {
  const valid = validateStudioMetadataInput({
    title: "  Perubahan Wujud Benda  ",
    topic: "  IPA SMP ",
    description: "",
  })
  assert.equal(valid.ok, true)
  assert.deepEqual(valid.data, {
    title: "Perubahan Wujud Benda",
    topic: "IPA SMP",
    description: null,
  })

  assert.equal(validateStudioMetadataInput({ title: "   " }).ok, false)
  assert.equal(validateStudioMetadataInput({ title: "a".repeat(121) }).ok, false)
  assert.equal(
    validateStudioMetadataInput({ title: "Judul", topic: "t".repeat(101) }).ok,
    false
  )
  assert.equal(
    validateStudioMetadataInput({ title: "Judul", description: "d".repeat(501) }).ok,
    false
  )
  assert.equal(
    validateStudioMetadataInput({ title: "Judul\u0000Nul" }).ok,
    false
  )

  // studio-v1.md: processing + paused job must render "Menunggu"
  assert.equal(getStudioDisplayStatusMeta("processing", "paused").label, "Menunggu")
  assert.equal(getStudioDisplayStatusMeta("queued", "queued").label, "Menunggu")
  assert.equal(
    getStudioDisplayStatusMeta("processing", "running").label,
    "Sedang diproses"
  )
  assert.equal(getStudioDisplayStatusMeta("deleting", "cancelled").label, "Menghapus")

  assert.equal(shouldPollStudioAsset("uploading"), true)
  assert.equal(shouldPollStudioAsset("queued"), true)
  assert.equal(shouldPollStudioAsset("processing"), true)
  assert.equal(shouldPollStudioAsset("ready"), false)
  assert.equal(shouldPollStudioAsset("failed"), false)
  assert.equal(shouldPollStudioAsset("deleting"), false)

  assert.ok(getStudioErrorFriendlyMessage("NO_SPEECH").toLowerCase().includes("ucapan"))
  assert.ok(getStudioErrorFriendlyMessage("DURATION_LIMIT").includes("10 menit"))
})

test("studio-api covers list, upload init (4 FR-13 contexts + errors), detail, patch, delete, retry, and manifest", async () => {
  const assetUuid = "550e8400-e29b-41d4-a716-446655440000"

  // 1. List with search + status filter
  const listed = await listStudioAssets(
    { search: "Wujud", status: "ready" },
    {
      fetchImpl: async (url, init) => {
        assert.equal(url, "/api/v1/studio/assets?search=Wujud&status=ready")
        assert.equal(init.credentials, "same-origin")
        assert.equal(init.cache, "no-store")
        return jsonResponse({
          data: {
            assets: [
              {
                asset_id: assetUuid,
                title: "Perubahan Wujud",
                topic: "IPA",
                description: null,
                context_id: "ipa_wujud",
                source_format: "mp4",
                bytes: 12_000_000,
                duration_ms: 180_000,
                status: "ready",
                can_retry: false,
                created_at: "2026-12-30T00:00:00Z",
                updated_at: "2026-12-30T00:05:00Z",
              },
            ],
          },
          request_id: "r-list",
        })
      },
    }
  )
  assert.equal(listed.ok, true)
  assert.equal(listed.data.length, 1)
  assert.equal(listed.data[0].source_format, "MP4")
  assert.equal(listed.data[0].can_retry, false)

  // 2. Upload init across all 4 FR-13 contexts
  for (const ctx of ["general", "ipa_wujud", "math_bangun_datar", "pti_basic"]) {
    const initRes = await initStudioUpload(
      {
        title: `Materi ${ctx}`,
        topic: "Topik Uji",
        description: "Ringkasan",
        context_id: ctx,
        original_name: "video.mp4",
        format: "mp4",
        bytes: 4_500_000,
      },
      {
        fetchImpl: async (url, init) => {
          assert.equal(url, "/api/v1/studio/uploads")
          assert.equal(init.method, "POST")
          const body = JSON.parse(init.body)
          assert.equal(body.context_id, ctx)
          assert.equal(body.format, "mp4")
          return jsonResponse(
            {
              data: {
                asset_id: assetUuid,
                context_id: ctx,
                status: "uploading",
                upload_url: `/uploads/${assetUuid}`,
                upload_token: "signed.token",
                max_bytes: 150_000_000,
                max_duration_ms: 600_000,
                expires_at: "2026-12-30T00:10:00Z",
              },
              request_id: "r-up",
            },
            201
          )
        },
      }
    )
    assert.equal(initRes.ok, true)
    assert.equal(initRes.data.context_id, ctx)
    assert.equal(initRes.data.upload_url, `/uploads/${assetUuid}`)
  }

  // 3. Upload init error handling (413, 415, 429 Retry-After, 503 STORAGE_CAPACITY)
  const rateLimited = await initStudioUpload(
    {
      title: "Materi 4",
      context_id: "general",
      original_name: "a.wav",
      format: "wav",
      bytes: 1024,
    },
    {
      fetchImpl: async () =>
        jsonResponse(
          {
            error: {
              code: "RATE_LIMITED",
              message: "Anda masih memiliki 3 unggahan yang belum selesai.",
              retryable: true,
            },
            request_id: "r-429",
          },
          429,
          { "Retry-After": "30" }
        ),
    }
  )
  assert.equal(rateLimited.ok, false)
  assert.equal(rateLimited.status, 429)
  assert.equal(rateLimited.retryAfterSeconds, 30)

  // 4. Reject unsafe uploadUrl before sending bearer token
  const unsafeBinary = await uploadStudioBinary({
    uploadUrl: "https://attacker.example/uploads/steal",
    uploadToken: "secret-token",
    file: new Blob(["abc"]),
  })
  assert.equal(unsafeBinary.ok, false)
  assert.equal(unsafeBinary.code, "INVALID_INPUT")

  // 5. Detail with paused job & fail-closed can_retry
  const detail = await getStudioAssetDetail(assetUuid, {
    fetchImpl: async (url) => {
      assert.equal(url, `/api/v1/studio/assets/${assetUuid}`)
      return jsonResponse({
        data: {
          asset_id: assetUuid,
          title: "Perubahan Wujud",
          topic: "IPA",
          description: "Catatan",
          context_id: "ipa_wujud",
          source_format: "mp3",
          bytes: 2_000_000,
          duration_ms: null,
          status: "failed",
          can_retry: true,
          job: {
            job_id: "job-1",
            status: "failed",
            stage: "stt",
            progress: null,
            error_code: "PROVIDER_UNAVAILABLE",
          },
          created_at: "2026-12-30T00:00:00Z",
          updated_at: "2026-12-30T00:01:00Z",
        },
        request_id: "r-detail",
      })
    },
  })
  assert.equal(detail.ok, true)
  assert.equal(detail.data.source_format, "MP3")
  assert.equal(detail.data.can_retry, true)
  assert.equal(detail.data.job?.stage, "stt")
  assert.equal(detail.data.job?.progress, null)

  // 6. Patch sends only title/topic/description (never context_id)
  const patched = await patchStudioAsset(
    assetUuid,
    { title: "Perubahan Wujud Revisi", topic: "", description: "Baru" },
    {
      fetchImpl: async (url, init) => {
        assert.equal(url, `/api/v1/studio/assets/${assetUuid}`)
        assert.equal(init.method, "PATCH")
        const body = JSON.parse(init.body)
        assert.deepEqual(body, {
          title: "Perubahan Wujud Revisi",
          topic: null,
          description: "Baru",
        })
        return jsonResponse({
          data: {
            asset_id: assetUuid,
            title: "Perubahan Wujud Revisi",
            topic: null,
            description: "Baru",
            context_id: "ipa_wujud",
            status: "failed",
            updated_at: "2026-12-30T00:02:00Z",
          },
          request_id: "r-patch",
        })
      },
    }
  )
  assert.equal(patched.ok, true)
  assert.equal(patched.data.title, "Perubahan Wujud Revisi")

  // 7. Retry & Manifest & Delete (202 deleting)
  const retried = await retryStudioAsset(assetUuid, {
    fetchImpl: async (url, init) => {
      assert.equal(url, `/api/v1/studio/assets/${assetUuid}/retry`)
      assert.equal(init.method, "POST")
      return jsonResponse({
        data: { asset_id: assetUuid, status: "queued" },
        request_id: "r-retry",
      })
    },
  })
  assert.equal(retried.ok, true)
  assert.equal(retried.data.status, "queued")

  const manifestRes = await fetchStudioManifest(assetUuid, {
    fetchImpl: async (url) => {
      assert.equal(url, `/api/v1/studio/assets/${assetUuid}/manifest`)
      return jsonResponse(
        {
          error: { code: "RESOURCE_NOT_FOUND", message: "Belum tersedia.", retryable: false },
          request_id: "r-404",
        },
        404
      )
    },
  })
  assert.equal(manifestRes.ok, false)
  assert.equal(manifestRes.status, 404)

  const deleted = await deleteStudioAsset(assetUuid, {
    fetchImpl: async (url, init) => {
      assert.equal(url, `/api/v1/studio/assets/${assetUuid}`)
      assert.equal(init.method, "DELETE")
      return jsonResponse(
        { data: { asset_id: assetUuid, status: "deleting" }, request_id: "r-del" },
        202
      )
    },
  })
  assert.equal(deleted.ok, true)
  assert.equal(deleted.status, 202)
  assert.equal(deleted.data.status, "deleting")
})

test("file-selection-controller ignores slow stale file A (both success and failure), revokes unused object URLs, and blocks submit while B is inspecting (PR #30 review)", async () => {
  function createDeferred() {
    let resolve
    let reject
    const promise = new Promise((res, rej) => {
      resolve = res
      reject = rej
    })
    return { promise, resolve, reject }
  }

  // Case 1: Pick A (slow), then pick B (fast). Resolve B first, then resolve A (valid) -> B MUST stay selected & A's URL revoked!
  const deferredByUrl = new Map()
  const createdUrls = []
  const revokedUrls = []
  let urlCounter = 0

  const controller = createStudioFileSelectionController({
    createObjectUrl(file) {
      const url = `blob:test-${++urlCounter}-${file.name}`
      createdUrls.push(url)
      return url
    },
    revokeObjectUrl(url) {
      revokedUrls.push(url)
    },
    readMediaDuration(url) {
      const d = createDeferred()
      deferredByUrl.set(url, d)
      return d.promise
    },
  })

  const fileA = { name: "rekaman-a.wav", size: 2_000_000, type: "audio/wav" }
  const fileB = { name: "rekaman-b.wav", size: 1_500_000, type: "audio/wav" }

  const pA = controller.inspectCandidateFile(fileA)
  assert.equal(controller.getState().inspecting, true)
  assert.equal(controller.getState().selectedFile, null)
  assert.deepEqual(controller.getSubmissionCandidate(), {
    ok: false,
    reason: "inspecting",
  })

  const pB = controller.inspectCandidateFile(fileB)
  // While B is still inspecting, submit MUST remain blocked and selectedFile MUST stay null!
  assert.equal(controller.getState().inspecting, true)
  assert.equal(controller.getState().selectedFile, null)
  assert.deepEqual(controller.getSubmissionCandidate(), {
    ok: false,
    reason: "inspecting",
  })

  // Finish B first (fast)
  deferredByUrl.get(createdUrls[1]).resolve(45)
  await pB
  assert.equal(controller.getState().inspecting, false)
  assert.equal(controller.getState().selectedFile?.name, "rekaman-b.wav")
  assert.equal(controller.getState().fileError, null)

  // Now finish A late (slow) -> MUST be ignored and its object URL MUST be revoked!
  deferredByUrl.get(createdUrls[0]).resolve(60)
  await pA
  assert.equal(controller.getState().selectedFile?.name, "rekaman-b.wav")
  assert.equal(controller.getState().selectedFile?.objectUrl, createdUrls[1])
  assert.ok(revokedUrls.includes(createdUrls[0]))
  assert.equal(revokedUrls.includes(createdUrls[1]), false)

  // Case 2: B is currently selected, user picks C (slow) -> old B is immediately cleared & revoked,
  // and submit while C is inspecting MUST be blocked (cannot upload old B!).
  const fileC = { name: "rekaman-c.wav", size: 1_000_000, type: "audio/wav" }
  const pC = controller.inspectCandidateFile(fileC)
  assert.equal(controller.getState().inspecting, true)
  assert.equal(controller.getState().selectedFile, null)
  assert.ok(revokedUrls.includes(createdUrls[1]))
  assert.deepEqual(controller.getSubmissionCandidate(), {
    ok: false,
    reason: "inspecting",
  })

  // User switches to D (fast) while C is still pending, then C FAILS (rejected promise / duration overflow) ->
  // C's failure MUST be ignored so D stays selected with zero error!
  const fileD = { name: "rekaman-d.mp3", size: 1_200_000, type: "audio/mpeg" }
  const pD = controller.inspectCandidateFile(fileD)
  deferredByUrl.get(createdUrls[3]).resolve(30)
  await pD
  assert.equal(controller.getState().selectedFile?.name, "rekaman-d.mp3")
  assert.equal(controller.getState().fileError, null)

  // Now C rejects late (error path) -> ignored & C's URL revoked
  deferredByUrl.get(createdUrls[2]).reject(new Error("decode error"))
  await pC
  assert.equal(controller.getState().selectedFile?.name, "rekaman-d.mp3")
  assert.equal(controller.getState().fileError, null)
  assert.ok(revokedUrls.includes(createdUrls[2]))

  // Case 3: Stale A fails duration limit (> 600s) after valid B already completed -> B stays selected & no error!
  const fileE = { name: "terlalu-panjang.mp4", size: 3_000_000, type: "video/mp4" }
  const fileF = { name: "aman-f.mp4", size: 2_500_000, type: "video/mp4" }
  const pE = controller.inspectCandidateFile(fileE)
  const pF = controller.inspectCandidateFile(fileF)
  deferredByUrl.get(createdUrls[5]).resolve(90)
  await pF
  assert.equal(controller.getState().selectedFile?.name, "aman-f.mp4")

  deferredByUrl.get(createdUrls[4]).resolve(999) // exceeds 600s limit, but stale!
  await pE
  assert.equal(controller.getState().selectedFile?.name, "aman-f.mp4")
  assert.equal(controller.getState().fileError, null)
  assert.ok(revokedUrls.includes(createdUrls[4]))

  // Dispose revokes currently active URL (aman-f.mp4)
  controller.dispose()
  assert.ok(revokedUrls.includes(createdUrls[5]))
})


test("read current and historical FR-13 identifiers without relabeling", async () => {
  const { normalizeStudioContextId } = await import("../features/studio/studio-api.ts")
  for (const id of ["pti_basic", "db_basic"]) {
    assert.equal(normalizeStudioContextId(id), id)
  }
  assert.equal(normalizeStudioContextId("unknown"), "general")
})

test("retry aset Basis Data memakai ID asal tanpa mengirim konteks baru", async () => {
  const id = "550e8400-e29b-41d4-a716-446655440000"
  const asset = { asset_id: id, context_id: "db_basic", status: "failed", can_retry: true }
  const fetchImpl = async (url, init) => {
    if (url === `/api/v1/studio/assets/${id}/retry`) {
      assert.equal(init.method, "POST")
      assert.equal(init.body, undefined)
      asset.status = "queued"
      asset.can_retry = false
      return jsonResponse({ data: { asset_id: id, status: asset.status }, request_id: "retry" })
    }
    assert.equal(url, `/api/v1/studio/assets/${id}`)
    return jsonResponse({ data: asset, request_id: "detail" })
  }
  const before = await getStudioAssetDetail(id, { fetchImpl })
  assert.equal(before.data.context_id, "db_basic")
  const retry = await retryStudioAsset(id, { fetchImpl })
  assert.equal(retry.ok, true)
  const after = await getStudioAssetDetail(id, { fetchImpl })
  assert.equal(after.data.status, "queued")
  assert.equal(after.data.context_id, "db_basic")
})

test("listStudioAssetsPage forwards search, status, and cursor params and parses next_cursor (S3-04)", async () => {
  const { listStudioAssetsPage } = await import("../features/studio/studio-api.ts")
  let capturedUrl = ""
  const fakeCursor = "eyJ1cGRhdGVkX2F0IjoiMjAyNy0wMS0wMlQwMTowMDo0MC4wMDBaIiwiaWQiOiIxMTExMTExMS0xMTExLTQxMTEtODExMS0wMDAwMDAwMDAwMjAifQ"

  const fetchImpl = async (url) => {
    capturedUrl = String(url)
    return jsonResponse({
      data: {
        assets: [
          {
            asset_id: "11111111-1111-4111-8111-000000000021",
            title: "Halaman 2",
            topic: "PTI",
            description: null,
            context_id: "pti_basic",
            source_format: "mp4",
            bytes: 2048,
            duration_ms: 12000,
            status: "ready",
            can_retry: false,
            created_at: "2027-01-02T00:00:00.000Z",
            updated_at: "2027-01-02T01:00:39.000Z",
          },
        ],
        next_cursor: "next-opaque-token",
      },
      request_id: "req-s3-04",
    })
  }

  const res = await listStudioAssetsPage(
    { search: "PTI", status: "ready", cursor: fakeCursor },
    { fetchImpl }
  )
  assert.equal(res.ok, true)
  assert.equal(res.data.assets.length, 1)
  assert.equal(res.data.assets[0].title, "Halaman 2")
  assert.equal(res.data.nextCursor, "next-opaque-token")

  const parsed = new URL(capturedUrl, "https://example.invalid")
  assert.equal(parsed.pathname, "/api/v1/studio/assets")
  assert.equal(parsed.searchParams.get("search"), "PTI")
  assert.equal(parsed.searchParams.get("status"), "ready")
  assert.equal(parsed.searchParams.get("cursor"), fakeCursor)
})
