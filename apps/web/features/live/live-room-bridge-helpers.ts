/**
 * LIVE ROOM BRIDGE HELPERS (WBS S2-12)
 *
 * Pure, DOM-free helpers that bridge ServerMeetingSnapshot, LiveKit DataChannel
 * chat/bot packets, clip cache readiness, and honest Live UI presentation so
 * every edge case can be verified deterministically in Node.
 */

import type { SequenceCueChangeEvent } from "@/features/avatar/vrm-engine"
import type { ApiResult } from "@/features/api/client"
import type {
  LiveChatMessage,
  LiveRole,
  LiveTranslationStatus,
} from "./contracts"
import { LIVE_STATUS_META, MAX_CHAT_LENGTH } from "./contracts"
import type {
  LiveAnimationPlanPayload,
  LiveDataChannelState,
  LiveSnapshotSyncInput,
  LiveTurnIndicator,
} from "./live-datachannel"
import type {
  LiveKitConnectionStatus,
  LiveKitRoomController,
  LocalMediaState,
  RemoteMediaParticipant,
} from "./livekit-room-controller"
import type {
  ServerMeetingSnapshot,
  ServerSnapshotParticipant,
  SetActiveSpeakerResponse,
} from "./meetings-api"
import type { StudioClipLoadStatus } from "@/features/studio/studio-player-sync"

export const LIVE_CHAT_TOPIC = "chat.message"
export const LIVE_CHAT_MAX_BYTES = 4096

export interface LiveChatWirePayload {
  schema_version: 1
  id: string
  text: string
  sent_at: string
}

function formatIsoClock(iso: string): string {
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) {
    const now = new Date()
    return `${String(now.getHours()).padStart(2, "0")}.${String(now.getMinutes()).padStart(2, "0")}`
  }
  return `${String(parsed.getHours()).padStart(2, "0")}.${String(parsed.getMinutes()).padStart(2, "0")}`
}

export function encodeLiveChatPacket(params: {
  id: string
  text: string
  sentAtIso?: string
}): Uint8Array | null {
  const trimmedText = params.text.trim()
  const cleanId = params.id.trim()
  if (!cleanId || !trimmedText || trimmedText.length > MAX_CHAT_LENGTH) {
    return null
  }
  const payload: LiveChatWirePayload = {
    schema_version: 1,
    id: cleanId,
    text: trimmedText,
    sent_at: params.sentAtIso ?? new Date().toISOString(),
  }
  const bytes = new TextEncoder().encode(JSON.stringify(payload))
  if (bytes.byteLength === 0 || bytes.byteLength > LIVE_CHAT_MAX_BYTES) {
    return null
  }
  return bytes
}

export type VerifiedLiveRemoteParticipant = Pick<
  RemoteMediaParticipant,
  "identity" | "name"
>

function resolveVerifiedLiveDisplayName(
  identity: string,
  roster: readonly ServerSnapshotParticipant[],
  remoteParticipants?: readonly VerifiedLiveRemoteParticipant[]
): string | null {
  const idLower = identity.trim().toLowerCase()
  if (!idLower) return null

  const member = roster.find(
    (entry) => entry.id.trim().toLowerCase() === idLower
  )
  const rosterName = member?.display_name?.trim()
  if (rosterName) return rosterName

  const remote = remoteParticipants?.find(
    (entry) => entry.identity.trim().toLowerCase() === idLower
  )
  const remoteName = remote?.name?.trim()
  if (remoteName && remoteName.toLowerCase() !== idLower) {
    return remoteName
  }

  return null
}

