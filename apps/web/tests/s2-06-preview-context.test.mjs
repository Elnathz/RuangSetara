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

const {
  LEARNING_CONTEXT_OPTIONS,
  getLearningContextMeta,
  getPreviewRoomSamples,
} = await import("../features/live/contracts.ts")
const {
  createPreviewMeeting,
  getPreviewMeetingsSnapshot,
  isPreviewStorageDegraded,
  markPreviewMeetingEnded,
  removePreviewMeeting,
  resetPreviewMeetingsStoreForTests,
  resolvePreviewMeeting,
  subscribePreviewMeetings,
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

test("localStorage quota failure preserves newly created db_basic session in memory even when old localStorage data remains readable", () => {
  const prevWindow = globalThis.window
  const storageMap = new Map()
  let failWrites = false

  globalThis.window = {
    localStorage: {
      getItem(key) {
        return storageMap.has(key) ? storageMap.get(key) : null
      },
      setItem(key, value) {
        if (failWrites) {
          throw new Error("QuotaExceededError")
        }
        storageMap.set(key, String(value))
      },
      removeItem(key) {
        storageMap.delete(key)
      },
    },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true
    },
  }

  try {
    resetPreviewMeetingsStoreForTests()

    // 1. Persist RSABCDE1 (ipa_wujud) normally into localStorage
    const first = createPreviewMeeting({
      code: "RSABCDE1",
      title: "Sesi IPA Lama",
      contextId: "ipa_wujud",
      scheduleLabel: "Hari ini, 09.00 WIB",
    })
    assert.equal(first.code, "RSABCDE1")
    assert.equal(resolvePreviewMeeting("RSABCDE1").contextId, "ipa_wujud")

    // 2. Simulate full browser storage: setItem throws, while getItem still returns old RSABCDE1 data
    failWrites = true
    const second = createPreviewMeeting({
      code: "RSABCDE2",
      title: "Praktikum Relasi Basis Data",
      contextId: "db_basic",
      scheduleLabel: "Baru dibuat · Hari ini",
    })
    assert.equal(second.code, "RSABCDE2")
    assert.equal(second.contextId, "db_basic")

    // 3. Subsequent reads across Pre-Join & Live Room must NOT be overwritten by stale localStorage
    const resolvedSecond = resolvePreviewMeeting("RSABCDE2")
    assert.equal(resolvedSecond.title, "Praktikum Relasi Basis Data")
    assert.equal(resolvedSecond.contextId, "db_basic")
    assert.equal(resolvePreviewMeeting(second.id).contextId, "db_basic")

    // Existing RSABCDE1 remains intact alongside RSABCDE2
    assert.equal(resolvePreviewMeeting("RSABCDE1").contextId, "ipa_wujud")
    const list = getPreviewMeetingsSnapshot()
    assert.ok(list.some((m) => m.code === "RSABCDE2" && m.contextId === "db_basic"))
    assert.ok(list.some((m) => m.code === "RSABCDE1" && m.contextId === "ipa_wujud"))
    assert.equal(isPreviewStorageDegraded(), true)
  } finally {
    resetPreviewMeetingsStoreForTests()
    if (prevWindow === undefined) {
      delete globalThis.window
    } else {
      globalThis.window = prevWindow
    }
  }
})

