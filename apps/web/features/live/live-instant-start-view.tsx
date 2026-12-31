"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  useEffect,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react"
import { AppShell } from "@/components/layout/app-shell"
import { Alert } from "@/components/ui"
import { buildLoginRedirectHref } from "@/features/api/client"
import {
  getPreferencesSnapshot,
  getServerPreferencesSnapshot,
  saveLocalPreferences,
  subscribePreferences,
} from "@/features/auth/accessibility-preferences"
import {
  getAccountSessionSnapshot,
  getServerAccountSessionSnapshot,
  patchMyProfile,
  refreshAccountSession,
  subscribeAccountSession,
} from "@/features/auth/account-session"
import {
  DEFAULT_LEARNING_CONTEXT,
  LEARNING_CONTEXT_OPTIONS,
  getLearningContextMeta,
  type LearningContextId,
} from "@/features/live/contracts"
import {
  createMeeting,
  joinMeeting,
  saveMeetingJoinTicket,
  startMeeting,
  type ServerMeeting,
} from "@/features/live/meetings-api"
import { savePrejoinSelection } from "@/features/live/use-media-devices"

const INSTANT_SESSION_FACTS = [
  "Maksimal 10 peserta bersamaan termasuk host",
  "Kamu otomatis menjadi Host pertemuan ini",
  "Tidak membentuk kelas permanen",
  "Tautan nonaktif setelah sesi diakhiri",
] as const

