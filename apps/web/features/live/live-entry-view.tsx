"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react"
import { AppShell } from "@/components/layout/app-shell"
import { Alert, EmptyState } from "@/components/ui"
import {
  DEFAULT_LEARNING_CONTEXT,
  LEARNING_CONTEXT_OPTIONS,
  getLearningContextMeta,
  isValidMeetingCode,
  normalizeMeetingCode,
  type LearningContextId,
} from "@/features/live/contracts"
import {
  createPreviewMeeting,
  generatePreviewMeetingCode,
  getPreviewMeetingsSnapshot,
  getServerPreviewMeetingsSnapshot,
  isPreviewStorageDegraded,
  removePreviewMeeting,
  subscribePreviewMeetings,
} from "@/features/live/preview-meetings-store"

type ScheduleTab = "upcoming" | "history"

function pickAvailableDraftCode(
  seed: string,
  meetings: ReadonlyArray<{ code: string }>
): string {
  const taken = new Set<string>(["RS7K4M2P", "RSWAIT01", "RSFULL10", "RS9N3T8Q"])
  for (const item of meetings) {
    taken.add(normalizeMeetingCode(item.code))
  }
  const normalizedSeed = normalizeMeetingCode(seed)
  if (isValidMeetingCode(normalizedSeed) && !taken.has(normalizedSeed)) {
    return normalizedSeed
  }
  for (let counter = 401; counter <= 9999; counter += 1) {
    const candidate = `RS${String(counter).padStart(6, "2")}`
    if (!taken.has(candidate)) {
      return candidate
    }
  }
  return `RS${String(meetings.length + 100001).slice(-6)}`
}

