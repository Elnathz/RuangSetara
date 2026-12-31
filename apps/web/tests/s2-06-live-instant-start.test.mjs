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
  createInstantStartController,
  isInstantStartLocked,
} = await import("../features/live/instant-start-controller.ts")

function createDeferred() {
  let resolvePromise
  const promise = new Promise((res) => {
    resolvePromise = res
  })
  return { promise, resolve: resolvePromise }
}

function makeMeeting(overrides = {}) {
  return {
    id: "550e8400-e29b-41d4-a716-446655440001",
    code: "RS7K4M2P",
    title: "Pembahasan IPA",
    description: null,
    context_id: "ipa_wujud",
    status: "scheduled",
    scheduled_at: null,
    planned_minutes: null,
    started_at: null,
    ended_at: null,
    created_at: "2026-12-31T10:00:00Z",
    host_user_id: "user-host-1",
    join_url: "https://dev.ruangsetara.biz.id/join/RS7K4M2P",
    ...overrides,
  }
}

function makeJoinTicket(meeting) {
  return {
    meeting_id: meeting.id,
    role: "host",
    room_name: `rs-${meeting.id}`,
    livekit_url: "wss://livekit.ruangsetara.biz.id",
    token: "lk-token-1",
    identity: "user-host-1",
    room_epoch: 1,
    active_speaker_identity: "user-host-1",
    speaker_epoch: 1,
    bot_identity: "rs-bot-1",
  }
}

test("instant-start locks mic and camera toggles from submit until navigation completes during delayed createMeeting", async () => {
  const pendingCreate = createDeferred()
  const savedSelections = []
  const savedTickets = []
  const navigated = []

  const controller = createInstantStartController({
    createMeeting: () => pendingCreate.promise,
    startMeeting: async (id) => ({
      ok: true,
      status: 200,
      requestId: null,
      data: {
        id,
        status: "active",
        room_epoch: 1,
        context_id: "ipa_wujud",
        started_at: "2026-12-31T10:01:00Z",
      },
    }),
    joinMeeting: async (id) => ({
      ok: true,
      status: 200,
      data: makeJoinTicket(makeMeeting({ id, status: "active" })),
    }),
    savePrejoinSelection: (selection) => {
      savedSelections.push(selection)
      return true
    },
    saveMeetingJoinTicket: (ticket) => {
      savedTickets.push(ticket)
      return true
    },
    navigateToRoom: (href) => navigated.push(href),
    redirectToLogin: () => {},
    now: () => 1700000000000,
  })

  controller.setTitle("Pembahasan IPA")
  assert.equal(controller.getState().micActiveOnJoin, true)
  assert.equal(controller.getState().camActiveOnJoin, true)

  const submitPromise = controller.submit()

  // While createMeeting is pending, UI state is locked and toggles cannot desync state
  assert.equal(isInstantStartLocked(controller.getState()), true)
  assert.equal(controller.toggleMic(), false)
  assert.equal(controller.toggleCamera(), false)
  assert.equal(controller.setTitle("Judul Baru"), false)
  assert.equal(controller.getState().micActiveOnJoin, true)
  assert.equal(controller.getState().camActiveOnJoin, true)

  pendingCreate.resolve({
    ok: true,
    status: 201,
    data: makeMeeting(),
  })

  const ok = await submitPromise
  assert.equal(ok, true)
  assert.equal(controller.getState().phase, "navigating")
  assert.equal(isInstantStartLocked(controller.getState()), true)
  assert.equal(controller.toggleMic(), false)
  assert.equal(controller.toggleCamera(), false)

  // Live room consumes exact values displayed to host (both active)
  assert.deepEqual(savedSelections, [
    {
      cameraEnabled: true,
      micEnabled: true,
      videoDeviceId: "",
      audioDeviceId: "",
    },
  ])
  assert.equal(savedTickets.length, 1)
  assert.deepEqual(navigated, [
    "/live/550e8400-e29b-41d4-a716-446655440001?code=RS7K4M2P",
  ])
})

