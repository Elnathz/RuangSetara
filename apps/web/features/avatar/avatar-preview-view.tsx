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
  buildCueSequenceFromClips,
  estimateBoundaryPoseDistanceDeg,
  type AvatarCueSequence,
  type CueSequenceClipsMap,
} from "./cue-sequencer"
import {
  INVALID_RIG_SAMPLE_CLIP,
  RIG_DIAGNOSTIC_CLIP,
} from "./rig-diagnostic-clip"
import { parseGlbAnimationClip } from "./glb-clip-loader"
import type { SequenceCueChangeEvent } from "./vrm-engine"

const DEFAULT_SUBTITLE =
  "Perubahan benda padat menjadi cair disebut mencair. Contoh ini menampilkan posisi netral avatar bersama subtitle bahasa Indonesia."

const DIAGNOSTIC_STEP_B_CLIP: CanonicalClipData = {
  clip_id: "diag_s2_12_pose_b",
  rig_version: SUPPORTED_RIG_VERSION,
  duration_ms: 1400,
  label: "Uji Rig Pose B (Teknis)",
  review_status: "diagnostic",
  tracks: [
    {
      bone: "leftUpperArm",
      t_ms: [0, 350, 1050, 1400],
      q_xyzw: [
        [0.08, 0.14, -0.58, 0.798],
        [0.14, 0.22, -0.34, 0.903],
        [0.14, 0.22, -0.34, 0.903],
        [0.08, 0.14, -0.58, 0.798],
      ],
    },
    {
      bone: "leftLowerArm",
      t_ms: [0, 350, 1050, 1400],
      q_xyzw: [
        [0.02, 0.18, -0.14, 0.973],
        [0.08, 0.42, -0.26, 0.865],
        [0.08, 0.42, -0.26, 0.865],
        [0.02, 0.18, -0.14, 0.973],
      ],
    },
    {
      bone: "rightUpperArm",
      t_ms: [0, 350, 1050, 1400],
      q_xyzw: [
        [0.05, -0.08, 0.62, 0.779],
        [0.04, -0.06, 0.56, 0.825],
        [0.04, -0.06, 0.56, 0.825],
        [0.05, -0.08, 0.62, 0.779],
      ],
    },
  ],
  expression_tracks: [],
}

