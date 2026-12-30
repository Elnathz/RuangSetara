/**
 * ACCOUNT SESSION & PROFILE STORE (WBS S2-06)
 *
 * Menyambungkan sesi akun & preferensi aksesibilitas UI ke endpoint S1-13:
 * - POST /api/v1/auth/login
 * - POST /api/v1/auth/signup
 * - POST /api/v1/auth/logout
 * - GET  /api/v1/me
 * - PATCH /api/v1/me
 */

import {
  apiRequest,
  type ApiErrorCode,
  type ApiResult,
} from "../api/client"
import {
  DEFAULT_PREFERENCES,
  saveLocalPreferences,
  type AccessibilityPreferences,
  type AvatarCharacterOption,
  type VisualScaleOption,
} from "./accessibility-preferences"

export type ServerVisualSize = 1 | 2

export interface ServerUserProfile {
  id: string
  email: string | null
  display_name: string
  avatar_path: string | null
  preferred_avatar: AvatarCharacterOption
  avatar_enabled: boolean
  captions_enabled: boolean
  avatar_size: ServerVisualSize
  caption_size: ServerVisualSize
  sound_enabled: boolean
  updated_at: string
}

export interface ServerProfilePatch {
  display_name?: string
  preferred_avatar?: AvatarCharacterOption
  avatar_enabled?: boolean
  captions_enabled?: boolean
  avatar_size?: ServerVisualSize
  caption_size?: ServerVisualSize
  sound_enabled?: boolean
}

export interface LoginResponseData {
  user: {
    id: string
    email: string
    display_name: string
  }
}

export interface SignupResponseData {
  user: {
    id: string
    email: string
    display_name: string
  }
  session_active: boolean
}

export type AccountSessionStatus =
  | "idle"
  | "loading"
  | "authenticated"
  | "unauthenticated"
  | "error"

export interface AccountSessionSnapshot {
  status: AccountSessionStatus
  profile: ServerUserProfile | null
  errorCode: ApiErrorCode | null
  errorMessage: string | null
}

const INITIAL_SNAPSHOT: AccountSessionSnapshot = {
  status: "idle",
  profile: null,
  errorCode: null,
  errorMessage: null,
}

let currentSnapshot: AccountSessionSnapshot = INITIAL_SNAPSHOT
let inFlightRefresh: Promise<AccountSessionSnapshot> | null = null
let sessionEpoch = 0
const listeners = new Set<() => void>()

function emitChange() {
  for (const listener of listeners) {
    listener()
  }
}

function setSnapshot(next: AccountSessionSnapshot) {
  currentSnapshot = next
  emitChange()
}

function advanceSessionEpoch(): number {
  sessionEpoch += 1
  inFlightRefresh = null
  return sessionEpoch
}

export function isLogoutConfirmed(result: ApiResult<void>): boolean {
  return result.ok || result.status === 401 || result.code === "AUTH_REQUIRED"
}

export function visualSizeToServer(size: VisualScaleOption): ServerVisualSize {
  return size === "large" ? 2 : 1
}

export function serverSizeToVisual(size: number | null | undefined): VisualScaleOption {
  return size === 2 ? "large" : "normal"
}

export function serverProfileToPreferences(
  profile: ServerUserProfile
): AccessibilityPreferences {
  return {
    displayName:
      profile.display_name.trim().slice(0, 80) || DEFAULT_PREFERENCES.displayName,
    avatarEnabled: Boolean(profile.avatar_enabled),
    captionsEnabled: Boolean(profile.captions_enabled),
    soundEnabled: Boolean(profile.sound_enabled),
    avatarSize: serverSizeToVisual(profile.avatar_size),
    captionSize: serverSizeToVisual(profile.caption_size),
    preferredAvatar:
      profile.preferred_avatar === "character_2"
        ? "character_2"
        : "character_1",
  }
}

export function preferencesToServerPatch(
  prefs: Partial<AccessibilityPreferences>
): ServerProfilePatch {
  const patch: ServerProfilePatch = {}
  if (prefs.displayName !== undefined) {
    patch.display_name = prefs.displayName.trim().slice(0, 80)
  }
  if (prefs.preferredAvatar !== undefined) {
    patch.preferred_avatar = prefs.preferredAvatar
  }
  if (prefs.avatarEnabled !== undefined) {
    patch.avatar_enabled = prefs.avatarEnabled
  }
  if (prefs.captionsEnabled !== undefined) {
    patch.captions_enabled = prefs.captionsEnabled
  }
  if (prefs.soundEnabled !== undefined) {
    patch.sound_enabled = prefs.soundEnabled
  }
  if (prefs.avatarSize !== undefined) {
    patch.avatar_size = visualSizeToServer(prefs.avatarSize)
  }
  if (prefs.captionSize !== undefined) {
    patch.caption_size = visualSizeToServer(prefs.captionSize)
  }
  return patch
}

export function getAccountSessionSnapshot(): AccountSessionSnapshot {
  return currentSnapshot
}

export function getServerAccountSessionSnapshot(): AccountSessionSnapshot {
  return INITIAL_SNAPSHOT
}

