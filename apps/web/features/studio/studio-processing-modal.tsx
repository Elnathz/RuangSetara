"use client"

import Link from "next/link"
import { useEffect, useId, useRef, useState } from "react"
import { Alert } from "@/components/ui"
import {
  formatDurationHuman,
  formatFileSizeMb,
  type StudioAssetStatus,
  type StudioJobStage,
} from "./contracts"
import {
  getStudioAssetDetail,
  type ServerStudioAssetDetail,
  type ServerStudioAssetListItem,
} from "./studio-api"

export interface StudioProcessingModalProps {
  asset: ServerStudioAssetListItem | null
  onClose: () => void
  onAssetUpdated: (updated: ServerStudioAssetDetail) => void
  onRequestDelete: (asset: ServerStudioAssetListItem) => void
}

type StepVisualState = "done" | "active" | "waiting"

interface StepDescriptor {
  id: string
  title: string
  description: string
  state: StepVisualState
}

function resolveStageRank(
  assetStatus: StudioAssetStatus,
  jobStage: StudioJobStage | null
): number {
  if (assetStatus === "ready") return 4
  if (assetStatus === "uploading") return 0
  if (assetStatus === "queued") return 1
  if (assetStatus === "processing") {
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
        return 2
    }
  }
  return 0
}

function resolveProgressPercent(
  assetStatus: StudioAssetStatus,
  jobStage: StudioJobStage | null,
  rawProgress: number | null
): number {
  if (assetStatus === "ready") return 100
  if (typeof rawProgress === "number" && Number.isFinite(rawProgress)) {
    const normalized = rawProgress <= 1 ? rawProgress * 100 : rawProgress
    return Math.max(0, Math.min(99, Math.round(normalized)))
  }
  if (assetStatus === "uploading") return 15
  if (assetStatus === "queued") return 25
  if (assetStatus === "processing") {
    switch (jobStage) {
      case "validating":
        return 20
      case "extracting_audio":
      case "stt":
        return 45
      case "translating":
        return 65
      case "saving_manifest":
        return 85
      default:
        return 65
    }
  }
  return 0
}

