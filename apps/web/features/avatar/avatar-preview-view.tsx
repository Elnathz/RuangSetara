"use client"

import Link from "next/link"
import { useCallback, useState, useSyncExternalStore, type ChangeEvent } from "react"
import { AppShell } from "@/components/layout/app-shell"
import { Alert, Button, Card, StatusBadge } from "@/components/ui"
import {
  getPreferencesSnapshot,
  getServerPreferencesSnapshot,
  saveLocalPreferences,
  subscribePreferences,
  type AvatarCharacterOption,
  type VisualScaleOption,
} from "@/features/auth/accessibility-preferences"
import { AvatarPlayer } from "./avatar-player"
import {
  AVATAR_CATALOG,
  SUPPORTED_RIG_VERSION,
  validateCanonicalClip,
  type AvatarEngineState,
  type AvatarRigDiagnostics,
  type AvatarTranslationStatus,
  type CanonicalClipData,
} from "./contracts"
import {
  INVALID_RIG_SAMPLE_CLIP,
  RIG_DIAGNOSTIC_CLIP,
} from "./rig-diagnostic-clip"
import { parseGlbAnimationClip } from "./glb-clip-loader"

const DEFAULT_SUBTITLE =
  "Perubahan benda padat menjadi cair disebut mencair. Contoh ini menampilkan posisi netral avatar bersama subtitle bahasa Indonesia."

