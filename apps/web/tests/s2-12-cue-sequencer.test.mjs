import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { registerHooks } from "node:module"
import { dirname, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath, pathToFileURL } from "node:url"
import * as THREE from "three"

const WEB_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("@/")) {
      const rel = specifier.slice(2)
      for (const suffix of ["", ".ts", ".tsx", "/index.ts"]) {
        const candidate = resolve(WEB_ROOT, `${rel}${suffix}`)
        if (existsSync(candidate)) {
          return nextResolve(pathToFileURL(candidate).href, context)
        }
      }
    }
    if (
      (specifier.startsWith("./") || specifier.startsWith("../")) &&
      !specifier.endsWith(".ts") &&
      !specifier.endsWith(".js") &&
      !specifier.endsWith(".mjs") &&
      context.parentURL
    ) {
      const base = resolve(dirname(fileURLToPath(context.parentURL)), specifier)
      for (const suffix of [".ts", ".tsx", "/index.ts"]) {
        const candidate = `${base}${suffix}`
        if (existsSync(candidate)) {
          return nextResolve(pathToFileURL(candidate).href, context)
        }
      }
    }
    return nextResolve(specifier, context)
  },
})

const {
  buildCueSequenceFromClips,
  buildCueSequenceFromLivePlan,
  buildCueSequenceFromStudioManifest,
  computeServerClockOffsetMs,
  estimateBoundaryPoseDistanceDeg,
  estimateServerNowMs,
  evaluateCueSequenceAt,
  resolveDirectJoinTransitionMs,
  resolveLiveStartDeadlineMs,
  shouldAcceptLiveSequence,
  smoothstep,
} = await import("../features/avatar/cue-sequencer.ts")
const { VrmAvatarEngine } = await import("../features/avatar/vrm-engine.ts")
const { NEUTRAL_POSE_ROTATIONS } = await import(
  "../features/avatar/rig-diagnostic-clip.ts"
)

function createMockVrm() {
  const weights = new Map([
    ["blink", 0],
    ["aa", 0],
    ["happy", 0],
    ["surprised", 0],
  ])
  const nodes = new Map([
    ["chest", new THREE.Object3D()],
    ["rightUpperArm", new THREE.Object3D()],
    ["leftUpperArm", new THREE.Object3D()],
  ])

  return {
    weights,
    nodes,
    vrm: {
      humanoid: {
        getNormalizedBoneNode(name) {
          return nodes.get(name) ?? null
        },
      },
      expressionManager: {
        expressions: [
          { expressionName: "blink" },
          { expressionName: "aa" },
          { expressionName: "happy" },
          { expressionName: "surprised" },
        ],
        setValue(name, value) {
          weights.set(name, value)
        },
        getValue(name) {
          return weights.get(name) ?? 0
        },
      },
      update() {},
      scene: new THREE.Group(),
    },
  }
}

const Q_A = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(0, 0, 1),
  Math.PI / 4
)
const Q_B = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(0, 0, 1),
  -Math.PI / 4
)

const CLIP_A = {
  clip_id: "clip_a",
  rig_version: "rs-humanoid-v1",
  duration_ms: 1000,
  tracks: [
    {
      bone: "rightUpperArm",
      t_ms: [0, 1000],
      q_xyzw: [
        [Q_A.x, Q_A.y, Q_A.z, Q_A.w],
        [Q_A.x, Q_A.y, Q_A.z, Q_A.w],
      ],
    },
  ],
  expression_tracks: [
    { expression: "happy", t_ms: [0, 1000], values: [0.8, 0.8] },
  ],
}

const CLIP_B = {
  clip_id: "clip_b",
  rig_version: "rs-humanoid-v1",
  duration_ms: 800,
  tracks: [
    {
      bone: "rightUpperArm",
      t_ms: [0, 800],
      q_xyzw: [
        [Q_B.x, Q_B.y, Q_B.z, Q_B.w],
        [Q_B.x, Q_B.y, Q_B.z, Q_B.w],
      ],
    },
  ],
  expression_tracks: [
    { expression: "surprised", t_ms: [0, 800], values: [0.6, 0.6] },
  ],
}

const CLIPS_MAP = {
  clip_a: CLIP_A,
  clip_b: CLIP_B,
}

test("cue-sequencer has zero three imports so it stays pure math", () => {
  const source = readFileSync(
    resolve(WEB_ROOT, "features/avatar/cue-sequencer.ts"),
    "utf8"
  )
  assert.equal(source.includes('from "three"'), false)
  assert.equal(source.includes("from 'three'"), false)
})

