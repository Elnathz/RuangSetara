"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  useCallback,
  useEffect,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react"
import { AppShell } from "@/components/layout/app-shell"
import {
  Alert,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  InputField,
  LoadingState,
  TextareaField,
} from "@/components/ui"
import { buildLoginRedirectHref } from "@/features/api/client"
import {
  getPreferencesSnapshot,
  getServerPreferencesSnapshot,
  subscribePreferences,
} from "@/features/auth/accessibility-preferences"
import {
  getAccountSessionSnapshot,
  getServerAccountSessionSnapshot,
  subscribeAccountSession,
} from "@/features/auth/account-session"
import {
  DEFAULT_LEARNING_CONTEXT,
  LEARNING_CONTEXT_OPTIONS,
  getLearningContextMeta,
  isValidMeetingCode,
  normalizeMeetingCode,
  type LearningContextId,
} from "@/features/live/contracts"
import {
  createMeeting,
  formatMeetingScheduleLabel,
  isUpcomingMeetingStatus,
  listMeetings,
  listRecentStudioAssets,
  mapServerMeetingStatusLabel,
  normalizeLearningContextId,
  parsePlannedMinutesInput,
  type DashboardStudioAssetItem,
  type ServerMeeting,
} from "@/features/live/meetings-api"

function getStudioAssetVisualMeta(status: string): {
  label: string
  iconBg: string
  iconSrc: string
  badgeClass: string
} {
  if (status === "ready") {
    return {
      label: "Siap diputar",
      iconBg: "bg-[#dcfce7]",
      iconSrc: "/images/app/icon-play.svg",
      badgeClass: "bg-[#dcfce7] text-[#15803d]",
    }
  }
  if (status === "failed") {
    return {
      label: "Gagal",
      iconBg: "bg-[#fee2e2]",
      iconSrc: "/images/app/icon-alert.svg",
      badgeClass: "bg-[#fee2e2] text-[#b91c1c]",
    }
  }
  if (status === "deleting") {
    return {
      label: "Menghapus",
      iconBg: "bg-[#f4f1f8]",
      iconSrc: "/images/app/icon-loading.svg",
      badgeClass: "bg-[#f4f1f8] text-[#52525b]",
    }
  }
  if (status === "uploading") {
    return {
      label: "Mengunggah",
      iconBg: "bg-[#fdfb95]",
      iconSrc: "/images/app/icon-loading.svg",
      badgeClass: "bg-[#dbeafe] text-[#1d4ed8]",
    }
  }
  return {
    label: status === "queued" ? "Antre" : "Diproses",
    iconBg: "bg-[#fdfb95]",
    iconSrc: "/images/app/icon-loading.svg",
    badgeClass: "bg-[#dbeafe] text-[#1d4ed8]",
  }
}

function formatStudioAssetNote(asset: DashboardStudioAssetItem): string {
  const parts: string[] = []
  if (asset.topic && asset.topic.trim()) {
    parts.push(asset.topic.trim())
  } else {
    const ctx = getLearningContextMeta(normalizeLearningContextId(asset.context_id))
    parts.push(ctx.shortLabel)
  }
  if (typeof asset.duration_ms === "number" && asset.duration_ms > 0) {
    const minutes = Math.max(1, Math.round(asset.duration_ms / 60000))
    parts.push(`${minutes} menit`)
  } else if (asset.source_format) {
    parts.push(asset.source_format.toUpperCase())
  }
  return parts.join(" · ")
}

