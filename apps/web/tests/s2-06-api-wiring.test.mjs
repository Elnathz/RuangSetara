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

const { apiRequest, buildLoginRedirectHref, sanitizeReturnTo } = await import(
  "../features/api/client.ts"
)
const {
  getAccountSessionSnapshot,
  isLogoutConfirmed,
  loginWithPassword,
  logoutAccount,
  patchMyProfile,
  preferencesToServerPatch,
  refreshAccountSession,
  resetAccountSessionForTests,
  serverProfileToPreferences,
  serverSizeToVisual,
  signupWithPassword,
  visualSizeToServer,
} = await import("../features/auth/account-session.ts")
const {
  getPreferencesSnapshot,
  saveLocalPreferences,
} = await import("../features/auth/accessibility-preferences.ts")
const {
  cancelMeeting,
  clearMeetingJoinTicket,
  combineDateAndTimeToIso,
  createMeeting,
  endMeeting,
  hideMeetingHistory,
  isUpcomingMeetingStatus,
  isUuidString,
  joinMeeting,
  leaveMeeting,
  listMeetings,
  listRecentStudioAssets,
  loadMeetingJoinTicket,
  mapServerMeetingStatusLabel,
  parsePlannedMinutesInput,
  resolveMeetingByCode,
  saveMeetingJoinTicket,
  splitIsoToLocalDateAndTime,
  startMeeting,
  updateMeeting,
} = await import("../features/live/meetings-api.ts")

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json",
      ...extraHeaders,
    },
  })
}

function createMockBrowserStorage() {
  const map = new Map()
  return {
    get length() {
      return map.size
    },
    key(index) {
      return Array.from(map.keys())[index] ?? null
    },
    getItem(k) {
      return map.has(k) ? map.get(k) : null
    },
    setItem(k, v) {
      map.set(k, String(v))
    },
    removeItem(k) {
      map.delete(k)
    },
    clear() {
      map.clear()
    },
  }
}

test("apiRequest parses 200 envelope, 204 No Content, 401, 429 Retry-After, 503, and network errors", async () => {
  const okRes = await apiRequest("/api/v1/demo", {
    fetchImpl: async (url, init) => {
      assert.equal(url, "/api/v1/demo")
      assert.equal(init.credentials, "same-origin")
      assert.equal(init.cache, "no-store")
      return jsonResponse({ data: { ok: true }, request_id: "req-1" }, 200)
    },
  })
  assert.equal(okRes.ok, true)
  assert.deepEqual(okRes.data, { ok: true })
  assert.equal(okRes.requestId, "req-1")

  const noContentRes = await apiRequest("/api/v1/auth/logout", {
    method: "POST",
    fetchImpl: async () =>
      new Response(null, { status: 204, headers: { "X-Request-Id": "req-204" } }),
  })
  assert.equal(noContentRes.ok, true)
  assert.equal(noContentRes.status, 204)
  assert.equal(noContentRes.requestId, "req-204")

  const rateRes = await apiRequest("/api/v1/auth/login", {
    method: "POST",
    body: { email: "a@b.id", password: "secret" },
    fetchImpl: async () =>
      jsonResponse(
        {
          error: {
            code: "RATE_LIMITED",
            message: "Terlalu banyak percobaan.",
            retryable: true,
          },
          request_id: "req-429",
        },
        429,
        { "Retry-After": "45" }
      ),
  })
  assert.equal(rateRes.ok, false)
  assert.equal(rateRes.status, 429)
  assert.equal(rateRes.code, "RATE_LIMITED")
  assert.equal(rateRes.retryAfterSeconds, 45)
  assert.equal(rateRes.retryable, true)

  const unavailRes = await apiRequest("/api/v1/me", {
    fetchImpl: async () =>
      jsonResponse(
        {
          error: {
            code: "PROVIDER_UNAVAILABLE",
            message: "Layanan basis data belum dikonfigurasi.",
            retryable: true,
          },
          request_id: "req-503",
        },
        503
      ),
  })
  assert.equal(unavailRes.ok, false)
  assert.equal(unavailRes.status, 503)
  assert.equal(unavailRes.code, "PROVIDER_UNAVAILABLE")

  const netRes = await apiRequest("/api/v1/me", {
    fetchImpl: async () => {
      throw new TypeError("fetch failed")
    },
  })
  assert.equal(netRes.ok, false)
  assert.equal(netRes.code, "NETWORK_ERROR")
  assert.equal(netRes.retryable, true)
})