export function decodeLiveChatPacket(params: {
  payload: Uint8Array
  publisherIdentity: string | null | undefined
  roster: readonly ServerSnapshotParticipant[]
  remoteParticipants?: readonly VerifiedLiveRemoteParticipant[]
  botIdentity?: string | null
}): LiveChatMessage | null {
  if (
    params.payload.byteLength === 0 ||
    params.payload.byteLength > LIVE_CHAT_MAX_BYTES
  ) {
    return null
  }
  const publisherId = params.publisherIdentity?.trim() ?? ""
  if (!publisherId) {
    return null
  }
  const publisherLower = publisherId.toLowerCase()
  if (
    publisherLower.startsWith("rs-bot-") ||
    (params.botIdentity &&
      publisherLower === params.botIdentity.trim().toLowerCase())
  ) {
    return null
  }

  let parsed: unknown
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(
      params.payload
    )
    parsed = JSON.parse(text)
  } catch {
    return null
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return null
  }
  const rec = parsed as Record<string, unknown>
  if (rec.schema_version !== 1) return null
  if (typeof rec.id !== "string" || rec.id.trim().length === 0) return null
  if (typeof rec.text !== "string") return null
  const cleanText = rec.text.trim()
  if (cleanText.length === 0 || cleanText.length > MAX_CHAT_LENGTH) {
    return null
  }

  // Always derive sender display name from verified publisherIdentity + server roster
  // (falling back to LiveKit JWT-signed participant name if snapshot is delayed),
  // and keep host role strictly tied to authoritative server roster.
  const member = params.roster.find(
    (entry) => entry.id.trim().toLowerCase() === publisherLower
  )
  const senderName =
    resolveVerifiedLiveDisplayName(
      publisherId,
      params.roster,
      params.remoteParticipants
    ) ?? "Peserta"
  const senderRole: LiveRole = member?.role === "host" ? "host" : "participant"
  const sentAtIso =
    typeof rec.sent_at === "string" ? rec.sent_at : new Date().toISOString()

  return {
    id: rec.id.trim(),
    senderId: publisherLower,
    senderName,
    senderRole,
    text: cleanText,
    sentAtLabel: formatIsoClock(sentAtIso),
  }
}

export function reconcileChatMessageSenders(
  messages: readonly LiveChatMessage[],
  roster: readonly ServerSnapshotParticipant[],
  remoteParticipants?: readonly VerifiedLiveRemoteParticipant[]
): LiveChatMessage[] {
  let changed = false
  const next = messages.map((msg) => {
    const senderLower = msg.senderId.trim().toLowerCase()
    if (!senderLower) return msg
    const member = roster.find(
      (entry) => entry.id.trim().toLowerCase() === senderLower
    )
    const resolvedName =
      msg.senderName === "Peserta"
        ? resolveVerifiedLiveDisplayName(senderLower, roster, remoteParticipants)
        : member?.display_name?.trim() || null
    const nextName = resolvedName || msg.senderName
    const nextRole: LiveRole = member
      ? member.role === "host"
        ? "host"
        : "participant"
      : msg.senderRole
    if (nextName === msg.senderName && nextRole === msg.senderRole) {
      return msg
    }
    changed = true
    return {
      ...msg,
      senderName: nextName,
      senderRole: nextRole,
    }
  })
  return changed ? next : (messages as LiveChatMessage[])
}

function parseSnapshotAnimationPlan(
  raw: unknown
): LiveAnimationPlanPayload | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null
  const rec = raw as Record<string, unknown>
  if (
    typeof rec.segment_id !== "string" ||
    typeof rec.library_version !== "string" ||
    typeof rec.rig_version !== "string" ||
    typeof rec.starts_at !== "string" ||
    typeof rec.expires_at !== "string" ||
    !Array.isArray(rec.cues)
  ) {
    return null
  }
  const cues: LiveAnimationPlanPayload["cues"] = []
  for (const item of rec.cues) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue
    const c = item as Record<string, unknown>
    if (
      typeof c.clip_id !== "string" ||
      typeof c.at_ms !== "number" ||
      typeof c.duration_ms !== "number"
    ) {
      continue
    }
    cues.push({
      clip_id: c.clip_id.trim(),
      at_ms: Math.round(c.at_ms),
      duration_ms: Math.round(c.duration_ms),
      transition_ms:
        typeof c.transition_ms === "number" && Number.isFinite(c.transition_ms)
          ? Math.max(0, Math.round(c.transition_ms))
          : 0,
    })
  }
  if (cues.length === 0) return null
  return {
    segment_id: rec.segment_id.trim().toLowerCase(),
    library_version: rec.library_version.trim(),
    rig_version: rec.rig_version.trim(),
    starts_at: rec.starts_at,
    expires_at: rec.expires_at,
    cues,
  }
}

