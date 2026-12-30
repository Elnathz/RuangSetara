"use client"

import * as THREE from "three"
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js"
import {
  VRM,
  VRMHumanBoneName,
  VRMLoaderPlugin,
  VRMUtils,
} from "@pixiv/three-vrm"
import type {
  AvatarCharacterOption,
  VisualScaleOption,
} from "@/features/auth/accessibility-preferences"
import {
  AVATAR_CATALOG,
  SUPPORTED_RIG_VERSION,
  type AvatarEngineState,
  type AvatarRigDiagnostics,
  type CanonicalBoneTrack,
  type CanonicalClipData,
  type CanonicalExpressionTrack,
} from "./contracts"
import {
  computeServerClockOffsetMs,
  estimateServerNowMs,
  evaluateCueSequenceAt,
  getLiveSequenceCancellationReason,
  resolveLiveStartDeadlineMs,
  type AvatarCueSequence,
  type CueSequenceClipsMap,
  type LiveCancellationReason,
  type LiveContextGuard,
} from "./cue-sequencer"
import { NEUTRAL_POSE_ROTATIONS } from "./rig-diagnostic-clip"

const MAX_DPR = 1.5
const TRANSITION_MS = 120
const PROGRESS_EMIT_INTERVAL_MS = 80
const REQUIRED_HAND_BONES: VRMHumanBoneName[] = [
  VRMHumanBoneName.LeftUpperArm,
  VRMHumanBoneName.LeftLowerArm,
  VRMHumanBoneName.LeftHand,
  VRMHumanBoneName.RightUpperArm,
  VRMHumanBoneName.RightLowerArm,
  VRMHumanBoneName.RightHand,
  VRMHumanBoneName.RightIndexProximal,
  VRMHumanBoneName.RightThumbProximal,
  VRMHumanBoneName.Head,
]

const VALID_BONE_NAMES = new Set<string>(Object.values(VRMHumanBoneName))

export function isWebGLAvailable(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return false
  }
  try {
    const canvas = document.createElement("canvas")
    const gl =
      canvas.getContext("webgl2", { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext("webgl", { failIfMajorPerformanceCaveat: false })
    if (!gl) return false
    const loseExt = gl.getExtension("WEBGL_lose_context")
    loseExt?.loseContext()
    return true
  } catch {
    return false
  }
}

function sampleQuaternionTrack(
  track: CanonicalBoneTrack,
  timeMs: number,
  out: THREE.Quaternion,
  qA: THREE.Quaternion,
  qB: THREE.Quaternion
): THREE.Quaternion {
  const { t_ms: times, q_xyzw: quats } = track
  if (times.length === 1 || timeMs <= times[0]) {
    const [x, y, z, w] = quats[0]
    return out.set(x, y, z, w).normalize()
  }
  const lastIdx = times.length - 1
  if (timeMs >= times[lastIdx]) {
    const [x, y, z, w] = quats[lastIdx]
    return out.set(x, y, z, w).normalize()
  }

  // Binary search for interval [times[lo], times[lo + 1]]
  let lo = 0
  let hi = lastIdx
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (times[mid] <= timeMs) {
      lo = mid
    } else {
      hi = mid
    }
  }

  const t0 = times[lo]
  const t1 = times[lo + 1]
  const span = t1 - t0
  const alpha = span > 0 ? Math.min(1, Math.max(0, (timeMs - t0) / span)) : 0
  const [ax, ay, az, aw] = quats[lo]
  const [bx, by, bz, bw] = quats[lo + 1]
  qA.set(ax, ay, az, aw).normalize()
  qB.set(bx, by, bz, bw).normalize()
  return out.slerpQuaternions(qA, qB, alpha)
}

function sampleExpressionTrack(
  track: CanonicalExpressionTrack,
  timeMs: number
): number {
  const { t_ms: times, values } = track
  if (times.length === 1 || timeMs <= times[0]) {
    return values[0]
  }
  const lastIdx = times.length - 1
  if (timeMs >= times[lastIdx]) {
    return values[lastIdx]
  }

  let lo = 0
  let hi = lastIdx
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1
    if (times[mid] <= timeMs) {
      lo = mid
    } else {
      hi = mid
    }
  }

  const t0 = times[lo]
  const t1 = times[lo + 1]
  const span = t1 - t0
  const alpha = span > 0 ? Math.min(1, Math.max(0, (timeMs - t0) / span)) : 0
  return values[lo] + (values[lo + 1] - values[lo]) * alpha
}

export interface SequenceCueChangeEvent {
  mode: "active" | "neutral"
  activeCueIndex: number | null
  activeClipId: string | null
  reason?: string
  effectiveTransitionMs: number
}

export interface VrmEngineCallbacks {
  onStateChange: (state: AvatarEngineState, errorMessage?: string) => void
  onDiagnostics?: (diagnostics: AvatarRigDiagnostics) => void
  onClipProgress?: (currentMs: number, durationMs: number) => void
  onClipComplete?: (clipId: string) => void
  onSequenceCueChange?: (event: SequenceCueChangeEvent) => void
}

