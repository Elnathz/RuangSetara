"use client"

import Link from "next/link"
import { useState, useSyncExternalStore, type FormEvent } from "react"
import { AppShell } from "@/components/layout/app-shell"
import { Alert, Button, Card, InputField } from "@/components/ui"
import {
  DEFAULT_PREFERENCES,
  getPreferencesSnapshot,
  getServerPreferencesSnapshot,
  saveLocalPreferences,
  subscribePreferences,
  type AccessibilityPreferences,
} from "@/features/auth/accessibility-preferences"

export function SettingsForm() {
  const storedPrefs = useSyncExternalStore(
    subscribePreferences,
    getPreferencesSnapshot,
    getServerPreferencesSnapshot
  )
  const [draft, setDraft] = useState<AccessibilityPreferences | null>(null)
  const prefs = draft ?? storedPrefs
  const updatePrefs = (
    updater: (prev: AccessibilityPreferences) => AccessibilityPreferences
  ) => {
    setDraft((current) => updater(current ?? storedPrefs))
  }
  const [nameError, setNameError] = useState<string | undefined>()
  const [statusNotice, setStatusNotice] = useState<{
    tone: "success" | "error"
    title: string
    description: string
  } | null>(null)

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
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
    const saved = saveLocalPreferences(updated)
    if (!saved) {
      setDraft(updated)
      setStatusNotice({
        tone: "error",
        title: "Gagal menyimpan preferensi",
        description:
          "Penyimpanan lokal browser tidak tersedia atau penuh. Perubahan Anda tetap dipertahankan di formulir ini.",
      })
      return
    }

    setDraft(null)
    setStatusNotice({
      tone: "success",
      title: "Pengaturan diperbarui",
      description:
        "Preferensi tersimpan di browser ini. Sinkronisasi ke akun server akan aktif setelah integrasi WBS S2-06.",
    })
  }

  function handleReset() {
    setStatusNotice(null)
    const saved = saveLocalPreferences(DEFAULT_PREFERENCES)
    if (!saved) {
      setStatusNotice({
        tone: "error",
        title: "Gagal mengembalikan pengaturan bawaan",
        description:
          "Penyimpanan lokal browser tidak dapat diperbarui. Nilai formulir saat ini tetap dipertahankan.",
      })
      return
    }

    setDraft(null)
    setNameError(undefined)
    setStatusNotice({
      tone: "success",
      title: "Pengaturan diperbarui",
      description: "Preferensi dikembalikan ke pengaturan bawaan RuangSetara.",
    })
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
          <Button type="submit" variant="primary" size="lg">
            Simpan Preferensi
          </Button>
          <Button type="button" variant="outline" size="lg" onClick={handleReset}>
            Kembalikan Bawaan
          </Button>
        </div>
      </form>
    </AppShell>
  )
}