test("cross-tab storage clear resets memoryFallback when clean, while quota-degraded tab preserves unsaved session", () => {
  const prevWindow = globalThis.window
  const storageMap = new Map()
  const listeners = new Map()
  let failWrites = false

  globalThis.window = {
    localStorage: {
      getItem(key) {
        return storageMap.has(key) ? storageMap.get(key) : null
      },
      setItem(key, value) {
        if (failWrites) throw new Error("QuotaExceededError")
        storageMap.set(key, String(value))
      },
      removeItem(key) {
        storageMap.delete(key)
      },
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn)
    },
    dispatchEvent(event) {
      for (const fn of listeners.get(event.type) ?? []) {
        fn(event)
      }
      return true
    },
  }

  try {
    resetPreviewMeetingsStoreForTests()
    let notified = 0
    const unsub = subscribePreviewMeetings(() => {
      notified += 1
    })

    createPreviewMeeting({
      code: "RSDB0001",
      title: "Sesi Basis Data Tab 1",
      contextId: "db_basic",
      scheduleLabel: "Hari ini",
    })
    assert.equal(resolvePreviewMeeting("RSDB0001").contextId, "db_basic")

    // Another tab calls localStorage.clear() -> event.key === null
    storageMap.clear()
    for (const fn of listeners.get("storage") ?? []) {
      fn({ key: null, newValue: null })
    }
    assert.ok(notified >= 1)
    assert.equal(
      getPreviewMeetingsSnapshot().some((m) => m.code === "RSDB0001"),
      false
    )

    // Now simulate quota failure on Tab 1, then another tab writes to localStorage
    failWrites = true
    createPreviewMeeting({
      code: "RSDB0002",
      title: "Sesi Basis Data Belum Tersimpan",
      contextId: "db_basic",
      scheduleLabel: "Hari ini",
    })
    assert.equal(isPreviewStorageDegraded(), true)

    storageMap.set(
      "ruangsetara.s2_06.preview_meetings.v1",
      JSON.stringify([
        {
          id: "rsipa001",
          code: "RSIPA001",
          title: "Sesi Tab Lain",
          contextId: "ipa_wujud",
          scheduleLabel: "Hari ini",
          role: "Host",
          status: "Berlangsung",
          statusTone: "active",
          participantNote: "1/10 peserta",
        },
      ])
    )
    for (const fn of listeners.get("storage") ?? []) {
      fn({
        key: "ruangsetara.s2_06.preview_meetings.v1",
        newValue: storageMap.get("ruangsetara.s2_06.preview_meetings.v1"),
      })
    }

    // Tab 1's unsaved session must survive the cross-tab storage event
    assert.equal(isPreviewStorageDegraded(), true)
    assert.equal(resolvePreviewMeeting("RSDB0002").contextId, "db_basic")

    unsub()
  } finally {
    resetPreviewMeetingsStoreForTests()
    if (prevWindow === undefined) {
      delete globalThis.window
    } else {
      globalThis.window = prevWindow
    }
  }
})

test("markPreviewMeetingEnded marks active meeting as Selesai and ended", () => {
  resetPreviewMeetingsStoreForTests()
  const created = createPreviewMeeting({
    code: "RSEND001",
    title: "Sesi Uji Akhiri",
    contextId: "math_bangun_datar",
    scheduleLabel: "Hari ini",
    status: "Berlangsung",
  })

  assert.equal(resolvePreviewMeeting(created.code).availability, "active")
  markPreviewMeetingEnded(created.code)
  assert.equal(resolvePreviewMeeting(created.code).availability, "ended")
  assert.equal(
    getPreviewMeetingsSnapshot().find((m) => m.code === "RSEND001")?.status,
    "Selesai"
  )
})

test("getPreviewRoomSamples returns context-matched preview text without leaking IPA to db_basic or math_bangun_datar", () => {
  const dbSample = getPreviewRoomSamples("db_basic")
  const mathSample = getPreviewRoomSamples("math_bangun_datar")
  const ipaSample = getPreviewRoomSamples("ipa_wujud")

  assert.equal(dbSample.segment.text_id.toLowerCase().includes("mencair"), false)
  assert.equal(mathSample.segment.text_id.toLowerCase().includes("mencair"), false)
  assert.ok(dbSample.segment.text_id.toLowerCase().includes("kunci utama"))
  assert.ok(mathSample.segment.text_id.toLowerCase().includes("persegi"))
  assert.ok(ipaSample.segment.text_id.toLowerCase().includes("mencair"))
})
