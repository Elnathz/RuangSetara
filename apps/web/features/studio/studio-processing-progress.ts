import type {
  StudioAssetStatus,
  StudioJobStage,
  StudioJobStatus,
} from "./contracts"

export type StepVisualState = "done" | "active" | "paused" | "waiting" | "failed"

export interface StepDescriptor {
  id: "validate" | "stt" | "translate" | "sync"
  title: string
  description: string
  state: StepVisualState
}

export interface StudioProcessingViewModel {
  progressPercent: number | null
  ariaValueNow: number | undefined
  progressLabel: string
  progressValueLabel: string | null
  isPausedForLive: boolean
  steps: StepDescriptor[]
}

/**
 * Maps a known server stage to the 4-step modal index (0..3).
 * Returns null when the stage is unknown/unreported so prior steps are never
 * falsely marked as completed without server evidence.
 */
export function resolveStageRank(
  assetStatus: StudioAssetStatus,
  jobStage: StudioJobStage | null
): number | null {
  if (assetStatus === "ready") return 4
  if (assetStatus === "uploading") return 0
  if (jobStage === null) return null

  switch (jobStage) {
    case "validating":
      return 0
    case "extracting_audio":
    case "stt":
      return 1
    case "translating":
      return 2
    case "saving_manifest":
      return 3
    default:
      return null
  }
}

/**
 * Resolves display progress using server 0..100 integer percentages as-is.
 * Returns null when progress is unmeasurable (packages/contracts/studio-v1.md).
 */
export function resolveProgressPercent(
  assetStatus: StudioAssetStatus,
  rawProgress: number | null
): number | null {
  if (assetStatus === "ready") return 100
  if (typeof rawProgress === "number" && Number.isFinite(rawProgress)) {
    return Math.max(0, Math.min(99, Math.round(rawProgress)))
  }
  return null
}

export function buildStudioProcessingSteps(params: {
  format: string
  assetStatus: StudioAssetStatus
  jobStatus: StudioJobStatus | null
  jobStage: StudioJobStage | null
}): StepDescriptor[] {
  const { format, assetStatus, jobStatus, jobStage } = params
  const rank = resolveStageRank(assetStatus, jobStage)
  const isPaused = jobStatus === "paused" && assetStatus !== "ready"

  const stateAt = (index: number): StepVisualState => {
    if (rank === null) return "waiting"
    if (rank > index) return "done"
    if (rank === index) {
      if (assetStatus === "failed") return "failed"
      if (isPaused) return "paused"
      if (assetStatus === "deleting") return "waiting"
      return "active"
    }
    return "waiting"
  }

  const sttDone = rank !== null && rank > 1

  return [
    {
      id: "validate",
      title: "File diterima & divalidasi",
      description: `Format ${format} sesuai batas 150 MB / 10 menit.`,
      state: stateAt(0),
    },
    {
      id: "stt",
      title: "Mengenali ucapan Bahasa Indonesia",
      description: sttDone
        ? "Transkrip awal dan penanda waktu berhasil dibuat."
        : "Mengekstrak audio dan mengenali potongan ucapan Bahasa Indonesia.",
      state: stateAt(1),
    },
    {
      id: "translate",
      title: "Menyusun padanan & gerakan BISINDO",
      description:
        "Memetakan kosakata yang didukung ke avatar 3D sesuai konteks materi.",
      state: stateAt(2),
    },
    {
      id: "sync",
      title: "Menyelaraskan subtitle & avatar",
      description: "Materi siap diputar setelah tahap ini selesai.",
      state: stateAt(3),
    },
  ]
}

export function buildStudioProcessingViewModel(params: {
  format: string
  assetStatus: StudioAssetStatus
  jobStatus: StudioJobStatus | null
  jobStage: StudioJobStage | null
  rawProgress: number | null
}): StudioProcessingViewModel {
  const { format, assetStatus, jobStatus, jobStage, rawProgress } = params
  const isPausedForLive = jobStatus === "paused" && assetStatus !== "ready"
  const progressPercent = resolveProgressPercent(assetStatus, rawProgress)

  let progressLabel = "Progres pengolahan otomatis"
  if (assetStatus === "ready") {
    progressLabel = "Pengolahan selesai"
  } else if (assetStatus === "failed") {
    progressLabel = "Pemrosesan terhenti"
  } else if (isPausedForLive) {
    progressLabel = "Menunggu giliran (Live aktif)"
  } else if (assetStatus === "queued") {
    progressLabel = "Menunggu giliran pemrosesan"
  }

  let progressValueLabel: string | null = null
  if (progressPercent !== null) {
    progressValueLabel = `${progressPercent}%`
  } else if (assetStatus === "failed") {
    progressValueLabel = "Gagal"
  } else if (isPausedForLive) {
    progressValueLabel = "Dijeda"
  } else if (assetStatus === "queued") {
    progressValueLabel = "Dalam antrean"
  } else {
    progressValueLabel = "Sedang berjalan"
  }

  return {
    progressPercent,
    ariaValueNow: progressPercent === null ? undefined : progressPercent,
    progressLabel,
    progressValueLabel,
    isPausedForLive,
    steps: buildStudioProcessingSteps({
      format,
      assetStatus,
      jobStatus,
      jobStage,
    }),
  }
}