export function toLiveSnapshotSyncInput(
  snapshot: ServerMeetingSnapshot
): LiveSnapshotSyncInput {
  return {
    room_id: snapshot.room_id,
    bot_identity: snapshot.bot_identity,
    server_now: snapshot.server_now,
    room_epoch: snapshot.room_epoch,
    speaker_epoch: snapshot.speaker_epoch,
    last_seq: snapshot.last_seq,
    active_speaker_id: snapshot.active_speaker_id,
    status: snapshot.status,
    reason: snapshot.reason,
    recent_segments: (snapshot.recent_segments ?? []).map((seg) => {
      const rawMode: string | null = seg.mode
      const normalizedMode:
        | "supported"
        | "partial"
        | "text_only"
        | "unrecognized"
        | null =
        rawMode === "signing"
          ? "supported"
          : rawMode === "supported" ||
              rawMode === "partial" ||
              rawMode === "text_only" ||
              rawMode === "unrecognized" ||
              rawMode === null
            ? rawMode
            : "text_only"
      return {
        segment_id: seg.segment_id,
        seq: seg.seq,
        text_id: seg.text_id,
        spoken_end_at: seg.spoken_end_at,
        speaker_id: seg.speaker_id,
        speaker_epoch: seg.speaker_epoch,
        mode: normalizedMode,
        animation_plan: parseSnapshotAnimationPlan(seg.animation_plan),
      }
    }),
  }
}

export function shouldAdvanceLiveQueueOnCueEvent(
  event: SequenceCueChangeEvent
): boolean {
  if (event.mode !== "neutral") return false
  return (
    event.reason === "completed" ||
    event.reason === "expired" ||
    event.reason === "cancelled" ||
    event.reason === "missing_clip"
  )
}

export interface LiveAvatarPresentation {
  effectiveStatus: LiveTranslationStatus
  badgeLabel: string
  badgeTone: (typeof LIVE_STATUS_META)[LiveTranslationStatus]["tone"]
  turnIndicator: LiveTurnIndicator
  avatarHelperText: string
  subtitleSpeakerName: string
  subtitleText: string | null
  subtitleSegmentId: string | null
  isDisrupted: boolean
}

export function resolveLiveAvatarPresentation(params: {
  isServerMeeting: boolean
  dcState: LiveDataChannelState | null
  roster: readonly ServerSnapshotParticipant[]
  remoteParticipants?: readonly VerifiedLiveRemoteParticipant[]
  fallbackStatus: LiveTranslationStatus
  fallbackSegment: {
    segment_id: string
    text_id: string
    speaker_name: string
  }
  activeSequenceClipStatuses: ReadonlyArray<StudioClipLoadStatus | undefined>
  avatarEngineFallback: boolean
}): LiveAvatarPresentation {
  if (!params.isServerMeeting || !params.dcState) {
    const meta = LIVE_STATUS_META[params.fallbackStatus]
    return {
      effectiveStatus: params.fallbackStatus,
      badgeLabel: meta.label,
      badgeTone: meta.tone,
      turnIndicator: {
        state: params.fallbackStatus === "disrupted" ? "disrupted" : "idle",
        label:
          params.fallbackStatus === "disrupted"
            ? "Penerjemahan terganggu"
            : "Mode pratinjau lokal",
        helper: meta.helper,
        tone: params.fallbackStatus === "disrupted" ? "error" : "waiting",
      },
      avatarHelperText: params.avatarEngineFallback
        ? "Tampilan 3D tidak tersedia pada perangkat ini. Subtitle Bahasa Indonesia tetap ditampilkan."
        : meta.helper,
      subtitleSpeakerName: params.fallbackSegment.speaker_name,
      subtitleText:
        params.fallbackStatus === "idle"
          ? null
          : params.fallbackStatus === "disrupted"
            ? null
            : params.fallbackSegment.text_id,
      subtitleSegmentId:
        params.fallbackStatus === "idle"
          ? null
          : params.fallbackSegment.segment_id,
      isDisrupted: params.fallbackStatus === "disrupted",
    }
  }

  const { dcState } = params
  const latestCaption =
    dcState.captions.length > 0
      ? dcState.captions[dcState.captions.length - 1]
      : null

  const resolveSpeakerName = (speakerId: string | null): string => {
    if (!speakerId) return "Pembicara Aktif"
    return (
      resolveVerifiedLiveDisplayName(
        speakerId,
        params.roster,
        params.remoteParticipants
      ) ?? "Pembicara Aktif"
    )
  }

  const hasActiveSeq = Boolean(dcState.activeSequence)
  const hasMissingOrInvalidClip =
    hasActiveSeq &&
    params.activeSequenceClipStatuses.length > 0 &&
    params.activeSequenceClipStatuses.every(
      (st) =>
        st === "missing" ||
        st === "rig_mismatch" ||
        st === "invalid" ||
        st === "error"
    )
  const isClipStillLoading =
    hasActiveSeq &&
    params.activeSequenceClipStatuses.some((st) => st === "loading")

  let effectiveStatus: LiveTranslationStatus = dcState.status
  if (hasMissingOrInvalidClip && effectiveStatus === "signing") {
    effectiveStatus = "text_only"
  } else if (isClipStillLoading && effectiveStatus === "signing") {
    effectiveStatus = "translating"
  }

  const meta = LIVE_STATUS_META[effectiveStatus]
  let avatarHelperText = dcState.turnIndicator.helper
  if (params.avatarEngineFallback) {
    avatarHelperText =
      "Tampilan 3D tidak tersedia pada perangkat ini. Subtitle Bahasa Indonesia dan audio/video tetap berjalan."
  } else if (hasMissingOrInvalidClip) {
    avatarHelperText =
      "Klip gerakan BISINDO tidak tersedia atau rig tidak cocok. Avatar berada di posisi netral dan subtitle tetap tampil."
  } else if (effectiveStatus === "text_only") {
    avatarHelperText =
      dcState.reason === "late_segment"
        ? "Batas waktu antrean isyarat terlewati. Subtitle Bahasa Indonesia tetap ditampilkan dengan avatar netral."
        : "Padanan isyarat belum tersedia untuk kalimat ini. Subtitle Bahasa Indonesia tetap ditampilkan."
  } else if (effectiveStatus === "signing") {
    avatarHelperText = "Memperagakan isyarat BISINDO selaras dengan ucapan aktif."
  }

  const subtitleSpeakerName = latestCaption
    ? resolveSpeakerName(latestCaption.speakerId)
    : resolveSpeakerName(dcState.activeSpeakerId)

  const subtitleText =
    latestCaption && latestCaption.textId.trim().length > 0
      ? latestCaption.textId
      : null

  return {
    effectiveStatus,
    badgeLabel: meta.label,
    badgeTone: meta.tone,
    turnIndicator: dcState.turnIndicator,
    avatarHelperText,
    subtitleSpeakerName,
    subtitleText,
    subtitleSegmentId: latestCaption?.segmentId ?? null,
    isDisrupted: effectiveStatus === "disrupted",
  }
}