test("Issue #27 transition rules respect explicit 0, clamp short clips, and avoid double-neutral fade on direct joins", () => {
  // Explicit 0 must stay 0 when no override is given
  assert.equal(
    resolveDirectJoinTransitionMs({
      cueTransitionMs: 0,
      prevDurationMs: 1000,
      nextDurationMs: 800,
    }),
    0
  )
  // Short clip clamping: 80 ms clip clamps 120 ms request to 40 ms
  assert.equal(
    resolveDirectJoinTransitionMs({
      cueTransitionMs: 120,
      prevDurationMs: 80,
      nextDurationMs: 1000,
    }),
    40
  )
  // Issue #27 presets 120 / 160 / 200 ms
  for (const preset of [0, 120, 160, 200]) {
    assert.equal(
      resolveDirectJoinTransitionMs({
        cueTransitionMs: 0,
        prevDurationMs: 1000,
        nextDurationMs: 800,
        overrideMs: preset,
      }),
      preset
    )
  }

  // Live plan with explicit transition_ms = 0 on cue 2
  const seqZero = buildCueSequenceFromLivePlan({
    segment_id: "seg-zero",
    rig_version: "rs-humanoid-v1",
    library_version: "rs-lib-1",
    cues: [
      { clip_id: "clip_a", at_ms: 0, duration_ms: 1000, transition_ms: 0 },
      { clip_id: "clip_b", at_ms: 1000, duration_ms: 800, transition_ms: 0 },
    ],
  })
  assert.equal(seqZero.total_duration_ms, 1800)

  // First cue fades in from neutral over 120 ms
  const entryEval = evaluateCueSequenceAt(seqZero, 60, CLIPS_MAP)
  assert.equal(entryEval.mode, "active")
  assert.equal(entryEval.blend.kind, "neutral_fade")
  assert.ok(Math.abs(entryEval.blend.weight - 0.5) < 1e-6)

  // End of cue 1 directly joined to cue 2 MUST NOT fade down to neutral!
  const endOfCue1 = evaluateCueSequenceAt(seqZero, 980, CLIPS_MAP)
  assert.equal(endOfCue1.mode, "active")
  assert.equal(endOfCue1.activeCueIndex, 0)
  assert.equal(endOfCue1.blend.kind, "none")

  // Start of cue 2 with explicit transition_ms: 0 has NO blend (direct cut, no neutral fade)
  const startOfCue2Zero = evaluateCueSequenceAt(seqZero, 1000, CLIPS_MAP)
  assert.equal(startOfCue2Zero.mode, "active")
  assert.equal(startOfCue2Zero.activeCueIndex, 1)
  assert.equal(startOfCue2Zero.blend.kind, "none")
  assert.equal(startOfCue2Zero.effectiveTransitionMs, 0)

  // Same sequence with transitionOverrideMs = 160 uses direct_join smoothstep SLERP
  const startOfCue2Blend = evaluateCueSequenceAt(seqZero, 1080, CLIPS_MAP, {
    transitionOverrideMs: 160,
  })
  assert.equal(startOfCue2Blend.mode, "active")
  assert.equal(startOfCue2Blend.blend.kind, "direct_join")
  assert.equal(startOfCue2Blend.blend.effectiveTransitionMs, 160)
  assert.ok(Math.abs(startOfCue2Blend.blend.alpha - smoothstep(0.5)) < 1e-6)

  // Last cue fades out cleanly to neutral over final 120 ms
  const endOfCue2 = evaluateCueSequenceAt(seqZero, 1740, CLIPS_MAP)
  assert.equal(endOfCue2.mode, "active")
  assert.equal(endOfCue2.blend.kind, "neutral_fade")
  assert.ok(Math.abs(endOfCue2.blend.weight - 0.5) < 1e-6)

  // Pose distance between Q_A (+45 deg Z) and Q_B (-45 deg Z) is 90 deg
  const deltaDeg = estimateBoundaryPoseDistanceDeg(CLIP_A, CLIP_B)
  assert.ok(Math.abs(deltaDeg - 90) < 0.1)
})