export function subscribeAccountSession(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function applyAuthenticatedProfile(profile: ServerUserProfile): void {
  saveLocalPreferences(serverProfileToPreferences(profile))
  setSnapshot({
    status: "authenticated",
    profile,
    errorCode: null,
    errorMessage: null,
  })
}

export function markSessionUnauthenticated(): void {
  advanceSessionEpoch()
  setSnapshot({
    status: "unauthenticated",
    profile: null,
    errorCode: "AUTH_REQUIRED",
    errorMessage: null,
  })
}

export async function refreshAccountSession(options?: {
  force?: boolean
  fetchImpl?: typeof fetch
}): Promise<AccountSessionSnapshot> {
  if (!options?.force && currentSnapshot.status === "authenticated") {
    return currentSnapshot
  }
  if (!options?.force && inFlightRefresh) {
    return inFlightRefresh
  }

  const requestEpoch = sessionEpoch

  if (currentSnapshot.status === "idle") {
    setSnapshot({
      status: "loading",
      profile: null,
      errorCode: null,
      errorMessage: null,
    })
  }

  const run = (async () => {
    const result = await apiRequest<ServerUserProfile>("/api/v1/me", {
      method: "GET",
      fetchImpl: options?.fetchImpl,
    })

    // Discard stale responses from an earlier session (e.g. after logout or account switch).
    if (requestEpoch !== sessionEpoch) {
      return currentSnapshot
    }

    if (result.ok) {
      applyAuthenticatedProfile(result.data)
      return currentSnapshot
    }

    if (result.status === 401 || result.code === "AUTH_REQUIRED") {
      markSessionUnauthenticated()
      return currentSnapshot
    }

    setSnapshot({
      status: "error",
      profile: currentSnapshot.profile,
      errorCode: result.code,
      errorMessage: result.message,
    })
    return currentSnapshot
  })()

  inFlightRefresh = run
  try {
    return await run
  } finally {
    if (inFlightRefresh === run) {
      inFlightRefresh = null
    }
  }
}

export async function loginWithPassword(
  input: { email: string; password: string },
  fetchImpl?: typeof fetch
): Promise<ApiResult<LoginResponseData>> {
  const result = await apiRequest<LoginResponseData>("/api/v1/auth/login", {
    method: "POST",
    body: {
      email: input.email.trim().toLowerCase(),
      password: input.password,
    },
    fetchImpl,
  })

  if (result.ok) {
    // Advance epoch and drop any previous account profile before hydrating the new session.
    advanceSessionEpoch()
    setSnapshot({
      status: "loading",
      profile: null,
      errorCode: null,
      errorMessage: null,
    })
    await refreshAccountSession({ force: true, fetchImpl })
  }

  return result
}

export async function signupWithPassword(
  input: { name: string; email: string; password: string },
  fetchImpl?: typeof fetch
): Promise<ApiResult<SignupResponseData>> {
  const result = await apiRequest<SignupResponseData>("/api/v1/auth/signup", {
    method: "POST",
    body: {
      name: input.name.trim(),
      email: input.email.trim().toLowerCase(),
      password: input.password,
    },
    fetchImpl,
  })

  if (result.ok && result.data.session_active) {
    advanceSessionEpoch()
    setSnapshot({
      status: "loading",
      profile: null,
      errorCode: null,
      errorMessage: null,
    })
    await refreshAccountSession({ force: true, fetchImpl })
  }

  return result
}

export async function patchMyProfile(
  patch: Partial<AccessibilityPreferences>,
  fetchImpl?: typeof fetch
): Promise<ApiResult<ServerUserProfile>> {
  const requestEpoch = sessionEpoch
  const payload = preferencesToServerPatch(patch)
  const result = await apiRequest<ServerUserProfile>("/api/v1/me", {
    method: "PATCH",
    body: payload,
    fetchImpl,
  })

  // Never let a stale PATCH response overwrite state or localStorage after logout/account switch.
  if (requestEpoch !== sessionEpoch) {
    return {
      ok: false,
      status: 409,
      code: "SESSION_CHANGED",
      message: "Sesi akun telah berubah sebelum pembaruan profil selesai.",
      retryable: false,
      requestId: result.requestId,
    }
  }

  if (result.ok) {
    applyAuthenticatedProfile(result.data)
  } else if (result.status === 401 || result.code === "AUTH_REQUIRED") {
    markSessionUnauthenticated()
  }

  return result
}

export async function logoutAccount(
  fetchImpl?: typeof fetch
): Promise<ApiResult<void>> {
  const result = await apiRequest<void>("/api/v1/auth/logout", {
    method: "POST",
    fetchImpl,
  })

  if (isLogoutConfirmed(result)) {
    markSessionUnauthenticated()
    if (typeof window !== "undefined") {
      try {
        for (let i = window.sessionStorage.length - 1; i >= 0; i -= 1) {
          const key = window.sessionStorage.key(i)
          if (key && key.startsWith("ruangsetara.join_ticket.")) {
            window.sessionStorage.removeItem(key)
          }
        }
      } catch {
        // ignore storage errors
      }
    }
  }

  return result
}

export function resetAccountSessionForTests(): void {
  currentSnapshot = INITIAL_SNAPSHOT
  inFlightRefresh = null
  sessionEpoch = 0
  listeners.clear()
}