/**
 * Per-meeting local media intent tracker (PR #50 review #1):
 * Initializes once per meetingId from Pre-Join selection, then preserves the
 * user's latest in-room mic/camera toggles across ticket replacement so muted
 * devices are never re-enabled even momentarily.
 */
export interface LiveMeetingMediaIntent {
  meetingId: string
  micEnabled: boolean
  cameraEnabled: boolean
  audioDeviceId?: string
  videoDeviceId?: string
}

export interface PrejoinMediaSnapshot {
  micEnabled: boolean
  cameraEnabled: boolean
  audioDeviceId?: string | null
  videoDeviceId?: string | null
}

export function resolveMeetingMediaIntent(
  current: LiveMeetingMediaIntent | null,
  meetingId: string,
  prejoin: PrejoinMediaSnapshot | null
): LiveMeetingMediaIntent {
  if (current && current.meetingId === meetingId) {
    return current
  }
  return {
    meetingId,
    micEnabled: Boolean(prejoin?.micEnabled),
    cameraEnabled: Boolean(prejoin?.cameraEnabled),
    audioDeviceId: prejoin?.audioDeviceId || undefined,
    videoDeviceId: prejoin?.videoDeviceId || undefined,
  }
}

export type LiveMeetingMediaIntentPatch = Partial<
  Omit<LiveMeetingMediaIntent, "meetingId">
>

export interface LiveMediaToggleSeqTracker {
  mic: number
  camera: number
}

export function createLiveMediaToggleSeqTracker(): LiveMediaToggleSeqTracker {
  return { mic: 0, camera: 0 }
}

export function updateMeetingMediaIntent(
  current: LiveMeetingMediaIntent,
  patch: LiveMeetingMediaIntentPatch
): LiveMeetingMediaIntent {
  return {
    ...current,
    ...patch,
  }
}

export interface EffectiveLiveMediaState {
  usingLiveKitMedia: boolean
  micEnabled: boolean
  cameraEnabled: boolean
  screenActive: boolean
  screenShareDisabled: boolean
}

