export { AvatarPlayer } from "./avatar-player"
export type { AvatarPlayerProps } from "./avatar-player"
export {
  AVATAR_CATALOG,
  AVATAR_STATUS_META,
  SUPPORTED_RIG_VERSION,
  resolveEffectiveAvatarStatus,
  validateCanonicalClip,
} from "./contracts"
export type {
  AvatarAssetSpec,
  AvatarEngineState,
  AvatarRigDiagnostics,
  AvatarTranslationStatus,
  CanonicalBoneTrack,
  CanonicalClipData,
  CanonicalExpressionTrack,
  ClipValidationResult,
} from "./contracts"
export {
  DEFAULT_NEUTRAL_FADE_MS,
  DIRECT_JOIN_GAP_TOLERANCE_MS,
  ISSUE_27_TRANSITION_PRESETS,
  buildCueSequenceFromClips,
  buildCueSequenceFromLivePlan,
  buildCueSequenceFromStudioManifest,
  estimateBoundaryPoseDistanceDeg,
  evaluateCueSequenceAt,
  quaternionAngleDeg,
  resolveDirectJoinTransitionMs,
  resolveNeutralFadeMs,
  shouldAcceptLiveSequence,
  smoothstep,
} from "./cue-sequencer"
export type {
  AvatarCueSequence,
  CueBlendInstruction,
  CueEvaluationResult,
  CueSequenceClipsMap,
  EvaluateCueSequenceOptions,
  LiveAnimationPlanInput,
  LivePlanCueInput,
  QuaternionTuple,
  SequencedCueItem,
  StudioManifestCueInput,
  StudioManifestInput,
} from "./cue-sequencer"
export { parseGlbAnimationClip } from "./glb-clip-loader"
export type { GlbParseResult, GlbParseSuccess } from "./glb-clip-loader"
export {
  INVALID_RIG_SAMPLE_CLIP,
  NEUTRAL_POSE_ROTATIONS,
  RIG_DIAGNOSTIC_CLIP,
} from "./rig-diagnostic-clip"
export type { SequenceCueChangeEvent } from "./vrm-engine"