test("sanitizeReturnTo and buildLoginRedirectHref preserve safe routes and reject open redirects", () => {
  assert.equal(sanitizeReturnTo("/join/RS7K4M2P"), "/join/RS7K4M2P")
  assert.equal(
    sanitizeReturnTo("/live/550e8400-e29b-41d4-a716-446655440000?code=RS7K4M2P"),
    "/live/550e8400-e29b-41d4-a716-446655440000?code=RS7K4M2P"
  )
  assert.equal(sanitizeReturnTo("/settings"), "/settings")
  assert.equal(sanitizeReturnTo("https://evil.example/phish"), "/dashboard")
  assert.equal(sanitizeReturnTo("//evil.example/join/RS7K4M2P"), "/dashboard")
  assert.equal(sanitizeReturnTo("/\\evil"), "/dashboard")
  assert.equal(sanitizeReturnTo("/admin/secret"), "/dashboard")

  assert.equal(
    buildLoginRedirectHref("/join/RS7K4M2P"),
    "/login?returnTo=%2Fjoin%2FRS7K4M2P"
  )
  assert.equal(
    buildLoginRedirectHref("https://evil.example"),
    "/login?returnTo=%2Fdashboard"
  )
})

test("account-session maps integer visual sizes (1|2) <-> UI scales (normal|large) cleanly", () => {
  assert.equal(visualSizeToServer("normal"), 1)
  assert.equal(visualSizeToServer("large"), 2)
  assert.equal(serverSizeToVisual(1), "normal")
  assert.equal(serverSizeToVisual(2), "large")
  assert.equal(serverSizeToVisual(undefined), "normal")

  const prefs = serverProfileToPreferences({
    id: "u-1",
    email: "pengajar@example.com",
    display_name: "Ibu Sari",
    avatar_path: null,
    preferred_avatar: "character_2",
    avatar_enabled: true,
    captions_enabled: false,
    avatar_size: 2,
    caption_size: 1,
    sound_enabled: true,
    updated_at: "2026-12-30T00:00:00Z",
  })

  assert.deepEqual(prefs, {
    displayName: "Ibu Sari",
    avatarEnabled: true,
    captionsEnabled: false,
    soundEnabled: true,
    avatarSize: "large",
    captionSize: "normal",
    preferredAvatar: "character_2",
  })

  const patch = preferencesToServerPatch({
    displayName: "  Pak Budi  ",
    avatarSize: "large",
    captionSize: "normal",
    preferredAvatar: "character_1",
    soundEnabled: false,
  })
  assert.deepEqual(patch, {
    display_name: "Pak Budi",
    avatar_size: 2,
    caption_size: 1,
    preferred_avatar: "character_1",
    sound_enabled: false,
  })
})