test("Studio manifest builder and Live staleness guards (rig, expired, speaker_epoch, seq) fail closed", () => {
  const studioSeq = buildCueSequenceFromStudioManifest({
    asset_id: "asset-1",
    rig_version: "rs-humanoid-v1",
    library_version: "rs-lib-1",
    duration_ms: 3000,
    segments: [
      {
        segment_id: "s1",
        cues: [
          { clip_id: "clip_a", t_start_ms: 200, t_end_ms: 1200, transition_ms: 0 },
          { clip_id: "clip_b", t_start_ms: 1200, t_end_ms: 2000, transition_ms: 120 },
        ],
      },
    ],
  })

  // Before first cue -> neutral gap
  assert.equal(evaluateCueSequenceAt(studioSeq, 100, CLIPS_MAP).mode, "neutral")
  assert.equal(evaluateCueSequenceAt(studioSeq, 100, CLIPS_MAP).reason, "gap")

  // Half-open [t_start_ms, t_end_ms): at 1200 ms cue 2 is active with 120 ms direct_join
  const atBoundary = evaluateCueSequenceAt(studioSeq, 1260, CLIPS_MAP)
  assert.equal(atBoundary.mode, "active")
  assert.equal(atBoundary.activeCueIndex, 1)
  assert.equal(atBoundary.blend.kind, "direct_join")

  // Missing clip fails closed to neutral without crashing
  const missingEval = evaluateCueSequenceAt(studioSeq, 1260, { clip_a: CLIP_A })
  assert.equal(missingEval.mode, "neutral")
  assert.equal(missingEval.reason, "missing_clip")

  // Rig mismatch fails closed
  const badRig = buildCueSequenceFromLivePlan({
    segment_id: "bad-rig",
    rig_version: "rs-humanoid-v99",
    cues: [{ clip_id: "clip_a", at_ms: 0, duration_ms: 1000, transition_ms: 0 }],
  })
  assert.equal(shouldAcceptLiveSequence(badRig, null, 1000).accept, false)
  assert.equal(evaluateCueSequenceAt(badRig, 200, CLIPS_MAP).reason, "rig_mismatch")

  // Live speaker_epoch / seq / expires_at guards
  const baseLive = buildCueSequenceFromLivePlan(
    {
      segment_id: "live-1",
      rig_version: "rs-humanoid-v1",
      expires_at: "2027-01-01T00:01:00.000Z",
      cues: [{ clip_id: "clip_a", at_ms: 0, duration_ms: 1000, transition_ms: 0 }],
    },
    { speaker_epoch: 2, seq: 10 }
  )
  const nowBeforeExp = Date.parse("2027-01-01T00:00:30.000Z")
  const nowAfterExp = Date.parse("2027-01-01T00:01:05.000Z")

  assert.equal(shouldAcceptLiveSequence(baseLive, null, nowBeforeExp).accept, true)
  assert.equal(shouldAcceptLiveSequence(baseLive, null, nowAfterExp).reason, "expired")

  const staleEpoch = { ...baseLive, speaker_epoch: 1, seq: 99 }
  assert.equal(
    shouldAcceptLiveSequence(staleEpoch, baseLive, nowBeforeExp).reason,
    "stale_speaker_epoch"
  )

  const staleSeq = { ...baseLive, speaker_epoch: 2, seq: 10 }
  assert.equal(
    shouldAcceptLiveSequence(staleSeq, baseLive, nowBeforeExp).reason,
    "stale_seq"
  )

  // Newer speaker_epoch with lower seq MUST be accepted (speaker switch!)
  const newSpeaker = { ...baseLive, speaker_epoch: 3, seq: 1 }
  assert.equal(
    shouldAcceptLiveSequence(newSpeaker, baseLive, nowBeforeExp).accept,
    true
  )
})