test("retrying after startMeeting or joinMeeting failure resumes the existing meeting without calling createMeeting twice", async () => {
  let createCalls = 0
  let startCalls = 0
  let joinCalls = 0
  const savedSelections = []
  const navigated = []
  const created = makeMeeting()

  const controller = createInstantStartController({
    createMeeting: async () => {
      createCalls += 1
      return { ok: true, status: 201, data: created }
    },
    startMeeting: async () => {
      startCalls += 1
      if (startCalls === 1) {
        return {
          ok: false,
          status: 503,
          code: "SERVICE_UNAVAILABLE",
          message: "Server sibuk saat memulai sesi.",
        }
      }
      return {
        ok: true,
        status: 200,
        requestId: null,
        data: {
          id: created.id,
          status: "active",
          room_epoch: 1,
          context_id: created.context_id,
          started_at: "2026-12-31T10:01:00Z",
        },
      }
    },
    joinMeeting: async () => {
      joinCalls += 1
      if (joinCalls === 1) {
        return {
          ok: false,
          status: 503,
          code: "LIVEKIT_UNAVAILABLE",
          message: "Gagal menerbitkan tiket masuk.",
        }
      }
      return {
        ok: true,
        status: 200,
        data: makeJoinTicket({ ...created, status: "active" }),
      }
    },
    savePrejoinSelection: (selection) => {
      savedSelections.push(selection)
      return true
    },
    saveMeetingJoinTicket: () => true,
    navigateToRoom: (href) => navigated.push(href),
    redirectToLogin: () => {},
  })

  controller.setTitle("Pembahasan IPA")

  // Attempt 1: create succeeds, start fails
  const firstOk = await controller.submit()
  assert.equal(firstOk, false)
  assert.equal(createCalls, 1)
  assert.equal(startCalls, 1)
  assert.equal(joinCalls, 0)
  assert.equal(controller.getState().createdMeeting?.id, created.id)
  assert.equal(controller.getState().meetingStarted, false)
  assert.equal(isInstantStartLocked(controller.getState()), false)

  // Host can still toggle camera off before retrying, while title stays locked to created room
  assert.equal(controller.setTitle("Ruang Lain"), false)
  assert.equal(controller.toggleCamera(), true)
  assert.equal(controller.getState().camActiveOnJoin, false)

  // Attempt 2: skips createMeeting, retries startMeeting (succeeds), joinMeeting fails
  const secondOk = await controller.submit()
  assert.equal(secondOk, false)
  assert.equal(createCalls, 1)
  assert.equal(startCalls, 2)
  assert.equal(joinCalls, 1)
  assert.equal(controller.getState().meetingStarted, true)

  // Attempt 3: skips both createMeeting and startMeeting, retries joinMeeting (succeeds)
  const thirdOk = await controller.submit()
  assert.equal(thirdOk, true)
  assert.equal(createCalls, 1)
  assert.equal(startCalls, 2)
  assert.equal(joinCalls, 2)

  // Saved selection reflects latest toggle state before joining room
  assert.deepEqual(savedSelections, [
    {
      cameraEnabled: false,
      micEnabled: true,
      videoDeviceId: "",
      audioDeviceId: "",
    },
  ])
  assert.deepEqual(navigated, [
    "/live/550e8400-e29b-41d4-a716-446655440001?code=RS7K4M2P",
  ])
})

test("401 AUTH_REQUIRED redirects to login with safe returnTo", async () => {
  const redirects = []
  const controller = createInstantStartController({
    createMeeting: async () => ({
      ok: false,
      status: 401,
      code: "AUTH_REQUIRED",
      message: "Sesi berakhir.",
    }),
    startMeeting: async () => {
      throw new Error("should not call startMeeting")
    },
    joinMeeting: async () => {
      throw new Error("should not call joinMeeting")
    },
    savePrejoinSelection: () => true,
    saveMeetingJoinTicket: () => true,
    navigateToRoom: () => {},
    redirectToLogin: (href) => redirects.push(href),
  })

  controller.setTitle("Sesi Fisika")
  const ok = await controller.submit()
  assert.equal(ok, false)
  assert.deepEqual(redirects, ["/login?returnTo=%2Flive%2Fstart"])
})
