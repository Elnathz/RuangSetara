"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react"
import { AppShell } from "@/components/layout/app-shell"
import {
  AccessibilityIcon,
  Alert,
  Button,
  CaptionIcon,
  Dialog,
  ErrorState,
  InputField,
  LoadingState,
  MaximizeIcon,
  RefreshIcon,
  TextareaField,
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
  STUDIO_SUPPORTED_RIG_VERSION,
  findActiveCueAtMs,
  findActiveSegmentAtMs,
  formatDurationClock,
  formatDurationHuman,
  formatFileSizeMb,
  type StudioManifest,
  type StudioManifestSegment,
} from "./contracts"
import {
  buildStudioLoginRedirectHref,
  deleteStudioAsset,
  fetchStudioManifest,
  formatStudioDateLabel,
  getStudioAssetDetail,
  getStudioDisplayStatusMeta,
  getStudioErrorFriendlyMessage,
  isStudioUuid,
  patchStudioAsset,
  retryStudioAsset,
  shouldPollStudioAsset,
  validateStudioMetadataInput,
  type ServerStudioAssetDetail,
} from "./studio-api"

export interface StudioPlayerViewProps {
  assetId: string
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5] as const
const POLL_INTERVAL_MS = 4_000

export function StudioPlayerView({ assetId }: StudioPlayerViewProps) {
  const router = useRouter()
  const isValidId = isStudioUuid(assetId)

  const prefs = useSyncExternalStore(
    subscribePreferences,
    getPreferencesSnapshot,
    getServerPreferencesSnapshot
  )

  const [asset, setAsset] = useState<ServerStudioAssetDetail | null>(null)
  const [loadedAssetId, setLoadedAssetId] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<{
    code: string
    message: string
  } | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)

  const [manifest, setManifest] = useState<StudioManifest | null>(null)
  const [manifestLoadedFor, setManifestLoadedFor] = useState<string | null>(null)
  const [manifestError, setManifestError] = useState<string | null>(null)
  const [manifestNonce, setManifestNonce] = useState(0)

  // Local accessibility preference overrides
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

  // Playback state (used when real manifest is available)
  const [isPlaying, setIsPlaying] = useState(false)
  const [currentMs, setCurrentMs] = useState(0)
  const [speedIndex, setSpeedIndex] = useState(1)

  // Edit metadata dialog (PATCH /api/v1/studio/assets/[id])
  const [editOpen, setEditOpen] = useState(false)
  const [editTitle, setEditTitle] = useState("")
  const [editTopic, setEditTopic] = useState("")
  const [editDescription, setEditDescription] = useState("")
  const [editError, setEditError] = useState<string | null>(null)
  const [editSaving, setEditSaving] = useState(false)

  // Delete confirmation dialog (DELETE /api/v1/studio/assets/[id])
  const [deleteOpen, setDeleteOpen] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState<string | null>(null)

  // Retry & notice state
  const [retrying, setRetrying] = useState(false)
  const [statusNotice, setStatusNotice] = useState<{
    tone: "info" | "success" | "warning" | "error"
    title: string
    description: string
  } | null>(null)

  // Initial & manual reload of GET /api/v1/studio/assets/[id]
  useEffect(() => {
    if (!isValidId) return
    const controller = new AbortController()

    void getStudioAssetDetail(assetId, { signal: controller.signal }).then(
      (res) => {
        if (controller.signal.aborted || (!res.ok && res.code === "ABORTED")) {
          return
        }
        if (!res.ok) {
          if (res.status === 401 || res.code === "AUTH_REQUIRED") {
            router.replace(
              buildStudioLoginRedirectHref(
                `/studio/${encodeURIComponent(assetId)}`
              )
            )
            return
          }
          setLoadError({ code: res.code, message: res.message })
          setAsset(null)
          setLoadedAssetId(assetId)
          return
        }
        setAsset(res.data)
        setLoadError(null)
        setLoadedAssetId(assetId)
      }
    )

    return () => {
      controller.abort()
    }
  }, [assetId, isValidId, reloadNonce, router])

  // Auto-poll every 4s only while asset is uploading / queued / processing
  const assetStatus = asset?.status ?? null
  useEffect(() => {
    if (!isValidId || !assetStatus || !shouldPollStudioAsset(assetStatus)) {
      return
    }
    let active = true
    let inFlightController: AbortController | null = null

    const timer = window.setInterval(() => {
      inFlightController?.abort()
      const controller = new AbortController()
      inFlightController = controller
      void getStudioAssetDetail(assetId, { signal: controller.signal }).then(
        (res) => {
          if (!active || controller.signal.aborted) return
          if (!res.ok) {
            if (res.status === 401 || res.code === "AUTH_REQUIRED") {
              router.replace(
                buildStudioLoginRedirectHref(
                  `/studio/${encodeURIComponent(assetId)}`
                )
              )
            }
            return
          }
          setAsset(res.data)
        }
      )
    }, POLL_INTERVAL_MS)

    return () => {
      active = false
      inFlightController?.abort()
      window.clearInterval(timer)
    }
  }, [assetId, assetStatus, isValidId, router])

  // Fetch real playback manifest when server asset status is ready
  const manifestKey = `${assetId}|${manifestNonce}`
  useEffect(() => {
    if (!isValidId || assetStatus !== "ready") return
    const controller = new AbortController()

    void fetchStudioManifest(assetId, { signal: controller.signal }).then(
      (res) => {
        if (controller.signal.aborted || (!res.ok && res.code === "ABORTED")) {
          return
        }
        if (!res.ok) {
          if (res.status === 401 || res.code === "AUTH_REQUIRED") {
            router.replace(
              buildStudioLoginRedirectHref(
                `/studio/${encodeURIComponent(assetId)}`
              )
            )
            return
          }
          setManifest(null)
          setManifestError(
            res.status === 404
              ? "Endpoint manifest pemutaran (/manifest) belum aktif di server ini. Integrasi pemutaran penuh dan avatar 3D VRM disambungkan pada tahap S2-11 & S2-13."
              : res.message
          )
          setManifestLoadedFor(manifestKey)
          return
        }
        setManifest(res.data)
        setManifestError(null)
        setManifestLoadedFor(manifestKey)
      }
    )

    return () => {
      controller.abort()
    }
  }, [assetId, assetStatus, isValidId, manifestKey, router])

  const playbackRate = SPEED_OPTIONS[speedIndex]
  const totalDurationMs =
    manifest?.duration_ms ?? asset?.duration_ms ?? 0

  // Manifest timeline clock (only active when a real manifest is loaded)
  useEffect(() => {
    if (!isPlaying || !manifest || totalDurationMs <= 0) return
    const tickMs = 100
    const timer = window.setInterval(() => {
      setCurrentMs((prev) => {
        const next = prev + tickMs * playbackRate
        if (next >= totalDurationMs) {
          setIsPlaying(false)
          return totalDurationMs
        }
        return next
      })
    }, tickMs)
    return () => window.clearInterval(timer)
  }, [isPlaying, manifest, playbackRate, totalDurationMs])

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
      setStatusNotice({
        tone: "warning",
        title: "Penyimpanan lokal terbatas",
        description:
          "Preferensi tampilan diterapkan pada pemutar ini, tetapi penyimpanan lokal browser tidak tersedia.",
      })
    }
  }

  function handleOpenEdit() {
    if (!asset) return
    setEditTitle(asset.title)
    setEditTopic(asset.topic ?? "")
    setEditDescription(asset.description ?? "")
    setEditError(null)
    setEditOpen(true)
  }

  async function handleSaveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!asset) return
    setEditError(null)

    const validated = validateStudioMetadataInput({
      title: editTitle,
      topic: editTopic,
      description: editDescription,
    })
    if (!validated.ok) {
      setEditError(validated.message)
      return
    }

    setEditSaving(true)
    const res = await patchStudioAsset(asset.asset_id, validated.data)
    setEditSaving(false)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        router.replace(
          buildStudioLoginRedirectHref(`/studio/${encodeURIComponent(assetId)}`)
        )
        return
      }
      setEditError(res.message)
      return
    }

    setAsset((prev) =>
      prev
        ? {
            ...prev,
            title: res.data.title,
            topic: res.data.topic,
            description: res.data.description,
            updated_at: res.data.updated_at,
          }
        : prev
    )
    setEditOpen(false)
    setStatusNotice({
      tone: "success",
      title: "Informasi materi diperbarui",
      description: `Perubahan metadata untuk "${res.data.title}" berhasil disimpan.`,
    })
  }

  async function handleDeleteAsset() {
    if (!asset) return
    setDeleting(true)
    setDeleteError(null)
    const res = await deleteStudioAsset(asset.asset_id)
    setDeleting(false)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        router.replace(
          buildStudioLoginRedirectHref(`/studio/${encodeURIComponent(assetId)}`)
        )
        return
      }
      setDeleteError(res.message)
      return
    }

    // Per studio-v1.md: immediately close player access and display deleting status.
    setIsPlaying(false)
    setAsset((prev) =>
      prev ? { ...prev, status: res.data.status, can_retry: false } : prev
    )
    setDeleteOpen(false)
  }

  async function handleRetryProcessing() {
    if (!asset || !asset.can_retry || retrying) return
    setRetrying(true)
    setStatusNotice(null)
    const res = await retryStudioAsset(asset.asset_id)
    setRetrying(false)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        router.replace(
          buildStudioLoginRedirectHref(`/studio/${encodeURIComponent(assetId)}`)
        )
        return
      }
      setStatusNotice({
        tone: "error",
        title: "Belum dapat memulai proses ulang",
        description:
          res.status === 404
            ? "Endpoint proses ulang Studio (/retry) belum aktif di server ini."
            : res.message,
      })
      return
    }

    setAsset((prev) =>
      prev ? { ...prev, status: res.data.status, can_retry: false } : prev
    )
    setStatusNotice({
      tone: "success",
      title: "Pemrosesan ulang dijadwalkan",
      description: "Materi kembali masuk antrean pemrosesan Studio.",
    })
  }

  function handleTogglePlay() {
    if (!manifest || totalDurationMs <= 0) return
    if (!isPlaying && currentMs >= totalDurationMs) {
      setCurrentMs(0)
    }
    setIsPlaying((prev) => !prev)
  }

  function handleSeekToMs(targetMs: number, autoPlay = false) {
    const clamped = Math.max(0, Math.min(totalDurationMs, Math.round(targetMs)))
    setCurrentMs(clamped)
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

  if (!isValidId) {
    return (
      <AppShell
        title="ID materi tidak valid"
        breadcrumb="Studio / Tidak Valid"
        hidePageHeader
        activeNav="/studio"
      >
        <ErrorState
          title="ID materi Studio tidak valid"
          description={`Tautan "${assetId}" bukan ID materi Studio yang valid. Pilih materi dari koleksi pribadi Anda.`}
          onRetry={() => router.push("/studio")}
          retryLabel="Kembali ke Koleksi Studio"
        />
      </AppShell>
    )
  }

  const isLoadingDetail = loadedAssetId !== assetId && !loadError
  if (isLoadingDetail) {
    return (
      <AppShell
        title="Memuat materi Studio"
        breadcrumb="Studio / Memuat..."
        hidePageHeader
        activeNav="/studio"
      >
        <LoadingState label="Memuat detail materi Studio..." rows={4} />
      </AppShell>
    )
  }

  if (loadError || !asset) {
    const isNotFound = loadError?.code === "RESOURCE_NOT_FOUND"
    return (
      <AppShell
        title={isNotFound ? "Materi tidak ditemukan" : "Gagal memuat materi"}
        breadcrumb="Studio / Detail Materi"
        hidePageHeader
        activeNav="/studio"
      >
        <ErrorState
          title={
            isNotFound
              ? "Materi Studio tidak ditemukan"
              : "Gagal memuat detail materi Studio"
          }
          description={
            loadError?.message ??
            "Informasi materi tidak dapat dimuat dari server saat ini."
          }
          onRetry={() => {
            if (isNotFound) {
              router.push("/studio")
            } else {
              setLoadError(null)
              setLoadedAssetId(null)
              setReloadNonce((prev) => prev + 1)
            }
          }}
          retryLabel={isNotFound ? "Kembali ke Koleksi Studio" : "Coba lagi"}
        />
      </AppShell>
    )
  }

  const contextMeta = getLearningContextMeta(asset.context_id)
  const statusMeta = getStudioDisplayStatusMeta(asset.status, asset.job?.status)
  const mediaKind = asset.source_format === "MP4" ? "VIDEO" : "AUDIO"
  const durationLabel =
    typeof asset.duration_ms === "number" && asset.duration_ms > 0
      ? formatDurationHuman(asset.duration_ms / 1000)
      : null

  // Deleting state per studio-v1.md: close player access and display deleting notice
  if (asset.status === "deleting") {
    return (
      <AppShell
        title={asset.title}
        breadcrumb={`Studio / Koleksi Pribadi / ${asset.title}`}
        hidePageHeader
        activeNav="/studio"
      >
        <div className="space-y-6">
          <header className="space-y-2">
            <span
              className={`inline-flex items-center rounded-full px-3 py-1 text-[11px] font-semibold ${statusMeta.badgeClass}`}
            >
              {statusMeta.label}
            </span>
            <h1 className="text-[24px] font-bold text-[#1e1e24] sm:text-[26px]">
              {asset.title}
            </h1>
          </header>

          <Alert
            tone="info"
            title="Materi sedang dihapus"
            description="Akses pemutar ditutup karena materi ini sedang dalam proses penghapusan permanen beserta berkas sumber dan manifest hasilnya."
            action={
              <Link
                href="/studio"
                className="inline-flex min-h-10 items-center rounded-full bg-[#9312aa] px-4 text-[12px] font-semibold text-white hover:bg-[#7b0e8f]"
              >
                Kembali ke Koleksi Studio
              </Link>
            }
          />
        </div>
      </AppShell>
    )
  }

  // Non-ready states (uploading / queued / processing / failed) per studio-v1.md
  if (asset.status !== "ready") {
    const isPausedOrQueued =
      asset.status === "queued" || asset.job?.status === "paused"

    return (
      <AppShell
        title={asset.title}
        breadcrumb={`Studio / Koleksi Pribadi / ${asset.title}`}
        hidePageHeader
        activeNav="/studio"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleOpenEdit}
              className="inline-flex min-h-10 items-center rounded-full border border-[#e3dce7] bg-white px-4 text-[12px] font-semibold text-[#1e1e24] hover:bg-[#fdf4ff]"
            >
              Ubah info
            </button>
            <Link
              href="/studio"
              className="inline-flex min-h-10 items-center rounded-full border border-[#e3dce7] bg-white px-4 text-[12px] font-semibold text-[#1e1e24] hover:bg-[#fdf4ff]"
            >
              Kembali ke Koleksi
            </Link>
          </div>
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
                Konteks terkunci: {contextMeta.label}
              </span>
            </div>
            <h1 className="text-[24px] font-bold text-[#1e1e24] sm:text-[26px]">
              {asset.title}
            </h1>
            <p className="text-[13px] text-[#6b6b76]">
              {mediaKind} · {asset.source_format}
              {durationLabel ? ` · ${durationLabel}` : ""} ·{" "}
              {formatFileSizeMb(asset.bytes)} ·{" "}
              {formatStudioDateLabel(asset.created_at)}
            </p>
            {asset.description ? (
              <p className="max-w-2xl text-[13px] leading-relaxed text-[#52525b]">
                {asset.description}
              </p>
            ) : null}
          </header>

          {statusNotice ? (
            <Alert
              tone={statusNotice.tone}
              title={statusNotice.title}
              description={statusNotice.description}
            />
          ) : null}

          {asset.status === "failed" ? (
            <Alert
              tone="error"
              title={
                asset.job?.error_code
                  ? `Pemrosesan gagal (${asset.job.error_code})`
                  : "Pemrosesan materi gagal"
              }
              description={getStudioErrorFriendlyMessage(asset.job?.error_code)}
              action={
                <div className="flex flex-wrap gap-2">
                  {asset.can_retry ? (
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={retrying}
                      onClick={() => void handleRetryProcessing()}
                    >
                      {retrying ? "Menjadwalkan..." : "Coba proses ulang"}
                    </Button>
                  ) : (
                    <Link
                      href="/studio/upload"
                      className="inline-flex min-h-10 items-center rounded-full bg-[#9312aa] px-4 text-[12px] font-semibold text-white hover:bg-[#7b0e8f]"
                    >
                      Unggah file baru
                    </Link>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setDeleteError(null)
                      setDeleteOpen(true)
                    }}
                  >
                    Hapus materi
                  </Button>
                </div>
              }
            />
          ) : (
            <section className="space-y-4 rounded-[22px] bg-white p-6 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-[16px] font-bold text-[#1e1e24]">
                  {asset.status === "uploading"
                    ? "Menunggu berkas unggahan"
                    : isPausedOrQueued
                      ? "Menunggu giliran pemrosesan"
                      : "Tahapan pemrosesan Studio"}
                </h2>
                {asset.job?.progress !== null &&
                asset.job?.progress !== undefined ? (
                  <span className="rounded-full bg-[#f8dcff] px-3 py-1 text-[12px] font-bold text-[#6f0d82]">
                    {asset.job.progress}%
                  </span>
                ) : null}
              </div>

              {asset.status === "uploading" ? (
                <p className="text-[13px] leading-relaxed text-[#52525b]">
                  Reservasi unggahan sebesar {formatFileSizeMb(asset.bytes)}{" "}
                  telah tercatat di server. Pemrosesan akan dimulai otomatis setelah transfer berkas selesai diverifikasi.
                </p>
              ) : null}

              <ol className="space-y-2">
                {STUDIO_STAGE_ORDER.map((stage, idx) => {
                  const currentIdx = asset.job?.stage
                    ? STUDIO_STAGE_ORDER.indexOf(asset.job.stage)
                    : -1
                  const done = currentIdx > idx
                  const active = currentIdx === idx && !isPausedOrQueued
                  return (
                    <li
                      key={stage}
                      className={[
                        "flex items-center justify-between gap-2 rounded-[12px] px-4 py-2.5 text-[13px]",
                        active
                          ? "bg-[#f8dcff] font-bold text-[#6f0d82]"
                          : done
                            ? "bg-[#dcfce7] font-semibold text-[#15803d]"
                            : "bg-[#f7f7fa] text-[#52525b]",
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
                  Status diperbarui otomatis setiap 4 detik selama materi masih diproses.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setReloadNonce((prev) => prev + 1)}
                  >
                    <RefreshIcon className="h-3.5 w-3.5" />
                    <span>Periksa ulang status</span>
                  </Button>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setDeleteError(null)
                      setDeleteOpen(true)
                    }}
                  >
                    Hapus materi
                  </Button>
                </div>
              </div>
            </section>
          )}
        </div>

        {/* Edit & Delete dialogs shared below */}
        {renderEditAndDeleteDialogs()}
      </AppShell>
    )
  }

  // Ready state: fetch real manifest and render player or honest unavailable notice
  const isLoadingManifest = manifestLoadedFor !== manifestKey && !manifestError
  const activeSegment = manifest
    ? findActiveSegmentAtMs(manifest.segments, currentMs)
    : null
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
  const isRigCompatible =
    !manifest || manifest.rig_version === STUDIO_SUPPORTED_RIG_VERSION

  const playerStageColumns = avatarEnabled
    ? avatarSize === "large"
      ? "md:grid-cols-[minmax(0,1fr)_280px]"
      : "md:grid-cols-[minmax(0,1fr)_230px]"
    : "md:grid-cols-1"

  function renderEditAndDeleteDialogs() {
    if (!asset) return null
    return (
      <>
        <Dialog
          open={editOpen}
          onClose={() => {
            if (!editSaving) setEditOpen(false)
          }}
          title="Ubah informasi materi"
          description="Perbarui judul, topik, atau deskripsi materi. Konteks BISINDO tetap terkunci."
          footer={
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={editSaving}
                onClick={() => setEditOpen(false)}
              >
                Batal
              </Button>
              <Button
                type="submit"
                form="form-edit-studio-detail"
                variant="primary"
                size="sm"
                disabled={editSaving}
              >
                {editSaving ? "Menyimpan..." : "Simpan perubahan"}
              </Button>
            </>
          }
        >
          <form
            id="form-edit-studio-detail"
            onSubmit={(event) => void handleSaveEdit(event)}
            noValidate
            className="space-y-4"
          >
            {editError ? (
              <Alert
                tone="error"
                title="Gagal memperbarui materi"
                description={editError}
              />
            ) : null}

            <p className="rounded-xl bg-[#fdf4ff] px-3.5 py-2 text-xs font-semibold text-[#6f0d82]">
              Konteks terkunci: {contextMeta.label}
            </p>

            <InputField
              id="studio-detail-edit-title"
              label="Judul materi"
              required
              maxLength={120}
              value={editTitle}
              onChange={(event) => {
                setEditTitle(event.target.value)
                if (editError) setEditError(null)
              }}
            />

            <InputField
              id="studio-detail-edit-topic"
              label="Topik (opsional)"
              maxLength={100}
              value={editTopic}
              onChange={(event) => {
                setEditTopic(event.target.value)
                if (editError) setEditError(null)
              }}
            />

            <TextareaField
              id="studio-detail-edit-description"
              label="Deskripsi singkat (opsional)"
              rows={3}
              maxLength={500}
              value={editDescription}
              onChange={(event) => {
                setEditDescription(event.target.value)
                if (editError) setEditError(null)
              }}
            />
          </form>
        </Dialog>

        <Dialog
          open={deleteOpen}
          onClose={() => {
            if (!deleting) setDeleteOpen(false)
          }}
          title="Hapus materi ini?"
          description={`"${asset.title}" akan ditandai untuk dihapus permanen dari koleksi pribadi Anda.`}
          footer={
            <>
              <Button
                variant="ghost"
                size="sm"
                disabled={deleting}
                onClick={() => setDeleteOpen(false)}
              >
                Batal
              </Button>
              <Button
                variant="danger"
                size="sm"
                disabled={deleting}
                onClick={() => void handleDeleteAsset()}
              >
                {deleting ? "Menghapus..." : "Hapus materi"}
              </Button>
            </>
          }
        >
          {deleteError ? (
            <Alert
              tone="error"
              title="Gagal menghapus materi"
              description={deleteError}
            />
          ) : (
            <p className="text-sm leading-relaxed text-[#6b6b76]">
              Penghapusan membersihkan berkas sumber, subtitle, dan manifest gerakan serta langsung menutup akses pemutar.
            </p>
          )}
        </Dialog>
      </>
    )
  }

  return (
    <AppShell
      title={asset.title}
      breadcrumb={`Studio / Koleksi Pribadi / ${asset.title}`}
      hidePageHeader
      activeNav="/studio"
    >
      <div className="space-y-5">
        {/* Header matching Figma 498:1112 */}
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
            <p className="text-[12px] text-[#6b6b76]">
              {mediaKind} · {asset.source_format}
              {durationLabel ? ` · ${durationLabel}` : ""} ·{" "}
              {formatFileSizeMb(asset.bytes)} ·{" "}
              {formatStudioDateLabel(asset.created_at)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={handleOpenEdit}
              className="inline-flex min-h-10 items-center justify-center rounded-full border border-[#e3dce7] bg-white px-4 text-[12px] font-semibold text-[#1e1e24] transition-colors hover:bg-[#fdf4ff]"
            >
              Ubah info
            </button>
            <Link
              href="/studio"
              className="inline-flex min-h-10 items-center justify-center rounded-full border border-[#e3dce7] bg-white px-4 text-[12px] font-semibold text-[#1e1e24] transition-colors hover:bg-[#fdf4ff]"
            >
              Kembali ke Koleksi
            </Link>
            <button
              type="button"
              onClick={() => {
                setDeleteError(null)
                setDeleteOpen(true)
              }}
              className="inline-flex min-h-10 items-center justify-center rounded-full border border-[#fca5a5] bg-white px-4 text-[12px] font-semibold text-[#b91c1c] transition-colors hover:bg-[#fee2e2]"
            >
              Hapus materi
            </button>
          </div>
        </header>

        {statusNotice ? (
          <Alert
            tone={statusNotice.tone}
            title={statusNotice.title}
            description={statusNotice.description}
          />
        ) : null}

        {isLoadingManifest ? (
          <LoadingState label="Memuat manifest pemutaran Studio..." rows={4} />
        ) : !manifest ? (
          <Alert
            tone="info"
            title="Manifest pemutaran belum tersedia di server"
            description={
              manifestError ??
              "Aset sudah berstatus siap, tetapi manifest subtitle dan antrean isyarat belum dapat diambil dari server."
            }
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setManifestError(null)
                  setManifestNonce((prev) => prev + 1)
                }}
              >
                <RefreshIcon className="h-3.5 w-3.5" />
                <span>Muat ulang manifest</span>
              </Button>
            }
          />
        ) : (
          <>
            {!isRigCompatible ? (
              <Alert
                tone="warning"
                title="Versi rig avatar tidak cocok"
                description={`Manifest menggunakan rig "${manifest.rig_version}", sedangkan pemutar mendukung "${STUDIO_SUPPORTED_RIG_VERSION}". Subtitle Bahasa Indonesia tetap ditampilkan.`}
              />
            ) : null}

            {/* Player Grid matching Figma 498:1125 */}
            <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_350px] xl:items-start">
              {/* Left Column: Media & Avatar Frame + Character Bar */}
              <div className="min-w-0 space-y-4">
                <section
                  aria-label="Pemutar materi, avatar BISINDO, dan subtitle"
                  className="overflow-hidden rounded-[22px] bg-[#1b1822] text-white shadow-[0_12px_32px_-4px_rgba(36,18,54,0.08),0_2px_6px_0_rgba(36,18,54,0.04)]"
                >
                  <div
                    className={`grid gap-3.5 p-4 sm:p-[18px] ${playerStageColumns}`}
                  >
                    {/* Media Summary Pane */}
                    <div className="relative flex min-h-[260px] flex-col justify-center overflow-hidden rounded-[16px] bg-white px-6 py-6 text-[#1e1e24] sm:min-h-[310px] sm:px-7">
                      <div className="space-y-3.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center rounded-full bg-[#f8dcff] px-2.5 py-1 text-[10px] font-semibold tracking-[0.03em] text-[#6f0d82]">
                            MANIFEST v{manifest.result_version} ·{" "}
                            {contextMeta.shortLabel.toUpperCase()}
                          </span>
                          <span className="inline-flex items-center rounded-full bg-[#f4f1f8] px-2.5 py-1 text-[10px] font-semibold text-[#52525b]">
                            {mediaKind} · {asset.source_format}
                          </span>
                        </div>

                        <h2 className="text-[24px] font-extrabold leading-[1.15] tracking-[-0.02em] text-[#1e1e24] sm:text-[28px]">
                          {asset.title}
                        </h2>

                        <span className="inline-flex items-center rounded-full bg-[#fdfb95] px-3 py-1 text-[13px] font-semibold text-[#4a4300]">
                          {contextMeta.label}
                        </span>

                        <p className="max-w-lg text-[13px] leading-relaxed text-[#6b6b76]">
                          {asset.description || contextMeta.hint}
                        </p>
                      </div>
                    </div>

                    {/* Avatar BISINDO Slot (S2-13 VRM binding target) */}
                    {avatarEnabled ? (
                      <div
                        data-vrm-model={activeVrmFile}
                        className="flex min-h-[220px] flex-col items-center justify-center gap-3 rounded-[16px] bg-[#262130] p-4 text-center md:min-h-[310px]"
                      >
                        <p className="text-[10px] font-bold tracking-[0.06em] text-[#fdfb95]">
                          SLOT AVATAR BISINDO (S2-13)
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
                            Model {activeVrmLabel}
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
                            {!isRigCompatible
                              ? "Rig tidak kompatibel. Subtitle tetap aktif."
                              : activeCue
                                ? `Cue aktif: ${activeCue.clip_id}`
                                : activeModeMeta
                                  ? activeModeMeta.helper
                                  : "Avatar menunggu segmen ucapan berikutnya pada posisi netral."}
                          </p>
                        </div>
                      </div>
                    ) : null}
                  </div>

                  {/* Caption Strip */}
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

                  {/* Interactive Controls */}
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
                            setSpeedIndex(
                              (prev) => (prev + 1) % SPEED_OPTIONS.length
                            )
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
                            {captionSize === "large"
                              ? "Teks Besar"
                              : "Teks Normal"}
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
                            <span>
                              {avatarSize === "large" ? "Normal" : "Perbesar"}
                            </span>
                          </button>
                        ) : null}
                      </div>
                    </div>
                  </div>
                </section>

                {/* Character Bar */}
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
                            updateVisualPreference({
                              preferredAvatar: option.id,
                            })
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

              {/* Right Column: Subtitle & Segmen Timeline */}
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
                    const isActive =
                      activeSegment?.segment_id === segment.segment_id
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
          </>
        )}
      </div>

      {renderEditAndDeleteDialogs()}
    </AppShell>
  )
}
