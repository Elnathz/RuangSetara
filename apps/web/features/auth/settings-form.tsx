"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react"
import { AppShell } from "@/components/layout/app-shell"
import { Alert, Button, ErrorState, LoadingState } from "@/components/ui"
import { buildLoginRedirectHref } from "@/features/api/client"
import {
  DEFAULT_PREFERENCES,
  getHighContrastSnapshot,
  getPreferencesSnapshot,
  getServerHighContrastSnapshot,
  getServerPreferencesSnapshot,
  saveHighContrastPreference,
  subscribeHighContrast,
  subscribePreferences,
} from "@/features/auth/accessibility-preferences"
import {
  reconcileAccessibilityDraftAfterSave,
  reconcileDisplayNameDraftAfterSave,
  reconcileHighContrastDraftAfterSave,
  resolveEffectiveSettings,
  type AccessibilityDraft,
  type AccessibilitySettingsFields,
} from "@/features/auth/settings-draft"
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

interface ToggleSwitchRowProps {
  id: string
  title: string
  description: string
  checked: boolean
  highlighted?: boolean
  onToggle: (next: boolean) => void
}

function ToggleSwitchRow({
  id,
  title,
  description,
  checked,
  highlighted = false,
  onToggle,
}: ToggleSwitchRowProps) {
  return (
    <div
      className={[
        "flex items-center justify-between gap-4 rounded-[14px] px-4 py-2.5",
        highlighted
          ? "bg-[#f8f6fb]"
          : "bg-[#f7f7fa] shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)]",
      ].join(" ")}
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <p
          id={`${id}-label`}
          className="text-[13px] font-semibold leading-snug text-[#1e1e24]"
        >
          {title}
        </p>
        <p
          id={`${id}-desc`}
          className="text-[11px] leading-snug text-[#5c5c66]"
        >
          {description}
        </p>
      </div>

      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-desc`}
        onClick={() => onToggle(!checked)}
        className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-end rounded-full focus-visible:outline-offset-2"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={
            checked
              ? "/images/app/toggle-on.svg"
              : "/images/app/toggle-off.svg"
          }
          alt=""
          aria-hidden="true"
          width={45}
          height={22}
          className="h-[22px] w-[45px] shrink-0"
        />
      </button>
    </div>
  )
}

export function SettingsForm() {
  const router = useRouter()
  const storedPrefs = useSyncExternalStore(
    subscribePreferences,
    getPreferencesSnapshot,
    getServerPreferencesSnapshot
  )
  const storedHighContrast = useSyncExternalStore(
    subscribeHighContrast,
    getHighContrastSnapshot,
    getServerHighContrastSnapshot
  )
  const session = useSyncExternalStore(
    subscribeAccountSession,
    getAccountSessionSnapshot,
    getServerAccountSessionSnapshot
  )

  const serverPrefs = session.profile
    ? serverProfileToPreferences(session.profile)
    : storedPrefs

  const [displayNameDraft, setDisplayNameDraft] = useState<string | null>(null)
  const [accessibilityDraft, setAccessibilityDraft] =
    useState<AccessibilityDraft>({})
  const [highContrastDraft, setHighContrastDraft] = useState<boolean | null>(
    null
  )

  const { prefs, highContrast } = resolveEffectiveSettings({
    serverPrefs,
    storedHighContrast,
    drafts: {
      displayNameDraft,
      accessibilityDraft,
      highContrastDraft,
    },
  })

  const updateAccessibilityField = <K extends keyof AccessibilitySettingsFields>(
    key: K,
    value: AccessibilitySettingsFields[K]
  ) => {
    setAccessibilityDraft((current) => ({ ...current, [key]: value }))
  }

  const [nameError, setNameError] = useState<string | undefined>()
  const [savingProfile, setSavingProfile] = useState(false)
  const [savingPrefs, setSavingPrefs] = useState(false)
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

  async function handleSaveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setStatusNotice(null)

    const trimmed = prefs.displayName.trim()
    if (!trimmed) {
      setNameError("Nama lengkap tidak boleh kosong.")
      return
    }
    if (trimmed.length > 80) {
      setNameError("Nama lengkap maksimal 80 karakter.")
      return
    }

    setNameError(undefined)
    setSavingProfile(true)
    const displayNameSnapshotAtStart = displayNameDraft
    try {
      const result = await patchMyProfile({ displayName: trimmed })
      if (!result.ok) {
        if (result.status === 401 || result.code === "AUTH_REQUIRED") {
          router.replace(buildLoginRedirectHref("/settings"))
          return
        }
        setStatusNotice({
          tone: "error",
          title: "Gagal menyimpan profil ke server",
          description: result.message,
        })
        return
      }

      setDisplayNameDraft((current) =>
        reconcileDisplayNameDraftAfterSave(current, displayNameSnapshotAtStart)
      )
      setStatusNotice({
        tone: "success",
        title: "Profil akun diperbarui",
        description: "Nama tampilan Anda berhasil disimpan ke akun RuangSetara.",
      })
    } finally {
      setSavingProfile(false)
    }
  }

  async function handleSavePreferences(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setStatusNotice(null)
    setSavingPrefs(true)
    const accessibilitySnapshotAtStart = { ...accessibilityDraft }
    const highContrastSnapshotAtStart = highContrastDraft
    try {
      saveHighContrastPreference(highContrast)
      const result = await patchMyProfile({
        avatarEnabled: prefs.avatarEnabled,
        captionsEnabled: prefs.captionsEnabled,
        soundEnabled: prefs.soundEnabled,
        avatarSize: prefs.avatarSize,
        captionSize: prefs.captionSize,
        preferredAvatar: prefs.preferredAvatar,
      })
      if (!result.ok) {
        if (result.status === 401 || result.code === "AUTH_REQUIRED") {
          router.replace(buildLoginRedirectHref("/settings"))
          return
        }
        setStatusNotice({
          tone: "error",
          title: "Gagal menyimpan preferensi aksesibilitas",
          description: result.message,
        })
        return
      }

      setAccessibilityDraft((current) =>
        reconcileAccessibilityDraftAfterSave(
          current,
          accessibilitySnapshotAtStart
        )
      )
      setHighContrastDraft((current) =>
        reconcileHighContrastDraftAfterSave(
          current,
          highContrastSnapshotAtStart
        )
      )
      setStatusNotice({
        tone: "success",
        title: "Preferensi aksesibilitas disimpan",
        description:
          "Pengaturan bersifat pribadi dan otomatis diterapkan saat Anda membuka Live maupun Studio.",
      })
    } finally {
      setSavingPrefs(false)
    }
  }

  async function handleResetPreferences() {
    setStatusNotice(null)
    setNameError(undefined)
    setSavingPrefs(true)
    const accessibilitySnapshotAtStart = { ...accessibilityDraft }
    const highContrastSnapshotAtStart = highContrastDraft
    try {
      saveHighContrastPreference(false)
      const result = await patchMyProfile({
        avatarEnabled: DEFAULT_PREFERENCES.avatarEnabled,
        captionsEnabled: DEFAULT_PREFERENCES.captionsEnabled,
        soundEnabled: DEFAULT_PREFERENCES.soundEnabled,
        avatarSize: DEFAULT_PREFERENCES.avatarSize,
        captionSize: DEFAULT_PREFERENCES.captionSize,
        preferredAvatar: DEFAULT_PREFERENCES.preferredAvatar,
      })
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

      setAccessibilityDraft((current) =>
        reconcileAccessibilityDraftAfterSave(
          current,
          accessibilitySnapshotAtStart
        )
      )
      setHighContrastDraft((current) =>
        reconcileHighContrastDraftAfterSave(
          current,
          highContrastSnapshotAtStart
        )
      )
      setStatusNotice({
        tone: "success",
        title: "Preferensi dikembalikan ke bawaan",
        description:
          "Pengaturan aksesibilitas dikembalikan ke setelan awal RuangSetara (nama akun dipertahankan).",
      })
    } finally {
      setSavingPrefs(false)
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
        title="Pengaturan & Aksesibilitas"
        breadcrumb="Akun / Pengaturan & Preferensi Aksesibilitas"
        subtitle="Preferensi bersifat pribadi dan otomatis diterapkan di Live maupun Studio."
        activeNav="/settings"
      >
        <LoadingState
          label="Memuat profil dan preferensi akun Anda..."
          rows={4}
        />
      </AppShell>
    )
  }

  if (session.status === "unauthenticated") {
    return (
      <AppShell
        title="Pengaturan & Aksesibilitas"
        breadcrumb="Akun / Pengaturan & Preferensi Aksesibilitas"
        subtitle="Preferensi bersifat pribadi dan otomatis diterapkan di Live maupun Studio."
        activeNav="/settings"
      >
        <Alert
          tone="info"
          title="Mengalihkan ke halaman Masuk"
          description="Anda perlu masuk terlebih dahulu untuk melihat dan menyimpan preferensi akun."
          action={
            <Link
              href={buildLoginRedirectHref("/settings")}
              className="inline-flex min-h-11 items-center rounded-full bg-[#9312aa] px-4 text-xs font-semibold text-white hover:bg-[#7b0e8f]"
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
        title="Pengaturan & Aksesibilitas"
        breadcrumb="Akun / Pengaturan & Preferensi Aksesibilitas"
        subtitle="Preferensi bersifat pribadi dan otomatis diterapkan di Live maupun Studio."
        activeNav="/settings"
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

  const profileInitial =
    (prefs.displayName.trim().charAt(0) ||
      session.profile?.display_name?.trim().charAt(0) ||
      "R"
    ).toUpperCase()

  return (
    <AppShell
      title="Pengaturan & Aksesibilitas"
      breadcrumb="Akun / Pengaturan & Preferensi Aksesibilitas"
      subtitle="Preferensi bersifat pribadi dan otomatis diterapkan di Live maupun Studio."
      activeNav="/settings"
    >
      <div className="space-y-5">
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

        <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[440px_minmax(0,1fr)]">
          {/* Left Card: Profil Akun (Figma 498:1243) */}
          <form
            onSubmit={handleSaveProfile}
            noValidate
            className="flex flex-col gap-[18px] rounded-[22px] bg-white px-5 py-6 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)] sm:px-[26px]"
          >
            <h2 className="text-[17px] font-bold text-[#1e1e24]">
              Profil Akun
            </h2>

            <div className="flex items-center gap-3.5">
              <span
                aria-hidden="true"
                className="flex h-[58px] w-[58px] shrink-0 items-center justify-center rounded-full bg-[#9312aa] text-[22px] font-bold text-white"
              >
                {profileInitial}
              </span>
              <div className="min-w-0 space-y-0.5">
                <p className="truncate text-[15px] font-bold text-[#1e1e24]">
                  {prefs.displayName.trim() || "Pengguna RuangSetara"}
                </p>
                <p className="text-[12px] font-medium text-[#5c5c66]">
                  Foto profil memakai inisial akun
                </p>
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="settings-display-name"
                className="block text-[12px] font-semibold text-[#1e1e24]"
              >
                Nama lengkap
              </label>
              <input
                id="settings-display-name"
                name="displayName"
                type="text"
                required
                maxLength={80}
                value={prefs.displayName}
                onChange={(event) => {
                  setDisplayNameDraft(event.target.value)
                  if (nameError) setNameError(undefined)
                }}
                aria-invalid={nameError ? "true" : undefined}
                aria-describedby={
                  nameError ? "settings-display-name-error" : undefined
                }
                className="min-h-11 w-full rounded-[12px] bg-[#f4f1f8] px-3.5 py-2.5 text-[13px] text-[#1e1e24] placeholder:text-[#6b6b76] focus:bg-white focus:ring-2 focus:ring-[#9312aa]"
              />
              {nameError ? (
                <p
                  id="settings-display-name-error"
                  role="alert"
                  className="text-[12px] font-medium text-[#b91c1c]"
                >
                  {nameError}
                </p>
              ) : null}
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="settings-email"
                className="block text-[12px] font-semibold text-[#1e1e24]"
              >
                Email
              </label>
              <input
                id="settings-email"
                type="email"
                readOnly
                value={session.profile?.email ?? "Tidak tersedia"}
                className="min-h-11 w-full cursor-default rounded-[12px] bg-[#f4f1f8] px-3.5 py-2.5 text-[13px] text-[#4c4c57]"
              />
            </div>

            <p className="text-[11px] leading-[1.45] text-[#5c5c66]">
              Kamu tidak wajib mencantumkan status disabilitas, diagnosis, atau
              asal sekolah untuk memakai fitur.
            </p>

            <button
              type="submit"
              disabled={savingProfile}
              aria-busy={savingProfile || undefined}
              className="inline-flex min-h-11 w-full items-center justify-center rounded-full bg-[#9312aa] px-5 text-[13px] font-semibold text-white shadow-[0_2px_4px_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0e8f] disabled:opacity-60"
            >
              {savingProfile ? "Menyimpan profil..." : "Simpan profil"}
            </button>

            <div className="border-t border-[#efeaf4] pt-3">
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => void handleLogout()}
                className="inline-flex min-h-11 w-full items-center justify-center rounded-full border border-[#f2d0d0] bg-white px-4 text-[13px] font-semibold text-[#b91c1c] transition-colors hover:bg-[#fef2f2] disabled:opacity-60"
              >
                {loggingOut ? "Keluar..." : "Keluar dari akun"}
              </button>
            </div>
          </form>

          {/* Right Card: Preferensi Aksesibilitas Pribadi (Figma 498:1262) */}
          <form
            onSubmit={handleSavePreferences}
            noValidate
            className="flex flex-col gap-3 rounded-[22px] bg-white px-5 py-5 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)] sm:px-[26px]"
          >
            <h2 className="text-[17px] font-bold text-[#1e1e24]">
              Preferensi Aksesibilitas Pribadi
            </h2>

            <div className="space-y-2.5">
              <ToggleSwitchRow
                id="pref-avatar-enabled"
                title="Aktifkan Avatar BISINDO secara bawaan"
                description="Langsung tampil setiap membuka Live atau pemutar Studio."
                checked={prefs.avatarEnabled}
                onToggle={(checked) =>
                  updateAccessibilityField("avatarEnabled", checked)
                }
              />

              <ToggleSwitchRow
                id="pref-captions-enabled"
                title="Aktifkan Subtitle otomatis"
                description="Tampilkan transkrip Bahasa Indonesia waktu nyata."
                checked={prefs.captionsEnabled}
                onToggle={(checked) =>
                  updateAccessibilityField("captionsEnabled", checked)
                }
              />

              <ToggleSwitchRow
                id="pref-high-contrast"
                title="Mode kontras tinggi"
                description="Pertegas kontras teks subtitle dan tombol kontrol di perangkat ini."
                checked={highContrast}
                onToggle={(checked) => {
                  setHighContrastDraft(checked)
                  saveHighContrastPreference(checked)
                }}
              />

              <ToggleSwitchRow
                id="pref-zoom-hands"
                title="Perbesar area tangan & wajah avatar"
                description="Fokus lebih dekat pada gerak jari dan ekspresi nonmanual."
                checked={prefs.avatarSize === "large"}
                highlighted
                onToggle={(checked) =>
                  updateAccessibilityField(
                    "avatarSize",
                    checked ? "large" : "normal"
                  )
                }
              />
            </div>

            {/* Selectors Row 1 (Figma 498:1282) */}
            <div className="grid grid-cols-1 gap-4 pt-1 sm:grid-cols-2">
              <fieldset className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <legend className="text-[12px] font-semibold text-[#1e1e24]">
                    Karakter Avatar
                  </legend>
                  <Link
                    href="/avatar"
                    className="text-[11px] font-semibold text-[#6f0d82] underline-offset-2 hover:underline"
                  >
                    Pratinjau 3D
                  </Link>
                </div>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { value: "character_2", label: "Wanita" },
                      { value: "character_1", label: "Pria" },
                    ] as const
                  ).map((option) => {
                    const selected = prefs.preferredAvatar === option.value
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          updateAccessibilityField(
                            "preferredAvatar",
                            option.value
                          )
                        }
                        className={[
                          "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold transition-colors",
                          selected
                            ? "bg-[#f8dcff] text-[#6f0d82]"
                            : "bg-[#f4f1f8] text-[#5c5c66] hover:bg-[#ece6f3]",
                        ].join(" ")}
                      >
                        <span>{option.label}</span>
                        {selected ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src="/images/app/check-purple.svg"
                            alt=""
                            aria-hidden="true"
                            width={12}
                            height={12}
                            className="h-3 w-3 shrink-0"
                          />
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              </fieldset>

              <fieldset className="space-y-2">
                <legend className="text-[12px] font-semibold text-[#1e1e24]">
                  Ukuran Subtitle
                </legend>
                <div className="flex flex-wrap gap-2">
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
                          updateAccessibilityField("captionSize", option.value)
                        }
                        className={[
                          "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold transition-colors",
                          selected
                            ? "bg-[#fdfb95] text-[#4a4300]"
                            : "bg-[#f4f1f8] text-[#5c5c66] hover:bg-[#ece6f3]",
                        ].join(" ")}
                      >
                        <span>{option.label}</span>
                        {selected ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src="/images/app/check-amber.svg"
                            alt=""
                            aria-hidden="true"
                            width={12}
                            height={12}
                            className="h-3 w-3 shrink-0"
                          />
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              </fieldset>
            </div>

            {/* Selectors Row 2 (Figma 629:979) */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <fieldset className="space-y-2">
                <legend className="text-[12px] font-semibold text-[#1e1e24]">
                  Ukuran Avatar BISINDO
                </legend>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { value: "normal", label: "Normal" },
                      { value: "large", label: "Besar" },
                    ] as const
                  ).map((option) => {
                    const selected = prefs.avatarSize === option.value
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          updateAccessibilityField("avatarSize", option.value)
                        }
                        className={[
                          "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold transition-colors",
                          selected
                            ? "bg-[#f8dcff] text-[#6f0d82]"
                            : "bg-[#f4f1f8] text-[#5c5c66] hover:bg-[#ece6f3]",
                        ].join(" ")}
                      >
                        <span>{option.label}</span>
                        {selected ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src="/images/app/check-purple.svg"
                            alt=""
                            aria-hidden="true"
                            width={12}
                            height={12}
                            className="h-3 w-3 shrink-0"
                          />
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              </fieldset>

              <fieldset className="space-y-2">
                <legend className="text-[12px] font-semibold text-[#1e1e24]">
                  Suara Pembicara Saat Masuk
                </legend>
                <div className="flex flex-wrap gap-2">
                  {(
                    [
                      { value: true, label: "Aktif" },
                      { value: false, label: "Senyap" },
                    ] as const
                  ).map((option) => {
                    const selected = prefs.soundEnabled === option.value
                    return (
                      <button
                        key={String(option.value)}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          updateAccessibilityField("soundEnabled", option.value)
                        }
                        className={[
                          "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold transition-colors",
                          selected
                            ? "bg-[#fdfb95] text-[#4a4300]"
                            : "bg-[#f4f1f8] text-[#5c5c66] hover:bg-[#ece6f3]",
                        ].join(" ")}
                      >
                        <span>{option.label}</span>
                        {selected ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src="/images/app/check-amber.svg"
                            alt=""
                            aria-hidden="true"
                            width={12}
                            height={12}
                            className="h-3 w-3 shrink-0"
                          />
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              </fieldset>
            </div>

            {/* Live Subtitle Preview */}
            <div className="space-y-1.5 pt-1">
              <p className="text-[11px] font-semibold text-[#5c5c66]">
                Pratinjau subtitle
              </p>
              <div
                data-subtitle-bar="true"
                className="rounded-[14px] bg-[#26202b] px-4 py-3 text-white"
              >
                <p
                  className={
                    prefs.captionSize === "large"
                      ? "text-[16px] font-medium leading-relaxed"
                      : "text-[13px] font-medium leading-relaxed"
                  }
                >
                  Pembicara: Perubahan benda padat menjadi cair disebut mencair.
                </p>
              </div>
            </div>

            {/* Actions (Figma 498:1299) */}
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="submit"
                disabled={savingPrefs}
                aria-busy={savingPrefs || undefined}
                className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#9312aa] px-5 text-[13px] font-semibold text-white shadow-[0_2px_4px_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0e8f] disabled:opacity-60"
              >
                {savingPrefs
                  ? "Menyimpan preferensi..."
                  : "Simpan preferensi aksesibilitas"}
              </button>

              <button
                type="button"
                disabled={savingPrefs}
                onClick={() => void handleResetPreferences()}
                className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#e3dce7] bg-white px-4 text-[13px] font-semibold text-[#52525b] transition-colors hover:bg-[#f7f7fa] disabled:opacity-60"
              >
                Kembalikan bawaan
              </button>
            </div>
          </form>
        </div>
      </div>
    </AppShell>
  )
}