export class VrmAvatarEngine {
  private container: HTMLElement
  private callbacks: VrmEngineCallbacks
  private renderer: THREE.WebGLRenderer | null = null
  private scene: THREE.Scene
  private camera: THREE.PerspectiveCamera
  private loader: GLTFLoader
  private vrm: VRM | null = null
  private currentScale: VisualScaleOption = "normal"
  private loadSequence = 0
  private rafId: number | null = null
  private lastTimestamp = 0
  private idleClockSec = 0
  private disposed = false
  private hidden = false
  private reducedMotion = false
  private resizeObserver: ResizeObserver | null = null

  // Active clip state
  private activeClip: CanonicalClipData | null = null
  private clipTimeMs = 0
  private clipPaused = false
  private clipLoop = false
  private lastProgressEmitMs = 0
  private contextLost = false
  private readonly controlledExpressions = new Set<string>()

  // Active multi-cue sequence state (S2-12 / S2-13 / Issue #27)
  private activeSequence: AvatarCueSequence | null = null
  private sequenceClips: CueSequenceClipsMap = {}
  private sequenceTimeMs = 0
  private sequenceTransitionOverrideMs: number | null = null
  private sequenceExternalClock = false
  private sequenceStartedAtServerMs: number | null = null
  private serverClockOffsetMs = 0
  private lastSequenceSignalKey: string | null = null

  // Reusable math objects (zero per-frame allocations)
  private readonly identityQuat = new THREE.Quaternion()
  private readonly neutralQuats = new Map<string, THREE.Quaternion>()
  private readonly scratchQuatA = new THREE.Quaternion()
  private readonly scratchQuatB = new THREE.Quaternion()
  private readonly scratchQuatOut = new THREE.Quaternion()
  private readonly scratchQuatFrom = new THREE.Quaternion()
  private readonly scratchVec = new THREE.Vector3()
  private readonly xAxis = new THREE.Vector3(1, 0, 0)

  constructor(container: HTMLElement, callbacks: VrmEngineCallbacks) {
    this.container = container
    this.callbacks = callbacks
    this.scene = new THREE.Scene()
    this.camera = new THREE.PerspectiveCamera(28, 1, 0.1, 20)
    this.loader = new GLTFLoader()
    this.loader.register((parser) => new VRMLoaderPlugin(parser))

    for (const [bone, [x, y, z, w]] of Object.entries(NEUTRAL_POSE_ROTATIONS)) {
      this.neutralQuats.set(bone, new THREE.Quaternion(x, y, z, w).normalize())
    }

    if (typeof window !== "undefined" && window.matchMedia) {
      this.reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches
    }

    this.setupLighting()
  }

  private setupLighting(): void {
    const hemi = new THREE.HemisphereLight(0xffffff, 0xe8dff0, 1.25)
    hemi.position.set(0, 2, 0)
    this.scene.add(hemi)

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.35)
    keyLight.position.set(1.2, 2.0, 2.4)
    this.scene.add(keyLight)