/**
 * Strictly separates server meeting media indicators from local preview
 * `useMediaDevices` state so transport reconnects never read reset preview
 * state or fall back to local getUserMedia controls.
 */
export function resolveEffectiveLiveMediaState(params: {
  isServerMeeting: boolean
  livekitStatus: LiveKitConnectionStatus
  localLiveKitMedia: Pick<
    LocalMediaState,
    "micEnabled" | "cameraEnabled" | "screenEnabled"
  >
  serverMediaIntent: LiveMeetingMediaIntent | null
  previewMedia: {
    micEnabled: boolean
    cameraEnabled: boolean
    screenActive: boolean
  }
}): EffectiveLiveMediaState {
  if (!params.isServerMeeting) {
    return {
      usingLiveKitMedia: false,
      micEnabled: params.previewMedia.micEnabled,
      cameraEnabled: params.previewMedia.cameraEnabled,
      screenActive: params.previewMedia.screenActive,
      screenShareDisabled: false,
    }
  }

  const usingLiveKitMedia = params.livekitStatus === "connected"
  if (usingLiveKitMedia) {
    return {
      usingLiveKitMedia: true,
      micEnabled: params.localLiveKitMedia.micEnabled,
      cameraEnabled: params.localLiveKitMedia.cameraEnabled,
      screenActive: params.localLiveKitMedia.screenEnabled,
      screenShareDisabled: false,
    }
  }

  return {
    usingLiveKitMedia: false,
    micEnabled:
      params.serverMediaIntent?.micEnabled ??
      params.localLiveKitMedia.micEnabled,
    cameraEnabled:
      params.serverMediaIntent?.cameraEnabled ??
      params.localLiveKitMedia.cameraEnabled,
    screenActive: false,
    screenShareDisabled: true,
  }
}

export type LiveMediaToggleOutcome =
  | {
      route: "livekit"
      ok: boolean
      stale: boolean
      intentPatch: LiveMeetingMediaIntentPatch | null
      nextIntent: LiveMeetingMediaIntent
      announcement: string | null
    }
  | {
      route: "queued_for_reconnect"
      ok: true
      stale: false
      intentPatch: LiveMeetingMediaIntentPatch
      nextIntent: LiveMeetingMediaIntent
      announcement: string
    }
  | {
      route: "blocked_reconnecting"
      ok: false
      stale: false
      intentPatch: null
      nextIntent: LiveMeetingMediaIntent
      announcement: string
    }
  | {
      route: "preview"
      ok: true
      stale: boolean
      intentPatch: LiveMeetingMediaIntentPatch | null
      nextIntent: LiveMeetingMediaIntent
      announcement: null
    }

function buildDeviceIntentPatch(
  kind: "mic" | "camera",
  enabled: boolean,
  deviceId?: string
): LiveMeetingMediaIntentPatch {
  return kind === "mic"
    ? { micEnabled: enabled, audioDeviceId: deviceId }
    : { cameraEnabled: enabled, videoDeviceId: deviceId }
}

/**
 * Coordinates mic/camera/screen toggle actions.
 * - Merges ONLY the changed device's fields into the latest live intent via
 *   `commitIntentPatch`, preventing overlapping mic/camera toggles from
 *   overwriting each other with stale snapshots.
 * - Tracks per-device sequence numbers so late-settling responses never
 *   clobber a newer toggle on the same device.
 * - On server meetings, preview `useMediaDevices` (`getUserMedia`/`getDisplayMedia`)
 *   is NEVER invoked, even during `reconnecting` or `disconnected`.
 */
