"use client"

import dynamic from "next/dynamic"
import { useCallback, useState } from "react"
import { Button, MaximizeIcon, StatusBadge } from "@/components/ui"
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
import type { LiveAvatarPresentation } from "./live-room-bridge-helpers"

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

export interface LiveAvatarStageProps {
  avatarId: AvatarCharacterOption
  avatarSize: VisualScaleOption
  enabled: boolean
  cueSequence: AvatarCueSequence | null
  cueClipsById: CueSequenceClipsMap
  serverClockOffsetMs: number
  activeRoomEpoch: number | null
  activeSpeakerEpoch: number | null
  liveSessionActive: boolean
  presentation: LiveAvatarPresentation
  forceNoWebGL?: boolean
  onSelectAvatar: (avatarId: AvatarCharacterOption) => void
  onToggleAvatarSize: () => void
  onEngineFallbackChange?: (isFallback: boolean) => void
  onSequenceCueChange?: (event: SequenceCueChangeEvent) => void
}

const TURN_TONE_CLASSES: Record<
  LiveAvatarPresentation["turnIndicator"]["tone"],
  string
> = {
  waiting: "bg-[#1b1822] text-[#e6deed]",
  processing: "bg-[#1e3a5f] text-[#dbeafe]",
  ready: "bg-[#dcfce7] text-[#15803d]",
  warning: "bg-[#4a3b14] text-[#fef3c7]",
  error: "bg-[#4c1d28] text-[#fee2e2]",
}

export function LiveAvatarStage({
  avatarId,
  avatarSize,
  enabled,
  cueSequence,
  cueClipsById,
  serverClockOffsetMs,
  activeRoomEpoch,
  activeSpeakerEpoch,
  liveSessionActive,
  presentation,
  forceNoWebGL = false,
  onSelectAvatar,
  onToggleAvatarSize,
  onEngineFallbackChange,
  onSequenceCueChange,
}: LiveAvatarStageProps) {
  const [engineState, setEngineState] = useState<AvatarEngineState>(
    forceNoWebGL ? "fallback_no_webgl" : "loading"
  )
  const [prevForceNoWebGL, setPrevForceNoWebGL] = useState(forceNoWebGL)
  const [engineError, setEngineError] = useState<string | null>(null)
  const [reloadNonce, setReloadNonce] = useState(0)
  const [hasMounted3D, setHasMounted3D] = useState(enabled)

  if (prevForceNoWebGL !== forceNoWebGL) {
    setPrevForceNoWebGL(forceNoWebGL)
    setEngineError(null)
    setEngineState(forceNoWebGL ? "fallback_no_webgl" : "loading")
  }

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

  return (
    <section
      aria-label="Panel avatar 3D BISINDO"
      data-testid="live-avatar-stage"
      data-vrm-model={spec.filename}
      className={[
        "flex min-w-0 flex-col gap-3.5 rounded-[20px] bg-[#262130] p-[18px] shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)] lg:min-h-0 lg:overflow-hidden",
        enabled ? "" : "hidden",
      ].join(" ")}
    >
      {/* Top status badge & Issue #33 turn indicator (Figma 497:1060) */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <StatusBadge
          tone={presentation.badgeTone}
          label={presentation.badgeLabel}
        />
        <span
          className={[
            "inline-flex max-w-full items-center truncate rounded-full px-2.5 py-1 text-[10px] font-semibold",
            TURN_TONE_CLASSES[presentation.turnIndicator.tone],
          ].join(" ")}
          title={presentation.turnIndicator.helper}
        >
          {presentation.turnIndicator.label}
        </span>
      </div>

      {/* Real 3D VRM Canvas stage on Figma dark canvas #1b1822 (Figma 497:1064) */}
      <div className="relative flex min-h-[240px] flex-1 flex-col overflow-hidden rounded-[16px] bg-[#1b1822] lg:min-h-0">
        {hasMounted3D ? (
          <LazyAvatarCanvas
            avatarId={avatarId}
            scale={avatarSize}
            hidden={!enabled || isFallback}
            clip={null}
            clipRunId={0}
            clipPaused={false}
            clipLoop={false}
            cueSequence={cueSequence}
            cueClipsById={cueClipsById}
            externalTimeMs={null}
            serverClockOffsetMs={serverClockOffsetMs}
            activeRoomEpoch={activeRoomEpoch}
            activeSpeakerEpoch={activeSpeakerEpoch}
            liveSessionActive={liveSessionActive}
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
            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#1b1822]/90 p-4 text-center"
          >
            <span className="h-6 w-6 animate-spin rounded-full border-2 border-[#f8dcff] border-t-transparent" />
            <p className="text-xs font-semibold text-white">
              Memuat {spec.label}...
            </p>
            <p className="max-w-[220px] text-[11px] text-[#d8d0dc]">
              Subtitle Bahasa Indonesia tetap aktif selama avatar 3D disiapkan.
            </p>
          </div>
        ) : null}

        {isFallback ? (
          <div
            role="alert"
            className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2.5 bg-[#1b1822] p-4 text-center"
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

      {/* Honest status helper line */}
      <p className="shrink-0 text-[11px] leading-relaxed text-[#d8d0dc]">
        {presentation.avatarHelperText}
      </p>

      {/* Compact footer row matching Figma 497:1074: Wanita | Pria + Perbesar */}
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Pilih karakter avatar BISINDO"
          className="inline-flex gap-1 rounded-full bg-[#1b1822] p-1"
        >
          {(
            [
              { id: "character_2" as const, label: "Wanita" },
              { id: "character_1" as const, label: "Pria" },
            ] as const
          ).map((opt) => {
            const selected = avatarId === opt.id
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={selected}
                onClick={() => onSelectAvatar(opt.id)}
                className={[
                  "min-h-11 rounded-full px-3.5 text-[11px] font-semibold transition-colors focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#fdfb95]",
                  selected
                    ? "bg-[#9312aa] text-white"
                    : "text-[#b8b0c4] hover:text-white",
                ].join(" ")}
              >
                {opt.label}
              </button>
            )
          })}
        </div>

        <button
          type="button"
          aria-pressed={avatarSize === "large"}
          onClick={onToggleAvatarSize}
          className={[
            "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold transition-colors focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#fdfb95]",
            avatarSize === "large"
              ? "bg-[#f8dcff] text-[#6f0d82]"
              : "bg-[#1b1822] text-[#f8dcff] hover:bg-[#332c40]",
          ].join(" ")}
        >
          <MaximizeIcon className="h-3.5 w-3.5" />
          <span>{avatarSize === "large" ? "Normal" : "Perbesar"}</span>
        </button>
      </div>
    </section>
  )
}