export function LiveInstantStartView() {
  const router = useRouter()
  const prefs = useSyncExternalStore(
    subscribePreferences,
    getPreferencesSnapshot,
    getServerPreferencesSnapshot
  )
  const session = useSyncExternalStore(
    subscribeAccountSession,
    getAccountSessionSnapshot,
    getServerAccountSessionSnapshot
  )

  const [title, setTitle] = useState("")
  const [contextId, setContextId] = useState<LearningContextId>(
    DEFAULT_LEARNING_CONTEXT
  )
  const [description, setDescription] = useState("")
  const [micActiveOnJoin, setMicActiveOnJoin] = useState(true)
  const [camActiveOnJoin, setCamActiveOnJoin] = useState(true)

  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [createdMeeting, setCreatedMeeting] = useState<ServerMeeting | null>(
    null
  )
  const [copiedKey, setCopiedKey] = useState<"code" | "link" | null>(null)

  useEffect(() => {
    void refreshAccountSession()
  }, [])

  function toggleAccessibilityPref(
    key: "avatarEnabled" | "captionsEnabled",
    nextValue: boolean
  ) {
    const updated = { ...prefs, [key]: nextValue }
    saveLocalPreferences(updated)
    if (session.status === "authenticated") {
      void patchMyProfile({ [key]: nextValue })
    }
  }

  async function handleCopy(kind: "code" | "link", value: string) {
    try {
      await navigator.clipboard.writeText(value)
      setCopiedKey(kind)
      window.setTimeout(() => {
        setCopiedKey((current) => (current === kind ? null : current))
      }, 2000)
    } catch {
      setFormError(`Salin secara manual: ${value}`)
    }
  }

  async function handleCreateAndStart(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting) return
    setFormError(null)

    const trimmedTitle = title.trim()
    if (!trimmedTitle) {
      setFormError("Judul pertemuan wajib diisi.")
      return
    }
    if (trimmedTitle.length > 120) {
      setFormError("Judul pertemuan maksimal 120 karakter.")
      return
    }
    const trimmedDesc = description.trim()
    if (trimmedDesc.length > 500) {
      setFormError("Deskripsi singkat maksimal 500 karakter.")
      return
    }

    setSubmitting(true)
    const loginRedirect = buildLoginRedirectHref("/live/start")

    const createRes = await createMeeting({
      title: trimmedTitle,
      description: trimmedDesc || null,
      scheduled_at: null,
      planned_minutes: null,
      context_id: contextId,
    })

    if (!createRes.ok) {
      setSubmitting(false)
      if (createRes.status === 401 || createRes.code === "AUTH_REQUIRED") {
        router.replace(loginRedirect)
        return
      }
      setFormError(createRes.message)
      return
    }

    const meeting = createRes.data
    setCreatedMeeting(meeting)

    savePrejoinSelection({
      cameraEnabled: camActiveOnJoin,
      micEnabled: micActiveOnJoin,
      videoDeviceId: "",
      audioDeviceId: "",
    })

    const startRes = await startMeeting(meeting.id)
    if (!startRes.ok) {
      setSubmitting(false)
      if (startRes.status === 401 || startRes.code === "AUTH_REQUIRED") {
        router.replace(loginRedirect)
        return
      }
      setFormError(
        `${startRes.message} Pertemuan dengan kode ${meeting.code} sudah tersimpan; Anda dapat membukanya dari Ruang Persiapan.`
      )
      return
    }

    const joinRes = await joinMeeting(meeting.id)
    if (!joinRes.ok) {
      setSubmitting(false)
      if (joinRes.status === 401 || joinRes.code === "AUTH_REQUIRED") {
        router.replace(loginRedirect)
        return
      }
      setFormError(
        `${joinRes.message} Gunakan kode ${meeting.code} untuk masuk melalui Ruang Persiapan.`
      )
      return
    }

    saveMeetingJoinTicket({
      ...joinRes.data,
      code: meeting.code,
      title: meeting.title,
      issued_at_ms: Date.now(),
    })

    router.push(
      `/live/${encodeURIComponent(meeting.id)}?code=${encodeURIComponent(meeting.code)}`
    )
  }

  return (
    <AppShell
      title="Mulai pertemuan sekarang"
      breadcrumb="RuangSetara Live / Mulai Pertemuan Sekarang"
      hidePageHeader
      activeNav="/live"
    >
      <div className="space-y-7">
        {/* Header matching Figma 635:1014 */}
        <header className="space-y-1.5">
          <span className="inline-flex items-center rounded-full bg-[#f8dcff] px-3 py-1 text-[10px] font-semibold tracking-[0.03em] text-[#6f0d82]">
            SESI LANGSUNG · INSTAN
          </span>
          <h1 className="text-[26px] font-bold tracking-[-0.02em] text-[#1e1e24] sm:text-[30px]">
            Mulai pertemuan sekarang
          </h1>
          <p className="text-[14px] text-[#5c5c66]">
            Langsung buat ruang belajar inklusif tanpa perlu mengatur tanggal
            atau jadwal.
          </p>
        </header>

        <div className="grid grid-cols-1 items-start gap-7 xl:grid-cols-[minmax(0,1fr)_400px]">
          {/* Left Card: Form Mulai Sekarang (Figma 635:1020) */}
          <form
            onSubmit={(event) => void handleCreateAndStart(event)}
            noValidate
            className="flex flex-col gap-5 rounded-[26px] bg-white px-5 py-6 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)] sm:px-[30px] sm:py-7"
          >
            <h2 className="text-[18px] font-bold text-[#1e1e24]">
              Informasi sesi
            </h2>

            {formError ? (
              <Alert
                tone="error"
                title="Kendala memulai pertemuan"
                description={formError}
                action={
                  createdMeeting ? (
                    <Link
                      href={`/join/${encodeURIComponent(createdMeeting.code)}`}
                      className="inline-flex min-h-9 items-center rounded-full bg-[#9312aa] px-4 text-[12px] font-semibold text-white hover:bg-[#7b0e8f]"
                    >
                      Buka Ruang Persiapan
                    </Link>
                  ) : undefined
                }
              />
            ) : null}

            <div className="space-y-1.5">
              <label
                htmlFor="instant-title"
                className="block text-[12px] font-semibold text-[#1e1e24]"
              >
                Judul pertemuan <span className="text-[#b91c1c]">*</span>
              </label>
              <input
                id="instant-title"
                type="text"
                required
                maxLength={120}
                placeholder="Pembahasan IPA: Perubahan Wujud Benda"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value)
                  if (formError) setFormError(null)
                }}
                className="min-h-11 w-full rounded-[14px] border border-transparent bg-[#f4f1f8] px-4 text-[13px] text-[#1e1e24] placeholder:text-[#6b6b76] focus:border-[#9312aa] focus:bg-white"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="instant-context"
                className="block text-[12px] font-semibold text-[#1e1e24]"
              >
                Konteks materi BISINDO
              </label>
              <select
                id="instant-context"
                value={contextId}
                onChange={(event) =>
                  setContextId(event.target.value as LearningContextId)
                }
                className="min-h-11 w-full rounded-[14px] border border-transparent bg-[#f4f1f8] px-4 text-[13px] text-[#1e1e24] focus:border-[#9312aa] focus:bg-white"
              >
                {LEARNING_CONTEXT_OPTIONS.map((option) => (
                  <option key={option.id} value={option.id}>
                    {option.label}
                  </option>
                ))}
              </select>
              <p className="text-[11px] leading-relaxed text-[#5c5c66]">
                {getLearningContextMeta(contextId).hint} Konteks terkunci
                setelah pertemuan aktif.
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="instant-desc"
                className="block text-[12px] font-semibold text-[#1e1e24]"
              >
                Deskripsi singkat (opsional)
              </label>
              <input
                id="instant-desc"
                type="text"
                maxLength={500}
                placeholder="Opsional, misal topik utama yang dibahas"
                value={description}
                onChange={(event) => {
                  setDescription(event.target.value)
                  if (formError) setFormError(null)
                }}
                className="min-h-11 w-full rounded-[14px] border border-transparent bg-[#f4f1f8] px-4 text-[13px] text-[#1e1e24] placeholder:italic placeholder:text-[#6b6b76] focus:border-[#9312aa] focus:bg-white"
              />
            </div>

            <p className="text-[11px] text-[#5c5c66]">
              Kolom dengan tanda (<span className="text-[#b91c1c]">*</span>)
              wajib diisi agar peserta mengenali tujuan sesi.
            </p>

            {/* Quick Prefs (Figma 635:1031) */}
            <div className="space-y-2.5 rounded-[18px] bg-[#f8f6fb] px-[18px] py-4">
              <p className="text-[10px] font-bold tracking-[0.05em] text-[#5c5c66]">
                PENGATURAN AWAL SAAT MASUK
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  aria-pressed={micActiveOnJoin}
                  onClick={() => setMicActiveOnJoin((prev) => !prev)}
                  className={[
                    "inline-flex min-h-10 items-center rounded-full px-3.5 text-[11px] font-semibold transition-colors",
                    micActiveOnJoin
                      ? "bg-[#dcfce7] text-[#15803d]"
                      : "bg-[#ece8f2] text-[#4c4c57]",
                  ].join(" ")}
                >
                  {micActiveOnJoin ? "● Mikrofon Aktif" : "○ Mikrofon Mati"}
                </button>

                <button
                  type="button"
                  aria-pressed={camActiveOnJoin}
                  onClick={() => setCamActiveOnJoin((prev) => !prev)}
                  className={[
                    "inline-flex min-h-10 items-center rounded-full px-3.5 text-[11px] font-semibold transition-colors",
                    camActiveOnJoin
                      ? "bg-[#dcfce7] text-[#15803d]"
                      : "bg-[#ece8f2] text-[#4c4c57]",
                  ].join(" ")}
                >
                  {camActiveOnJoin ? "● Kamera Aktif" : "○ Kamera Mati"}
                </button>

                <button
                  type="button"
                  aria-pressed={prefs.avatarEnabled}
                  onClick={() =>
                    toggleAccessibilityPref(
                      "avatarEnabled",
                      !prefs.avatarEnabled
                    )
                  }
                  className={[
                    "inline-flex min-h-10 items-center rounded-full px-3.5 text-[11px] font-semibold transition-colors",
                    prefs.avatarEnabled
                      ? "bg-[#f8dcff] text-[#6f0d82]"
                      : "bg-[#ece8f2] text-[#4c4c57]",
                  ].join(" ")}
                >
                  {prefs.avatarEnabled
                    ? "● Avatar BISINDO"
                    : "○ Avatar Nonaktif"}
                </button>

                <button
                  type="button"
                  aria-pressed={prefs.captionsEnabled}
                  onClick={() =>
                    toggleAccessibilityPref(
                      "captionsEnabled",
                      !prefs.captionsEnabled
                    )
                  }
                  className={[
                    "inline-flex min-h-10 items-center rounded-full px-3.5 text-[11px] font-semibold transition-colors",
                    prefs.captionsEnabled
                      ? "bg-[#fdfb95] text-[#4a4300]"
                      : "bg-[#ece8f2] text-[#4c4c57]",
                  ].join(" ")}
                >
                  {prefs.captionsEnabled
                    ? "● Subtitle Otomatis"
                    : "○ Subtitle Nonaktif"}
                </button>
              </div>
            </div>

            {/* Actions (Figma 635:1042) */}
            <div className="flex flex-col gap-3 sm:flex-row">
              <button
                type="submit"
                disabled={submitting}
                aria-busy={submitting || undefined}
                className="inline-flex min-h-12 flex-1 items-center justify-center rounded-full bg-[#9312aa] px-6 text-[14px] font-semibold text-white shadow-[0_2px_4px_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0e8f] disabled:opacity-60"
              >
                {submitting
                  ? "Membuat & memulai ruang..."
                  : "Buat & mulai pertemuan"}
              </button>

              <Link
                href="/live"
                className="inline-flex min-h-12 items-center justify-center rounded-full bg-[#fdf4ff] px-7 text-[14px] font-semibold text-[#6f0d82] shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)] transition-colors hover:bg-[#f8dcff]"
              >
                Batal
              </Link>
            </div>
          </form>

          {/* Right Card: Kode & tautan langsung (Figma 635:1047) */}
          <aside
            aria-label="Kode dan tautan undangan"
            className="flex flex-col gap-5 rounded-[26px] bg-[#fdf4ff] p-6 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)] sm:p-7"
          >
            <div className="space-y-1.5">
              <h2 className="text-[18px] font-bold text-[#1e1e24]">
                Kode &amp; tautan langsung
              </h2>
              <p className="text-[12px] leading-[1.45] text-[#5c5c66]">
                Bagikan ke peserta agar mereka bisa langsung bergabung ke sesi
                ini.
              </p>
            </div>

            <div className="space-y-1.5 rounded-[16px] bg-white px-[18px] py-3.5 shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)]">
              <p className="text-[10px] font-bold tracking-[0.05em] text-[#5c5c66]">
                KODE PERTEMUAN
              </p>
              <div className="flex items-center justify-between gap-2">
                {createdMeeting ? (
                  <>
                    <code className="text-[22px] font-extrabold tracking-tight text-[#9312aa]">
                      {createdMeeting.code}
                    </code>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy("code", createdMeeting.code)
                      }
                      className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-[#f8dcff] px-3.5 text-[11px] font-semibold text-[#6f0d82] transition-colors hover:bg-[#f0c2ff]"
                    >
                      {copiedKey === "code" ? "Disalin" : "Salin kode"}
                    </button>
                  </>
                ) : (
                  <p className="text-[13px] font-semibold text-[#5c5c66]">
                    Dibuat otomatis oleh server
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-1.5 rounded-[16px] bg-white px-[18px] py-3.5 shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)]">
              <p className="text-[10px] font-bold tracking-[0.05em] text-[#5c5c66]">
                TAUTAN UNDANGAN
              </p>
              <div className="flex items-center justify-between gap-2">
                {createdMeeting ? (
                  <>
                    <code className="min-w-0 truncate text-[13px] font-semibold text-[#1e1e24]">
                      {createdMeeting.join_url}
                    </code>
                    <button
                      type="button"
                      onClick={() =>
                        void handleCopy("link", createdMeeting.join_url)
                      }
                      className="inline-flex min-h-9 shrink-0 items-center rounded-full bg-[#f8dcff] px-3.5 text-[11px] font-semibold text-[#6f0d82] transition-colors hover:bg-[#f0c2ff]"
                    >
                      {copiedKey === "link" ? "Disalin" : "Salin"}
                    </button>
                  </>
                ) : (
                  <p className="text-[12px] text-[#5c5c66]">
                    Tautan aktif setelah Anda menekan Buat &amp; mulai pertemuan
                  </p>
                )}
              </div>
            </div>

            <ul className="space-y-2.5">
              {INSTANT_SESSION_FACTS.map((fact) => (
                <li key={fact} className="flex items-center gap-2">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/images/live/icon-ok.svg"
                    alt=""
                    aria-hidden="true"
                    width={16}
                    height={16}
                    className="h-4 w-4 shrink-0"
                  />
                  <span className="text-[12px] font-medium text-[#6f0d82]">
                    {fact}
                  </span>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      </div>
    </AppShell>
  )
}
