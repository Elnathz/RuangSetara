/**
 * STUDIO FRONTEND CONTRACTS & HELPERS (WBS S2-08 / S2-13)
 *
 * Selaras dengan packages/contracts/studio-v1.md (PR #15), API S2-05 (PR #16),
 * dan manifest S2-10 (PR #20).
 */

import type { LearningContextId } from "@/features/live/contracts"

export const STUDIO_MAX_UPLOAD_BYTES = 150_000_000
export const STUDIO_MAX_DURATION_SECONDS = 600
export const STUDIO_ALLOWED_EXTENSIONS = ["mp4", "mp3", "wav"] as const
export const STUDIO_SUPPORTED_RIG_VERSION = "rs-humanoid-v1"

export type StudioMediaFormat = "MP4" | "MP3" | "WAV"

export type StudioAssetStatus =
  | "uploading"
  | "queued"
  | "processing"
  | "ready"
  | "failed"
  | "deleting"

export type StudioJobStatus =
  | "queued"
  | "running"
  | "paused"
  | "ready"
  | "failed"
  | "cancelled"

export type StudioJobStage =
  | "validating"
  | "extracting_audio"
  | "stt"
  | "translating"
  | "saving_manifest"

export type StudioSegmentMode =
  | "supported"
  | "partial"
  | "text_only"
  | "unrecognized"

export type StudioErrorCode =
  | "NO_SPEECH"
  | "UNSUPPORTED_MEDIA"
  | "DURATION_LIMIT"
  | "UPLOAD_TOO_LARGE"
  | "PROVIDER_UNAVAILABLE"
  | "WORKER_RESTART"

export const RETRYABLE_STUDIO_ERROR_CODES = new Set<string>([
  "PROVIDER_UNAVAILABLE",
  "WORKER_RESTART",
])

export interface StudioJobSummary {
  job_id: string
  status: StudioJobStatus
  stage: StudioJobStage | null
  progress: number | null
  error_code: StudioErrorCode | null
}

export interface StudioAnimationCue {
  clip_id: string
  t_start_ms: number
  t_end_ms: number
  transition_ms: number
}

export interface StudioManifestSegment {
  segment_id: string
  start_ms: number
  end_ms: number
  text_id: string
  mode: StudioSegmentMode
  cues: StudioAnimationCue[]
}

export interface StudioManifest {
  schema_version: 1
  asset_id: string
  context_id: LearningContextId
  result_version: number
  engine_version: string
  glossary_version: string
  library_version: string
  rig_version: string
  duration_ms: number
  segments: StudioManifestSegment[]
}

export interface StudioPreviewAsset {
  id: string
  title: string
  topic: string
  description: string
  contextId: LearningContextId
  format: StudioMediaFormat
  mediaKind: "VIDEO" | "AUDIO"
  durationSec: number
  sizeBytes: number
  createdLabel: string
  status: StudioAssetStatus
  sourceVerified: boolean
  queuePosition: number | null
  errorMessage: string | null
  job: StudioJobSummary | null
  localMediaUrl?: string
}

export const STUDIO_STAGE_ORDER: readonly StudioJobStage[] = [
  "validating",
  "extracting_audio",
  "stt",
  "translating",
  "saving_manifest",
]

export const STUDIO_STAGE_LABELS: Record<StudioJobStage, string> = {
  validating: "Memeriksa sumber",
  extracting_audio: "Mengambil audio",
  stt: "Mengenali ucapan",
  translating: "Menyusun isyarat",
  saving_manifest: "Menyimpan hasil",
}

export const STUDIO_STATUS_META: Record<
  StudioAssetStatus,
  {
    label: string
    badgeClass: string
    thumbBgClass: string
  }
> = {
  uploading: {
    label: "Mengunggah",
    badgeClass: "bg-[#dbeafe] text-[#1d4ed8]",
    thumbBgClass: "bg-[#f4f1f8]",
  },
  queued: {
    label: "Menunggu",
    badgeClass: "bg-[#fef3c7] text-[#92400e]",
    thumbBgClass: "bg-[#fdf4ff]",
  },
  processing: {
    label: "Sedang diproses",
    badgeClass: "bg-[#dbeafe] text-[#1d4ed8]",
    thumbBgClass: "bg-[#fdfb95]",
  },
  ready: {
    label: "Siap diputar",
    badgeClass: "bg-[#dcfce7] text-[#15803d]",
    thumbBgClass: "bg-[#f8dcff]",
  },
  failed: {
    label: "Gagal",
    badgeClass: "bg-[#fee2e2] text-[#b91c1c]",
    thumbBgClass: "bg-[#fee2e2]",
  },
  deleting: {
    label: "Menghapus",
    badgeClass: "bg-[#f4f1f8] text-[#52525b]",
    thumbBgClass: "bg-[#f4f1f8]",
  },
}

