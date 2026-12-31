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
  createEmptySettingsDraftState,
  reconcileAccessibilityDraftAfterSave,
  reconcileDisplayNameDraftAfterSave,
  reconcileHighContrastDraftAfterSave,
  resolveEffectiveSettings,
} = await import("../features/auth/settings-draft.ts")

function createDeferred() {
  let resolvePromise
  const promise = new Promise((res) => {
    resolvePromise = res
  })
  return { promise, resolve: resolvePromise }
}

function makeServerPrefs(overrides = {}) {
  return {
    displayName: "Nama Server",
    avatarEnabled: true,
    captionsEnabled: true,
    soundEnabled: true,
    avatarSize: "normal",
    captionSize: "normal",
    preferredAvatar: "character_2",
    ...overrides,
  }
}

test("saving accessibility preferences does not wipe unsaved profile displayName edits", () => {
  let serverPrefs = makeServerPrefs()
  let drafts = createEmptySettingsDraftState()

  // Edit displayName without saving Profile form
  drafts = { ...drafts, displayNameDraft: "Iqbal Baru" }
  // Change captionSize in Accessibility form
  drafts = {
    ...drafts,
    accessibilityDraft: { ...drafts.accessibilityDraft, captionSize: "large" },
  }

  const snapshotAtStart = { ...drafts.accessibilityDraft }
  // Server saves Accessibility form only (displayName unchanged on server)
  serverPrefs = { ...serverPrefs, captionSize: "large" }
  drafts = {
    ...drafts,
    accessibilityDraft: reconcileAccessibilityDraftAfterSave(
      drafts.accessibilityDraft,
      snapshotAtStart
    ),
  }

  const view = resolveEffectiveSettings({
    serverPrefs,
    storedHighContrast: false,
    drafts,
  })
  assert.equal(view.prefs.displayName, "Iqbal Baru")
  assert.equal(view.prefs.captionSize, "large")
  assert.deepEqual(drafts.accessibilityDraft, {})
  assert.equal(drafts.displayNameDraft, "Iqbal Baru")
})

test("saving profile form does not wipe unsaved accessibility edits", () => {
  let serverPrefs = makeServerPrefs()
  let drafts = createEmptySettingsDraftState()

  drafts = {
    ...drafts,
    displayNameDraft: "Muhammad Iqbal",
    accessibilityDraft: {
      avatarSize: "large",
      soundEnabled: false,
    },
  }

  const nameSnapshotAtStart = drafts.displayNameDraft
  serverPrefs = { ...serverPrefs, displayName: "Muhammad Iqbal" }
  drafts = {
    ...drafts,
    displayNameDraft: reconcileDisplayNameDraftAfterSave(
      drafts.displayNameDraft,
      nameSnapshotAtStart
    ),
  }

  const view = resolveEffectiveSettings({
    serverPrefs,
    storedHighContrast: false,
    drafts,
  })
  assert.equal(view.prefs.displayName, "Muhammad Iqbal")
  assert.equal(view.prefs.avatarSize, "large")
  assert.equal(view.prefs.soundEnabled, false)
  assert.equal(drafts.displayNameDraft, null)
  assert.deepEqual(drafts.accessibilityDraft, {
    avatarSize: "large",
    soundEnabled: false,
  })
})

