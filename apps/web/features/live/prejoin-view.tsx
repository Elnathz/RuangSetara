"use client"

import Image from "next/image"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import {
  Alert,
  Button,
  CameraOffIcon,
  ErrorState,
  LoadingState,
  MicIcon,
  MicOffIcon,
  RefreshIcon,
  VideoLiveIcon,
} from "@/components/ui"
import { buildLoginRedirectHref } from "@/features/api/client"
import {
  getPreferencesSnapshot,
  getServerPreferencesSnapshot,
  saveLocalPreferences,
  subscribePreferences,
  type AvatarCharacterOption,
} from "@/features/auth/accessibility-preferences"
import {
  getAccountSessionSnapshot,
  getServerAccountSessionSnapshot,
  patchMyProfile,
  refreshAccountSession,
  subscribeAccountSession,
} from "@/features/auth/account-session"
import {
  getLearningContextMeta,
  isValidMeetingCode,
  normalizeMeetingCode,
} from "@/features/live/contracts"
import {
  formatMeetingScheduleLabel,
  joinMeeting,
  resolveMeetingByCode,
  saveMeetingJoinTicket,
  startMeeting,
  type ResolvedServerMeeting,
} from "@/features/live/meetings-api"
import {
  savePrejoinSelection,
  useMediaDevices,
} from "@/features/live/use-media-devices"

export interface PrejoinViewProps {
  code: string
}

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return "RS"
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
}