export async function dispatchLiveMediaToggle(params: {
  kind: "mic" | "camera" | "screen"
  isServerMeeting: boolean
  livekitStatus: LiveKitConnectionStatus
  currentEnabled: boolean
  deviceId?: string
  getIntent: () => LiveMeetingMediaIntent
  commitIntentPatch: (
    patch: LiveMeetingMediaIntentPatch
  ) => LiveMeetingMediaIntent
  seqTracker: LiveMediaToggleSeqTracker
  liveKitController: Pick<
    LiveKitRoomController,
    "setMicEnabled" | "setCameraEnabled" | "setScreenShareEnabled"
  > &
    Partial<
      Pick<
        LiveKitRoomController,
        "getConnectionStatus" | "getLocalMediaState"
      >
    > | null
  previewMedia: {
    toggleMic: () => Promise<void>
    toggleCamera: () => Promise<void>
    toggleScreenShare: () => Promise<void>
  }
}): Promise<LiveMediaToggleOutcome> {
  const nextEnabled = !params.currentEnabled

  if (params.kind === "screen") {
    if (!params.isServerMeeting) {
      await params.previewMedia.toggleScreenShare()
      return {
        route: "preview",
        ok: true,
        stale: false,
        intentPatch: null,
        nextIntent: params.getIntent(),
        announcement: null,
      }
    }
    const connectedController =
      params.livekitStatus === "connected" ? params.liveKitController : null
    if (!connectedController) {
      return {
        route: "blocked_reconnecting",
        ok: false,
        stale: false,
        intentPatch: null,
        nextIntent: params.getIntent(),
        announcement:
          "Berbagi layar tersedia kembali setelah koneksi ruang pulih.",
      }
    }
    const ok = await connectedController.setScreenShareEnabled(nextEnabled)
    return {
      route: "livekit",
      ok,
      stale: false,
      intentPatch: null,
      nextIntent: params.getIntent(),
      announcement:
        !ok && nextEnabled
          ? "Berbagi layar dibatalkan atau tidak diizinkan oleh browser."
          : null,
    }
  }

  const deviceKind = params.kind
  const requestSeq = (params.seqTracker[deviceKind] += 1)
  const isLatest = () => params.seqTracker[deviceKind] === requestSeq

  if (!params.isServerMeeting) {
    if (deviceKind === "mic") {
      await params.previewMedia.toggleMic()
    } else {
      await params.previewMedia.toggleCamera()
    }
    if (!isLatest()) {
      return {
        route: "preview",
        ok: true,
        stale: true,
        intentPatch: null,
        nextIntent: params.getIntent(),
        announcement: null,
      }
    }
    const patch = buildDeviceIntentPatch(
      deviceKind,
      nextEnabled,
      params.deviceId
    )
    const nextIntent = params.commitIntentPatch(patch)
    return {
      route: "preview",
      ok: true,
      stale: false,
      intentPatch: patch,
      nextIntent,
      announcement: null,
    }
  }

  const connectedController =
    params.livekitStatus === "connected" ? params.liveKitController : null

  if (!connectedController) {
    const patch = buildDeviceIntentPatch(
      deviceKind,
      nextEnabled,
      params.deviceId
    )
    const nextIntent = params.commitIntentPatch(patch)
    return {
      route: "queued_for_reconnect",
      ok: true,
      stale: false,
      intentPatch: patch,
      nextIntent,
      announcement:
        deviceKind === "mic"
          ? "Pilihan mikrofon akan diterapkan otomatis saat koneksi ruang pulih."
          : "Pilihan kamera akan diterapkan otomatis saat koneksi ruang pulih.",
    }
  }

  if (!nextEnabled) {
    params.commitIntentPatch(
      buildDeviceIntentPatch(deviceKind, false, params.deviceId)
    )
  }

  const ok =
    deviceKind === "mic"
      ? await connectedController.setMicEnabled(nextEnabled, params.deviceId)
      : await connectedController.setCameraEnabled(nextEnabled, params.deviceId)

  if (!isLatest()) {
    // Late response superseded by a newer toggle on the same device.
    // Never overwrite the newer intent; if LiveKit is still connected and this
    // late completion flipped the track away from the newer intent, reconcile it.
    const latestIntent = params.getIntent()
    if (
      ok &&
      connectedController.getConnectionStatus?.() === "connected"
    ) {
      const latestDesired =
        deviceKind === "mic"
          ? latestIntent.micEnabled
          : latestIntent.cameraEnabled
      const liveState = connectedController.getLocalMediaState?.()
      const currentLive =
        deviceKind === "mic"
          ? liveState?.micEnabled
          : liveState?.cameraEnabled
      if (
        latestDesired !== nextEnabled &&
        (currentLive === undefined || currentLive !== latestDesired)
      ) {
        if (deviceKind === "mic") {
          await connectedController.setMicEnabled(
            latestDesired,
            latestIntent.audioDeviceId
          )
        } else {
          await connectedController.setCameraEnabled(
            latestDesired,
            latestIntent.videoDeviceId
          )
        }
      }
    }
    return {
      route: "livekit",
      ok,
      stale: true,
      intentPatch: null,
      nextIntent: latestIntent,
      announcement: null,
    }
  }

  let appliedPatch: LiveMeetingMediaIntentPatch | null = null
  let nextIntent = params.getIntent()
  if (ok) {
    appliedPatch = buildDeviceIntentPatch(
      deviceKind,
      nextEnabled,
      params.deviceId
    )
    nextIntent = params.commitIntentPatch(appliedPatch)
  }

  return {
    route: "livekit",
    ok,
    stale: false,
    intentPatch: appliedPatch,
    nextIntent,
    announcement: ok
      ? null
      : deviceKind === "mic"
        ? "Gagal mengubah status mikrofon pada koneksi LiveKit. Periksa izin browser Anda."
        : "Gagal mengubah status kamera pada koneksi LiveKit. Periksa izin browser Anda.",
  }
}

