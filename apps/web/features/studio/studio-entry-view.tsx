"use client"

import { useMemo, useState, type ChangeEvent } from "react"
import { AppShell } from "@/components/layout/app-shell"
import {
  Alert,
  Button,
  Card,
  Dialog,
  EmptyState,
  InputField,
  StatusBadge,
  UploadIcon,
} from "@/components/ui"
import {
  FIXTURE_STUDIO_ASSETS,
  type FixtureStudioAsset,
} from "@/features/fixtures/non-private-samples"

const MAX_UPLOAD_BYTES = 150_000_000
const ALLOWED_EXTENSIONS = ["mp4", "mp3", "wav"] as const

type StatusFilter = "Semua" | FixtureStudioAsset["status"]

export function StudioEntryView() {
  const [assets, setAssets] = useState<FixtureStudioAsset[]>(FIXTURE_STUDIO_ASSETS)
  const [query, setQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("Semua")
  const [fileFeedback, setFileFeedback] = useState<{
    tone: "success" | "error"
    title: string
    description: string
  } | null>(null)
  const [deleteTarget, setDeleteTarget] = useState<FixtureStudioAsset | null>(null)

  const filteredAssets = useMemo(() => {
    const q = query.trim().toLowerCase()
    return assets.filter((asset) => {
      const matchStatus = statusFilter === "Semua" || asset.status === statusFilter
      const matchQuery =
        !q ||
        asset.title.toLowerCase().includes(q) ||
        asset.topic.toLowerCase().includes(q)
      return matchStatus && matchQuery
    })
  }, [assets, query, statusFilter])

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    if (!file) {
      setFileFeedback(null)
      return
    }

    const ext = file.name.split(".").pop()?.toLowerCase() ?? ""
    if (!ALLOWED_EXTENSIONS.includes(ext as (typeof ALLOWED_EXTENSIONS)[number])) {
      setFileFeedback({
        tone: "error",
        title: "Format file belum didukung",
        description: `File "${file.name}" tidak berformat MP4, MP3, atau WAV. Pilih file lain yang memiliki ucapan berbahasa Indonesia.`,
      })
      return
    }

    if (file.size > MAX_UPLOAD_BYTES) {
      const sizeMb = (file.size / 1_000_000).toFixed(1)
      setFileFeedback({
        tone: "error",
        title: "Ukuran file melebihi batas 150 MB",
        description: `Ukuran file terpilih ${sizeMb} MB. Potong atau perkecil materi hingga maksimal 150 MB dan 10 menit sebelum diunggah.`,
      })
      return
    }

    const sizeMb = Math.max(0.1, file.size / 1_000_000).toFixed(1)
    setFileFeedback({
      tone: "success",
      title: `File "${file.name}" lolos pemeriksaan awal (${sizeMb} MB)`,
      description:
        "Alur pengiriman file ke server, validasi durasi 10 menit, dan antrean penerjemahan Studio disambungkan pada WBS S2-05 dan S2-08.",
    })
  }

  function handleConfirmDelete() {
    if (!deleteTarget) return
    setAssets((prev) => prev.filter((item) => item.id !== deleteTarget.id))
    setDeleteTarget(null)
  }

  return (
    <AppShell
      title="RuangSetara Studio"
      subtitle="Olah video atau audio berbahasa Indonesia menjadi materi dengan subtitle dan avatar BISINDO."
    >
      <div className="space-y-6 sm:space-y-8">
        <Alert
          tone="info"
          title="Rangka halaman Studio (WBS S1-15)"
          description="Daftar materi di bawah adalah contoh non-pribadi. Pengunggahan nyata ke server, antrean proses, dan pemutar sinkron akan dilengkapi pada WBS S2-08 dan S2-13."
        />

        {/* Upload check card */}
        <Card padding="lg" radius="large" className="grid gap-6 lg:grid-cols-12">
          <div className="space-y-3 lg:col-span-7">
            <h2 className="font-display text-2xl font-semibold text-[#333333]">
              Pilih file video atau audio
            </h2>
            <p className="text-sm leading-relaxed text-[#595959]">
              Pastikan Anda memiliki hak atau izin untuk memproses materi. File disimpan pribadi secara bawaan dan tidak dibagikan otomatis.
            </p>

            <div className="relative space-y-2">
              <input
                id="studio-file-check"
                type="file"
                accept=".mp4,.mp3,.wav,video/mp4,audio/mpeg,audio/wav"
                onChange={handleFileChange}
                className="peer sr-only"
              />
              <label
                htmlFor="studio-file-check"
                className="flex min-h-28 flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-[#d69be2] bg-[#fdf4ff] px-4 py-6 text-center transition-colors hover:bg-[#f8d3ff] peer-focus-visible:border-[#9317a8] peer-focus-visible:bg-[#f8d3ff] peer-focus-visible:outline peer-focus-visible:outline-3 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#9317a8]"
              >
                <UploadIcon className="h-6 w-6 text-[#9317a8]" />
                <span className="text-sm font-semibold text-[#333333]">
                  Pilih file MP4, MP3, atau WAV dari perangkat
                </span>
                <span className="text-xs text-[#595959]">
                  Maksimal 150 MB dan durasi 10 menit per file
                </span>
              </label>
            </div>

            {fileFeedback ? (
              <Alert
                tone={fileFeedback.tone}
                title={fileFeedback.title}
                description={fileFeedback.description}
              />
            ) : null}
          </div>

          <div className="space-y-3 rounded-2xl bg-[#f9f7fa] p-5 lg:col-span-5">
            <h3 className="text-sm font-semibold text-[#333333]">
              Ketentuan pengolahan Studio P0
            </h3>
            <ul className="space-y-2 text-xs leading-relaxed text-[#595959]">
              <li>Format yang didukung: video MP4 serta audio MP3 dan WAV berbahasa Indonesia.</li>
              <li>Batas per file: 150 MB dan durasi maksimal 10 menit.</li>
              <li>Satu pekerjaan aktif per akun; pekerjaan lain menunggu giliran.</li>
              <li>Bagian ucapan tanpa padanan isyarat tetap ditampilkan sebagai subtitle dengan avatar pada posisi netral.</li>
            </ul>
          </div>
        </Card>

        {/* Private collection preview */}
        <section aria-label="Koleksi Studio pribadi" className="space-y-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="sm:w-80">
              <InputField
                id="studio-search"
                label="Cari materi di koleksi pribadi"
                placeholder="Cari berdasarkan judul atau topik..."
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>

            <div className="flex flex-wrap gap-2" role="group" aria-label="Filter status materi">
              {(["Semua", "Siap diputar", "Sedang diproses", "Gagal"] as const).map(
                (status) => {
                  const active = statusFilter === status
                  return (
                    <button
                      key={status}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setStatusFilter(status)}
                      className={[
                        "min-h-11 rounded-full border px-4 text-xs font-semibold transition-colors",
                        active
                          ? "border-[#9317a8] bg-[#9317a8] text-white"
                          : "border-[#c7c7c7] bg-white text-[#333333] hover:bg-[#fdf4ff]",
                      ].join(" ")}
                    >
                      {status}
                    </button>
                  )
                }
              )}
            </div>
          </div>

          {filteredAssets.length === 0 ? (
            <EmptyState
              title="Tidak ada materi yang cocok"
              description="Ubah kata kunci pencarian atau pilih filter status lain untuk melihat koleksi Studio Anda."
              action={
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setQuery("")
                    setStatusFilter("Semua")
                  }}
                >
                  Atur ulang pencarian
                </Button>
              }
            />
          ) : (
            <div className="space-y-3">
              {filteredAssets.map((asset) => (
                <Card
                  key={asset.id}
                  padding="md"
                  className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-semibold text-[#333333]">{asset.title}</h3>
                      <StatusBadge tone={asset.statusTone} label={asset.status} />
                    </div>
                    <p className="text-xs text-[#595959]">
                      {asset.format} · Durasi {asset.durationLabel} · Topik: {asset.topic}
                    </p>
                    <p className="text-xs text-[#595959]">{asset.note}</p>
                  </div>

                  <div className="flex shrink-0 flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => setDeleteTarget(asset)}
                    >
                      Hapus contoh
                    </Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </section>
      </div>

      <Dialog
        open={Boolean(deleteTarget)}
        onClose={() => setDeleteTarget(null)}
        title="Hapus materi dari daftar pratinjau?"
        description={
          deleteTarget
            ? `Materi "${deleteTarget.title}" akan dihapus dari daftar contoh lokal ini.`
            : undefined
        }
        footer={
          <>
            <Button variant="ghost" size="sm" onClick={() => setDeleteTarget(null)}>
              Batal
            </Button>
            <Button variant="danger" size="sm" onClick={handleConfirmDelete}>
              Hapus materi
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-[#595959]">
          Pada versi terintegrasi, penghapusan materi oleh pemilik akan membatalkan pekerjaan terkait serta membersihkan file sumber, subtitle, dan data gerakan.
        </p>
      </Dialog>
    </AppShell>
  )
}
