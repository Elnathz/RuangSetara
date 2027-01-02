"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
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
  VolumeOffIcon,
  VolumeOnIcon,
} from "@/components/ui"
import {
  getPreferencesSnapshot,
  getServerPreferencesSnapshot,
  saveLocalPreferences,
  subscribePreferences,
  type AvatarCharacterOption,
  type VisualScaleOption,
} from "@/features/auth/accessibility-preferences"
import {
  getAccountSessionSnapshot,
  getServerAccountSessionSnapshot,
  patchMyProfile,
  subscribeAccountSession,
} from "@/features/auth/account-session"
import { buildCueSequenceFromStudioManifest } from "@/features/avatar/cue-sequencer"
import { getLearningContextMeta } from "@/features/live/contracts"
import {
  STUDIO_SEGMENT_MODE_META,
  STUDIO_STAGE_LABELS,
  STUDIO_STAGE_ORDER,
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
import { StudioAvatarStage } from "./studio-avatar-stage"
import {
  buildStudioMediaUrl,
  checkStudioManifestCompatibility,
  collectPrefetchClipIds,
  createStudioClipCache,
  createStudioMediaPlaybackController,
  findActiveCueBinary,
  findActiveSegmentBinary,
  resolveRepeatSegmentTargetMs,
  resolveStudioPlaybackPresentation,
  shouldRunManifestFallbackClock,
  type StudioClipCacheSnapshot,
  type StudioMediaPlaybackController,
  type StudioPlaybackState,
} from "./studio-player-sync"

export interface StudioPlayerViewProps {
  assetId: string
}

const SPEED_OPTIONS = [0.75, 1, 1.25, 1.5] as const
const POLL_INTERVAL_MS = 4_000
const KEYBOARD_SEEK_STEP_MS = 5_000

const EMPTY_CLIP_SNAPSHOT: StudioClipCacheSnapshot = {
  clipsById: {},
  statusByClipId: {},
  loadingClipIds: [],
  missingClipIds: [],
  mismatchClipIds: [],
}

type VideoFrameCapableElement = HTMLVideoElement & {
  requestVideoFrameCallback?: (
    callback: (now: number, metadata: { mediaTime: number }) => void
  ) => number
  cancelVideoFrameCallback?: (handle: number) => void
}

export function StudioPlayerView({ assetId }: StudioPlayerViewProps) {
  const router = useRouter()
  const isValidId = isStudioUuid(assetId)

  const session = useSyncExternalStore(
    subscribeAccountSession,
    getAccountSessionSnapshot,
    getServerAccountSessionSnapshot
  )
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
  const [localSoundEnabled, setLocalSoundEnabled] = useState<boolean | null>(
    null
  )
  const [localAvatarSize, setLocalAvatarSize] =
    useState<VisualScaleOption | null>(null)
  const [localCaptionSize, setLocalCaptionSize] =
    useState<VisualScaleOption | null>(null)
  const [localPreferredAvatar, setLocalPreferredAvatar] =
    useState<AvatarCharacterOption | null>(null)

  const avatarEnabled = localAvatarEnabled ?? prefs.avatarEnabled
  const captionsEnabled = localCaptionsEnabled ?? prefs.captionsEnabled
  const soundEnabled = localSoundEnabled ?? prefs.soundEnabled
  const avatarSize = localAvatarSize ?? prefs.avatarSize
  const captionSize = localCaptionSize ?? prefs.captionSize
  const preferredAvatar = localPreferredAvatar ?? prefs.preferredAvatar

  // Playback state (single source of truth: real HTMLMediaElement when present, manifest clock fallback strictly in fallback mode)
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null)
  const playbackControllerRef = useRef<StudioMediaPlaybackController | null>(
    null
  )
  const [playbackState, setPlaybackState] = useState<StudioPlaybackState>({
    mediaLoadState: "idle",
    mediaDurationMs: null,
    isPlaying: false,
    isBuffering: false,
    pendingPlay: false,
    pendingSeekMs: null,
    currentMs: 0,
    seekTargetMs: null,
    seekNonce: 0,
    playBlocked: false,
  })
  const [speedIndex, setSpeedIndex] = useState(1)
  const [mediaReloadNonce, setMediaReloadNonce] = useState(0)
  const [avatarEngineFallback, setAvatarEngineFallback] = useState(false)

  const {
    mediaLoadState,
    mediaDurationMs,
    isPlaying,
    isBuffering,
    pendingPlay,
    currentMs,
  } = playbackState
  const seekState = useMemo(
    () => ({
      targetMs: playbackState.seekTargetMs,
      nonce: playbackState.seekNonce,
    }),
    [playbackState.seekNonce, playbackState.seekTargetMs]
  )

  // Clip cache & prefetch snapshot (per library_version)
  const clipCacheRef = useRef(createStudioClipCache())
  const [clipSnapshot, setClipSnapshot] =
    useState<StudioClipCacheSnapshot>(EMPTY_CLIP_SNAPSHOT)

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
  const totalDurationMs = useMemo(() => {
    const candidates = [
      manifest?.duration_ms ?? 0,
      mediaDurationMs ?? 0,
      asset?.duration_ms ?? 0,
    ].filter((val) => Number.isFinite(val) && val > 0)
    return candidates.length > 0 ? Math.max(...candidates) : 0
  }, [asset?.duration_ms, manifest?.duration_ms, mediaDurationMs])

  const manifestCompatibility = useMemo(
    () => checkStudioManifestCompatibility(manifest),
    [manifest]
  )

  const cueSequence = useMemo(() => {
    if (!manifest || !manifestCompatibility.canPlayCues) return null
    return buildCueSequenceFromStudioManifest(manifest)
  }, [manifest, manifestCompatibility.canPlayCues])

  const mediaUrl = useMemo(() => {
    if (!asset || asset.status !== "ready") return null
    const base = buildStudioMediaUrl(asset.asset_id)
    if (!base) return null
    return mediaReloadNonce > 0 ? `${base}?reload=${mediaReloadNonce}` : base
  }, [asset, mediaReloadNonce])

  const activeSegment = useMemo(
    () => (manifest ? findActiveSegmentBinary(manifest.segments, currentMs) : null),
    [manifest, currentMs]
  )
  const activeCue = useMemo(
    () => findActiveCueBinary(activeSegment, currentMs),
    [activeSegment, currentMs]
  )

  const getPlaybackController = useCallback(() => {
    if (!playbackControllerRef.current) {
      playbackControllerRef.current = createStudioMediaPlaybackController({
        onStateChange: (next) => {
          setPlaybackState(next)
        },
        onPlayBlocked: () => {
          setStatusNotice({
            tone: "warning",
            title: "Pemutaran tertahan browser",
            description:
              "Browser memblokir pemutaran otomatis. Tekan tombol Putar sekali lagi untuk memulai media.",
          })
        },
      })
    }
    playbackControllerRef.current.syncContext({
      hasMediaUrl: Boolean(mediaUrl),
      manifestDurationMs: manifest?.duration_ms ?? 0,
      assetDurationMs: asset?.duration_ms ?? 0,
      playbackRate,
    })
    return playbackControllerRef.current
  }, [asset?.duration_ms, manifest?.duration_ms, mediaUrl, playbackRate])

  // Keep controller & HTMLMediaElement playbackRate synchronized
  useEffect(() => {
    getPlaybackController()
    const el = mediaRef.current
    if (!el) return
    el.playbackRate = playbackRate
  }, [getPlaybackController, playbackRate, mediaUrl])

  // Prefetch active + upcoming segment clips into in-memory cache
  const prefetchSignature = useMemo(() => {
    if (!manifest || !manifestCompatibility.canPlayCues) return ""
    const ids = collectPrefetchClipIds(manifest.segments, currentMs, 2)
    return `${manifest.library_version}|${ids.join(",")}`
  }, [manifest, manifestCompatibility.canPlayCues, currentMs])

  useEffect(() => {
    if (!manifest || !manifestCompatibility.canPlayCues || !prefetchSignature) {
      return
    }
    const ids = collectPrefetchClipIds(manifest.segments, currentMs, 2)
    if (ids.length === 0) return

    const controller = new AbortController()
    const cache = clipCacheRef.current
    void cache
      .ensureClips(manifest.library_version, ids, controller.signal)
      .then((nextSnapshot) => {
        if (controller.signal.aborted) return
        setClipSnapshot(nextSnapshot)
      })

    return () => {
      controller.abort()
    }
    // Trigger prefetch when active/upcoming clip set changes rather than every frame
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [manifest, manifestCompatibility.canPlayCues, prefetchSignature])

  // High-frequency media clock sync (requestVideoFrameCallback with RAF fallback)
  useEffect(() => {
    if (!isPlaying || !manifest || totalDurationMs <= 0) return

    const el = mediaRef.current
    if (mediaLoadState === "ready" && el) {
      let active = true
      let rafId: number | null = null
      let vfcId: number | null = null
      const videoEl = el as VideoFrameCapableElement

        const controller = getPlaybackController()
      const syncFromMedia = (mediaTimeSec: number) => {
        if (!active) return
        controller.syncMediaTimeSec(mediaTimeSec)
      }

      if (
        asset?.source_format === "MP4" &&
        typeof videoEl.requestVideoFrameCallback === "function"
      ) {
        const onVideoFrame = (
          _now: number,
          metadata: { mediaTime: number }
        ) => {
          if (!active) return
          syncFromMedia(metadata.mediaTime)
          if (!el.paused && !el.ended) {
            vfcId = videoEl.requestVideoFrameCallback?.(onVideoFrame) ?? null
          }
        }
        vfcId = videoEl.requestVideoFrameCallback(onVideoFrame)
      } else {
        const tick = () => {
          if (!active) return
          syncFromMedia(el.currentTime)
          if (!el.paused && !el.ended) {
            rafId = window.requestAnimationFrame(tick)
          }
        }
        rafId = window.requestAnimationFrame(tick)
      }

      return () => {
        active = false
        if (rafId !== null) window.cancelAnimationFrame(rafId)
        if (
          vfcId !== null &&
          typeof videoEl.cancelVideoFrameCallback === "function"
        ) {
          videoEl.cancelVideoFrameCallback(vfcId)
        }
      }
    }

    // Restrict manifest fallback clock strictly to fallback mode (never run while real media is idle/loading)
    if (!shouldRunManifestFallbackClock(mediaLoadState, Boolean(mediaUrl))) {
      return
    }

    let active = true
    let lastTs = performance.now()
    let rafId = 0
    const controller = getPlaybackController()

    const stepFallbackClock = (now: number) => {
      if (!active) return
      const deltaMs = Math.max(0, Math.min(250, now - lastTs))
      lastTs = now
      const next = controller.stepFallbackClock(deltaMs)
      if (next.isPlaying) {
        rafId = window.requestAnimationFrame(stepFallbackClock)
      }
    }

    rafId = window.requestAnimationFrame(stepFallbackClock)
    return () => {
      active = false
      window.cancelAnimationFrame(rafId)
    }
  }, [
    asset?.source_format,
    getPlaybackController,
    isPlaying,
    manifest,
    mediaLoadState,
    mediaUrl,
    playbackRate,
    totalDurationMs,
  ])

  useEffect(() => {
    if (mediaRef.current) {
      mediaRef.current.muted = !soundEnabled
    }
  }, [soundEnabled, mediaUrl])

  function updateVisualPreference(
    patch: Partial<{
      avatarEnabled: boolean
      captionsEnabled: boolean
      soundEnabled: boolean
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
    if (patch.soundEnabled !== undefined) {
      setLocalSoundEnabled(patch.soundEnabled)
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
    if (session.status === "authenticated") {
      void patchMyProfile(patch)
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
    getPlaybackController().stopForDeletion(mediaRef.current)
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

  const handleSeekToMs = useCallback(
    (targetMs: number, autoPlay = false) => {
      if (!manifest || totalDurationMs <= 0) return
      void getPlaybackController().seekToMs(targetMs, {
        autoPlay,
        el: mediaRef.current,
      })
    },
    [getPlaybackController, manifest, totalDurationMs]
  )

  const handleTogglePlay = useCallback(() => {
    if (!manifest || totalDurationMs <= 0) return
    void getPlaybackController().togglePlay(mediaRef.current)
  }, [getPlaybackController, manifest, totalDurationMs])

  const handleSelectSegment = useCallback(
    (segment: StudioManifestSegment) => {
      handleSeekToMs(segment.start_ms, true)
    },
    [handleSeekToMs]
  )

  const handleRepeatActiveSegment = useCallback(() => {
    if (!manifest) return
    const targetMs = resolveRepeatSegmentTargetMs(manifest.segments, currentMs)
    if (targetMs === null) return
    handleSeekToMs(targetMs, true)
  }, [currentMs, handleSeekToMs, manifest])

  // Keyboard shortcuts for Studio player (Space play/pause, Left/Right +/-5s, R repeat segment)
  useEffect(() => {
    if (!manifest || editOpen || deleteOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      const tag = target?.tagName ?? ""
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return
      }
      if (event.key === " " && tag !== "BUTTON" && tag !== "A") {
        event.preventDefault()
        handleTogglePlay()
      } else if (event.key === "ArrowLeft") {
        event.preventDefault()
        handleSeekToMs(currentMs - KEYBOARD_SEEK_STEP_MS)
      } else if (event.key === "ArrowRight") {
        event.preventDefault()
        handleSeekToMs(currentMs + KEYBOARD_SEEK_STEP_MS)
      } else if (event.key === "r" || event.key === "R") {
        event.preventDefault()
        handleRepeatActiveSegment()
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [
    currentMs,
    deleteOpen,
    editOpen,
    handleRepeatActiveSegment,
    handleSeekToMs,
    handleTogglePlay,
    manifest,
  ])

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
                className="inline-flex min-h-11 cursor-pointer items-center rounded-full bg-[#9312aa] px-4 text-[12px] font-semibold text-white hover:bg-[#7b0e8f] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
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
              className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-[#e3dce7] bg-white px-4 text-[12px] font-semibold text-[#1e1e24] hover:bg-[#fdf4ff] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
            >
              Ubah info
            </button>
            <Link
              href="/studio"
              className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-[#e3dce7] bg-white px-4 text-[12px] font-semibold text-[#1e1e24] hover:bg-[#fdf4ff] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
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

  // Ready state: fetch real manifest and render synchronized player
  const isLoadingManifest = manifestLoadedFor !== manifestKey && !manifestError
  const activeModeMeta = activeSegment
    ? STUDIO_SEGMENT_MODE_META[activeSegment.mode]
    : null
  const activeClipStatus = activeCue
    ? (clipSnapshot.statusByClipId[activeCue.clip_id] ?? "idle")
    : "idle"

  const presentation = resolveStudioPlaybackPresentation({
    compatibility: manifestCompatibility,
    activeSegment,
    activeCue,
    activeClipStatus,
    avatarEnabled,
    avatarEngineFallback,
    isPlaying,
    isBuffering,
  })

  const playerStageColumns = avatarEnabled
    ? avatarSize === "large"
      ? "md:grid-cols-[minmax(0,1fr)_320px]"
      : "md:grid-cols-[minmax(0,1fr)_260px]"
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
      breadcrumb={`Studio / Koleksi Materi / ${asset.title}${mediaKind === "AUDIO" ? " (Audio)" : ""}`}
      hidePageHeader
      activeNav="/studio"
    >
      <div className="space-y-5">
        {/* Header matching Figma 498:1112 & 624:1014 */}
        <header className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              {mediaKind === "AUDIO" ? (
                <span className="inline-flex items-center rounded-full bg-[#fdfb95] px-2.5 py-1 text-[10px] font-semibold tracking-[0.03em] text-[#4a4300]">
                  AUDIO · {asset.source_format}
                </span>
              ) : null}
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
              className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full border border-[#e3dce7] bg-white px-4 text-[12px] font-semibold text-[#1e1e24] transition-colors hover:bg-[#fdf4ff] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
            >
              Ubah info
            </button>
            <Link
              href="/studio"
              className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full border border-[#e3dce7] bg-white px-4 text-[12px] font-semibold text-[#1e1e24] transition-colors hover:bg-[#fdf4ff] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
            >
              Kembali ke Koleksi
            </Link>
            <button
              type="button"
              onClick={() => {
                setDeleteError(null)
                setDeleteOpen(true)
              }}
              className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full border border-[#fca5a5] bg-white px-4 text-[12px] font-semibold text-[#b91c1c] transition-colors hover:bg-[#fee2e2] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#b91c1c]"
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
            {!manifestCompatibility.canPlayCues &&
            manifestCompatibility.message ? (
              <Alert
                tone="warning"
                title={
                  manifestCompatibility.reason === "rig_mismatch"
                    ? "Versi rig avatar tidak cocok"
                    : "Versi pustaka isyarat tidak lengkap"
                }
                description={manifestCompatibility.message}
              />
            ) : null}

            {/* Player Grid matching Figma 498:1125 */}
            <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_350px] xl:items-start">
              {/* Left Column: Media & Avatar Frame + Character Bar */}
              <div className="min-w-0 space-y-4">
                <section
                  aria-label="Pemutar materi, avatar BISINDO, dan subtitle"
                  className="overflow-hidden rounded-[26px] bg-[#1b1822] text-white shadow-[0_12px_32px_-4px_rgba(36,18,54,0.08),0_2px_6px_0_rgba(36,18,54,0.04)]"
                >
                  {mediaKind === "AUDIO" ? (
                    /* Dedicated Audio Player Stage matching Figma 08b (624:1031) */
                    <div className="flex flex-col">
                      {mediaUrl && mediaLoadState !== "fallback" ? (
                        <audio
                          key={mediaUrl}
                          ref={(node) => {
                            mediaRef.current = node
                            if (node) {
                              node.muted = !soundEnabled
                            }
                          }}
                          src={mediaUrl}
                          muted={!soundEnabled}
                          preload="metadata"
                          aria-label={`Audio materi ${asset.title}`}
                          onLoadedMetadata={(event) => {
                            void getPlaybackController().handleLoadedMetadata(
                              event.currentTarget
                            )
                          }}
                          onTimeUpdate={(event) => {
                            getPlaybackController().handleMediaTimeUpdate(
                              event.currentTarget
                            )
                          }}
                          onPlay={(event) => {
                            getPlaybackController().handleMediaPlay(
                              event.currentTarget
                            )
                          }}
                          onPause={(event) => {
                            getPlaybackController().handleMediaPause(
                              event.currentTarget
                            )
                          }}
                          onWaiting={() =>
                            getPlaybackController().handleMediaWaiting()
                          }
                          onPlaying={() =>
                            getPlaybackController().handleMediaPlaying()
                          }
                          onSeeked={(event) => {
                            getPlaybackController().handleMediaSeeked(
                              event.currentTarget
                            )
                          }}
                          onEnded={() => {
                            getPlaybackController().handleMediaEnded()
                          }}
                          onError={() => {
                            getPlaybackController().handleMediaError()
                          }}
                          className="sr-only"
                        />
                      ) : null}

                      {/* Stage Header (Figma 624:1032) */}
                      <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4 pb-2 sm:px-6">
                        <span
                          className={`inline-flex items-center rounded-full px-2.5 py-1 text-[10px] font-semibold ${presentation.badgeClass}`}
                        >
                          ● {presentation.badgeLabel}
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center rounded-full bg-[#262130] px-2.5 py-1 text-[10px] font-semibold text-[#f8dcff]">
                            MANIFEST v{manifest.result_version} ·{" "}
                            {contextMeta.shortLabel.toUpperCase()}
                          </span>
                          {mediaLoadState === "ready" ? (
                            <span className="inline-flex items-center rounded-full bg-[#dcfce7] px-2.5 py-1 text-[10px] font-semibold text-[#15803d]">
                              Audio tersambung
                            </span>
                          ) : null}
                        </div>
                      </div>

                      {/* Centered Waveform + 3D Avatar Stage (Figma 624:1039) */}
                      <div className="flex flex-col items-center justify-center gap-4 px-5 pt-2 pb-5 sm:px-8">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src="/images/studio/icon-waveform.svg"
                          alt=""
                          aria-hidden="true"
                          width={540}
                          height={52}
                          className="h-auto w-full max-w-[540px]"
                        />

                        {avatarEnabled ? (
                          <StudioAvatarStage
                            avatarId={preferredAvatar}
                            avatarSize={avatarSize}
                            enabled={avatarEnabled}
                            layoutVariant="audio-stage"
                            cueSequence={cueSequence}
                            cueClipsById={clipSnapshot.clipsById}
                            externalTimeMs={currentMs}
                            paused={presentation.shouldFreezeAvatar}
                            seekTargetMs={seekState.targetMs}
                            seekNonce={seekState.nonce}
                            badgeLabel={presentation.badgeLabel}
                            badgeClass={presentation.badgeClass}
                            helperText={presentation.avatarHelperText}
                            onEngineFallbackChange={setAvatarEngineFallback}
                          />
                        ) : (
                          <div className="w-full max-w-[520px] space-y-2 rounded-[18px] bg-[#262130] px-5 py-6 text-center">
                            <p className="text-[15px] font-bold text-white">
                              {asset.title}
                            </p>
                            <p className="text-[12px] leading-relaxed text-[#e6deed]">
                              Avatar 3D sedang disembunyikan. Audio dan subtitle Bahasa Indonesia tetap berjalan sinkron.
                            </p>
                          </div>
                        )}

                        {mediaLoadState === "fallback" ? (
                          <div className="flex w-full max-w-[560px] flex-wrap items-center justify-between gap-2 rounded-xl border border-white/15 bg-[#262130] px-3.5 py-2.5 text-xs text-[#e6deed]">
                            <span>
                              Aliran audio server belum tersedia. Pemutar memakai jam manifest untuk meninjau subtitle dan avatar.
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                getPlaybackController().reloadMedia(
                                  mediaRef.current
                                )
                                setMediaReloadNonce((prev) => prev + 1)
                              }}
                              className="inline-flex min-h-10 shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-white px-3.5 text-xs font-semibold text-[#1e1e24] hover:bg-[#fdf4ff]"
                            >
                              <RefreshIcon className="h-3.5 w-3.5" />
                              <span>Muat ulang audio</span>
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ) : (
                    /* Video + Avatar Split Stage matching Figma 08 (498:1128) */
                    <div
                      className={`grid gap-3.5 p-4 sm:p-[18px] ${playerStageColumns}`}
                    >
                      <div className="relative flex min-h-[260px] flex-col justify-center overflow-hidden rounded-[16px] bg-[#120f17] text-white sm:min-h-[310px]">
                        {mediaUrl && mediaLoadState !== "fallback" ? (
                          <div className="relative flex h-full w-full items-center justify-center bg-black">
                            <video
                              key={mediaUrl}
                              ref={(node) => {
                                mediaRef.current = node
                                if (node) {
                                  node.muted = !soundEnabled
                                }
                              }}
                              src={mediaUrl}
                              muted={!soundEnabled}
                              preload="metadata"
                              playsInline
                              aria-label={`Video materi ${asset.title}`}
                              onLoadedMetadata={(event) => {
                                void getPlaybackController().handleLoadedMetadata(
                                  event.currentTarget
                                )
                              }}
                              onTimeUpdate={(event) => {
                                getPlaybackController().handleMediaTimeUpdate(
                                  event.currentTarget
                                )
                              }}
                              onPlay={(event) => {
                                getPlaybackController().handleMediaPlay(
                                  event.currentTarget
                                )
                              }}
                              onPause={(event) => {
                                getPlaybackController().handleMediaPause(
                                  event.currentTarget
                                )
                              }}
                              onWaiting={() =>
                                getPlaybackController().handleMediaWaiting()
                              }
                              onPlaying={() =>
                                getPlaybackController().handleMediaPlaying()
                              }
                              onSeeked={(event) => {
                                getPlaybackController().handleMediaSeeked(
                                  event.currentTarget
                                )
                              }}
                              onEnded={() => {
                                getPlaybackController().handleMediaEnded()
                              }}
                              onError={() => {
                                getPlaybackController().handleMediaError()
                              }}
                              className="aspect-video max-h-[380px] w-full object-contain"
                            />
                            {isBuffering ? (
                              <div
                                role="status"
                                aria-live="polite"
                                className="pointer-events-none absolute inset-x-4 bottom-3 flex items-center justify-center"
                              >
                                <span className="rounded-full bg-[#1b1822]/90 px-3 py-1 text-xs font-semibold text-[#fdfb95]">
                                  {pendingPlay
                                    ? "Memuat video..."
                                    : "Menyangga video..."}
                                </span>
                              </div>
                            ) : null}
                          </div>
                        ) : (
                          <div className="flex h-full flex-col justify-center bg-white px-6 py-6 text-[#1e1e24] sm:px-7">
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

                              <p className="max-w-lg text-[13px] leading-relaxed text-[#52525b]">
                                {asset.description || contextMeta.hint}
                              </p>

                              {mediaLoadState === "fallback" ? (
                                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e3dce7] bg-[#f9f7fa] px-3.5 py-2.5 text-xs text-[#52525b]">
                                  <span>
                                    Aliran media server belum tersedia atau format tidak didukung browser. Pemutar memakai jam manifest untuk meninjau subtitle dan avatar.
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      getPlaybackController().reloadMedia(
                                        mediaRef.current
                                      )
                                      setMediaReloadNonce((prev) => prev + 1)
                                    }}
                                    className="inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1.5 rounded-full border border-[#d8d0dc] bg-white px-3.5 text-xs font-semibold text-[#1e1e24] hover:bg-[#fdf4ff] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
                                  >
                                    <RefreshIcon className="h-3.5 w-3.5" />
                                    <span>Muat ulang media</span>
                                  </button>
                                </div>
                              ) : null}
                            </div>
                          </div>
                        )}
                      </div>

                      {/* Real 3D VRM Avatar Stage synchronized with media clock */}
                      <StudioAvatarStage
                        avatarId={preferredAvatar}
                        avatarSize={avatarSize}
                        enabled={avatarEnabled}
                        layoutVariant="side-panel"
                        cueSequence={cueSequence}
                        cueClipsById={clipSnapshot.clipsById}
                        externalTimeMs={currentMs}
                        paused={presentation.shouldFreezeAvatar}
                        seekTargetMs={seekState.targetMs}
                        seekNonce={seekState.nonce}
                        badgeLabel={presentation.badgeLabel}
                        badgeClass={presentation.badgeClass}
                        helperText={presentation.avatarHelperText}
                        onEngineFallbackChange={setAvatarEngineFallback}
                      />
                    </div>
                  )}

                  {/* Caption Strip matching Figma 498:1143 & 624:1086 */}
                  {captionsEnabled ? (
                    <div
                      data-subtitle-bar="true"
                      className="flex flex-wrap items-center justify-center gap-2.5 bg-[#262130] px-5 py-3.5"
                    >
                      <span className="inline-flex shrink-0 items-center rounded-full bg-[#fdfb95] px-2.5 py-0.5 text-[10px] font-bold text-[#1e1e24]">
                        CC
                      </span>
                      <p
                        aria-live="polite"
                        className={[
                          "min-w-0 text-center font-semibold leading-snug text-white",
                          captionSize === "large"
                            ? "text-[16px] sm:text-[18px]"
                            : "text-[14px] sm:text-[15px]",
                        ].join(" ")}
                      >
                        {presentation.subtitleKind === "caption"
                          ? `"${presentation.subtitleText}"`
                          : presentation.subtitleText}
                      </p>
                      {!avatarEnabled ? (
                        <span
                          className={`shrink-0 rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${presentation.badgeClass}`}
                        >
                          {presentation.badgeLabel}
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
                        className="h-3 w-full cursor-pointer accent-[#fdfb95] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#f8dcff]"
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={handleTogglePlay}
                          aria-busy={pendingPlay || undefined}
                          className="inline-flex min-h-11 cursor-pointer items-center justify-center rounded-full bg-[#9312aa] px-4 text-[12px] font-bold text-white transition-colors hover:bg-[#7b0e8f] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#fdfb95]"
                        >
                          {isPlaying
                            ? "Jeda"
                            : pendingPlay
                              ? "Memuat..."
                              : "Putar"}
                        </button>

                        <button
                          type="button"
                          onClick={handleRepeatActiveSegment}
                          className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full bg-[#262130] px-3.5 text-[12px] font-semibold text-white transition-colors hover:bg-[#352e42] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#fdfb95]"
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
                          aria-label={`Kecepatan putar ${playbackRate}x`}
                          className="inline-flex min-h-11 cursor-pointer items-center rounded-full bg-[#262130] px-3.5 text-[12px] font-semibold text-[#f8dcff] transition-colors hover:bg-[#352e42] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#fdfb95]"
                        >
                          {playbackRate}x
                        </button>

                        <button
                          type="button"
                          aria-pressed={soundEnabled}
                          aria-label="Suara media"
                          onClick={() =>
                            updateVisualPreference({
                              soundEnabled: !soundEnabled,
                            })
                          }
                          className={[
                            "inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12px] font-bold transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#fdfb95]",
                            soundEnabled
                              ? "bg-[#f8dcff] text-[#6f0d82]"
                              : "bg-[#262130] text-[#e6deed] hover:bg-[#352e42]",
                          ].join(" ")}
                        >
                          {soundEnabled ? (
                            <VolumeOnIcon className="h-3.5 w-3.5" />
                          ) : (
                            <VolumeOffIcon className="h-3.5 w-3.5" />
                          )}
                          <span>{soundEnabled ? "Suara" : "Senyap"}</span>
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
                            "inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12px] font-bold transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#fdfb95]",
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
                            className="inline-flex min-h-11 cursor-pointer items-center rounded-full bg-[#262130] px-3.5 text-[12px] font-semibold text-[#e6deed] transition-colors hover:bg-[#352e42] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#fdfb95]"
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
                            "inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12px] font-bold transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#fdfb95]",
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
                            className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full bg-[#262130] px-3.5 text-[12px] font-semibold text-[#e6deed] transition-colors hover:bg-[#352e42] focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#fdfb95]"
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

                {/* Character Bar matching Figma 498:1151 & 624:1096 */}
                <section
                  aria-label="Pilih karakter avatar"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-[22px] bg-white px-5 py-3.5 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)]"
                >
                  <div className="space-y-0.5">
                    <h2 className="text-[13px] font-bold text-[#1e1e24]">
                      Pilih karakter avatar
                    </h2>
                    <p className="text-[11px] text-[#5c5c66]">
                      {mediaKind === "AUDIO"
                        ? "Ganti karakter tanpa mengolah ulang file audio."
                        : "Tampilan pribadi, tidak mengubah hasil video asli."}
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
                            "inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full px-4 text-[12px] font-semibold transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]",
                            selected
                              ? "bg-[#f8dcff] text-[#6f0d82]"
                              : "bg-[#f4f1f8] text-[#5c5c66] hover:bg-[#efeaf5] hover:text-[#1e1e24]",
                          ].join(" ")}
                        >
                          <span>{option.label}</span>
                          {selected ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src="/images/studio/icon-check-purple.svg"
                              alt=""
                              aria-hidden="true"
                              width={12}
                              height={12}
                              className="h-3 w-3 shrink-0"
                            />
                          ) : null}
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

                <p className="text-[11px] leading-relaxed text-[#52525b]">
                  Klik segmen mana pun untuk melompat langsung ke waktu tersebut. Pintasan: Spasi (putar/jeda), Panah kiri/kanan (5 detik), R (ulangi segmen).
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
                            "flex min-h-11 w-full cursor-pointer flex-col gap-1.5 rounded-[14px] px-3.5 py-3 text-left transition-colors focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]",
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
