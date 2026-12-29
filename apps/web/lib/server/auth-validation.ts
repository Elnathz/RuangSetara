export type PreferredAvatar = "character_1" | "character_2"
export type VisualScaleSize = 1 | 2

export interface SignupInput {
  name: string
  email: string
  password: string
}

export interface LoginInput {
  email: string
  password: string
}

export interface ProfilePatchInput {
  display_name?: string
  preferred_avatar?: PreferredAvatar
  avatar_enabled?: boolean
  captions_enabled?: boolean
  avatar_size?: VisualScaleSize
  caption_size?: VisualScaleSize
  sound_enabled?: boolean
}

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; message: string }

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const ALLOWED_AVATARS = new Set<PreferredAvatar>(["character_1", "character_2"])
const ALLOWED_PROFILE_PATCH_KEYS = new Set([
  "display_name",
  "preferred_avatar",
  "avatar_enabled",
  "captions_enabled",
  "avatar_size",
  "caption_size",
  "sound_enabled",
])

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

export function validateSignupInput(raw: unknown): ValidationResult<SignupInput> {
  if (!isPlainObject(raw)) {
    return { ok: false, message: "Format permintaan pendaftaran tidak valid." }
  }

  const rawName = typeof raw.name === "string" ? raw.name.trim() : ""
  if (rawName.length < 1 || rawName.length > 80) {
    return {
      ok: false,
      message: "Nama tampilan wajib diisi (1 hingga 80 karakter).",
    }
  }

  const rawEmail = typeof raw.email === "string" ? raw.email.trim().toLowerCase() : ""
  if (!rawEmail || rawEmail.length > 254 || !EMAIL_PATTERN.test(rawEmail)) {
    return { ok: false, message: "Format alamat email belum sesuai." }
  }

  const rawPassword = typeof raw.password === "string" ? raw.password : ""
  if (rawPassword.length < 8 || rawPassword.length > 128) {
    return {
      ok: false,
      message: "Kata sandi minimal 8 karakter dan maksimal 128 karakter.",
    }
  }

  return {
    ok: true,
    data: {
      name: rawName,
      email: rawEmail,
      password: rawPassword,
    },
  }
}

export function validateLoginInput(raw: unknown): ValidationResult<LoginInput> {
  if (!isPlainObject(raw)) {
    return { ok: false, message: "Format permintaan masuk tidak valid." }
  }

  const rawEmail = typeof raw.email === "string" ? raw.email.trim().toLowerCase() : ""
  if (!rawEmail || rawEmail.length > 254 || !EMAIL_PATTERN.test(rawEmail)) {
    return { ok: false, message: "Format alamat email belum sesuai." }
  }

  const rawPassword = typeof raw.password === "string" ? raw.password : ""
  if (rawPassword.length < 1 || rawPassword.length > 128) {
    return { ok: false, message: "Kata sandi wajib diisi." }
  }

  return {
    ok: true,
    data: {
      email: rawEmail,
      password: rawPassword,
    },
  }
}

export function validateProfilePatchInput(
  raw: unknown
): ValidationResult<ProfilePatchInput> {
  if (!isPlainObject(raw)) {
    return { ok: false, message: "Format pembaruan profil tidak valid." }
  }

  const keys = Object.keys(raw)
  if (keys.length === 0) {
    return { ok: false, message: "Tidak ada perubahan profil yang dikirim." }
  }

  for (const key of keys) {
    if (!ALLOWED_PROFILE_PATCH_KEYS.has(key)) {
      return {
        ok: false,
        message: `Field '${key}' tidak diizinkan untuk diubah melalui endpoint ini.`,
      }
    }
  }

  const patch: ProfilePatchInput = {}

  if ("display_name" in raw) {
    if (typeof raw.display_name !== "string") {
      return { ok: false, message: "Nama tampilan harus berupa teks." }
    }
    const trimmed = raw.display_name.trim()
    if (trimmed.length < 1 || trimmed.length > 80) {
      return {
        ok: false,
        message: "Nama tampilan wajib 1 hingga 80 karakter.",
      }
    }
    patch.display_name = trimmed
  }

  if ("preferred_avatar" in raw) {
    if (
      typeof raw.preferred_avatar !== "string" ||
      !ALLOWED_AVATARS.has(raw.preferred_avatar as PreferredAvatar)
    ) {
      return {
        ok: false,
        message: "Pilihan karakter avatar tidak valid.",
      }
    }
    patch.preferred_avatar = raw.preferred_avatar as PreferredAvatar
  }

  for (const boolKey of [
    "avatar_enabled",
    "captions_enabled",
    "sound_enabled",
  ] as const) {
    if (boolKey in raw) {
      if (typeof raw[boolKey] !== "boolean") {
        return { ok: false, message: `Field '${boolKey}' harus berupa boolean.` }
      }
      patch[boolKey] = raw[boolKey]
    }
  }

  for (const sizeKey of ["avatar_size", "caption_size"] as const) {
    if (sizeKey in raw) {
      if (raw[sizeKey] !== 1 && raw[sizeKey] !== 2) {
        return {
          ok: false,
          message: `Field '${sizeKey}' harus bernilai 1 (normal) atau 2 (besar).`,
        }
      }
      patch[sizeKey] = raw[sizeKey]
    }
  }

  return { ok: true, data: patch }
}
