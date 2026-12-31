"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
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
  DEFAULT_LEARNING_CONTEXT,
  LEARNING_CONTEXT_OPTIONS,
  getLearningContextMeta,
  isValidMeetingCode,
  normalizeMeetingCode,
  type LearningContextId,
} from "@/features/live/contracts"
import {
  cancelMeeting,
  combineDateAndTimeToIso,
  createMeeting,
  formatMeetingScheduleLabel,
  hideMeetingHistory,
  isUpcomingMeetingStatus,
  listMeetings,
  mapServerMeetingStatusLabel,
  parsePlannedMinutesInput,
  splitIsoToLocalDateAndTime,
  updateMeeting,
  type ServerMeeting,
} from "@/features/live/meetings-api"

type ScheduleTab = "upcoming" | "history"

export function LiveEntryView() {
  const router = useRouter()

  const [meetings, setMeetings] = useState<ServerMeeting[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)

  const [activeTab, setActiveTab] = useState<ScheduleTab>("upcoming")
  const tabRefs = useRef<Partial<Record<ScheduleTab, HTMLButtonElement | null>>>({})

  // Schedule create form state (matching Figma 535:1355 + FR-13 context_id)
  const [title, setTitle] = useState("")
  const [date, setDate] = useState("")
  const [startTime, setStartTime] = useState("")
  const [plannedMinutes, setPlannedMinutes] = useState("")
  const [contextId, setContextId] = useState<LearningContextId>(
    DEFAULT_LEARNING_CONTEXT
  )
  const [description, setDescription] = useState("")
  const [creating, setCreating] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [formNotice, setFormNotice] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [lastCreated, setLastCreated] = useState<ServerMeeting | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  // Quick join by code state
  const [joinCode, setJoinCode] = useState("")
  const [joinError, setJoinError] = useState<string | null>(null)

  // Edit scheduled meeting dialog state (PATCH /api/v1/meetings/[id])
  const [editTarget, setEditTarget] = useState<ServerMeeting | null>(null)
  const [editTitle, setEditTitle] = useState("")
  const [editDate, setEditDate] = useState("")
  const [editTime, setEditTime] = useState("")
  const [editMinutes, setEditMinutes] = useState("")
  const [editContextId, setEditContextId] = useState<LearningContextId>(
    DEFAULT_LEARNING_CONTEXT
  )
  const [editDescription, setEditDescription] = useState("")
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)

  // Cancel confirmation dialog state (POST /api/v1/meetings/[id]/cancel)
  const [cancelTarget, setCancelTarget] = useState<ServerMeeting | null>(null)
  const [cancelling, setCancelling] = useState(false)
  const [cancelError, setCancelError] = useState<string | null>(null)

  // Hide history busy tracking (DELETE /api/v1/meetings/[id]/history)
  const [hidingId, setHidingId] = useState<string | null>(null)

  const applyMeetingsResult = useCallback(
    (res: Awaited<ReturnType<typeof listMeetings>>) => {
      if (!res.ok) {
        if (res.status === 401 || res.code === "AUTH_REQUIRED") {
          router.replace(buildLoginRedirectHref("/live"))
          return
        }
        setLoadError(res.message)
        setLoading(false)
        return
      }
      setMeetings(res.data)
      setLoading(false)
    },
    [router]
  )

  const loadMeetings = useCallback(async () => {
    setLoading(true)
    setLoadError(null)
    const res = await listMeetings()
    applyMeetingsResult(res)
  }, [applyMeetingsResult])

  useEffect(() => {
    let active = true
    void listMeetings().then((res) => {
      if (active) applyMeetingsResult(res)
    })
    return () => {
      active = false
    }
  }, [applyMeetingsResult])

  const upcomingMeetings = meetings.filter((item) =>
    isUpcomingMeetingStatus(item.status)
  )
  const historyMeetings = meetings.filter(
    (item) => !isUpcomingMeetingStatus(item.status)
  )
  const visibleMeetings =
    activeTab === "upcoming" ? upcomingMeetings : historyMeetings

  function handleScheduleTabKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    currentIndex: number
  ) {
    const order: ScheduleTab[] = ["upcoming", "history"]
    let nextIndex: number | null = null
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % order.length
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + order.length) % order.length
    } else if (event.key === "Home") {
      nextIndex = 0
    } else if (event.key === "End") {
      nextIndex = order.length - 1
    }
    if (nextIndex === null) return
    event.preventDefault()
    const nextTab = order[nextIndex]
    setActiveTab(nextTab)
    tabRefs.current[nextTab]?.focus()
  }

  function handleJoin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const normalized = normalizeMeetingCode(joinCode)
    if (!normalized) {
      setJoinError("Tempelkan kode sesi dari host (misalnya RS7K4M2P).")
      return
    }
    if (!isValidMeetingCode(normalized)) {
      setJoinError(
        "Gunakan 6 sampai 12 karakter huruf besar atau angka tanpa spasi."
      )
      return
    }
    setJoinError(null)
    router.push(`/join/${encodeURIComponent(normalized)}`)
  }

  async function handleCreateSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormNotice(null)
    setFormError(null)
    setActionError(null)

    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      setFormError("Judul pertemuan wajib diisi.")
      return
    }
    if (trimmedTitle.length > 120) {
      setFormError("Judul pertemuan maksimal 120 karakter.")
      return
    }
    if (startTime.trim() && !date.trim()) {
      setFormError("Pilih tanggal terlebih dahulu jika mengisi waktu mulai.")
      return
    }

    const parsedMinutes = parsePlannedMinutesInput(plannedMinutes)
    if (!parsedMinutes.ok) {
      setFormError(parsedMinutes.message)
      return
    }

    const trimmedDescription = description.trim()
    if (trimmedDescription.length > 500) {
      setFormError("Deskripsi pertemuan maksimal 500 karakter.")
      return
    }

    const scheduledAtIso = date.trim()
      ? combineDateAndTimeToIso(date, startTime)
      : null
    if (date.trim() && !scheduledAtIso) {
      setFormError("Format tanggal atau waktu mulai tidak valid.")
      return
    }

    setCreating(true)
    const res = await createMeeting({
      title: trimmedTitle,
      description: trimmedDescription || null,
      scheduled_at: scheduledAtIso,
      planned_minutes: parsedMinutes.value,
      context_id: contextId,
    })
    setCreating(false)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        router.replace(buildLoginRedirectHref("/live"))
        return
      }
      setFormError(res.message)
      return
    }

    setMeetings((prev) => [res.data, ...prev])
    setLoadError(null)
    setLastCreated(res.data)
    setActiveTab("upcoming")
    setTitle("")
    setDate("")
    setStartTime("")
    setPlannedMinutes("")
    setDescription("")
    setContextId(DEFAULT_LEARNING_CONTEXT)
    setFormNotice(
      `Jadwal "${res.data.title}" (${res.data.code}) berhasil disimpan ke daftar Mendatang.`
    )
  }

  function openEditDialog(meeting: ServerMeeting) {
    const parts = splitIsoToLocalDateAndTime(meeting.scheduled_at)
    setEditTarget(meeting)
    setEditTitle(meeting.title)
    setEditDate(parts.date)
    setEditTime(parts.time)
    setEditMinutes(
      typeof meeting.planned_minutes === "number"
        ? String(meeting.planned_minutes)
        : ""
    )
    setEditContextId(meeting.context_id)
    setEditDescription(meeting.description ?? "")
    setEditError(null)
  }

  async function handleSaveEdit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!editTarget) return
    setEditError(null)

    const trimmedTitle = editTitle.trim()
    if (!trimmedTitle) {
      setEditError("Judul pertemuan wajib diisi.")
      return
    }
    if (trimmedTitle.length > 120) {
      setEditError("Judul pertemuan maksimal 120 karakter.")
      return
    }
    if (editTime.trim() && !editDate.trim()) {
      setEditError("Pilih tanggal terlebih dahulu jika mengisi waktu mulai.")
      return
    }

    const parsedMinutes = parsePlannedMinutesInput(editMinutes)
    if (!parsedMinutes.ok) {
      setEditError(parsedMinutes.message)
      return
    }

    const trimmedDesc = editDescription.trim()
    if (trimmedDesc.length > 500) {
      setEditError("Deskripsi pertemuan maksimal 500 karakter.")
      return
    }

    const scheduledAtIso = editDate.trim()
      ? combineDateAndTimeToIso(editDate, editTime)
      : null
    if (editDate.trim() && !scheduledAtIso) {
      setEditError("Format tanggal atau waktu mulai tidak valid.")
      return
    }

    setEditSaving(true)
    const res = await updateMeeting(editTarget.id, {
      title: trimmedTitle,
      description: trimmedDesc || null,
      scheduled_at: scheduledAtIso,
      planned_minutes: parsedMinutes.value,
      ...(editContextId === editTarget.context_id ? {} : { context_id: editContextId }),
    })
    setEditSaving(false)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        router.replace(buildLoginRedirectHref("/live"))
        return
      }
      setEditError(res.message)
      return
    }

    setMeetings((prev) =>
      prev.map((item) =>
        item.id === editTarget.id
          ? {
              ...item,
              title: res.data.title,
              description: res.data.description,
              scheduled_at: res.data.scheduled_at,
              planned_minutes: res.data.planned_minutes,
              context_id: res.data.context_id,
              status: res.data.status,
              updated_at: res.data.updated_at,
            }
          : item
      )
    )
    setFormNotice(`Jadwal "${res.data.title}" berhasil diperbarui.`)
    setEditTarget(null)
  }

  async function handleConfirmCancel() {
    if (!cancelTarget) return
    setCancelling(true)
    setCancelError(null)
    const res = await cancelMeeting(cancelTarget.id)
    setCancelling(false)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        router.replace(buildLoginRedirectHref("/live"))
        return
      }
      setCancelError(res.message)
      return
    }

    setMeetings((prev) =>
      prev.map((item) =>
        item.id === cancelTarget.id ? { ...item, status: "cancelled" } : item
      )
    )
    setFormNotice(
      `Pertemuan "${cancelTarget.title}" dibatalkan dan dipindahkan ke Riwayat.`
    )
    setCancelTarget(null)
  }

  async function handleHideHistory(meeting: ServerMeeting) {
    setActionError(null)
    setFormNotice(null)
    setHidingId(meeting.id)
    const res = await hideMeetingHistory(meeting.id)
    setHidingId(null)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        router.replace(buildLoginRedirectHref("/live"))
        return
      }
      setActionError(res.message)
      return
    }

    setMeetings((prev) => prev.filter((item) => item.id !== meeting.id))
    setFormNotice(`Riwayat "${meeting.title}" disembunyikan dari daftar Anda.`)
  }

  async function handleCopyText(key: string, text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setCopiedKey(key)
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current))
      }, 2000)
    } catch {
      setFormNotice(`Salin secara manual: ${text}`)
    }
  }

  return (
    <AppShell
      title="Jadwal & Riwayat Pertemuan"
      breadcrumb="RuangSetara Live / Jadwal & Riwayat"
      hidePageHeader
      activeNav="/live#jadwal"
    >
      <div id="jadwal" className="space-y-6">
        {/* Page Header matching Figma 535:1346 */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-[24px] font-bold tracking-[-0.015em] text-[#1e1e24] sm:text-[28px]">
              Jadwal &amp; Riwayat Pertemuan
            </h1>
            <p className="text-[13px] text-[#5c5c66]">
              Buat pertemuan mandiri dengan kode unik tanpa kelas permanen.
            </p>
          </div>

          <Link
            href="/live/start"
            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-[#9312aa] px-5 text-[13px] font-semibold text-white shadow-[0_2px_4px_0_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0e8f]"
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
            <span>Mulai sesi sekarang</span>
          </Link>
        </header>

        {actionError ? (
          <Alert
            tone="error"
            title="Aksi pertemuan gagal"
            description={actionError}
          />
        ) : null}

        {formNotice ? (
          <Alert
            tone="success"
            title="Pembaruan jadwal"
            description={formNotice}
          />
        ) : null}

        {/* Two-column workspace matching Figma 541:1547 */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:items-start">
          {/* Left column: Form Jadwal wired to POST /api/v1/meetings */}
          <section
            aria-label="Buat atau jadwalkan pertemuan"
            className="flex flex-col gap-4 rounded-[22px] bg-white p-6 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)]"
          >
            <h2 className="text-[17px] font-bold text-[#1e1e24]">
              Buat atau jadwalkan pertemuan
            </h2>

            {formError ? (
              <Alert
                tone="error"
                title="Periksa isian formulir"
                description={formError}
              />
            ) : null}

            <form
              onSubmit={(event) => void handleCreateSchedule(event)}
              noValidate
              className="flex flex-col gap-4"
            >
              <div className="space-y-1.5">
                <label
                  htmlFor="schedule-title"
                  className="block text-[12px] font-semibold text-[#1e1e24]"
                >
                  Judul pertemuan <span className="text-[#b91c1c]">*</span>
                </label>
                <input
                  id="schedule-title"
                  type="text"
                  required
                  placeholder="Pembahasan IPA: Perubahan Wujud Benda"
                  value={title}
                  onChange={(event) => {
                    setTitle(event.target.value)
                    if (formError) setFormError(null)
                  }}
                  className="min-h-11 w-full rounded-[12px] border border-transparent bg-[#f4f1f8] px-3.5 text-[13px] text-[#1e1e24] placeholder:text-[#6b6b76] focus:border-[#9312aa] focus:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label
                    htmlFor="schedule-date"
                    className="block text-[12px] font-semibold text-[#1e1e24]"
                  >
                    Tanggal (opsional)
                  </label>
                  <input
                    id="schedule-date"
                    type="date"
                    value={date}
                    onChange={(event) => {
                      setDate(event.target.value)
                      if (formError) setFormError(null)
                    }}
                    className="min-h-11 w-full rounded-[12px] border border-transparent bg-[#f4f1f8] px-3.5 text-[13px] text-[#1e1e24] focus:border-[#9312aa] focus:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="schedule-time"
                    className="block text-[12px] font-semibold text-[#1e1e24]"
                  >
                    Waktu mulai (opsional)
                  </label>
                  <input
                    id="schedule-time"
                    type="time"
                    value={startTime}
                    onChange={(event) => {
                      setStartTime(event.target.value)
                      if (formError) setFormError(null)
                    }}
                    className="min-h-11 w-full rounded-[12px] border border-transparent bg-[#f4f1f8] px-3.5 text-[13px] text-[#1e1e24] focus:border-[#9312aa] focus:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
                  />
                </div>
              </div>

              {/* Official FR-13 4-option context_id selector */}
              <div className="space-y-1.5">
                <label
                  htmlFor="schedule-context"
                  className="block text-[12px] font-semibold text-[#1e1e24]"
                >
                  Konteks materi BISINDO
                </label>
                <select
                  id="schedule-context"
                  value={contextId}
                  onChange={(event) =>
                    setContextId(event.target.value as LearningContextId)
                  }
                  className="min-h-11 w-full rounded-[12px] border border-transparent bg-[#f4f1f8] px-3.5 text-[13px] text-[#1e1e24] focus:border-[#9312aa] focus:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
                >
                  {LEARNING_CONTEXT_OPTIONS.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                    </option>
                  ))}
                </select>
                <p className="text-[11px] leading-relaxed text-[#6b6b76]">
                  {getLearningContextMeta(contextId).hint} Konteks terkunci setelah sesi dimulai.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-[140px_minmax(0,1fr)]">
                <div className="space-y-1.5">
                  <label
                    htmlFor="schedule-minutes"
                    className="block text-[12px] font-semibold text-[#1e1e24]"
                  >
                    Durasi (menit)
                  </label>
                  <input
                    id="schedule-minutes"
                    type="number"
                    min={5}
                    max={240}
                    placeholder="45"
                    value={plannedMinutes}
                    onChange={(event) => {
                      setPlannedMinutes(event.target.value)
                      if (formError) setFormError(null)
                    }}
                    className="min-h-11 w-full rounded-[12px] border border-transparent bg-[#f4f1f8] px-3.5 text-[13px] text-[#1e1e24] placeholder:text-[#6b6b76] focus:border-[#9312aa] focus:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="schedule-desc"
                    className="block text-[12px] font-semibold text-[#1e1e24]"
                  >
                    Deskripsi singkat (opsional)
                  </label>
                  <input
                    id="schedule-desc"
                    type="text"
                    placeholder="Membahas mencair, membeku, menguap."
                    value={description}
                    onChange={(event) => {
                      setDescription(event.target.value)
                      if (formError) setFormError(null)
                    }}
                    className="min-h-11 w-full rounded-[12px] border border-transparent bg-[#f4f1f8] px-3.5 text-[13px] text-[#1e1e24] placeholder:text-[#6b6b76] focus:border-[#9312aa] focus:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
                  />
                </div>
              </div>

              {/* Server-generated code & link block */}
              {lastCreated ? (
                <div className="flex flex-col gap-2.5 rounded-[14px] bg-[#fdf4ff] px-3.5 py-3 shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)]">
                  <p className="text-[10px] font-bold tracking-[0.05em] text-[#6f0d82]">
                    KODE &amp; TAUTAN UNIK TERBARU
                  </p>
                  <div className="flex items-center justify-between gap-2">
                    <code className="truncate text-[13px] font-semibold text-[#1e1e24]">
                      {lastCreated.join_url}
                    </code>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyText("latest-code", lastCreated.code)
                        }
                        className="inline-flex min-h-8 items-center rounded-full bg-white px-3 text-[11px] font-semibold text-[#9312aa] transition-colors hover:bg-[#f8dcff]"
                      >
                        {copiedKey === "latest-code" ? "Disalin" : "Salin kode"}
                      </button>
                      <Link
                        href={`/join/${encodeURIComponent(lastCreated.code)}`}
                        className="inline-flex min-h-8 items-center rounded-full bg-[#9312aa] px-3 text-[11px] font-semibold text-white transition-colors hover:bg-[#7b0e8f]"
                      >
                        Persiapan
                      </Link>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="rounded-[14px] bg-[#fdf4ff] px-3.5 py-3">
                  <p className="text-[10px] font-bold tracking-[0.05em] text-[#6f0d82]">
                    KODE &amp; TAUTAN UNIK OTOMATIS
                  </p>
                  <p className="mt-1 text-[12px] leading-relaxed text-[#52525b]">
                    Kode unik 8 karakter dan tautan undangan akan dibuat otomatis oleh server saat jadwal disimpan.
                  </p>
                </div>
              )}

              <p className="text-[11px] text-[#6b6b76]">
                Kolom dengan tanda (<span className="text-[#b91c1c]">*</span>) wajib diisi.
              </p>

              <button
                type="submit"
                disabled={creating}
                className="inline-flex min-h-12 w-full items-center justify-center rounded-full bg-[#9312aa] px-5 text-[13px] font-semibold text-white shadow-[0_2px_4px_0_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0e8f] disabled:cursor-not-allowed disabled:opacity-60"
              >
                {creating ? "Menyimpan jadwal..." : "Simpan jadwal pertemuan"}
              </button>
            </form>
          </section>

          {/* Right column: Quick join + Filtered Daftar Pertemuan */}
          <div className="flex flex-col gap-5">
            {/* Compact inline join bar */}
            <form
              onSubmit={handleJoin}
              noValidate
              className="rounded-[20px] bg-white p-4 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)] sm:px-5"
            >
              <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                <label
                  htmlFor="live-quick-join"
                  className="text-[12px] font-semibold text-[#1e1e24] sm:shrink-0"
                >
                  Gabung cepat:
                </label>
                <input
                  id="live-quick-join"
                  type="text"
                  placeholder="Masukkan kode sesi (cth: RS7K4M2P)"
                  value={joinCode}
                  onChange={(event) => {
                    setJoinCode(event.target.value.toUpperCase())
                    if (joinError) setJoinError(null)
                  }}
                  className="min-h-10 min-w-0 flex-1 rounded-full bg-[#f4f1f8] px-4 text-[13px] text-[#1e1e24] placeholder:text-[#6b6b76] focus:border focus:border-[#9312aa] focus:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
                />
                <button
                  type="submit"
                  className="inline-flex min-h-10 shrink-0 items-center justify-center rounded-full bg-[#f8dcff] px-5 text-[12px] font-semibold text-[#6f0d82] transition-colors hover:bg-[#f0c2ff]"
                >
                  Buka Persiapan
                </button>
              </div>
              {joinError ? (
                <p role="alert" className="mt-2 text-xs font-semibold text-[#b91c1c]">
                  {joinError}
                </p>
              ) : null}
            </form>

            {/* Daftar Pertemuan with working Mendatang / Riwayat filter tabs */}
            <section
              aria-label="Daftar pertemuan"
              className="flex flex-col gap-4 rounded-[22px] bg-white p-6 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)]"
            >
              <div
                role="tablist"
                aria-label="Filter daftar pertemuan"
                className="flex flex-wrap items-center gap-2"
              >
                <button
                  ref={(el) => {
                    tabRefs.current.upcoming = el
                  }}
                  type="button"
                  role="tab"
                  id="schedule-tab-upcoming"
                  aria-selected={activeTab === "upcoming"}
                  aria-controls="schedule-tabpanel-upcoming"
                  tabIndex={activeTab === "upcoming" ? 0 : -1}
                  onClick={() => setActiveTab("upcoming")}
                  onKeyDown={(event) => handleScheduleTabKeyDown(event, 0)}
                  className={[
                    "inline-flex min-h-9 items-center rounded-full px-3.5 text-[12px] font-semibold transition-colors",
                    activeTab === "upcoming"
                      ? "bg-[#f8dcff] text-[#6f0d82]"
                      : "bg-[#f7f7fa] text-[#52525b] hover:text-[#1e1e24]",
                  ].join(" ")}
                >
                  Mendatang ({upcomingMeetings.length})
                </button>
                <button
                  ref={(el) => {
                    tabRefs.current.history = el
                  }}
                  type="button"
                  role="tab"
                  id="schedule-tab-history"
                  aria-selected={activeTab === "history"}
                  aria-controls="schedule-tabpanel-history"
                  tabIndex={activeTab === "history" ? 0 : -1}
                  onClick={() => setActiveTab("history")}
                  onKeyDown={(event) => handleScheduleTabKeyDown(event, 1)}
                  className={[
                    "inline-flex min-h-9 items-center rounded-full px-3.5 text-[12px] font-semibold transition-colors",
                    activeTab === "history"
                      ? "bg-[#f8dcff] text-[#6f0d82]"
                      : "bg-[#f7f7fa] text-[#52525b] hover:text-[#1e1e24]",
                  ].join(" ")}
                >
                  Riwayat ({historyMeetings.length})
                </button>
              </div>

              <div
                role="tabpanel"
                id={
                  activeTab === "upcoming"
                    ? "schedule-tabpanel-upcoming"
                    : "schedule-tabpanel-history"
                }
                aria-labelledby={
                  activeTab === "upcoming"
                    ? "schedule-tab-upcoming"
                    : "schedule-tab-history"
                }
              >
                {loading ? (
                  <LoadingState label="Memuat daftar pertemuan..." rows={3} />
                ) : loadError ? (
                  <ErrorState
                    title="Gagal memuat daftar pertemuan"
                    description={loadError}
                    onRetry={() => void loadMeetings()}
                  />
                ) : visibleMeetings.length === 0 ? (
                  <EmptyState
                    title={
                      activeTab === "upcoming"
                        ? "Belum ada jadwal pertemuan mendatang"
                        : "Belum ada riwayat pertemuan"
                    }
                    description={
                      activeTab === "upcoming"
                        ? "Isi formulir di sebelah kiri untuk membuat pertemuan baru dengan kode unik."
                        : "Riwayat sesi yang sudah berakhir atau dibatalkan akan tampil di sini tanpa rekaman otomatis."
                    }
                  />
                ) : (
                  <div className="space-y-3">
                    {visibleMeetings.map((meeting) => {
                      const ctx = getLearningContextMeta(meeting.context_id)
                      const isUpcoming = isUpcomingMeetingStatus(meeting.status)
                      const isHost = meeting.role === "host"
                      const canEditOrCancel =
                        isHost && meeting.status === "scheduled"
                      const roleLabel = isHost ? "Host" : "Peserta"
                      const scheduleLabel = formatMeetingScheduleLabel(
                        meeting.scheduled_at,
                        meeting.planned_minutes,
                        meeting.created_at
                      )
                      const statusLabel = mapServerMeetingStatusLabel(
                        meeting.status
                      )
                      const statusPillClass =
                        meeting.status === "active"
                          ? "bg-[#dcfce7] text-[#15803d]"
                          : meeting.status === "cancelled"
                            ? "bg-[#fee2e2] text-[#b91c1c]"
                            : "bg-white text-[#52525b]"

                      return (
                        <article
                          key={meeting.id}
                          className="flex flex-col gap-3 rounded-[14px] bg-[#f7f7fa] px-4 py-3.5 shadow-[0_8px_18px_-3px_rgba(36,18,54,0.04),0_2px_4px_0_rgba(36,18,54,0.02)]"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <h3 className="text-[13px] font-bold text-[#1e1e24]">
                                  {meeting.title}
                                </h3>
                                <span className="inline-flex items-center rounded-full bg-[#fdf4ff] px-2.5 py-0.5 text-[10px] font-semibold text-[#6f0d82]">
                                  {ctx.shortLabel}
                                </span>
                                <span
                                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${statusPillClass}`}
                                >
                                  {statusLabel}
                                </span>
                              </div>
                              <p className="text-[11px] text-[#6b6b76]">
                                {scheduleLabel}
                              </p>
                              {meeting.description ? (
                                <p className="text-[12px] leading-relaxed text-[#52525b]">
                                  {meeting.description}
                                </p>
                              ) : null}
                            </div>

                            <p className="text-[11px] font-medium text-[#6b6b76]">
                              Kode{" "}
                              <span className="font-semibold text-[#1e1e24]">
                                {meeting.code}
                              </span>{" "}
                              · {roleLabel}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center justify-end gap-2">
                            {isUpcoming ? (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void handleCopyText(meeting.id, meeting.code)
                                  }
                                  className="inline-flex min-h-9 items-center rounded-full border border-[#d6d0dc] bg-white px-3.5 text-[11px] font-semibold text-[#1e1e24] transition-colors hover:bg-[#fdf4ff]"
                                >
                                  {copiedKey === meeting.id
                                    ? "Kode disalin"
                                    : "Salin kode"}
                                </button>
                                {canEditOrCancel ? (
                                  <button
                                    type="button"
                                    onClick={() => openEditDialog(meeting)}
                                    className="inline-flex min-h-9 items-center rounded-full border border-[#9312aa] bg-white px-3.5 text-[11px] font-semibold text-[#9312aa] transition-colors hover:bg-[#fdf4ff]"
                                  >
                                    Pengaturan
                                  </button>
                                ) : null}
                                <Link
                                  href={`/join/${encodeURIComponent(meeting.code)}`}
                                  className="inline-flex min-h-9 items-center rounded-full bg-[#9312aa] px-4 text-[11px] font-semibold text-white transition-colors hover:bg-[#7b0e8f]"
                                >
                                  {meeting.status === "active"
                                    ? "Gabung"
                                    : isHost
                                      ? "Mulai"
                                      : "Persiapan"}
                                </Link>
                              </>
                            ) : (
                              <>
                                <span className="mr-auto text-[11px] text-[#6b6b76]">
                                  {meeting.status === "cancelled"
                                    ? "Pertemuan dibatalkan oleh host"
                                    : "Sesi berakhir · suara tidak direkam otomatis"}
                                </span>
                                <button
                                  type="button"
                                  disabled={hidingId === meeting.id}
                                  onClick={() => void handleHideHistory(meeting)}
                                  className="inline-flex min-h-9 items-center rounded-full bg-white px-3.5 text-[11px] font-semibold text-[#1e1e24] shadow-[0_2px_4px_0_rgba(36,18,54,0.03)] transition-colors hover:bg-[#fee2e2] hover:text-[#b91c1c] disabled:cursor-not-allowed disabled:opacity-60"
                                >
                                  {hidingId === meeting.id
                                    ? "Menyembunyikan..."
                                    : "Sembunyikan"}
                                </button>
                              </>
                            )}
                          </div>
                        </article>
                      )
                    })}
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      </div>

      {/* Host Controls / Meeting Settings dialog matching Figma 03c (636:967) */}
      <Dialog
        open={Boolean(editTarget)}
        onClose={() => {
          if (!editSaving) setEditTarget(null)
        }}
        size="lg"
        title="Pengaturan pertemuan"
        description={
          editTarget
            ? `${editTarget.title} · Kode: ${editTarget.code}`
            : "Perubahan hanya dapat disimpan sebelum pertemuan dimulai oleh host."
        }
        footer={
          <div className="flex w-full flex-wrap items-center justify-between gap-2.5">
            {editTarget ? (
              <div className="flex min-w-0 items-center gap-2 rounded-full bg-[#f4f1f8] py-1.5 pl-3 pr-1.5">
                <code className="max-w-[180px] truncate text-[11px] font-semibold text-[#1e1e24]">
                  {editTarget.join_url}
                </code>
                <button
                  type="button"
                  onClick={() =>
                    void handleCopyText(
                      `modal-${editTarget.id}`,
                      editTarget.join_url
                    )
                  }
                  className="inline-flex min-h-7 shrink-0 items-center rounded-full bg-white px-2.5 text-[10px] font-semibold text-[#9312aa] hover:bg-[#f8dcff]"
                >
                  {copiedKey === `modal-${editTarget.id}` ? "Disalin" : "Salin"}
                </button>
              </div>
            ) : (
              <span />
            )}

            <div className="flex flex-wrap items-center gap-2">
              {editTarget ? (
                <button
                  type="button"
                  disabled={editSaving}
                  onClick={() => {
                    const target = editTarget
                    setEditTarget(null)
                    setCancelError(null)
                    setCancelTarget(target)
                  }}
                  className="inline-flex min-h-10 items-center justify-center rounded-full border border-[#fecaca] bg-white px-4 text-[12px] font-semibold text-[#b91c1c] hover:bg-[#fef2f2] disabled:opacity-60"
                >
                  Batalkan jadwal
                </button>
              ) : null}
              <button
                type="button"
                disabled={editSaving}
                onClick={() => setEditTarget(null)}
                className="inline-flex min-h-10 items-center justify-center rounded-full bg-[#fdf4ff] px-5 text-[12px] font-semibold text-[#6f0d82] hover:bg-[#f8dcff] disabled:opacity-60"
              >
                Tutup
              </button>
              <button
                type="submit"
                form="form-ubah-jadwal-live"
                disabled={editSaving}
                className="inline-flex min-h-10 items-center justify-center rounded-full bg-[#9312aa] px-5 text-[12px] font-semibold text-white shadow-[0_8px_20px_-4px_rgba(147,18,170,0.22)] hover:bg-[#7b0e8f] disabled:opacity-60"
              >
                {editSaving ? "Menyimpan..." : "Simpan pengaturan"}
              </button>
            </div>
          </div>
        }
      >
        <form
          id="form-ubah-jadwal-live"
          onSubmit={(event) => void handleSaveEdit(event)}
          noValidate
          className="space-y-4"
        >
          {editError ? (
            <Alert
              tone="error"
              title="Gagal memperbarui jadwal"
              description={editError}
            />
          ) : null}

          <InputField
            id="edit-meeting-title"
            label="Judul pertemuan"
            required
            value={editTitle}
            onChange={(event) => {
              setEditTitle(event.target.value)
              if (editError) setEditError(null)
            }}
          />

          <div className="grid grid-cols-2 gap-3">
            <InputField
              id="edit-meeting-date"
              label="Tanggal (opsional)"
              type="date"
              value={editDate}
              onChange={(event) => setEditDate(event.target.value)}
            />
            <InputField
              id="edit-meeting-time"
              label="Waktu mulai (opsional)"
              type="time"
              value={editTime}
              onChange={(event) => setEditTime(event.target.value)}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_140px]">
            <div className="space-y-1.5">
              <label
                htmlFor="edit-meeting-context"
                className="block text-sm font-semibold text-[#1e1e24]"
              >
                Konteks materi BISINDO
              </label>
              <select
                id="edit-meeting-context"
                value={editContextId}
                onChange={(event) =>
                  setEditContextId(event.target.value as LearningContextId)
                }
                className="min-h-11 w-full rounded-xl border border-[#d6d0dc] bg-[#f4f1f8] px-3.5 text-sm text-[#1e1e24] focus:border-[#9312aa] focus:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
              >
                {editTarget?.context_id === "db_basic" && (
                  <option value="db_basic">Basis Data (materi lama)</option>
                )}
                {LEARNING_CONTEXT_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <InputField
              id="edit-meeting-minutes"
              label="Durasi (menit)"
              type="number"
              min={5}
              max={240}
              value={editMinutes}
              onChange={(event) => setEditMinutes(event.target.value)}
            />
          </div>

          <TextareaField
            id="edit-meeting-description"
            label="Deskripsi singkat (opsional)"
            rows={2}
            value={editDescription}
            onChange={(event) => setEditDescription(event.target.value)}
          />

          {/* Honest P0 room policy & accessibility summary matching Figma 03c visual layout */}
          <div className="space-y-2.5 border-t border-[#efeaf4] pt-3">
            <p className="text-[12px] font-bold text-[#1e1e24]">
              Akses masuk &amp; aksesibilitas RuangSetara (versi P0)
            </p>

            <div className="flex items-start gap-3 rounded-[14px] bg-[#fdf4ff] px-3.5 py-2.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/live/icon-radio-active.svg"
                alt=""
                aria-hidden="true"
                width={18}
                height={18}
                className="mt-0.5 h-[18px] w-[18px] shrink-0"
              />
              <div className="space-y-0.5">
                <p className="text-[12px] font-bold text-[#6f0d82]">
                  Akses via kode &amp; tautan unik (maks. 10 peserta)
                </p>
                <p className="text-[11px] leading-snug text-[#5c5c66]">
                  Pengguna terautentikasi dengan kode dapat bergabung. Host
                  dapat mengatur pembicara aktif dan mengeluarkan peserta di
                  dalam ruang.
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-[14px] bg-[#fdfb95]/60 px-3.5 py-2.5">
              <div className="min-w-0 space-y-0.5">
                <p className="text-[12px] font-semibold text-[#1e1e24]">
                  Tombol Minta Ulang (Smart Repeat)
                </p>
                <p className="text-[11px] text-[#4a4300]">
                  Aktif bawaan agar peserta dapat meminta penjelasan ulang tanpa
                  mikrofon.
                </p>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/live/toggle-host-on.svg"
                alt="Aktif bawaan"
                width={44}
                height={24}
                className="h-6 w-11 shrink-0"
              />
            </div>

            <div className="flex items-center justify-between gap-3 rounded-[14px] bg-[#f8f6fb] px-3.5 py-2.5 opacity-80">
              <div className="min-w-0 space-y-0.5">
                <p className="text-[12px] font-semibold text-[#1e1e24]">
                  Isyarat ke Teks (Tahap P1)
                </p>
                <p className="text-[11px] text-[#5c5c66]">
                  Belum diaktifkan pada versi kompetisi P0.
                </p>
              </div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/live/toggle-host-off.svg"
                alt="Belum aktif pada P0"
                width={44}
                height={24}
                className="h-6 w-11 shrink-0"
              />
            </div>
          </div>
        </form>
      </Dialog>

      {/* Cancel confirmation dialog (POST /api/v1/meetings/[id]/cancel) */}
      <Dialog
        open={Boolean(cancelTarget)}
        onClose={() => {
          if (!cancelling) setCancelTarget(null)
        }}
        title="Batalkan jadwal pertemuan?"
        description={
          cancelTarget
            ? `Pertemuan "${cancelTarget.title}" (${cancelTarget.code}) akan dibatalkan dan tautan undangan tidak bisa dimasuki.`
            : undefined
        }
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={cancelling}
              onClick={() => setCancelTarget(null)}
            >
              Kembali
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={cancelling}
              onClick={() => void handleConfirmCancel()}
            >
              {cancelling ? "Membatalkan..." : "Ya, Batalkan"}
            </Button>
          </>
        }
      >
        {cancelError ? (
          <Alert
            tone="error"
            title="Gagal membatalkan pertemuan"
            description={cancelError}
          />
        ) : (
          <p className="text-sm leading-relaxed text-[#6b6b76]">
            Setelah dibatalkan, pertemuan akan pindah ke tab Riwayat dan tidak dapat diaktifkan kembali.
          </p>
        )}
      </Dialog>
    </AppShell>
  )
}
