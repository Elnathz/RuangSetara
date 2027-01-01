"use client"

import dynamic from "next/dynamic"
import { useCallback, useState } from "react"
import { Alert, Button, StatusBadge } from "@/components/ui"
import type {
  AvatarCharacterOption,
  VisualScaleOption,
} from "@/features/auth/accessibility-preferences"
import {
  AVATAR_CATALOG,
  AVATAR_STATUS_META,
  resolveEffectiveAvatarStatus,
  type AvatarEngineState,
  type AvatarRigDiagnostics,
  type AvatarTranslationStatus,
  type CanonicalClipData,
} from "./contracts"
import type {
  AvatarCueSequence,
  CueSequenceClipsMap,
} from "./cue-sequencer"
import type { SequenceCueChangeEvent } from "./vrm-engine"

const LazyAvatarCanvas = dynamic(
  () => import("./avatar-canvas").then((mod) => mod.AvatarCanvas),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center p-4 text-center">
        <p className="text-xs font-medium text-[#595959]">
          Menyiapkan pemutar 3D...
        </p>
      </div>
    ),
  }
)

export interface AvatarPlayerProps {
  avatarId: AvatarCharacterOption
  onAvatarIdChange?: (next: AvatarCharacterOption) => void
  avatarEnabled: boolean
  onAvatarEnabledChange?: (enabled: boolean) => void
  avatarSize: VisualScaleOption
  onAvatarSizeChange?: (size: VisualScaleOption) => void
  captionsEnabled?: boolean
  captionSize?: VisualScaleOption
  subtitleText: string
  speakerLabel?: string
  translationStatus: AvatarTranslationStatus
  activeClip?: CanonicalClipData | null
  clipRunId?: number
  clipPaused?: boolean
  clipLoop?: boolean
  seekTargetMs?: number | null
  seekNonce?: number
  cueSequence?: AvatarCueSequence | null
  cueClipsById?: CueSequenceClipsMap
  externalTimeMs?: number | null
  transitionOverrideMs?: number | null
  serverClockOffsetMs?: number
  activeRoomEpoch?: number | null
  activeSpeakerEpoch?: number | null
  liveSessionActive?: boolean
  overrideVrmUrl?: string
  forceNoWebGL?: boolean
  onRetry3D?: () => void
  onDiagnostics?: (diagnostics: AvatarRigDiagnostics) => void
  onEngineStateChange?: (state: AvatarEngineState, error?: string) => void
  onClipProgress?: (currentMs: number, durationMs: number) => void
  onClipComplete?: (clipId: string) => void
  onSequenceCueChange?: (event: SequenceCueChangeEvent) => void
  allowCharacterSwitch?: boolean
  className?: string
}