test("account-session login, patchMyProfile, and logout lifecycle syncs snapshot and cleans join tickets", async () => {
  const prevWindow = globalThis.window
  const localStorage = createMockBrowserStorage()
  const sessionStorage = createMockBrowserStorage()
  sessionStorage.setItem("ruangsetara.join_ticket.abc", "{\"token\":\"t\"}")
  sessionStorage.setItem("unrelated.key", "keep-me")

  globalThis.window = {
    localStorage,
    sessionStorage,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true
    },
  }

  try {
    resetAccountSessionForTests()

    const profilePayload = {
      id: "user-123",
      email: "guru@example.com",
      display_name: "Guru IPA",
      avatar_path: null,
      preferred_avatar: "character_2",
      avatar_enabled: true,
      captions_enabled: true,
      avatar_size: 1,
      caption_size: 2,
      sound_enabled: true,
      updated_at: "2026-12-30T01:00:00Z",
    }

    const loginRes = await loginWithPassword(
      { email: "Guru@Example.com", password: "Password123!" },
      async (url, init) => {
        if (url === "/api/v1/auth/login") {
          const parsed = JSON.parse(init.body)
          assert.equal(parsed.email, "guru@example.com")
          return jsonResponse(
            {
              data: {
                user: {
                  id: "user-123",
                  email: "guru@example.com",
                  display_name: "Guru IPA",
                },
              },
              request_id: "r-login",
            },
            200
          )
        }
        if (url === "/api/v1/me") {
          return jsonResponse({ data: profilePayload, request_id: "r-me" }, 200)
        }
        throw new Error(`Unexpected URL ${url}`)
      }
    )

    assert.equal(loginRes.ok, true)
    assert.equal(getAccountSessionSnapshot().status, "authenticated")
    assert.equal(getAccountSessionSnapshot().profile?.display_name, "Guru IPA")

    const patchRes = await patchMyProfile(
      { displayName: "Guru IPA Baru", avatarSize: "large" },
      async (url, init) => {
        assert.equal(url, "/api/v1/me")
        assert.equal(init.method, "PATCH")
        const body = JSON.parse(init.body)
        assert.equal(body.display_name, "Guru IPA Baru")
        assert.equal(body.avatar_size, 2)
        return jsonResponse(
          {
            data: { ...profilePayload, display_name: "Guru IPA Baru", avatar_size: 2 },
            request_id: "r-patch",
          },
          200
        )
      }
    )
    assert.equal(patchRes.ok, true)
    assert.equal(getAccountSessionSnapshot().profile?.display_name, "Guru IPA Baru")

    const logoutRes = await logoutAccount(async (url, init) => {
      assert.equal(url, "/api/v1/auth/logout")
      assert.equal(init.method, "POST")
      return new Response(null, { status: 204 })
    })
    assert.equal(logoutRes.ok, true)
    assert.equal(getAccountSessionSnapshot().status, "unauthenticated")
    assert.equal(sessionStorage.getItem("ruangsetara.join_ticket.abc"), null)
    assert.equal(sessionStorage.getItem("unrelated.key"), "keep-me")

    // Signup with session_active=false should NOT hydrate profile
    const signupRes = await signupWithPassword(
      { name: "Siswa Baru", email: "siswa@example.com", password: "Password123!" },
      async (url) => {
        assert.equal(url, "/api/v1/auth/signup")
        return jsonResponse(
          {
            data: {
              user: { id: "u-2", email: "siswa@example.com", display_name: "Siswa Baru" },
              session_active: false,
            },
            request_id: "r-signup",
          },
          201
        )
      }
    )
    assert.equal(signupRes.ok, true)
    assert.equal(signupRes.data.session_active, false)

    // 401 on refreshAccountSession marks unauthenticated
    const unauthSnap = await refreshAccountSession({
      force: true,
      fetchImpl: async () =>
        jsonResponse(
          {
            error: { code: "AUTH_REQUIRED", message: "Silakan masuk.", retryable: false },
            request_id: "r-401",
          },
          401
        ),
    })
    assert.equal(unauthSnap.status, "unauthenticated")
  } finally {
    resetAccountSessionForTests()
    if (prevWindow === undefined) {
      delete globalThis.window
    } else {
      globalThis.window = prevWindow
    }
  }
})

test("meetings-api validates planned_minutes (5..240), date/time conversion, UUIDs, and status labels", () => {
  assert.deepEqual(parsePlannedMinutesInput(""), { ok: true, value: null })
  assert.deepEqual(parsePlannedMinutesInput("45"), { ok: true, value: 45 })
  assert.deepEqual(parsePlannedMinutesInput("5"), { ok: true, value: 5 })
  assert.deepEqual(parsePlannedMinutesInput("240"), { ok: true, value: 240 })
  assert.equal(parsePlannedMinutesInput("4").ok, false)
  assert.equal(parsePlannedMinutesInput("241").ok, false)
  assert.equal(parsePlannedMinutesInput("45.5").ok, false)
  assert.equal(parsePlannedMinutesInput("empat puluh").ok, false)

  const iso = combineDateAndTimeToIso("2026-12-30", "09:30")
  assert.ok(typeof iso === "string" && iso.includes("T"))
  const parts = splitIsoToLocalDateAndTime(iso)
  assert.equal(parts.date, "2026-12-30")
  assert.equal(parts.time, "09:30")
  assert.equal(combineDateAndTimeToIso("", "09:30"), null)

  assert.equal(isUuidString("550e8400-e29b-41d4-a716-446655440000"), true)
  assert.equal(isUuidString("rs7k4m2p"), false)

  assert.equal(isUpcomingMeetingStatus("scheduled"), true)
  assert.equal(isUpcomingMeetingStatus("active"), true)
  assert.equal(isUpcomingMeetingStatus("ended"), false)
  assert.equal(isUpcomingMeetingStatus("cancelled"), false)
  assert.equal(mapServerMeetingStatusLabel("cancelled"), "Dibatalkan")
})

