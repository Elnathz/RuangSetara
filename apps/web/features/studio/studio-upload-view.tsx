"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  useRef,
  useState,
  useSyncExternalStore,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react"
import { AppShell } from "@/components/layout/app-shell"
import { Alert } from "@/components/ui"
import {
  getPreferencesSnapshot,
  getServerPreferencesSnapshot,
  saveLocalPreferences,
  subscribePreferences,
  type AvatarCharacterOption,
} from "@/features/auth/accessibility-preferences"
import {
  DEFAULT_LEARNING_CONTEXT,
  LEARNING_CONTEXT_OPTIONS,
  getLearningContextMeta,
  type LearningContextId,
} from "@/features/live/contracts"
import {
  STUDIO_MAX_DURATION_SECONDS,
  STUDIO_MAX_UPLOAD_BYTES,
  formatDurationHuman,
  formatFileSizeMb,
  validateStudioUploadFile,
  type StudioMediaFormat,
} from "./contracts"
import {
  createStudioPreviewAsset,
  isStudioPreviewStorageDegraded,
} from "./preview-studio-store"

interface SelectedFileState {
  name: string
  sizeBytes: number
  format: StudioMediaFormat
  durationSec: number | null
  objectUrl: string
}

function readLocalMediaDuration(
  objectUrl: string,
  format: StudioMediaFormat
): Promise<number | null> {
  return new Promise((resolve) => {
    if (typeof document === "undefined") {
      resolve(null)
      return
    }
    const el = document.createElement(format === "MP4" ? "video" : "audio")
    el.preload = "metadata"
    const cleanup = () => {
      el.removeAttribute("src")
      el.load()
    }
    el.onloadedmetadata = () => {
      const dur = Number.isFinite(el.duration) ? el.duration : null
      cleanup()
      resolve(dur)
    }
    el.onerror = () => {
      cleanup()
      resolve(null)
    }
    el.src = objectUrl
  })
}