test("concurrent in-flight PATCHes preserve edits typed or toggled before responses settle in either order", async () => {
  let serverPrefs = makeServerPrefs()
  let storedHighContrast = false
  let drafts = createEmptySettingsDraftState()

  // User edits both forms
  drafts = {
    displayNameDraft: "Iqbal V1",
    accessibilityDraft: { captionSize: "large" },
    highContrastDraft: true,
  }

  const profilePatch = createDeferred()
  const prefsPatch = createDeferred()

  // Start Profile PATCH first
  const profileSnapshot = drafts.displayNameDraft
  const runProfileSave = profilePatch.promise.then((savedName) => {
    serverPrefs = { ...serverPrefs, displayName: savedName }
    drafts = {
      ...drafts,
      displayNameDraft: reconcileDisplayNameDraftAfterSave(
        drafts.displayNameDraft,
        profileSnapshot
      ),
    }
  })

  // Start Accessibility PATCH second
  const prefsSnapshot = { ...drafts.accessibilityDraft }
  const hcSnapshot = drafts.highContrastDraft
  const runPrefsSave = prefsPatch.promise.then((savedFields) => {
    serverPrefs = { ...serverPrefs, ...savedFields }
    storedHighContrast = true
    drafts = {
      ...drafts,
      accessibilityDraft: reconcileAccessibilityDraftAfterSave(
        drafts.accessibilityDraft,
        prefsSnapshot
      ),
      highContrastDraft: reconcileHighContrastDraftAfterSave(
        drafts.highContrastDraft,
        hcSnapshot
      ),
    }
  })

  // While BOTH PATCH requests are in-flight:
  // 1) User continues typing into displayName -> "Iqbal V2"
  // 2) User toggles soundEnabled -> false and turns highContrast back off
  drafts = {
    ...drafts,
    displayNameDraft: "Iqbal V2",
    accessibilityDraft: {
      ...drafts.accessibilityDraft,
      soundEnabled: false,
    },
    highContrastDraft: false,
  }

  // Accessibility PATCH finishes FIRST
  prefsPatch.resolve({ captionSize: "large" })
  await runPrefsSave

  let view = resolveEffectiveSettings({
    serverPrefs,
    storedHighContrast,
    drafts,
  })
  assert.equal(view.prefs.displayName, "Iqbal V2")
  assert.equal(view.prefs.captionSize, "large")
  assert.equal(view.prefs.soundEnabled, false)
  assert.equal(view.highContrast, false)
  assert.deepEqual(drafts.accessibilityDraft, { soundEnabled: false })

  // Profile PATCH finishes SECOND with stale "Iqbal V1"
  profilePatch.resolve("Iqbal V1")
  await runProfileSave

  view = resolveEffectiveSettings({
    serverPrefs,
    storedHighContrast,
    drafts,
  })
  // Newer in-flight typing "Iqbal V2" and soundEnabled: false are preserved
  assert.equal(view.prefs.displayName, "Iqbal V2")
  assert.equal(view.prefs.soundEnabled, false)
  assert.equal(view.highContrast, false)
})

test("resetting accessibility preferences clears old unsaved accessibility edits while keeping unsaved displayName and in-flight toggles", () => {
  let serverPrefs = makeServerPrefs({ captionSize: "large" })
  let drafts = {
    displayNameDraft: "Nama Belum Disimpan",
    accessibilityDraft: { captionSize: "large", avatarSize: "large" },
    highContrastDraft: true,
  }

  const snapshotAtResetStart = { ...drafts.accessibilityDraft }
  const hcSnapshotAtResetStart = drafts.highContrastDraft

  // While reset PATCH is in-flight, user toggles soundEnabled to false
  drafts = {
    ...drafts,
    accessibilityDraft: {
      ...drafts.accessibilityDraft,
      soundEnabled: false,
    },
  }

  // Server applies defaults
  serverPrefs = makeServerPrefs()
  drafts = {
    ...drafts,
    accessibilityDraft: reconcileAccessibilityDraftAfterSave(
      drafts.accessibilityDraft,
      snapshotAtResetStart
    ),
    highContrastDraft: reconcileHighContrastDraftAfterSave(
      drafts.highContrastDraft,
      hcSnapshotAtResetStart
    ),
  }

  const view = resolveEffectiveSettings({
    serverPrefs,
    storedHighContrast: false,
    drafts,
  })
  assert.equal(view.prefs.displayName, "Nama Belum Disimpan")
  assert.equal(view.prefs.captionSize, "normal")
  assert.equal(view.prefs.avatarSize, "normal")
  assert.equal(view.prefs.soundEnabled, false)
  assert.equal(view.highContrast, false)
})