export const STUDIO_SEGMENT_MODE_META: Record<
  StudioSegmentMode,
  {
    label: string
    badgeClass: string
    helper: string
  }
> = {
  supported: {
    label: "Visual tersedia",
    badgeClass: "bg-[#dcfce7] text-[#15803d]",
    helper: "Padanan isyarat BISINDO tersedia untuk segmen ini.",
  },
  partial: {
    label: "Sebagian tersedia",
    badgeClass: "bg-[#dbeafe] text-[#1d4ed8]",
    helper: "Sebagian kata memiliki padanan isyarat; kata lainnya ditampilkan lewat subtitle.",
  },
  text_only: {
    label: "Teks ditampilkan",
    badgeClass: "bg-[#fef3c7] text-[#92400e]",
    helper: "Padanan isyarat belum tersedia. Subtitle tetap tampil dan avatar berada pada posisi netral.",
  },
  unrecognized: {
    label: "Terjemahan terganggu",
    badgeClass: "bg-[#fee2e2] text-[#b91c1c]",
    helper: "Ucapan pada potongan ini tidak dapat dikenali oleh sistem.",
  },
}

/**
 * Aturan fail-closed can_retry sesuai packages/contracts/studio-v1.md:
 * hanya bernilai true jika aset gagal karena penyebab sementara, sumber terverifikasi,
 * dan tidak ada pekerjaan aktif lain di akun yang sama.
 */
export function computeStudioCanRetry(params: {
  status: StudioAssetStatus
  sourceVerified: boolean
  errorCode: StudioErrorCode | null
  hasOtherActiveJob: boolean
}): boolean {
  if (params.status !== "failed") return false
  if (!params.sourceVerified) return false
  if (!params.errorCode) return false
  if (!RETRYABLE_STUDIO_ERROR_CODES.has(params.errorCode)) return false
  if (params.hasOtherActiveJob) return false
  return true
}

export function isActiveStudioStatus(status: StudioAssetStatus): boolean {
  return (
    status === "uploading" || status === "queued" || status === "processing"
  )
}

export type StudioFileValidationResult =
  | {
      ok: true
      format: StudioMediaFormat
      mediaKind: "VIDEO" | "AUDIO"
    }
  | {
      ok: false
      code: StudioErrorCode
      title: string
      description: string
    }

export function validateStudioUploadFile(input: {
  name: string
  sizeBytes: number
  durationSec?: number | null
}): StudioFileValidationResult {
  const ext = input.name.split(".").pop()?.toLowerCase() ?? ""
  if (
    !STUDIO_ALLOWED_EXTENSIONS.includes(
      ext as (typeof STUDIO_ALLOWED_EXTENSIONS)[number]
    )
  ) {
    return {
      ok: false,
      code: "UNSUPPORTED_MEDIA",
      title: "Format file tidak didukung",
      description: `File "${input.name}" bukan MP4, MP3, atau WAV. Pilih video atau audio berbahasa Indonesia dengan format yang didukung.`,
    }
  }

  if (!Number.isFinite(input.sizeBytes) || input.sizeBytes <= 0) {
    return {
      ok: false,
      code: "UNSUPPORTED_MEDIA",
      title: "File kosong atau tidak dapat dibaca",
      description: "Pilih file media yang utuh dan tidak kosong.",
    }
  }

  if (input.sizeBytes > STUDIO_MAX_UPLOAD_BYTES) {
    const sizeMb = (input.sizeBytes / 1_000_000).toFixed(1)
    return {
      ok: false,
      code: "UPLOAD_TOO_LARGE",
      title: "Ukuran file melebihi batas 150 MB",
      description: `Ukuran file terpilih ${sizeMb} MB. Perkecil atau potong materi hingga maksimal 150 MB sebelum diproses.`,
    }
  }

  if (
    typeof input.durationSec === "number" &&
    Number.isFinite(input.durationSec) &&
    input.durationSec > STUDIO_MAX_DURATION_SECONDS
  ) {
    const mins = Math.floor(input.durationSec / 60)
    const secs = Math.round(input.durationSec % 60)
    return {
      ok: false,
      code: "DURATION_LIMIT",
      title: "Durasi file melebihi batas 10 menit",
      description: `Durasi file terdeteksi ${mins} menit ${secs} detik. Batas Studio P0 adalah 10 menit per file.`,
    }
  }

  const format = ext.toUpperCase() as StudioMediaFormat
  return {
    ok: true,
    format,
    mediaKind: format === "MP4" ? "VIDEO" : "AUDIO",
  }
}

