"use client"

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
  const [savedNotice, setSavedNotice] = useState<string | null>(null)

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setSavedNotice(null)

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
    saveLocalPreferences(updated)
    setDraft(null)
    setSavedNotice(
      "Preferensi tersimpan di browser ini. Sinkronisasi ke akun server akan aktif setelah integrasi WBS S2-06."
    )
  }

  function handleReset() {
    saveLocalPreferences(DEFAULT_PREFERENCES)
    setDraft(null)
    setNameError(undefined)
    setSavedNotice("Preferensi dikembalikan ke pengaturan bawaan RuangSetara.")
  }

  return (
    <AppShell
      title="Pengaturan dan Aksesibilitas"
      subtitle="Atur tampilan avatar BISINDO, subtitle, dan profil pribadi Anda."
    >
      <form onSubmit={handleSubmit} noValidate className="max-w-3xl space-y-6">
        {savedNotice ? (
          <Alert tone="success" title="Pengaturan diperbarui" description={savedNotice} />
        ) : null}

        <Card padding="lg" className="space-y-4">
          <div className="space-y-1">
            <h2 className="text-base font-bold text-[#17314a]">Profil dasar</h2>
            <p className="text-xs leading-relaxed text-[#4a6075]">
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
            <h2 className="text-base font-bold text-[#17314a]">
              Preferensi tampilan Live dan Studio
            </h2>
            <p className="text-xs leading-relaxed text-[#4a6075]">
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
                className="flex items-start gap-3 rounded-xl border border-[#d5dfe8] bg-[#f8fafc] p-3.5 hover:border-[#99d8cf]"
              >
                <input
                  id={toggle.id}
                  type="checkbox"
                  checked={toggle.checked}
                  onChange={(event) => toggle.onChange(event.target.checked)}
                  className="mt-0.5 h-5 w-5 shrink-0 rounded border-[#94a3b8] accent-[#0f766e]"
                />
                <span className="space-y-0.5">
                  <span className="block text-sm font-semibold text-[#17314a]">
                    {toggle.label}
                  </span>
                  <span className="block text-xs leading-relaxed text-[#4a6075]">
                    {toggle.hint}
                  </span>
                </span>
              </label>
            ))}
          </div>

          <div className="grid gap-4 border-t border-[#e2eaf1] pt-4 sm:grid-cols-2">
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-[#17314a]">
                Ukuran area avatar
              </legend>
              <div className="grid grid-cols-2 gap-2">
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
                        "min-h-11 rounded-lg border px-3 text-sm font-semibold transition-colors",
                        selected
                          ? "border-[#0f766e] bg-[#e6f6f3] text-[#115e59]"
                          : "border-[#b6c5d3] bg-white text-[#17314a] hover:bg-[#eef3f7]",
                      ].join(" ")}
                    >
                      {option.label}
                    </button>
                  )
                })}
              </div>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-[#17314a]">
                Ukuran teks subtitle
              </legend>
              <div className="grid grid-cols-2 gap-2">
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
                        "min-h-11 rounded-lg border px-3 text-sm font-semibold transition-colors",
                        selected
                          ? "border-[#0f766e] bg-[#e6f6f3] text-[#115e59]"
                          : "border-[#b6c5d3] bg-white text-[#17314a] hover:bg-[#eef3f7]",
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
            <p className="text-xs font-semibold text-[#4a6075]">
              Pratinjau tampilan subtitle
            </p>
            <div className="rounded-xl bg-[#17314a] px-4 py-3 text-white">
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

          <div className="rounded-xl border border-[#e2eaf1] bg-[#f8fafc] p-4 space-y-1">
            <p className="text-sm font-semibold text-[#17314a]">
              Karakter avatar: Karakter utama (aktif)
            </p>
            <p className="text-xs leading-relaxed text-[#4a6075]">
              Pilihan karakter kedua akan ditampilkan setelah rig bersama dan uji keterbacaan gerakan lulus pada WBS S3-03.
            </p>
          </div>
        </Card>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" size="lg">
            Simpan preferensi
          </Button>
          <Button type="button" variant="outline" size="lg" onClick={handleReset}>
            Kembalikan bawaan
          </Button>
        </div>
      </form>
    </AppShell>
  )
}
