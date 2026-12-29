"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { AppShell } from "@/components/layout/app-shell"
import {
  AccessibilityIcon,
  Alert,
  Button,
  CaptionIcon,
  Dialog,
  ErrorState,
  MaximizeIcon,
  RefreshIcon,
} from "@/components/ui"
import {
  getPreferencesSnapshot,
  getServerPreferencesSnapshot,
  saveLocalPreferences,
  subscribePreferences,
  type AvatarCharacterOption,
  type VisualScaleOption,
} from "@/features/auth/accessibility-preferences"
import { getLearningContextMeta } from "@/features/live/contracts"
import {
  STUDIO_SEGMENT_MODE_META,
  STUDIO_STAGE_LABELS,
  STUDIO_STAGE_ORDER,
  STUDIO_STATUS_META,
  buildPreviewManifestForContext,
  findActiveCueAtMs,
  findActiveSegmentAtMs,
  formatDurationClock,
  formatDurationHuman,
  formatFileSizeMb,
  type StudioManifestSegment,
} from "./contracts"
import {
  advanceStudioPreviewAssetToReady,
  canRetryStudioAsset,
  findStudioPreviewAsset,
  getServerStudioPreviewAssetsSnapshot,
  getStudioPreviewAssetsSnapshot,
  removeStudioPreviewAsset,
  retryStudioPreviewAsset,
  subscribeStudioPreviewAssets,
} from "./preview-studio-store"

export interface StudioPlayerViewProps {
  assetId: string
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5] as const