export function formatDurationClock(totalMs: number): string {
  const safeSec = Math.max(0, Math.floor(totalMs / 1000))
  const mins = Math.floor(safeSec / 60)
  const secs = safeSec % 60
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
}

export function formatDurationHuman(totalSec: number): string {
  const safe = Math.max(0, Math.round(totalSec))
  const mins = Math.floor(safe / 60)
  const secs = safe % 60
  if (mins === 0) return `${secs} detik`
  if (secs === 0) return `${mins} menit`
  return `${mins} menit ${String(secs).padStart(2, "0")} detik`
}

export function formatFileSizeMb(sizeBytes: number): string {
  const mb = sizeBytes / 1_000_000
  if (mb < 1) return `${Math.max(1, Math.round(sizeBytes / 1000))} KB`
  return `${mb >= 10 ? Math.round(mb) : mb.toFixed(1)} MB`
}

/**
 * Interval [start_ms, end_ms) sesuai packages/contracts/studio-v1.md.
 */
export function findActiveSegmentAtMs(
  segments: readonly StudioManifestSegment[],
  timeMs: number
): StudioManifestSegment | null {
  for (const seg of segments) {
    if (timeMs >= seg.start_ms && timeMs < seg.end_ms) {
      return seg
    }
  }
  return null
}

/**
 * Interval [t_start_ms, t_end_ms) sesuai packages/contracts/studio-v1.md.
 */
export function findActiveCueAtMs(
  segment: StudioManifestSegment | null,
  timeMs: number
): StudioAnimationCue | null {
  if (!segment || segment.cues.length === 0) return null
  for (const cue of segment.cues) {
    if (timeMs >= cue.t_start_ms && timeMs < cue.t_end_ms) {
      return cue
    }
  }
  return null
}

