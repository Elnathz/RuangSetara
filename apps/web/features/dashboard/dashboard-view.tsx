"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useState, useSyncExternalStore, type FormEvent } from "react"
import { AppShell } from "@/components/layout/app-shell"
import { Alert, Button, Dialog, EmptyState, InputField } from "@/components/ui"
import {
  getPreferencesSnapshot,
  getServerPreferencesSnapshot,
  subscribePreferences,
} from "@/features/auth/accessibility-preferences"
import { FIXTURE_STUDIO_ASSETS } from "@/features/fixtures/non-private-samples"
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
  getPreviewMeetingsSnapshot,
  getServerPreviewMeetingsSnapshot,
  isPreviewStorageDegraded,
  subscribePreviewMeetings,
} from "@/features/live/preview-meetings-store"

export function DashboardView() {
  const router = useRouter()
  const prefs = useSyncExternalStore(
    subscribePreferences,
    getPreferencesSnapshot,
    getServerPreferencesSnapshot
  )

  const meetings = useSyncExternalStore(
    subscribePreviewMeetings,
    getPreviewMeetingsSnapshot,
    getServerPreviewMeetingsSnapshot
  )
  const [joinCode, setJoinCode] = useState("")
  const [joinError, setJoinError] = useState<string | null>(null)

  const [createOpen, setCreateOpen] = useState(false)
  const [newTitle, setNewTitle] = useState("")
  const [newContextId, setNewContextId] = useState<LearningContextId>(
    DEFAULT_LEARNING_CONTEXT
  )
  const [titleError, setTitleError] = useState<string | undefined>()
  const [storageWarning, setStorageWarning] = useState(false)

  const firstName =
    (prefs.displayName || "Pengguna").trim().split(/\s+/)[0] || "Pengguna"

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

  function handleCreateDraftMeeting(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = newTitle.trim()
    if (!trimmed) {
      setTitleError("Judul pertemuan wajib diisi agar peserta mengenali topik sesi.")
      return
    }
    if (trimmed.length > 120) {
      setTitleError("Judul pertemuan maksimal 120 karakter.")
      return
    }

    createPreviewMeeting({
      title: trimmed,
      contextId: newContextId,
      scheduleLabel: "Baru dibuat · Hari ini",
      role: "Host",
      status: "Berlangsung",
      participantNote: "1/10 peserta · Siap dibuka",
    })
    setStorageWarning(isPreviewStorageDegraded())
    setNewTitle("")
    setNewContextId(DEFAULT_LEARNING_CONTEXT)
    setTitleError(undefined)
    setCreateOpen(false)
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
          onClick={() => setCreateOpen(true)}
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
                  onClick={() => setCreateOpen(true)}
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

            {meetings.length === 0 ? (
              <EmptyState
                title="Belum ada pertemuan"
                description="Buat pertemuan baru atau masukkan kode undangan untuk bergabung."
                action={
                  <Button
                    variant="primary"
                    size="sm"
                    onClick={() => setCreateOpen(true)}
                  >
                    Buat Pertemuan
                  </Button>
                }
              />
            ) : (
              <div className="space-y-3">
                {meetings.slice(0, 3).map((meeting) => {
                  const ctx = getLearningContextMeta(meeting.contextId)
                  const isEnded = meeting.status === "Selesai"
                  const isActive = meeting.status === "Berlangsung"
                  return (
                    <div
                      key={meeting.id}
                      className="flex items-center gap-3 rounded-[14px] bg-[#f7f7fa] px-3.5 py-3"
                    >
                      <span
                        aria-hidden="true"
                        className={[
                          "flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] text-[12px] font-bold",
                          isEnded
                            ? "bg-white text-[#6b6b76]"
                            : "bg-[#f8dcff] text-[#6f0d82]",
                        ].join(" ")}
                      >
                        {isEnded ? "R" : "L"}
                      </span>

                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-semibold text-[#1e1e24]">
                          {meeting.title}
                        </p>
                        <p className="truncate text-[11px] text-[#6b6b76]">
                          {meeting.scheduleLabel} · {meeting.role} · {ctx.shortLabel}
                        </p>
                      </div>

                      {isActive ? (
                        <Link
                          href={`/join/${encodeURIComponent(meeting.code)}`}
                          className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-[#f8dcff] px-4 text-[11px] font-semibold text-[#6f0d82] transition-colors hover:bg-[#efc3ff]"
                        >
                          Gabung
                        </Link>
                      ) : !isEnded ? (
                        <Link
                          href={`/join/${encodeURIComponent(meeting.code)}`}
                          className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-white px-3.5 text-[11px] font-semibold text-[#6b6b76] transition-colors hover:text-[#9312aa]"
                        >
                          Persiapan
                        </Link>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-white px-3 py-1.5 text-[11px] font-semibold text-[#6b6b76]">
                          Selesai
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

            <div className="space-y-3">
              {FIXTURE_STUDIO_ASSETS.map((asset) => {
                const isReady = asset.status === "Siap diputar"
                const isFailed = asset.status === "Gagal"
                const iconBg = isReady
                  ? "bg-[#dcfce7]"
                  : isFailed
                    ? "bg-[#fee2e2]"
                    : "bg-[#fdfb95]"
                const iconSrc = isReady
                  ? "/images/app/icon-play.svg"
                  : isFailed
                    ? "/images/app/icon-alert.svg"
                    : "/images/app/icon-loading.svg"
                const badgeClass = isReady
                  ? "bg-[#dcfce7] text-[#15803d]"
                  : isFailed
                    ? "bg-[#fee2e2] text-[#b91c1c]"
                    : "bg-[#dbeafe] text-[#1d4ed8]"

                return (
                  <Link
                    key={asset.id}
                    href="/studio"
                    className="flex items-center gap-3 rounded-[14px] bg-[#f7f7fa] px-3.5 py-3 transition-colors hover:bg-[#f2edf7]"
                  >
                    <span
                      aria-hidden="true"
                      className={`flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-[10px] ${iconBg}`}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={iconSrc}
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
                        {asset.note}
                      </p>
                    </div>

                    <span
                      className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-[11px] font-semibold ${badgeClass}`}
                    >
                      {asset.status === "Sedang diproses" ? "Diproses" : asset.status}
                    </span>
                  </Link>
                )
              })}
            </div>
          </div>
        </section>

        {storageWarning ? (
          <Alert
            tone="warning"
            title="Penyimpanan lokal browser penuh"
            description="Sesi yang baru dibuat tetap tersimpan di tab ini selama halaman terbuka, tetapi belum tersimpan permanen ke localStorage browser."
          />
        ) : null}

        <Alert
          tone="info"
          title="Mode pratinjau beranda"
          description="Daftar jadwal dan materi di atas masih memakai data contoh sampai sinkronisasi server diaktifkan."
        />
      </div>

      {/* Create meeting modal with FR-13 context_id selector */}
      <Dialog
        open={createOpen}
        onClose={() => {
          setCreateOpen(false)
          setTitleError(undefined)
        }}
        title="Buat pertemuan baru"
        description="Pilih judul dan konteks materi sebelum sesi dimulai. Kapasitas maksimal 10 peserta termasuk host."
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setCreateOpen(false)
                setTitleError(undefined)
              }}
            >
              Batal
            </Button>
            <Button
              type="submit"
              form="form-buat-pertemuan-dashboard"
              variant="primary"
              size="sm"
            >
              Simpan sesi
            </Button>
          </>
        }
      >
        <form
          id="form-buat-pertemuan-dashboard"
          onSubmit={handleCreateDraftMeeting}
          noValidate
          className="space-y-4"
        >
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
        </form>
      </Dialog>
    </AppShell>
  )
}
