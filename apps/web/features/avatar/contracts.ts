import type { AvatarCharacterOption } from "@/features/auth/accessibility-preferences"
import type { StatusTone } from "@/components/ui"

export const SUPPORTED_RIG_VERSION = "rs-humanoid-v1" as const

export interface AvatarAssetSpec {
  id: AvatarCharacterOption
  label: string
  shortLabel: string
  filename: string
  url: string
  rigVersion: typeof SUPPORTED_RIG_VERSION
  license: string
  description: string
}

export const AVATAR_CATALOG: Record<AvatarCharacterOption, AvatarAssetSpec> = {
  character_1: {
    id: "character_1",
    label: "Karakter 1 (Pria)",
    shortLabel: "Pria",
    filename: "bisindo-male.vrm",
    url: "/avatars/bisindo-male.vrm",
    rigVersion: SUPPORTED_RIG_VERSION,
    license: "VRM Public License 1.0 (MakeHuman CC0)",
    description: "Kandidat avatar pria VRM 1.0 dengan 54 slot tulang humanoid.",
  },
  character_2: {
    id: "character_2",
    label: "Karakter 2 (Wanita)",
    shortLabel: "Wanita",
    filename: "bisindo-female.vrm",
    url: "/avatars/bisindo-female.vrm",
    rigVersion: SUPPORTED_RIG_VERSION,
    license: "VRM Public License 1.0 (MakeHuman CC0)",
    description: "Kandidat avatar wanita VRM 1.0 dengan hierarki slot humanoid yang sama.",
  },
}

export type AvatarEngineState =
  | "idle"
  | "loading"
  | "ready"
  | "playing"
  | "fallback_no_webgl"
  | "fallback_context_lost"
  | "fallback_load_error"
  | "fallback_clip_mismatch"

export type AvatarTranslationStatus =
  | "idle"
  | "listening"
  | "translating"
  | "signing"
  | "text_only"
  | "disrupted"

export const AVATAR_STATUS_META: Record<
  AvatarTranslationStatus,
  { label: string; tone: StatusTone; helper: string }
> = {
  idle: {
    label: "Menunggu ucapan",
    tone: "waiting",
    helper: "Avatar berada pada posisi netral sambil menunggu ucapan pembicara.",
  },
  listening: {
    label: "Mendengarkan",
    tone: "processing",
    helper: "Suara pembicara sedang ditangkap untuk diterjemahkan.",
  },
  translating: {
    label: "Menyusun isyarat",
    tone: "processing",
    helper: "Sistem sedang memeriksa padanan isyarat BISINDO yang lolos tinjauan.",
  },
  signing: {
    label: "Menampilkan isyarat",
    tone: "ready",
    helper: "Gerakan avatar sedang diputar bersama subtitle bahasa Indonesia.",
  },
  text_only: {
    label: "Teks ditampilkan",
    tone: "warning",
    helper: "Subtitle tetap tampil. Avatar kembali ke posisi netral saat padanan belum tersedia.",
  },
  disrupted: {
    label: "Terjemahan terganggu",
    tone: "error",
    helper: "Visual 3D atau layanan penerjemahan terkendala. Subtitle tetap dapat dibaca.",
  },
}

export function resolveEffectiveAvatarStatus(params: {
  isFallback: boolean
  avatarEnabled: boolean
  translationStatus: AvatarTranslationStatus
}): AvatarTranslationStatus {
  if (params.isFallback || params.translationStatus === "disrupted") {
    return "disrupted"
  }
  if (!params.avatarEnabled) {
    return "text_only"
  }
  return params.translationStatus
}

export interface CanonicalBoneTrack {
  bone: string
  t_ms: number[]
  q_xyzw: [number, number, number, number][]
}

export interface CanonicalExpressionTrack {
  expression: string
  t_ms: number[]
  values: number[]
}

export interface CanonicalClipData {
  clip_id: string
  rig_version: string
  duration_ms: number
  fps_source?: number
  tracks: CanonicalBoneTrack[]
  expression_tracks?: CanonicalExpressionTrack[]
  review_status?: "approved" | "pending" | "diagnostic" | string
  label?: string
}

export type ClipValidationResult =
  | { ok: true; clip: CanonicalClipData }
  | {
      ok: false
      reason: "invalid_schema" | "rig_mismatch"
      message: string
    }

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value)
}