export function AvatarPlayer({
  avatarId,
  onAvatarIdChange,
  avatarEnabled,
  onAvatarEnabledChange,
  avatarSize,
  onAvatarSizeChange,
  captionsEnabled = true,
  captionSize = "normal",
  subtitleText,
  speakerLabel,
  translationStatus,
  activeClip = null,
  clipRunId = 0,
  clipPaused = false,
  clipLoop = false,
  seekTargetMs = null,
  seekNonce = 0,
  cueSequence = null,
  cueClipsById,
  externalTimeMs = null,
  transitionOverrideMs = null,
  serverClockOffsetMs = 0,
  activeRoomEpoch = null,
  activeSpeakerEpoch = null,
  liveSessionActive = true,
  overrideVrmUrl,
  forceNoWebGL = false,
  onRetry3D,
  onDiagnostics,
  onEngineStateChange,
  onClipProgress,
  onClipComplete,
  onSequenceCueChange,
  allowCharacterSwitch = true,
  className = "",
}: AvatarPlayerProps) {
  const [engineState, setEngineState] = useState<AvatarEngineState>(
    forceNoWebGL ? "fallback_no_webgl" : "loading"
  )
  const [engineError, setEngineError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [hasMounted3D, setHasMounted3D] = useState(avatarEnabled)

  if (avatarEnabled && !hasMounted3D) {
    setHasMounted3D(true)
  }

  const [prevRecovery, setPrevRecovery] = useState({
    avatarId,
    overrideVrmUrl,
    forceNoWebGL,
    reloadNonce,
  })

  if (
    prevRecovery.avatarId !== avatarId ||
    prevRecovery.overrideVrmUrl !== overrideVrmUrl ||
    prevRecovery.forceNoWebGL !== forceNoWebGL ||
    prevRecovery.reloadNonce !== reloadNonce
  ) {
    const forceNoWebGLRecovered = prevRecovery.forceNoWebGL && !forceNoWebGL
    const sourceChanged =
      prevRecovery.avatarId !== avatarId ||
      prevRecovery.overrideVrmUrl !== overrideVrmUrl
    const retried = prevRecovery.reloadNonce !== reloadNonce
    setPrevRecovery({ avatarId, overrideVrmUrl, forceNoWebGL, reloadNonce })

    if (forceNoWebGL) {
      setEngineState("fallback_no_webgl")
      setEngineError(
        "Mode simulasi tanpa WebGL aktif. Subtitle bahasa Indonesia tetap tersedia."
      )
    } else if (
      forceNoWebGLRecovered ||
      retried ||
      (sourceChanged && engineState === "fallback_load_error")
    ) {
      setEngineState("loading")
      setEngineError(null)
    }
  }

  const handleEngineStateChange = useCallback(
    (nextState: AvatarEngineState, errorMessage?: string) => {
      setEngineState(nextState)
      setEngineError(errorMessage ?? null)
      onEngineStateChange?.(nextState, errorMessage)
    },
    [onEngineStateChange]
  )

  const handleRetry = () => {
    setEngineError(null)
    setEngineState("loading")
    setReloadNonce((count) => count + 1)
    onRetry3D?.()
  }

  const isFallback =
    engineState === "fallback_no_webgl" ||
    engineState === "fallback_context_lost" ||
    engineState === "fallback_load_error"

  const effectiveStatus = resolveEffectiveAvatarStatus({
    isFallback,
    avatarEnabled,
    translationStatus,
  })

  const statusMeta = AVATAR_STATUS_META[effectiveStatus]
  const currentSpec = AVATAR_CATALOG[avatarId]

  const stageHeightClass =
    avatarSize === "large"
      ? "h-[360px] sm:h-[440px] lg:h-[480px]"
      : "h-[280px] sm:h-[330px] lg:h-[360px]"

  return (
    <section
      aria-label="Pemutar Avatar 3D BISINDO dan Subtitle"
      className={[
        "min-w-0 overflow-hidden rounded-3xl border border-[#d8d0dc] bg-white",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {/* Header controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-[#ece6ef] bg-[#fdfaff] px-4 py-3 sm:px-5">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge tone={statusMeta.tone} label={statusMeta.label} />
          <span className="text-xs font-medium text-[#595959]">
            {currentSpec.label}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {allowCharacterSwitch && onAvatarIdChange ? (
            <div
              role="group"
              aria-label="Pilih karakter avatar"
              className="inline-flex rounded-full border border-[#d8d0dc] bg-white p-0.5"
            >
              {(["character_1", "character_2"] as const).map((optionId) => {
                const option = AVATAR_CATALOG[optionId]
                const selected = avatarId === optionId
                return (
                  <button
                    key={optionId}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => onAvatarIdChange(optionId)}
                    className={[
                      "min-h-10 rounded-full px-3 text-xs font-semibold transition-colors",
                      selected
                        ? "bg-[#f8d3ff] text-[#333333]"
                        : "text-[#595959] hover:text-[#333333]",
                    ].join(" ")}
                  >
                    {option.shortLabel}
                  </button>
                )
              })}
            </div>
          ) : null}

          {onAvatarSizeChange && avatarEnabled ? (
            <button
              type="button"
              aria-pressed={avatarSize === "large"}
              onClick={() =>
                onAvatarSizeChange(avatarSize === "large" ? "normal" : "large")
              }
              className="inline-flex min-h-11 items-center rounded-full border border-[#c7c7c7] bg-white px-3.5 text-xs font-semibold text-[#333333] hover:bg-[#fdf4ff]"
            >
              {avatarSize === "large" ? "Ukuran Normal" : "Perbesar Avatar"}
            </button>
          ) : null}

          {onAvatarEnabledChange ? (
            <button
              type="button"
              aria-pressed={!avatarEnabled}
              onClick={() => onAvatarEnabledChange(!avatarEnabled)}
              className="inline-flex min-h-11 items-center rounded-full border border-[#c7c7c7] bg-white px-3.5 text-xs font-semibold text-[#333333] hover:bg-[#fdf4ff]"
            >
              {avatarEnabled ? "Sembunyikan Avatar" : "Tampilkan Avatar"}
            </button>
          ) : null}
        </div>
      </div>

      {/* 3D Stage (kept mounted once activated to avoid WebGL churn and keep webglcontextrestored live) */}
      {hasMounted3D ? (
        <div
          className={[
            "relative w-full overflow-hidden bg-[#f4edf8] transition-[height] duration-200",
            avatarEnabled ? stageHeightClass : "hidden",
          ].join(" ")}
        >
          <LazyAvatarCanvas
            avatarId={avatarId}
            scale={avatarSize}
            hidden={!avatarEnabled || isFallback}
            clip={activeClip}
            clipRunId={clipRunId}
            clipPaused={clipPaused}
            clipLoop={clipLoop}
            seekTargetMs={seekTargetMs}
            seekNonce={seekNonce}
            cueSequence={cueSequence}
            cueClipsById={cueClipsById}
            externalTimeMs={externalTimeMs}
            transitionOverrideMs={transitionOverrideMs}
            serverClockOffsetMs={serverClockOffsetMs}
            activeRoomEpoch={activeRoomEpoch}
            activeSpeakerEpoch={activeSpeakerEpoch}
            liveSessionActive={liveSessionActive}
            overrideUrl={overrideVrmUrl}
            reloadNonce={reloadNonce}
            forceNoWebGL={forceNoWebGL}
            onStateChange={handleEngineStateChange}
            onDiagnostics={onDiagnostics}
            onClipProgress={onClipProgress}
            onClipComplete={onClipComplete}
            onSequenceCueChange={onSequenceCueChange}
          />

          {engineState === "loading" && !isFallback ? (
            <div
              role="status"
              aria-live="polite"
              className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#f4edf8]/85 p-4 text-center"
            >
              <span className="h-7 w-7 animate-spin rounded-full border-2 border-[#9317a8] border-t-transparent" />
              <p className="text-sm font-semibold text-[#333333]">
                Memuat {currentSpec.label}...
              </p>
              <p className="max-w-xs text-xs text-[#595959]">
                Subtitle bahasa Indonesia di bawah tetap dapat dibaca selama model 3D disiapkan.
              </p>
            </div>
          ) : null}

          {isFallback ? (
            <div
              role="alert"
              className="absolute inset-0 z-10 flex h-full w-full flex-col items-center justify-center gap-3 bg-[#f4edf8] p-5 text-center"
            >
              <div className="max-w-md space-y-2">
                <Alert
                  tone="warning"
                  title="Tampilan avatar 3D tidak tersedia"
                  description={
                    engineError ??
                    "Perangkat tidak mendukung tampilan 3D atau berkas avatar gagal dimuat. Anda tetap dapat mengikuti materi lewat subtitle di bawah."
                  }
                />
                <div className="flex flex-wrap justify-center gap-2 pt-1">
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleRetry}
                  >
                    Coba muat ulang 3D
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {!avatarEnabled ? (
        <div className="border-b border-[#ece6ef] bg-[#f9f7fa] px-4 py-5 text-center sm:px-6">
          <p className="text-sm font-semibold text-[#333333]">
            Avatar 3D sedang disembunyikan
          </p>
          <p className="mt-1 text-xs leading-relaxed text-[#595959]">
            Render 3D dijeda untuk menghemat daya perangkat. Subtitle bahasa Indonesia tetap aktif di bawah.
          </p>
        </div>
      ) : null}

      {avatarEnabled && (activeClip || cueSequence) && !isFallback ? (
        <div className="flex min-w-0 items-center justify-between gap-2 border-t border-[#e3dce7] bg-[#f9f7fa] px-4 py-1.5 text-xs text-[#333333] sm:px-5">
          <span className="min-w-0 flex-1 truncate font-semibold">
            {cueSequence
              ? `Urutan aktif: ${cueSequence.cues.length} cue (${cueSequence.id})`
              : `Klip aktif: ${activeClip?.label ?? activeClip?.clip_id}`}
          </span>
          <span className="shrink-0 font-mono text-[11px] text-[#595959]">
            {Math.round(
              cueSequence
                ? cueSequence.total_duration_ms
                : (activeClip?.duration_ms ?? 0)
            )}{" "}
            ms
          </span>
        </div>
      ) : null}

      {/* High-contrast subtitle bar: ALWAYS visible when captionsEnabled */}
      <div
        data-subtitle-bar="true"
        className="bg-[#26202b] px-4 py-4 text-white sm:px-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 text-xs text-[#e3dce7]">
          <span className="font-semibold">
            {speakerLabel ? `Subtitle · ${speakerLabel}` : "Subtitle Bahasa Indonesia"}
          </span>
          <span>
            {isFallback
              ? "Mode fallback teks aktif"
              : translationStatus === "disrupted"
                ? statusMeta.label
                : !avatarEnabled
                  ? "Mode teks saja"
                  : statusMeta.label}
          </span>
        </div>
        {captionsEnabled ? (
          <p
            aria-live="polite"
            className={
              captionSize === "large"
                ? "text-base font-medium leading-relaxed text-white sm:text-lg"
                : "text-sm font-medium leading-relaxed text-white sm:text-base"
            }
          >
            {subtitleText}
          </p>
        ) : (
          <p className="text-xs italic text-[#d8d0dc]">
            Subtitle sedang dimatikan pada preferensi Anda.
          </p>
        )}
      </div>
    </section>
  )
}