export function DashboardView() {
  const router = useRouter()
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

  const [meetings, setMeetings] = useState<ServerMeeting[]>([])
  const [meetingsLoading, setMeetingsLoading] = useState(true)
  const [meetingsError, setMeetingsError] = useState<string | null>(null)

  const [studioAssets, setStudioAssets] = useState<DashboardStudioAssetItem[]>([])
  const [assetsLoading, setAssetsLoading] = useState(true)
  const [assetsError, setAssetsError] = useState<string | null>(null)

  const [joinCode, setJoinCode] = useState("")
  const [joinError, setJoinError] = useState<string | null>(null)

  const [createOpen, setCreateOpen] = useState(false)
  const [newTitle, setNewTitle] = useState("")
  const [newContextId, setNewContextId] = useState<LearningContextId>(
    DEFAULT_LEARNING_CONTEXT
  )
  const [newMinutes, setNewMinutes] = useState("")
  const [newDescription, setNewDescription] = useState("")
  const [titleError, setTitleError] = useState<string | undefined>()
  const [minutesError, setMinutesError] = useState<string | undefined>()
  const [descriptionError, setDescriptionError] = useState<string | undefined>()
  const [createError, setCreateError] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)

  const [createdMeeting, setCreatedMeeting] = useState<ServerMeeting | null>(null)
  const [copiedCreatedCode, setCopiedCreatedCode] = useState(false)

  const applyMeetingsResult = useCallback(
    (res: Awaited<ReturnType<typeof listMeetings>>) => {
      if (!res.ok) {
        if (res.status === 401 || res.code === "AUTH_REQUIRED") {
          router.replace(buildLoginRedirectHref("/dashboard"))
          return
        }
        setMeetingsError(res.message)
        setMeetingsLoading(false)
        return
      }
      setMeetings(res.data)
      setMeetingsLoading(false)
    },
    [router]
  )

  const applyStudioAssetsResult = useCallback(
    (res: Awaited<ReturnType<typeof listRecentStudioAssets>>) => {
      if (!res.ok) {
        if (res.status === 401 || res.code === "AUTH_REQUIRED") {
          router.replace(buildLoginRedirectHref("/dashboard"))
          return
        }
        setAssetsError(res.message)
        setAssetsLoading(false)
        return
      }
      setStudioAssets(res.data)
      setAssetsLoading(false)
    },
    [router]
  )

  const loadMeetings = useCallback(async () => {
    setMeetingsLoading(true)
    setMeetingsError(null)
    const res = await listMeetings()
    applyMeetingsResult(res)
  }, [applyMeetingsResult])

  const loadStudioAssets = useCallback(async () => {
    setAssetsLoading(true)
    setAssetsError(null)
    const res = await listRecentStudioAssets()
    applyStudioAssetsResult(res)
  }, [applyStudioAssetsResult])

  useEffect(() => {
    let active = true
    void listMeetings().then((res) => {
      if (active) applyMeetingsResult(res)
    })
    void listRecentStudioAssets().then((res) => {
      if (active) applyStudioAssetsResult(res)
    })
    return () => {
      active = false
    }
  }, [applyMeetingsResult, applyStudioAssetsResult])

  const displayNameSource =
    session.profile?.display_name || prefs.displayName || "Pengguna"
  const firstName = displayNameSource.trim().split(/\s+/)[0] || "Pengguna"

  const prioritizedMeetings = [
    ...meetings.filter((item) => isUpcomingMeetingStatus(item.status)),
    ...meetings.filter((item) => !isUpcomingMeetingStatus(item.status)),
  ].slice(0, 3)

  function handleJoinSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const normalized = normalizeMeetingCode(joinCode)
    if (!normalized) {
      setJoinError("Masukkan kode sesi dari host (misalnya RS7K4M2P).")
      return
    }
    if (!isValidMeetingCode(normalized)) {
      setJoinError(
        "Kode pertemuan terdiri dari 6 sampai 12 huruf besar atau angka tanpa spasi."
      )
      return
    }

    setJoinError(null)
    router.push(`/join/${encodeURIComponent(normalized)}`)
  }

  function resetCreateModal() {
    setCreateOpen(false)
    setTitleError(undefined)
    setMinutesError(undefined)
    setDescriptionError(undefined)
    setCreateError(null)
  }

  async function handleCreateMeetingSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTitleError(undefined)
    setMinutesError(undefined)
    setDescriptionError(undefined)
    setCreateError(null)

    const trimmed = newTitle.trim()
    if (!trimmed) {
      setTitleError("Judul pertemuan wajib diisi agar peserta mengenali topik sesi.")
      return
    }
    if (trimmed.length > 120) {
      setTitleError("Judul pertemuan maksimal 120 karakter.")
      return
    }

    const parsedMinutes = parsePlannedMinutesInput(newMinutes)
    if (!parsedMinutes.ok) {
      setMinutesError(parsedMinutes.message)
      return
    }

    const trimmedDescription = newDescription.trim()
    if (trimmedDescription.length > 500) {
      setDescriptionError("Deskripsi pertemuan maksimal 500 karakter.")
      return
    }

    setCreating(true)
    const res = await createMeeting({
      title: trimmed,
      context_id: newContextId,
      planned_minutes: parsedMinutes.value,
      description: trimmedDescription || null,
      scheduled_at: null,
    })
    setCreating(false)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        router.replace(buildLoginRedirectHref("/dashboard"))
        return
      }
      setCreateError(res.message)
      return
    }

    setMeetings((prev) => [res.data, ...prev])
    setMeetingsError(null)
    setCreatedMeeting(res.data)
    setCopiedCreatedCode(false)
    setNewTitle("")
    setNewContextId(DEFAULT_LEARNING_CONTEXT)
    setNewMinutes("")
    setNewDescription("")
    resetCreateModal()
  }

  async function handleCopyCreatedCode(code: string) {
    try {
      await navigator.clipboard.writeText(code)
      setCopiedCreatedCode(true)
      window.setTimeout(() => setCopiedCreatedCode(false), 2000)
    } catch {
      setCopiedCreatedCode(false)
    }
  }

  return (
    <AppShell
      title="Beranda"
      breadcrumb="Beranda"
      hidePageHeader
      activeNav="/dashboard"
      actions={
        <button
          type="button"
          onClick={() => {
            setCreateError(null)
            setCreateOpen(true)
          }}
          className="inline-flex min-h-10 items-center gap-2 rounded-full bg-[#9312aa] px-4 text-[12px] font-semibold text-white shadow-[0_2px_4px_0_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0e8f]"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/app/icon-plus.svg"
            alt=""
            aria-hidden="true"
            width={16}
            height={16}
            className="h-4 w-4 shrink-0"
          />
          <span>Buat Pertemuan</span>
        </button>
      }
    >
      <div className="space-y-7">
        {/* Greeting header matching Figma 496:1069 */}
        <header className="space-y-1">
          <h1 className="text-[26px] font-bold tracking-[-0.015em] text-[#1e1e24] sm:text-[30px]">
            Selamat datang, {firstName}
          </h1>
          <p className="text-[14px] text-[#6b6b76]">
            Mulai pertemuan inklusif atau olah materi pembelajaran dari satu ruang.
          </p>
        </header>

        {createdMeeting ? (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[18px] border border-[#bbf7d0] bg-[#f0fdf4] px-4 py-3.5 text-[#14532d]"
          >
            <div className="min-w-0 space-y-0.5">
              <p className="text-[13px] font-bold">
                Pertemuan &ldquo;{createdMeeting.title}&rdquo; berhasil dibuat
              </p>
              <p className="text-[12px] text-[#166534]">
                Kode sesi resmi:{" "}
                <code className="rounded bg-white px-1.5 py-0.5 font-bold text-[#14532d]">
                  {createdMeeting.code}
                </code>{" "}
                · Bagikan kode ini ke peserta atau buka ruang persiapan.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyCreatedCode(createdMeeting.code)}
                className="inline-flex min-h-9 items-center rounded-full border border-[#86efac] bg-white px-3.5 text-[12px] font-semibold text-[#166534] transition-colors hover:bg-[#dcfce7]"
              >
                {copiedCreatedCode ? "Kode disalin" : "Salin kode"}
              </button>
              <Link
                href={`/join/${encodeURIComponent(createdMeeting.code)}`}
                className="inline-flex min-h-9 items-center rounded-full bg-[#9312aa] px-4 text-[12px] font-semibold text-white transition-colors hover:bg-[#7b0e8f]"
              >
                Buka Persiapan
              </Link>
            </div>
          </div>
        ) : null}

        {/* Dual Mode Cards matching Figma 525:1262 */}
        <section
          aria-label="Dua layanan utama RuangSetara"
          className="grid gap-6 xl:grid-cols-2"
        >
          {/* Card Live (#f8dcff) */}
          <article className="flex min-w-0 flex-col justify-between gap-[18px] rounded-[24px] bg-[#f8dcff] px-5 py-6 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)] sm:px-7 sm:py-[26px]">
            <div className="space-y-3">
              <span className="inline-flex items-center rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold tracking-[0.04em] text-[#6f0d82]">
                LIVE
              </span>
              <h2 className="text-[22px] font-bold tracking-[-0.01em] text-[#1e1e24]">
                RUANGSETARA LIVE
              </h2>
              <p className="text-[13px] leading-[1.45] text-[#6f0d82]">
                Buat sesi baru atau gabung dengan kode. Subtitle &amp; avatar tampil otomatis saat berbicara.
              </p>
            </div>

            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setCreateError(null)
                    setCreateOpen(true)
                  }}
                  className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#9312aa] px-5 text-[13px] font-semibold text-white transition-colors hover:bg-[#7b0e8f]"
                >
                  Mulai pertemuan
                </button>
                <Link
                  href="/live"
                  className="inline-flex min-h-11 items-center justify-center rounded-full bg-white px-5 text-[13px] font-semibold text-[#9312aa] transition-colors hover:bg-[#fdf4ff]"
                >
                  Jadwalkan
                </Link>
              </div>

              <form onSubmit={handleJoinSubmit} noValidate className="space-y-2">
                <div className="flex items-center gap-2 rounded-full bg-white py-1.5 pr-2 pl-4 shadow-[0_2px_6px_rgba(36,18,54,0.04)] focus-within:ring-[3px] focus-within:ring-[#9312aa] focus-within:ring-offset-2">
                  <label htmlFor="dashboard-join-code" className="sr-only">
                    Masukkan kode pertemuan
                  </label>
                  <input
                    id="dashboard-join-code"
                    type="text"
                    placeholder="Kode sesi (cth: RS7K4M2P)"
                    value={joinCode}
                    onChange={(event) => {
                      setJoinCode(event.target.value.toUpperCase())
                      if (joinError) setJoinError(null)
                    }}
                    className="min-h-9 min-w-0 flex-1 bg-transparent text-[12px] text-[#1e1e24] placeholder:text-[#6b6b76] focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="inline-flex min-h-9 shrink-0 items-center justify-center rounded-full bg-[#f8dcff] px-4 text-[12px] font-semibold text-[#6f0d82] transition-colors hover:bg-[#f1c4ff]"
                  >
                    Gabung
                  </button>
                </div>
                {joinError ? (
                  <p role="alert" className="px-2 text-xs font-semibold text-[#b91c1c]">
                    {joinError}
                  </p>
                ) : null}
              </form>
            </div>
          </article>

          {/* Card Studio (#fdfb95) */}
          <article className="flex min-w-0 flex-col justify-between gap-[18px] rounded-[24px] bg-[#fdfb95] px-5 py-6 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)] sm:px-7 sm:py-[26px]">
            <div className="space-y-3">
              <span className="inline-flex items-center rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold tracking-[0.04em] text-[#4a4300]">
                STUDIO
              </span>
              <h2 className="text-[22px] font-bold tracking-[-0.01em] text-[#1e1e24]">
                RUANGSETARA STUDIO
              </h2>
              <p className="text-[13px] leading-[1.45] text-[#4a4300]">
                Unggah video (MP4) atau audio (MP3/WAV) maks. 10 menit / 150 MB. Hasil tersimpan pribadi.
              </p>
            </div>

            <div className="space-y-4">
              <Link
                href="/studio"
                className="flex items-center gap-3 rounded-[16px] bg-white/75 px-4 py-4 transition-colors hover:bg-white"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/app/icon-upload.svg"
                  alt=""
                  aria-hidden="true"
                  width={24}
                  height={24}
                  className="h-6 w-6 shrink-0"
                />
                <div className="min-w-0">
                  <p className="text-[13px] font-bold text-[#1e1e24]">
                    Unggah video atau audio
                  </p>
                  <p className="text-[11px] text-[#4a4300]">
                    MP4, MP3, WAV · Maks. 150 MB · 10 menit
                  </p>
                </div>
              </Link>

              <div className="flex flex-wrap items-center gap-2.5">
                <Link
                  href="/studio"
                  className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#9312aa] px-5 text-[13px] font-semibold text-white transition-colors hover:bg-[#7b0e8f]"
                >
                  Olah materi baru
                </Link>
                <Link
                  href="/studio"
                  className="inline-flex min-h-11 items-center justify-center rounded-full bg-white px-5 text-[13px] font-semibold text-[#1e1e24] transition-colors hover:bg-[#fdf4ff]"
                >
                  Lihat koleksi
                </Link>
              </div>
            </div>
          </article>
        </section>

        {/* Bottom Lists: Jadwal terdekat & Materi terbaru matching Figma 525:1263 */}
        <section
          aria-label="Aktivitas terbaru"
          className="grid gap-6 xl:grid-cols-2"
        >
          {/* Jadwal terdekat */}
          <div className="flex min-w-0 flex-col gap-3.5 rounded-[20px] bg-white px-4 py-5 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)] sm:px-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-bold text-[#1e1e24]">
                Jadwal terdekat
              </h2>
              <Link
                href="/live"
                className="text-[12px] font-semibold text-[#9312aa] hover:underline"
              >
                Lihat semua →
              </Link>
            </div>

            {meetingsLoading ? (
              <LoadingState label="Memuat jadwal pertemuan..." rows={3} />
            ) : meetingsError ? (
              <ErrorState
                title="Gagal memuat jadwal pertemuan"
                description={meetingsError}
                onRetry={() => void loadMeetings()}
              />
            ) : prioritizedMeetings.length === 0 ? (
              <EmptyState
                title="Belum ada pertemuan"
                description="Buat pertemuan baru atau masukkan kode undangan untuk bergabung."
                action={
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      setCreateError(null)
                      setCreateOpen(true)
                    }}
                  >
                    Buat Pertemuan
                  </Button>
                }
              />
            ) : (
              <div className="space-y-3">
                {prioritizedMeetings.map((meeting) => {
                  const ctx = getLearningContextMeta(meeting.context_id)
                  const isActive = meeting.status === "active"
                  const isUpcoming = isUpcomingMeetingStatus(meeting.status)
                  const roleLabel = meeting.role === "host" ? "Host" : "Peserta"
                  const scheduleLabel = formatMeetingScheduleLabel(
                    meeting.scheduled_at,
                    meeting.planned_minutes,
                    meeting.created_at
                  )

                  return (
                    <div
                      key={meeting.id}
                      className="flex items-center gap-3 rounded-[14px] bg-[#f7f7fa] px-3.5 py-3"
                    >
                      <span
                        aria-hidden="true"
                        className={[
                          "flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] text-[12px] font-bold",
                          isUpcoming
                            ? "bg-[#f8dcff] text-[#6f0d82]"
                            : "bg-white text-[#6b6b76]",
                        ].join(" ")}
                      >
                        {isUpcoming ? "L" : "R"}
                      </span>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold text-[#1e1e24]">
                          {meeting.title}
                        </p>
                        <p className="truncate text-[11px] text-[#6b6b76]">
                          {scheduleLabel} · {roleLabel} · {ctx.shortLabel}
                        </p>
                      </div>

                      {isActive ? (
                        <Link
                          href={`/join/${encodeURIComponent(meeting.code)}`}
                          className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-[#f8dcff] px-4 text-[11px] font-semibold text-[#6f0d82] transition-colors hover:bg-[#efc3ff]"
                        >
                          Gabung
                        </Link>
                      ) : isUpcoming ? (
                        <Link
                          href={`/join/${encodeURIComponent(meeting.code)}`}
                          className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-white px-3.5 text-[11px] font-semibold text-[#52525b] transition-colors hover:text-[#9312aa]"
                        >
                          Persiapan
                        </Link>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-white px-3 py-1.5 text-[11px] font-semibold text-[#52525b]">
                          {mapServerMeetingStatusLabel(meeting.status)}
                        </span>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Materi terbaru */}
          <div className="flex min-w-0 flex-col gap-3.5 rounded-[20px] bg-white px-4 py-5 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)] sm:px-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[16px] font-bold text-[#1e1e24]">
                Materi terbaru
              </h2>
              <Link
                href="/studio"
                className="text-[12px] font-semibold text-[#9312aa] hover:underline"
              >
                Lihat semua →
              </Link>
            </div>

            {assetsLoading ? (
              <LoadingState label="Memuat koleksi Studio..." rows={3} />
            ) : assetsError ? (
              <ErrorState
                title="Gagal memuat materi terbaru"
                description={assetsError}
                onRetry={() => void loadStudioAssets()}
              />
            ) : studioAssets.length === 0 ? (
              <EmptyState
                title="Belum ada materi Studio"
                description="Unggah video atau audio pembelajaran untuk membuat subtitle dan visual BISINDO pribadi."
                action={
                  <Link
                    href="/studio"
                    className="inline-flex min-h-10 items-center justify-center rounded-full bg-[#9312aa] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#7b0e8f]"
                  >
                    Buka Studio
                  </Link>
                }
              />
            ) : (
              <div className="space-y-3">
                {studioAssets.slice(0, 3).map((asset) => {
                  const visual = getStudioAssetVisualMeta(asset.status)

                  return (
                    <Link
                      key={asset.asset_id}
                      href="/studio"
                      className="flex items-center gap-3 rounded-[14px] bg-[#f7f7fa] px-3.5 py-3 transition-colors hover:bg-[#f2edf7]"
                    >
                      <span
                        aria-hidden="true"
                        className={`flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] ${visual.iconBg}`}
                      >
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={visual.iconSrc}
                          alt=""
                          width={16}
                          height={16}
                          className="h-4 w-4"
                        />
                      </span>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold text-[#1e1e24]">
                          {asset.title}
                        </p>
                        <p className="truncate text-[11px] text-[#6b6b76]">
                          {formatStudioAssetNote(asset)}
                        </p>
                      </div>

                      <span
                        className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-[11px] font-semibold ${visual.badgeClass}`}
                      >
                        {visual.label}
                      </span>
                    </Link>
                  )
                })}
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Create meeting modal wired to POST /api/v1/meetings */}
      <Dialog
        open={createOpen}
        onClose={resetCreateModal}
        title="Buat pertemuan baru"
        description="Pilih judul dan konteks materi sebelum sesi dimulai. Kapasitas maksimal 10 peserta termasuk host."
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={creating}
              onClick={resetCreateModal}
            >
              Batal
            </Button>
            <Button
              type="submit"
              form="form-buat-pertemuan-dashboard"
              variant="primary"
              size="sm"
              disabled={creating}
            >
              {creating ? "Menyimpan..." : "Simpan sesi"}
            </Button>
          </>
        }
      >
        <form
          id="form-buat-pertemuan-dashboard"
          onSubmit={(event) => void handleCreateMeetingSubmit(event)}
          noValidate
          className="space-y-4"
        >
          {createError ? (
            <Alert
              tone="error"
              title="Gagal membuat pertemuan"
              description={createError}
            />
          ) : null}

          <InputField
            id="modal-meeting-title"
            label="Judul pertemuan"
            placeholder="Contoh: Pembahasan IPA: Perubahan Wujud Benda"
            required
            value={newTitle}
            onChange={(event) => {
              setNewTitle(event.target.value)
              if (titleError) setTitleError(undefined)
            }}
            error={titleError}
          />

          <div className="space-y-1.5">
            <label
              htmlFor="modal-meeting-context"
              className="block text-sm font-semibold text-[#1e1e24]"
            >
              Konteks materi BISINDO
            </label>
            <select
              id="modal-meeting-context"
              value={newContextId}
              onChange={(event) =>
                setNewContextId(event.target.value as LearningContextId)
              }
              className="min-h-11 w-full rounded-xl border border-[#d6d0dc] bg-[#f4f1f8] px-3.5 text-sm text-[#1e1e24] focus:border-[#9312aa] focus:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
            >
              {LEARNING_CONTEXT_OPTIONS.map((opt) => (
                <option key={opt.id} value={opt.id}>
                  {opt.label}
                </option>
              ))}
            </select>
            <p className="text-xs text-[#6b6b76]">
              Konteks bawaan adalah Umum dan tidak dapat diubah setelah sesi dimulai.
            </p>
          </div>

          <InputField
            id="modal-meeting-minutes"
            label="Estimasi durasi (menit, opsional)"
            type="number"
            min={5}
            max={240}
            placeholder="Contoh: 45"
            value={newMinutes}
            onChange={(event) => {
              setNewMinutes(event.target.value)
              if (minutesError) setMinutesError(undefined)
            }}
            error={minutesError}
            hint="Rentang 5 sampai 240 menit."
          />

          <TextareaField
            id="modal-meeting-description"
            label="Deskripsi singkat (opsional)"
            placeholder="Catatan topik atau tujuan diskusi untuk peserta."
            rows={2}
            value={newDescription}
            onChange={(event) => {
              setNewDescription(event.target.value)
              if (descriptionError) setDescriptionError(undefined)
            }}
            error={descriptionError}
          />
        </form>
      </Dialog>
    </AppShell>
  )
}
