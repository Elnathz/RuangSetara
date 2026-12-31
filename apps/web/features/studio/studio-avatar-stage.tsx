"use client"

import dynamic from "next/dynamic"
import { useCallback, useState } from "react"
import { Button } from "@/components/ui"
import type {
  AvatarCharacterOption,
  VisualScaleOption,
} from "@/features/auth/accessibility-preferences"
import {
  AVATAR_CATALOG,
  type AvatarEngineState,
} from "@/features/avatar/contracts"
import type {
  AvatarCueSequence,
  CueSequenceClipsMap,
} from "@/features/avatar/cue-sequencer"
import type { SequenceCueChangeEvent } from "@/features/avatar/vrm-engine"

const LazyAvatarCanvas = dynamic(
  () =>
    import("@/features/avatar/avatar-canvas").then((mod) => mod.AvatarCanvas),
  {
    ssr: false,
    loading: () => (
      <div className="flex h-full w-full items-center justify-center p-4 text-center">
        <p className="text-xs font-medium text-[#e6deed]">
          Menyiapkan pemutar 3D...
        </p>
      </div>
    ),
  }
)

export interface StudioAvatarStageProps {
  avatarId: AvatarCharacterOption
  avatarSize: VisualScaleOption
  enabled: boolean
  layoutVariant?: "side-panel" | "audio-stage"
  cueSequence: AvatarCueSequence | null
  cueClipsById: CueSequenceClipsMap
  externalTimeMs: number
  paused: boolean
  seekTargetMs: number | null
  seekNonce: number
  badgeLabel: string
  badgeClass: string
  helperText: string
  forceNoWebGL?: boolean
  onEngineFallbackChange?: (isFallback: boolean) => void
  onSequenceCueChange?: (event: SequenceCueChangeEvent) => void
}

export function StudioAvatarStage({
  avatarId,
  avatarSize,
  enabled,
  layoutVariant = "side-panel",
  cueSequence,
  cueClipsById,
  externalTimeMs,
  paused,
  seekTargetMs,
  seekNonce,
  badgeLabel,
  badgeClass,
  helperText,
  forceNoWebGL = false,
  onEngineFallbackChange,
  onSequenceCueChange,
}: StudioAvatarStageProps) {
  const [engineState, setEngineState] = useState<AvatarEngineState>(
    forceNoWebGL ? "fallback_no_webgl" : "loading"
  )
  const [engineError, setEngineError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [hasMounted3D, setHasMounted3D] = useState(enabled)

  if (enabled && !hasMounted3D) {
    setHasMounted3D(true)
  }

  const handleStateChange = useCallback(
    (nextState: AvatarEngineState, errorMessage?: string) => {
      setEngineState(nextState)
      setEngineError(errorMessage ?? null)
      const fallback =
        nextState === "fallback_no_webgl" ||
        nextState === "fallback_context_lost" ||
        nextState === "fallback_load_error"
      onEngineFallbackChange?.(fallback)
    },
    [onEngineFallbackChange]
  )

  const handleRetry3D = () => {
    setEngineError(null)
    setEngineState("loading")
    setReloadNonce((prev) => prev + 1)
    onEngineFallbackChange?.(false)
  }

  const isFallback =
    forceNoWebGL ||
    engineState === "fallback_no_webgl" ||
    engineState === "fallback_context_lost" ||
    engineState === "fallback_load_error"

  const spec = AVATAR_CATALOG[avatarId]
  const isAudioStage = layoutVariant === "audio-stage"
  const stageHeightClass = isAudioStage
    ? avatarSize === "large"
      ? "h-[340px] sm:h-[400px]"
      : "h-[280px] sm:h-[336px]"
    : avatarSize === "large"
      ? "h-[280px] sm:h-[340px]"
      : "h-[220px] sm:h-[260px]"

  return (
    <div
      data-testid="studio-avatar-stage"
      data-vrm-model={spec.filename}
      className={[
        "flex flex-col overflow-hidden text-white",
        isAudioStage
          ? "w-full max-w-[360px] rounded-[20px] bg-[#262130]"
          : "rounded-[16px] bg-[#262130]",
        enabled ? "" : "hidden",
      ].join(" ")}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 px-3.5 py-2">
        <span className="text-[11px] font-bold tracking-[0.02em] text-[#fdfb95]">
          AVATAR BISINDO · {spec.shortLabel}
        </span>
        <span
          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${badgeClass}`}
        >
          {badgeLabel}
        </span>
      </div>

      <div
        className={`relative w-full overflow-hidden bg-[#f4edf8] ${stageHeightClass}`}
      >
        {hasMounted3D ? (
          <LazyAvatarCanvas
            avatarId={avatarId}
            scale={avatarSize}
            hidden={!enabled || isFallback}
            clip={null}
            clipRunId={0}
            clipPaused={paused}
            clipLoop={false}
            seekTargetMs={seekTargetMs}
            seekNonce={seekNonce}
            cueSequence={cueSequence}
            cueClipsById={cueClipsById}
            externalTimeMs={externalTimeMs}
            reloadNonce={reloadNonce}
            forceNoWebGL={forceNoWebGL}
            onStateChange={handleStateChange}
            onSequenceCueChange={onSequenceCueChange}
          />
        ) : null}

        {engineState === "loading" && !isFallback ? (
          <div
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#f4edf8]/90 p-4 text-center"
          >
            <span className="h-6 w-6 animate-spin rounded-full border-2 border-[#9317a8] border-t-transparent" />
            <p className="text-xs font-semibold text-[#1e1e24]">
              Memuat {spec.label}...
            </p>
            <p className="max-w-[220px] text-[11px] text-[#52525b]">
              Subtitle di bawah tetap aktif selama model 3D disiapkan.
            </p>
          </div>
        ) : null}

        {isFallback ? (
          <div
            role="alert"
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-[#262130] p-4 text-center"
          >
            <p className="text-xs font-bold text-[#fdfb95]">
              Tampilan 3D tidak tersedia
            </p>
            <p className="max-w-[230px] text-[11px] leading-relaxed text-[#e6deed]">
              {engineError ??
                "WebGL tidak aktif atau berkas avatar gagal dimuat. Subtitle Bahasa Indonesia tetap ditampilkan."}
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={handleRetry3D}
            >
              Coba muat ulang 3D
            </Button>
          </div>
        ) : null}
      </div>

      <div className="border-t border-white/10 px-3.5 py-2.5">
        <p className="text-[11px] leading-relaxed text-[#e6deed]">
          {helperText}
        </p>
      </div>
    </div>
  )
}