export function PrejoinView({ code }: PrejoinViewProps) {
  const router = useRouter()
  const videoRef = useRef<HTMLVideoElement>(null)
  const normalizedCode = normalizeMeetingCode(code)
  const isCodeFormatValid = isValidMeetingCode(normalizedCode)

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

  const [meeting, setMeeting] = useState<ResolvedServerMeeting | null>(null)
  const [loading, setLoading] = useState(isCodeFormatValid)
  const [resolveError, setResolveError] = useState<{
    code: string
    message: string
  } | null>(null)

  const [joining, setJoining] = useState(false)
  const [actionError, setActionError] = useState<string | null>(null)
  const [recheckNotice, setRecheckNotice] = useState<string | null>(null)
  const [prefError, setPrefError] = useState<string | null>(null)

  const media = useMediaDevices()

  const applyResolveResult = useCallback(
    (
      res: Awaited<ReturnType<typeof resolveMeetingByCode>>,
      announceRecheck = false
    ) => {
      if (!res.ok) {
        if (res.status === 401 || res.code === "AUTH_REQUIRED") {
          router.replace(
            buildLoginRedirectHref(`/join/${encodeURIComponent(normalizedCode)}`)
          )
          return
        }
        setResolveError({ code: res.code, message: res.message })
        setMeeting(null)
        setLoading(false)
        return
      }

      setMeeting(res.data)
      setLoading(false)
      if (announceRecheck) {
        if (res.data.status === "active") {
          setRecheckNotice(
            "Pertemuan sudah dimulai oleh host. Anda dapat bergabung sekarang."
          )
        } else if (res.data.status === "scheduled") {
          setRecheckNotice(
            "Status diperbarui: pertemuan masih terjadwal dan menunggu host memulai sesi."
          )
        } else {
          setRecheckNotice("Status pertemuan diperbarui dari server.")
        }
      }
    },
    [normalizedCode, router]
  )

  const loadMeeting = useCallback(
    async (options?: { announceRecheck?: boolean }) => {
      if (!isCodeFormatValid) {
        setLoading(false)
        return
      }
      setLoading(true)
      setResolveError(null)
      setActionError(null)
      if (!options?.announceRecheck) {
        setRecheckNotice(null)
      }

      const res = await resolveMeetingByCode(normalizedCode)
      applyResolveResult(res, Boolean(options?.announceRecheck))
    },
    [applyResolveResult, isCodeFormatValid, normalizedCode]
  )

  useEffect(() => {
    void refreshAccountSession()
  }, [])

  useEffect(() => {
    if (!isCodeFormatValid) return
    let active = true
    void resolveMeetingByCode(normalizedCode).then((res) => {
      if (active) applyResolveResult(res, false)
    })
    return () => {
      active = false
    }
  }, [applyResolveResult, isCodeFormatValid, normalizedCode])

  useEffect(() => {
    const videoEl = videoRef.current
    if (!videoEl) return
    videoEl.srcObject = media.cameraStream
  }, [media.cameraStream])

  function updatePreferences(
    patch: Partial<{
      avatarEnabled: boolean
      captionsEnabled: boolean
      preferredAvatar: AvatarCharacterOption
    }>
  ) {
    setPrefError(null)
    const next = { ...prefs, ...patch }
    const saved = saveLocalPreferences(next)
    if (!saved) {
      setPrefError(
        "Preferensi belum dapat disimpan ke penyimpanan browser. Anda tetap dapat menyesuaikannya langsung di dalam ruang pertemuan."
      )
    }
    if (session.status === "authenticated") {
      void patchMyProfile(patch)
    }
  }

  async function handleEnterMeeting() {
    if (!meeting) return
    setJoining(true)
    setActionError(null)
    setRecheckNotice(null)

    const loginRedirect = buildLoginRedirectHref(
      `/join/${encodeURIComponent(meeting.code)}`
    )

    // Host starts a scheduled meeting before reserving a seat & LiveKit token.
    if (meeting.status === "scheduled" && meeting.role === "host") {
      const startRes = await startMeeting(meeting.id)
      if (!startRes.ok) {
        setJoining(false)
        if (startRes.status === 401 || startRes.code === "AUTH_REQUIRED") {
          router.replace(loginRedirect)
          return
        }
        setActionError(startRes.message)
        if (startRes.code === "ROOM_NOT_ACTIVE") {
          void loadMeeting()
        }
        return
      }
    }

    const joinRes = await joinMeeting(meeting.id)
    if (!joinRes.ok) {
      setJoining(false)
      if (joinRes.status === 401 || joinRes.code === "AUTH_REQUIRED") {
        router.replace(loginRedirect)
        return
      }
      setActionError(joinRes.message)
      if (
        joinRes.code === "ROOM_FULL" ||
        joinRes.code === "ROOM_NOT_ACTIVE"
      ) {
        void loadMeeting()
      }
      return
    }

    saveMeetingJoinTicket({
      ...joinRes.data,
      code: meeting.code,
      title: meeting.title,
      issued_at_ms: Date.now(),
    })

    savePrejoinSelection({
      cameraEnabled: media.cameraEnabled,
      micEnabled: media.micEnabled,
      videoDeviceId: media.selectedCameraId,
      audioDeviceId: media.selectedMicId,
    })
    media.stopAllMedia()
    router.push(
      `/live/${encodeURIComponent(meeting.id)}?code=${encodeURIComponent(meeting.code)}`
    )
  }

  const displayName =
    session.profile?.display_name || prefs.displayName || "Pengguna"
  const initials = getInitials(displayName)
  const avatarCharacterLabel =
    prefs.preferredAvatar === "character_2" ? "Wanita" : "Pria"
  const captionSizeLabel = prefs.captionSize === "large" ? "Besar" : "Normal"
  const previewStatusText = `${media.cameraEnabled ? "Kamera aktif" : "Kamera mati"} · ${media.micEnabled ? "Mikrofon aktif" : "Mikrofon mati"}`

  const isFull = Boolean(
    meeting &&
      meeting.status === "active" &&
      meeting.participant_count >= meeting.max_participants
  )
  const isHostScheduled = Boolean(
    meeting && meeting.status === "scheduled" && meeting.role === "host"
  )
  const isParticipantWaiting = Boolean(
    meeting && meeting.status === "scheduled" && meeting.role !== "host"
  )
  const isEnded = Boolean(meeting && meeting.status === "ended")
  const isCancelled = Boolean(meeting && meeting.status === "cancelled")
  const canEnter = Boolean(
    meeting && ((meeting.status === "active" && !isFull) || isHostScheduled)
  )

  const statusPillMeta = !meeting
    ? {
        dotClass: "bg-[#6b6b76]",
        textClass: "text-[#52525b]",
        label: "MEMERIKSA STATUS",
      }
    : meeting.status === "active" && !isFull
      ? {
          dotClass: "bg-[#16a34a]",
          textClass: "text-[#166534]",
          label: `SESI AKTIF · ${meeting.participant_count}/${meeting.max_participants} PESERTA`,
        }
      : isFull
        ? {
            dotClass: "bg-[#dc2626]",
            textClass: "text-[#b91c1c]",
            label: `RUANG PENUH · ${meeting.max_participants}/${meeting.max_participants} PESERTA`,
          }
        : isHostScheduled
          ? {
              dotClass: "bg-[#9312aa]",
              textClass: "text-[#6f0d82]",
              label: "TERJADWAL · SIAP DIMULAI HOST",
            }
          : isParticipantWaiting
            ? {
                dotClass: "bg-[#d97706]",
                textClass: "text-[#92400e]",
                label: "MENUNGGU HOST MEMULAI",
              }
            : isCancelled
              ? {
                  dotClass: "bg-[#dc2626]",
                  textClass: "text-[#b91c1c]",
                  label: "PERTEMUAN DIBATALKAN",
                }
              : {
                  dotClass: "bg-[#dc2626]",
                  textClass: "text-[#b91c1c]",
                  label: "SESI TELAH BERAKHIR",
                }

  const contextMeta = meeting
    ? getLearningContextMeta(meeting.context_id)
    : null
  const scheduleLabel = meeting
    ? formatMeetingScheduleLabel(meeting.scheduled_at, meeting.planned_minutes)
    : ""

  return (
    <div className="min-h-screen bg-[#f8f6fb] text-[#1e1e24]">
      {/* Topbar matching Figma 497:959 */}
      <header className="sticky top-0 z-30 border-b border-[#ece7f2] bg-white">
        <div className="mx-auto flex h-[72px] max-w-[1280px] items-center justify-between gap-4 px-4 sm:px-8">
          <div className="flex items-center gap-3">
            <Link
              href="/dashboard"
              className="inline-flex items-center gap-2.5 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9312aa]"
            >
              <Image
                src="/images/live/icon-logo.svg"
                alt=""
                width={30}
                height={30}
                className="h-[30px] w-[30px] shrink-0"
              />
              <span className="font-display text-[18px] font-bold tracking-[-0.02em] text-[#9312aa]">
                RuangSetara
              </span>
            </Link>
            <span
              className="hidden h-4 w-px bg-[#e4dceb] sm:inline-block"
              aria-hidden="true"
            />
            <span className="hidden text-[13px] font-medium text-[#6b6b76] sm:inline">
              Ruang Persiapan
            </span>
          </div>

          <div className="flex items-center gap-3">
            <Link
              href="/settings"
              className="hidden min-h-10 items-center rounded-full border border-[#eae4f0] bg-[#faf8fc] px-3.5 text-[13px] font-semibold text-[#1e1e24] transition-colors hover:bg-[#f8dcff] hover:text-[#6f0d82] sm:inline-flex"
            >
              Pengaturan
            </Link>
            <div className="flex items-center gap-2.5">
              <span className="hidden max-w-[180px] truncate text-[13px] font-semibold text-[#1e1e24] md:inline">
                {displayName}
              </span>
              <span
                aria-hidden="true"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#9312aa] text-[13px] font-bold text-white"
              >
                {initials}
              </span>
            </div>
          </div>
        </div>
      </header>

      <main
        id="konten-utama"
        className="mx-auto max-w-[1160px] px-4 py-7 sm:px-6 sm:py-10 lg:py-12"
      >
        {!isCodeFormatValid ? (
          <ErrorState
            title="Kode pertemuan tidak valid"
            description={`Kode "${code.trim() || "-"}" tidak sesuai format 6 sampai 12 huruf dan angka. Periksa kembali tautan atau kode dari host pertemuan.`}
            onRetry={() => router.push("/live")}
            retryLabel="Masukkan Kode Lain"
          />
        ) : loading ? (
          <LoadingState label={`Memeriksa pertemuan ${normalizedCode}...`} rows={4} />
        ) : resolveError || !meeting ? (
          <ErrorState
            title={
              resolveError?.code === "RESOURCE_NOT_FOUND"
                ? "Kode pertemuan tidak ditemukan"
                : resolveError?.code === "RATE_LIMITED"
                  ? "Terlalu banyak pencarian kode"
                  : "Gagal memuat informasi pertemuan"
            }
            description={
              resolveError?.message ??
              "Informasi pertemuan tidak dapat dimuat saat ini. Silakan coba lagi."
            }
            onRetry={() => {
              if (resolveError?.code === "RESOURCE_NOT_FOUND") {
                router.push("/live")
              } else {
                void loadMeeting()
              }
            }}
            retryLabel={
              resolveError?.code === "RESOURCE_NOT_FOUND"
                ? "Kembali ke RuangSetara Live"
                : "Coba lagi"
            }
          />
        ) : (
          <div className="grid items-start gap-7 lg:grid-cols-[minmax(0,1fr)_408px] lg:gap-10">
            {/* Left: Dark camera preview stage & device controls */}
            <section
              aria-label="Pratinjau kamera dan mikrofon"
              className="space-y-4"
            >
              <div className="relative flex min-h-[340px] w-full flex-col justify-between overflow-hidden rounded-[24px] bg-[#1b1822] p-4 text-white shadow-[0_18px_40px_rgba(27,24,34,0.14)] sm:min-h-[420px] sm:p-5 lg:min-h-[460px]">
                {media.cameraEnabled && media.cameraStream ? (
                  <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    className="absolute inset-0 h-full w-full scale-x-[-1] object-cover"
                  />
                ) : null}

                {/* Top status overlay pills */}
                <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
                  <span className="inline-flex max-w-full items-center gap-2 rounded-full bg-[#262130]/92 px-3 py-1.5 text-[11px] font-semibold text-white backdrop-blur-sm sm:text-[12px]">
                    <span
                      aria-hidden="true"
                      className={[
                        "h-2 w-2 shrink-0 rounded-full",
                        media.cameraEnabled || media.micEnabled
                          ? "bg-[#22c55e]"
                          : "bg-[#d4ccd9]",
                      ].join(" ")}
                    />
                    <span className="truncate">{previewStatusText}</span>
                  </span>

                  <span className="max-w-[160px] truncate rounded-full bg-[#262130]/92 px-3 py-1.5 text-[11px] font-medium text-[#e9e3ef] backdrop-blur-sm sm:text-[12px]">
                    {displayName}
                  </span>
                </div>

                {/* Center fallback avatar (hidden when camera stream active) */}
                {!(media.cameraEnabled && media.cameraStream) ? (
                  <div className="relative z-10 my-5 flex flex-col items-center justify-center gap-3.5 px-2 text-center">
                    <span
                      aria-hidden="true"
                      className="flex h-20 w-20 items-center justify-center rounded-full bg-[#9312aa] font-display text-[28px] font-bold text-white shadow-[0_12px_32px_rgba(147,18,170,0.35)] sm:h-28 sm:w-28 sm:text-[36px]"
                    >
                      {initials}
                    </span>
                    <div className="space-y-1">
                      <p className="text-[14px] font-semibold text-white sm:text-[15px]">
                        Kamera sedang dimatikan
                      </p>
                      <p className="max-w-xs text-[12px] leading-relaxed text-[#d4ccd9]">
                        Nyalakan kamera untuk memeriksa tampilan, atau langsung bergabung tanpa kamera dan mikrofon.
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="flex-1" />
                )}

                {/* Bottom centered round mic & camera toggles */}
                <div className="relative z-10 flex items-center justify-center gap-4 pt-1">
                  <button
                    type="button"
                    aria-pressed={media.micEnabled}
                    aria-label={
                      media.micEnabled ? "Matikan mikrofon" : "Nyalakan mikrofon"
                    }
                    disabled={media.permissionState === "requesting"}
                    onClick={() => void media.toggleMic()}
                    className={[
                      "flex h-[52px] w-[52px] items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f8dcff] focus-visible:ring-offset-2 focus-visible:ring-offset-[#1b1822]",
                      media.micEnabled
                        ? "bg-[#9312aa] text-white hover:bg-[#7b0f8f]"
                        : "bg-white text-[#1e1e24] hover:bg-[#f4eff6]",
                    ].join(" ")}
                  >
                    {media.micEnabled ? (
                      <MicIcon className="h-5 w-5" />
                    ) : (
                      <MicOffIcon className="h-5 w-5" />
                    )}
                  </button>

                  <button
                    type="button"
                    aria-pressed={media.cameraEnabled}
                    aria-label={
                      media.cameraEnabled ? "Matikan kamera" : "Nyalakan kamera"
                    }
                    disabled={media.permissionState === "requesting"}
                    onClick={() => void media.toggleCamera()}
                    className={[
                      "flex h-[52px] w-[52px] items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f8dcff] focus-visible:ring-offset-2 focus-visible:ring-offset-[#1b1822]",
                      media.cameraEnabled
                        ? "bg-[#9312aa] text-white hover:bg-[#7b0f8f]"
                        : "bg-white text-[#1e1e24] hover:bg-[#f4eff6]",
                    ].join(" ")}
                  >
                    {media.cameraEnabled ? (
                      <VideoLiveIcon className="h-5 w-5" />
                    ) : (
                      <CameraOffIcon className="h-5 w-5" />
                    )}
                  </button>
                </div>
              </div>

              {media.permissionMessage ? (
                <Alert
                  tone="warning"
                  title={
                    media.permissionState === "denied"
                      ? "Izin perangkat ditolak"
                      : "Perangkat media tidak tersedia"
                  }
                  description={media.permissionMessage}
                />
              ) : null}

              {/* Device selectors card */}
              <div className="grid gap-3 rounded-[18px] border border-[#eae4f0] bg-white p-4 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="prejoin-camera-select"
                    className="block text-[12px] font-semibold text-[#1e1e24]"
                  >
                    Kamera
                  </label>
                  <select
                    id="prejoin-camera-select"
                    value={media.selectedCameraId}
                    onChange={(event) => void media.changeCamera(event.target.value)}
                    disabled={media.cameras.length === 0}
                    className="min-h-11 w-full rounded-[12px] border border-[#e3dce7] bg-[#faf8fc] px-3 text-[13px] text-[#1e1e24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9312aa] disabled:text-[#6b6b76]"
                  >
                    {media.cameras.length === 0 ? (
                      <option value="">Belum ada kamera terdeteksi</option>
                    ) : (
                      media.cameras.map((cam) => (
                        <option key={cam.deviceId} value={cam.deviceId}>
                          {cam.label}
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="prejoin-mic-select"
                    className="block text-[12px] font-semibold text-[#1e1e24]"
                  >
                    Mikrofon
                  </label>
                  <select
                    id="prejoin-mic-select"
                    value={media.selectedMicId}
                    onChange={(event) => void media.changeMic(event.target.value)}
                    disabled={media.mics.length === 0}
                    className="min-h-11 w-full rounded-[12px] border border-[#e3dce7] bg-[#faf8fc] px-3 text-[13px] text-[#1e1e24] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9312aa] disabled:text-[#6b6b76]"
                  >
                    {media.mics.length === 0 ? (
                      <option value="">Belum ada mikrofon terdeteksi</option>
                    ) : (
                      media.mics.map((mic) => (
                        <option key={mic.deviceId} value={mic.deviceId}>
                          {mic.label}
                        </option>
                      ))
                    )}
                  </select>
                </div>
              </div>
            </section>

            {/* Right: Join summary & personal accessibility settings */}
            <aside
              aria-label="Ringkasan pertemuan dan aksesibilitas"
              className="space-y-5"
            >
              <div className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={[
                      "inline-flex items-center gap-2 rounded-full border border-[#eae4f0] bg-white px-3 py-1.5 text-[11px] font-bold tracking-[0.04em]",
                      statusPillMeta.textClass,
                    ].join(" ")}
                  >
                    <span
                      aria-hidden="true"
                      className={`h-2 w-2 rounded-full ${statusPillMeta.dotClass}`}
                    />
                    <span>{statusPillMeta.label}</span>
                  </span>

                  {contextMeta ? (
                    <span
                      title={contextMeta.label}
                      className="inline-flex items-center rounded-full bg-[#f8dcff] px-3 py-1.5 text-[11px] font-bold text-[#6f0d82]"
                    >
                      Topik: {contextMeta.shortLabel}
                    </span>
                  ) : null}
                </div>

                <h1 className="font-display text-[26px] font-bold leading-[1.2] tracking-[-0.02em] text-[#1e1e24] sm:text-[30px]">
                  {meeting.title}
                </h1>

                <p className="text-[13px] leading-relaxed text-[#6b6b76]">
                  Peran Anda:{" "}
                  <strong className="font-semibold text-[#1e1e24]">
                    {meeting.role === "host" ? "Host" : "Peserta"}
                  </strong>{" "}
                  · Kode{" "}
                  <code className="rounded bg-[#efe9f5] px-1.5 py-0.5 font-semibold text-[#1e1e24]">
                    {meeting.code}
                  </code>{" "}
                  · {scheduleLabel}
                </p>
              </div>

              {isHostScheduled ? (
                <Alert
                  tone="info"
                  title="Siap dibuka sebagai host"
                  description="Menekan tombol di bawah akan membuka ruang pertemuan LiveKit untuk peserta dan langsung mengantar Anda masuk."
                />
              ) : null}

              {isParticipantWaiting ? (
                <Alert
                  tone="warning"
                  title="Pertemuan belum dimulai"
                  description="Host belum membuka ruang sesi ini. Anda dapat menunggu lalu memeriksa ulang status dari server."
                />
              ) : null}

              {isFull ? (
                <Alert
                  tone="error"
                  title={`Ruang pertemuan penuh (${meeting.max_participants}/${meeting.max_participants})`}
                  description="Batas maksimal 10 peserta bersamaan termasuk host telah tercapai. Hubungi host atau periksa ulang jika ada kursi kosong."
                />
              ) : null}

              {isEnded || isCancelled ? (
                <Alert
                  tone="error"
                  title={
                    isCancelled
                      ? "Pertemuan telah dibatalkan"
                      : "Pertemuan telah berakhir"
                  }
                  description="Tautan pertemuan yang sudah selesai atau dibatalkan tidak dapat dimasuki kembali."
                />
              ) : null}

              {actionError ? (
                <Alert
                  tone="error"
                  title="Tidak dapat masuk ke pertemuan"
                  description={actionError}
                />
              ) : null}

              {recheckNotice ? (
                <Alert
                  tone="info"
                  title="Pemeriksaan status"
                  description={recheckNotice}
                />
              ) : null}

              {/* Personal accessibility card matching Figma 497:959 */}
              <div className="space-y-3 rounded-[20px] border border-[#eae4f0] bg-white p-5">
                <div className="space-y-1">
                  <p className="text-[11px] font-bold uppercase tracking-[0.06em] text-[#6b6b76]">
                    Tampilan Aksesibilitas Pribadi
                  </p>
                  <p className="text-[12px] leading-relaxed text-[#6b6b76]">
                    Hanya berlaku di layar Anda dan bisa diubah kapan saja selama kelas berlangsung.
                  </p>
                </div>

                <div className="space-y-2.5">
                  <button
                    type="button"
                    aria-pressed={prefs.avatarEnabled}
                    onClick={() =>
                      updatePreferences({ avatarEnabled: !prefs.avatarEnabled })
                    }
                    className="flex min-h-12 w-full items-center justify-between gap-3 rounded-[14px] border border-[#ece7f2] bg-[#faf8fc] px-3.5 py-2.5 text-left transition-colors hover:border-[#d8b4e2] hover:bg-[#fdf4ff]"
                  >
                    <span className="text-[13px] font-semibold text-[#1e1e24]">
                      Avatar BISINDO
                    </span>
                    <span
                      className={[
                        "rounded-full px-3 py-1 text-[12px] font-bold",
                        prefs.avatarEnabled
                          ? "bg-[#f8dcff] text-[#6f0d82]"
                          : "bg-[#eae4f0] text-[#52525b]",
                      ].join(" ")}
                    >
                      {prefs.avatarEnabled
                        ? `Aktif · ${avatarCharacterLabel}`
                        : "Mati"}
                    </span>
                  </button>

                  {prefs.avatarEnabled ? (
                    <div
                      role="group"
                      aria-label="Pilih karakter avatar 3D BISINDO"
                      className="flex items-center justify-between gap-2 rounded-[12px] bg-[#f8f6fb] px-3.5 py-2"
                    >
                      <span className="text-[12px] font-medium text-[#6b6b76]">
                        Model avatar 3D VRM
                      </span>
                      <div className="inline-flex rounded-full border border-[#e4dceb] bg-white p-0.5">
                        {(
                          [
                            { id: "character_2" as const, label: "Wanita" },
                            { id: "character_1" as const, label: "Pria" },
                          ] as const
                        ).map((opt) => {
                          const selected = prefs.preferredAvatar === opt.id
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              aria-pressed={selected}
                              onClick={() =>
                                updatePreferences({ preferredAvatar: opt.id })
                              }
                              className={[
                                "min-h-8 rounded-full px-3 text-[12px] font-semibold transition-colors",
                                selected
                                  ? "bg-[#9312aa] text-white"
                                  : "text-[#52525b] hover:text-[#1e1e24]",
                              ].join(" ")}
                            >
                              {opt.label}
                            </button>
                          )
                        })}
                      </div>
                    </div>
                  ) : null}

                  <button
                    type="button"
                    aria-pressed={prefs.captionsEnabled}
                    onClick={() =>
                      updatePreferences({
                        captionsEnabled: !prefs.captionsEnabled,
                      })
                    }
                    className="flex min-h-12 w-full items-center justify-between gap-3 rounded-[14px] border border-[#ece7f2] bg-[#faf8fc] px-3.5 py-2.5 text-left transition-colors hover:border-[#d8b4e2] hover:bg-[#fdf4ff]"
                  >
                    <span className="text-[13px] font-semibold text-[#1e1e24]">
                      Subtitle otomatis
                    </span>
                    <span
                      className={[
                        "rounded-full px-3 py-1 text-[12px] font-bold",
                        prefs.captionsEnabled
                          ? "bg-[#f8dcff] text-[#6f0d82]"
                          : "bg-[#eae4f0] text-[#52525b]",
                      ].join(" ")}
                    >
                      {prefs.captionsEnabled
                        ? `Aktif · ${captionSizeLabel}`
                        : "Mati"}
                    </span>
                  </button>
                </div>

                {prefError ? (
                  <Alert
                    tone="error"
                    title="Penyimpanan lokal terbatas"
                    description={prefError}
                  />
                ) : null}
              </div>

              {/* Action buttons */}
              <div className="flex flex-col gap-2.5 sm:flex-row">
                {canEnter ? (
                  <button
                    type="button"
                    disabled={joining}
                    onClick={() => void handleEnterMeeting()}
                    className="min-h-12 flex-1 rounded-full bg-[#9312aa] px-6 text-[14px] font-semibold text-white transition-colors hover:bg-[#7b0f8f] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9312aa] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    {joining
                      ? isHostScheduled
                        ? "Memulai & masuk..."
                        : "Menghubungkan..."
                      : isHostScheduled
                        ? "Mulai & Gabung Sesi"
                        : "Gabung sekarang"}
                  </button>
                ) : !isEnded && !isCancelled ? (
                  <Button
                    variant="outline"
                    size="lg"
                    fullWidth
                    onClick={() => void loadMeeting({ announceRecheck: true })}
                  >
                    <RefreshIcon className="h-4 w-4" />
                    <span>Periksa ulang status</span>
                  </Button>
                ) : null}

                <Link
                  href="/live"
                  className="inline-flex min-h-12 items-center justify-center rounded-full border border-[#e3dce7] bg-white px-6 text-[14px] font-semibold text-[#1e1e24] transition-colors hover:bg-[#f4eff6]"
                >
                  Kembali
                </Link>
              </div>
            </aside>
          </div>
        )}
      </main>
    </div>
  )
}