const TRANSITION_TEST_OPTIONS: ReadonlyArray<{
  value: number | null
  label: string
}> = [
  { value: null, label: "Ikuti cue" },
  { value: 0, label: "0 ms" },
  { value: 120, label: "120 ms" },
  { value: 160, label: "160 ms" },
  { value: 200, label: "200 ms" },
]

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
  const [activeSequence, setActiveSequence] = useState<AvatarCueSequence | null>(
    null
  )
  const [sequenceClipsById, setSequenceClipsById] =
    useState<CueSequenceClipsMap>({})
  const [sequenceQueue, setSequenceQueue] = useState<CanonicalClipData[]>([
    RIG_DIAGNOSTIC_CLIP,
    DIAGNOSTIC_STEP_B_CLIP,
  ])
  const [transitionOverrideMs, setTransitionOverrideMs] = useState<
    number | null
  >(120)
  const [sequenceCueInfo, setSequenceCueInfo] =
    useState<SequenceCueChangeEvent | null>(null)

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
    setActiveSequence(null)
    setSequenceCueInfo(null)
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
    setActiveSequence(null)
    setSequenceCueInfo(null)
    setClipPaused(false)
    setClipProgress({ currentMs: 0, durationMs: 0 })
    setTranslationStatus("idle")
    setSubtitleText(DEFAULT_SUBTITLE)
    setClipNotice(null)
  }

  const handlePlayMultiCueSequence = () => {
    if (sequenceQueue.length === 0) return
    const clipsMap: Record<string, CanonicalClipData> = {}
    for (const item of sequenceQueue) {
      clipsMap[item.clip_id] = item
    }
    const seq = buildCueSequenceFromClips(sequenceQueue, {
      id: "uji-transisi-issue-27",
      transitionMs: 0,
    })
    setActiveClip(null)
    setSequenceClipsById(clipsMap)
    setActiveSequence(seq)
    setSequenceCueInfo(null)
    setClipPaused(false)
    setClipRunId((id) => id + 1)
    setTranslationStatus("signing")
    setSubtitleText(
      `Uji urutan multi-cue Issue #27 (${seq.cues.length} cue, total ${seq.total_duration_ms} ms): bandingkan sambungan langsung 0 / 120 / 160 / 200 ms tanpa fade netral ganda.`
    )
    setClipNotice({
      tone: "info",
      title: `Memutar urutan ${seq.cues.length} klip berurutan (Issue #27)`,
      description:
        "Ganti tombol 0 / 120 / 160 / 200 ms atau geser scrubber untuk mengamati sambungan langsung antar-klip tanpa turun ke pose netral dua kali.",
    })
  }

  const handleTestMissingSequenceClip = () => {
    const firstClip = sequenceQueue[0] ?? RIG_DIAGNOSTIC_CLIP
    const seq: AvatarCueSequence = {
      id: "uji-klip-hilang-s2-12",
      source: "preview",
      rig_version: SUPPORTED_RIG_VERSION,
      total_duration_ms: firstClip.duration_ms + 1200,
      cues: [
        {
          clip_id: firstClip.clip_id,
          start_ms: 0,
          end_ms: firstClip.duration_ms,
          duration_ms: firstClip.duration_ms,
          transition_ms: 0,
        },
        {
          clip_id: "clip_tidak_ditemukan_404",
          start_ms: firstClip.duration_ms,
          end_ms: firstClip.duration_ms + 1200,
          duration_ms: 1200,
          transition_ms: 120,
        },
      ],
    }
    setActiveClip(null)
    setSequenceClipsById({ [firstClip.clip_id]: firstClip })
    setActiveSequence(seq)
    setSequenceCueInfo(null)
    setClipPaused(false)
    setClipRunId((id) => id + 1)
    setTranslationStatus("signing")
    setSubtitleText(
      "Simulasi klip kedua hilang (404): setelah cue pertama selesai, avatar harus kembali netral secara aman sementara subtitle tetap terbaca."
    )
    setClipNotice({
      tone: "warning",
      title: "Uji fallback klip hilang pada cue ke-2",
      description:
        "Cue ke-2 merujuk clip_id yang tidak ada. Saat masuk cue ke-2, pemutar otomatis kembali ke posisi netral (text_only) tanpa error.",
    })
  }

  const handleUploadSequenceClips = async (
    event: ChangeEvent<HTMLInputElement>
  ) => {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ""
    if (files.length === 0) return

    const parsedClips: CanonicalClipData[] = []
    for (const file of files) {
      const lower = file.name.toLowerCase()
      try {
        if (lower.endsWith(".glb")) {
          const buf = await file.arrayBuffer()
          const res = parseGlbAnimationClip(buf, file.name)
          if (!res.ok) {
            setClipNotice({
              tone: "error",
              title: `Gagal memuat ${file.name} ke antrean`,
              description: res.message,
            })
            return
          }
          parsedClips.push(res.clip)
        } else {
          const text = await file.text()
          const check = validateCanonicalClip(JSON.parse(text))
          if (!check.ok) {
            setClipNotice({
              tone: check.reason === "rig_mismatch" ? "warning" : "error",
              title: `Klip ${file.name} ditolak`,
              description: check.message,
            })
            return
          }
          parsedClips.push(check.clip)
        }
      } catch {
        setClipNotice({
          tone: "error",
          title: `Gagal membaca berkas ${file.name}`,
          description: "Pastikan seluruh berkas berformat .json canonical atau .glb valid.",
        })
        return
      }
    }

    setSequenceQueue(parsedClips)
    setClipNotice({
      tone: "success",
      title: `${parsedClips.length} klip siap di antrean uji multi-cue`,
      description: `Klik Putar Urutan Multi-Cue untuk menguji sambungan antar-klip dengan opsi 0 / 120 / 160 / 200 ms.`,
    })
  }

  const handleTestRigMismatch = () => {
    const check = validateCanonicalClip(INVALID_RIG_SAMPLE_CLIP)
    if (!check.ok) {
      setActiveClip(null)
      setActiveSequence(null)
      setSequenceCueInfo(null)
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

        setActiveSequence(null)
        setSequenceCueInfo(null)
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

      setActiveSequence(null)
      setSequenceCueInfo(null)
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
    setActiveSequence(null)
    setSequenceCueInfo(null)
    setClipPaused(false)
    setTranslationStatus("idle")
  }, [])

  const handleSequenceCueChange = useCallback(
    (evt: SequenceCueChangeEvent) => {
      setSequenceCueInfo(evt)
      if (evt.mode === "neutral" && evt.reason === "missing_clip") {
        setTranslationStatus("text_only")
      } else if (evt.mode === "active") {
        setTranslationStatus("signing")
      }
    },
    []
  )

  const handleRetry3D = () => {
    setForceNoWebGL(false)
    setSimulateBrokenVrm(false)
  }

  const spec = AVATAR_CATALOG[avatarId]
  const activeTimelineDurationMs = activeSequence
    ? activeSequence.total_duration_ms
    : (activeClip?.duration_ms ?? 0)
  const boundaryPoseDeltaDeg =
    sequenceQueue.length >= 2
      ? estimateBoundaryPoseDistanceDeg(sequenceQueue[0], sequenceQueue[1])
      : 0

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
              cueSequence={activeSequence}
              cueClipsById={sequenceClipsById}
              transitionOverrideMs={transitionOverrideMs}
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
              onSequenceCueChange={handleSequenceCueChange}
            />

            {/* Studio-ready timeline scrub bar when a clip or sequence is loaded */}
            {activeClip || activeSequence ? (
              <Card padding="md" className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold text-[#333333]">
                      {activeSequence
                        ? "Kontrol urutan multi-cue aktif"
                        : "Kontrol pemutaran klip aktif"}
                    </p>
                    <p className="text-xs text-[#595959]">
                      {Math.round(clipProgress.currentMs)} ms /{" "}
                      {Math.round(activeTimelineDurationMs)} ms
                      {activeSequence && sequenceCueInfo
                        ? sequenceCueInfo.mode === "active"
                          ? ` · Cue #${(sequenceCueInfo.activeCueIndex ?? 0) + 1} (${sequenceCueInfo.activeClipId}) · transisi ${sequenceCueInfo.effectiveTransitionMs} ms`
                          : ` · Netral (${sequenceCueInfo.reason ?? "idle"})`
                        : ""}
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
                    Geser waktu (uji seek pemutar)
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={activeTimelineDurationMs}
                    step={20}
                    value={Math.min(
                      activeTimelineDurationMs,
                      Math.round(clipProgress.currentMs)
                    )}
                    onChange={(event) => {
                      const nextMs = Number(event.target.value)
                      setClipProgress({
                        currentMs: nextMs,
                        durationMs: activeTimelineDurationMs,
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

            <Card padding="md" className="space-y-4">
              <div className="space-y-1">
                <h2 className="font-display text-xl font-semibold text-[#333333]">
                  Uji Urutan Multi-Cue &amp; Transisi (Issue #27)
                </h2>
                <p className="text-xs leading-relaxed text-[#595959]">
                  Bandingkan sambungan langsung antar-klip (tanpa fade netral ganda) pada 0 / 120 / 160 / 200 ms di desktop dan HP.
                </p>
              </div>

              <div className="space-y-1.5 rounded-xl bg-[#f9f7fa] p-3 text-xs">
                <p className="font-semibold text-[#333333]">
                  Antrean saat ini ({sequenceQueue.length} klip):
                </p>
                <p className="text-[#595959]">
                  {sequenceQueue
                    .map((item) => item.label ?? item.clip_id)
                    .join(" → ")}
                </p>
                {sequenceQueue.length >= 2 ? (
                  <p className="text-[#6f0d82]">
                    Jarak rotasi batas klip 1 ke 2:{" "}
                    <strong>{boundaryPoseDeltaDeg.toFixed(1)}°</strong>
                  </p>
                ) : null}
              </div>

              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#333333]">
                  Durasi blend sambungan langsung
                </p>
                <div
                  role="group"
                  aria-label="Pilih durasi transisi multi-cue"
                  className="flex flex-wrap gap-1.5"
                >
                  {TRANSITION_TEST_OPTIONS.map((opt) => {
                    const selected = transitionOverrideMs === opt.value
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => setTransitionOverrideMs(opt.value)}
                        className={[
                          "min-h-11 cursor-pointer rounded-full border px-3 text-xs font-semibold transition-colors focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9317a8]",
                          selected
                            ? "border-[#9317a8] bg-[#f8d3ff] text-[#333333]"
                            : "border-[#c7c7c7] bg-white text-[#333333] hover:bg-[#fdf4ff]",
                        ].join(" ")}
                      >
                        {opt.label}
                      </button>
                    )
                  })}
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={handlePlayMultiCueSequence}
                >
                  Putar Urutan Multi-Cue
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleTestMissingSequenceClip}
                >
                  Uji Klip Hilang
                </Button>
              </div>

              <div className="space-y-1.5 border-t border-[#ece6ef] pt-3">
                <div className="relative">
                  <input
                    id="avatar-multi-cue-files-input"
                    type="file"
                    multiple
                    accept="application/json,.json,.glb,model/gltf-binary"
                    onChange={handleUploadSequenceClips}
                    className="peer sr-only"
                  />
                  <label
                    htmlFor="avatar-multi-cue-files-input"
                    className="inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-xl border border-dashed border-[#b69ec2] bg-[#fdfaff] px-4 py-2 text-center text-xs font-semibold text-[#7b128e] hover:bg-[#f8e7ff] peer-focus-visible:outline peer-focus-visible:outline-[3px] peer-focus-visible:outline-offset-2 peer-focus-visible:outline-[#9317a8]"
                  >
                    Pilih 2+ klip lokal (.json / .glb) untuk antrean
                  </label>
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
