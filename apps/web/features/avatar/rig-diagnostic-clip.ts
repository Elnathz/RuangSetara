import {
  SUPPORTED_RIG_VERSION,
  type CanonicalBoneTrack,
  type CanonicalClipData,
} from "./contracts"

function eulerToQuat(x: number, y: number, z: number): [number, number, number, number] {
  const c1 = Math.cos(x / 2)
  const c2 = Math.cos(y / 2)
  const c3 = Math.cos(z / 2)
  const s1 = Math.sin(x / 2)
  const s2 = Math.sin(y / 2)
  const s3 = Math.sin(z / 2)

  const qx = s1 * c2 * c3 + c1 * s2 * s3
  const qy = c1 * s2 * c3 - s1 * c2 * s3
  const qz = c1 * c2 * s3 + s1 * s2 * c3
  const qw = c1 * c2 * c3 - s1 * s2 * s3

  return [
    Number(qx.toFixed(5)),
    Number(qy.toFixed(5)),
    Number(qz.toFixed(5)),
    Number(qw.toFixed(5)),
  ]
}

export const NEUTRAL_POSE_ROTATIONS: Record<string, [number, number, number, number]> = {
  spine: eulerToQuat(0.02, 0, 0),
  chest: eulerToQuat(0.02, 0, 0),
  head: eulerToQuat(0.02, 0, 0),
  leftShoulder: eulerToQuat(0, 0, -0.04),
  rightShoulder: eulerToQuat(0, 0, 0.04),
  // VRM 1.0 normalized space: +Y up, +Z forward, left arm along +X, right arm along -X
  leftUpperArm: eulerToQuat(0, -0.06, -1.28),
  rightUpperArm: eulerToQuat(0, 0.06, 1.28),
  leftLowerArm: eulerToQuat(0, -0.22, 0.04),
  rightLowerArm: eulerToQuat(0, 0.22, -0.04),
  leftHand: eulerToQuat(0, 0, 0.04),
  rightHand: eulerToQuat(0, 0, -0.04),
}

function makeTrack(
  bone: string,
  keyframes: Array<{ t: number; q: [number, number, number, number] }>
): CanonicalBoneTrack {
  return {
    bone,
    t_ms: keyframes.map((item) => item.t),
    q_xyzw: keyframes.map((item) => item.q),
  }
}

/**
 * Klip uji rig teknis lokal untuk S1-16 (BUKAN isyarat BISINDO).
 * Menguji transisi pose netral, ruang gerak kedua lengan di depan dada,
 * pergelangan, fleksi/ekstensi lima jari, serta ekspresi kedip dan mulut
 * pada kedua kandidat VRM (bisindo-male.vrm dan bisindo-female.vrm).
 */