/**
 * Reconciles queued mic/camera intent to LiveKit after connect/reconnect.
 * Participates in per-device `seqTracker` ordering, re-reads live `getIntent()`
 * and `controller.getLocalMediaState()` before each device step, and checks
 * `isControllerActive` + connection status before and after every await so
 * delayed device promises never override newer user toggles or touch stale
 * controllers.
 */
export async function applyServerMediaIntentOnReconnect(params: {
  controller: Pick<
    LiveKitRoomController,
    "getLocalMediaState" | "setMicEnabled" | "setCameraEnabled"
  > &
    Partial<Pick<LiveKitRoomController, "getConnectionStatus">>
  getIntent: () => LiveMeetingMediaIntent
  seqTracker: LiveMediaToggleSeqTracker
  isControllerActive?: () => boolean
}): Promise<{ cameraApplied: boolean; micApplied: boolean }> {
  const isActive = () => {
    if (params.isControllerActive && !params.isControllerActive()) return false
    const status = params.controller.getConnectionStatus?.()
    if (status !== undefined && status !== "connected") return false
    return true
  }

  const initialSeqSnapshot: LiveMediaToggleSeqTracker = {
    mic: params.seqTracker.mic,
    camera: params.seqTracker.camera,
  }

  const reconcileDevice = async (
    deviceKind: "camera" | "mic"
  ): Promise<boolean> => {
    if (!isActive()) return false
    // If a user toggle already took ownership of this device after reconnect
    // reconciliation started, skip to avoid racing or overriding it.
    if (params.seqTracker[deviceKind] !== initialSeqSnapshot[deviceKind]) {
      return false
    }

    const latestIntent = params.getIntent()
    const currentLocal = params.controller.getLocalMediaState()
    const desiredEnabled =
      deviceKind === "camera"
        ? latestIntent.cameraEnabled
        : latestIntent.micEnabled
    const currentEnabled =
      deviceKind === "camera"
        ? currentLocal.cameraEnabled
        : currentLocal.micEnabled
    const deviceId =
      deviceKind === "camera"
        ? latestIntent.videoDeviceId
        : latestIntent.audioDeviceId

    if (currentEnabled === desiredEnabled) {
      return false
    }

    const requestSeq = (params.seqTracker[deviceKind] += 1)
    const ok =
      deviceKind === "camera"
        ? await params.controller.setCameraEnabled(desiredEnabled, deviceId)
        : await params.controller.setMicEnabled(desiredEnabled, deviceId)

    if (!isActive()) {
      return false
    }

    if (params.seqTracker[deviceKind] !== requestSeq) {
      // A newer toggle arrived for this same device while reconnect awaited.
      // If this stale call succeeded and left LiveKit out of sync with the
      // newer intent, reconcile back without mutating intent.
      const postIntent = params.getIntent()
      const postDesired =
        deviceKind === "camera"
          ? postIntent.cameraEnabled
          : postIntent.micEnabled
      const postLocal = params.controller.getLocalMediaState()
      const postCurrent =
        deviceKind === "camera"
          ? postLocal.cameraEnabled
          : postLocal.micEnabled
      if (ok && postDesired !== desiredEnabled && postCurrent !== postDesired) {
        if (deviceKind === "camera") {
          await params.controller.setCameraEnabled(
            postDesired,
            postIntent.videoDeviceId
          )
        } else {
          await params.controller.setMicEnabled(
            postDesired,
            postIntent.audioDeviceId
          )
        }
      }
      return false
    }

    return ok
  }

  const cameraApplied = await reconcileDevice("camera")
  const micApplied = await reconcileDevice("mic")

  return { cameraApplied, micApplied }
}