test("VrmAvatarEngine multi-cue playback blends directly between clips without dipping to neutral, handles seek, and resets expressions", () => {
  const { vrm, nodes, weights } = createMockVrm()
  const cueEvents = []
  const engine = new VrmAvatarEngine(
    {},
    {
      onStateChange() {},
      onSequenceCueChange(evt) {
        cueEvents.push(evt)
      },
    }
  )
  engine.vrm = vrm

  const seq = buildCueSequenceFromClips([CLIP_A, CLIP_B], {
    id: "seq-engine-test",
    transitionMs: 200,
  })

  // Start paused right at the midpoint of direct join (1000 + 100 = 1100 ms -> alpha = smoothstep(0.5) = 0.5)
  engine.playSequence(seq, CLIPS_MAP, {
    startOffsetMs: 1100,
    paused: true,
    loop: false,
  })

  // Midpoint SLERP between +45 deg Z (Q_A) and -45 deg Z (Q_B) is identity (0, 0, 0, 1), NOT neutral rightUpperArm!
  const midQuat = nodes.get("rightUpperArm").quaternion
  const neutralRight = new THREE.Quaternion(...NEUTRAL_POSE_ROTATIONS.rightUpperArm).normalize()
  assert.ok(
    midQuat.angleTo(new THREE.Quaternion(0, 0, 0, 1)) < 1e-3,
    `Expected direct SLERP midpoint near identity, got angle=${midQuat.angleTo(new THREE.Quaternion(0, 0, 0, 1))}`
  )
  assert.ok(
    midQuat.angleTo(neutralRight) > 0.5,
    "Direct join must NOT dip to neutral arm pose"
  )

  // Expressions cross-blend cleanly at midpoint: happy 0.8 -> 0 (0.4), surprised 0 -> 0.6 (0.3)
  assert.ok(Math.abs((weights.get("happy") ?? 0) - 0.4) < 1e-5)
  assert.ok(Math.abs((weights.get("surprised") ?? 0) - 0.3) < 1e-5)

  // Live override to 0 ms snaps straight to CLIP_B with zero happy residual!
  engine.setSequenceTransitionOverride(0)
  assert.ok(nodes.get("rightUpperArm").quaternion.angleTo(Q_B) < 1e-3)
  assert.equal(weights.get("happy"), 0)
  assert.ok(Math.abs((weights.get("surprised") ?? 0) - 0.6) < 1e-5)

  // Seek backward via external Studio clock to 500 ms (middle of CLIP_A) -> zero surprised residual!
  engine.setExternalSequenceTime(500)
  assert.ok(nodes.get("rightUpperArm").quaternion.angleTo(Q_A) < 1e-3)
  assert.ok(Math.abs((weights.get("happy") ?? 0) - 0.8) < 1e-5)
  assert.equal(weights.get("surprised"), 0)

  // Seek past end -> neutral pose & zeroed expressions
  engine.setExternalSequenceTime(1850)
  assert.ok(nodes.get("rightUpperArm").quaternion.angleTo(neutralRight) < 1e-3)
  assert.equal(weights.get("happy"), 0)
  assert.equal(weights.get("surprised"), 0)
  assert.equal(cueEvents[cueEvents.length - 1]?.reason, "completed")
})