export function StudioPlayerView({ assetId }: StudioPlayerViewProps) {
  const router = useRouter()
  const videoRef = useRef<HTMLVideoElement>(null)
  const audioRef = useRef<HTMLAudioElement>(null)

  const assets = useSyncExternalStore(
    subscribeStudioPreviewAssets,
    getStudioPreviewAssetsSnapshot,
    getServerStudioPreviewAssetsSnapshot
  )
  const asset = useMemo(
    () => findStudioPreviewAsset(assetId, assets),
    [assetId, assets]
  )

  const prefs = useSyncExternalStore(
    subscribePreferences,
    getPreferencesSnapshot,
    getServerPreferencesSnapshot
  )

  const [localAvatarEnabled, setLocalAvatarEnabled] = useState<boolean | null>(
    null
  )
  const [localCaptionsEnabled, setLocalCaptionsEnabled] = useState<
    boolean | null
  >(null)
  const [localAvatarSize, setLocalAvatarSize] =
    useState<VisualScaleOption | null>(null)
  const [localCaptionSize, setLocalCaptionSize] =
    useState<VisualScaleOption | null>(null)
  const [localPreferredAvatar, setLocalPreferredAvatar] =
    useState<AvatarCharacterOption | null>(null)

  const avatarEnabled = localAvatarEnabled ?? prefs.avatarEnabled
  const captionsEnabled = localCaptionsEnabled ?? prefs.captionsEnabled
  const avatarSize = localAvatarSize ?? prefs.avatarSize
  const captionSize = localCaptionSize ?? prefs.captionSize
  const preferredAvatar = localPreferredAvatar ?? prefs.preferredAvatar

  const manifest = useMemo(() => {
    if (!asset) return null
    return buildPreviewManifestForContext(
      asset.id,
      asset.contextId,
      asset.durationSec
    )
  }, [asset])

  const [isPlaying, setIsPlaying] = useState(false)
  const [currentMs, setCurrentMs] = useState(0)
  const [speedIndex, setSpeedIndex] = useState(1)
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [statusNotice, setStatusNotice] = useState<string | null>(null)

  const playbackRate = SPEED_OPTIONS[speedIndex]
  const hasRealLocalMedia = Boolean(asset?.localMediaUrl)
  const totalDurationMs = manifest?.duration_ms ?? 28_000

  // Synthetic preview clock when playing fixture assets without a local blob media element
  useEffect(() => {
    if (!isPlaying || hasRealLocalMedia || !manifest) return
    const tickMs = 100
    const timer = window.setInterval(() => {
      setCurrentMs((prev) => {
        const next = prev + tickMs * playbackRate
        if (next >= manifest.duration_ms) {
          setIsPlaying(false)
          return manifest.duration_ms
        }
        return next
      })
    }, tickMs)
    return () => window.clearInterval(timer)
  }, [hasRealLocalMedia, isPlaying, manifest, playbackRate])

  // Sync playbackRate to real HTMLMediaElement when a local uploaded file is present
  useEffect(() => {
    const mediaEl = videoRef.current ?? audioRef.current
    if (!mediaEl) return
    mediaEl.playbackRate = playbackRate
  }, [playbackRate, hasRealLocalMedia])

  function updateVisualPreference(
    patch: Partial<{
      avatarEnabled: boolean
      captionsEnabled: boolean
      avatarSize: VisualScaleOption
      captionSize: VisualScaleOption
      preferredAvatar: AvatarCharacterOption
    }>
  ) {
    if (patch.avatarEnabled !== undefined) {
      setLocalAvatarEnabled(patch.avatarEnabled)
    }
    if (patch.captionsEnabled !== undefined) {
      setLocalCaptionsEnabled(patch.captionsEnabled)
    }
    if (patch.avatarSize !== undefined) {
      setLocalAvatarSize(patch.avatarSize)
    }
    if (patch.captionSize !== undefined) {
      setLocalCaptionSize(patch.captionSize)
    }
    if (patch.preferredAvatar !== undefined) {
      setLocalPreferredAvatar(patch.preferredAvatar)
    }
    const saved = saveLocalPreferences({ ...prefs, ...patch })
    if (!saved) {
      setStatusNotice(
        "Preferensi tampilan diterapkan pada pemutar ini, tetapi penyimpanan lokal browser tidak tersedia."
      )
    }
  }

  function handleTogglePlay() {
    const mediaEl = videoRef.current ?? audioRef.current
    if (mediaEl && hasRealLocalMedia) {
      if (mediaEl.paused) {
        void mediaEl.play()
        setIsPlaying(true)
      } else {
        mediaEl.pause()
        setIsPlaying(false)
      }
      return
    }

    if (!isPlaying && currentMs >= totalDurationMs) {
      setCurrentMs(0)
    }
    setIsPlaying((prev) => !prev)
  }

  function handleSeekToMs(targetMs: number, autoPlay = false) {
    const clamped = Math.max(0, Math.min(totalDurationMs, Math.round(targetMs)))
    setCurrentMs(clamped)
    const mediaEl = videoRef.current ?? audioRef.current
    if (mediaEl && hasRealLocalMedia) {
      mediaEl.currentTime = clamped / 1000
      if (autoPlay && mediaEl.paused) {
        void mediaEl.play()
        setIsPlaying(true)
      }
      return
    }
    if (autoPlay) {
      setIsPlaying(true)
    }
  }

  function handleSelectSegment(segment: StudioManifestSegment) {
    handleSeekToMs(segment.start_ms, true)
  }

  function handleRepeatActiveSegment() {
    if (!manifest) return
    const currentSeg =
      findActiveSegmentAtMs(manifest.segments, currentMs) ??
      manifest.segments[0]
    if (!currentSeg) return
    handleSeekToMs(currentSeg.start_ms, true)
  }

  function handleDeleteAsset() {
    if (!asset) return
    removeStudioPreviewAsset(asset.id)
    setDeleteOpen(false)
    router.push("/studio")
  }

  if (!asset || !manifest) {
    return (
      <AppShell
        title="Materi Studio tidak ditemukan"
        breadcrumb="Studio / Tidak Ditemukan"
        hidePageHeader
        activeNav="/studio"
      >
        <ErrorState
          title="Materi tidak ditemukan di koleksi pribadi"
          description="Tautan materi ini mungkin sudah dihapus atau berasal dari sesi pratinjau yang berbeda."
          onRetry={() => router.push("/studio")}
          retryLabel="Kembali ke Koleksi Studio"
        />
      </AppShell>
    )
  }

  const contextMeta = getLearningContextMeta(asset.contextId)
  const statusMeta = STUDIO_STATUS_META[asset.status]
  const canRetry = canRetryStudioAsset(asset, assets)

  // Non-ready states (queued / processing / uploading / failed) per studio-v1.md
  if (asset.status !== "ready") {
    return (
      <AppShell
        title={asset.title}
        breadcrumb={`Studio / Koleksi Pribadi / ${asset.title}`}
        hidePageHeader
        activeNav="/studio"
        actions={
          <Link
            href="/studio"
            className="inline-flex min-h-10 items-center rounded-full border border-[#e3dce7] bg-white px-4 text-[12px] font-semibold text-[#1e1e24] hover:bg-[#fdf4ff]"
          >
            Kembali ke Koleksi
          </Link>
        }
      >
        <div className="space-y-6">
          <header className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center rounded-full px-3 py-1 text-[11px] font-semibold ${statusMeta.badgeClass}`}
              >
                {statusMeta.label}
              </span>
              <span className="inline-flex items-center rounded-full bg-[#fdf4ff] px-3 py-1 text-[11px] font-semibold text-[#6f0d82]">
                Konteks: {contextMeta.label}
              </span>
            </div>
            <h1 className="text-[24px] font-bold text-[#1e1e24] sm:text-[26px]">
              {asset.title}
            </h1>
            <p className="text-[13px] text-[#6b6b76]">
              {asset.mediaKind} · {asset.format} ·{" "}
              {formatDurationHuman(asset.durationSec)} ·{" "}
              {formatFileSizeMb(asset.sizeBytes)}
            </p>
          </header>

          {asset.status === "failed" ? (
            <Alert
              tone="error"
              title="Pemrosesan materi gagal"
              description={
                asset.errorMessage ??
                "Terjadi kendala saat memproses media ini. Periksa format dan kejelasan ucapan Bahasa Indonesia."
              }
              action={
                canRetry ? (
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => retryStudioPreviewAsset(asset.id)}
                  >
                    Coba lagi
                  </Button>
                ) : (
                  <Link
                    href="/studio/upload"
                    className="inline-flex min-h-10 items-center rounded-full bg-[#9312aa] px-4 text-[12px] font-semibold text-white hover:bg-[#7b0e8f]"
                  >
                    Unggah file baru
                  </Link>
                )
              }
            />
          ) : (
            <section className="space-y-4 rounded-[22px] bg-white p-6 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)]">
              <h2 className="text-[16px] font-bold text-[#1e1e24]">
                Tahapan pemrosesan Studio (kontrak v1)
              </h2>
              <ol className="space-y-2">
                {STUDIO_STAGE_ORDER.map((stage, idx) => {
                  const currentIdx = asset.job?.stage
                    ? STUDIO_STAGE_ORDER.indexOf(asset.job.stage)
                    : -1
                  const done = currentIdx > idx
                  const active = currentIdx === idx
                  return (
                    <li
                      key={stage}
                      className={[
                        "flex items-center justify-between gap-2 rounded-[12px] px-4 py-2.5 text-[13px]",
                        active
                          ? "bg-[#f8dcff] font-bold text-[#6f0d82]"
                          : done
                            ? "bg-[#dcfce7] font-semibold text-[#15803d]"
                            : "bg-[#f7f7fa] text-[#6b6b76]",
                      ].join(" ")}
                    >
                      <span>
                        {idx + 1}. {STUDIO_STAGE_LABELS[stage]}
                      </span>
                      <span className="text-[11px]">
                        {active ? "Berjalan" : done ? "Selesai" : "Menunggu"}
                      </span>
                    </li>
                  )
                })}
              </ol>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#ece7f2] pt-4">
                <p className="text-[12px] text-[#6b6b76]">
                  Mode pratinjau lokal: Anda dapat mensimulasikan hasil selesai untuk mencoba pemutar sinkron.
                </p>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => advanceStudioPreviewAssetToReady(asset.id)}
                >
                  Simulasikan selesai &amp; buka pemutar
                </Button>
              </div>
            </section>
          )}
        </div>
      </AppShell>
    )
  }

  const activeSegment = findActiveSegmentAtMs(manifest.segments, currentMs)
  const activeCue = findActiveCueAtMs(activeSegment, currentMs)
  const activeModeMeta = activeSegment
    ? STUDIO_SEGMENT_MODE_META[activeSegment.mode]
    : null
  const activeVrmLabel =
    preferredAvatar === "character_2" ? "Wanita" : "Pria"
  const activeVrmFile =
    preferredAvatar === "character_2"
      ? "bisindo-female.vrm"
      : "bisindo-male.vrm"

  const playerStageColumns = avatarEnabled
    ? avatarSize === "large"
      ? "md:grid-cols-[minmax(0,1fr)_280px]"
      : "md:grid-cols-[minmax(0,1fr)_230px]"
    : "md:grid-cols-1"

  return (
    <AppShell
      title={asset.title}
      breadcrumb={`Studio / Koleksi Pribadi / ${asset.title}`}
      hidePageHeader
      activeNav="/studio"
    >
      <div className="space-y-5">
        {/* Header matching Figma 498:1112 (P0 controls only, zero frozen P1 buttons) */}
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center rounded-full bg-[#dcfce7] px-2.5 py-1 text-[11px] font-semibold text-[#15803d]">
                Siap diputar
              </span>
              <span className="inline-flex items-center rounded-full bg-[#fdf4ff] px-2.5 py-1 text-[11px] font-semibold text-[#6f0d82]">
                Pribadi
              </span>
              <span className="inline-flex items-center rounded-full bg-[#f8dcff] px-2.5 py-1 text-[11px] font-semibold text-[#6f0d82]">
                Topik: {contextMeta.shortLabel}
              </span>
              {!avatarEnabled && activeModeMeta ? (
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-1 text-[11px] font-semibold ${activeModeMeta.badgeClass}`}
                >
                  {activeModeMeta.label}
                </span>
              ) : null}
            </div>

            <h1 className="text-[24px] font-bold leading-snug tracking-[-0.015em] text-[#1e1e24] sm:text-[26px]">
              {asset.title}
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Link
              href="/studio"
              className="inline-flex min-h-10 items-center justify-center rounded-full border border-[#e3dce7] bg-white px-4 text-[12px] font-semibold text-[#1e1e24] transition-colors hover:bg-[#fdf4ff]"
            >
              Kembali ke Koleksi
            </Link>
            <button
              type="button"
              onClick={() => setDeleteOpen(true)}
              className="inline-flex min-h-10 items-center justify-center rounded-full border border-[#fca5a5] bg-white px-4 text-[12px] font-semibold text-[#b91c1c] transition-colors hover:bg-[#fee2e2]"
            >
              Hapus materi
            </button>
          </div>
        </header>

        <Alert
          tone="info"
          title="Mode pratinjau pemutar Studio (S2-08)"
          description={`Timeline segmen dan subtitle memakai manifest contoh konteks ${contextMeta.label}. Slot Avatar 3D VRM (S1-16) siap dihubungkan ke pemutar VRM penuh dan manifest server pada WBS S2-13.`}
        />

        {statusNotice ? (
          <Alert
            tone="warning"
            title="Penyimpanan lokal terbatas"
            description={statusNotice}
          />
        ) : null}

        {/* Player Grid matching Figma 498:1125 */}
        <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_350px] xl:items-start">
          {/* Left Column: Video & Avatar Frame + Character Bar */}
          <div className="min-w-0 space-y-4">
            <section
              aria-label="Pemutar video, avatar BISINDO, dan subtitle"
              className="overflow-hidden rounded-[22px] bg-[#1b1822] text-white shadow-[0_12px_32px_-4px_rgba(36,18,54,0.08),0_2px_6px_0_rgba(36,18,54,0.04)]"
            >
              {/* Screens Row matching Figma 498:1128 */}
              <div className={`grid gap-3.5 p-4 sm:p-[18px] ${playerStageColumns}`}>
                {/* Media Source Pane */}
                <div className="relative flex min-h-[260px] flex-col justify-center overflow-hidden rounded-[16px] bg-white px-6 py-6 text-[#1e1e24] sm:min-h-[310px] sm:px-7">
                  {hasRealLocalMedia && asset.mediaKind === "VIDEO" ? (
                    <video
                      ref={videoRef}
                      src={asset.localMediaUrl}
                      playsInline
                      onTimeUpdate={(event) =>
                        setCurrentMs(
                          Math.round(event.currentTarget.currentTime * 1000)
                        )
                      }
                      onEnded={() => setIsPlaying(false)}
                      className="absolute inset-0 h-full w-full bg-black object-contain"
                    />
                  ) : (
                    <>
                      {hasRealLocalMedia && asset.mediaKind === "AUDIO" ? (
                        <audio
                          ref={audioRef}
                          src={asset.localMediaUrl}
                          onTimeUpdate={(event) =>
                            setCurrentMs(
                              Math.round(event.currentTarget.currentTime * 1000)
                            )
                          }
                          onEnded={() => setIsPlaying(false)}
                          className="sr-only"
                        />
                      ) : null}

                      <div className="space-y-3.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center rounded-full bg-[#f8dcff] px-2.5 py-1 text-[10px] font-semibold tracking-[0.03em] text-[#6f0d82]">
                            {hasRealLocalMedia
                              ? `AUDIO LOKAL · ${asset.format}`
                              : `PRATINJAU MEDIA · ${contextMeta.shortLabel.toUpperCase()}`}
                          </span>
                          <span className="inline-flex items-center rounded-full bg-[#f4f1f8] px-2.5 py-1 text-[10px] font-semibold text-[#52525b]">
                            {asset.mediaKind} · {asset.format}
                          </span>
                        </div>

                        <h2 className="text-[24px] font-extrabold leading-[1.15] tracking-[-0.02em] text-[#1e1e24] sm:text-[28px]">
                          {asset.title}
                        </h2>

                        {asset.contextId === "ipa_wujud" ? (
                          <span className="inline-flex items-center rounded-full bg-[#fdfb95] px-3 py-1 text-[13px] font-semibold text-[#4a4300]">
                            Padat → Cair → Gas
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full bg-[#fdfb95] px-3 py-1 text-[13px] font-semibold text-[#4a4300]">
                            {contextMeta.label}
                          </span>
                        )}

                        <p className="max-w-lg text-[13px] leading-relaxed text-[#6b6b76]">
                          {asset.description || contextMeta.hint}
                        </p>
                      </div>
                    </>
                  )}
                </div>

                {/* Honest Avatar BISINDO Slot matching Figma 498:1136 */}
                {avatarEnabled ? (
                  <div
                    data-vrm-model={activeVrmFile}
                    className="flex min-h-[220px] flex-col items-center justify-center gap-3 rounded-[16px] bg-[#262130] p-4 text-center md:min-h-[310px]"
                  >
                    <p className="text-[10px] font-bold tracking-[0.06em] text-[#fdfb95]">
                      SLOT AVATAR BISINDO (S1-16)
                    </p>

                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src="/images/studio/icon-av-play.svg"
                      alt=""
                      aria-hidden="true"
                      width={72}
                      height={72}
                      className="h-[72px] w-[72px] shrink-0"
                    />

                    <div className="space-y-1">
                      <p className="text-[12px] font-bold text-white">
                        Model {activeVrmLabel} · Pratinjau lokal
                      </p>
                      {activeModeMeta ? (
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${activeModeMeta.badgeClass}`}
                        >
                          {activeModeMeta.label}
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-[#3a3347] px-2.5 py-0.5 text-[10px] font-semibold text-[#e6deed]">
                          Posisi netral
                        </span>
                      )}
                      <p className="max-w-[200px] text-[11px] leading-relaxed text-[#cfc6d8]">
                        {activeCue
                          ? `Cue pratinjau aktif: ${activeCue.clip_id}`
                          : activeModeMeta
                            ? activeModeMeta.helper
                            : "Avatar menunggu segmen ucapan berikutnya pada posisi netral."}
                      </p>
                    </div>
                  </div>
                ) : null}
              </div>

              {/* Caption Overlay Strip matching Figma 498:1143 */}
              {captionsEnabled ? (
                <div className="flex flex-wrap items-center justify-between gap-2 bg-[#262130] px-5 py-3">
                  <p
                    aria-live="polite"
                    className={[
                      "min-w-0 flex-1 text-center font-semibold leading-snug text-white",
                      captionSize === "large"
                        ? "text-[16px] sm:text-[18px]"
                        : "text-[14px]",
                    ].join(" ")}
                  >
                    {!activeSegment
                      ? "Belum ada ucapan pada posisi waktu ini."
                      : activeSegment.mode === "unrecognized"
                        ? "Ucapan pada potongan ini tidak dapat dikenali (status gangguan)."
                        : `"${activeSegment.text_id}"`}
                  </p>
                  {!avatarEnabled && activeModeMeta ? (
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${activeModeMeta.badgeClass}`}
                    >
                      {activeModeMeta.label}
                    </span>
                  ) : null}
                </div>
              ) : null}

              {/* Interactive Controls matching Figma 498:1145 */}
              <div className="space-y-3 bg-[#1b1822] px-4 pt-3 pb-4 sm:px-5">
                <div className="space-y-1">
                  <label htmlFor="studio-player-scrubber" className="sr-only">
                    Geser posisi waktu pemutar
                  </label>
                  <input
                    id="studio-player-scrubber"
                    type="range"
                    min={0}
                    max={totalDurationMs}
                    step={100}
                    value={Math.min(totalDurationMs, currentMs)}
                    onChange={(event) =>
                      handleSeekToMs(Number(event.target.value))
                    }
                    className="h-2 w-full accent-[#fdfb95] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#f8dcff]"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleTogglePlay}
                      className="inline-flex min-h-10 items-center justify-center rounded-full bg-[#9312aa] px-4 text-[12px] font-bold text-white transition-colors hover:bg-[#7b0e8f]"
                    >
                      {isPlaying ? "Jeda" : "Putar"}
                    </button>

                    <button
                      type="button"
                      onClick={handleRepeatActiveSegment}
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[#262130] px-3.5 text-[12px] font-semibold text-white transition-colors hover:bg-[#352e42]"
                    >
                      <RefreshIcon className="h-3.5 w-3.5" />
                      <span>Ulangi segmen</span>
                    </button>

                    <span className="px-1 font-mono text-[12px] font-semibold text-[#e6deed]">
                      {formatDurationClock(currentMs)} /{" "}
                      {formatDurationClock(totalDurationMs)}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setSpeedIndex((prev) => (prev + 1) % SPEED_OPTIONS.length)
                      }
                      aria-label={`Kecepatan putar ${playbackRate} kali`}
                      className="inline-flex min-h-10 items-center rounded-full bg-[#262130] px-3 text-[12px] font-semibold text-[#f8dcff] transition-colors hover:bg-[#352e42]"
                    >
                      {playbackRate}x
                    </button>

                    <button
                      type="button"
                      aria-pressed={captionsEnabled}
                      onClick={() =>
                        updateVisualPreference({
                          captionsEnabled: !captionsEnabled,
                        })
                      }
                      className={[
                        "inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-[12px] font-bold transition-colors",
                        captionsEnabled
                          ? "bg-[#f8dcff] text-[#6f0d82]"
                          : "bg-[#262130] text-[#e6deed] hover:bg-[#352e42]",
                      ].join(" ")}
                    >
                      <CaptionIcon className="h-3.5 w-3.5" />
                      <span>CC</span>
                    </button>

                    {captionsEnabled ? (
                      <button
                        type="button"
                        aria-pressed={captionSize === "large"}
                        onClick={() =>
                          updateVisualPreference({
                            captionSize:
                              captionSize === "large" ? "normal" : "large",
                          })
                        }
                        className="inline-flex min-h-10 items-center rounded-full bg-[#262130] px-3 text-[12px] font-semibold text-[#e6deed] transition-colors hover:bg-[#352e42]"
                      >
                        {captionSize === "large" ? "Teks Besar" : "Teks Normal"}
                      </button>
                    ) : null}

                    <button
                      type="button"
                      aria-pressed={avatarEnabled}
                      onClick={() =>
                        updateVisualPreference({
                          avatarEnabled: !avatarEnabled,
                        })
                      }
                      className={[
                        "inline-flex min-h-10 items-center gap-1.5 rounded-full px-3 text-[12px] font-bold transition-colors",
                        avatarEnabled
                          ? "bg-[#f8dcff] text-[#6f0d82]"
                          : "bg-[#262130] text-[#e6deed] hover:bg-[#352e42]",
                      ].join(" ")}
                    >
                      <AccessibilityIcon className="h-3.5 w-3.5" />
                      <span>Avatar</span>
                    </button>

                    {avatarEnabled ? (
                      <button
                        type="button"
                        aria-pressed={avatarSize === "large"}
                        onClick={() =>
                          updateVisualPreference({
                            avatarSize:
                              avatarSize === "large" ? "normal" : "large",
                          })
                        }
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-[#262130] px-3 text-[12px] font-semibold text-[#e6deed] transition-colors hover:bg-[#352e42]"
                      >
                        <MaximizeIcon className="h-3.5 w-3.5" />
                        <span>{avatarSize === "large" ? "Normal" : "Perbesar"}</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            </section>

            {/* Character Bar matching Figma 498:1151 (zero em dash) */}
            <section
              aria-label="Pilih karakter avatar"
              className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] bg-white px-5 py-3.5 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)]"
            >
              <div className="space-y-0.5">
                <h2 className="text-[13px] font-bold text-[#1e1e24]">
                  Pilih karakter avatar
                </h2>
                <p className="text-[11px] text-[#6b6b76]">
                  Tampilan pribadi, tidak mengubah hasil media asli.
                </p>
              </div>

              <div
                role="group"
                aria-label="Ganti karakter avatar BISINDO"
                className="flex items-center gap-2"
              >
                {(
                  [
                    { id: "character_2" as const, label: "Wanita" },
                    { id: "character_1" as const, label: "Pria" },
                  ] as const
                ).map((option) => {
                  const selected = preferredAvatar === option.id
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() =>
                        updateVisualPreference({ preferredAvatar: option.id })
                      }
                      className={[
                        "min-h-10 rounded-full px-4 text-[12px] font-semibold transition-colors",
                        selected
                          ? "bg-[#f8dcff] text-[#6f0d82]"
                          : "bg-[#f7f7fa] text-[#52525b] hover:bg-[#efeaf5] hover:text-[#1e1e24]",
                      ].join(" ")}
                    >
                      {option.label}
                    </button>
                  )
                })}
              </div>
            </section>
          </div>

          {/* Right Column: Subtitle & Segmen Timeline matching Figma 498:1160 */}
          <aside
            aria-label="Daftar subtitle dan segmen"
            className="flex flex-col gap-3 rounded-[22px] bg-white p-5 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)]"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-bold text-[#1e1e24]">
                Subtitle &amp; Segmen
              </h2>
              <span className="inline-flex items-center rounded-full bg-[#fdf4ff] px-2.5 py-1 text-[11px] font-semibold text-[#6f0d82]">
                {manifest.segments.length} segmen
              </span>
            </div>

            <p className="text-[11px] leading-relaxed text-[#6b6b76]">
              Klik segmen mana pun untuk melompat langsung ke waktu tersebut.
            </p>

            <ol className="space-y-2.5">
              {manifest.segments.map((segment) => {
                const isActive = activeSegment?.segment_id === segment.segment_id
                const modeMeta = STUDIO_SEGMENT_MODE_META[segment.mode]
                const timeRange = `${formatDurationClock(segment.start_ms)} - ${formatDurationClock(segment.end_ms)}`
                return (
                  <li key={segment.segment_id}>
                    <button
                      type="button"
                      aria-current={isActive ? "true" : undefined}
                      onClick={() => handleSelectSegment(segment)}
                      className={[
                        "flex w-full flex-col gap-1.5 rounded-[14px] px-3.5 py-3 text-left transition-colors",
                        isActive
                          ? "bg-[#fdfb95] shadow-[0_6px_14px_-4px_rgba(74,67,0,0.14)]"
                          : "bg-[#f7f7fa] hover:bg-[#f2ecf7]",
                      ].join(" ")}
                    >
                      <div className="flex w-full flex-wrap items-center justify-between gap-2">
                        <span
                          className={[
                            "text-[10px] font-bold",
                            isActive ? "text-[#4a4300]" : "text-[#6f0d82]",
                          ].join(" ")}
                        >
                          {timeRange}
                          {isActive ? " · Aktif" : ""}
                        </span>
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${modeMeta.badgeClass}`}
                        >
                          {modeMeta.label}
                        </span>
                      </div>

                      <p
                        className={[
                          "text-[12px] leading-[1.45] text-[#1e1e24]",
                          isActive ? "font-semibold" : "font-normal",
                        ].join(" ")}
                      >
                        {segment.mode === "unrecognized"
                          ? "Ucapan tidak dapat dikenali pada potongan ini."
                          : segment.text_id}
                      </p>
                    </button>
                  </li>
                )
              })}
            </ol>
          </aside>
        </div>
      </div>

      {/* Delete Confirmation Dialog */}
      <Dialog
        open={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Hapus materi ini?"
        description={`"${asset.title}" akan dihapus dari koleksi pribadi lokal Anda.`}
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setDeleteOpen(false)}
            >
              Batal
            </Button>
            <Button variant="danger" size="sm" onClick={handleDeleteAsset}>
              Hapus materi
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-[#6b6b76]">
          Pada versi terintegrasi, penghapusan membersihkan file sumber, subtitle, dan manifest animasi secara permanen.
        </p>
      </Dialog>
    </AppShell>
  )
}
