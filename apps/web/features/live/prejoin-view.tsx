"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import { useEffect, useRef, useState, useSyncExternalStore } from "react"
import {
  AccessibilityIcon,
  Alert,
  Button,
  ButtonLink,
  CalendarIcon,
  CameraOffIcon,
  Card,
  ErrorState,
  MicIcon,
  MicOffIcon,
  RefreshIcon,
  StatusBadge,
  UsersIcon,
  VideoLiveIcon,
} from "@/components/ui"
import {
  getPreferencesSnapshot,
  getServerPreferencesSnapshot,
  saveLocalPreferences,
  subscribePreferences,
} from "@/features/auth/accessibility-preferences"
import {
  resolveFixtureMeetingByCode,
  type ResolvedMeetingPreview,
} from "@/features/live/contracts"
import {
  savePrejoinSelection,
  useMediaDevices,
} from "@/features/live/use-media-devices"

export interface PrejoinViewProps {
  code: string
}

export function PrejoinView({ code }: PrejoinViewProps) {
  const router = useRouter()
  const videoRef = useRef<HTMLVideoElement>(null)
  const [meeting, setMeeting] = useState<ResolvedMeetingPreview>(() =>
    resolveFixtureMeetingByCode(code)
  )
  const [recheckNotice, setRecheckNotice] = useState<string | null>(null)
  const [prefError, setPrefError] = useState<string | null>(null)

  const prefs = useSyncExternalStore(
    subscribePreferences,
    getPreferencesSnapshot,
    getServerPreferencesSnapshot
  )

  const media = useMediaDevices()

  useEffect(() => {
    const videoEl = videoRef.current
    if (!videoEl) return
    videoEl.srcObject = media.cameraStream
  }, [media.cameraStream])

  function handlePreferenceToggle(key: "avatarEnabled" | "captionsEnabled") {
    setPrefError(null)
    const next = { ...prefs, [key]: !prefs[key] }
    const saved = saveLocalPreferences(next)
    if (!saved) {
      setPrefError(
        "Preferensi belum dapat disimpan ke penyimpanan browser. Anda tetap dapat menyesuaikannya langsung di dalam ruang pertemuan."
      )
    }
  }

  function handleJoinMeeting() {
    savePrejoinSelection({
      cameraEnabled: media.cameraEnabled,
      micEnabled: media.micEnabled,
      videoDeviceId: media.selectedCameraId,
      audioDeviceId: media.selectedMicId,
    })
    media.stopAllMedia()
    router.push(
      `/live/${encodeURIComponent(meeting.meetingId)}?code=${encodeURIComponent(meeting.code)}&role=${meeting.defaultRole}`
    )
  }

  function handleRecheckAvailability() {
    setMeeting(resolveFixtureMeetingByCode(code))
    setRecheckNotice(
      "Status pertemuan diperiksa ulang. Pada integrasi penuh (S2-06), pemeriksaan ini membaca status langsung dari server."
    )
  }

  const canEnter = meeting.availability === "active"
  const joinLabel =
    media.cameraEnabled || media.micEnabled
      ? "Gabung Pertemuan"
      : "Gabung Tanpa Kamera dan Mikrofon"

  return (
    <div className="min-h-screen bg-[#f9f7fa] text-[#333333]">
      <header className="sticky top-0 z-30 border-b border-[#e3dce7] bg-white">
        <div className="mx-auto flex min-h-18 max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-4">
            <Link
              href="/dashboard"
              className="font-display text-2xl font-semibold tracking-[-0.01em] text-[#9317a8] hover:text-[#7b128e]"
            >
              RuangSetara
            </Link>
            <span className="hidden text-xs font-semibold text-[#595959] sm:inline">
              Ruang Persiapan Pertemuan
            </span>
          </div>

          <div className="flex items-center gap-2">
            <ButtonLink href="/live" variant="ghost" size="sm">
              Kembali ke Live
            </ButtonLink>
            <ButtonLink href="/settings" variant="outline" size="sm">
              Pengaturan
            </ButtonLink>
          </div>
        </div>
      </header>

      <main
        id="konten-utama"
        className="mx-auto max-w-6xl space-y-6 px-4 py-6 sm:px-6 sm:py-8 lg:px-8"
      >
        <Alert
          tone="info"
          title="Ruang persiapan perangkat (WBS S1-19)"
          description="Uji kamera dan mikrofon memakai perangkat asli browser Anda. Verifikasi kode sesi server dan koneksi LiveKit dihubungkan pada S1-14 dan S2-06."
        />

        {meeting.availability === "invalid" ? (
          <ErrorState
            title="Kode pertemuan tidak valid"
            description={`Kode "${meeting.code}" tidak sesuai format 6 sampai 12 huruf dan angka. Periksa kembali tautan atau kode dari host pertemuan.`}
            onRetry={() => router.push("/live")}
            retryLabel="Masukkan Kode Lain"
          />
        ) : (
          <div className="grid gap-6 lg:grid-cols-12">
            {/* Left: Real browser camera preview & device selectors */}
            <section
              aria-label="Pratinjau kamera dan mikrofon"
              className="space-y-4 lg:col-span-7"
            >
              <Card padding="md" radius="large" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h1 className="font-display text-2xl font-semibold text-[#333333]">
                    {meeting.title}
                  </h1>
                  <StatusBadge
                    tone={
                      meeting.availability === "active"
                        ? "active"
                        : meeting.availability === "waiting_host"
                          ? "waiting"
                          : "error"
                    }
                    label={
                      meeting.availability === "active"
                        ? "Sesi aktif"
                        : meeting.availability === "waiting_host"
                          ? "Menunggu host"
                          : meeting.availability === "full"
                            ? "Ruang penuh"
                            : "Sesi berakhir"
                    }
                  />
                </div>

                {/* Camera viewport */}
                <div className="relative aspect-video w-full overflow-hidden rounded-2xl bg-[#26202b] text-white">
                  {media.cameraEnabled && media.cameraStream ? (
                    <video
                      ref={videoRef}
                      autoPlay
                      playsInline
                      muted
                      className="h-full w-full scale-x-[-1] object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center">
                      <span
                        aria-hidden="true"
                        className="flex h-16 w-16 items-center justify-center rounded-full bg-[#3f314a] font-display text-xl font-semibold text-white"
                      >
                        RS
                      </span>
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-white">
                          Kamera belum aktif
                        </p>
                        <p className="max-w-sm text-xs leading-relaxed text-[#e3dce7]">
                          Anda dapat menyalakan kamera sekarang untuk uji tampilan, atau tetap masuk ke sesi tanpa kamera.
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="absolute bottom-3 left-3 flex flex-wrap gap-2">
                    <span className="rounded-full bg-[#1a141f]/85 px-3 py-1 text-xs font-semibold text-white">
                      {media.micEnabled ? "Mikrofon aktif" : "Mikrofon mati"}
                    </span>
                    <span className="rounded-full bg-[#1a141f]/85 px-3 py-1 text-xs font-semibold text-white">
                      {media.cameraEnabled ? "Kamera aktif" : "Kamera mati"}
                    </span>
                  </div>
                </div>

                {/* Primary device toggle buttons */}
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    variant={media.micEnabled ? "primary" : "outline"}
                    onClick={() => void media.toggleMic()}
                    aria-pressed={media.micEnabled}
                    loading={media.permissionState === "requesting"}
                    loadingLabel="Meminta izin..."
                  >
                    {media.micEnabled ? (
                      <MicIcon className="h-4 w-4" />
                    ) : (
                      <MicOffIcon className="h-4 w-4" />
                    )}
                    <span>{media.micEnabled ? "Matikan Mikrofon" : "Uji Mikrofon"}</span>
                  </Button>

                  <Button
                    variant={media.cameraEnabled ? "primary" : "outline"}
                    onClick={() => void media.toggleCamera()}
                    aria-pressed={media.cameraEnabled}
                    loading={media.permissionState === "requesting"}
                    loadingLabel="Meminta izin..."
                  >
                    {media.cameraEnabled ? (
                      <VideoLiveIcon className="h-4 w-4" />
                    ) : (
                      <CameraOffIcon className="h-4 w-4" />
                    )}
                    <span>{media.cameraEnabled ? "Matikan Kamera" : "Uji Kamera"}</span>
                  </Button>
                </div>

                {media.permissionMessage ? (
                  <Alert
                    tone="warning"
                    title={
                      media.permissionState === "denied"
                        ? "Izin perangkat ditolak"
                        : "Perangkat media tidak tersedia"
                    }
                    description={media.permissionMessage}
                  />
                ) : null}

                {/* Device pickers */}
                <div className="grid gap-4 border-t border-[#ece6ef] pt-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label
                      htmlFor="prejoin-camera-select"
                      className="block text-xs font-semibold text-[#333333]"
                    >
                      Pilih kamera
                    </label>
                    <select
                      id="prejoin-camera-select"
                      value={media.selectedCameraId}
                      onChange={(event) => void media.changeCamera(event.target.value)}
                      disabled={media.cameras.length === 0}
                      className="min-h-11 w-full rounded-xl border border-[#d8d0dc] bg-white px-3 text-sm text-[#333333] disabled:bg-[#f4eff6] disabled:text-[#595959]"
                    >
                      {media.cameras.length === 0 ? (
                        <option value="">Belum ada kamera terdeteksi</option>
                      ) : (
                        media.cameras.map((cam) => (
                          <option key={cam.deviceId} value={cam.deviceId}>
                            {cam.label}
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor="prejoin-mic-select"
                      className="block text-xs font-semibold text-[#333333]"
                    >
                      Pilih mikrofon
                    </label>
                    <select
                      id="prejoin-mic-select"
                      value={media.selectedMicId}
                      onChange={(event) => void media.changeMic(event.target.value)}
                      disabled={media.mics.length === 0}
                      className="min-h-11 w-full rounded-xl border border-[#d8d0dc] bg-white px-3 text-sm text-[#333333] disabled:bg-[#f4eff6] disabled:text-[#595959]"
                    >
                      {media.mics.length === 0 ? (
                        <option value="">Belum ada mikrofon terdeteksi</option>
                      ) : (
                        media.mics.map((mic) => (
                          <option key={mic.deviceId} value={mic.deviceId}>
                            {mic.label}
                          </option>
                        ))
                      )}
                    </select>
                  </div>
                </div>
              </Card>
            </section>

            {/* Right: Session info, accessibility defaults & join CTA */}
            <aside aria-label="Ringkasan pertemuan dan aksesibilitas" className="space-y-4 lg:col-span-5">
              <Card padding="md" radius="large" className="space-y-4">
                <div className="space-y-2">
                  <h2 className="font-display text-xl font-semibold text-[#333333]">
                    Ringkasan sesi
                  </h2>
                  <dl className="space-y-2 text-sm text-[#595959]">
                    <div className="flex items-center justify-between gap-2">
                      <dt className="font-medium">Kode sesi</dt>
                      <dd>
                        <code className="rounded bg-[#f4eff6] px-2 py-0.5 text-xs font-semibold text-[#333333]">
                          {meeting.code}
                        </code>
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="flex items-center gap-1.5 font-medium">
                        <CalendarIcon className="h-4 w-4" />
                        <span>Jadwal</span>
                      </dt>
                      <dd className="text-right text-xs font-semibold text-[#333333]">
                        {meeting.scheduleLabel}
                      </dd>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <dt className="flex items-center gap-1.5 font-medium">
                        <UsersIcon className="h-4 w-4" />
                        <span>Kapasitas</span>
                      </dt>
                      <dd className="text-xs font-semibold text-[#333333]">
                        {meeting.participantCount}/{meeting.maxParticipants} peserta
                      </dd>
                    </div>
                  </dl>
                </div>

                {meeting.availability === "waiting_host" ? (
                  <Alert
                    tone="warning"
                    title="Pertemuan belum dimulai"
                    description="Host belum membuka ruang sesi ini. Anda dapat menunggu dan memeriksa ulang status, atau kembali ke beranda."
                  />
                ) : null}

                {meeting.availability === "full" ? (
                  <Alert
                    tone="error"
                    title="Ruang pertemuan penuh (10/10)"
                    description="Batas maksimal 10 peserta bersamaan termasuk host telah tercapai. Hubungi host atau coba lagi jika ada peserta yang keluar."
                  />
                ) : null}

                {meeting.availability === "ended" ||
                meeting.availability === "cancelled" ? (
                  <Alert
                    tone="error"
                    title="Pertemuan telah berakhir"
                    description="Tautan pertemuan yang sudah selesai atau dibatalkan tidak dapat dimasuki kembali."
                  />
                ) : null}

                {recheckNotice ? (
                  <Alert
                    tone="info"
                    title="Pemeriksaan status"
                    description={recheckNotice}
                  />
                ) : null}

                <div className="space-y-2.5 pt-1">
                  {canEnter ? (
                    <Button
                      variant="primary"
                      size="lg"
                      fullWidth
                      onClick={handleJoinMeeting}
                    >
                      {joinLabel}
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      size="lg"
                      fullWidth
                      onClick={handleRecheckAvailability}
                    >
                      <RefreshIcon className="h-4 w-4" />
                      <span>Periksa Ulang Status</span>
                    </Button>
                  )}

                  <ButtonLink href="/dashboard" variant="ghost" size="sm" fullWidth>
                    Kembali ke Beranda
                  </ButtonLink>
                </div>
              </Card>

              <Card tone="tinted" padding="md" className="space-y-3">
                <div className="flex items-center gap-2 text-sm font-semibold text-[#7b128e]">
                  <AccessibilityIcon className="h-4 w-4" />
                  <span>Preferensi pribadi saat masuk</span>
                </div>
                <p className="text-xs leading-relaxed text-[#4b2854]">
                  Pengaturan ini hanya memengaruhi layar Anda dan dapat diubah kapan saja selama sesi berlangsung.
                </p>

                <div className="space-y-2">
                  <label
                    htmlFor="prejoin-toggle-avatar"
                    className="flex min-h-11 items-center gap-3 rounded-xl border border-[#e6b9f0] bg-white px-3 py-2"
                  >
                    <input
                      id="prejoin-toggle-avatar"
                      type="checkbox"
                      checked={prefs.avatarEnabled}
                      onChange={() => handlePreferenceToggle("avatarEnabled")}
                      className="h-5 w-5 shrink-0 accent-[#9317a8]"
                    />
                    <span className="text-xs font-semibold text-[#333333]">
                      Tampilkan avatar 3D BISINDO
                    </span>
                  </label>

                  <label
                    htmlFor="prejoin-toggle-captions"
                    className="flex min-h-11 items-center gap-3 rounded-xl border border-[#e6b9f0] bg-white px-3 py-2"
                  >
                    <input
                      id="prejoin-toggle-captions"
                      type="checkbox"
                      checked={prefs.captionsEnabled}
                      onChange={() => handlePreferenceToggle("captionsEnabled")}
                      className="h-5 w-5 shrink-0 accent-[#9317a8]"
                    />
                    <span className="text-xs font-semibold text-[#333333]">
                      Tampilkan subtitle bahasa Indonesia
                    </span>
                  </label>
                </div>

                {prefError ? (
                  <Alert tone="error" title="Penyimpanan lokal terbatas" description={prefError} />
                ) : null}
              </Card>
            </aside>
          </div>
        )}
      </main>
    </div>
  )
}
