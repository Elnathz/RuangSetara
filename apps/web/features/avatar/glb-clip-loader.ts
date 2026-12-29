import {
  SUPPORTED_RIG_VERSION,
  validateCanonicalClip,
  type CanonicalBoneTrack,
  type CanonicalClipData,
  type ClipValidationResult,
} from "./contracts"

const GLB_MAGIC = 0x46546c67 // "glTF"
const CHUNK_JSON = 0x4e4f534a // "JSON"
const CHUNK_BIN = 0x004e4942 // "BIN\0"
const COMPONENT_FLOAT = 5126

// Fallback mapping for MakeHuman / VRM Avatar Maker raw bone names when a GLB omits VRMC_vrm
const RAW_BONE_TO_VRM_SLOT: Record<string, string> = {
  pelvis: "hips",
  spine_01: "spine",
  spine_02: "chest",
  spine_03: "upperChest",
  neck_01: "neck",
  head: "head",
  clavicle_l: "leftShoulder",
  clavicle_r: "rightShoulder",
  upperarm_l: "leftUpperArm",
  lowerarm_l: "leftLowerArm",
  hand_l: "leftHand",
  upperarm_r: "rightUpperArm",
  lowerarm_r: "rightLowerArm",
  hand_r: "rightHand",
  thumb_01_l: "leftThumbMetacarpal",
  thumb_02_l: "leftThumbProximal",
  thumb_03_l: "leftThumbDistal",
  index_01_l: "leftIndexProximal",
  index_02_l: "leftIndexIntermediate",
  index_03_l: "leftIndexDistal",
  middle_01_l: "leftMiddleProximal",
  middle_02_l: "leftMiddleIntermediate",
  middle_03_l: "leftMiddleDistal",
  ring_01_l: "leftRingProximal",
  ring_02_l: "leftRingIntermediate",
  ring_03_l: "leftRingDistal",
  pinky_01_l: "leftLittleProximal",
  pinky_02_l: "leftLittleIntermediate",
  pinky_03_l: "leftLittleDistal",
  thumb_01_r: "rightThumbMetacarpal",
  thumb_02_r: "rightThumbProximal",
  thumb_03_r: "rightThumbDistal",
  index_01_r: "rightIndexProximal",
  index_02_r: "rightIndexIntermediate",
  index_03_r: "rightIndexDistal",
  middle_01_r: "rightMiddleProximal",
  middle_02_r: "rightMiddleIntermediate",
  middle_03_r: "rightMiddleDistal",
  ring_01_r: "rightRingProximal",
  ring_02_r: "rightRingIntermediate",
  ring_03_r: "rightRingDistal",
  pinky_01_r: "rightLittleProximal",
  pinky_02_r: "rightLittleIntermediate",
  pinky_03_r: "rightLittleDistal",
}

interface GltfAccessor {
  bufferView?: number
  byteOffset?: number
  componentType: number
  count: number
  type: string
}

interface GltfBufferView {
  byteOffset?: number
  byteLength: number
  byteStride?: number
}

interface GltfAnimationSampler {
  input: number
  output: number
  interpolation?: string
}

interface GltfAnimationChannel {
  sampler: number
  target: {
    node?: number
    path: string
  }
}

interface GltfDocument {
  nodes?: Array<{ name?: string }>
  accessors?: GltfAccessor[]
  bufferViews?: GltfBufferView[]
  animations?: Array<{
    name?: string
    channels?: GltfAnimationChannel[]
    samplers?: GltfAnimationSampler[]
  }>
  extensions?: {
    VRMC_vrm?: {
      humanoid?: {
        humanBones?: Record<string, { node: number }>
      }
    }
  }
}

function readFloatAccessor(
  doc: GltfDocument,
  binView: DataView,
  accessorIndex: number,
  expectedComponents: number
): number[] | null {
  const accessor = doc.accessors?.[accessorIndex]
  if (!accessor || accessor.bufferView === undefined) return null
  if (accessor.componentType !== COMPONENT_FLOAT) return null

  const bufferView = doc.bufferViews?.[accessor.bufferView]
  if (!bufferView) return null

  const baseOffset = (bufferView.byteOffset ?? 0) + (accessor.byteOffset ?? 0)
  const stride = bufferView.byteStride ?? expectedComponents * 4
  const out: number[] = []

  for (let i = 0; i < accessor.count; i += 1) {
    const itemOffset = baseOffset + i * stride
    if (itemOffset + expectedComponents * 4 > binView.byteLength) return null
    for (let c = 0; c < expectedComponents; c += 1) {
      out.push(binView.getFloat32(itemOffset + c * 4, true))
    }
  }
  return out
}

export interface GlbParseSuccess {
  ok: true
  clip: CanonicalClipData
  animationName: string
  mappedBoneCount: number
  skippedChannelCount: number
}

export type GlbParseResult =
  | GlbParseSuccess
  | { ok: false; message: string }

/**
 * Mengekstrak klip animasi rotasi humanoid dari berkas GLB 2.0 (termasuk preview VRM+animasi)
 * ke bentuk CanonicalClipData (TDD §11.2) tanpa membuat scene WebGL duplikat.
 */
