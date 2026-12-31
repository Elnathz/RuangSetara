"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  useEffect,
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
  type StudioMediaFormat,
} from "./contracts"
import {
  buildStudioLoginRedirectHref,
  initStudioUpload,
  uploadStudioBinary,
  validateStudioMetadataInput,
  type StudioUploadInitResponse,
} from "./studio-api"
import {
  createStudioFileSelectionController,
  type SelectedStudioFileState,
} from "./file-selection-controller"

type UploadPhase =
  | "idle"
  | "reserving"
  | "uploading"
  | "completed"
  | "binary_failed"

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
  const uploadAbortRef = useRef<AbortController | null>(null)
  const isUploadBusyRef = useRef(false)
  const titleRef = useRef("")

  const prefs = useSyncExternalStore(
    subscribePreferences,
    getPreferencesSnapshot,
    getServerPreferencesSnapshot
  )

  const [selectedFile, setSelectedFile] =
    useState<SelectedStudioFileState<File> | null>(null)
  const [isInspectingFile, setIsInspectingFile] = useState(false)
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
  const [prefNotice, setPrefNotice] = useState<string | null>(null)

  const [phase, setPhase] = useState<UploadPhase>("idle")
  const [reservedUpload, setReservedUpload] =
    useState<StudioUploadInitResponse | null>(null)
  const [uploadProgress, setUploadProgress] = useState<{
    loaded: number
    total: number
  }>({ loaded: 0, total: 0 })
  const [transferError, setTransferError] = useState<string | null>(null)

  const isBusy = phase === "reserving" || phase === "uploading"
  const isSubmitBlocked = isBusy || isInspectingFile

  useEffect(() => {
    isUploadBusyRef.current = isBusy
  }, [isBusy])

  useEffect(() => {
    titleRef.current = title
  }, [title])

  const selectionControllerRef = useRef<ReturnType<
    typeof createStudioFileSelectionController<File>
  > | null>(null)

  function getSelectionController() {
    if (!selectionControllerRef.current) {
      selectionControllerRef.current = createStudioFileSelectionController<File>({
        createObjectUrl: (file) => URL.createObjectURL(file),
        revokeObjectUrl: (url) => URL.revokeObjectURL(url),
        readMediaDuration: readLocalMediaDuration,
        isUploadBusy: () => isUploadBusyRef.current,
        onStateChange: (snapshot) => {
          setIsInspectingFile(snapshot.inspecting)
          setSelectedFile(snapshot.selectedFile)
          setFileError(snapshot.fileError)
          if (
            snapshot.selectedFile &&
            snapshot.suggestedTitle &&
            !titleRef.current.trim()
          ) {
            setTitle(snapshot.suggestedTitle)
          }
        },
      })
    }
    return selectionControllerRef.current
  }

  useEffect(() => {
    return () => {
      uploadAbortRef.current?.abort()
      selectionControllerRef.current?.dispose()
      selectionControllerRef.current = null
    }
  }, [])

  async function inspectCandidateFile(file: File) {
    if (isUploadBusyRef.current) return
    setFormError(null)
    setTransferError(null)
    setReservedUpload(null)
    setPhase("idle")
    await getSelectionController().inspectCandidateFile(file)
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

  async function runBinaryTransfer(
    reservation: StudioUploadInitResponse,
    fileState: SelectedStudioFileState<File>
  ) {
    setPhase("uploading")
    setTransferError(null)
    setUploadProgress({ loaded: 0, total: fileState.sizeBytes })

    const controller = new AbortController()
    uploadAbortRef.current = controller

    const putRes = await uploadStudioBinary({
      uploadUrl: reservation.upload_url,
      uploadToken: reservation.upload_token,
      file: fileState.file,
      contentType: fileState.file.type || undefined,
      signal: controller.signal,
      onProgress: (loaded, total) => {
        setUploadProgress({ loaded, total })
      },
    })

    if (uploadAbortRef.current === controller) {
      uploadAbortRef.current = null
    }

    if (!putRes.ok) {
      setPhase("binary_failed")
      setTransferError(putRes.message)
      return
    }

    setPhase("completed")
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const submission = getSelectionController().getSubmissionCandidate()
    if (!submission.ok) {
      if (submission.reason === "busy") {
        return
      }
      if (submission.reason === "inspecting") {
        setFormError(
          "Berkas terbaru sedang diperiksa. Tunggu hingga pemeriksaan selesai sebelum mengunggah."
        )
        return
      }
      setFormError(
        "Pilih file MP4, MP3, atau WAV terlebih dahulu sebelum memulai proses."
      )
      return
    }

    const activeFile = submission.selectedFile
    setFormError(null)
    setTransferError(null)

    const validatedMeta = validateStudioMetadataInput({
      title,
      topic,
      description,
    })
    if (!validatedMeta.ok) {
      setFormError(validatedMeta.message)
      return
    }

    isUploadBusyRef.current = true
    setPhase("reserving")
    const initRes = await initStudioUpload({
      title: validatedMeta.data.title,
      topic: validatedMeta.data.topic,
      description: validatedMeta.data.description,
      context_id: contextId,
      original_name: activeFile.name,
      format: activeFile.format.toLowerCase() as "mp4" | "mp3" | "wav",
      bytes: activeFile.sizeBytes,
    })

    if (!initRes.ok) {
      isUploadBusyRef.current = false
      setPhase("idle")
      if (initRes.status === 401 || initRes.code === "AUTH_REQUIRED") {
        router.replace(buildStudioLoginRedirectHref("/studio/upload"))
        return
      }
      setFormError(initRes.message)
      return
    }

    setReservedUpload(initRes.data)
    await runBinaryTransfer(initRes.data, activeFile)
    isUploadBusyRef.current = false
  }

  async function handleRetryBinaryUpload() {
    const submission = getSelectionController().getSubmissionCandidate()
    if (!submission.ok || !reservedUpload) return
    const expiresAtMs = Date.parse(reservedUpload.expires_at)
    if (Number.isFinite(expiresAtMs) && Date.now() >= expiresAtMs - 10_000) {
      setTransferError(
        "Token unggahan sebelumnya sudah kedaluwarsa. Klik Proses materi sekarang untuk membuat reservasi baru."
      )
      return
    }
    isUploadBusyRef.current = true
    await runBinaryTransfer(reservedUpload, submission.selectedFile)
    isUploadBusyRef.current = false
  }

  function handleCancelBinaryUpload() {
    uploadAbortRef.current?.abort()
  }

  const progressPct =
    uploadProgress.total > 0
      ? Math.min(
          100,
          Math.round((uploadProgress.loaded / uploadProgress.total) * 100)
        )
      : 0

  const limitStatus = isInspectingFile
    ? {
        badgeClass: "bg-[#f4f1f8] text-[#52525b]",
        label: "Memeriksa berkas...",
      }
    : fileError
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
    "min-h-11 w-full rounded-[12px] border border-transparent bg-[#f4f1f8] px-3.5 text-[13px] text-[#1e1e24] placeholder:text-[#6b6b76] transition-colors focus:border-[#9312aa] focus:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa] disabled:opacity-60"

  return (
    <AppShell
      title="Olah materi video atau audio"
      breadcrumb="Studio / Olah Materi Baru"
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
            Olah materi video atau audio
          </h1>
          <p className="text-[13px] leading-relaxed text-[#5c5c66]">
            Ubah ucapan berbahasa Indonesia menjadi visual BISINDO dan subtitle secara otomatis.
          </p>
        </header>

        {phase === "completed" && reservedUpload ? (
          <Alert
            tone="success"
            title="Berkas berhasil diunggah ke Studio"
            description="Materi Anda telah diterima server dan masuk antrean pemrosesan pribadi."
            action={
              <div className="flex flex-wrap gap-2">
                <Link
                  href={`/studio/${encodeURIComponent(reservedUpload.asset_id)}`}
                  className="inline-flex min-h-10 items-center rounded-full bg-[#9312aa] px-4 text-[12px] font-semibold text-white hover:bg-[#7b0e8f]"
                >
                  Pantau Status Materi
                </Link>
                <button
                  type="button"
                  onClick={() => router.push("/studio")}
                  className="inline-flex min-h-10 items-center rounded-full border border-[#9312aa] bg-white px-4 text-[12px] font-semibold text-[#9312aa] hover:bg-[#fdf4ff]"
                >
                  Lihat di Koleksi
                </button>
              </div>
            }
          />
        ) : null}

        {phase === "binary_failed" && reservedUpload ? (
          <Alert
            tone="warning"
            title="Reservasi tercatat, tetapi pengiriman berkas belum selesai"
            description={
              transferError ??
              "Pengiriman berkas biner ke layanan media terhenti sebelum selesai."
            }
            action={
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleRetryBinaryUpload()}
                  className="inline-flex min-h-10 items-center rounded-full bg-[#9312aa] px-4 text-[12px] font-semibold text-white hover:bg-[#7b0e8f]"
                >
                  Coba unggah berkas lagi
                </button>
                <Link
                  href={`/studio/${encodeURIComponent(reservedUpload.asset_id)}`}
                  className="inline-flex min-h-10 items-center rounded-full border border-[#9312aa] bg-white px-4 text-[12px] font-semibold text-[#9312aa] hover:bg-[#fdf4ff]"
                >
                  Lihat Status Aset
                </Link>
              </div>
            }
          />
        ) : null}

        {/* Two-column layout matching Figma 498:1010 */}
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start">
          {/* Left: Upload Form Card */}
          <form
            onSubmit={(event) => void handleSubmit(event)}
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
                disabled={isBusy}
                accept=".mp4,.mp3,.wav,video/mp4,audio/mpeg,audio/wav"
                onChange={handleFileInputChange}
                className="peer sr-only"
              />
              <label
                htmlFor="studio-upload-file"
                onDragOver={(event) => {
                  event.preventDefault()
                  if (!isBusy) setDragActive(true)
                }}
                onDragLeave={() => setDragActive(false)}
                onDrop={handleDrop}
                className={[
                  "flex w-full flex-col items-center justify-center gap-2.5 rounded-[18px] border-2 border-dashed px-6 py-7 text-center transition-colors peer-focus-visible:outline-[3px] peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#9312aa]",
                  isBusy
                    ? "cursor-not-allowed border-[#e3dce7] bg-[#f7f7fa] opacity-70"
                    : dragActive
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
                  Format MP4, MP3, WAV · Maks. {STUDIO_MAX_DURATION_SECONDS / 60}{" "}
                  menit / {STUDIO_MAX_UPLOAD_BYTES / 1_000_000} MB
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

            {isInspectingFile ? (
              <div
                role="status"
                aria-live="polite"
                className="flex items-center gap-2.5 rounded-[12px] border border-[#e3dce7] bg-[#faf8fc] px-3.5 py-2.5 text-[12px] font-semibold text-[#52525b]"
              >
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#9312aa] border-t-transparent" />
                <span>Memeriksa metadata dan durasi berkas terbaru...</span>
              </div>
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
                  disabled={isBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-9 shrink-0 rounded-full bg-white px-3.5 text-[12px] font-bold text-[#9312aa] transition-colors hover:bg-[#fdf4ff] disabled:opacity-60"
                >
                  Ganti file
                </button>
              </div>
            ) : null}

            {/* Real binary upload progress bar */}
            {phase === "uploading" ? (
              <div
                role="status"
                aria-live="polite"
                className="space-y-2 rounded-[14px] border border-[#e3dce7] bg-[#faf8fc] p-3.5"
              >
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="font-semibold text-[#1e1e24]">
                    Mengirim berkas ke server... ({progressPct}%)
                  </span>
                  <span className="text-[#6b6b76]">
                    {formatFileSizeMb(uploadProgress.loaded)} /{" "}
                    {formatFileSizeMb(uploadProgress.total)}
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={progressPct}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label="Progres unggahan berkas Studio"
                  className="h-2 w-full overflow-hidden rounded-full bg-[#e9e3ef]"
                >
                  <div
                    className="h-full rounded-full bg-[#9312aa] transition-all"
                    style={{ width: `${progressPct}%` }}
                  />
                </div>
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleCancelBinaryUpload}
                    className="inline-flex min-h-8 items-center rounded-full border border-[#fca5a5] bg-white px-3 text-[11px] font-semibold text-[#b91c1c] hover:bg-[#fee2e2]"
                  >
                    Batalkan unggahan
                  </button>
                </div>
              </div>
            ) : null}

            {formError ? (
              <Alert
                tone="error"
                title="Periksa isian formulir"
                description={formError}
              />
            ) : null}

            {/* Title (required, 1..120) */}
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
                disabled={isBusy}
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
                disabled={isBusy}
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

            {/* Topic (optional, <= 100) */}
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
                disabled={isBusy}
                maxLength={100}
                placeholder="Contoh: IPA SMP, perubahan zat"
                value={topic}
                onChange={(event) => setTopic(event.target.value)}
                className={fieldClass}
              />
            </div>

            {/* Description (optional, <= 500) */}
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
                disabled={isBusy}
                maxLength={500}
                placeholder="Contoh perubahan zat padat, cair, dan gas."
                value={description}
                onChange={(event) => setDescription(event.target.value)}
                className={fieldClass}
              />
            </div>

            {/* Privacy bar matching Figma 498:1035 */}
            <div className="flex items-center gap-2 rounded-[12px] bg-[#fdfb95] px-3.5 py-2.5 text-[12px] font-semibold text-[#4a4300]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/studio/icon-lock.svg"
                alt=""
                aria-hidden="true"
                width={16}
                height={16}
                className="h-4 w-4 shrink-0"
              />
              <span>
                Akses: Pribadi / Hanya akun Anda yang dapat membuka hasil ini.
              </span>
            </div>

            <button
              type="submit"
              disabled={isSubmitBlocked}
              className="inline-flex min-h-12 w-full items-center justify-center rounded-full bg-[#9312aa] px-5 text-[14px] font-semibold text-white shadow-[0_2px_4px_0_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0e8f] disabled:cursor-not-allowed disabled:opacity-60"
            >
              {isInspectingFile
                ? "Memeriksa berkas..."
                : phase === "reserving"
                  ? "Menyiapkan ruang unggahan..."
                  : phase === "uploading"
                    ? `Mengunggah berkas (${progressPct}%)...`
                    : "Proses materi sekarang"}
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

              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#dcfce7] px-3 py-1 text-[11px] font-semibold text-[#15803d]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/studio/icon-check-green.svg"
                  alt=""
                  aria-hidden="true"
                  width={12}
                  height={12}
                  className="h-3 w-3 shrink-0"
                />
                <span>Masuk ke koleksi pribadi</span>
              </span>
            </section>

            <section
              aria-label="Batas unggahan"
              className="space-y-2.5 rounded-[22px] bg-white px-[22px] py-5 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)]"
            >
              <h2 className="text-[14px] font-bold text-[#1e1e24]">
                Batas unggahan
              </h2>
              <p className="text-[22px] font-extrabold tracking-[-0.015em] text-[#9312aa]">
                150 MB / 10 menit
              </p>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold ${limitStatus.badgeClass}`}
              >
                {selectedFile && !fileError && !isInspectingFile ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src="/images/studio/icon-check-green.svg"
                    alt=""
                    aria-hidden="true"
                    width={12}
                    height={12}
                    className="h-3 w-3 shrink-0"
                  />
                ) : null}
                <span>{limitStatus.label}</span>
              </span>
              <p className="text-[11px] leading-[1.45] text-[#6b6b76]">
                Maksimal 1 proses aktif per akun dan 3 unggahan belum selesai. Materi yang gagal karena kendala sementara dapat dicoba ulang.
              </p>
            </section>
          </aside>
        </div>
      </div>
    </AppShell>
  )
}