function buildSteps(
  format: string,
  assetStatus: StudioAssetStatus,
  jobStage: StudioJobStage | null
): StepDescriptor[] {
  const rank = resolveStageRank(assetStatus, jobStage)
  const stateAt = (index: number): StepVisualState => {
    if (rank > index) return "done"
    if (rank === index && assetStatus !== "failed") return "active"
    return "waiting"
  }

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
      description:
        rank > 1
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

export function StudioProcessingModal({
  asset,
  onClose,
  onAssetUpdated,
  onRequestDelete,
}: StudioProcessingModalProps) {
  const titleId = useId()
  const descId = useId()
  const closeButtonRef = useRef<HTMLButtonElement>(null)
  const onCloseRef = useRef(onClose)
  const onAssetUpdatedRef = useRef(onAssetUpdated)

  const [detail, setDetail] = useState<ServerStudioAssetDetail | null>(null)
  const [pollError, setPollError] = useState<string | null>(null)

  useEffect(() => {
    onCloseRef.current = onClose
    onAssetUpdatedRef.current = onAssetUpdated
  }, [onAssetUpdated, onClose])

  // Escape & body scroll lock while open
  useEffect(() => {
    if (!asset) return
    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null
    closeButtonRef.current?.focus()

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault()
        onCloseRef.current()
      }
    }
    document.addEventListener("keydown", handleKeyDown)
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      document.removeEventListener("keydown", handleKeyDown)
      document.body.style.overflow = previousOverflow
      if (previousFocus?.isConnected) {
        previousFocus.focus()
      }
    }
  }, [asset])

  // Poll GET /api/v1/studio/assets/:id every 4s while modal is open
  useEffect(() => {
    if (!asset) return
    const assetId = asset.asset_id
    let active = true
    let timerId: number | null = null

    const fetchOnce = async () => {
      const res = await getStudioAssetDetail(assetId)
      if (!active) return
      if (!res.ok) {
        setPollError(res.message)
      } else {
        setPollError(null)
        setDetail(res.data)
        onAssetUpdatedRef.current(res.data)
        if (
          res.data.status === "ready" ||
          res.data.status === "failed" ||
          res.data.status === "deleting"
        ) {
          return
        }
      }
      timerId = window.setTimeout(() => {
        void fetchOnce()
      }, 4000)
    }

    void fetchOnce()
    return () => {
      active = false
      if (timerId !== null) window.clearTimeout(timerId)
    }
  }, [asset])

  if (!asset) return null

  const liveAsset =
    detail && detail.asset_id === asset.asset_id ? detail : null
  const currentStatus = liveAsset?.status ?? asset.status
  const job = liveAsset?.job ?? null
  const isPausedForLive = job?.status === "paused"
  const progressPct = resolveProgressPercent(
    currentStatus,
    job?.stage ?? null,
    job?.progress ?? null
  )
  const steps = buildSteps(
    asset.source_format,
    currentStatus,
    job?.stage ?? null
  )

  const durationText =
    typeof (liveAsset?.duration_ms ?? asset.duration_ms) === "number" &&
    (liveAsset?.duration_ms ?? asset.duration_ms ?? 0) > 0
      ? formatDurationHuman(
          ((liveAsset?.duration_ms ?? asset.duration_ms) as number) / 1000
        )
      : null

  const subtitleLine = [
    asset.title,
    durationText,
    formatFileSizeMb(asset.bytes),
  ]
    .filter(Boolean)
    .join(" · ")

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1b1424]/45 p-4 backdrop-blur-[2px]"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) {
          onCloseRef.current()
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        className="flex max-h-[90dvh] w-full max-w-[620px] flex-col overflow-hidden rounded-[28px] bg-white shadow-[0_28px_64px_-10px_rgba(36,18,54,0.18),0_12px_32px_0_rgba(36,18,54,0.12)]"
      >
        {/* Modal Header (Figma 639:977) */}
        <div className="flex shrink-0 items-start justify-between gap-4 px-6 pt-6 pb-4 sm:px-8 sm:pt-7">
          <div className="min-w-0 space-y-1">
            <h2
              id={titleId}
              className="text-[20px] font-bold text-[#1e1e24] sm:text-[22px]"
            >
              Status pemrosesan materi
            </h2>
            <p
              id={descId}
              className="truncate text-[12px] text-[#5c5c66]"
            >
              {subtitleLine}
            </p>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog status pemrosesan"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#f4f1f8] text-[20px] font-medium text-[#5c5c66] transition-colors hover:bg-[#e9e2f2] hover:text-[#1e1e24]"
          >
            ×
          </button>
        </div>

        {/* Scrollable Modal Body */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 pb-5 sm:px-8">
          {pollError ? (
            <Alert
              tone="warning"
              title="Gagal memperbarui status terbaru"
              description={pollError}
            />
          ) : null}

          {isPausedForLive ? (
            <Alert
              tone="info"
              title="Antrean dijeda sementara untuk sesi Live"
              description="RuangSetara mendahulukan sesi Live aktif. Pemrosesan materi ini akan dilanjutkan otomatis segera setelah kapasitas tersedia."
            />
          ) : null}

          {currentStatus === "failed" ? (
            <Alert
              tone="error"
              title="Pemrosesan materi gagal"
              description="Buka halaman detail untuk melihat penyebab kegagalan atau mencoba proses ulang."
            />
          ) : null}

          {/* Progress Section (Figma 639:985) */}
          <div className="space-y-2 rounded-[16px] bg-[#f8f6fb] px-[18px] py-3.5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[12px] font-semibold text-[#1e1e24]">
                {currentStatus === "ready"
                  ? "Pengolahan selesai"
                  : isPausedForLive
                    ? "Menunggu giliran (Live aktif)"
                    : "Progres pengolahan otomatis"}
              </p>
              <p className="text-[14px] font-extrabold text-[#9312aa]">
                {progressPct}%
              </p>
            </div>
            <div
              role="progressbar"
              aria-valuenow={progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Progres pengolahan otomatis materi Studio"
              className="h-2.5 w-full overflow-hidden rounded-full bg-[#e6ddf0]"
            >
              <div
                className="h-full rounded-full bg-[#9312aa] transition-all duration-300"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>

          {/* 4-Step Pipeline (Figma 639:991) */}
          <div className="space-y-2.5">
            <p className="text-[13px] font-bold text-[#1e1e24]">
              Tahapan proses
            </p>

            <ol className="space-y-2.5">
              {steps.map((step) => {
                const isDone = step.state === "done"
                const isActive = step.state === "active"
                return (
                  <li
                    key={step.id}
                    className={[
                      "flex items-center gap-3 rounded-[16px] px-3.5 py-3",
                      isActive
                        ? "bg-[#fdfb95] shadow-[0_8px_18px_-3px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)]"
                        : "bg-[#f8f6fb]",
                    ].join(" ")}
                  >
                    <span
                      aria-hidden="true"
                      className={[
                        "flex h-8 w-8 shrink-0 items-center justify-center rounded-full",
                        isDone
                          ? "bg-[#dcfce7]"
                          : isActive
                            ? "bg-white"
                            : "bg-[#f4f1f8]",
                      ].join(" ")}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={
                          isDone
                            ? "/images/studio/icon-step-done.svg"
                            : isActive
                              ? "/images/studio/icon-step-active.svg"
                              : "/images/studio/icon-step-wait.svg"
                        }
                        alt=""
                        width={18}
                        height={18}
                        className="h-[18px] w-[18px] shrink-0"
                      />
                    </span>

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <p className="text-[13px] font-semibold text-[#1e1e24]">
                        {step.title}
                      </p>
                      <p
                        className={[
                          "text-[11px] leading-snug",
                          isActive ? "text-[#4a4300]" : "text-[#5c5c66]",
                        ].join(" ")}
                      >
                        {step.description}
                      </p>
                    </div>

                    <span
                      className={[
                        "inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-[10px] font-semibold leading-none",
                        isDone
                          ? "bg-[#dcfce7] text-[#15803d]"
                          : isActive
                            ? "bg-white text-[#4a4300]"
                            : "bg-[#ece8f2] text-[#4c4c57]",
                      ].join(" ")}
                    >
                      {isDone
                        ? "Selesai"
                        : isActive
                          ? "Diproses"
                          : "Menunggu"}
                    </span>
                  </li>
                )
              })}
            </ol>
          </div>

          {/* Leave Notice (Figma 639:1029) */}
          <div className="flex items-start gap-2.5 rounded-[14px] bg-[#fdf4ff] px-3.5 py-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/studio/icon-info-purple.svg"
              alt=""
              aria-hidden="true"
              width={16}
              height={16}
              className="mt-0.5 h-4 w-4 shrink-0"
            />
            <p className="text-[11px] leading-[1.45] text-[#6f0d82]">
              Kamu boleh meninggalkan halaman ini. Status terbaru selalu
              tersedia di Koleksi Materi. Bagian tanpa padanan isyarat akan
              tetap ditandai sebagai teks.
            </p>
          </div>
        </div>

        {/* Modal Footer (Figma 639:1035) */}
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-t border-[#efeaf4] bg-white px-6 py-4 sm:px-8">
          <button
            type="button"
            onClick={() => {
              onClose()
              onRequestDelete(asset)
            }}
            className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#fee2e2] px-[18px] text-[12px] font-semibold text-[#b91c1c] transition-colors hover:bg-[#fecaca]"
          >
            Hapus tugas
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/studio/${encodeURIComponent(asset.asset_id)}`}
              className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#e3dce7] bg-white px-4 text-[12px] font-semibold text-[#1e1e24] transition-colors hover:bg-[#fdf4ff]"
            >
              {currentStatus === "ready" ? "Putar materi" : "Halaman detail"}
            </Link>

            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#9312aa] px-6 text-[12px] font-semibold text-white shadow-[0_8px_20px_-4px_rgba(147,18,170,0.22)] transition-colors hover:bg-[#7b0e8f]"
            >
              Kembali ke Koleksi
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
