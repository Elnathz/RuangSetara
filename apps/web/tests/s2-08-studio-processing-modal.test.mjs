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
  buildStudioProcessingSteps,
  buildStudioProcessingViewModel,
  resolveProgressPercent,
  resolveStageRank,
} = await import("../features/studio/studio-processing-progress.ts")

test("resolveProgressPercent preserves server 0..100 scale without inflating 1 into 99 or inventing null progress", () => {
  assert.equal(resolveProgressPercent("queued", null), null)
  assert.equal(resolveProgressPercent("processing", null), null)
  assert.equal(resolveProgressPercent("processing", 0), 0)
  assert.equal(resolveProgressPercent("processing", 1), 1)
  assert.equal(resolveProgressPercent("processing", 2), 2)
  assert.equal(resolveProgressPercent("processing", 99), 99)
  assert.equal(resolveProgressPercent("processing", 100), 99)
  assert.equal(resolveProgressPercent("ready", null), 100)
  assert.equal(resolveProgressPercent("ready", 100), 100)
})

test("unmeasured null progress and null stage omit aria-valuenow and never claim prior stages succeeded", () => {
  const queuedNull = buildStudioProcessingViewModel({
    format: "MP4",
    assetStatus: "queued",
    jobStatus: "queued",
    jobStage: null,
    rawProgress: null,
  })
  assert.equal(queuedNull.progressPercent, null)
  assert.equal(queuedNull.ariaValueNow, undefined)
  assert.equal(queuedNull.progressValueLabel, "Dalam antrean")
  assert.deepEqual(
    queuedNull.steps.map((step) => step.state),
    ["waiting", "waiting", "waiting", "waiting"]
  )

  const processingNull = buildStudioProcessingViewModel({
    format: "MP4",
    assetStatus: "processing",
    jobStatus: "running",
    jobStage: null,
    rawProgress: null,
  })
  assert.equal(resolveStageRank("processing", null), null)
  assert.equal(processingNull.progressPercent, null)
  assert.equal(processingNull.ariaValueNow, undefined)
  assert.equal(processingNull.progressValueLabel, "Sedang berjalan")
  assert.deepEqual(
    processingNull.steps.map((step) => step.state),
    ["waiting", "waiting", "waiting", "waiting"]
  )
  assert.notEqual(
    processingNull.steps[1].description,
    "Transkrip awal dan penanda waktu berhasil dibuat."
  )
})

test("monotonic 0 -> 1 -> 2 -> 99 progress and known stages map accurately", () => {
  const at0 = buildStudioProcessingViewModel({
    format: "MP4",
    assetStatus: "processing",
    jobStatus: "running",
    jobStage: "stt",
    rawProgress: 0,
  })
  const at1 = buildStudioProcessingViewModel({
    format: "MP4",
    assetStatus: "processing",
    jobStatus: "running",
    jobStage: "stt",
    rawProgress: 1,
  })
  const at2 = buildStudioProcessingViewModel({
    format: "MP4",
    assetStatus: "processing",
    jobStatus: "running",
    jobStage: "stt",
    rawProgress: 2,
  })
  const at99 = buildStudioProcessingViewModel({
    format: "MP4",
    assetStatus: "processing",
    jobStatus: "running",
    jobStage: "saving_manifest",
    rawProgress: 99,
  })

  assert.equal(at0.progressPercent, 0)
  assert.equal(at0.ariaValueNow, 0)
  assert.equal(at0.progressValueLabel, "0%")
  assert.deepEqual(
    at0.steps.map((step) => step.state),
    ["done", "active", "waiting", "waiting"]
  )

  assert.equal(at1.progressPercent, 1)
  assert.equal(at1.ariaValueNow, 1)
  assert.equal(at1.progressValueLabel, "1%")

  assert.equal(at2.progressPercent, 2)
  assert.equal(at2.ariaValueNow, 2)
  assert.equal(at2.progressValueLabel, "2%")

  assert.equal(at99.progressPercent, 99)
  assert.equal(at99.ariaValueNow, 99)
  assert.equal(at99.progressValueLabel, "99%")
  assert.deepEqual(
    at99.steps.map((step) => step.state),
    ["done", "done", "done", "active"]
  )
  assert.equal(
    at99.steps[1].description,
    "Transkrip awal dan penanda waktu berhasil dibuat."
  )
})

test("paused and ready states are represented honestly", () => {
  const pausedWithoutProgress = buildStudioProcessingViewModel({
    format: "MP3",
    assetStatus: "processing",
    jobStatus: "paused",
    jobStage: null,
    rawProgress: null,
  })
  assert.equal(pausedWithoutProgress.isPausedForLive, true)
  assert.equal(pausedWithoutProgress.progressPercent, null)
  assert.equal(pausedWithoutProgress.ariaValueNow, undefined)
  assert.equal(pausedWithoutProgress.progressValueLabel, "Dijeda")
  assert.deepEqual(
    pausedWithoutProgress.steps.map((step) => step.state),
    ["waiting", "waiting", "waiting", "waiting"]
  )

  const pausedWithStage = buildStudioProcessingViewModel({
    format: "MP3",
    assetStatus: "processing",
    jobStatus: "paused",
    jobStage: "translating",
    rawProgress: 52,
  })
  assert.equal(pausedWithStage.isPausedForLive, true)
  assert.equal(pausedWithStage.progressPercent, 52)
  assert.equal(pausedWithStage.ariaValueNow, 52)
  assert.equal(pausedWithStage.progressValueLabel, "52%")
  assert.deepEqual(
    pausedWithStage.steps.map((step) => step.state),
    ["done", "done", "paused", "waiting"]
  )

  const ready = buildStudioProcessingViewModel({
    format: "WAV",
    assetStatus: "ready",
    jobStatus: "ready",
    jobStage: "saving_manifest",
    rawProgress: null,
  })
  assert.equal(ready.isPausedForLive, false)
  assert.equal(ready.progressPercent, 100)
  assert.equal(ready.ariaValueNow, 100)
  assert.equal(ready.progressValueLabel, "100%")
  assert.deepEqual(
    ready.steps.map((step) => step.state),
    ["done", "done", "done", "done"]
  )

  const failedAtStt = buildStudioProcessingSteps({
    format: "MP4",
    assetStatus: "failed",
    jobStatus: "failed",
    jobStage: "stt",
  })
  assert.deepEqual(
    failedAtStt.map((step) => step.state),
    ["done", "failed", "waiting", "waiting"]
  )
})