export function StudioUploadView() {
  const router = useRouter()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const prefs = useSyncExternalStore(
    subscribePreferences,
    getPreferencesSnapshot,
    getServerPreferencesSnapshot
  )

  const [selectedFile, setSelectedFile] = useState<SelectedFileState | null>(
    null
  )
  const [dragActive, setDragActive] = useState(false)
  const [fileError, setFileError] = useState<{
    title: string
    description: string
  } | null>(null)

  const [title, setTitle] = useState("")
  const [contextId, setContextId] = useState<LearningContextId>(
    DEFAULT_LEARNING_CONTEXT
  )
  const [topic, setTopic] = useState("")
  const [description, setDescription] = useState("")
  const [formError, setFormError] = useState<string | null>(null)
  const [submittedAssetId, setSubmittedAssetId] = useState<string | null>(null)
  const [storageWarning, setStorageWarning] = useState(false)
  const [prefNotice, setPrefNotice] = useState<string | null>(null)

  async function inspectCandidateFile(file: File) {
    setFileError(null)
    setFormError(null)
    setSubmittedAssetId(null)

    const initialCheck = validateStudioUploadFile({
      name: file.name,
      sizeBytes: file.size,
    })
    if (!initialCheck.ok) {
      setSelectedFile(null)
      setFileError({
        title: initialCheck.title,
        description: initialCheck.description,
      })
      return
    }

    const objectUrl = URL.createObjectURL(file)
    const detectedDuration = await readLocalMediaDuration(
      objectUrl,
      initialCheck.format
    )

    const fullCheck = validateStudioUploadFile({
      name: file.name,
      sizeBytes: file.size,
      durationSec: detectedDuration,
    })
    if (!fullCheck.ok) {
      URL.revokeObjectURL(objectUrl)
      setSelectedFile(null)
      setFileError({
        title: fullCheck.title,
        description: fullCheck.description,
      })
      return
    }

    if (selectedFile?.objectUrl) {
      URL.revokeObjectURL(selectedFile.objectUrl)
    }

    setSelectedFile({
      name: file.name,
      sizeBytes: file.size,
      format: fullCheck.format,
      durationSec: detectedDuration,
      objectUrl,
    })

    if (!title.trim()) {
      const cleaned = file.name
        .replace(/\.(mp4|mp3|wav)$/i, "")
        .replace(/[-_]+/g, " ")
        .trim()
      if (cleaned) {
        setTitle(cleaned.slice(0, 120))
      }
    }
  }

  function handleFileInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    void inspectCandidateFile(file)
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault()
    setDragActive(false)
    const file = event.dataTransfer.files?.[0]
    if (!file) return
    void inspectCandidateFile(file)
  }

  function handleSelectPreferredAvatar(next: AvatarCharacterOption) {
    setPrefNotice(null)
    const saved = saveLocalPreferences({ ...prefs, preferredAvatar: next })
    if (!saved) {
      setPrefNotice(
        "Preferensi karakter diterapkan untuk sesi ini karena penyimpanan lokal browser tidak tersedia."
      )
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setFormError(null)

    if (!selectedFile) {
      setFormError("Pilih file MP4, MP3, atau WAV terlebih dahulu sebelum memulai proses.")
      return
    }

    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      setFormError("Judul materi wajib diisi agar mudah dikenali di koleksi pribadi.")
      return
    }
    if (trimmedTitle.length > 120) {
      setFormError("Judul materi maksimal 120 karakter.")
      return
    }

    const created = createStudioPreviewAsset({
      title: trimmedTitle,
      topic,
      description,
      contextId,
      format: selectedFile.format,
      durationSec: selectedFile.durationSec ?? 32,
      sizeBytes: selectedFile.sizeBytes,
      localMediaUrl: selectedFile.objectUrl,
    })
    setStorageWarning(isStudioPreviewStorageDegraded())
    setSubmittedAssetId(created.id)
  }

  const limitStatus = fileError
    ? {
        badgeClass: "bg-[#fee2e2] text-[#b91c1c]",
        label: "File tidak memenuhi batas",
      }
    : selectedFile
      ? {
          badgeClass: "bg-[#dcfce7] text-[#15803d]",
          label: "File memenuhi batas",
        }
      : {
          badgeClass: "bg-[#f4f1f8] text-[#52525b]",
          label: "Menunggu pemilihan file",
        }

  const fieldClass =
    "min-h-11 w-full rounded-[12px] border border-transparent bg-[#f4f1f8] px-3.5 text-[13px] text-[#1e1e24] placeholder:text-[#6b6b76] transition-colors focus:border-[#9312aa] focus:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"

  return (
    <AppShell
      title="Olah video atau audio"
      breadcrumb="Studio / Unggah Materi Baru"
      hidePageHeader
      activeNav="/studio"
      actions={
        <Link
          href="/studio"
          className="inline-flex min-h-10 items-center rounded-full border border-[#e3dce7] bg-white px-4 text-[12px] font-semibold text-[#1e1e24] transition-colors hover:bg-[#fdf4ff]"
        >
          Kembali ke Koleksi
        </Link>
      }
    >
      <div className="space-y-6">
        {/* Header matching Figma 498:1007 */}
        <header className="space-y-1">
          <h1 className="text-[26px] font-bold tracking-[-0.015em] text-[#1e1e24] sm:text-[28px]">
            Olah video atau audio
          </h1>
          <p className="text-[13px] leading-relaxed text-[#6b6b76]">
            Ubah ucapan berbahasa Indonesia menjadi visual BISINDO dan subtitle secara otomatis.
          </p>
        </header>

        <Alert
          tone="info"
          title="Mode pratinjau lokal unggahan Studio"
          description="Pemeriksaan format, ukuran 150 MB, durasi 10 menit, dan konteks materi berjalan lokal di browser. Pengiriman file nyata ke server disambungkan pada integrasi API S2-05 dan S2-11."
        />

        {storageWarning ? (
          <Alert
            tone="warning"
            title="Penyimpanan lokal browser penuh"
            description="Materi yang baru ditambahkan tetap tersimpan di tab ini selama halaman terbuka."
          />
        ) : null}

        {submittedAssetId ? (
          <Alert
            tone="success"
            title="Materi masuk ke daftar pratinjau Studio"
            description="File Anda lolos pemeriksaan awal dan ditambahkan ke koleksi pribadi dengan konteks materi yang dipilih."
            action={
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => router.push("/studio")}
                  className="inline-flex min-h-10 items-center rounded-full bg-[#9312aa] px-4 text-[12px] font-semibold text-white hover:bg-[#7b0e8f]"
                >
                  Lihat di Koleksi
                </button>
                <Link
                  href={`/studio/${encodeURIComponent(submittedAssetId)}`}
                  className="inline-flex min-h-10 items-center rounded-full border border-[#9312aa] bg-white px-4 text-[12px] font-semibold text-[#9312aa] hover:bg-[#fdf4ff]"
                >
                  Buka Status Materi
                </Link>
              </div>
            }
          />
        ) : null}

        {/* Two-column layout matching Figma 498:1010 */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
          {/* Left: Upload Form Card */}
          <form
            onSubmit={handleSubmit}
            noValidate
            className="flex flex-col gap-[18px] rounded-[22px] bg-white px-6 py-6 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)]"
          >
            <h2 className="text-[14px] font-bold text-[#1e1e24]">
              File sumber
            </h2>

            {/* DropZone matching Figma 498:1013 */}
            <div className="relative">
              <input
                ref={fileInputRef}
                id="studio-upload-file"
                type="file"
                accept=".mp4,.mp3,.wav,video/mp4,audio/mpeg,audio/wav"
                onChange={handleFileInputChange}
                className="peer sr-only"
              />
              <label
                htmlFor="studio-upload-file"
                onDragOver={(event) => {
                  event.preventDefault()
                  setDragActive(true)
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                className={[
                  "flex w-full flex-col items-center justify-center gap-2.5 rounded-[18px] border-2 border-dashed px-6 py-7 text-center transition-colors peer-focus-visible:outline-[3px] peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#9312aa]",
                  dragActive
                    ? "border-[#9312aa] bg-[#f8dcff]"
                    : "border-[#d8b4e2] bg-[#fdf4ff] hover:bg-[#f8e7ff]",
                ].join(" ")}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/app/icon-upload.svg"
                  alt=""
                  aria-hidden="true"
                  width={32}
                  height={32}
                  className="h-8 w-8 shrink-0"
                />
                <span className="text-[14px] font-bold text-[#6f0d82]">
                  Pilih video atau audio dari perangkat
                </span>
                <span className="text-[12px] text-[#6b6b76]">
                  Format MP4, MP3, WAV · Maks. {STUDIO_MAX_DURATION_SECONDS / 60} menit /{" "}
                  {STUDIO_MAX_UPLOAD_BYTES / 1_000_000} MB
                </span>
              </label>
            </div>

            {fileError ? (
              <Alert
                tone="error"
                title={fileError.title}
                description={fileError.description}
              />
            ) : null}

            {/* Selected File Banner matching Figma 498:1018 */}
            {selectedFile ? (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-[12px] bg-[#dcfce7] px-3.5 py-2.5">
                <div className="min-w-0 flex-1 space-y-0.5 text-[#15803d]">
                  <p className="truncate text-[13px] font-bold">
                    {selectedFile.name}
                  </p>
                  <p className="text-[11px]">
                    {selectedFile.durationSec
                      ? `${formatDurationHuman(selectedFile.durationSec)} · `
                      : ""}
                    {formatFileSizeMb(selectedFile.sizeBytes)} ·{" "}
                    {selectedFile.format} · Lolos pemeriksaan awal
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-9 shrink-0 rounded-full bg-white px-3.5 text-[12px] font-bold text-[#9312aa] transition-colors hover:bg-[#fdf4ff]"
                >
                  Ganti file
                </button>
              </div>
            ) : null}

            {formError ? (
              <Alert
                tone="error"
                title="Periksa isian formulir"
                description={formError}
              />
            ) : null}

            {/* Title (required) */}
            <div className="space-y-1.5">
              <label
                htmlFor="studio-upload-title"
                className="block text-[12px] font-semibold text-[#1e1e24]"
              >
                Judul materi (wajib) <span className="text-[#b91c1c]">*</span>
              </label>
              <input
                id="studio-upload-title"
                type="text"
                required
                maxLength={120}
                placeholder="Contoh: Perubahan Wujud Benda"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value)
                  if (formError) setFormError(null)
                }}
                className={fieldClass}
              />
            </div>

            {/* Official FR-13 4-option context_id selector */}
            <div className="space-y-1.5">
              <label
                htmlFor="studio-upload-context"
                className="block text-[12px] font-semibold text-[#1e1e24]"
              >
                Konteks materi BISINDO
              </label>
              <select
                id="studio-upload-context"
                value={contextId}
                onChange={(event) =>
                  setContextId(event.target.value as LearningContextId)
                }
                className={fieldClass}
              >
                {LEARNING_CONTEXT_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
              <p className="text-[11px] leading-relaxed text-[#6b6b76]">
                {getLearningContextMeta(contextId).hint} Konteks terkunci setelah materi masuk antrean proses.
              </p>
            </div>

            {/* Topic (optional) */}
            <div className="space-y-1.5">
              <label
                htmlFor="studio-upload-topic"
                className="block text-[12px] font-semibold text-[#1e1e24]"
              >
                Topik (opsional)
              </label>
              <input
                id="studio-upload-topic"
                type="text"
                maxLength={120}
                placeholder="Contoh: IPA SMP, perubahan zat"
                value={topic}
                onChange={(event) => setTopic(event.target.value)}
                className={fieldClass}
              />
            </div>

            {/* Description (optional) */}
            <div className="space-y-1.5">
              <label
                htmlFor="studio-upload-desc"
                className="block text-[12px] font-semibold text-[#1e1e24]"
              >
                Deskripsi singkat (opsional)
              </label>
              <input
                id="studio-upload-desc"
                type="text"
                maxLength={300}
                placeholder="Contoh perubahan zat padat, cair, dan gas."
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                className={fieldClass}
              />
            </div>

            {/* Privacy bar matching Figma 498:1035 (no decorative emoji) */}
            <div className="rounded-[12px] bg-[#fdfb95] px-3.5 py-2.5 text-[12px] font-semibold text-[#4a4300]">
              Akses Pribadi: hanya akun Anda yang dapat membuka hasil pengolahan ini.
            </div>

            <button
              type="submit"
              className="inline-flex min-h-12 w-full items-center justify-center rounded-full bg-[#9312aa] px-5 text-[14px] font-semibold text-white shadow-[0_2px_4px_0_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0e8f]"
            >
              Proses materi sekarang
            </button>
          </form>

          {/* Right: Info Side matching Figma 498:1039 */}
          <aside className="space-y-5">
            <section
              aria-label="Hasil yang akan dibuat"
              className="space-y-3.5 rounded-[22px] bg-white p-[22px] shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)]"
            >
              <h2 className="text-[16px] font-bold text-[#1e1e24]">
                Hasil yang akan dibuat
              </h2>

              <div
                role="group"
                aria-label="Pilih preferensi karakter avatar"
                className="grid grid-cols-2 gap-3"
              >
                {(
                  [
                    { id: "character_2" as const, label: "Avatar Wanita" },
                    { id: "character_1" as const, label: "Avatar Pria" },
                  ] as const
                ).map((option) => {
                  const selected = prefs.preferredAvatar === option.id
                  return (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleSelectPreferredAvatar(option.id)}
                      className={[
                        "flex flex-col items-center gap-2 rounded-[14px] border px-3 pt-4 pb-3.5 transition-colors",
                        selected
                          ? "border-[#9312aa] bg-[#f8dcff]"
                          : "border-transparent bg-[#fdf4ff] hover:bg-[#f8e7ff]",
                      ].join(" ")}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/images/studio/icon-avatar-card.svg"
                        alt=""
                        aria-hidden="true"
                        width={44}
                        height={44}
                        className="h-11 w-11 shrink-0"
                      />
                      <span className="text-[11px] font-semibold text-[#6f0d82]">
                        {option.label}
                      </span>
                    </button>
                  )
                })}
              </div>

              {prefNotice ? (
                <p className="text-[11px] text-[#92400e]">{prefNotice}</p>
              ) : null}

              <p className="text-[12px] leading-[1.45] text-[#6b6b76]">
                Subtitle Bahasa Indonesia dan visual BISINDO dapat ditinjau setelah proses selesai. Karakter bisa diganti tanpa mengolah ulang video.
              </p>

              <span className="inline-flex items-center rounded-full bg-[#dcfce7] px-3 py-1 text-[11px] font-semibold text-[#15803d]">
                Masuk ke koleksi pribadi
              </span>
            </section>

            <section
              aria-label="Batas unggahan P0"
              className="space-y-2.5 rounded-[22px] bg-white px-[22px] py-5 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)]"
            >
              <h2 className="text-[14px] font-bold text-[#1e1e24]">
                Batas unggahan P0
              </h2>
              <p className="text-[22px] font-extrabold tracking-[-0.015em] text-[#9312aa]">
                150 MB / 10 menit
              </p>
              <span
                className={`inline-flex items-center rounded-full px-3 py-1 text-[11px] font-semibold ${limitStatus.badgeClass}`}
              >
                {limitStatus.label}
              </span>
              <p className="text-[11px] leading-[1.45] text-[#6b6b76]">
                Maksimal 1 proses aktif per akun pada satu waktu. Materi yang gagal karena kendala sementara dapat dicoba ulang.
              </p>
            </section>
          </aside>
        </div>
      </div>
    </AppShell>
  )
}