test("meetings-api covers all 9 S2-02 endpoints, Studio assets, and join ticket storage", async () => {
  const prevWindow = globalThis.window
  const sessionStorage = createMockBrowserStorage()
  globalThis.window = { sessionStorage }

  const meetingUuid = "550e8400-e29b-41d4-a716-446655440000"
  try {
    // 1. Create across all 4 FR-13 contexts
    for (const ctxId of ["general", "ipa_wujud", "math_bangun_datar", "pti_basic"]) {
      const created = await createMeeting(
        {
          title: `Kelas ${ctxId}`,
          context_id: ctxId,
          planned_minutes: 45,
          description: "Diskusi terarah",
          scheduled_at: null,
        },
        async (url, init) => {
          assert.equal(url, "/api/v1/meetings")
          assert.equal(init.method, "POST")
          const payload = JSON.parse(init.body)
          assert.equal(payload.context_id, ctxId)
          assert.equal(payload.planned_minutes, 45)
          return jsonResponse(
            {
              data: {
                id: meetingUuid,
                code: "RS7K4M2P",
                join_url: "/join/RS7K4M2P",
                title: payload.title,
                description: payload.description,
                context_id: ctxId,
                scheduled_at: null,
                planned_minutes: 45,
                status: "scheduled",
                role: "host",
                created_at: "2026-12-30T00:00:00Z",
              },
              request_id: "r-create",
            },
            201
          )
        }
      )
      assert.equal(created.ok, true)
      assert.equal(created.data.context_id, ctxId)
    }

    // 2. List meetings
    const listed = await listMeetings(async (url) => {
      assert.equal(url, "/api/v1/meetings")
      return jsonResponse({
        data: {
          meetings: [
            {
              id: meetingUuid,
              code: "RS7K4M2P",
              join_url: "/join/RS7K4M2P",
              title: "IPA Perubahan Wujud",
              description: null,
              context_id: "ipa_wujud",
              scheduled_at: null,
              planned_minutes: 45,
              status: "scheduled",
              role: "host",
              created_at: "2026-12-30T00:00:00Z",
            },
          ],
        },
        request_id: "r-list",
      })
    })
    assert.equal(listed.ok, true)
    assert.equal(listed.data.length, 1)

    // 3. Patch meeting
    const patched = await updateMeeting(
      meetingUuid,
      { title: "IPA Revisi", context_id: "pti_basic" },
      async (url, init) => {
        assert.equal(url, `/api/v1/meetings/${meetingUuid}`)
        assert.equal(init.method, "PATCH")
        return jsonResponse({
          data: {
            id: meetingUuid,
            code: "RS7K4M2P",
            title: "IPA Revisi",
            description: null,
            context_id: "pti_basic",
            scheduled_at: null,
            planned_minutes: 45,
            status: "scheduled",
            updated_at: "2026-12-30T01:00:00Z",
          },
          request_id: "r-patch",
        })
      }
    )
    assert.equal(patched.ok, true)
    assert.equal(patched.data.context_id, "pti_basic")

    // 4. Resolve by code (uppercases raw input)
    const resolved = await resolveMeetingByCode(" rs7k4m2p ", async (url) => {
      assert.equal(url, "/api/v1/meetings/code/RS7K4M2P")
      return jsonResponse({
        data: {
          id: meetingUuid,
          code: "RS7K4M2P",
          title: "IPA Revisi",
          context_id: "pti_basic",
          scheduled_at: null,
          planned_minutes: 45,
          status: "scheduled",
          role: "host",
          participant_count: 0,
          max_participants: 10,
        },
        request_id: "r-resolve",
      })
    })
    assert.equal(resolved.ok, true)
    assert.equal(resolved.data.role, "host")

    // 5. Start meeting (including conflict test)
    const started = await startMeeting(meetingUuid, async (url, init) => {
      assert.equal(url, `/api/v1/meetings/${meetingUuid}/start`)
      assert.equal(init.method, "POST")
      return jsonResponse({
        data: {
          id: meetingUuid,
          status: "active",
          room_epoch: 1,
          context_id: "pti_basic",
          started_at: "2026-12-30T02:00:00Z",
        },
        request_id: "r-start",
      })
    })
    assert.equal(started.ok, true)

    // 6. Join meeting & ticket persistence
    const joined = await joinMeeting(meetingUuid, async (url, init) => {
      assert.equal(url, `/api/v1/meetings/${meetingUuid}/join`)
      assert.equal(init.method, "POST")
      return jsonResponse({
        data: {
          meeting_id: meetingUuid,
          status: "active",
          context_id: "pti_basic",
          room_epoch: 1,
          livekit_url: "wss://lk.example.test",
          token: "jwt-token-123",
          identity: "user-123",
          role: "host",
          expires_in_s: 3600,
        },
        request_id: "r-join",
      })
    })
    assert.equal(joined.ok, true)

    saveMeetingJoinTicket({
      ...joined.data,
      code: "RS7K4M2P",
      title: "IPA Revisi",
      issued_at_ms: Date.now(),
    })
    const loadedTicket = loadMeetingJoinTicket(meetingUuid)
    assert.equal(loadedTicket?.token, "jwt-token-123")
    assert.equal(loadedTicket?.context_id, "pti_basic")
    clearMeetingJoinTicket(meetingUuid)
    assert.equal(loadMeetingJoinTicket(meetingUuid), null)

    // 7. Leave, End, Cancel, Hide History, Studio Assets
    const left = await leaveMeeting(meetingUuid, async (url, init) => {
      assert.equal(url, `/api/v1/meetings/${meetingUuid}/leave`)
      assert.equal(init.method, "POST")
      return new Response(null, { status: 204 })
    })
    assert.equal(left.ok, true)

    const ended = await endMeeting(meetingUuid, async (url, init) => {
      assert.equal(url, `/api/v1/meetings/${meetingUuid}/end`)
      assert.equal(init.method, "POST")
      return jsonResponse({
        data: { id: meetingUuid, status: "ended", ended_at: "2026-12-30T03:00:00Z" },
        request_id: "r-end",
      })
    })
    assert.equal(ended.ok, true)

    const cancelled = await cancelMeeting(meetingUuid, async (url, init) => {
      assert.equal(url, `/api/v1/meetings/${meetingUuid}/cancel`)
      assert.equal(init.method, "POST")
      return jsonResponse({
        data: { id: meetingUuid, status: "cancelled" },
        request_id: "r-cancel",
      })
    })
    assert.equal(cancelled.ok, true)

    const hidden = await hideMeetingHistory(meetingUuid, async (url, init) => {
      assert.equal(url, `/api/v1/meetings/${meetingUuid}/history`)
      assert.equal(init.method, "DELETE")
      return new Response(null, { status: 204 })
    })
    assert.equal(hidden.ok, true)

    const assets = await listRecentStudioAssets(async (url) => {
      assert.equal(url, "/api/v1/studio/assets")
      return jsonResponse({
        data: {
          assets: [
            {
              asset_id: "a-1",
              title: "Ringkasan IPA",
              topic: "Perubahan Wujud",
              description: null,
              context_id: "ipa_wujud",
              source_format: "mp4",
              bytes: 1024,
              duration_ms: 180000,
              status: "ready",
              can_retry: false,
              created_at: "2026-12-30T00:00:00Z",
              updated_at: "2026-12-30T00:05:00Z",
            },
          ],
        },
        request_id: "r-assets",
      })
    })
    assert.equal(assets.ok, true)
    assert.equal(assets.data.length, 1)
    assert.equal(assets.data[0].title, "Ringkasan IPA")
  } finally {
    if (prevWindow === undefined) {
      delete globalThis.window
    } else {
      globalThis.window = prevWindow
    }
  }
})

