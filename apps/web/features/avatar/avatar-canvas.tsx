"use client"

import { Component, useEffect, useRef, type ReactNode } from "react"
import type {
  AvatarCharacterOption,
  VisualScaleOption,
} from "@/features/auth/accessibility-preferences"
import type {
  AvatarEngineState,
  AvatarRigDiagnostics,
  CanonicalClipData,
} from "./contracts"
import type {
  AvatarCueSequence,
  CueSequenceClipsMap,
} from "./cue-sequencer"
import { VrmAvatarEngine, type SequenceCueChangeEvent } from "./vrm-engine"

export interface AvatarCanvasProps {
  avatarId: AvatarCharacterOption
  scale: VisualScaleOption
  hidden?: boolean
  clip: CanonicalClipData | null
  clipRunId: number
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
  overrideUrl?: string
  reloadNonce?: number
  forceNoWebGL?: boolean
  onStateChange: (state: AvatarEngineState, errorMessage?: string) => void
  onDiagnostics?: (diagnostics: AvatarRigDiagnostics) => void
  onClipProgress?: (currentMs: number, durationMs: number) => void
  onClipComplete?: (clipId: string) => void
  onSequenceCueChange?: (event: SequenceCueChangeEvent) => void
}

interface CanvasErrorBoundaryProps {
  onError: (message: string) => void
  children: ReactNode
}

interface CanvasErrorBoundaryState {
  hasError: boolean
}

class CanvasErrorBoundary extends Component<
  CanvasErrorBoundaryProps,
  CanvasErrorBoundaryState
> {
  state: CanvasErrorBoundaryState = { hasError: false }

  static getDerivedStateFromError(): CanvasErrorBoundaryState {
    return { hasError: true }
  }

  componentDidCatch(error: Error) {
    this.props.onError(
      error.message || "Terjadi kesalahan saat menampilkan kanvas 3D."
    )
  }

  render() {
    if (this.state.hasError) {
      return null
    }
    return this.props.children
  }
}