export function LiveEntryView() {
  const router = useRouter()
  const meetings = useSyncExternalStore(
    subscribePreviewMeetings,
    getPreviewMeetingsSnapshot,
    getServerPreviewMeetingsSnapshot
  )
  const [activeTab, setActiveTab] = useState<ScheduleTab>("upcoming")
  const tabRefs = useRef<Partial<Record<ScheduleTab, HTMLButtonElement | null>>>({})
  const [storageWarning, setStorageWarning] = useState(false)

  // Schedule form state (matching Figma 535:1355 + FR-13 context_id)
  const [title, setTitle] = useState("")
  const [date, setDate] = useState("2026-12-30")
  const [startTime, setStartTime] = useState("09:00")
  const [contextId, setContextId] = useState<LearningContextId>(
    DEFAULT_LEARNING_CONTEXT
  )
  const [description, setDescription] = useState("")
  const [draftCodeSeed, setDraftCodeSeed] = useState("RS4M8K2Q")
  const [formError, setFormError] = useState<string | null>(null)
  const [formNotice, setFormNotice] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState<string | null>(null)

  const draftCode = pickAvailableDraftCode(draftCodeSeed, meetings)

  // Quick join by code state
  const [joinCode, setJoinCode] = useState("")
  const [joinError, setJoinError] = useState<string | null>(null)

  const upcomingMeetings = meetings.filter((item) => item.status !== "Selesai")
  const historyMeetings = meetings.filter((item) => item.status === "Selesai")
  const visibleMeetings =
    activeTab === "upcoming" ? upcomingMeetings : historyMeetings
  const quickStartMeeting =
    upcomingMeetings.find((item) => item.status === "Berlangsung") ??
    upcomingMeetings.find((item) => item.role === "Host") ??
    null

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
      setJoinError("Gunakan 6 sampai 12 karakter huruf besar atau angka tanpa spasi.")
      return
    }
    setJoinError(null)
    router.push(`/join/${encodeURIComponent(normalized)}`)
  }

  function handleCreateSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormNotice(null)

    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      setFormError("Judul pertemuan wajib diisi.")
      return
    }
    if (trimmedTitle.length > 120) {
      setFormError("Judul pertemuan maksimal 120 karakter.")
      return
    }
    if (!date.trim() || !startTime.trim()) {
      setFormError("Tanggal dan waktu mulai wajib diisi.")
      return
    }

    const formattedDate = `${date} · ${startTime} WIB`
    const created = createPreviewMeeting({
      code: draftCode,
      title: trimmedTitle,
      contextId,
      scheduleLabel: formattedDate,
      role: "Host",
      status: "Dijadwalkan",
      participantNote:
        description.trim() || "Batas sesi: maks. 10 peserta termasuk host",
    })

    setActiveTab("upcoming")
    setStorageWarning(isPreviewStorageDegraded())
    setTitle("")
    setDescription("")
    setContextId(DEFAULT_LEARNING_CONTEXT)
    setDraftCodeSeed(generatePreviewMeetingCode())
    setFormError(null)
    setFormNotice(`Jadwal "${created.title}" (${created.code}) berhasil ditambahkan ke daftar Mendatang.`)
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

  function handleCancelOrHide(id: string) {
    removePreviewMeeting(id)
  }

  const draftJoinPath = `/join/${draftCode}`

  return (
    <AppShell
      title="Jadwal & Riwayat Pertemuan"
      breadcrumb="RuangSetara Live / Jadwal & Riwayat"
      hidePageHeader
    >
      <div id="jadwal" className="space-y-6">
        {/* Page Header matching Figma 535:1346 */}
        <header className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h1 className="text-[24px] font-bold tracking-[-0.015em] text-[#1e1e24] sm:text-[28px]">
              Jadwal &amp; Riwayat Pertemuan
            </h1>
            <p className="text-[13px] text-[#6b6b76]">
              Buat pertemuan mandiri dengan kode unik tanpa kelas permanen.
            </p>
          </div>

          {quickStartMeeting ? (
            <Link
              href={`/join/${encodeURIComponent(quickStartMeeting.code)}`}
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
          ) : (
            <a
              href="#schedule-title"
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
              <span>Buat sesi baru</span>
            </a>
          )}
        </header>

        <Alert
          tone="info"
          title="Mode pratinjau lokal RuangSetara Live"
          description="Jadwal dan kode pertemuan di halaman ini disimpan sementara di browser Anda untuk verifikasi alur UI sebelum sambungan API pertemuan diaktifkan."
        />

        {storageWarning ? (
          <Alert
            tone="warning"
            title="Penyimpanan lokal browser penuh"
            description="Jadwal baru tetap tersedia di tab ini selama halaman terbuka, tetapi belum tersimpan permanen ke localStorage browser."
          />
        ) : null}

        {formNotice ? (
          <Alert tone="success" title="Pembaruan jadwal" description={formNotice} />
        ) : null}

        {/* Two-column workspace matching Figma 541:1547 */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,440px)_minmax(0,1fr)] lg:items-start">
          {/* Left column: Form Jadwal */}
          <section
            aria-label="Buat atau jadwalkan pertemuan"
            className="flex flex-col gap-4 rounded-[22px] bg-white p-6 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)]"
          >
            <h2 className="text-[17px] font-bold text-[#1e1e24]">
              Buat atau jadwalkan pertemuan
            </h2>

            {formError ? (
              <Alert tone="error" title="Periksa isian formulir" description={formError} />
            ) : null}

            <form
              onSubmit={handleCreateSchedule}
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
                    Tanggal <span className="text-[#b91c1c]">*</span>
                  </label>
                  <input
                    id="schedule-date"
                    type="date"
                    required
                    value={date}
                    onChange={(event) => setDate(event.target.value)}
                    className="min-h-11 w-full rounded-[12px] border border-transparent bg-[#f4f1f8] px-3.5 text-[13px] text-[#1e1e24] focus:border-[#9312aa] focus:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="schedule-time"
                    className="block text-[12px] font-semibold text-[#1e1e24]"
                  >
                    Waktu mulai <span className="text-[#b91c1c]">*</span>
                  </label>
                  <input
                    id="schedule-time"
                    type="time"
                    required
                    value={startTime}
                    onChange={(event) => setStartTime(event.target.value)}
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

              <div className="space-y-1.5">
                <label
                  htmlFor="schedule-desc"
                  className="block text-[12px] font-semibold text-[#1e1e24]"
                >
                  Estimasi durasi &amp; deskripsi (opsional)
                </label>
                <input
                  id="schedule-desc"
                  type="text"
                  placeholder="45 menit, membahas mencair, membeku, menguap."
                  value={description}
                  onChange={(event) => setDescription(event.target.value)}
                  className="min-h-11 w-full rounded-[12px] border border-transparent bg-[#f4f1f8] px-3.5 text-[13px] text-[#1e1e24] placeholder:text-[#6b6b76] focus:border-[#9312aa] focus:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"
                />
              </div>

              {/* Generated Link card matching Figma 535:1374 */}
              <div className="flex flex-col gap-2 rounded-[14px] bg-[#fdf4ff] px-3.5 py-3 shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)]">
                <p className="text-[10px] font-bold tracking-[0.05em] text-[#6f0d82]">
                  KODE &amp; TAUTAN UNIK OTOMATIS
                </p>
                <div className="flex items-center justify-between gap-2">
                  <code className="truncate text-[13px] font-semibold text-[#1e1e24]">
                    {draftJoinPath}
                  </code>
                  <button
                    type="button"
                    onClick={() => handleCopyText("draft", draftJoinPath)}
                    className="inline-flex min-h-8 shrink-0 items-center rounded-full bg-white px-3 text-[11px] font-semibold text-[#9312aa] transition-colors hover:bg-[#f8dcff]"
                  >
                    {copiedKey === "draft" ? "Disalin" : "Salin"}
                  </button>
                </div>
              </div>

              <p className="text-[11px] text-[#6b6b76]">
                Kolom dengan tanda (<span className="text-[#b91c1c]">*</span>) wajib diisi.
              </p>

              <button
                type="submit"
                className="inline-flex min-h-12 w-full items-center justify-center rounded-full bg-[#9312aa] px-5 text-[13px] font-semibold text-white shadow-[0_2px_4px_0_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0e8f]"
              >
                Simpan jadwal pertemuan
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
                      : "bg-[#f7f7fa] text-[#6b6b76] hover:text-[#1e1e24]",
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
                      : "bg-[#f7f7fa] text-[#6b6b76] hover:text-[#1e1e24]",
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
              {visibleMeetings.length === 0 ? (
                <EmptyState
                  title={
                    activeTab === "upcoming"
                      ? "Belum ada jadwal pertemuan mendatang"
                      : "Belum ada riwayat pertemuan"
                  }
                  description={
                    activeTab === "upcoming"
                      ? "Isi formulir di sebelah kiri untuk membuat pertemuan baru dengan kode unik."
                      : "Riwayat sesi yang sudah berakhir akan tampil di sini tanpa rekaman otomatis."
                  }
                />
              ) : (
                <div className="space-y-3">
                  {visibleMeetings.map((meeting) => {
                    const ctx = getLearningContextMeta(meeting.contextId)
                    const isHistory = meeting.status === "Selesai"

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
                            </div>
                            <p className="text-[11px] text-[#6b6b76]">
                              {meeting.scheduleLabel}
                            </p>
                          </div>

                          <p className="text-[11px] font-medium text-[#6b6b76]">
                            Kode{" "}
                            <span className="font-semibold text-[#1e1e24]">
                              {meeting.code}
                            </span>{" "}
                            · {meeting.role}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-2">
                          {!isHistory ? (
                            <>
                              <button
                                type="button"
                                onClick={() =>
                                  handleCopyText(meeting.id, meeting.code)
                                }
                                className="inline-flex min-h-9 items-center rounded-full border border-[#d6d0dc] bg-white px-3.5 text-[11px] font-semibold text-[#1e1e24] transition-colors hover:bg-[#fdf4ff]"
                              >
                                {copiedKey === meeting.id
                                  ? "Kode disalin"
                                  : "Salin kode"}
                              </button>
                              {meeting.role === "Host" ? (
                                <button
                                  type="button"
                                  onClick={() => handleCancelOrHide(meeting.id)}
                                  className="inline-flex min-h-9 items-center rounded-full border border-[#9312aa] bg-white px-3.5 text-[11px] font-semibold text-[#9312aa] transition-colors hover:bg-[#fdf4ff]"
                                >
                                  Batalkan
                                </button>
                              ) : null}
                              <Link
                                href={`/join/${encodeURIComponent(meeting.code)}`}
                                className="inline-flex min-h-9 items-center rounded-full bg-[#9312aa] px-4 text-[11px] font-semibold text-white transition-colors hover:bg-[#7b0e8f]"
                              >
                                {meeting.role === "Host" ? "Mulai" : "Gabung"}
                              </Link>
                            </>
                          ) : (
                            <>
                              <span className="mr-auto text-[11px] text-[#6b6b76]">
                                Sesi berakhir · suara tidak direkam otomatis
                              </span>
                              <button
                                type="button"
                                onClick={() => handleCancelOrHide(meeting.id)}
                                className="inline-flex min-h-9 items-center rounded-full bg-white px-3.5 text-[11px] font-semibold text-[#1e1e24] shadow-[0_2px_4px_0_rgba(36,18,54,0.03)] transition-colors hover:bg-[#fee2e2] hover:text-[#b91c1c]"
                              >
                                Sembunyikan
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
    </AppShell>
  )
}