test("Live start deadline (PR #32 review): allows started 2000ms sign to finish past expires_at, rejects unstarted plan at/after deadline, and honors server clock offset", () => {
  const clip2s = {
    clip_id: "clip_2000ms",
    rig_version: "rs-humanoid-v1",
    duration_ms: 2000,
    tracks: [
      {
        bone: "rightUpperArm",
        t_ms: [0, 2000],
        q_xyzw: [
          [Q_A.x, Q_A.y, Q_A.z, Q_A.w],
          [Q_A.x, Q_A.y, Q_A.z, Q_A.w],
        ],
      },
    ],
    expression_tracks: [
      { expression: "happy", t_ms: [0, 2000], values: [0.7, 0.7] },
    ],
  }
  const clipsMap = { clip_2000ms: clip2s }

  // Farros reproduction scenario: 2000 ms clip, expires_at = T+8000 ms, slot starts at T+7500 ms
  const baseEpoch = Date.parse("2027-01-03T02:00:00.000Z")
  const liveSeq = buildCueSequenceFromLivePlan(
    {
      segment_id: "seg-deadline-test",
      rig_version: "rs-humanoid-v1",
      starts_at: new Date(baseEpoch + 2300).toISOString(),
      expires_at: new Date(baseEpoch + 8000).toISOString(),
      spoken_end_at: new Date(baseEpoch).toISOString(),
      cues: [
        {
          clip_id: "clip_2000ms",
          at_ms: 0,
          duration_ms: 2000,
          transition_ms: 0,
        },
      ],
    },
    { room_epoch: 2, speaker_epoch: 7, seq: 42 }
  )

  assert.equal(resolveLiveStartDeadlineMs(liveSeq), baseEpoch + 8000)

  // Side 1: Slot available BEFORE deadline (7500 ms < 8000 ms) -> accepted and MUST finish all 2000 ms!
  const startBefore = baseEpoch + 7500
  assert.equal(shouldAcceptLiveSequence(liveSeq, null, startBefore).accept, true)
  assert.equal(
    evaluateCueSequenceAt(liveSeq, 499, clipsMap, {
      startedAtServerMs: startBefore,
    }).mode,
    "active"
  )
  // At 500 ms elapsed (wall/server time is now 8000 ms === expires_at), sign MUST stay active!
  assert.equal(
    evaluateCueSequenceAt(liveSeq, 500, clipsMap, {
      startedAtServerMs: startBefore,
    }).mode,
    "active"
  )
  // At 1500 ms elapsed (wall/server time is 9000 ms > expires_at), sign MUST still stay active!
  assert.equal(
    evaluateCueSequenceAt(liveSeq, 1500, clipsMap, {
      startedAtServerMs: startBefore,
    }).mode,
    "active"
  )

  // Verify in VrmAvatarEngine: even when Date.now() is way past expires_at during playback,
  // an already-started sequence finishes naturally instead of aborting to neutral/expired.
  const { vrm, nodes, weights } = createMockVrm()
  const events = []
  let completedId = null
  const engine = new VrmAvatarEngine(
    {},
    {
      onStateChange() {},
      onSequenceCueChange(evt) {
        events.push(evt)
      },
      onClipComplete(id) {
        completedId = id
      },
    }
  )
  engine.vrm = vrm

  engine.playSequence(liveSeq, clipsMap, { serverNowMs: startBefore })
  assert.equal(events[events.length - 1]?.mode, "active")

  // Advance 500 ms (server clock now at 8000 ms) -> still active, bone matches Q_A (after 120ms neutral fade-in)
  engine.stepFrame(0.5, 500)
  assert.equal(events[events.length - 1]?.mode, "active")
  assert.ok(nodes.get("rightUpperArm").quaternion.angleTo(Q_A) < 1e-3)
  assert.ok(Math.abs((weights.get("happy") ?? 0) - 0.7) < 1e-5)

  // Advance another 1000 ms (1500 ms elapsed, server clock now at 9000 ms) -> still active!
  engine.stepFrame(1.0, 1500)
  assert.equal(events[events.length - 1]?.mode, "active")
  assert.equal(completedId, null)

  // Advance final 600 ms (2100 ms >= 2000 ms) -> completes cleanly!
  engine.stepFrame(0.6, 2100)
  assert.equal(completedId, "seg-deadline-test")
  assert.equal(events[events.length - 1]?.reason, "completed")

  // Side 2: Slot available AT or AFTER deadline (8000 ms & 8001 ms) -> rejected before starting!
  assert.equal(
    shouldAcceptLiveSequence(liveSeq, null, baseEpoch + 8000).reason,
    "expired"
  )
  assert.equal(
    shouldAcceptLiveSequence(liveSeq, null, baseEpoch + 8001).reason,
    "expired"
  )
  assert.equal(
    evaluateCueSequenceAt(liveSeq, 0, clipsMap, {
      startedAtServerMs: baseEpoch + 8000,
    }).reason,
    "expired"
  )

  const neutralRight = new THREE.Quaternion(
    ...NEUTRAL_POSE_ROTATIONS.rightUpperArm
  ).normalize()
  engine.playSequence(liveSeq, clipsMap, { serverNowMs: baseEpoch + 8000 })
  assert.equal(events[events.length - 1]?.mode, "neutral")
  assert.equal(events[events.length - 1]?.reason, "expired")
  assert.ok(nodes.get("rightUpperArm").quaternion.angleTo(neutralRight) < 1e-3)
  assert.equal(weights.get("happy"), 0)

  // live-v1.md Contoh 3: spoken_end_at + 8000 ms is earlier than expires_at -> earlier bound wins!
  const lateSpokenSeq = buildCueSequenceFromLivePlan({
    segment_id: "seg-spoken-8s",
    rig_version: "rs-humanoid-v1",
    spoken_end_at: "2027-01-03T02:00:10.000Z",
    expires_at: "2027-01-03T02:00:19.000Z",
    cues: [
      { clip_id: "clip_2000ms", at_ms: 0, duration_ms: 2000, transition_ms: 0 },
    ],
  })
  const eightSecBound = Date.parse("2027-01-03T02:00:18.000Z")
  assert.equal(resolveLiveStartDeadlineMs(lateSpokenSeq), eightSecBound)
  assert.equal(
    shouldAcceptLiveSequence(lateSpokenSeq, null, eightSecBound - 1).accept,
    true
  )
  assert.equal(
    shouldAcceptLiveSequence(lateSpokenSeq, null, eightSecBound).reason,
    "expired"
  )

  // Server clock offset estimation: even if local client clock is 10s behind server,
  // syncServerClock / setServerClockOffsetMs estimates true server time and rejects expired plan.
  const clientNow = Date.now()
  const serverNowIso = new Date(baseEpoch + 8500).toISOString()
  const offset = computeServerClockOffsetMs(serverNowIso, clientNow)
  assert.equal(offset, baseEpoch + 8500 - clientNow)
  assert.equal(estimateServerNowMs(offset, clientNow), baseEpoch + 8500)
  engine.syncServerClock(serverNowIso, clientNow)
  // Without explicit serverNowMs, engine uses Date.now() + offset (~baseEpoch + 8500 >= 8000) -> expired!
  engine.playSequence(liveSeq, clipsMap)
  assert.equal(events[events.length - 1]?.reason, "expired")
})

