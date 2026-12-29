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
import { VrmAvatarEngine } from "./vrm-engine"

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
  overrideUrl?: string
  reloadNonce?: number
  forceNoWebGL?: boolean
  onStateChange: (state: AvatarEngineState, errorMessage?: string) => void
  onDiagnostics?: (diagnostics: AvatarRigDiagnostics) => void
  onClipProgress?: (currentMs: number, durationMs: number) => void
  onClipComplete?: (clipId: string) => void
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
  overrideUrl,
  reloadNonce = 0,
  forceNoWebGL = false,
  onStateChange,
  onDiagnostics,
  onClipProgress,
  onClipComplete,
}: AvatarCanvasProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const engineRef = useRef<VrmAvatarEngine | null>(null)

  const callbacksRef = useRef({
    onStateChange,
    onDiagnostics,
    onClipProgress,
    onClipComplete,
  })
  useEffect(() => {
    callbacksRef.current = {
      onStateChange,
      onDiagnostics,
      onClipProgress,
      onClipComplete,
    }
  }, [onStateChange, onDiagnostics, onClipProgress, onClipComplete])

  const latestPropsRef = useRef({ avatarId, scale, hidden, overrideUrl })
  useEffect(() => {
    latestPropsRef.current = { avatarId, scale, hidden, overrideUrl }
  }, [avatarId, scale, hidden, overrideUrl])

  // Initialize WebGL renderer & engine lifecycle
  useEffect(() => {
    if (forceNoWebGL) {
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
    })

    const ready = engine.init()
    if (!ready) {
      engine.dispose()
      return
    }

    engineRef.current = engine
    engine.setScale(latestPropsRef.current.scale)
    engine.setHidden(latestPropsRef.current.hidden)
    void engine.loadAvatar(
      latestPropsRef.current.avatarId,
      latestPropsRef.current.overrideUrl
    )

    return () => {
      engineRef.current = null
      engine.dispose()
    }
  }, [forceNoWebGL, reloadNonce])

  // Reload VRM when character or overrideUrl changes on an active engine
  const initializedLoadRef = useRef(false)
  useEffect(() => {
    if (!initializedLoadRef.current) {
      initializedLoadRef.current = true
      return
    }
    const engine = engineRef.current
    if (!engine) return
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

  // Play or reset clip whenever clipRunId or clip changes
  useEffect(() => {
    const engine = engineRef.current
    if (!engine) return
    if (!clip) {
      engine.resetNeutral()
      return
    }
    engine.playClip(clip, { loop: clipLoop })
  }, [clip, clipRunId, clipLoop])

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
  return (
    <CanvasErrorBoundary
      onError={(msg) => props.onStateChange("fallback_load_error", msg)}
    >
      <AvatarCanvasInner {...props} />
    </CanvasErrorBoundary>
  )
}
