import assert from "node:assert/strict"
import { existsSync } from "node:fs"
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