test("Live cancellation still aborts mid-clip on speaker switch, room_epoch change, or session end", () => {
  const { vrm, nodes, weights } = createMockVrm()
  const events = []
  const engine = new VrmAvatarEngine(
    {},
    {
      onStateChange() {},
      onSequenceCueChange(evt) {
        events.push(evt)
      },
    }
  )
  engine.vrm = vrm

  const baseEpoch = Date.parse("2027-01-03T02:00:00.000Z")
  const liveSeq = buildCueSequenceFromLivePlan(
    {
      segment_id: "seg-cancel-test",
      rig_version: "rs-humanoid-v1",
      expires_at: new Date(baseEpoch + 8000).toISOString(),
      cues: [{ clip_id: "clip_a", at_ms: 0, duration_ms: 1000, transition_ms: 0 }],
    },
    { room_epoch: 2, speaker_epoch: 7, seq: 10 }
  )
  const neutralRight = new THREE.Quaternion(
    ...NEUTRAL_POSE_ROTATIONS.rightUpperArm
  ).normalize()

  // Start on time, advance 400 ms into sign
  engine.playSequence(liveSeq, CLIPS_MAP, { serverNowMs: baseEpoch + 7500 })
  engine.stepFrame(0.4, 400)
  assert.equal(events[events.length - 1]?.mode, "active")
  assert.ok(Math.abs((weights.get("happy") ?? 0) - 0.8) < 1e-5)

  // Speaker switch (speaker_epoch 7 -> 8) MUST cancel immediately mid-clip!
  const cancelledSpeaker = engine.invalidateLiveContext({
    roomEpoch: 2,
    speakerEpoch: 8,
    sessionActive: true,
  })
  assert.equal(cancelledSpeaker, true)
  assert.equal(events[events.length - 1]?.mode, "neutral")
  assert.equal(events[events.length - 1]?.reason, "speaker_changed")
  assert.ok(nodes.get("rightUpperArm").quaternion.angleTo(neutralRight) < 1e-3)
  assert.equal(weights.get("happy"), 0)

  // Session end MUST cancel immediately mid-clip!
  engine.playSequence(liveSeq, CLIPS_MAP, { serverNowMs: baseEpoch + 7500 })
  engine.stepFrame(0.3, 300)
  assert.equal(events[events.length - 1]?.mode, "active")
  const cancelledSession = engine.invalidateLiveContext({ sessionActive: false })
  assert.equal(cancelledSession, true)
  assert.equal(events[events.length - 1]?.reason, "session_ended")
  assert.equal(weights.get("happy"), 0)

  // room_epoch change (worker restart 2 -> 3) MUST cancel mid-clip, and stale room_epoch is rejected!
  engine.playSequence(liveSeq, CLIPS_MAP, { serverNowMs: baseEpoch + 7500 })
  engine.stepFrame(0.3, 300)
  const cancelledRoom = engine.invalidateLiveContext({ roomEpoch: 3 })
  assert.equal(cancelledRoom, true)
  assert.equal(events[events.length - 1]?.reason, "room_epoch_changed")

  const staleRoomSeq = { ...liveSeq, room_epoch: 1, seq: 999 }
  assert.equal(
    shouldAcceptLiveSequence(staleRoomSeq, liveSeq, baseEpoch + 1000).reason,
    "stale_room_epoch"
  )
  const newerRoomSeq = { ...liveSeq, room_epoch: 3, speaker_epoch: 1, seq: 1 }
  assert.equal(
    shouldAcceptLiveSequence(newerRoomSeq, liveSeq, baseEpoch + 1000).accept,
    true
  )
})