export const RIG_DIAGNOSTIC_CLIP: CanonicalClipData = {
  clip_id: "s1_16_rig_diagnostic_non_bisindo",
  rig_version: SUPPORTED_RIG_VERSION,
  duration_ms: 3200,
  fps_source: 30,
  review_status: "diagnostic",
  label: "Uji rig teknis S1-16 (bukan isyarat BISINDO)",
  tracks: [
    makeTrack("rightUpperArm", [
      { t: 0, q: NEUTRAL_POSE_ROTATIONS.rightUpperArm },
      { t: 750, q: eulerToQuat(0.18, 0.42, 0.92) },
      { t: 1600, q: eulerToQuat(0.24, 0.52, 0.82) },
      { t: 2400, q: eulerToQuat(0.16, 0.36, 0.95) },
      { t: 3200, q: NEUTRAL_POSE_ROTATIONS.rightUpperArm },
    ]),
    makeTrack("rightLowerArm", [
      { t: 0, q: NEUTRAL_POSE_ROTATIONS.rightLowerArm },
      { t: 750, q: eulerToQuat(0.12, 1.35, -0.68) },
      { t: 1600, q: eulerToQuat(0.16, 1.55, -0.82) },
      { t: 2400, q: eulerToQuat(0.1, 1.25, -0.62) },
      { t: 3200, q: NEUTRAL_POSE_ROTATIONS.rightLowerArm },
    ]),
    makeTrack("rightHand", [
      { t: 0, q: NEUTRAL_POSE_ROTATIONS.rightHand },
      { t: 900, q: eulerToQuat(0.12, 0.18, -0.14) },
      { t: 1800, q: eulerToQuat(-0.08, -0.12, 0.08) },
      { t: 3200, q: NEUTRAL_POSE_ROTATIONS.rightHand },
    ]),
    makeTrack("leftUpperArm", [
      { t: 0, q: NEUTRAL_POSE_ROTATIONS.leftUpperArm },
      { t: 850, q: eulerToQuat(0.14, -0.34, -0.98) },
      { t: 1700, q: eulerToQuat(0.18, -0.44, -0.9) },
      { t: 2500, q: eulerToQuat(0.12, -0.3, -1.04) },
      { t: 3200, q: NEUTRAL_POSE_ROTATIONS.leftUpperArm },
    ]),
    makeTrack("leftLowerArm", [
      { t: 0, q: NEUTRAL_POSE_ROTATIONS.leftLowerArm },
      { t: 850, q: eulerToQuat(0.1, -1.25, 0.58) },
      { t: 1700, q: eulerToQuat(0.14, -1.42, 0.72) },
      { t: 2500, q: eulerToQuat(0.08, -1.12, 0.5) },
      { t: 3200, q: NEUTRAL_POSE_ROTATIONS.leftLowerArm },
    ]),
    makeTrack("leftHand", [
      { t: 0, q: NEUTRAL_POSE_ROTATIONS.leftHand },
      { t: 1000, q: eulerToQuat(0.1, -0.14, 0.1) },
      { t: 2000, q: eulerToQuat(-0.08, 0.1, -0.06) },
      { t: 3200, q: NEUTRAL_POSE_ROTATIONS.leftHand },
    ]),
    // Finger curl & extension check on right hand (thumb, index, middle, ring, little)
    makeTrack("rightIndexProximal", [
      { t: 0, q: eulerToQuat(0, 0, 0) },
      { t: 1000, q: eulerToQuat(0, 0, 0.08) },
      { t: 1800, q: eulerToQuat(0, 0, 0.65) },
      { t: 2500, q: eulerToQuat(0, 0, 0.05) },
      { t: 3200, q: eulerToQuat(0, 0, 0) },
    ]),
    makeTrack("rightMiddleProximal", [
      { t: 0, q: eulerToQuat(0, 0, 0) },
      { t: 1000, q: eulerToQuat(0, 0, 0.08) },
      { t: 1800, q: eulerToQuat(0, 0, 0.72) },
      { t: 2500, q: eulerToQuat(0, 0, 0.05) },
      { t: 3200, q: eulerToQuat(0, 0, 0) },
    ]),
    makeTrack("rightRingProximal", [
      { t: 0, q: eulerToQuat(0, 0, 0) },
      { t: 1000, q: eulerToQuat(0, 0, 0.6) },
      { t: 1800, q: eulerToQuat(0, 0, 0.85) },
      { t: 2500, q: eulerToQuat(0, 0, 0.12) },
      { t: 3200, q: eulerToQuat(0, 0, 0) },
    ]),
    makeTrack("rightLittleProximal", [
      { t: 0, q: eulerToQuat(0, 0, 0) },
      { t: 1000, q: eulerToQuat(0, 0, 0.65) },
      { t: 1800, q: eulerToQuat(0, 0, 0.9) },
      { t: 2500, q: eulerToQuat(0, 0, 0.12) },
      { t: 3200, q: eulerToQuat(0, 0, 0) },
    ]),
    makeTrack("rightThumbProximal", [
      { t: 0, q: eulerToQuat(0, 0, 0) },
      { t: 1100, q: eulerToQuat(0.18, 0.22, 0.15) },
      { t: 1900, q: eulerToQuat(0.28, 0.34, 0.25) },
      { t: 3200, q: eulerToQuat(0, 0, 0) },
    ]),
    makeTrack("head", [
      { t: 0, q: NEUTRAL_POSE_ROTATIONS.head },
      { t: 1000, q: eulerToQuat(0.06, -0.08, 0.02) },
      { t: 2100, q: eulerToQuat(-0.04, 0.08, -0.02) },
      { t: 3200, q: NEUTRAL_POSE_ROTATIONS.head },
    ]),
  ],
  expression_tracks: [
    {
      expression: "blink",
      t_ms: [0, 800, 920, 1080, 2200, 2320, 2480, 3200],
      values: [0, 0, 0.9, 0, 0, 0.85, 0, 0],
    },
    {
      expression: "aa",
      t_ms: [0, 1100, 1450, 1800, 3200],
      values: [0, 0, 0.32, 0, 0],
    },
  ],
}

/**
 * Contoh klip dengan rig_version salah untuk memverifikasi fallback mismatch
 * pada halaman uji S1-16.
 */
export const INVALID_RIG_SAMPLE_CLIP = {
  clip_id: "s1_16_rig_mismatch_sample",
  rig_version: "rs-humanoid-v99-incompatible",
  duration_ms: 1200,
  tracks: [
    {
      bone: "rightHand",
      t_ms: [0, 600],
      q_xyzw: [
        [0, 0, 0, 1],
        [0, 0, 0, 1],
      ],
    },
  ],
} as const