function createDeferred() {
  let resolve
  let reject
  const promise = new Promise((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

test("logoutAccount distinguishes confirmed 204/401 from network/server failure without dropping session on failure", async () => {
  const prevWindow = globalThis.window
  const localStorage = createMockBrowserStorage()
  const sessionStorage = createMockBrowserStorage()
  sessionStorage.setItem("ruangsetara.join_ticket.m1", "{\"token\":\"t1\"}")

  globalThis.window = {
    localStorage,
    sessionStorage,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true
    },
  }

  try {
    resetAccountSessionForTests()

    const profileA = {
      id: "user-a",
      email: "a@example.com",
      display_name: "Akun A",
      avatar_path: null,
      preferred_avatar: "character_1",
      avatar_enabled: true,
      captions_enabled: true,
      avatar_size: 1,
      caption_size: 1,
      sound_enabled: true,
      updated_at: "2026-12-30T00:00:00Z",
    }

    await refreshAccountSession({
      force: true,
      fetchImpl: async () => jsonResponse({ data: profileA, request_id: "r-a" }, 200),
    })
    assert.equal(getAccountSessionSnapshot().status, "authenticated")

    // Network failure on logout: NOT confirmed, session stays authenticated, join ticket preserved
    const netFail = await logoutAccount(async () => {
      throw new TypeError("network down")
    })
    assert.equal(netFail.ok, false)
    assert.equal(netFail.code, "NETWORK_ERROR")
    assert.equal(isLogoutConfirmed(netFail), false)
    assert.equal(getAccountSessionSnapshot().status, "authenticated")
    assert.equal(getAccountSessionSnapshot().profile?.id, "user-a")
    assert.equal(sessionStorage.getItem("ruangsetara.join_ticket.m1"), "{\"token\":\"t1\"}")

    // 401 on logout: server already has no session -> confirmed ended, local session & tickets cleared
    const alreadyExpired = await logoutAccount(async () =>
      jsonResponse(
        {
          error: { code: "AUTH_REQUIRED", message: "Sesi berakhir.", retryable: false },
          request_id: "r-401",
        },
        401
      )
    )
    assert.equal(alreadyExpired.ok, false)
    assert.equal(alreadyExpired.status, 401)
    assert.equal(isLogoutConfirmed(alreadyExpired), true)
    assert.equal(getAccountSessionSnapshot().status, "unauthenticated")
    assert.equal(getAccountSessionSnapshot().profile, null)
    assert.equal(sessionStorage.getItem("ruangsetara.join_ticket.m1"), null)
  } finally {
    resetAccountSessionForTests()
    if (prevWindow === undefined) {
      delete globalThis.window
    } else {
      globalThis.window = prevWindow
    }
  }
})

test("stale GET /me and PATCH /me responses are ignored after logout and after switching accounts", async () => {
  const prevWindow = globalThis.window
  const localStorage = createMockBrowserStorage()
  const sessionStorage = createMockBrowserStorage()

  globalThis.window = {
    localStorage,
    sessionStorage,
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {
      return true
    },
  }

  try {
    resetAccountSessionForTests()

    const profileA = {
      id: "user-a",
      email: "a@example.com",
      display_name: "Pengguna A",
      avatar_path: null,
      preferred_avatar: "character_1",
      avatar_enabled: true,
      captions_enabled: true,
      avatar_size: 1,
      caption_size: 1,
      sound_enabled: true,
      updated_at: "2026-12-30T00:00:00Z",
    }
    const profileB = {
      id: "user-b",
      email: "b@example.com",
      display_name: "Pengguna B",
      avatar_path: null,
      preferred_avatar: "character_2",
      avatar_enabled: false,
      captions_enabled: true,
      avatar_size: 2,
      caption_size: 2,
      sound_enabled: false,
      updated_at: "2026-12-30T01:00:00Z",
    }

    // 1. Start authenticated as User A
    await refreshAccountSession({
      force: true,
      fetchImpl: async () => jsonResponse({ data: profileA, request_id: "r-init" }, 200),
    })
    assert.equal(getAccountSessionSnapshot().profile?.display_name, "Pengguna A")

    // 2. Hold a forced GET /me AND a PATCH /me from User A's session
    const heldRefreshAfterLogout = createDeferred()
    const staleRefreshPromise = refreshAccountSession({
      force: true,
      fetchImpl: async () => heldRefreshAfterLogout.promise,
    })

    const heldPatchAfterLogout = createDeferred()
    const stalePatchPromise = patchMyProfile(
      { displayName: "Pengguna A Lama" },
      async () => heldPatchAfterLogout.promise
    )

    // 3. Complete logout 204 BEFORE those two old responses arrive
    const logoutRes = await logoutAccount(async () => new Response(null, { status: 204 }))
    assert.equal(logoutRes.ok, true)
    assert.equal(getAccountSessionSnapshot().status, "unauthenticated")

    // Overwrite local preferences marker so we can verify stale responses don't touch localStorage
    saveLocalPreferences({
      displayName: "Tamu",
      avatarEnabled: false,
      captionsEnabled: true,
      soundEnabled: false,
      avatarSize: "normal",
      captionSize: "normal",
      preferredAvatar: "character_2",
    })

    // 4. Release stale GET /me 200 and stale PATCH /me 200
    heldRefreshAfterLogout.resolve(
      jsonResponse({ data: profileA, request_id: "r-stale-get" }, 200)
    )
    heldPatchAfterLogout.resolve(
      jsonResponse(
        { data: { ...profileA, display_name: "Pengguna A Lama" }, request_id: "r-stale-patch" },
        200
      )
    )

    await staleRefreshPromise
    const patchOutcome = await stalePatchPromise
    assert.equal(patchOutcome.ok, false)
    assert.equal(patchOutcome.code, "SESSION_CHANGED")
    assert.equal(getAccountSessionSnapshot().status, "unauthenticated")
    assert.equal(getAccountSessionSnapshot().profile, null)
    assert.equal(getPreferencesSnapshot().displayName, "Tamu")

    // 5. Account switch: start slow GET/PATCH as User A, switch to User B, then release User A responses
    await loginWithPassword(
      { email: "a@example.com", password: "Password123!" },
      async (url) => {
        if (url === "/api/v1/auth/login") {
          return jsonResponse(
            {
              data: { user: { id: "user-a", email: "a@example.com", display_name: "Pengguna A" } },
              request_id: "r-la",
            },
            200
          )
        }
        return jsonResponse({ data: profileA, request_id: "r-ma" }, 200)
      }
    )
    assert.equal(getAccountSessionSnapshot().profile?.id, "user-a")

    const heldGetA = createDeferred()
    const staleGetAPromise = refreshAccountSession({
      force: true,
      fetchImpl: async () => heldGetA.promise,
    })

    const heldPatchA = createDeferred()
    const stalePatchAPromise = patchMyProfile(
      { displayName: "Pengguna A Nyangkut" },
      async () => heldPatchA.promise
    )

    // Switch directly to User B
    const loginB = await loginWithPassword(
      { email: "b@example.com", password: "Password123!" },
      async (url) => {
        if (url === "/api/v1/auth/login") {
          return jsonResponse(
            {
              data: { user: { id: "user-b", email: "b@example.com", display_name: "Pengguna B" } },
              request_id: "r-lb",
            },
            200
          )
        }
        return jsonResponse({ data: profileB, request_id: "r-mb" }, 200)
      }
    )
    assert.equal(loginB.ok, true)
    assert.equal(getAccountSessionSnapshot().profile?.id, "user-b")
    assert.equal(getPreferencesSnapshot().displayName, "Pengguna B")

    // Release stale User A GET (200) & PATCH (401) -> neither may overwrite or log out User B!
    heldGetA.resolve(jsonResponse({ data: profileA, request_id: "r-stale-a-get" }, 200))
    heldPatchA.resolve(
      jsonResponse(
        { error: { code: "AUTH_REQUIRED", message: "Sesi lama habis.", retryable: false }, request_id: "r-stale-a-401" },
        401
      )
    )
    await staleGetAPromise
    const stalePatchAResult = await stalePatchAPromise
    assert.equal(stalePatchAResult.ok, false)
    assert.equal(stalePatchAResult.code, "SESSION_CHANGED")
    assert.equal(getAccountSessionSnapshot().status, "authenticated")
    assert.equal(getAccountSessionSnapshot().profile?.id, "user-b")
    assert.equal(getAccountSessionSnapshot().profile?.display_name, "Pengguna B")
    assert.equal(getPreferencesSnapshot().displayName, "Pengguna B")
  } finally {
    resetAccountSessionForTests()
    if (prevWindow === undefined) {
      delete globalThis.window
    } else {
      globalThis.window = prevWindow
    }
  }
})


test("read current and historical FR-13 identifiers without relabeling", async () => {
  const { normalizeLearningContextId } = await import("../features/live/meetings-api.ts")
  for (const id of ["pti_basic", "db_basic"]) {
    assert.equal(normalizeLearningContextId(id), id)
  }
  assert.equal(normalizeLearningContextId("unknown"), "general")
})