/**
 * Active speaker API response evaluator (PR #50 review #2):
 * Distinguishes HTTP 200 with accepted=false from accepted=true so Host never
 * hears a false aria-live success announcement and always resyncs snapshot.
 */
export type SpeakerFloorActionOutcome =
  | {
      kind: "accepted"
      notice: null
      announcement: string
      shouldSyncSnapshot: true
    }
  | {
      kind: "rejected"
      notice: string
      announcement: string
      shouldSyncSnapshot: true
    }
  | {
      kind: "error"
      notice: string
      announcement: string
      shouldSyncSnapshot: false
    }

export function evaluateSpeakerFloorResponse(
  result: ApiResult<SetActiveSpeakerResponse>,
  targetId: string | null
): SpeakerFloorActionOutcome {
  if (!result.ok) {
    return {
      kind: "error",
      notice: result.message,
      announcement: result.message,
      shouldSyncSnapshot: false,
    }
  }

  if (result.data.accepted !== true) {
    const notice = targetId
      ? "Permintaan memberi giliran pembicara ditolak server. Menyinkronkan status ruang terbaru."
      : "Permintaan mencabut giliran pembicara ditolak server. Menyinkronkan status ruang terbaru."
    return {
      kind: "rejected",
      notice,
      announcement: notice,
      shouldSyncSnapshot: true,
    }
  }

  return {
    kind: "accepted",
    notice: null,
    announcement: targetId
      ? "Giliran pembicara aktif diperbarui."
      : "Giliran pembicara aktif dicabut.",
    shouldSyncSnapshot: true,
  }
}

/**
 * Server chat publish coordinator (PR #50 review #3):
 * Ensures draft text is preserved and no fake message is appended when offline
 * or when LiveKit DataChannel publish fails (returns false or rejects).
 */
export type LiveChatSendOutcome =
  | {
      ok: true
      message: LiveChatMessage
    }
  | {
      ok: false
      error: string
      retryable: boolean
      preservedDraft: string
    }

export async function dispatchLiveChatMessage(params: {
  draft: string
  isServerMeeting: boolean
  isConnected: boolean
  publishPacket?: (payload: Uint8Array) => Promise<boolean>
  messageId: string
  senderId: string
  senderName: string
  senderRole: LiveRole
  nowMs: number
  sentAtLabel: string
}): Promise<LiveChatSendOutcome> {
  const trimmed = params.draft.trim()
  if (!trimmed) {
    return {
      ok: false,
      error: "Tulis pesan terlebih dahulu sebelum mengirim.",
      retryable: false,
      preservedDraft: params.draft,
    }
  }
  if (trimmed.length > MAX_CHAT_LENGTH) {
    return {
      ok: false,
      error: `Pesan chat maksimal ${MAX_CHAT_LENGTH} karakter.`,
      retryable: false,
      preservedDraft: params.draft,
    }
  }

  const message: LiveChatMessage = {
    id: params.messageId,
    senderId: params.senderId,
    senderName: params.senderName,
    senderRole: params.senderRole,
    text: trimmed,
    sentAtLabel: params.sentAtLabel,
  }

  if (!params.isServerMeeting) {
    return { ok: true, message }
  }

  if (!params.isConnected || !params.publishPacket) {
    return {
      ok: false,
      error:
        "Koneksi ruang pertemuan sedang tidak tersambung. Pesan belum terkirim, silakan coba kirim lagi.",
      retryable: true,
      preservedDraft: params.draft,
    }
  }

  const packet = encodeLiveChatPacket({
    id: params.messageId,
    text: trimmed,
    sentAtIso: new Date(params.nowMs).toISOString(),
  })
  if (!packet) {
    return {
      ok: false,
      error: "Pesan terlalu panjang untuk dikirim lewat DataChannel.",
      retryable: false,
      preservedDraft: params.draft,
    }
  }

  let published = false
  try {
    published = await params.publishPacket(packet)
  } catch {
    published = false
  }

  if (!published) {
    return {
      ok: false,
      error:
        "Gagal mengirim pesan ke ruang pertemuan. Draf tetap disimpan, silakan coba kirim lagi.",
      retryable: true,
      preservedDraft: params.draft,
    }
  }

  return { ok: true, message }
}
