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

const { resolveLiveMediaStageLayout } = await import(
  "../features/live/live-media-stage-layout.ts"
)

const HOST_ID = "00000000-0000-4000-8000-000000000301"
const P1_ID = "00000000-0000-4000-8000-000000000302"
const P2_ID = "00000000-0000-4000-8000-000000000303"
const BOT_ID = "rs-bot-room-1"

const baseParams = {
  selfUserId: HOST_ID,
  displayName: "Bu Nisa",
  role: "host",
  selfMicEnabled: true,
  selfHandRaised: false,
  activeSpeakerId: null,
  botIdentity: BOT_ID,
  roster: [
    { id: HOST_ID, display_name: "Bu Nisa", role: "host" },
    { id: P1_ID, display_name: "Rani", role: "participant" },
    { id: P2_ID, display_name: "Budi", role: "participant" },
  ],
  raisedHands: [],
  localMedia: {
    cameraEnabled: false,
    cameraTrack: null,
    screenTrack: null,
  },
  hasFallbackLocalCamera: false,
  hasFallbackLocalScreen: false,
  remoteParticipants: [],
}

test("empty room without video or remote human participants shows empty_slide and filters out AI bot", () => {
  const layout = resolveLiveMediaStageLayout({
    ...baseParams,
    remoteParticipants: [
      {
        identity: BOT_ID,
        name: "RuangSetara Bot",
        cameraTrack: null,
        audioTrack: null,
        screenTrack: null,
        cameraMuted: true,
        micMuted: true,
      },
    ],
  })

  assert.equal(layout.mode, "empty_slide")
  assert.equal(layout.humanRemotes.length, 0)
  assert.equal(layout.showFilmstrip, false)
})

test("remote participants with cameras off render Google Meet participant_grid with active speaker first and raised hands", () => {
  const layout = resolveLiveMediaStageLayout({
    ...baseParams,
    activeSpeakerId: P2_ID,
    raisedHands: [{ user_id: P1_ID, raised_at: "2026-12-31T14:00:00Z" }],
    remoteParticipants: [
      {
        identity: P1_ID,
        name: "Rani Fallback",
        cameraTrack: null,
        audioTrack: { kind: "audio" },
        screenTrack: null,
        cameraMuted: true,
        micMuted: true,
      },
      {
        identity: P2_ID,
        name: "Budi Fallback",
        cameraTrack: null,
        audioTrack: { kind: "audio" },
        screenTrack: null,
        cameraMuted: true,
        micMuted: false,
      },
    ],
  })

  assert.equal(layout.mode, "participant_grid")
  assert.equal(layout.tiles.length, 3)
  assert.equal(layout.tiles[0].identity, P2_ID)
  assert.equal(layout.tiles[0].displayName, "Budi")
  assert.equal(layout.tiles[0].isActiveSpeaker, true)
  assert.equal(layout.tiles[0].micMuted, false)

  const raniTile = layout.tiles.find((t) => t.identity === P1_ID)
  assert.ok(raniTile)
  assert.equal(raniTile.displayName, "Rani")
  assert.equal(raniTile.handRaised, true)
  assert.equal(raniTile.micMuted, true)

  const selfTile = layout.tiles.find((t) => t.isSelf)
  assert.ok(selfTile)
  assert.equal(selfTile.displayName, "Bu Nisa")
})

test("screen_share mode surfaces screen owner label and Google Meet participant filmstrip", () => {
  const fakeScreen = { kind: "video", sid: "LK_SCREEN_1" }
  const fakeCam = { kind: "video", sid: "LK_CAM_1" }

  const layout = resolveLiveMediaStageLayout({
    ...baseParams,
    activeSpeakerId: P1_ID,
    remoteParticipants: [
      {
        identity: P1_ID,
        name: "Rani",
        cameraTrack: fakeCam,
        audioTrack: null,
        screenTrack: fakeScreen,
        cameraMuted: false,
        micMuted: false,
      },
    ],
  })

  assert.equal(layout.mode, "screen_share")
  assert.equal(layout.screenOwnerLabel, "Layar dibagikan: Rani")
  assert.equal(layout.screenTrack, fakeScreen)
  assert.equal(layout.showFilmstrip, true)
  assert.equal(layout.tiles.length, 2)
  assert.equal(layout.tiles[0].identity, P1_ID)
  assert.equal(layout.tiles[0].cameraTrack, fakeCam)
})

test("solo local camera without remote participants enters solo_camera mode", () => {
  const fakeLocalCam = { kind: "video", sid: "LK_LOCAL_CAM" }
  const layout = resolveLiveMediaStageLayout({
    ...baseParams,
    localMedia: {
      cameraEnabled: true,
      cameraTrack: fakeLocalCam,
      screenTrack: null,
    },
  })

  assert.equal(layout.mode, "solo_camera")
  assert.equal(layout.tiles.length, 1)
  assert.equal(layout.tiles[0].isSelf, true)
  assert.equal(layout.tiles[0].cameraTrack, fakeLocalCam)
})
