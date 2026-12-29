import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { registerHooks } from "node:module"
import { dirname, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"
import * as THREE from "three"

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

const { VrmAvatarEngine } = await import("../features/avatar/vrm-engine.ts")
const { resolveEffectiveAvatarStatus } = await import(
  "../features/avatar/contracts.ts"
)
const { NEUTRAL_POSE_ROTATIONS } = await import(
  "../features/avatar/rig-diagnostic-clip.ts"
)

function createMockVrm() {
  const weights = new Map([
    ["blink", 0],
    ["aa", 0],
    ["happy", 0],
    ["surprised", 0],
  ])
  const nodes = new Map([
    ["chest", new THREE.Object3D()],
    ["rightUpperArm", new THREE.Object3D()],
  ])

  return {
    weights,
    vrm: {
      humanoid: {
        getNormalizedBoneNode(name) {
          return nodes.get(name) ?? null
        },
      },
      expressionManager: {
        expressions: [
          { expressionName: "blink" },
          { expressionName: "aa" },
          { expressionName: "happy" },
          { expressionName: "surprised" },
        ],
        setValue(name, value) {
          weights.set(name, value)
        },
        getValue(name) {
          return weights.get(name) ?? 0
        },
      },
      update() {},
      scene: new THREE.Group(),
    },
  }
}

const HAPPY_CLIP = {
  clip_id: "test_happy_clip",
  rig_version: "rs-humanoid-v1",
  duration_ms: 1000,
  tracks: [
    {
      bone: "rightUpperArm",
      t_ms: [0, 500, 1000],
      q_xyzw: [
        [0, 0, 0, 1],
        [0, 0, 0.25, 0.9682],
        [0, 0, 0, 1],
      ],
    },
  ],
  expression_tracks: [
    {
      expression: "happy",
      t_ms: [0, 500, 1000],
      values: [0.8, 0.8, 0.8],
    },
    {
      expression: "surprised",
      t_ms: [0, 500, 1000],
      values: [0.4, 0.4, 0.4],
    },
  ],
}

const SILENT_EXPRESSION_CLIP = {
  clip_id: "test_no_expr_clip",
  rig_version: "rs-humanoid-v1",
  duration_ms: 1000,
  tracks: [
    {
      bone: "rightUpperArm",
      t_ms: [0, 500, 1000],
      q_xyzw: [
        [0, 0, 0, 1],
        [0, 0, 0.15, 0.9887],
        [0, 0, 0, 1],
      ],
    },
  ],
  expression_tracks: [],
}

test("resetNeutral zeroes previous clip expressions (happy/surprised) while keeping natural idle blink", () => {
  const { vrm, weights } = createMockVrm()
  const engine = new VrmAvatarEngine({}, { onStateChange() {} })
  engine.vrm = vrm

  // Play clip with happy=0.8 at mid-clip (blendWeight = 1)
  engine.playClip(HAPPY_CLIP, { startOffsetMs: 500 })
  assert.ok(
    Math.abs((weights.get("happy") ?? 0) - 0.8) < 1e-6,
    `Expected happy to be 0.8 during clip, got ${weights.get("happy")}`
  )
  assert.ok(
    Math.abs((weights.get("surprised") ?? 0) - 0.4) < 1e-6,
    `Expected surprised to be 0.4 during clip, got ${weights.get("surprised")}`
  )

  // Advance idleClockSec into the natural blink peak window (4.15..4.32s) and reset to neutral
  engine.idleClockSec = 4.235
  engine.resetNeutral()

  assert.equal(weights.get("happy"), 0)
  assert.equal(weights.get("surprised"), 0)
  assert.equal(weights.get("aa"), 0)
  assert.ok(
    (weights.get("blink") ?? 0) > 0.5,
    `Expected natural idle blink to remain active in blink window, got ${weights.get("blink")}`
  )
})

test("switching from a clip with happy expression to a clip without expression_tracks resets happy to 0", () => {
  const { vrm, weights } = createMockVrm()
  const engine = new VrmAvatarEngine({}, { onStateChange() {} })
  engine.vrm = vrm

  engine.playClip(HAPPY_CLIP, { startOffsetMs: 500 })
  assert.ok(Math.abs((weights.get("happy") ?? 0) - 0.8) < 1e-6)

  // Switch directly to a clip with no expression tracks
  engine.playClip(SILENT_EXPRESSION_CLIP, { startOffsetMs: 500 })
  assert.equal(weights.get("happy"), 0)
  assert.equal(weights.get("surprised"), 0)
  assert.equal(weights.get("aa"), 0)
})

test("applying neutral pose after clip completion clears custom expressions not listed in manager.expressions", () => {
  const { vrm, weights } = createMockVrm()
  // Simulate a VRM whose expressionManager does not expose an expressions array
  vrm.expressionManager.expressions = undefined
  const engine = new VrmAvatarEngine({}, { onStateChange() {} })
  engine.vrm = vrm

  engine.playClip(HAPPY_CLIP, { startOffsetMs: 500 })
  assert.ok(Math.abs((weights.get("happy") ?? 0) - 0.8) < 1e-6)

  engine.resetNeutral()
  assert.equal(weights.get("happy"), 0)
  assert.equal(weights.get("surprised"), 0)
})

test("natural clip completion clears expressions and emits ready before onClipComplete so chained playClip stays playing", () => {
  const { vrm, weights } = createMockVrm()
  const states = []
  let completedId = null

  const engine = new VrmAvatarEngine(
    {},
    {
      onStateChange(next) {
        states.push(next)
      },
      onClipComplete(clipId) {
        completedId = clipId
        engine.playClip(SILENT_EXPRESSION_CLIP, { startOffsetMs: 500 })
      },
    }
  )
  engine.vrm = vrm

  engine.playClip(HAPPY_CLIP, { startOffsetMs: 960, loop: false })
  assert.ok((weights.get("happy") ?? 0) > 0)

  // Step past clip duration (960 + 50 = 1010 >= 1000) via the natural loop path
  engine.stepFrame(0.05, 1000)

  assert.equal(completedId, HAPPY_CLIP.clip_id)
  assert.equal(weights.get("happy"), 0)
  assert.equal(weights.get("surprised"), 0)
  assert.equal(states[states.length - 1], "playing")
  assert.ok(states.includes("ready"))
})

test("setLoop toggles loop mode without restarting clip position or unpausing a paused clip", () => {
  const { vrm } = createMockVrm()
  const engine = new VrmAvatarEngine({}, { onStateChange() {} })
  engine.vrm = vrm

  engine.playClip(HAPPY_CLIP, { startOffsetMs: 420, loop: false, paused: true })
  assert.equal(engine.clipTimeMs, 420)
  assert.equal(engine.clipPaused, true)

  engine.setLoop(true)
  assert.equal(engine.clipLoop, true)
  assert.equal(engine.clipTimeMs, 420)
  assert.equal(engine.clipPaused, true)

  engine.stepFrame(0.05, 1000)
  assert.equal(engine.clipTimeMs, 420)
})

test("rig-diagnostic-clip has zero three imports and pure-math Euler quaternions match THREE.Quaternion", () => {
  const source = readFileSync(
    resolve(
      dirname(fileURLToPath(import.meta.url)),
      "../features/avatar/rig-diagnostic-clip.ts"
    ),
    "utf8"
  )
  assert.equal(source.includes('from "three"'), false)
  assert.equal(source.includes("from 'three'"), false)

  const expectedLeftArm = new THREE.Quaternion().setFromEuler(
    new THREE.Euler(0, -0.06, -1.28, "XYZ")
  )
  const actual = NEUTRAL_POSE_ROTATIONS.leftUpperArm
  assert.ok(Math.abs(actual[0] - expectedLeftArm.x) < 1e-4)
  assert.ok(Math.abs(actual[1] - expectedLeftArm.y) < 1e-4)
  assert.ok(Math.abs(actual[2] - expectedLeftArm.z) < 1e-4)
  assert.ok(Math.abs(actual[3] - expectedLeftArm.w) < 1e-4)
})

test("resolveEffectiveAvatarStatus preserves disrupted status even when avatar is hidden", () => {
  assert.equal(
    resolveEffectiveAvatarStatus({
      isFallback: false,
      avatarEnabled: false,
      translationStatus: "disrupted",
    }),
    "disrupted"
  )
  assert.equal(
    resolveEffectiveAvatarStatus({
      isFallback: true,
      avatarEnabled: false,
      translationStatus: "signing",
    }),
    "disrupted"
  )
  assert.equal(
    resolveEffectiveAvatarStatus({
      isFallback: false,
      avatarEnabled: false,
      translationStatus: "signing",
    }),
    "text_only"
  )
  assert.equal(
    resolveEffectiveAvatarStatus({
      isFallback: false,
      avatarEnabled: true,
      translationStatus: "signing",
    }),
    "signing"
  )
})
