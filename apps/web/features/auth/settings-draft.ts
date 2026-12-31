import type { AccessibilityPreferences } from "@/features/auth/accessibility-preferences"

export type AccessibilitySettingsFields = Omit<
  AccessibilityPreferences,
  "displayName"
>

export type AccessibilityDraft = Partial<AccessibilitySettingsFields>

const ACCESSIBILITY_FIELD_KEYS: readonly (keyof AccessibilitySettingsFields)[] = [
  "avatarEnabled",
  "captionsEnabled",
  "soundEnabled",
  "avatarSize",
  "captionSize",
  "preferredAvatar",
]

export interface SettingsDraftState {
  displayNameDraft: string | null
  accessibilityDraft: AccessibilityDraft
  highContrastDraft: boolean | null
}

export function createEmptySettingsDraftState(): SettingsDraftState {
  return {
    displayNameDraft: null,
    accessibilityDraft: {},
    highContrastDraft: null,
  }
}

export function resolveEffectiveSettings(params: {
  serverPrefs: AccessibilityPreferences
  storedHighContrast: boolean
  drafts: SettingsDraftState
}): {
  prefs: AccessibilityPreferences
  highContrast: boolean
} {
  const { serverPrefs, storedHighContrast, drafts } = params
  return {
    prefs: {
      ...serverPrefs,
      ...drafts.accessibilityDraft,
      displayName: drafts.displayNameDraft ?? serverPrefs.displayName,
    },
    highContrast: drafts.highContrastDraft ?? storedHighContrast,
  }
}

/**
 * Clears the profile displayName draft only if it was not edited again
 * while the profile PATCH request was in-flight.
 */
export function reconcileDisplayNameDraftAfterSave(
  currentDraft: string | null,
  snapshotAtStart: string | null
): string | null {
  if (currentDraft === snapshotAtStart) {
    return null
  }
  return currentDraft
}

/**
 * Clears only accessibility fields that remained unchanged since the PATCH
 * (save or reset) started, preserving any fields modified while in-flight
 * and never touching displayNameDraft.
 */
export function reconcileAccessibilityDraftAfterSave(
  currentDraft: AccessibilityDraft,
  snapshotAtStart: AccessibilityDraft
): AccessibilityDraft {
  const remaining: AccessibilityDraft = {}
  for (const key of ACCESSIBILITY_FIELD_KEYS) {
    if (!(key in currentDraft)) continue
    const currentValue = currentDraft[key]
    if (key in snapshotAtStart && snapshotAtStart[key] === currentValue) {
      continue
    }
    ;(remaining as Record<string, unknown>)[key] = currentValue
  }
  return remaining
}

export function reconcileHighContrastDraftAfterSave(
  currentDraft: boolean | null,
  snapshotAtStart: boolean | null
): boolean | null {
  if (currentDraft === snapshotAtStart) {
    return null
  }
  return currentDraft
}
