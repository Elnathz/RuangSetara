export type AvatarCharacterOption = "character_1" | "character_2"
export type VisualScaleOption = "normal" | "large"

export interface AccessibilityPreferences {
  displayName: string
  avatarEnabled: boolean
  captionsEnabled: boolean
  soundEnabled: boolean
  avatarSize: VisualScaleOption
  captionSize: VisualScaleOption
  preferredAvatar: AvatarCharacterOption
}

export const DEFAULT_PREFERENCES: AccessibilityPreferences = {
  displayName: "Pengguna Contoh",
  avatarEnabled: true,
  captionsEnabled: true,
  soundEnabled: true,
  avatarSize: "normal",
  captionSize: "normal",
  preferredAvatar: "character_1",
}

const STORAGE_KEY = "ruangsetara.s1_15.accessibility_prefs.v1"
const UPDATE_EVENT = "ruangsetara:accessibility-prefs-updated"
const HIGH_CONTRAST_STORAGE_KEY = "ruangsetara.accessibility.high_contrast.v1"
const HIGH_CONTRAST_UPDATE_EVENT = "ruangsetara:high-contrast-updated"

let cachedRaw: string | null = null
let cachedValue: AccessibilityPreferences = DEFAULT_PREFERENCES
let cachedHighContrastRaw: string | null = null
let cachedHighContrastValue = false

function parsePreferences(raw: string | null): AccessibilityPreferences {
  if (!raw) return DEFAULT_PREFERENCES
  try {
    const parsed = JSON.parse(raw) as Partial<AccessibilityPreferences>
    return {
      displayName:
        typeof parsed.displayName === "string" && parsed.displayName.trim().length > 0
          ? parsed.displayName.slice(0, 80)
          : DEFAULT_PREFERENCES.displayName,
      avatarEnabled:
        typeof parsed.avatarEnabled === "boolean"
          ? parsed.avatarEnabled
          : DEFAULT_PREFERENCES.avatarEnabled,
      captionsEnabled:
        typeof parsed.captionsEnabled === "boolean"
          ? parsed.captionsEnabled
          : DEFAULT_PREFERENCES.captionsEnabled,
      soundEnabled:
        typeof parsed.soundEnabled === "boolean"
          ? parsed.soundEnabled
          : DEFAULT_PREFERENCES.soundEnabled,
      avatarSize:
        parsed.avatarSize === "large" ? "large" : DEFAULT_PREFERENCES.avatarSize,
      captionSize:
        parsed.captionSize === "large" ? "large" : DEFAULT_PREFERENCES.captionSize,
      preferredAvatar:
        parsed.preferredAvatar === "character_2"
          ? "character_2"
          : DEFAULT_PREFERENCES.preferredAvatar,
    }
  } catch {
    return DEFAULT_PREFERENCES
  }
}

export function getPreferencesSnapshot(): AccessibilityPreferences {
  if (typeof window === "undefined") {
    return DEFAULT_PREFERENCES
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw !== cachedRaw) {
      cachedRaw = raw
      cachedValue = parsePreferences(raw)
    }
    return cachedValue
  } catch {
    return DEFAULT_PREFERENCES
  }
}

export function getServerPreferencesSnapshot(): AccessibilityPreferences {
  return DEFAULT_PREFERENCES
}

export function subscribePreferences(listener: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {}
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === STORAGE_KEY) {
      listener()
    }
  }
  window.addEventListener("storage", onStorage)
  window.addEventListener(UPDATE_EVENT, listener)
  return () => {
    window.removeEventListener("storage", onStorage)
    window.removeEventListener(UPDATE_EVENT, listener)
  }
}

export function saveLocalPreferences(prefs: AccessibilityPreferences): boolean {
  if (typeof window === "undefined") return false
  try {
    const raw = JSON.stringify(prefs)
    window.localStorage.setItem(STORAGE_KEY, raw)
    cachedRaw = raw
    cachedValue = prefs
    window.dispatchEvent(new Event(UPDATE_EVENT))
    return true
  } catch {
    return false
  }
}

export function getHighContrastSnapshot(): boolean {
  if (typeof window === "undefined") return false
  try {
    const raw = window.localStorage.getItem(HIGH_CONTRAST_STORAGE_KEY)
    if (raw !== cachedHighContrastRaw) {
      cachedHighContrastRaw = raw
      cachedHighContrastValue = raw === "1"
    }
    return cachedHighContrastValue
  } catch {
    return false
  }
}

export function getServerHighContrastSnapshot(): boolean {
  return false
}

export function subscribeHighContrast(listener: () => void): () => void {
  if (typeof window === "undefined") {
    return () => {}
  }
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === HIGH_CONTRAST_STORAGE_KEY) {
      listener()
    }
  }
  window.addEventListener("storage", onStorage)
  window.addEventListener(HIGH_CONTRAST_UPDATE_EVENT, listener)
  return () => {
    window.removeEventListener("storage", onStorage)
    window.removeEventListener(HIGH_CONTRAST_UPDATE_EVENT, listener)
  }
}

export function saveHighContrastPreference(enabled: boolean): boolean {
  if (typeof window === "undefined") return false
  try {
    const raw = enabled ? "1" : "0"
    window.localStorage.setItem(HIGH_CONTRAST_STORAGE_KEY, raw)
    cachedHighContrastRaw = raw
    cachedHighContrastValue = enabled
    if (typeof document !== "undefined") {
      document.documentElement.dataset.highContrast = enabled ? "true" : "false"
    }
    window.dispatchEvent(new Event(HIGH_CONTRAST_UPDATE_EVENT))
    return true
  } catch {
    return false
  }
}
