import assert from "node:assert/strict"
import test from "node:test"

import {
  DEFAULT_PREFERENCES,
  getHighContrastSnapshot,
  getPreferencesSnapshot,
  saveHighContrastPreference,
  saveLocalPreferences,
} from "../features/auth/accessibility-preferences.ts"

function installBrowserEnv() {
  const prevWindow = globalThis.window
  const prevDocument = globalThis.document
  const store = new Map()
  const listeners = new Map()
  const dataset = {}

  const fakeWindow = {
    localStorage: {
      getItem: (key) => (store.has(key) ? store.get(key) : null),
      setItem: (key, value) => store.set(key, String(value)),
      removeItem: (key) => store.delete(key),
      clear: () => store.clear(),
    },
    addEventListener: (name, fn) => {
      const set = listeners.get(name) ?? new Set()
      set.add(fn)
      listeners.set(name, set)
    },
    removeEventListener: (name, fn) => {
      listeners.get(name)?.delete(fn)
    },
    dispatchEvent: (event) => {
      for (const fn of listeners.get(event.type) ?? []) {
        fn(event)
      }
      return true
    },
  }

  globalThis.window = fakeWindow
  globalThis.document = {
    documentElement: { dataset },
  }

  return () => {
    globalThis.window = prevWindow
    globalThis.document = prevDocument
  }
}

test("accessibility preferences persist soundEnabled, captionSize, avatarSize, and preferredAvatar cleanly", () => {
  const restore = installBrowserEnv()
  try {
    assert.equal(getPreferencesSnapshot().soundEnabled, true)

    const ok = saveLocalPreferences({
      ...DEFAULT_PREFERENCES,
      soundEnabled: false,
      captionSize: "large",
      avatarSize: "large",
      preferredAvatar: "character_2",
      captionsEnabled: true,
      avatarEnabled: false,
    })
    assert.equal(ok, true)

    const loaded = getPreferencesSnapshot()
    assert.equal(loaded.soundEnabled, false)
    assert.equal(loaded.captionSize, "large")
    assert.equal(loaded.avatarSize, "large")
    assert.equal(loaded.preferredAvatar, "character_2")
    assert.equal(loaded.captionsEnabled, true)
    assert.equal(loaded.avatarEnabled, false)
  } finally {
    restore()
  }
})

test("saveHighContrastPreference updates localStorage snapshot and document.documentElement.dataset.highContrast", () => {
  const restore = installBrowserEnv()
  try {
    assert.equal(getHighContrastSnapshot(), false)

    assert.equal(saveHighContrastPreference(true), true)
    assert.equal(getHighContrastSnapshot(), true)
    assert.equal(globalThis.document.documentElement.dataset.highContrast, "true")

    assert.equal(saveHighContrastPreference(false), true)
    assert.equal(getHighContrastSnapshot(), false)
    assert.equal(globalThis.document.documentElement.dataset.highContrast, "false")
  } finally {
    restore()
  }
})
