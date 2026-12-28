"use client"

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
  TextareaField,
} from "@/components/ui"
import {
  FIXTURE_MEETINGS,
  LIVE_STATUS_LEGEND,
  type FixtureMeeting,
} from "@/features/fixtures/non-private-samples"

export function LiveEntryView() {
  const router = useRouter()
  const [meetings, setMeetings] = useState<FixtureMeeting[]>(FIXTURE_MEETINGS)
  const [joinCode, setJoinCode] = useState("")
  const [joinNotice, setJoinNotice] = useState<{
    tone: "info" | "error"
    title: string
    description: string
  } | null>(null)

  const [createOpen, setCreateOpen] = useState(false)
  const [title, setTitle] = useState("")
  const [description, setDescription] = useState("")
  const [scheduleTime, setScheduleTime] = useState("")
  const [titleError, setTitleError] = useState<string | undefined>()

  function handleJoin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const normalized = joinCode.trim().toUpperCase()
    if (!normalized) {
      setJoinNotice({
        tone: "error",
        title: "Kode pertemuan wajib diisi",
        description: "Tempelkan kode sesi yang dibagikan oleh host pertemuan.",
      })
      return
    }
    if (!/^[A-Z0-9]{6,12}$/.test(normalized)) {
      setJoinNotice({
        tone: "error",
        title: "Kode pertemuan tidak sesuai format",
        description: "Gunakan 6 sampai 12 karakter huruf besar atau angka tanpa spasi.",
      })
      return
    }
    setJoinNotice(null)
    router.push(`/join/${encodeURIComponent(normalized)}`)
  }

  function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmed = title.trim()
    if (!trimmed) {
      setTitleError("Judul pertemuan wajib diisi.")
      return
    }

    const code = `RS${Math.random().toString(36).slice(2, 8).toUpperCase()}`
    const item: FixtureMeeting = {
      id: `fixture-live-${Date.now()}`,
      code,
      title: trimmed,
      scheduleLabel: scheduleTime.trim() || "Siap dimulai manual oleh host",
      role: "Host",
      status: "Dijadwalkan",
      statusTone: "waiting",
      participantNote: "Batas sesi: maks. 10 peserta termasuk host",
    }

    setMeetings((prev) => [item, ...prev])
    setTitle("")
    setDescription("")
    setScheduleTime("")
    setTitleError(undefined)
    setCreateOpen(false)
  }

  function handleRemoveFromHistory(id: string) {
    setMeetings((prev) => prev.filter((item) => item.id !== id))
  }

  return (
    <AppShell
      title="RuangSetara Live"
      subtitle="Buat pertemuan mandiri, kelola jadwal, atau bergabung lewat kode sesi."
      actions={
        <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
          Buat Pertemuan
        </Button>
      }
    >
      <div className="space-y-6 sm:space-y-8">
        <Alert
          tone="info"
          title="Ruang persiapan dan tampilan Live (WBS S1-19)"
          description="Masukkan kode sesi atau pilih jadwal untuk menguji ruang persiapan perangkat dan tampilan ruang Live secara lokal. Koneksi LiveKit dan sesi backend akan dihubungkan pada S1-14 dan S2-06."
        />

        <div className="grid gap-6 lg:grid-cols-12">
          <Card padding="md" className="space-y-4 lg:col-span-7">
            <div className="space-y-1">
              <h2 className="font-display text-xl font-semibold text-[#333333]">
                Gabung pertemuan dengan kode
              </h2>
              <p className="text-xs leading-relaxed text-[#595959]">
                Peserta tidak memerlukan keanggotaan kelas. Cukup masuk akun dan masukkan kode atau buka tautan sesi.
              </p>
            </div>

            <form
              onSubmit={handleJoin}
              noValidate
              className="flex flex-col gap-3 sm:flex-row sm:items-end"
            >
              <div className="flex-1">
                <InputField
                  id="live-join-code"
                  label="Kode pertemuan"
                  placeholder="Contoh: RS7K4M2P"
                  value={joinCode}
                  onChange={(event) => setJoinCode(event.target.value.toUpperCase())}
                />
              </div>
              <Button type="submit" variant="primary">
                Periksa Kode
              </Button>
            </form>

            {joinNotice ? (
              <Alert
                tone={joinNotice.tone}
                title={joinNotice.title}
                description={joinNotice.description}
              />
            ) : null}
          </Card>

          <Card tone="tinted" padding="md" className="space-y-3 lg:col-span-5">
            <h2 className="font-display text-xl font-semibold text-[#333333]">
              Ketentuan ruang pertemuan P0
            </h2>
            <ul className="space-y-2 text-xs leading-relaxed text-[#4b2854]">
              <li>Kapasitas maksimal 10 peserta bersamaan termasuk host.</li>
              <li>Penerjemahan mengutamakan satu pembicara aktif agar gerakan tetap terbaca.</li>
              <li>Peserta tanpa izin kamera tetap dapat mengikuti penjelasan dan menggunakan chat atau Minta Ulang.</li>
            </ul>
          </Card>
        </div>

        {/* Meeting schedule & history list */}
        <section aria-label="Daftar pertemuan" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-xl font-semibold text-[#333333]">
              Jadwal dan riwayat sesi (contoh)
            </h2>
            <span className="text-xs font-medium text-[#595959]">
              {meetings.length} sesi ditampilkan
            </span>
          </div>

          {meetings.length === 0 ? (
            <EmptyState
              title="Belum ada jadwal atau riwayat pertemuan"
              description="Buat sesi baru sekarang atau gabung ke pertemuan melalui kode undangan."
              action={
                <Button variant="primary" size="sm" onClick={() => setCreateOpen(true)}>
                  Buat Pertemuan Pertama
                </Button>
              }
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {meetings.map((meeting) => (
                <Card key={meeting.id} padding="md" className="flex flex-col justify-between gap-4">
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold text-[#333333]">{meeting.title}</h3>
                      <StatusBadge tone={meeting.statusTone} label={meeting.status} />
                    </div>
                    <p className="flex items-center gap-1.5 text-xs text-[#595959]">
                      <CalendarIcon className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        {meeting.scheduleLabel} · Peran: {meeting.role}
                      </span>
                    </p>
                    <p className="text-xs text-[#595959]">{meeting.participantNote}</p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#ece6ef] pt-3">
                    <span className="text-xs font-semibold text-[#333333]">
                      Kode:{" "}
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
                        variant="ghost"
                        size="sm"
                        onClick={() => handleRemoveFromHistory(meeting.id)}
                      >
                        Sembunyikan riwayat
                      </Button>
                    </div>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>

        {/* Live translation status guide */}
        <section aria-label="Panduan indikator penerjemahan Live" className="space-y-3">
          <h2 className="font-display text-xl font-semibold text-[#333333]">
            Indikator status penerjemahan di ruang Live
          </h2>
          <Card padding="md">
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {LIVE_STATUS_LEGEND.map((item) => (
                <div key={item.label} className="space-y-1.5">
                  <StatusBadge tone={item.tone} label={item.label} />
                  <p className="text-xs leading-relaxed text-[#595959]">{item.meaning}</p>
                </div>
              ))}
            </div>
          </Card>
        </section>
      </div>

      <Dialog
        open={createOpen}
        onClose={() => {
          setCreateOpen(false)
          setTitleError(undefined)
        }}
        title="Buat atau jadwalkan pertemuan"
        description="Judul wajib diisi. Jadwal dan deskripsi singkat bersifat opsional."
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
            <Button type="submit" form="form-buat-live" variant="primary" size="sm">
              Simpan draf sesi
            </Button>
          </>
        }
      >
        <form id="form-buat-live" onSubmit={handleCreate} noValidate className="space-y-4">
          <InputField
            id="live-title"
            label="Judul pertemuan"
            placeholder="Contoh: Pembahasan IPA: Perubahan Wujud Benda"
            required
            value={title}
            onChange={(event) => {
              setTitle(event.target.value)
              if (titleError) setTitleError(undefined)
            }}
            error={titleError}
          />
          <InputField
            id="live-schedule"
            label="Jadwal mulai (opsional)"
            placeholder="Contoh: Besok, 10.00 WIB"
            value={scheduleTime}
            onChange={(event) => setScheduleTime(event.target.value)}
            hint="Kosongkan jika sesi akan dimulai langsung secara manual."
          />
          <TextareaField
            id="live-desc"
            label="Deskripsi singkat (opsional)"
            placeholder="Ringkasan topik yang akan dibahas bersama peserta."
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </form>
      </Dialog>
    </AppShell>
  )
}