    const fillLight = new THREE.DirectionalLight(0xf6e8ff, 0.55)
    fillLight.position.set(-1.5, 1.2, 1.6)
    this.scene.add(fillLight)
  }

  public init(): boolean {
    if (this.disposed) return false

    if (!isWebGLAvailable()) {
      this.callbacks.onStateChange(
        "fallback_no_webgl",
        "Perangkat atau browser ini tidak mendukung WebGL. Subtitle bahasa Indonesia tetap tersedia."
      )
      return false
    }

    try {
      const renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      })
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, MAX_DPR))
      renderer.outputColorSpace = THREE.SRGBColorSpace
      renderer.toneMapping = THREE.ACESFilmicToneMapping
      renderer.toneMappingExposure = 1.05
      renderer.domElement.style.display = "block"
      renderer.domElement.style.width = "100%"
      renderer.domElement.style.height = "100%"
      renderer.domElement.setAttribute("aria-hidden", "true")

      renderer.domElement.addEventListener("webglcontextlost", this.handleContextLost)
      renderer.domElement.addEventListener(
        "webglcontextrestored",
        this.handleContextRestored
      )

      this.container.replaceChildren(renderer.domElement)
      this.renderer = renderer
      this.syncViewportSize()

      if (typeof ResizeObserver !== "undefined") {
        this.resizeObserver = new ResizeObserver(() => {
          this.syncViewportSize()
          this.frameCamera()
          this.renderOnce()
        })
        this.resizeObserver.observe(this.container)
      }

      document.addEventListener("visibilitychange", this.handleVisibilityChange)
      return true
    } catch {
      this.callbacks.onStateChange(
        "fallback_no_webgl",
        "Gagal menginisialisasi konteks grafis 3D. Subtitle bahasa Indonesia tetap tersedia."
      )
      return false
    }
  }

  private handleContextLost = (event: Event): void => {
    event.preventDefault()
    this.contextLost = true
    this.stopLoop()
    this.callbacks.onStateChange(
      "fallback_context_lost",
      "Konteks WebGL terputus oleh browser. Klik Coba muat ulang 3D untuk memulihkan avatar."
    )
  }

  private handleContextRestored = (): void => {
    if (this.disposed) return
    this.contextLost = false
    this.callbacks.onStateChange(
      this.activeClip || this.activeSequence ? "playing" : "ready"
    )
    this.syncViewportSize()
    this.frameCamera()
    this.renderOnce()
    if (!this.hidden) {
      this.lastTimestamp = performance.now()
      this.startLoop()
    }
  }

  private handleVisibilityChange = (): void => {
    if (document.visibilityState === "hidden") {
      this.stopLoop()
    } else if (!this.hidden && this.vrm && !this.disposed) {
      this.lastTimestamp = performance.now()
      this.startLoop()
    }
  }

  private syncViewportSize(): void {
    if (!this.renderer) return
    const width = Math.max(1, Math.floor(this.container.clientWidth))
    const height = Math.max(1, Math.floor(this.container.clientHeight))
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }

  public setScale(scale: VisualScaleOption): void {
    this.currentScale = scale
    this.frameCamera()
    this.renderOnce()
  }

  public setHidden(hidden: boolean): void {
    this.hidden = hidden
    if (hidden) {
      this.stopLoop()
    } else if (this.vrm && !this.disposed) {
      this.syncViewportSize()
      this.frameCamera()
      this.lastTimestamp = performance.now()
      this.startLoop()
    }
  }

  public async loadAvatar(
    avatarId: AvatarCharacterOption,
    overrideUrl?: string
  ): Promise<void> {
    if (this.disposed || !this.renderer) return
    const spec = AVATAR_CATALOG[avatarId]
    const url = overrideUrl ?? spec.url

    const seq = ++this.loadSequence
    this.callbacks.onStateChange("loading")

    try {
      const gltf = await this.loader.loadAsync(url)
      if (this.disposed || seq !== this.loadSequence) {
        const candidate = gltf.userData.vrm as VRM | undefined
        if (candidate) VRMUtils.deepDispose(candidate.scene)
        return
      }

      const nextVrm = gltf.userData.vrm as VRM | undefined
      if (!nextVrm) {
        throw new Error("Berkas tidak memuat data humanoid VRM yang valid.")
      }

      VRMUtils.removeUnnecessaryVertices(gltf.scene)
      VRMUtils.combineSkeletons(gltf.scene)
      VRMUtils.rotateVRM0(nextVrm)

      // Replace previous VRM cleanly without leaking VRAM
      if (this.vrm) {
        this.scene.remove(this.vrm.scene)
        VRMUtils.deepDispose(this.vrm.scene)
        this.vrm = null
      }
      this.controlledExpressions.clear()

      // Disable frustum culling on skinned meshes so raised arms never vanish near edges
      nextVrm.scene.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          obj.frustumCulled = false
        }
      })

      this.vrm = nextVrm
      this.scene.add(nextVrm.scene)

      this.applyPoseAtCurrentState(0)
      nextVrm.update(0)
      nextVrm.scene.updateMatrixWorld(true)

      this.syncViewportSize()
      this.frameCamera()
      this.renderOnce()

      const diagnostics = this.collectDiagnostics(avatarId, nextVrm)
      this.callbacks.onDiagnostics?.(diagnostics)
      this.callbacks.onStateChange(
        this.activeClip || this.activeSequence ? "playing" : "ready"
      )

      if (!this.hidden) {
        this.lastTimestamp = performance.now()
        this.startLoop()
      }
    } catch (error) {
      if (this.disposed || seq !== this.loadSequence) return
      const message =
        error instanceof Error && error.message
          ? `Gagal memuat avatar 3D (${spec.filename}): ${error.message}`
          : `Gagal memuat avatar 3D (${spec.filename}). Subtitle bahasa Indonesia tetap tersedia.`
      this.callbacks.onStateChange("fallback_load_error", message)
    }
  }

  private frameCamera(): void {
    if (!this.vrm) return
    this.vrm.scene.updateMatrixWorld(true)

    const headNode = this.vrm.humanoid.getNormalizedBoneNode(VRMHumanBoneName.Head)
    const chestNode =
      this.vrm.humanoid.getNormalizedBoneNode(VRMHumanBoneName.UpperChest) ||
      this.vrm.humanoid.getNormalizedBoneNode(VRMHumanBoneName.Chest) ||
      this.vrm.humanoid.getNormalizedBoneNode(VRMHumanBoneName.Spine)
    const hipsNode = this.vrm.humanoid.getNormalizedBoneNode(VRMHumanBoneName.Hips)
    const leftShoulder = this.vrm.humanoid.getNormalizedBoneNode(
      VRMHumanBoneName.LeftUpperArm
    )
    const rightShoulder = this.vrm.humanoid.getNormalizedBoneNode(
      VRMHumanBoneName.RightUpperArm
    )

    const headPos = new THREE.Vector3(0, 1.55, 0)
    const chestPos = new THREE.Vector3(0, 1.22, 0)
    const hipsPos = new THREE.Vector3(0, 0.92, 0)
    const leftHandNode = this.vrm.humanoid.getNormalizedBoneNode(
      VRMHumanBoneName.LeftHand
    )
    const rightHandNode = this.vrm.humanoid.getNormalizedBoneNode(
      VRMHumanBoneName.RightHand
    )

    if (headNode) headNode.getWorldPosition(headPos)
    if (chestNode) chestNode.getWorldPosition(chestPos)
    if (hipsNode) hipsNode.getWorldPosition(hipsPos)

    let lowestHandY = hipsPos.y - 0.1
    if (leftHandNode) {
      const p = new THREE.Vector3()
      leftHandNode.getWorldPosition(p)
      lowestHandY = Math.min(lowestHandY, p.y)
    }
    if (rightHandNode) {
      const p = new THREE.Vector3()
      rightHandNode.getWorldPosition(p)
      lowestHandY = Math.min(lowestHandY, p.y)
    }

    let shoulderSpan = 0.36
    if (leftShoulder && rightShoulder) {
      const lPos = new THREE.Vector3()
      const rPos = new THREE.Vector3()
      leftShoulder.getWorldPosition(lPos)
      rightShoulder.getWorldPosition(rPos)
      shoulderSpan = Math.max(0.28, lPos.distanceTo(rPos))
    }

    // Framing keeps crown of head + signing space + both hands inside frame on desktop & 390px mobile
    const topY =
      this.currentScale === "large" ? headPos.y + 0.19 : headPos.y + 0.24
    const bottomY =
      this.currentScale === "large"
        ? Math.min(lowestHandY - 0.05, chestPos.y - 0.24)
        : Math.min(lowestHandY - 0.08, hipsPos.y - 0.1)

    const centerY = (topY + bottomY) * 0.5
    const verticalSpan = Math.max(0.62, topY - bottomY)
    const horizontalSpan =
      this.currentScale === "large" ? shoulderSpan * 2.05 : shoulderSpan * 2.45

    const vFovRad = THREE.MathUtils.degToRad(this.camera.fov)
    const tanHalfV = Math.tan(vFovRad / 2)
    const tanHalfH = tanHalfV * Math.max(0.4, this.camera.aspect)

    const distForHeight = verticalSpan / (2 * tanHalfV)
    const distForWidth = horizontalSpan / (2 * tanHalfH)
    const distance = Math.max(distForHeight, distForWidth) * 1.04

    // VRM 1.0 faces +Z after rotateVRM0
    this.camera.position.set(0, centerY + 0.02, distance)
    this.camera.lookAt(0, centerY, 0)
    this.camera.updateMatrixWorld(true)
  }

  private collectDiagnostics(
    avatarId: AvatarCharacterOption,
    vrm: VRM
  ): AvatarRigDiagnostics {
    let boneCount = 0
    for (const boneName of Object.values(VRMHumanBoneName)) {
      if (vrm.humanoid.getNormalizedBoneNode(boneName)) {
        boneCount += 1
      }
    }

    const hasRequiredHandBones = REQUIRED_HAND_BONES.every(
      (boneName) => vrm.humanoid.getNormalizedBoneNode(boneName) !== null
    )

    const availableExpressions = vrm.expressionManager
      ? vrm.expressionManager.expressions.map((expr) => expr.expressionName)
      : []

    return {
      avatarId,
      vrmMetaVersion: String(vrm.meta.metaVersion ?? "1"),
      humanoidBoneCount: boneCount,
      availableExpressions,
      hasRequiredHandBones,
      signingBoundsInFrame: this.areKeyPointsInFrame(vrm),
    }
  }

  public areKeyPointsInFrame(vrm: VRM | null = this.vrm): boolean {
    if (!vrm) return false
    vrm.scene.updateMatrixWorld(true)
    this.camera.updateMatrixWorld(true)

    const checkBones: VRMHumanBoneName[] = [
      VRMHumanBoneName.Head,
      VRMHumanBoneName.LeftUpperArm,
      VRMHumanBoneName.RightUpperArm,
      VRMHumanBoneName.LeftHand,
      VRMHumanBoneName.RightHand,
    ]

    for (const boneName of checkBones) {
      const node = vrm.humanoid.getNormalizedBoneNode(boneName)
      if (!node) continue
      node.getWorldPosition(this.scratchVec)
      this.scratchVec.project(this.camera)
      if (
        Math.abs(this.scratchVec.x) > 0.98 ||
        Math.abs(this.scratchVec.y) > 0.98 ||
        this.scratchVec.z < -1 ||
        this.scratchVec.z > 1
      ) {
        return false
      }
    }
    return true
  }

  public playClip(
    clip: CanonicalClipData,
    options?: { startOffsetMs?: number; loop?: boolean; paused?: boolean }
  ): void {
    if (clip.rig_version !== SUPPORTED_RIG_VERSION) {
      this.resetNeutral()
      return
    }
    this.activeSequence = null
    this.sequenceClips = {}
    this.sequenceTimeMs = 0
    this.sequenceExternalClock = false
    this.sequenceStartedAtServerMs = null
    this.lastSequenceSignalKey = null

    this.activeClip = clip
    this.clipTimeMs = Math.min(
      clip.duration_ms,
      Math.max(0, options?.startOffsetMs ?? 0)
    )
    this.clipPaused = options?.paused ?? false
    this.clipLoop = options?.loop ?? false
    this.lastProgressEmitMs = 0
    if (this.vrm) {
      this.callbacks.onStateChange("playing")
      this.applyPoseAtCurrentState(0)
      this.vrm.update(0)
      this.renderOnce()
    }
    this.callbacks.onClipProgress?.(this.clipTimeMs, clip.duration_ms)
  }

  public setServerClockOffsetMs(offsetMs: number): void {
    this.serverClockOffsetMs = Number.isFinite(offsetMs) ? offsetMs : 0
  }

  public syncServerClock(
    serverNowIso: string | null | undefined,
    clientNowMs = Date.now()
  ): number | null {
    const offset = computeServerClockOffsetMs(serverNowIso, clientNowMs)
    if (offset !== null) {
      this.serverClockOffsetMs = offset
    }
    return offset
  }

  private getEstimatedServerNowMs(): number {
    return estimateServerNowMs(this.serverClockOffsetMs)
  }

  public cancelActiveLiveSequence(
    reason: LiveCancellationReason = "speaker_changed"
  ): boolean {
    if (!this.activeSequence || this.activeSequence.source !== "live") {
      return false
    }
    this.resetNeutral()
    this.callbacks.onSequenceCueChange?.({
      mode: "neutral",
      activeCueIndex: null,
      activeClipId: null,
      reason,
      effectiveTransitionMs: 0,
    })
    return true
  }

  public invalidateLiveContext(context: LiveContextGuard): boolean {
    if (!this.activeSequence || this.activeSequence.source !== "live") {
      return false
    }
    const reason = getLiveSequenceCancellationReason(
      this.activeSequence,
      context
    )
    if (!reason) return false
    return this.cancelActiveLiveSequence(reason)
  }

  public playSequence(
    sequence: AvatarCueSequence,
    clipsById: CueSequenceClipsMap,
    options?: {
      startOffsetMs?: number
      loop?: boolean
      paused?: boolean
      transitionOverrideMs?: number | null
      externalClock?: boolean
      /** Estimasi waktu server saat slot pemutaran tersedia (untuk cek tenggat mulai Live). */
      serverNowMs?: number
      liveContext?: LiveContextGuard
    }
  ): void {
    if (sequence.rig_version !== SUPPORTED_RIG_VERSION) {
      this.resetNeutral()
      this.callbacks.onSequenceCueChange?.({
        mode: "neutral",
        activeCueIndex: null,
        activeClipId: null,
        reason: "rig_mismatch",
        effectiveTransitionMs: 0,
      })
      return
    }

    let startedAtServerMs: number | null = null
    if (sequence.source === "live") {
      const cancelReason = getLiveSequenceCancellationReason(
        sequence,
        options?.liveContext
      )
      if (cancelReason) {
        this.resetNeutral()
        this.callbacks.onSequenceCueChange?.({
          mode: "neutral",
          activeCueIndex: null,
          activeClipId: null,
          reason: cancelReason,
          effectiveTransitionMs: 0,
        })
        return
      }

      const slotServerNowMs =
        options?.serverNowMs !== undefined && Number.isFinite(options.serverNowMs)
          ? options.serverNowMs
          : this.getEstimatedServerNowMs()
      const startDeadlineMs = resolveLiveStartDeadlineMs(sequence)
      if (startDeadlineMs !== null && slotServerNowMs >= startDeadlineMs) {
        this.resetNeutral()
        this.callbacks.onSequenceCueChange?.({
          mode: "neutral",
          activeCueIndex: null,
          activeClipId: null,
          reason: "expired",
          effectiveTransitionMs: 0,
        })
        return
      }
      startedAtServerMs = slotServerNowMs
    }

    this.activeClip = null
    this.clipTimeMs = 0
    this.activeSequence = sequence
    this.sequenceClips = clipsById
    this.sequenceTimeMs = Math.min(
      sequence.total_duration_ms,
      Math.max(0, options?.startOffsetMs ?? 0)
    )
    this.clipPaused = options?.paused ?? false
    this.clipLoop = options?.loop ?? false
    this.sequenceTransitionOverrideMs = options?.transitionOverrideMs ?? null
    this.sequenceExternalClock = options?.externalClock ?? false
    this.sequenceStartedAtServerMs = startedAtServerMs
    this.lastSequenceSignalKey = null
    this.lastProgressEmitMs = 0

    if (this.vrm) {
      this.callbacks.onStateChange(sequence.cues.length > 0 ? "playing" : "ready")
      this.applyPoseAtCurrentState(0)
      this.vrm.update(0)
      this.renderOnce()
    }
    this.callbacks.onClipProgress?.(
      this.sequenceTimeMs,
      sequence.total_duration_ms
    )
  }

  public setSequenceTransitionOverride(overrideMs: number | null): void {
    this.sequenceTransitionOverrideMs = overrideMs
    if (this.activeSequence && this.vrm) {
      this.applyPoseAtCurrentState(0)
      this.vrm.update(0)
      this.renderOnce()
    }
  }

  public setExternalSequenceTime(timeMs: number): void {
    if (!this.activeSequence) return
    this.sequenceExternalClock = true
    this.sequenceTimeMs = Math.min(
      this.activeSequence.total_duration_ms,
      Math.max(0, timeMs)
    )
    if (this.vrm) {
      this.applyPoseAtCurrentState(0)
      this.vrm.update(0)
      this.renderOnce()
    }
    this.callbacks.onClipProgress?.(
      this.sequenceTimeMs,
      this.activeSequence.total_duration_ms
    )
  }

  public seekTo(timeMs: number): void {
    if (this.activeSequence) {
      this.sequenceTimeMs = Math.min(
        this.activeSequence.total_duration_ms,
        Math.max(0, timeMs)
      )
      if (this.vrm) {
        this.applyPoseAtCurrentState(0)
        this.vrm.update(0)
        this.renderOnce()
      }
      this.lastProgressEmitMs =
        typeof performance !== "undefined" ? performance.now() : 0
      this.callbacks.onClipProgress?.(
        this.sequenceTimeMs,
        this.activeSequence.total_duration_ms
      )
      return
    }
    if (!this.activeClip) return
    this.clipTimeMs = Math.min(this.activeClip.duration_ms, Math.max(0, timeMs))
    if (this.vrm) {
      this.applyPoseAtCurrentState(0)
      this.vrm.update(0)
      this.renderOnce()
    }
    this.lastProgressEmitMs =
      typeof performance !== "undefined" ? performance.now() : 0
    this.callbacks.onClipProgress?.(this.clipTimeMs, this.activeClip.duration_ms)
  }

  public setPaused(paused: boolean): void {
    this.clipPaused = paused
  }

  public setLoop(loop: boolean): void {
    this.clipLoop = loop
  }

  public resetNeutral(): void {
    this.activeClip = null
    this.clipTimeMs = 0
    this.activeSequence = null
    this.sequenceClips = {}
    this.sequenceTimeMs = 0
    this.sequenceExternalClock = false
    this.sequenceStartedAtServerMs = null
    this.lastSequenceSignalKey = null
    this.clipPaused = false
    this.clipLoop = false
    if (this.vrm) {
      this.applyNeutralPose(this.idleClockSec)
      this.vrm.update(0)
      this.renderOnce()
      this.callbacks.onStateChange("ready")
    }
  }

  private resetNonBlinkExpressions(): void {
    const manager = this.vrm?.expressionManager
    if (!manager) return

    const toZero = new Set<string>(["aa"])
    for (const name of this.controlledExpressions) {
      if (name !== "blink") {
        toZero.add(name)
      }
    }
    if (Array.isArray(manager.expressions)) {
      for (const expr of manager.expressions) {
        if (expr?.expressionName && expr.expressionName !== "blink") {
          toZero.add(expr.expressionName)
        }
      }
    }

    for (const name of toZero) {
      manager.setValue(name, 0)
    }

    if (!this.activeClip) {
      this.controlledExpressions.clear()
    } else {
      const nextNames = new Set(
        (this.activeClip.expression_tracks ?? []).map((t) => t.expression)
      )
      for (const name of Array.from(this.controlledExpressions)) {
        if (!nextNames.has(name)) {
          this.controlledExpressions.delete(name)
        }
      }
    }
  }

  private applyNeutralPose(idleSec: number): void {
    if (!this.vrm) return
    const humanoid = this.vrm.humanoid

    // Reset all normalized bones cleanly to identity first so no residual clip rotations remain
    for (const boneName of Object.values(VRMHumanBoneName)) {
      const node = humanoid.getNormalizedBoneNode(boneName)
      if (!node) continue
      const rest = this.neutralQuats.get(boneName)
      if (rest) {
        node.quaternion.copy(rest)
      } else {
        node.quaternion.copy(this.identityQuat)
      }
    }

    // Zero all non-blink expressions controlled by previous clips so facial state never leaks
    this.resetNonBlinkExpressions()

    // Subtle idle breathing & periodic blink unless prefers-reduced-motion
    if (!this.reducedMotion) {
      const chest = humanoid.getNormalizedBoneNode(VRMHumanBoneName.Chest)
      if (chest) {
        const breathAngle = Math.sin(idleSec * 1.7) * 0.014
        this.scratchQuatA.setFromAxisAngle(this.xAxis, breathAngle)
        chest.quaternion.multiply(this.scratchQuatA)
      }
      if (this.vrm.expressionManager) {
        const blinkCycle = idleSec % 4.4
        const blinkWeight =
          blinkCycle > 4.15 && blinkCycle < 4.32
            ? Math.sin(((blinkCycle - 4.15) / 0.17) * Math.PI) * 0.9
            : 0
        this.vrm.expressionManager.setValue("blink", blinkWeight)
      }
    } else if (this.vrm.expressionManager) {
      this.vrm.expressionManager.setValue("blink", 0)
    }
  }

  private applySequencePose(): void {
    if (!this.vrm || !this.activeSequence) return

    const evalRes = evaluateCueSequenceAt(
      this.activeSequence,
      this.sequenceTimeMs,
      this.sequenceClips,
      {
        transitionOverrideMs: this.sequenceTransitionOverrideMs,
        neutralFadeMs: TRANSITION_MS,
        startedAtServerMs:
          this.activeSequence.source === "live"
            ? this.sequenceStartedAtServerMs
            : undefined,
      }
    )

    const signalKey =
      evalRes.mode === "active"
        ? `active:${evalRes.activeCueIndex}:${evalRes.activeClipId}:${evalRes.effectiveTransitionMs}`
        : `neutral:${evalRes.reason}`
    if (signalKey !== this.lastSequenceSignalKey) {
      this.lastSequenceSignalKey = signalKey
      this.callbacks.onSequenceCueChange?.(
        evalRes.mode === "active"
          ? {
              mode: "active",
              activeCueIndex: evalRes.activeCueIndex,
              activeClipId: evalRes.activeClipId,
              effectiveTransitionMs: evalRes.effectiveTransitionMs,
            }
          : {
              mode: "neutral",
              activeCueIndex: null,
              activeClipId: null,
              reason: evalRes.reason,
              effectiveTransitionMs: 0,
            }
      )
    }

    if (evalRes.mode === "neutral") {
      return
    }

    const { clip, localTimeMs, blend } = evalRes

    if (blend.kind === "direct_join") {
      const fromTrackMap = new Map<string, CanonicalBoneTrack>()
      for (const t of blend.fromClip.tracks) {
        fromTrackMap.set(t.bone, t)
      }
      const toTrackMap = new Map<string, CanonicalBoneTrack>()
      for (const t of clip.tracks) {
        toTrackMap.set(t.bone, t)
      }
      const allBones = new Set<string>([
        ...fromTrackMap.keys(),
        ...toTrackMap.keys(),
      ])

      for (const bone of allBones) {
        if (!VALID_BONE_NAMES.has(bone)) continue
        const node = this.vrm.humanoid.getNormalizedBoneNode(
          bone as VRMHumanBoneName
        )
        if (!node) continue

        const baseNeutral = this.neutralQuats.get(bone) ?? this.identityQuat
        const fromTrack = fromTrackMap.get(bone)
        const toTrack = toTrackMap.get(bone)

        const fromQ = fromTrack
          ? sampleQuaternionTrack(
              fromTrack,
              blend.fromTimeMs,
              this.scratchQuatFrom,
              this.scratchQuatA,
              this.scratchQuatB
            )
          : this.scratchQuatFrom.copy(baseNeutral)

        const toQ = toTrack
          ? sampleQuaternionTrack(
              toTrack,
              localTimeMs,
              this.scratchQuatOut,
              this.scratchQuatA,
              this.scratchQuatB
            )
          : this.scratchQuatOut.copy(baseNeutral)

        node.quaternion.slerpQuaternions(fromQ, toQ, blend.alpha)
      }

      if (this.vrm.expressionManager) {
        const fromExprMap = new Map<string, CanonicalExpressionTrack>()
        for (const t of blend.fromClip.expression_tracks ?? []) {
          fromExprMap.set(t.expression, t)
        }
        const toExprMap = new Map<string, CanonicalExpressionTrack>()
        for (const t of clip.expression_tracks ?? []) {
          toExprMap.set(t.expression, t)
        }
        const allExprs = new Set<string>([
          ...fromExprMap.keys(),
          ...toExprMap.keys(),
        ])
        for (const exprName of allExprs) {
          this.controlledExpressions.add(exprName)
          const fromVal = fromExprMap.has(exprName)
            ? sampleExpressionTrack(fromExprMap.get(exprName)!, blend.fromTimeMs)
            : 0
          const toVal = toExprMap.has(exprName)
            ? sampleExpressionTrack(toExprMap.get(exprName)!, localTimeMs)
            : 0
          this.vrm.expressionManager.setValue(
            exprName,
            fromVal + (toVal - fromVal) * blend.alpha
          )
        }
      }
      return
    }

    const weight = blend.kind === "neutral_fade" ? blend.weight : 1
    for (const track of clip.tracks) {
      if (!VALID_BONE_NAMES.has(track.bone)) continue
      const node = this.vrm.humanoid.getNormalizedBoneNode(
        track.bone as VRMHumanBoneName
      )
      if (!node) continue

      const sampled = sampleQuaternionTrack(
        track,
        localTimeMs,
        this.scratchQuatOut,
        this.scratchQuatA,
        this.scratchQuatB
      )
      if (weight >= 1) {
        node.quaternion.copy(sampled)
      } else {
        const baseNeutral =
          this.neutralQuats.get(track.bone) ?? this.identityQuat
        node.quaternion.slerpQuaternions(baseNeutral, sampled, weight)
      }
    }

    if (this.vrm.expressionManager && clip.expression_tracks) {
      for (const exprTrack of clip.expression_tracks) {
        this.controlledExpressions.add(exprTrack.expression)
        const value = sampleExpressionTrack(exprTrack, localTimeMs) * weight
        this.vrm.expressionManager.setValue(exprTrack.expression, value)
      }
    }
  }

  private applyPoseAtCurrentState(deltaSec: number): void {
    if (!this.vrm) return

    this.idleClockSec += deltaSec
    this.applyNeutralPose(this.idleClockSec)

    if (this.activeSequence) {
      this.applySequencePose()
      return
    }

    const clip = this.activeClip
    if (!clip) return

    // Compute smooth blend weight at clip start/end (80-150ms) to avoid abrupt snaps
    const fadeIn = Math.min(1, this.clipTimeMs / TRANSITION_MS)
    const remainingMs = Math.max(0, clip.duration_ms - this.clipTimeMs)
    const fadeOut = Math.min(1, remainingMs / TRANSITION_MS)
    const blendWeight = Math.min(fadeIn, fadeOut)

    for (const track of clip.tracks) {
      if (!VALID_BONE_NAMES.has(track.bone)) continue
      const node = this.vrm.humanoid.getNormalizedBoneNode(
        track.bone as VRMHumanBoneName
      )
      if (!node) continue

      const sampled = sampleQuaternionTrack(
        track,
        this.clipTimeMs,
        this.scratchQuatOut,
        this.scratchQuatA,
        this.scratchQuatB
      )
      const baseNeutral = this.neutralQuats.get(track.bone) ?? this.identityQuat
      node.quaternion.slerpQuaternions(baseNeutral, sampled, blendWeight)
    }

    if (this.vrm.expressionManager && clip.expression_tracks) {
      for (const exprTrack of clip.expression_tracks) {
        this.controlledExpressions.add(exprTrack.expression)
        const value = sampleExpressionTrack(exprTrack, this.clipTimeMs) * blendWeight
        this.vrm.expressionManager.setValue(exprTrack.expression, value)
      }
    }
  }

  private stepFrame(deltaSec: number, nowMs: number): void {
    if (this.activeClip && !this.clipPaused) {
      this.clipTimeMs += deltaSec * 1000
      if (this.clipTimeMs >= this.activeClip.duration_ms) {
        if (this.clipLoop) {
          this.clipTimeMs = this.clipTimeMs % this.activeClip.duration_ms
        } else {
          const finishedId = this.activeClip.clip_id
          this.activeClip = null
          this.clipTimeMs = 0
          this.clipPaused = false
          this.lastProgressEmitMs = nowMs
          this.applyNeutralPose(this.idleClockSec)
          this.vrm?.update(deltaSec)
          this.renderOnce()
          this.callbacks.onClipProgress?.(0, 0)
          // Notify ready before onClipComplete so a sequencer starting the next cue stays in "playing".
          this.callbacks.onStateChange("ready")
          this.callbacks.onClipComplete?.(finishedId)
          return
        }
      }
      if (
        this.lastProgressEmitMs === 0 ||
        nowMs - this.lastProgressEmitMs >= PROGRESS_EMIT_INTERVAL_MS
      ) {
        this.lastProgressEmitMs = nowMs
        this.callbacks.onClipProgress?.(
          this.clipTimeMs,
          this.activeClip.duration_ms
        )
      }
    } else if (
      this.activeSequence &&
      !this.clipPaused &&
      !this.sequenceExternalClock
    ) {
      this.sequenceTimeMs += deltaSec * 1000
      const totalMs = this.activeSequence.total_duration_ms
      if (totalMs <= 0 || this.sequenceTimeMs >= totalMs) {
        if (this.clipLoop && totalMs > 0) {
          this.sequenceTimeMs = this.sequenceTimeMs % totalMs
        } else {
          const finishedId = this.activeSequence.id
          this.activeSequence = null
          this.sequenceClips = {}
          this.sequenceTimeMs = 0
          this.sequenceStartedAtServerMs = null
          this.lastSequenceSignalKey = null
          this.clipPaused = false
          this.lastProgressEmitMs = nowMs
          this.applyNeutralPose(this.idleClockSec)
          this.vrm?.update(deltaSec)
          this.renderOnce()
          this.callbacks.onClipProgress?.(0, 0)
          this.callbacks.onSequenceCueChange?.({
            mode: "neutral",
            activeCueIndex: null,
            activeClipId: null,
            reason: "completed",
            effectiveTransitionMs: 0,
          })
          this.callbacks.onStateChange("ready")
          this.callbacks.onClipComplete?.(finishedId)
          return
        }
      }
      if (
        this.lastProgressEmitMs === 0 ||
        nowMs - this.lastProgressEmitMs >= PROGRESS_EMIT_INTERVAL_MS
      ) {
        this.lastProgressEmitMs = nowMs
        this.callbacks.onClipProgress?.(this.sequenceTimeMs, totalMs)
      }
    }

    if (this.vrm) {
      this.applyPoseAtCurrentState(deltaSec)
      this.vrm.update(deltaSec)
      this.renderOnce()
    }
  }

  private startLoop(): void {
    if (this.rafId !== null || this.disposed || this.hidden) return
    const tick = (now: number) => {
      if (this.disposed || this.hidden) {
        this.rafId = null
        return
      }
      const deltaSec = Math.min(0.05, Math.max(0, (now - this.lastTimestamp) / 1000))
      this.lastTimestamp = now

      this.stepFrame(deltaSec, now)
      this.rafId = window.requestAnimationFrame(tick)
    }

    this.rafId = window.requestAnimationFrame(tick)
  }

  private stopLoop(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
  }

  private renderOnce(): void {
    if (!this.renderer) return
    this.renderer.render(this.scene, this.camera)
  }

  public dispose(): void {
    this.disposed = true
    this.stopLoop()
    document.removeEventListener("visibilitychange", this.handleVisibilityChange)
    this.resizeObserver?.disconnect()
    this.resizeObserver = null

    if (this.vrm) {
      this.scene.remove(this.vrm.scene)
      VRMUtils.deepDispose(this.vrm.scene)
      this.vrm = null
    }

    if (this.renderer) {
      this.renderer.domElement.removeEventListener(
        "webglcontextlost",
        this.handleContextLost
      )
      this.renderer.domElement.removeEventListener(
        "webglcontextrestored",
        this.handleContextRestored
      )
      if (!this.contextLost) {
        try {
          this.renderer.forceContextLoss()
        } catch {
          // Ignore if browser already released the context
        }
      }
      this.renderer.dispose()
      this.renderer.domElement.remove()
      this.renderer = null
    }
  }
}