export function buildPreviewManifestForContext(
  assetId: string,
  contextId: LearningContextId,
  durationSec = 28
): StudioManifest {
  const durationMs = Math.max(24_000, Math.round(durationSec * 1000))

  const segmentMap: Record<LearningContextId, StudioManifestSegment[]> = {
    ipa_wujud: [
      {
        segment_id: `${assetId}-seg-1`,
        start_ms: 0,
        end_ms: 5000,
        text_id: "Pada suhu tertentu, es batu mulai berubah wujud.",
        mode: "supported",
        cues: [
          {
            clip_id: "fixture_suhu_es",
            t_start_ms: 400,
            t_end_ms: 4200,
            transition_ms: 100,
          },
        ],
      },
      {
        segment_id: `${assetId}-seg-2`,
        start_ms: 5000,
        end_ms: 11000,
        text_id: "Perubahan benda padat menjadi cair disebut mencair.",
        mode: "supported",
        cues: [
          {
            clip_id: "fixture_padat_cair_mencair",
            t_start_ms: 5200,
            t_end_ms: 10400,
            transition_ms: 120,
          },
        ],
      },
      {
        segment_id: `${assetId}-seg-3`,
        start_ms: 11000,
        end_ms: 17000,
        text_id: "Contohnya es yang dibiarkan di meja terbuka, sedangkan proses sublimasi langsung ke gas.",
        mode: "text_only",
        cues: [],
      },
      {
        segment_id: `${assetId}-seg-4`,
        start_ms: 17000,
        end_ms: 23000,
        text_id: "Proses sebaliknya dari cair menjadi padat disebut membeku.",
        mode: "partial",
        cues: [
          {
            clip_id: "fixture_cair_padat_membeku",
            t_start_ms: 17500,
            t_end_ms: 21500,
            transition_ms: 100,
          },
        ],
      },
    ],
    math_bangun_datar: [
      {
        segment_id: `${assetId}-seg-1`,
        start_ms: 0,
        end_ms: 6000,
        text_id: "Persegi memiliki empat sisi sama panjang dan empat sudut siku-siku.",
        mode: "supported",
        cues: [
          {
            clip_id: "fixture_persegi_sisi",
            t_start_ms: 500,
            t_end_ms: 5200,
            transition_ms: 100,
          },
        ],
      },
      {
        segment_id: `${assetId}-seg-2`,
        start_ms: 6000,
        end_ms: 12000,
        text_id: "Keliling bangun datar dihitung dengan menjumlahkan semua panjang sisinya.",
        mode: "partial",
        cues: [
          {
            clip_id: "fixture_keliling_bangun",
            t_start_ms: 6400,
            t_end_ms: 10200,
            transition_ms: 100,
          },
        ],
      },
      {
        segment_id: `${assetId}-seg-3`,
        start_ms: 12000,
        end_ms: 18000,
        text_id: "Untuk luas lingkaran, gunakan jari-jari yang dikuadratkan lalu dikalikan konstanta pi.",
        mode: "text_only",
        cues: [],
      },
    ],
    pti_basic: [
      {
        segment_id: `${assetId}-seg-1`,
        start_ms: 0,
        end_ms: 6000,
        text_id: "Keyboard, mouse, dan monitor adalah perangkat keras komputer.",
        mode: "text_only",
        cues: [],
      },
      {
        segment_id: `${assetId}-seg-2`,
        start_ms: 6000,
        end_ms: 13000,
        text_id: "Sistem operasi mengelola sumber daya komputer agar aplikasi bisa berjalan.",
        mode: "text_only",
        cues: [],
      },
      {
        segment_id: `${assetId}-seg-3`,
        start_ms: 13000,
        end_ms: 19000,
        text_id: "Peramban adalah aplikasi untuk membuka halaman web.",
        mode: "text_only",
        cues: [],
      },
    ],
    db_basic: [
      {
        segment_id: `${assetId}-seg-1`,
        start_ms: 0,
        end_ms: 6000,
        text_id: "Basis data menyimpan informasi secara terstruktur dalam kumpulan tabel.",
        mode: "supported",
        cues: [
          {
            clip_id: "fixture_basis_data_tabel",
            t_start_ms: 400,
            t_end_ms: 5000,
            transition_ms: 100,
          },
        ],
      },
      {
        segment_id: `${assetId}-seg-2`,
        start_ms: 6000,
        end_ms: 13000,
        text_id: "Kunci utama membedakan setiap baris data secara unik agar tidak duplikat.",
        mode: "partial",
        cues: [
          {
            clip_id: "fixture_kunci_utama",
            t_start_ms: 6500,
            t_end_ms: 11200,
            transition_ms: 100,
          },
        ],
      },
      {
        segment_id: `${assetId}-seg-3`,
        start_ms: 13000,
        end_ms: 19000,
        text_id: "Kunci asing menghubungkan relasi antartabel supaya kueri tetap konsisten.",
        mode: "text_only",
        cues: [],
      },
    ],
    general: [
      {
        segment_id: `${assetId}-seg-1`,
        start_ms: 0,
        end_ms: 6000,
        text_id: "Mari belajar bersama menggunakan subtitle Bahasa Indonesia dan pendamping BISINDO.",
        mode: "supported",
        cues: [
          {
            clip_id: "fixture_mari_belajar",
            t_start_ms: 400,
            t_end_ms: 4600,
            transition_ms: 100,
          },
        ],
      },
      {
        segment_id: `${assetId}-seg-2`,
        start_ms: 6000,
        end_ms: 12000,
        text_id: "Anda dapat mengulang segmen tertentu kapan saja sesuai ritme belajar masing-masing.",
        mode: "text_only",
        cues: [],
      },
      {
        segment_id: `${assetId}-seg-3`,
        start_ms: 12000,
        end_ms: 18000,
        text_id: "",
        mode: "unrecognized",
        cues: [],
      },
    ],
  }

  return {
    schema_version: 1,
    asset_id: assetId,
    context_id: contextId,
    result_version: 1,
    engine_version: "rs-preview-engine-1",
    glossary_version: contextId === "db_basic" ? "0.1.0" : "0.2.0",
    library_version: "rs-fixture-1",
    rig_version: STUDIO_SUPPORTED_RIG_VERSION,
    duration_ms: durationMs,
    segments: segmentMap[contextId] ?? segmentMap.general,
  }
}