function AvatarCanvasInner({
  avatarId,
  scale,
  hidden = false,
  clip,
  clipRunId,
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
  overrideUrl,
  reloadNonce = 0,
  forceNoWebGL = false,
  onStateChange,
  onDiagnostics,
  onClipProgress,
  onClipComplete,
  onSequenceCueChange,
}: AvatarCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const engineRef = useRef<VrmAvatarEngine | null>(null)

  const callbacksRef = useRef({
    onStateChange,
    onDiagnostics,
    onClipProgress,
    onClipComplete,
    onSequenceCueChange,
  })
  useEffect(() => {
    callbacksRef.current = {
      onStateChange,
      onDiagnostics,
      onClipProgress,
      onClipComplete,
      onSequenceCueChange,
    }
  }, [
    onStateChange,
    onDiagnostics,
    onClipProgress,
    onClipComplete,
    onSequenceCueChange,
  ])

  const latestPropsRef = useRef({
    avatarId,
    scale,
    hidden,
    overrideUrl,
    clip,
    cueSequence,
    cueClipsById,
    externalTimeMs,
    transitionOverrideMs,
    serverClockOffsetMs,
    activeRoomEpoch,
    activeSpeakerEpoch,
    liveSessionActive,
    clipPaused,
    clipLoop,
  })
  useEffect(() => {
    latestPropsRef.current = {
      avatarId,
      scale,
      hidden,
      overrideUrl,
      clip,
      cueSequence,
      cueClipsById,
      externalTimeMs,
      transitionOverrideMs,
      serverClockOffsetMs,
      activeRoomEpoch,
      activeSpeakerEpoch,
      liveSessionActive,
      clipPaused,
      clipLoop,
    }
  }, [
    avatarId,
    scale,
    hidden,
    overrideUrl,
    clip,
    cueSequence,
    cueClipsById,
    externalTimeMs,
    transitionOverrideMs,
    serverClockOffsetMs,
    activeRoomEpoch,
    activeSpeakerEpoch,
    liveSessionActive,
    clipPaused,
    clipLoop,
  ])

  const lastLoadedRef = useRef<{
    avatarId: AvatarCharacterOption
    overrideUrl: string | undefined
  } | null>(null)

  // Initialize WebGL renderer & engine lifecycle
  useEffect(() => {
    if (forceNoWebGL) {
      lastLoadedRef.current = null
      callbacksRef.current.onStateChange(
        "fallback_no_webgl",
        "Mode simulasi tanpa WebGL aktif. Subtitle bahasa Indonesia tetap tersedia."
      )
      return
    }

    const container = containerRef.current
    if (!container) return

    const engine = new VrmAvatarEngine(container, {
      onStateChange: (state, msg) => callbacksRef.current.onStateChange(state, msg),
      onDiagnostics: (diag) => callbacksRef.current.onDiagnostics?.(diag),
      onClipProgress: (cur, dur) =>
        callbacksRef.current.onClipProgress?.(cur, dur),
      onClipComplete: (id) => callbacksRef.current.onClipComplete?.(id),
      onSequenceCueChange: (evt) =>
        callbacksRef.current.onSequenceCueChange?.(evt),
    })

    const ready = engine.init()
    if (!ready) {
      lastLoadedRef.current = null
      engine.dispose()
      return
    }

    engineRef.current = engine
    const current = latestPropsRef.current
    engine.setScale(current.scale)
    engine.setHidden(current.hidden)
    engine.setServerClockOffsetMs(current.serverClockOffsetMs)
    if (current.cueSequence) {
      engine.playSequence(current.cueSequence, current.cueClipsById ?? {}, {
        loop: current.clipLoop,
        paused: current.clipPaused,
        transitionOverrideMs: current.transitionOverrideMs,
        externalClock: current.externalTimeMs !== null,
        startOffsetMs: current.externalTimeMs ?? 0,
        liveContext: {
          roomEpoch: current.activeRoomEpoch,
          speakerEpoch: current.activeSpeakerEpoch,
          sessionActive: current.liveSessionActive,
        },
      })
    } else if (current.clip) {
      engine.playClip(current.clip, {
        loop: current.clipLoop,
        paused: current.clipPaused,
      })
    } else {
      engine.setLoop(current.clipLoop)
      engine.setPaused(current.clipPaused)
    }
    lastLoadedRef.current = {
      avatarId: current.avatarId,
      overrideUrl: current.overrideUrl,
    }
    void engine.loadAvatar(current.avatarId, current.overrideUrl)

    return () => {
      engineRef.current = null
      lastLoadedRef.current = null
      engine.dispose()
    }
  }, [forceNoWebGL, reloadNonce])

  // Reload VRM when character or overrideUrl changes on an active engine
  useEffect(() => {
    const engine = engineRef.current
    if (!engine) return
    if (
      lastLoadedRef.current &&
      lastLoadedRef.current.avatarId === avatarId &&
      lastLoadedRef.current.overrideUrl === overrideUrl
    ) {
      return
    }
    lastLoadedRef.current = { avatarId, overrideUrl }
    void engine.loadAvatar(avatarId, overrideUrl)
  }, [avatarId, overrideUrl])

  // Update camera framing when scale changes
  useEffect(() => {
    engineRef.current?.setScale(scale)
  }, [scale])

  // Pause/resume RAF loop when hidden changes
  useEffect(() => {
    engineRef.current?.setHidden(hidden)
  }, [hidden])

  // Play or reset clip/sequence whenever source or clipRunId changes
  useEffect(() => {
    const engine = engineRef.current
    if (!engine) return
    if (cueSequence) {
      engine.setServerClockOffsetMs(latestPropsRef.current.serverClockOffsetMs)
      engine.playSequence(cueSequence, cueClipsById ?? {}, {
        loop: latestPropsRef.current.clipLoop,
        paused: latestPropsRef.current.clipPaused,
        transitionOverrideMs: latestPropsRef.current.transitionOverrideMs,
        externalClock: latestPropsRef.current.externalTimeMs !== null,
        startOffsetMs: latestPropsRef.current.externalTimeMs ?? 0,
        liveContext: {
          roomEpoch: latestPropsRef.current.activeRoomEpoch,
          speakerEpoch: latestPropsRef.current.activeSpeakerEpoch,
          sessionActive: latestPropsRef.current.liveSessionActive,
        },
      })
      return
    }
    if (!clip) {
      engine.resetNeutral()
      return
    }
    engine.playClip(clip, {
      loop: latestPropsRef.current.clipLoop,
      paused: latestPropsRef.current.clipPaused,
    })
  }, [clip, cueSequence, cueClipsById, clipRunId])

  // Update transition override live without restarting sequence
  useEffect(() => {
    engineRef.current?.setSequenceTransitionOverride(transitionOverrideMs)
  }, [transitionOverrideMs])

  // Keep server clock offset in sync for Live start-deadline checks
  useEffect(() => {
    engineRef.current?.setServerClockOffsetMs(serverClockOffsetMs)
  }, [serverClockOffsetMs])

  // Cancel an active Live sequence immediately on speaker switch, room_epoch restart, or session end
  useEffect(() => {
    engineRef.current?.invalidateLiveContext({
      roomEpoch: activeRoomEpoch,
      speakerEpoch: activeSpeakerEpoch,
      sessionActive: liveSessionActive,
    })
  }, [activeRoomEpoch, activeSpeakerEpoch, liveSessionActive])

  // Sync external media clock (Studio currentTime) when provided
  useEffect(() => {
    if (externalTimeMs === null) return
    engineRef.current?.setExternalSequenceTime(externalTimeMs)
  }, [externalTimeMs])

  // Update loop mode without resetting clip playback position or pause state
  useEffect(() => {
    engineRef.current?.setLoop(clipLoop)
  }, [clipLoop])

  // Pause/resume active clip
  useEffect(() => {
    engineRef.current?.setPaused(clipPaused)
  }, [clipPaused])

  // Seek active clip when seekNonce increments
  useEffect(() => {
    if (seekTargetMs === null || seekNonce === 0) return
    engineRef.current?.seekTo(seekTargetMs)
  }, [seekTargetMs, seekNonce])

  return (
    <div
      ref={containerRef}
      data-testid="avatar-webgl-host"
      className="h-full w-full"
    />
  )
}

export function AvatarCanvas(props: AvatarCanvasProps) {
  const boundaryKey = `${props.reloadNonce ?? 0}:${props.forceNoWebGL ? 1 : 0}:${props.avatarId}:${props.overrideUrl ?? ""}`
  return (
    <CanvasErrorBoundary
      key={boundaryKey}
      onError={(msg) => props.onStateChange("fallback_load_error", msg)}
    >
      <AvatarCanvasInner {...props} />
    </CanvasErrorBoundary>
  )
}
