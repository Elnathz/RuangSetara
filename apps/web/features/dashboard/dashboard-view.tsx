"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useState, type FormEvent } from "react"
import { AppShell } from "@/components/layout/app-shell"
import {
  Alert,
  Button,
  ButtonLink,
  CalendarIcon,
  Card,
  Dialog,
  EmptyState,
  InputField,
  StatusBadge,
  StudioFilmIcon,
  UploadIcon,
  VideoLiveIcon,
} from "@/components/ui"
import {
  FIXTURE_MEETINGS,
  FIXTURE_STUDIO_ASSETS,
  type FixtureMeeting,
} from "@/features/fixtures/non-private-samples"

export function DashboardView() {
  const router = useRouter()
  const [meetings, setMeetings] = useState<FixtureMeeting[]>(FIXTURE_MEETINGS)
  const [joinCode, setJoinCode] = useState("")
  const [joinFeedback, setJoinFeedback] = useState<{
    tone: "info" | "error"
    title: string
    description: string
  } | null>(null)
  const [copiedCode, setCopiedCode] = useState<string | null>(null)

  const [createOpen, setCreateOpen] = useState(false)
  const [newTitle, setNewTitle] = useState("")
  const [titleError, setTitleError] = useState<string | undefined>()

  function handleJoinSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const normalized = joinCode.trim().toUpperCase()
    if (!normalized) {
      setJoinFeedback({
        tone: "error",
        title: "Kode pertemuan belum diisi",
        description: "Masukkan kode sesi dari host (misalnya RS7K4M2P) untuk melanjutkan.",
      })
      return
    }
    if (!/^[A-Z0-9]{6,12}$/.test(normalized)) {
      setJoinFeedback({
        tone: "error",
        title: "Format kode pertemuan tidak valid",
        description: "Kode pertemuan terdiri dari 6 sampai 12 huruf dan angka tanpa spasi.",
      })
      return
    }

    setJoinFeedback(null)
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

    const generatedCode = `RS${Math.random().toString(36).slice(2, 8).toUpperCase()}`
    const created: FixtureMeeting = {
      id: `fixture-live-${Date.now()}`,
      code: generatedCode,
      title: trimmed,
      scheduleLabel: "Baru dibuat (pratinjau lokal)",
      role: "Host",
      status: "Dijadwalkan",
      statusTone: "waiting",
      participantNote: "Batas sesi: maks. 10 peserta termasuk host",
    }

    setMeetings((prev) => [created, ...prev])
    setNewTitle("")
    setTitleError(undefined)
    setCreateOpen(false)
  }

  async function handleCopyCode(code: string) {
    try {
      await navigator.clipboard.writeText(code)
      setCopiedCode(code)
      window.setTimeout(() => {
        setCopiedCode((current) => (current === code ? null : current))
      }, 2000)
    } catch {
      setJoinFeedback({
        tone: "error",
        title: "Gagal menyalin kode",
        description: `Salin kode sesi secara manual: ${code}`,
      })
    }
  }

  return (
    <AppShell
      title="Beranda"
      subtitle="Mulai pertemuan langsung atau olah materi video dan audio Anda."
      actions={
        <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
          Buat Pertemuan
        </Button>
      }
    >
      <div className="space-y-6 sm:space-y-8">
        <Alert
          tone="info"
          title="Mode pratinjau tampilan (WBS S1-15)"
          description="Daftar pertemuan dan materi Studio di bawah menggunakan data contoh non-pribadi. Integrasi akun, pertemuan langsung, dan koleksi sebenarnya akan dihubungkan pada S2-06 dan S2-08."
        />

        {/* Two primary actions echoing Figma's Dua Cara untuk Belajar */}
        <section aria-label="Tindakan utama" className="grid gap-6 lg:grid-cols-12">
          <Card
            tone="lavender"
            padding="lg"
            radius="large"
            className="flex flex-col justify-between gap-5 lg:col-span-7"
          >
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#4b2854]">
                <VideoLiveIcon className="h-4 w-4" />
                <span>RuangSetara Live</span>
              </div>
              <h2 className="font-display text-2xl font-semibold tracking-tight text-[#333333] sm:text-3xl">
                Mulai atau gabung pertemuan inklusif
              </h2>
              <p className="text-sm leading-6 text-[#333333]">
                Buat tautan sesi mandiri untuk maksimal 10 peserta termasuk host, lengkap dengan subtitle, avatar 3D BISINDO, dan Minta Ulang.
              </p>
            </div>

            <div className="space-y-3">
              <form
                onSubmit={handleJoinSubmit}
                noValidate
                className="flex flex-col gap-2.5 sm:flex-row sm:items-end"
              >
                <div className="flex-1">
                  <InputField
                    id="dashboard-join-code"
                    label="Gabung dengan kode sesi"
                    placeholder="Contoh: RS7K4M2P"
                    value={joinCode}
                    onChange={(event) => setJoinCode(event.target.value.toUpperCase())}
                  />
                </div>
                <Button type="submit" variant="primary" className="sm:shrink-0">
                  Gabung Sesi
                </Button>
              </form>

              {joinFeedback ? (
                <Alert
                  tone={joinFeedback.tone}
                  title={joinFeedback.title}
                  description={joinFeedback.description}
                />
              ) : null}

              <div className="flex flex-wrap gap-2.5 pt-1">
                <Button variant="outline" onClick={() => setCreateOpen(true)}>
                  Buat Pertemuan Baru
                </Button>
                <ButtonLink href="/live" variant="ghost">
                  Kelola Jadwal Live
                </ButtonLink>
              </div>
            </div>
          </Card>

          <Card
            padding="lg"
            radius="large"
            className="flex flex-col justify-between gap-5 lg:col-span-5"
          >
            <div className="space-y-2.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#9317a8]">
                <StudioFilmIcon className="h-4 w-4" />
                <span>RuangSetara Studio</span>
              </div>
              <h2 className="font-display text-2xl font-semibold tracking-tight text-[#333333]">
                Ubah video atau audio menjadi materi BISINDO
              </h2>
              <p className="text-sm leading-6 text-[#595959]">
                Unggah file MP4, MP3, atau WAV berbahasa Indonesia (maks. 150 MB dan 10 menit) untuk menghasilkan subtitle dan gerakan avatar yang sinkron.
              </p>
            </div>

            <div className="space-y-3">
              <p className="rounded-2xl border border-dashed border-[#c7c7c7] bg-[#f9f7fa] p-4 text-xs leading-5 text-[#595959]">
                Hasil unggahan disimpan pribadi secara bawaan. Anda dapat meninggalkan halaman saat materi sedang diproses.
              </p>
              <ButtonLink href="/studio" variant="soft" fullWidth>
                <UploadIcon className="h-4 w-4" />
                <span>Buka RuangSetara Studio</span>
              </ButtonLink>
            </div>
          </Card>
        </section>

        {/* Recent meetings & Studio jobs */}
        <section aria-label="Aktivitas terbaru" className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-xl font-semibold text-[#333333]">
                Jadwal dan riwayat pertemuan
              </h2>
              <Link
                href="/live"
                className="text-xs font-semibold text-[#9317a8] underline underline-offset-4 hover:text-[#7b128e]"
              >
                Lihat semua
              </Link>
            </div>

            {meetings.length === 0 ? (
              <EmptyState
                title="Belum ada pertemuan"
                description="Buat pertemuan baru atau masukkan kode undangan untuk bergabung."
                action={
                  <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                    Buat Pertemuan
                  </Button>
                }
              />
            ) : (
              <div className="space-y-3">
                {meetings.map((meeting) => (
                  <Card key={meeting.id} padding="sm" className="space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <h3 className="text-sm font-semibold text-[#333333]">
                          {meeting.title}
                        </h3>
                        <p className="flex items-center gap-1.5 text-xs text-[#595959]">
                          <CalendarIcon className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            {meeting.scheduleLabel} · Peran: {meeting.role}
                          </span>
                        </p>
                      </div>
                      <StatusBadge tone={meeting.statusTone} label={meeting.status} />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#ece6ef] pt-2.5">
                      <span className="text-xs font-semibold text-[#333333]">
                        Kode sesi:{" "}
                        <code className="rounded bg-[#f4eff6] px-1.5 py-0.5 text-[#333333]">
                          {meeting.code}
                        </code>
                      </span>
                      <div className="flex flex-wrap items-center gap-2">
                        {meeting.status !== "Selesai" ? (
                          <ButtonLink
                            href={`/join/${encodeURIComponent(meeting.code)}`}
                            variant="soft"
                            size="sm"
                          >
                            Buka Persiapan
                          </ButtonLink>
                        ) : null}
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => handleCopyCode(meeting.code)}
                        >
                          {copiedCode === meeting.code ? "Kode disalin" : "Salin kode"}
                        </Button>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>

          <div className="space-y-3 lg:col-span-6">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-xl font-semibold text-[#333333]">
                Aktivitas Studio terbaru
              </h2>
              <Link
                href="/studio"
                className="text-xs font-semibold text-[#9317a8] underline underline-offset-4 hover:text-[#7b128e]"
              >
                Buka koleksi
              </Link>
            </div>

            <div className="space-y-3">
              {FIXTURE_STUDIO_ASSETS.map((asset) => (
                <Card key={asset.id} padding="sm" className="space-y-2.5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-1">
                      <h3 className="text-sm font-semibold text-[#333333]">
                        {asset.title}
                      </h3>
                      <p className="text-xs text-[#595959]">
                        {asset.format} · {asset.durationLabel} · Topik: {asset.topic}
                      </p>
                    </div>
                    <StatusBadge tone={asset.statusTone} label={asset.status} />
                  </div>
                  <p className="text-xs text-[#595959]">{asset.note}</p>
                </Card>
              ))}
            </div>
          </div>
        </section>
      </div>

      <Dialog
        open={createOpen}
        onClose={() => {
          setCreateOpen(false)
          setTitleError(undefined)
        }}
        title="Buat pertemuan baru"
        description="Isi judul pertemuan agar peserta mengenali topik sesi sebelum bergabung. Data disimpan sementara di pratinjau lokal S1-15."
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
              Simpan draf sesi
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
            hint="Pertemuan mendukung maksimal 10 peserta termasuk host."
          />
        </form>
      </Dialog>
    </AppShell>
  )
}