export function AvatarPreviewView() {
  const prefs = useSyncExternalStore(
    subscribePreferences,
    getPreferencesSnapshot,
    getServerPreferencesSnapshot
  )

  const [localAvatarId, setLocalAvatarId] =
    useState<AvatarCharacterOption | null>(null)
  const [avatarEnabled, setAvatarEnabled] = useState<boolean>(true)
  const [localAvatarSize, setLocalAvatarSize] =
    useState<VisualScaleOption | null>(null)
  const [localCaptionSize, setLocalCaptionSize] =
    useState<VisualScaleOption | null>(null)

  const avatarId = localAvatarId ?? prefs.preferredAvatar
  const avatarSize = localAvatarSize ?? prefs.avatarSize
  const captionSize = localCaptionSize ?? prefs.captionSize

  const [activeClip, setActiveClip] = useState<CanonicalClipData | null>(null)
  const [clipRunId, setClipRunId] = useState(0)
  const [clipPaused, setClipPaused] = useState(false)
  const [clipLoop, setClipLoop] = useState(false)
  const [clipProgress, setClipProgress] = useState({ currentMs: 0, durationMs: 0 })
  const [seekTargetMs, setSeekTargetMs] = useState<number | null>(null)
  const [seekNonce, setSeekNonce] = useState(0)

  const [translationStatus, setTranslationStatus] =
    useState<AvatarTranslationStatus>("idle")
  const [subtitleText, setSubtitleText] = useState(DEFAULT_SUBTITLE)
  const [engineState, setEngineState] = useState<AvatarEngineState>("loading")
  const [diagnostics, setDiagnostics] = useState<AvatarRigDiagnostics | null>(null)

  const [forceNoWebGL, setForceNoWebGL] = useState(false)
  const [simulateBrokenVrm, setSimulateBrokenVrm] = useState(false)
  const [clipNotice, setClipNotice] = useState<{
    tone: "info" | "success" | "warning" | "error"
    title: string
    description: string
  } | null>(null)

  const handleAvatarIdChange = (next: AvatarCharacterOption) => {
    setLocalAvatarId(next)
    setSimulateBrokenVrm(false)
    const saved = saveLocalPreferences({ ...prefs, preferredAvatar: next })
    if (!saved) {
      setClipNotice({
        tone: "warning",
        title: "Preferensi karakter hanya berlaku pada sesi ini",
        description:
          "Penyimpanan lokal browser tidak tersedia. Pilihan karakter tetap diterapkan pada pratinjau ini.",
      })
    }
  }

  const handleAvatarSizeChange = (next: VisualScaleOption) => {
    setLocalAvatarSize(next)
    const saved = saveLocalPreferences({ ...prefs, avatarSize: next })
    if (!saved) {
      setClipNotice({
        tone: "warning",
        title: "Ukuran avatar hanya berlaku pada sesi ini",
        description:
          "Penyimpanan lokal browser tidak tersedia. Ukuran avatar tetap diterapkan pada pratinjau ini.",
      })
    }
  }

  const handlePlayDiagnosticClip = () => {
    setClipNotice({
      tone: "info",
      title: "Memutar uji rig teknis (bukan isyarat BISINDO)",
      description:
        "Gerakan ini hanya untuk memeriksa ruang gerak lengan, pergelangan, jari, dan ekspresi wajah pada kedua file VRM.",
    })
    setClipPaused(false)
    setActiveClip(RIG_DIAGNOSTIC_CLIP)
    setClipRunId((id) => id + 1)
    setTranslationStatus("signing")
    setSubtitleText(
      "Uji rig teknis S1-16: memeriksa ruang gerak lengan, jari tangan kanan, kedipan, dan bukaan mulut."
    )
  }

  const handleResetNeutral = () => {
    setActiveClip(null)
    setClipPaused(false)
    setClipProgress({ currentMs: 0, durationMs: 0 })
    setTranslationStatus("idle")
    setSubtitleText(DEFAULT_SUBTITLE)
    setClipNotice(null)
  }

  const handleTestRigMismatch = () => {
    const check = validateCanonicalClip(INVALID_RIG_SAMPLE_CLIP)
    if (!check.ok) {
      setActiveClip(null)
      setClipPaused(false)
      setClipProgress({ currentMs: 0, durationMs: 0 })
      setTranslationStatus("text_only")
      setSubtitleText(
        "Perhatikan proses sublimasi. Klip dengan versi rig tidak cocok ditolak sehingga avatar kembali ke posisi netral."
      )
      setClipNotice({
        tone: "warning",
        title: "Klip ditolak karena versi rig tidak kompatibel",
        description: check.message,
      })
    }
  }

  const handleUploadClipFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return

    const lowerName = file.name.toLowerCase()
    if (lowerName.endsWith(".glb")) {
      try {
        const buffer = await file.arrayBuffer()
        const result = parseGlbAnimationClip(buffer, file.name)
        if (!result.ok) {
          setActiveClip(null)
          setTranslationStatus("text_only")
          setClipNotice({
            tone: "error",
            title: "Gagal mengekstrak animasi dari berkas GLB",
            description: result.message,
          })
          return
        }

        setClipPaused(false)
        setClipLoop(true)
        setActiveClip(result.clip)
        setClipRunId((id) => id + 1)
        setTranslationStatus("signing")
        setSubtitleText(
          `Memutar pratinjau GLB "${file.name}" (${Math.round(
            result.clip.duration_ms
          )} ms, ${result.mappedBoneCount} tulang dipetakan ke ${SUPPORTED_RIG_VERSION}).`
        )
        setClipNotice({
          tone: "success",
          title: `Klip GLB ${file.name} berhasil diekstrak`,
          description: `${result.mappedBoneCount} track tulang (${result.animationName}, ${Math.round(
            result.clip.duration_ms
          )} ms) siap diputar di kedua avatar Pria dan Wanita.`,
        })
      } catch {
        setClipNotice({
          tone: "error",
          title: "Gagal membaca berkas GLB",
          description:
            "Pastikan berkas berformat glTF Binary (.glb) yang valid dan berisi animasi tulang humanoid.",
        })
      }
      return
    }

    try {
      const text = await file.text()
      const parsed: unknown = JSON.parse(text)
      const check = validateCanonicalClip(parsed)
      if (!check.ok) {
        setActiveClip(null)
        setTranslationStatus("text_only")
        setClipNotice({
          tone: check.reason === "rig_mismatch" ? "warning" : "error",
          title:
            check.reason === "rig_mismatch"
              ? "Versi rig klip tidak cocok"
              : "Format JSON klip tidak valid",
          description: check.message,
        })
        return
      }

      setClipPaused(false)
      setClipLoop(true)
      setActiveClip(check.clip)
      setClipRunId((id) => id + 1)
      setTranslationStatus("signing")
      setSubtitleText(
        `Memutar klip JSON lokal "${check.clip.clip_id}" (${Math.round(
          check.clip.duration_ms
        )} ms, status tinjauan: ${check.clip.review_status ?? "belum dicatat"}).`
      )
      setClipNotice({
        tone: "success",
        title: `Klip ${check.clip.clip_id} siap diputar`,
        description: `Terdeteksi ${check.clip.tracks.length} track tulang pada rig ${check.clip.rig_version}.`,
      })
    } catch {
      setClipNotice({
        tone: "error",
        title: "Gagal membaca berkas klip",
        description:
          "Pilih berkas .json sesuai kontrak keyframe TDD bagian 11.2 atau berkas .glb berisi animasi humanoid.",
      })
    }
  }

  const handleClipProgress = useCallback((currentMs: number, durationMs: number) => {
    setClipProgress({ currentMs, durationMs })
  }, [])

  const handleClipComplete = useCallback(() => {
    setActiveClip(null)
    setClipPaused(false)
    setTranslationStatus("idle")
  }, [])

  const handleRetry3D = () => {
    setForceNoWebGL(false)
    setSimulateBrokenVrm(false)
  }

  const spec = AVATAR_CATALOG[avatarId]

  return (
    <AppShell
      title="Pratinjau Avatar 3D"
      subtitle="Uji keterbacaan tangan, wajah, ukuran tampilan, dan fallback subtitle pada dua kandidat VRM (WBS S1-16)."
      actions={
        <Link
          href="/settings"
          className="hidden min-h-11 items-center rounded-full border border-[#c7c7c7] bg-white px-4 text-sm font-semibold text-[#333333] hover:bg-[#fdf4ff] sm:inline-flex"
        >
          Pengaturan
        </Link>
      }
    >
      <div className="space-y-6">
        <Alert
          tone="info"
          title="Ruang uji pemutar VRM lokal (WBS S1-16)"
          description="Halaman ini memuat dua kandidat VRM 1.0 dari assets/avatars/ untuk memeriksa pose diam, framing desktop dan HP, kontrol tampilan, serta fallback tanpa WebGL. Gerakan diagnostik di sini bukan isyarat BISINDO yang telah ditinjau."
        />

        {clipNotice ? (
          <Alert
            tone={clipNotice.tone}
            title={clipNotice.title}
            description={clipNotice.description}
          />
        ) : null}

        <div className="grid gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(300px,0.75fr)] lg:items-start">
          {/* Primary focal point: 3D Avatar Player + high-contrast subtitle */}
          <div className="min-w-0 space-y-4">
            <AvatarPlayer
              avatarId={avatarId}
              onAvatarIdChange={handleAvatarIdChange}
              avatarEnabled={avatarEnabled}
              onAvatarEnabledChange={setAvatarEnabled}
              avatarSize={avatarSize}
              onAvatarSizeChange={handleAvatarSizeChange}
              captionsEnabled={true}
              captionSize={captionSize}
              subtitleText={subtitleText}
              speakerLabel="Pratinjau S1-16"
              translationStatus={translationStatus}
              activeClip={activeClip}
              clipRunId={clipRunId}
              clipPaused={clipPaused}
              clipLoop={clipLoop}
              seekTargetMs={seekTargetMs}
              seekNonce={seekNonce}
              overrideVrmUrl={
                simulateBrokenVrm ? "/avatars/tidak-tersedia-s1-16.vrm" : undefined
              }
              forceNoWebGL={forceNoWebGL}
              onRetry3D={handleRetry3D}
              onDiagnostics={setDiagnostics}
              onEngineStateChange={(state) => setEngineState(state)}
              onClipProgress={handleClipProgress}
              onClipComplete={handleClipComplete}
            />

            {/* Studio-ready timeline scrub bar when a clip is loaded */}
            {activeClip ? (
              <Card padding="md" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-[#333333]">
                      Kontrol pemutaran klip aktif
                    </p>
                    <p className="text-xs text-[#595959]">
                      {Math.round(clipProgress.currentMs)} ms /{" "}
                      {Math.round(activeClip.duration_ms)} ms
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => setClipPaused((prev) => !prev)}
                    >
                      {clipPaused ? "Lanjutkan" : "Jeda"}
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={handleResetNeutral}
                    >
                      Posisi Netral
                    </Button>
                  </div>
                </div>

                <label className="block space-y-1">
                  <span className="text-xs font-semibold text-[#595959]">
                    Geser waktu klip (uji seek pemutar)
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={activeClip.duration_ms}
                    step={20}
                    value={Math.min(activeClip.duration_ms, Math.round(clipProgress.currentMs))}
                    onChange={(event) => {
                      const nextMs = Number(event.target.value)
                      setClipProgress({
                        currentMs: nextMs,
                        durationMs: activeClip.duration_ms,
                      })
                      setSeekTargetMs(nextMs)
                      setSeekNonce((n) => n + 1)
                    }}
                    className="h-2 w-full cursor-pointer accent-[#9317a8]"
                  />
                </label>
              </Card>
            ) : null}
          </div>

          {/* Right column: Rig tests, fallback verification, and live diagnostics */}
          <div className="space-y-5">
            <Card padding="md" className="space-y-4">
              <div className="space-y-1">
                <h2 className="font-display text-xl font-semibold text-[#333333]">
                  Uji gerak dan klip (.json / .glb)
                </h2>
                <p className="text-xs leading-relaxed text-[#595959]">
                  Gunakan uji rig lokal atau muat klip keyframe JSON canonical maupun pratinjau animasi GLB pada kedua avatar.
                </p>
              </div>

              <div className="flex flex-wrap gap-2.5">
                <Button
                  type="button"
                  variant="primary"
                  size="md"
                  onClick={handlePlayDiagnosticClip}
                >
                  Putar Uji Rig Teknis
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="md"
                  onClick={handleResetNeutral}
                >
                  Kembali Netral
                </Button>
              </div>

              <label className="flex min-h-11 items-center gap-2.5 text-sm font-medium text-[#333333]">
                <input
                  type="checkbox"
                  checked={clipLoop}
                  onChange={(event) => setClipLoop(event.target.checked)}
                  className="h-5 w-5 rounded border-[#9a8ea3] accent-[#9317a8]"
                />
                <span>Ulangi klip secara terus-menerus</span>
              </label>

              <div className="space-y-2 border-t border-[#ece6ef] pt-3">
                <p className="text-xs font-semibold text-[#333333]">
                  Muat berkas klip lokal (.json atau .glb)
                </p>
                <div className="relative">
                  <input
                    id="avatar-clip-json-input"
                    type="file"
                    accept="application/json,.json,.glb,model/gltf-binary"
                    onChange={handleUploadClipFile}
                    className="peer sr-only"
                  />
                  <label
                    htmlFor="avatar-clip-json-input"
                    className="inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-xl border border-dashed border-[#b69ec2] bg-[#fdfaff] px-4 py-2.5 text-center text-sm font-semibold text-[#7b128e] hover:bg-[#f8e7ff] peer-focus-visible:outline peer-focus-visible:outline-[3px] peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#9317a8]"
                  >
                    Pilih berkas klip (.json / .glb)
                  </label>
                </div>
                <p className="text-xs text-[#595959]">
                  Mendukung JSON canonical (<code className="rounded bg-[#f4eff6] px-1">rig_version: &quot;{SUPPORTED_RIG_VERSION}&quot;</code>) serta ekstraksi animasi otomatis dari file <code className="rounded bg-[#f4eff6] px-1">.glb</code> untuk diuji pada avatar Pria dan Wanita.
                </p>
              </div>

              <div className="space-y-2 border-t border-[#ece6ef] pt-3">
                <p className="text-xs font-semibold text-[#333333]">
                  Ukuran teks subtitle
                </p>
                <div className="grid grid-cols-2 gap-2">
                  {(
                    [
                      { value: "normal", label: "Subtitle Normal" },
                      { value: "large", label: "Subtitle Besar" },
                    ] as const
                  ).map((option) => {
                    const selected = captionSize === option.value
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          setLocalCaptionSize(option.value)
                          const saved = saveLocalPreferences({
                            ...prefs,
                            captionSize: option.value,
                          })
                          if (!saved) {
                            setClipNotice({
                              tone: "warning",
                              title: "Ukuran subtitle hanya berlaku pada sesi ini",
                              description:
                                "Penyimpanan lokal browser tidak tersedia. Ukuran subtitle tetap diterapkan pada pratinjau ini.",
                            })
                          }
                        }}
                        className={[
                          "min-h-11 rounded-full border px-3 text-xs font-semibold transition-colors",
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
              </div>
            </Card>

            <Card padding="md" className="space-y-3">
              <div className="space-y-1">
                <h2 className="font-display text-xl font-semibold text-[#333333]">
                  Simulasi fallback 3D
                </h2>
                <p className="text-xs leading-relaxed text-[#595959]">
                  Pastikan subtitle bahasa Indonesia tetap utuh ketika WebGL tidak tersedia, VRM gagal dimuat, atau versi rig tidak cocok.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant={forceNoWebGL ? "secondary" : "outline"}
                  size="sm"
                  onClick={() => {
                    setSimulateBrokenVrm(false)
                    setForceNoWebGL((prev) => !prev)
                  }}
                >
                  {forceNoWebGL ? "Pulihkan WebGL" : "Simulasi Tanpa WebGL"}
                </Button>
                <Button
                  type="button"
                  variant={simulateBrokenVrm ? "secondary" : "outline"}
                  size="sm"
                  onClick={() => {
                    setForceNoWebGL(false)
                    setSimulateBrokenVrm((prev) => !prev)
                  }}
                >
                  {simulateBrokenVrm ? "Muat VRM Asli" : "Simulasi Gagal Muat VRM"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleTestRigMismatch}
                >
                  Uji Rig Tidak Cocok
                </Button>
              </div>
            </Card>

            <Card padding="md" className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="font-display text-lg font-semibold text-[#333333]">
                  Diagnostik rig browser
                </h2>
                <StatusBadge
                  tone={
                    engineState === "ready" || engineState === "playing"
                      ? "ready"
                      : engineState === "loading"
                        ? "processing"
                        : "warning"
                  }
                  label={engineState}
                />
              </div>

              <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-xs">
                <div>
                  <dt className="text-[#595959]">Berkas VRM</dt>
                  <dd className="font-semibold text-[#333333]">{spec.filename}</dd>
                </div>
                <div>
                  <dt className="text-[#595959]">Versi meta VRM</dt>
                  <dd className="font-semibold text-[#333333]">
                    {diagnostics?.vrmMetaVersion ?? "Menunggu muat"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#595959]">Slot tulang humanoid</dt>
                  <dd className="font-semibold text-[#333333]">
                    {diagnostics ? `${diagnostics.humanoidBoneCount} tulang` : "-"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#595959]">Tulang tangan & jari</dt>
                  <dd className="font-semibold text-[#333333]">
                    {diagnostics
                      ? diagnostics.hasRequiredHandBones
                        ? "Lengkap"
                        : "Tidak lengkap"
                      : "-"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#595959]">Titik kepala & tangan</dt>
                  <dd className="font-semibold text-[#333333]">
                    {diagnostics
                      ? diagnostics.signingBoundsInFrame
                        ? "Di dalam frame"
                        : "Perlu penyesuaian"
                      : "-"}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#595959]">Ekspresi terdeteksi</dt>
                  <dd className="font-semibold text-[#333333]">
                    {diagnostics
                      ? `${diagnostics.availableExpressions.length} preset`
                      : "-"}
                  </dd>
                </div>
              </dl>

              <p className="border-t border-[#ece6ef] pt-2.5 text-xs leading-relaxed text-[#595959]">
                Lisensi aset: {spec.license}.
              </p>
            </Card>
          </div>
        </div>
      </div>
    </AppShell>
  )
}