export function validateCanonicalClip(input: unknown): ClipValidationResult {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    return {
      ok: false,
      reason: "invalid_schema",
      message: "Format klip animasi harus berupa objek JSON yang valid.",
    }
  }

  const raw = input as Record<string, unknown>

  if (typeof raw.clip_id !== "string" || raw.clip_id.trim().length === 0) {
    return {
      ok: false,
      reason: "invalid_schema",
      message: "Field clip_id wajib diisi dengan teks yang tidak kosong.",
    }
  }

  if (typeof raw.rig_version !== "string" || raw.rig_version.trim().length === 0) {
    return {
      ok: false,
      reason: "invalid_schema",
      message: "Field rig_version wajib dicantumkan untuk memeriksa kompatibilitas rig.",
    }
  }

  if (raw.rig_version !== SUPPORTED_RIG_VERSION) {
    return {
      ok: false,
      reason: "rig_mismatch",
      message: `Versi rig klip (${raw.rig_version}) tidak cocok dengan rig pemutar (${SUPPORTED_RIG_VERSION}). Avatar kembali ke posisi netral.`,
    }
  }

  if (!isFiniteNumber(raw.duration_ms) || raw.duration_ms <= 0 || raw.duration_ms > 600_000) {
    return {
      ok: false,
      reason: "invalid_schema",
      message: "Field duration_ms harus berupa angka positif (dalam milidetik).",
    }
  }

  if (!Array.isArray(raw.tracks)) {
    return {
      ok: false,
      reason: "invalid_schema",
      message: "Field tracks harus berupa daftar jalur tulang animasi.",
    }
  }

  const validatedTracks: CanonicalBoneTrack[] = []
  for (const item of raw.tracks) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return {
        ok: false,
        reason: "invalid_schema",
        message: "Setiap entri pada tracks harus berupa objek tulang.",
      }
    }
    const track = item as Record<string, unknown>
    if (typeof track.bone !== "string" || track.bone.trim().length === 0) {
      return {
        ok: false,
        reason: "invalid_schema",
        message: "Setiap track tulang harus memiliki nama bone yang valid.",
      }
    }
    if (!Array.isArray(track.t_ms) || !Array.isArray(track.q_xyzw)) {
      return {
        ok: false,
        reason: "invalid_schema",
        message: `Track tulang "${track.bone}" harus memuat array t_ms dan q_xyzw.`,
      }
    }
    if (track.t_ms.length === 0 || track.t_ms.length !== track.q_xyzw.length) {
      return {
        ok: false,
        reason: "invalid_schema",
        message: `Jumlah keyframe t_ms dan q_xyzw pada "${track.bone}" tidak sama atau kosong.`,
      }
    }

    const times: number[] = []
    const quats: [number, number, number, number][] = []
    let prevTime = -1

    for (let index = 0; index < track.t_ms.length; index += 1) {
      const t = track.t_ms[index]
      const q = track.q_xyzw[index]
      if (!isFiniteNumber(t) || t < 0 || t < prevTime) {
        return {
          ok: false,
          reason: "invalid_schema",
          message: `Timestamp t_ms pada "${track.bone}" harus terurut dan tidak negatif.`,
        }
      }
      if (
        !Array.isArray(q) ||
        q.length !== 4 ||
        !q.every((component) => isFiniteNumber(component))
      ) {
        return {
          ok: false,
          reason: "invalid_schema",
          message: `Quaternion q_xyzw pada "${track.bone}" harus berisi 4 angka finite.`,
        }
      }
      const norm = Math.hypot(q[0], q[1], q[2], q[3])
      if (norm < 1e-6) {
        return {
          ok: false,
          reason: "invalid_schema",
          message: `Quaternion pada "${track.bone}" bernilai nol.`,
        }
      }
      prevTime = t
      times.push(t)
      quats.push([q[0] / norm, q[1] / norm, q[2] / norm, q[3] / norm])
    }

    validatedTracks.push({
      bone: track.bone,
      t_ms: times,
      q_xyzw: quats,
    })
  }

  const validatedExpressions: CanonicalExpressionTrack[] = []
  if (raw.expression_tracks !== undefined) {
    if (!Array.isArray(raw.expression_tracks)) {
      return {
        ok: false,
        reason: "invalid_schema",
        message: "Field expression_tracks harus berupa array.",
      }
    }
    for (const item of raw.expression_tracks) {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        return {
          ok: false,
          reason: "invalid_schema",
          message: "Entri expression_tracks tidak valid.",
        }
      }
      const expr = item as Record<string, unknown>
      if (
        typeof expr.expression !== "string" ||
        !Array.isArray(expr.t_ms) ||
        !Array.isArray(expr.values) ||
        expr.t_ms.length === 0 ||
        expr.t_ms.length !== expr.values.length
      ) {
        return {
          ok: false,
          reason: "invalid_schema",
          message: "Setiap expression_tracks wajib memiliki expression, t_ms, dan values dengan panjang sama.",
        }
      }
      const times: number[] = []
      const values: number[] = []
      let prevTime = -1
      for (let i = 0; i < expr.t_ms.length; i += 1) {
        const t = expr.t_ms[i]
        const v = expr.values[i]
        if (!isFiniteNumber(t) || t < 0 || t < prevTime || !isFiniteNumber(v)) {
          return {
            ok: false,
            reason: "invalid_schema",
            message: `Data keyframe ekspresi "${expr.expression}" tidak valid.`,
          }
        }
        prevTime = t
        times.push(t)
        values.push(Math.min(1, Math.max(0, v)))
      }
      validatedExpressions.push({
        expression: expr.expression,
        t_ms: times,
        values,
      })
    }
  }

  return {
    ok: true,
    clip: {
      clip_id: raw.clip_id.trim(),
      rig_version: raw.rig_version,
      duration_ms: raw.duration_ms,
      fps_source: isFiniteNumber(raw.fps_source) ? raw.fps_source : undefined,
      tracks: validatedTracks,
      expression_tracks: validatedExpressions,
      review_status:
        typeof raw.review_status === "string" ? raw.review_status : undefined,
      label: typeof raw.label === "string" ? raw.label : undefined,
    },
  }
}

export interface AvatarRigDiagnostics {
  avatarId: AvatarCharacterOption
  vrmMetaVersion: string
  humanoidBoneCount: number
  availableExpressions: string[]
  hasRequiredHandBones: boolean
  signingBoundsInFrame: boolean
}
