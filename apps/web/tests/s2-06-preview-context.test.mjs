import assert from "node:assert/strict"
import { existsSync } from "node:fs"
import { registerHooks } from "node:module"
import { dirname, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !specifier.endsWith(".ts") &&
      !specifier.endsWith(".js") &&
      !specifier.endsWith(".mjs") &&
      context.parentURL
    ) {
      const candidate = resolve(
        dirname(fileURLToPath(context.parentURL)),
        `${specifier}.ts`
      )
      if (existsSync(candidate)) {
        return nextResolve(pathToFileURL(candidate).href, context)
      }
    }
    return nextResolve(specifier, context)
  },
})

const { LEARNING_CONTEXT_OPTIONS, getLearningContextMeta } = await import(
  "../features/live/contracts.ts"
)
const {
  createPreviewMeeting,
  getPreviewMeetingsSnapshot,
  removePreviewMeeting,
  resetPreviewMeetingsStoreForTests,
  resolvePreviewMeeting,
} = await import("../features/live/preview-meetings-store.ts")

const TEST_CASES = [
  {
    contextId: "general",
    title: "Diskusi Kelas Umum Mingguan",
    scheduleLabel: "2026-12-30 · 08:00 WIB",
    source: "live",
  },
  {
    contextId: "ipa_wujud",
    title: "Eksperimen IPA Perubahan Wujud",
    scheduleLabel: "2026-12-30 · 09:30 WIB",
    source: "live",
  },
  {
    contextId: "math_bangun_datar",
    title: "Latihan Luas & Keliling Bangun Datar",
    scheduleLabel: "Baru dibuat · Hari ini",
    source: "dashboard",
  },
  {
    contextId: "db_basic",
    title: "Pengantar Relasi dan Kunci Utama Basis Data",
    scheduleLabel: "Baru dibuat · Hari ini",
    source: "dashboard",
  },
]

test("create -> Pre-Join -> Live preserves title and context_id for all 4 FR-13 contexts", () => {
  resetPreviewMeetingsStoreForTests()

  assert.equal(LEARNING_CONTEXT_OPTIONS.length, 4)

  for (const tc of TEST_CASES) {
    const created = createPreviewMeeting({
      title: tc.title,
      contextId: tc.contextId,
      scheduleLabel: tc.scheduleLabel,
      role: "Host",
      status: tc.source === "dashboard" ? "Berlangsung" : "Dijadwalkan",
    })

    assert.equal(created.title, tc.title)
    assert.equal(created.contextId, tc.contextId)

    // Pre-Join resolves by meeting code
    const prejoin = resolvePreviewMeeting(created.code)
    assert.equal(prejoin.title, tc.title)
    assert.equal(prejoin.contextId, tc.contextId)
    assert.equal(prejoin.code, created.code)
    assert.equal(prejoin.availability, "active")
    assert.equal(prejoin.defaultRole, "host")
    assert.equal(getLearningContextMeta(prejoin.contextId).id, tc.contextId)

    // Live Room resolves by code or by meetingId alone
    const liveByCode = resolvePreviewMeeting(prejoin.code)
    const liveById = resolvePreviewMeeting(prejoin.meetingId)
    assert.equal(liveByCode.title, tc.title)
    assert.equal(liveByCode.contextId, tc.contextId)
    assert.equal(liveById.title, tc.title)
    assert.equal(liveById.contextId, tc.contextId)
  }

  // All 4 newly created meetings are visible in shared snapshot across Beranda & Jadwal
  const snapshot = getPreviewMeetingsSnapshot()
  for (const tc of TEST_CASES) {
    assert.ok(
      snapshot.some(
        (m) => m.title === tc.title && m.contextId === tc.contextId
      ),
      `Expected ${tc.contextId} meeting in shared snapshot`
    )
  }
})

test("reserved QA codes keep deterministic availability and invalid codes fail safely", () => {
  resetPreviewMeetingsStoreForTests()

  assert.equal(resolvePreviewMeeting("RSWAIT01").availability, "waiting_host")
  assert.equal(resolvePreviewMeeting("RSWAIT01").contextId, "math_bangun_datar")
  assert.equal(resolvePreviewMeeting("RSFULL10").availability, "full")
  assert.equal(resolvePreviewMeeting("RS9N3T8Q").availability, "ended")
  assert.equal(resolvePreviewMeeting("INVALID!").availability, "invalid")
})

test("createPreviewMeeting never overwrites an existing meeting code", () => {
  resetPreviewMeetingsStoreForTests()
  const first = createPreviewMeeting({
    code: "RS4M8K2Q",
    title: "Sesi Pertama IPA",
    contextId: "ipa_wujud",
    scheduleLabel: "Hari ini",
  })
  const second = createPreviewMeeting({
    code: "RS4M8K2Q",
    title: "Sesi Kedua Basis Data",
    contextId: "db_basic",
    scheduleLabel: "Hari ini",
  })

  assert.notEqual(first.code, second.code)
  assert.equal(resolvePreviewMeeting(first.code).title, "Sesi Pertama IPA")
  assert.equal(resolvePreviewMeeting(first.code).contextId, "ipa_wujud")
  assert.equal(resolvePreviewMeeting(second.code).title, "Sesi Kedua Basis Data")
  assert.equal(resolvePreviewMeeting(second.code).contextId, "db_basic")
})

test("removePreviewMeeting removes created meeting cleanly", () => {
  resetPreviewMeetingsStoreForTests()
  const created = createPreviewMeeting({
    title: "Sesi Sementara Basis Data",
    contextId: "db_basic",
    scheduleLabel: "Hari ini",
  })

  assert.equal(resolvePreviewMeeting(created.code).contextId, "db_basic")
  removePreviewMeeting(created.id)
  assert.equal(
    getPreviewMeetingsSnapshot().some((m) => m.id === created.id),
    false
  )
})