export function parseGlbAnimationClip(
  buffer: ArrayBuffer,
  filename: string
): GlbParseResult {
  if (buffer.byteLength < 20) {
    return { ok: false, message: "Berkas GLB terlalu kecil atau tidak valid." }
  }

  const header = new DataView(buffer)
  const magic = header.getUint32(0, true)
  const version = header.getUint32(4, true)
  if (magic !== GLB_MAGIC || version !== 2) {
    return {
      ok: false,
      message: "Berkas bukan format glTF Binary (GLB 2.0) yang valid.",
    }
  }

  let offset = 12
  let doc: GltfDocument | null = null
  let binView: DataView | null = null

  while (offset + 8 <= buffer.byteLength) {
    const chunkLen = header.getUint32(offset, true)
    const chunkType = header.getUint32(offset + 4, true)
    const chunkStart = offset + 8
    const chunkEnd = chunkStart + chunkLen
    if (chunkEnd > buffer.byteLength) break

    if (chunkType === CHUNK_JSON) {
      const jsonBytes = new Uint8Array(buffer, chunkStart, chunkLen)
      const jsonText = new TextDecoder("utf-8").decode(jsonBytes)
      try {
        doc = JSON.parse(jsonText) as GltfDocument
      } catch {
        return {
          ok: false,
          message: "Metadata JSON di dalam berkas GLB tidak dapat dibaca.",
        }
      }
    } else if (chunkType === CHUNK_BIN) {
      binView = new DataView(buffer, chunkStart, chunkLen)
    }

    offset = chunkEnd
  }

  if (!doc || !binView) {
    return {
      ok: false,
      message: "Berkas GLB tidak memuat chunk JSON dan biner yang lengkap.",
    }
  }

  const animation = doc.animations?.[0]
  if (!animation || !animation.channels?.length || !animation.samplers?.length) {
    return {
      ok: false,
      message:
        "Berkas GLB ini tidak memuat klip animasi. Pilih GLB yang berisi animasi atau berkas JSON klip.",
    }
  }

  // Map glTF node index -> VRM 1.0 normalized bone slot
  const nodeIndexToSlot = new Map<number, string>()
  const vrmHumanBones = doc.extensions?.VRMC_vrm?.humanoid?.humanBones
  if (vrmHumanBones) {
    for (const [slotName, entry] of Object.entries(vrmHumanBones)) {
      if (entry && typeof entry.node === "number") {
        nodeIndexToSlot.set(entry.node, slotName)
      }
    }
  }

  const tracks: CanonicalBoneTrack[] = []
  let maxDurationMs = 0
  let skippedChannelCount = 0

  for (const channel of animation.channels) {
    if (channel.target.path !== "rotation" || channel.target.node === undefined) {
      skippedChannelCount += 1
      continue
    }

    const nodeIdx = channel.target.node
    const rawName = doc.nodes?.[nodeIdx]?.name ?? ""
    const slotName =
      nodeIndexToSlot.get(nodeIdx) ??
      RAW_BONE_TO_VRM_SLOT[rawName] ??
      rawName

    if (!slotName) {
      skippedChannelCount += 1
      continue
    }

    const sampler = animation.samplers[channel.sampler]
    if (!sampler) {
      skippedChannelCount += 1
      continue
    }

    const rawTimes = readFloatAccessor(doc, binView, sampler.input, 1)
    const rawQuats = readFloatAccessor(doc, binView, sampler.output, 4)
    if (!rawTimes || !rawQuats || rawTimes.length === 0) {
      skippedChannelCount += 1
      continue
    }

    const isCubic = sampler.interpolation === "CUBICSPLINE"
    const tMs: number[] = []
    const qXyzw: [number, number, number, number][] = []

    for (let i = 0; i < rawTimes.length; i += 1) {
      const valueIndex = isCubic ? (i * 3 + 1) * 4 : i * 4
      if (valueIndex + 3 >= rawQuats.length) break

      const ms = Math.max(0, Math.round(rawTimes[i] * 1000))
      const x = rawQuats[valueIndex]
      const y = rawQuats[valueIndex + 1]
      const z = rawQuats[valueIndex + 2]
      const w = rawQuats[valueIndex + 3]
      const norm = Math.hypot(x, y, z, w)
      if (!Number.isFinite(norm) || norm < 1e-6) continue

      tMs.push(ms)
      qXyzw.push([x / norm, y / norm, z / norm, w / norm])
      if (ms > maxDurationMs) maxDurationMs = ms
    }

    if (tMs.length > 0) {
      tracks.push({
        bone: slotName,
        t_ms: tMs,
        q_xyzw: qXyzw,
      })
    } else {
      skippedChannelCount += 1
    }
  }

  if (tracks.length === 0 || maxDurationMs <= 0) {
    return {
      ok: false,
      message:
        "Tidak ada track rotasi tulang humanoid yang dapat diekstrak dari berkas GLB ini.",
    }
  }

  const baseId = filename
    .replace(/\.glb$/i, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
  const animationName = animation.name?.trim() || baseId || "glb_preview_clip"

  const candidate: CanonicalClipData = {
    clip_id: baseId || "glb_preview_clip",
    rig_version: SUPPORTED_RIG_VERSION,
    duration_ms: maxDurationMs,
    tracks,
    expression_tracks: [],
    review_status: "preview_glb",
    label: `${filename} (${animationName})`,
  }

  const validated: ClipValidationResult = validateCanonicalClip(candidate)
  if (!validated.ok) {
    return { ok: false, message: validated.message }
  }

  return {
    ok: true,
    clip: validated.clip,
    animationName,
    mappedBoneCount: tracks.length,
    skippedChannelCount,
  }
}
