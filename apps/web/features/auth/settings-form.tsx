"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react"
import { AppShell } from "@/components/layout/app-shell"
import {
  Alert,
  Button,
  Card,
  ErrorState,
  InputField,
  LoadingState,
} from "@/components/ui"
import { buildLoginRedirectHref } from "@/features/api/client"
import {
  DEFAULT_PREFERENCES,
  getPreferencesSnapshot,
  getServerPreferencesSnapshot,
  subscribePreferences,
  type AccessibilityPreferences,
} from "@/features/auth/accessibility-preferences"
import {
  getAccountSessionSnapshot,
  getServerAccountSessionSnapshot,
  isLogoutConfirmed,
  logoutAccount,
  patchMyProfile,
  refreshAccountSession,
  serverProfileToPreferences,
  subscribeAccountSession,
} from "@/features/auth/account-session"

export function SettingsForm() {
  const router = useRouter()
  const storedPrefs = useSyncExternalStore(
    subscribePreferences,
    getPreferencesSnapshot,
    getServerPreferencesSnapshot
  )
  const session = useSyncExternalStore(
    subscribeAccountSession,
    getAccountSessionSnapshot,
    getServerAccountSessionSnapshot
  )

  const serverPrefs = session.profile
    ? serverProfileToPreferences(session.profile)
    : storedPrefs

  const [draft, setDraft] = useState<AccessibilityPreferences | null>(null)
  const prefs = draft ?? serverPrefs
  const updatePrefs = (
    updater: (prev: AccessibilityPreferences) => AccessibilityPreferences
  ) => {
    setDraft((current) => updater(current ?? serverPrefs))
  }
  const [nameError, setNameError] = useState<string | undefined>()
  const [saving, setSaving] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [statusNotice, setStatusNotice] = useState<{
    tone: "success" | "error"
    title: string
    description: string
    retryLogout?: boolean
  } | null>(null)

  useEffect(() => {
    void refreshAccountSession()
  }, [])

  useEffect(() => {
    if (session.status === "unauthenticated") {
      router.replace(buildLoginRedirectHref("/settings"))
    }
  }, [router, session.status])

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setStatusNotice(null)

    const trimmed = prefs.displayName.trim()
    if (!trimmed) {
      setNameError("Nama tampilan tidak boleh kosong.")
      return
    }
    if (trimmed.length > 80) {
      setNameError("Nama tampilan maksimal 80 karakter.")
      return
    }

    setNameError(undefined)
    const updated: AccessibilityPreferences = { ...prefs, displayName: trimmed }
    setSaving(true)
    try {
      const result = await patchMyProfile(updated)
      if (!result.ok) {
        if (result.status === 401 || result.code === "AUTH_REQUIRED") {
          router.replace(buildLoginRedirectHref("/settings"))
          return
        }
        setDraft(updated)
        setStatusNotice({
          tone: "error",
          title: "Gagal menyimpan preferensi ke server",
          description: result.message,
        })
        return
      }

      setDraft(null)
      setStatusNotice({
        tone: "success",
        title: "Pengaturan diperbarui",
        description:
          "Profil dan preferensi aksesibilitas Anda berhasil disimpan ke akun RuangSetara.",
      })
    } finally {
      setSaving(false)
    }
  }

  async function handleReset() {
    setStatusNotice(null)
    setNameError(undefined)
    const resetTarget: AccessibilityPreferences = {
      ...DEFAULT_PREFERENCES,
      displayName:
        session.profile?.display_name?.trim() ||
        prefs.displayName.trim() ||
        DEFAULT_PREFERENCES.displayName,
    }
    setSaving(true)
    try {
      const result = await patchMyProfile(resetTarget)
      if (!result.ok) {
        if (result.status === 401 || result.code === "AUTH_REQUIRED") {
          router.replace(buildLoginRedirectHref("/settings"))
          return
        }
        setStatusNotice({
          tone: "error",
          title: "Gagal mengembalikan pengaturan bawaan",
          description: result.message,
        })
        return
      }

      setDraft(null)
      setStatusNotice({
        tone: "success",
        title: "Pengaturan diperbarui",
        description:
          "Preferensi tampilan dikembalikan ke pengaturan bawaan RuangSetara (nama akun dipertahankan).",
      })
    } finally {
      setSaving(false)
    }
  }

  async function handleLogout() {
    if (loggingOut) return
    setLoggingOut(true)
    setStatusNotice(null)
    try {
      const result = await logoutAccount()
      if (!result.ok && !isLogoutConfirmed(result)) {
        setStatusNotice({
          tone: "error",
          title: "Belum dapat keluar dari akun",
          description:
            result.message ||
            "Server belum mengonfirmasi sesi Anda berakhir. Periksa koneksi lalu coba lagi.",
          retryLogout: true,
        })
        return
      }
      router.replace("/login")
      router.refresh()
    } finally {
      setLoggingOut(false)
    }
  }

  if (session.status === "idle" || session.status === "loading") {
    return (
      <AppShell
        title="Pengaturan dan Aksesibilitas"
        subtitle="Atur tampilan avatar BISINDO, subtitle, dan profil pribadi Anda."
      >
        <LoadingState label="Memuat profil dan preferensi akun Anda..." rows={4} />
      </AppShell>
    )
  }

  if (session.status === "unauthenticated") {
    return (
      <AppShell
        title="Pengaturan dan Aksesibilitas"
        subtitle="Atur tampilan avatar BISINDO, subtitle, dan profil pribadi Anda."
      >
        <Alert
          tone="info"
          title="Mengalihkan ke halaman Masuk"
          description="Anda perlu masuk terlebih dahulu untuk melihat dan menyimpan preferensi akun."
          action={
            <Link
              href={buildLoginRedirectHref("/settings")}
              className="inline-flex min-h-10 items-center rounded-full bg-[#9312aa] px-4 text-xs font-semibold text-white hover:bg-[#7b0e8f]"
            >
              Masuk sekarang
            </Link>
          }
        />
      </AppShell>
    )
  }

  if (session.status === "error" && !session.profile) {
    return (
      <AppShell
        title="Pengaturan dan Aksesibilitas"
        subtitle="Atur tampilan avatar BISINDO, subtitle, dan profil pribadi Anda."
      >
        <ErrorState
          title="Gagal memuat profil akun"
          description={
            session.errorMessage ??
            "Server profil tidak dapat dihubungi saat ini. Silakan coba muat ulang."
          }
          onRetry={() => void refreshAccountSession({ force: true })}
        />
      </AppShell>
    )
  }

  return (
    <AppShell
      title="Pengaturan dan Aksesibilitas"
      subtitle="Atur tampilan avatar BISINDO, subtitle, dan profil pribadi Anda."
    >
      <form onSubmit={handleSubmit} noValidate className="max-w-3xl space-y-6 sm:space-y-8">
        {statusNotice ? (
          <Alert
            tone={statusNotice.tone}
            title={statusNotice.title}
            description={statusNotice.description}
            action={
              statusNotice.retryLogout ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={loggingOut}
                  onClick={() => void handleLogout()}
                >
                  {loggingOut ? "Mencoba keluar..." : "Coba keluar lagi"}
                </Button>
              ) : undefined
            }
          />
        ) : null}

        <Card padding="lg" className="space-y-4">
          <div className="space-y-1">
            <h2 className="font-display text-xl font-semibold text-[#333333]">
              Profil dasar
            </h2>
            <p className="text-xs leading-relaxed text-[#595959]">
              RuangSetara tidak mewajibkan informasi status disabilitas atau asal institusi untuk mengaktifkan aksesibilitas.
            </p>
          </div>

          {session.profile?.email ? (
            <div className="space-y-1">
              <p className="text-xs font-semibold text-[#595959]">Email akun</p>
              <p className="rounded-xl border border-[#e3dce7] bg-[#f9f7fa] px-3.5 py-2.5 text-sm font-medium text-[#333333]">
                {session.profile.email}
              </p>
            </div>
          ) : null}

          <InputField
            id="settings-display-name"
            label="Nama tampilan"
            required
            value={prefs.displayName}
            onChange={(event) => {
              updatePrefs((prev) => ({ ...prev, displayName: event.target.value }))
              if (nameError) setNameError(undefined)
            }}
            error={nameError}
            hint="Nama ini muncul pada daftar peserta pertemuan dan riwayat sesi Anda."
          />
        </Card>

        <Card padding="lg" className="space-y-5">
          <div className="space-y-1">
            <h2 className="font-display text-xl font-semibold text-[#333333]">
              Preferensi tampilan Live dan Studio
            </h2>
            <p className="text-xs leading-relaxed text-[#595959]">
              Seluruh pengaturan di bawah bersifat pribadi dan tidak mengubah tampilan peserta lain.
            </p>
          </div>

          <div className="space-y-3">
            {[
              {
                id: "pref-avatar-enabled",
                checked: prefs.avatarEnabled,
                label: "Tampilkan avatar 3D BISINDO secara bawaan",
                hint: "Dapat dimatikan sementara saat mengikuti pertemuan atau memutar video.",
                onChange: (checked: boolean) =>
                  updatePrefs((prev) => ({ ...prev, avatarEnabled: checked })),
              },
              {
                id: "pref-captions-enabled",
                checked: prefs.captionsEnabled,
                label: "Tampilkan subtitle bahasa Indonesia secara bawaan",
                hint: "Subtitle tetap menjadi pendukung utama ketika istilah belum memiliki padanan isyarat.",
                onChange: (checked: boolean) =>
                  updatePrefs((prev) => ({ ...prev, captionsEnabled: checked })),
              },
              {
                id: "pref-sound-enabled",
                checked: prefs.soundEnabled,
                label: "Aktifkan suara pembicara secara bawaan",
                hint: "Matikan jika Anda lebih nyaman mengikuti materi melalui visual dan teks saja.",
                onChange: (checked: boolean) =>
                  updatePrefs((prev) => ({ ...prev, soundEnabled: checked })),
              },
            ].map((toggle) => (
              <label
                key={toggle.id}
                htmlFor={toggle.id}
                className="flex items-start gap-3 rounded-xl border border-[#d8d0dc] bg-[#f9f7fa] p-3.5 hover:border-[#d69be2]"
              >
                <input
                  id={toggle.id}
                  type="checkbox"
                  checked={toggle.checked}
                  onChange={(event) => toggle.onChange(event.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 rounded border-[#9a8ea3] accent-[#9317a8]"
                />
                <span className="space-y-0.5">
                  <span className="block text-sm font-semibold text-[#333333]">
                    {toggle.label}
                  </span>
                  <span className="block text-xs leading-relaxed text-[#595959]">
                    {toggle.hint}
                  </span>
                </span>
              </label>
            ))}
          </div>

          <div className="grid gap-4 border-t border-[#ece6ef] pt-4 sm:grid-cols-2">
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-[#333333]">
                Ukuran area avatar
              </legend>
              <div className="grid grid-cols-2 gap-2.5">
                {(
                  [
                    { value: "normal", label: "Normal" },
                    { value: "large", label: "Diperbesar" },
                  ] as const
                ).map((option) => {
                  const selected = prefs.avatarSize === option.value
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() =>
                        updatePrefs((prev) => ({ ...prev, avatarSize: option.value }))
                      }
                      className={[
                        "min-h-11 rounded-full border px-3 text-sm font-semibold transition-colors",
                        selected
                          ? "border-[#9317a8] bg-[#f8d3ff] text-[#333333]"
                          : "border-[#c7c7c7] bg-white text-[#333333] hover:bg-[#fdf4ff]",
                      ].join(" ")}
                    >
                      {option.label}
                    </button>
                  )
                })}
              </div>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-[#333333]">
                Ukuran teks subtitle
              </legend>
              <div className="grid grid-cols-2 gap-2.5">
                {(
                  [
                    { value: "normal", label: "Normal" },
                    { value: "large", label: "Besar" },
                  ] as const
                ).map((option) => {
                  const selected = prefs.captionSize === option.value
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() =>
                        updatePrefs((prev) => ({ ...prev, captionSize: option.value }))
                      }
                      className={[
                        "min-h-11 rounded-full border px-3 text-sm font-semibold transition-colors",
                        selected
                          ? "border-[#9317a8] bg-[#f8d3ff] text-[#333333]"
                          : "border-[#c7c7c7] bg-white text-[#333333] hover:bg-[#fdf4ff]",
                      ].join(" ")}
                    >
                      {option.label}
                    </button>
                  )
                })}
              </div>
            </fieldset>
          </div>

          {/* Live subtitle size preview */}
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-[#595959]">
              Pratinjau tampilan subtitle
            </p>
            <div className="rounded-2xl bg-[#26202b] px-4 py-3.5 text-white">
              <p
                className={
                  prefs.captionSize === "large"
                    ? "text-base font-medium leading-relaxed sm:text-lg"
                    : "text-sm font-medium leading-relaxed"
                }
              >
                Pembicara: Perubahan benda padat menjadi cair disebut mencair.
              </p>
            </div>
          </div>

          <div className="space-y-3 rounded-2xl border border-[#ece6ef] bg-[#f9f7fa] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="space-y-0.5">
                <p className="text-sm font-semibold text-[#333333]">
                  Kandidat karakter avatar 3D (S1-16)
                </p>
                <p className="text-xs leading-relaxed text-[#595959]">
                  Kedua kandidat VRM 1.0 dapat diuji di browser. Kelayakan rilis karakter kedua tetap mengikuti tinjauan rig bersama pada WBS S3-03.
                </p>
              </div>
              <Link
                href="/avatar"
                className="inline-flex min-h-11 shrink-0 items-center rounded-full border border-[#9317a8] bg-white px-4 text-xs font-semibold text-[#7b128e] hover:bg-[#fdf4ff]"
              >
                Buka Pratinjau 3D
              </Link>
            </div>
            <fieldset className="space-y-2">
              <legend className="sr-only">Pilih karakter avatar</legend>
              <div className="grid gap-2.5 sm:grid-cols-2">
                {(
                  [
                    {
                      value: "character_1",
                      label: "Karakter 1 (Pria)",
                      hint: "bisindo-male.vrm",
                    },
                    {
                      value: "character_2",
                      label: "Karakter 2 (Wanita)",
                      hint: "bisindo-female.vrm",
                    },
                  ] as const
                ).map((option) => {
                  const selected = prefs.preferredAvatar === option.value
                  return (
                    <button
                      key={option.value}
                      type="button"
                      aria-pressed={selected}
                      onClick={() =>
                        updatePrefs((prev) => ({
                          ...prev,
                          preferredAvatar: option.value,
                        }))
                      }
                      className={[
                        "flex min-h-11 flex-col items-start justify-center rounded-xl border px-3.5 py-2 text-left transition-colors",
                        selected
                          ? "border-[#9317a8] bg-[#f8d3ff] text-[#333333]"
                          : "border-[#c7c7c7] bg-white text-[#333333] hover:bg-[#fdf4ff]",
                      ].join(" ")}
                    >
                      <span className="text-sm font-semibold">{option.label}</span>
                      <span className="text-xs text-[#595959]">{option.hint}</span>
                    </button>
                  )
                })}
              </div>
            </fieldset>
          </div>
        </Card>

        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="submit"
            variant="primary"
            size="lg"
            disabled={saving}
            aria-busy={saving || undefined}
          >
            {saving ? "Menyimpan..." : "Simpan Preferensi"}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="lg"
            disabled={saving}
            onClick={() => void handleReset()}
          >
            Kembalikan Bawaan
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="lg"
            disabled={loggingOut}
            onClick={() => void handleLogout()}
            className="ml-auto text-[#b91c1c] hover:bg-[#fee2e2]"
          >
            {loggingOut ? "Keluar..." : "Keluar dari akun"}
          </Button>
        </div>
      </form>
    </AppShell>
  )
}
