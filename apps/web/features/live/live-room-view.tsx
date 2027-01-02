"use client"

import Image from "next/image"
import Link from "next/link"
import { useRouter } from "next/navigation"
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from "react"
import {
  AccessibilityIcon,
  Alert,
  Button,
  CameraOffIcon,
  CaptionIcon,
  Card,
  ChatBubbleIcon,
  CopyIcon,
  Dialog,
  HandRaiseIcon,
  MicIcon,
  MicOffIcon,
  PhoneOffIcon,
  RefreshIcon,
  RepeatHandIcon,
  ScreenShareIcon,
  StatusBadge,
  UsersIcon,
  VideoLiveIcon,
  VolumeOffIcon,
  VolumeOnIcon,
} from "@/components/ui"
import { buildLoginRedirectHref } from "@/features/api/client"
import {
  getPreferencesSnapshot,
  getServerPreferencesSnapshot,
  saveLocalPreferences,
  subscribePreferences,
  type AvatarCharacterOption,
} from "@/features/auth/accessibility-preferences"
import {
  getAccountSessionSnapshot,
  getServerAccountSessionSnapshot,
  patchMyProfile,
  refreshAccountSession,
  subscribeAccountSession,
} from "@/features/auth/account-session"
import type { RemoteTrack } from "livekit-client"
import type { SequenceCueChangeEvent } from "@/features/avatar/vrm-engine"
import {
  CHAT_RATE_LIMIT_COUNT,
  CHAT_RATE_LIMIT_WINDOW_MS,
  DEFAULT_LEARNING_CONTEXT,
  getLearningContextMeta,
  getPreviewRoomSamples,
  INITIAL_ROOM_PARTICIPANTS,
  LIVE_STATUS_META,
  MAX_LIVE_PARTICIPANTS,
  resolveFixtureMeetingByCode,
  type LearningContextId,
  type LiveChatMessage,
  type LiveConnectionState,
  type LiveParticipant,
  type LiveRepeatRequest,
  type LiveRole,
  type LiveTranslationStatus,
} from "@/features/live/contracts"
import { LiveAvatarStage } from "@/features/live/live-avatar-stage"
import {
  createLiveDataChannelSession,
  type LiveDataChannelSession,
  type LiveDataChannelState,
} from "@/features/live/live-datachannel"
import { LiveMediaStage } from "@/features/live/live-media-stage"
import {
  LIVE_CHAT_TOPIC,
  applyServerMediaIntentOnReconnect,
  createLiveMediaToggleSeqTracker,
  decodeLiveChatPacket,
  dispatchLiveChatMessage,
  dispatchLiveMediaToggle,
  evaluateSpeakerFloorResponse,
  reconcileChatMessageSenders,
  resolveEffectiveLiveMediaState,
  resolveLiveAvatarPresentation,
  resolveMeetingMediaIntent,
  shouldAdvanceLiveQueueOnCueEvent,
  toLiveSnapshotSyncInput,
  updateMeetingMediaIntent,
  type LiveMediaToggleSeqTracker,
  type LiveMeetingMediaIntent,
  type LiveMeetingMediaIntentPatch,
} from "@/features/live/live-room-bridge-helpers"
import {
  EMPTY_LOCAL_MEDIA_STATE,
  createLiveKitRoomController,
  type LiveKitConnectionStatus,
  type LiveKitRoomController,
  type LocalMediaState,
  type RemoteMediaParticipant,
} from "@/features/live/livekit-room-controller"
import {
  acknowledgeRepeatRequest,
  clearMeetingJoinTicket,
  closeRepeatRequest,
  createRepeatRequest,
  ejectMeetingParticipant,
  endMeeting,
  getMeetingSnapshot,
  isUuidString,
  joinMeeting,
  leaveMeeting,
  loadMeetingJoinTicket,
  resolveMeetingByCode,
  saveMeetingJoinTicket,
  setMeetingActiveSpeaker,
  setMeetingHandRaise,
  type ServerHandRaiseEntry,
  type ServerMeetingSnapshot,
  type ServerRepeatItem,
  type ServerSnapshotParticipant,
  type StoredMeetingJoinTicket,
} from "@/features/live/meetings-api"
import {
  DEFAULT_SNAPSHOT_POLL_MS,
  REPEAT_COOLDOWN_FALLBACK_SECONDS,
  createLiveSeatRecoveryController,
  createSnapshotPollCoordinator,
  generateClientRequestUuid,
  getRepeatStatusCopy,
  mergeServerRosterWithHands,
  reconcileServerRepeatState,
  resolveParticipantsPanelViewState,
  resolveRepeatSubmitGuard,
  toLiveRepeatRequest,
  type LiveSeatRecoveryController,
  type SeatRecoveryOutcome,
  type SnapshotPollCoordinator,
} from "@/features/live/room-controls-helpers"
import {
  loadPrejoinSelection,
  useMediaDevices,
} from "@/features/live/use-media-devices"
import {
  createStudioClipCache,
  type StudioClipCacheSnapshot,
} from "@/features/studio/studio-player-sync"

type SideTab = "chat" | "participants" | "repeat"

export interface LiveRoomViewProps {
  meetingId: string
  code?: string
  initialRole?: LiveRole
}

function formatNowTime(): string {
  const now = new Date()
  const hh = String(now.getHours()).padStart(2, "0")
  const mm = String(now.getMinutes()).padStart(2, "0")
  return `${hh}.${mm}`
}

function formatElapsedClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const hours = Math.floor(safe / 3600)
  const mins = Math.floor((safe % 3600) / 60)
  const secs = safe % 60
  return [hours, mins, secs].map((v) => String(v).padStart(2, "0")).join(":")
}

function createPreviewSimulatedCameraTrack(
  label: string,
  accentHex: string
): { track: RemoteTrack; stop: () => void } | null {
  if (typeof document === "undefined") return null
  const canvas = document.createElement("canvas")
  canvas.width = 320
  canvas.height = 180
  const ctx = canvas.getContext("2d")
  if (!ctx || typeof canvas.captureStream !== "function") return null

  ctx.fillStyle = "#1f192b"
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = accentHex
  ctx.beginPath()
  ctx.arc(160, 74, 34, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = "#ffffff"
  ctx.font = "bold 20px sans-serif"
  ctx.textAlign = "center"
  ctx.textBaseline = "middle"
  ctx.fillText(label.slice(0, 2).toUpperCase(), 160, 74)
  ctx.font = "600 13px sans-serif"
  ctx.fillStyle = "#e6deed"
  ctx.fillText(`Kamera pratinjau: ${label}`, 160, 134)

  const stream = canvas.captureStream(1)
  const track = {
    attach(el: HTMLMediaElement) {
      el.srcObject = stream
      return el
    },
    detach(el?: HTMLMediaElement) {
      if (el && el.srcObject === stream) {
        el.srcObject = null
      }
      return []
    },
  } as unknown as RemoteTrack

  return {
    track,
    stop: () => {
      for (const mediaTrack of stream.getTracks()) {
        mediaTrack.stop()
      }
    },
  }
}

const EMPTY_LIVE_CLIP_SNAPSHOT: StudioClipCacheSnapshot = {
  clipsById: {},
  statusByClipId: {},
  loadingClipIds: [],
  missingClipIds: [],
  mismatchClipIds: [],
}

export function LiveRoomView({
  meetingId,
  code,
  initialRole = "host",
}: LiveRoomViewProps) {
  const router = useRouter()
  const isServerMeeting = isUuidString(meetingId)

  const session = useSyncExternalStore(
    subscribeAccountSession,
    getAccountSessionSnapshot,
    getServerAccountSessionSnapshot
  )
  const prefs = useSyncExternalStore(
    subscribePreferences,
    getPreferencesSnapshot,
    getServerPreferencesSnapshot
  )

  const [joinTicket, setJoinTicket] = useState<StoredMeetingJoinTicket | null>(
    null
  )
  const [serverMeta, setServerMeta] = useState<{
    title: string
    code: string
    contextId: LearningContextId
    role: LiveRole
  } | null>(null)

  const meetingMeta = useMemo(() => {
    if (serverMeta) {
      return {
        meetingId,
        code: serverMeta.code,
        title: serverMeta.title,
        contextId: serverMeta.contextId,
        defaultRole: serverMeta.role,
      }
    }
    if (isServerMeeting) {
      return {
        meetingId,
        code: (code ?? "").trim().toUpperCase() || meetingId.slice(0, 8).toUpperCase(),
        title: "Pertemuan RuangSetara Live",
        contextId: DEFAULT_LEARNING_CONTEXT,
        defaultRole: initialRole,
      }
    }
    return resolveFixtureMeetingByCode(code ?? meetingId)
  }, [code, initialRole, isServerMeeting, meetingId, serverMeta])

  const contextMeta = useMemo(
    () => getLearningContextMeta(meetingMeta.contextId),
    [meetingMeta.contextId]
  )
  const previewSamples = useMemo(
    () => getPreviewRoomSamples(meetingMeta.contextId),
    [meetingMeta.contextId]
  )

  const [role, setRole] = useState<LiveRole>(initialRole)
  const [connectionState, setConnectionState] =
    useState<LiveConnectionState>(() =>
      isServerMeeting ? "reconnecting" : "connected"
    )
  const [translationStatus, setTranslationStatus] =
    useState<LiveTranslationStatus>("idle")
  const [participants, setParticipants] = useState<LiveParticipant[]>(() =>
    isServerMeeting
      ? []
      : INITIAL_ROOM_PARTICIPANTS.map((p) =>
          p.isSelf ? { ...p, role: initialRole } : p
        )
  )
  const [serverSnapshotLoaded, setServerSnapshotLoaded] = useState(false)
  const [serverRoster, setServerRoster] = useState<ServerSnapshotParticipant[]>(
    []
  )
  const serverRosterRef = useRef<ServerSnapshotParticipant[]>([])
  const [serverRaisedHands, setServerRaisedHands] = useState<
    ServerHandRaiseEntry[]
  >([])
  const [snapshotSyncNotice, setSnapshotSyncNotice] = useState<string | null>(
    null
  )

  // LiveKit WebRTC + DataChannel Live v1 + 3D Avatar clip cache state (S2-12)
  const liveKitControllerRef = useRef<LiveKitRoomController | null>(null)
  const dcSessionRef = useRef<LiveDataChannelSession | null>(null)
  const liveClipCacheRef = useRef(createStudioClipCache())
  const [livekitStatus, setLivekitStatus] = useState<LiveKitConnectionStatus>(
    "disconnected"
  )
  const [livekitError, setLivekitError] = useState<string | null>(null)
  const [remoteMediaParticipants, setRemoteMediaParticipants] = useState<
    readonly RemoteMediaParticipant[]
  >([])
  const remoteMediaParticipantsRef = useRef<readonly RemoteMediaParticipant[]>(
    []
  )
  const seatRecoveryControllerRef = useRef<LiveSeatRecoveryController | null>(
    null
  )
  const sessionExitingRef = useRef(false)
  const [sessionExiting, setSessionExiting] = useState(false)
  const [localLiveKitMedia, setLocalLiveKitMedia] = useState<LocalMediaState>(
    EMPTY_LOCAL_MEDIA_STATE
  )
  const [dcState, setDcState] = useState<LiveDataChannelState | null>(null)
  const [liveClipSnapshot, setLiveClipSnapshot] =
    useState<StudioClipCacheSnapshot>(EMPTY_LIVE_CLIP_SNAPSHOT)
  const [avatarEngineFallback, setAvatarEngineFallback] = useState(false)
  const [speakerActionBusyId, setSpeakerActionBusyId] = useState<string | null>(
    null
  )
  const [speakerNotice, setSpeakerNotice] = useState<string | null>(null)

  const serverActiveSpeakerId = dcState?.activeSpeakerId ?? null
  const activeSequenceCues = dcState?.activeSequence?.cues ?? null
  const activeSequenceClipStatuses = useMemo(() => {
    if (!activeSequenceCues) return []
    return activeSequenceCues.map(
      (cue) => liveClipSnapshot.statusByClipId[cue.clip_id]
    )
  }, [activeSequenceCues, liveClipSnapshot.statusByClipId])

  const livePresentation = useMemo(
    () =>
      resolveLiveAvatarPresentation({
        isServerMeeting,
        dcState,
        roster: serverRoster,
        remoteParticipants: isServerMeeting ? remoteMediaParticipants : undefined,
        fallbackStatus: translationStatus,
        fallbackSegment: previewSamples.segment,
        activeSequenceClipStatuses,
        avatarEngineFallback,
      }),
    [
      activeSequenceClipStatuses,
      avatarEngineFallback,
      dcState,
      isServerMeeting,
      previewSamples.segment,
      remoteMediaParticipants,
      serverRoster,
      translationStatus,
    ]
  )

  const activeSegment = useMemo(
    () => ({
      segment_id: livePresentation.subtitleSegmentId ?? previewSamples.segment.segment_id,
      text_id: livePresentation.subtitleText ?? previewSamples.segment.text_id,
      speaker_name: livePresentation.subtitleSpeakerName,
    }),
    [livePresentation, previewSamples.segment]
  )

  const [sampleContextId, setSampleContextId] = useState(meetingMeta.contextId)
  const [chatMessages, setChatMessages] = useState<LiveChatMessage[]>(() =>
    isServerMeeting ? [] : previewSamples.chat
  )
  const [chatDraft, setChatDraft] = useState("")
  const [chatError, setChatError] = useState<string | null>(null)
  const [chatRetryable, setChatRetryable] = useState(false)
  const [chatSending, setChatSending] = useState(false)
  const chatTimestampsRef = useRef<number[]>([])
  const meetingMediaIntentRef = useRef<LiveMeetingMediaIntent | null>(null)
  const mediaToggleSeqRef = useRef<LiveMediaToggleSeqTracker>(
    createLiveMediaToggleSeqTracker()
  )
  const [serverMediaIntentState, setServerMediaIntentState] =
    useState<LiveMeetingMediaIntent | null>(null)

  const getCurrentMeetingMediaIntent = useCallback((): LiveMeetingMediaIntent => {
    const resolved = resolveMeetingMediaIntent(
      meetingMediaIntentRef.current,
      meetingId,
      loadPrejoinSelection()
    )
    meetingMediaIntentRef.current = resolved
    return resolved
  }, [meetingId])

  const commitMeetingMediaIntentPatch = useCallback(
    (patch: LiveMeetingMediaIntentPatch): LiveMeetingMediaIntent => {
      const merged = updateMeetingMediaIntent(
        getCurrentMeetingMediaIntent(),
        patch
      )
      meetingMediaIntentRef.current = merged
      setServerMediaIntentState(merged)
      return merged
    },
    [getCurrentMeetingMediaIntent]
  )

  const [repeatRequests, setRepeatRequests] = useState<LiveRepeatRequest[]>(
    () => (isServerMeeting ? [] : previewSamples.repeatRequests)
  )
  if (sampleContextId !== meetingMeta.contextId) {
    setSampleContextId(meetingMeta.contextId)
    if (!isServerMeeting) {
      setChatMessages(previewSamples.chat)
      setRepeatRequests(previewSamples.repeatRequests)
    }
  }
  const [myActiveRepeat, setMyActiveRepeat] = useState<ServerRepeatItem | null>(
    null
  )
  const myActiveRepeatRef = useRef<ServerRepeatItem | null>(null)
  const closedRepeatArchiveRef = useRef<LiveRepeatRequest[]>([])
  const snapshotCoordinatorRef = useRef<SnapshotPollCoordinator | null>(null)

  const [repeatSubmitting, setRepeatSubmitting] = useState(false)
  const [repeatActionBusyId, setRepeatActionBusyId] = useState<string | null>(
    null
  )
  const [repeatCooldownUntilMs, setRepeatCooldownUntilMs] = useState(0)
  const [cooldownNowMs, setCooldownNowMs] = useState(0)
  const [elapsedSeconds, setElapsedSeconds] = useState<number | null>(null)
  const sessionClockStartRef = useRef<number | null>(null)
  const [repeatNotice, setRepeatNotice] = useState<{
    tone: "info" | "success" | "warning" | "error"
    message: string
    retryMode?: "context" | "general"
  } | null>(null)

  const [handActionBusy, setHandActionBusy] = useState(false)
  const [handError, setHandError] = useState<string | null>(null)
  const [ejectBusy, setEjectBusy] = useState(false)
  const [ejectError, setEjectError] = useState<string | null>(null)
  const [ejectedMessage, setEjectedMessage] = useState<string | null>(null)

  const [liveAnnouncement, setLiveAnnouncement] = useState<string | null>(null)

  const [sidePanelOpen, setSidePanelOpen] = useState(true)
  const [activeTab, setActiveTab] = useState<SideTab>("chat")
  const tabButtonRefs = useRef<Partial<Record<SideTab, HTMLButtonElement | null>>>(
    {}
  )
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false)
  const [qaSimulatorOpen, setQaSimulatorOpen] = useState(false)
  const [simulateTenPreview, setSimulateTenPreview] = useState(false)
  const [simulateNoWebGL, setSimulateNoWebGL] = useState(false)
  const [previewSimulatedRemotes, setPreviewSimulatedRemotes] = useState<
    readonly RemoteMediaParticipant[]
  >([])
  const [copiedCode, setCopiedCode] = useState(false)

  const [endDialogOpen, setEndDialogOpen] = useState(false)
  const [ejectTarget, setEjectTarget] = useState<LiveParticipant | null>(null)
  const [sessionEnded, setSessionEnded] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [ending, setEnding] = useState(false)
  const [endError, setEndError] = useState<string | null>(null)
  const [leaveError, setLeaveError] = useState<string | null>(null)

  const [localAvatarEnabled, setLocalAvatarEnabled] = useState<boolean | null>(
    null
  )
  const [localCaptionsEnabled, setLocalCaptionsEnabled] = useState<
    boolean | null
  >(null)
  const [localSoundEnabled, setLocalSoundEnabled] = useState<boolean | null>(
    null
  )
  const [localAvatarSize, setLocalAvatarSize] = useState<
    "normal" | "large" | null
  >(null)
  const [localCaptionSize, setLocalCaptionSize] = useState<
    "normal" | "large" | null
  >(null)
  const [localPreferredAvatar, setLocalPreferredAvatar] =
    useState<AvatarCharacterOption | null>(null)

  const avatarEnabled = localAvatarEnabled ?? prefs.avatarEnabled
  const captionsEnabled = localCaptionsEnabled ?? prefs.captionsEnabled
  const soundEnabled = localSoundEnabled ?? prefs.soundEnabled
  const avatarSize = localAvatarSize ?? prefs.avatarSize
  const captionSize = localCaptionSize ?? prefs.captionSize
  const preferredAvatar = localPreferredAvatar ?? prefs.preferredAvatar

  const media = useMediaDevices()
  const applyMediaRef = useRef(media.applyMediaRequest)
  const stopAllMediaRef = useRef(media.stopAllMedia)
  const roleRef = useRef<LiveRole>(role)

  useEffect(() => {
    applyMediaRef.current = media.applyMediaRequest
    stopAllMediaRef.current = media.stopAllMedia
  }, [media.applyMediaRequest, media.stopAllMedia])

  useEffect(() => {
    roleRef.current = role
  }, [role])

  useEffect(() => {
    void refreshAccountSession()
  }, [])

  const selfUserId =
    session.profile?.id ?? joinTicket?.identity ?? null

  const getDcSession = useCallback(() => {
    if (!dcSessionRef.current) {
      dcSessionRef.current = createLiveDataChannelSession({
        roomId: meetingId,
      })
    }
    return dcSessionRef.current
  }, [meetingId])

  const prefetchAbortRef = useRef<AbortController | null>(null)
  const mountedRef = useRef(true)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      prefetchAbortRef.current?.abort()
      prefetchAbortRef.current = null
    }
  }, [])

  const syncMergedLiveClipSnapshot = useCallback((state: LiveDataChannelState) => {
    const cache = liveClipCacheRef.current
    const clipsById: Record<
      string,
      NonNullable<StudioClipCacheSnapshot["clipsById"][string]>
    > = {}
    const statusByClipId: Record<
      string,
      StudioClipCacheSnapshot["statusByClipId"][string]
    > = {}
    const loadingSet = new Set<string>()
    const missingSet = new Set<string>()
    const mismatchSet = new Set<string>()

    const collectForLibrary = (libVer: string, clipIds: string[]) => {
      if (!libVer || clipIds.length === 0) return
      const snap = cache.getSnapshot(libVer)
      for (const clipId of clipIds) {
        const clip = snap.clipsById[clipId]
        if (clip) clipsById[clipId] = clip
        const status = snap.statusByClipId[clipId]
        if (status) {
          statusByClipId[clipId] = status
          if (status === "loading") loadingSet.add(clipId)
          if (status === "missing") missingSet.add(clipId)
          if (status === "rig_mismatch") mismatchSet.add(clipId)
        }
      }
    }

    if (state.activeSequence?.library_version) {
      collectForLibrary(
        state.activeSequence.library_version,
        state.activeSequence.cues.map((c) => c.clip_id)
      )
    }
    for (const item of state.visualQueue) {
      collectForLibrary(
        item.libraryVersion,
        item.sequence.cues.map((c) => c.clip_id)
      )
    }

    setLiveClipSnapshot({
      clipsById,
      statusByClipId,
      loadingClipIds: Array.from(loadingSet),
      missingClipIds: Array.from(missingSet),
      mismatchClipIds: Array.from(mismatchSet),
    })
  }, [])

  const tryConsumeReadyHeadPlan = useCallback(() => {
    if (!mountedRef.current) return
    const dc = dcSessionRef.current
    if (!dc) return
    const current = dc.getState()
    if (
      current.activeSequence ||
      current.visualQueue.length === 0 ||
      current.needsSnapshotResync
    ) {
      syncMergedLiveClipSnapshot(current)
      return
    }
    const head = current.visualQueue[0]
    const headSnap = liveClipCacheRef.current.getSnapshot(head.libraryVersion)
    const headSettled = head.sequence.cues.every((c) => {
      const st = headSnap.statusByClipId[c.clip_id]
      return st !== undefined && st !== "loading"
    })
    if (headSettled) {
      dc.consumeNextQueuedSequence(Date.now())
      const nextState = dc.getState()
      setDcState(nextState)
      setTranslationStatus(nextState.status)
      syncMergedLiveClipSnapshot(nextState)
    } else {
      syncMergedLiveClipSnapshot(current)
    }
  }, [syncMergedLiveClipSnapshot])

  const prefetchAndDrainVisualQueue = useCallback(() => {
    if (!isServerMeeting || !mountedRef.current) return
    const dc = getDcSession()
    const current = dc.getState()
    const queue = current.visualQueue

    if (queue.length > 0) {
      const controller = new AbortController()
      prefetchAbortRef.current?.abort()
      prefetchAbortRef.current = controller
      const cache = liveClipCacheRef.current

      for (const item of queue) {
        const clipIds = item.sequence.cues.map((c) => c.clip_id)
        if (clipIds.length > 0) {
          void cache
            .ensureClips(item.libraryVersion, clipIds, controller.signal)
            .then(() => {
              if (!mountedRef.current || controller.signal.aborted) return
              tryConsumeReadyHeadPlan()
            })
        }
      }
    }

    tryConsumeReadyHeadPlan()
  }, [getDcSession, isServerMeeting, tryConsumeReadyHeadPlan])

  const applyServerSnapshot = useCallback(
    (snapshot: ServerMeetingSnapshot) => {
      setServerSnapshotLoaded(true)
      setSnapshotSyncNotice(null)
      serverRosterRef.current = snapshot.participants
      setServerRoster(snapshot.participants)
      setChatMessages((prev) =>
        reconcileChatMessageSenders(
          prev,
          snapshot.participants,
          remoteMediaParticipantsRef.current
        )
      )
      if (Array.isArray(snapshot.raised_hands)) {
        setServerRaisedHands(snapshot.raised_hands)
      }

      const nextDcState = getDcSession().applySnapshot(
        toLiveSnapshotSyncInput(snapshot),
        Date.now()
      )
      setDcState(nextDcState)
      setTranslationStatus(nextDcState.status)
      prefetchAndDrainVisualQueue()

      const selfMember = selfUserId
        ? snapshot.participants.find(
            (m) => m.id.toLowerCase() === selfUserId.toLowerCase()
          )
        : undefined
      const effectiveRole: LiveRole = selfMember?.role ?? roleRef.current
      if (selfMember && selfMember.role !== roleRef.current) {
        roleRef.current = selfMember.role
        setRole(selfMember.role)
      }

      const reconciled = reconcileServerRepeatState({
        role: effectiveRole,
        snapshotRepeat: snapshot.repeat,
        previousMyPending: myActiveRepeatRef.current,
        closedArchive: closedRepeatArchiveRef.current,
      })
      myActiveRepeatRef.current = reconciled.myActiveRequest
      setMyActiveRepeat(reconciled.myActiveRequest)
      setRepeatRequests(reconciled.items)

      if (reconciled.participantJustClosedId) {
        const closedItem = reconciled.items.find(
          (i) => i.requestId === reconciled.participantJustClosedId
        )
        if (
          closedItem &&
          !closedRepeatArchiveRef.current.some(
            (a) => a.requestId === closedItem.requestId
          )
        ) {
          closedRepeatArchiveRef.current = [
            closedItem,
            ...closedRepeatArchiveRef.current,
          ].slice(0, 10)
        }
        setRepeatNotice({
          tone: "success",
          message:
            "Permintaan Minta Ulang Anda telah ditandai selesai oleh host.",
        })
        setLiveAnnouncement(
          "Permintaan Minta Ulang Anda telah ditandai selesai oleh host."
        )
      } else if (reconciled.participantJustAcknowledgedId) {
        setRepeatNotice({
          tone: "info",
          message:
            "Host telah menanggapi permintaan Minta Ulang Anda dan sedang mengulang penjelasan.",
        })
        setLiveAnnouncement(
          "Host telah menanggapi permintaan Minta Ulang Anda dan sedang mengulang penjelasan."
        )
      }
    },
    [getDcSession, prefetchAndDrainVisualQueue, selfUserId]
  )

  const beginSessionExit = useCallback(() => {
    sessionExitingRef.current = true
    setSessionExiting(true)
    seatRecoveryControllerRef.current?.beginExit()
    snapshotCoordinatorRef.current?.dispose()
  }, [])

  const handleTerminalServerState = useCallback(
    (
      outcome:
        | { kind: "redirect_login" }
        | { kind: "ejected"; message: string }
        | { kind: "room_ended" }
    ) => {
      beginSessionExit()
      stopAllMediaRef.current({ lock: true })
      void liveKitControllerRef.current?.disconnect()
      clearMeetingJoinTicket(meetingId)
      if (outcome.kind === "redirect_login") {
        router.replace(
          buildLoginRedirectHref(
            `/live/${encodeURIComponent(meetingId)}${code ? `?code=${encodeURIComponent(code)}` : ""}`
          )
        )
        return
      }
      if (outcome.kind === "ejected") {
        setEjectedMessage(outcome.message)
        return
      }
      setSessionEnded(true)
    },
    [beginSessionExit, code, meetingId, router]
  )

  const fetchSnapshotOnce = useCallback(
    async (options?: { manual?: boolean }): Promise<void> => {
      if (!isServerMeeting || sessionExitingRef.current) return
      const coordinator = snapshotCoordinatorRef.current
      if (!coordinator) return
      if (options?.manual) {
        await coordinator.runManualRefresh()
      } else {
        await coordinator.runSyncRefresh()
      }
    },
    [isServerMeeting]
  )

  const meetingMetaRef = useRef(meetingMeta)
  useEffect(() => {
    meetingMetaRef.current = meetingMeta
  }, [meetingMeta])

  useEffect(() => {
    if (!isServerMeeting) return
    sessionExitingRef.current = false
    const controller = createLiveSeatRecoveryController({
      join: (signal) => joinMeeting(meetingId, { signal }),
      getTicketMetadata: () => ({
        code: meetingMetaRef.current.code,
        title: meetingMetaRef.current.title,
      }),
      getLiveKitStatus: () => liveKitControllerRef.current?.getConnectionStatus(),
      saveTicket: saveMeetingJoinTicket,
      applyTicket: (freshTicket) => {
        if (!sessionExitingRef.current) {
          setJoinTicket(freshTicket)
        }
      },
      onRoleChange: (nextRole) => {
        if (nextRole !== roleRef.current) {
          roleRef.current = nextRole
          setRole(nextRole)
        }
      },
      onTerminal: handleTerminalServerState,
      isMounted: () => mountedRef.current && !sessionExitingRef.current,
    })
    seatRecoveryControllerRef.current = controller
    return () => {
      controller.dispose()
      if (seatRecoveryControllerRef.current === controller) {
        seatRecoveryControllerRef.current = null
      }
    }
  }, [handleTerminalServerState, isServerMeeting, meetingId])

  const recoverMeetingSeat = useCallback((): Promise<SeatRecoveryOutcome> => {
    if (!isServerMeeting || sessionExitingRef.current) {
      return Promise.resolve("terminal")
    }
    const controller = seatRecoveryControllerRef.current
    if (!controller) return Promise.resolve("failed")
    return controller.recoverSeat()
  }, [isServerMeeting])

  useEffect(() => {
    if (
      !isServerMeeting ||
      sessionEnded ||
      ejectedMessage ||
      sessionExiting ||
      !joinTicket
    ) {
      return
    }

    const coordinator = createSnapshotPollCoordinator({
      baseIntervalMs: DEFAULT_SNAPSHOT_POLL_MS,
      fetcher: (signal) => getMeetingSnapshot(meetingId, { signal }),
      onApply: applyServerSnapshot,
      onNotice: (message) => setSnapshotSyncNotice(message),
      onTerminal: handleTerminalServerState,
      onRecoverSeat: recoverMeetingSeat,
      isVisible: () =>
        typeof document === "undefined" ||
        document.visibilityState !== "hidden",
      setTimer: (fn, delayMs) => window.setTimeout(fn, delayMs),
      clearTimer: (handle) => window.clearTimeout(handle as number),
    })

    snapshotCoordinatorRef.current = coordinator
    const handleVisibility = () => coordinator.handleVisibilityChange()

    void coordinator.start()
    document.addEventListener("visibilitychange", handleVisibility)

    return () => {
      document.removeEventListener("visibilitychange", handleVisibility)
      coordinator.dispose()
      if (snapshotCoordinatorRef.current === coordinator) {
        snapshotCoordinatorRef.current = null
      }
    }
  }, [
    applyServerSnapshot,
    ejectedMessage,
    handleTerminalServerState,
    isServerMeeting,
    joinTicket,
    meetingId,
    recoverMeetingSeat,
    sessionEnded,
    sessionExiting,
  ])

  useEffect(() => {
    if (repeatCooldownUntilMs <= 0) return
    const tick = () => {
      const now = Date.now()
      setCooldownNowMs(now)
      if (now >= repeatCooldownUntilMs) {
        setRepeatCooldownUntilMs(0)
      }
    }
    const id = window.setInterval(tick, 500)
    return () => window.clearInterval(id)
  }, [repeatCooldownUntilMs])

  useEffect(() => {
    if (isServerMeeting || !simulateTenPreview) {
      return
    }
    const cleanups: Array<() => void> = []
    const colors = ["#9312aa", "#2563eb", "#0f766e", "#b45309"]
    const generated: RemoteMediaParticipant[] = Array.from(
      { length: 9 },
      (_, idx) => {
        const num = idx + 2
        const name = `Peserta ${String(num).padStart(2, "0")}`
        const cameraOn = num === 2 || num === 5 || num === 9 || num === 10
        let cameraTrack: RemoteTrack | null = null
        if (cameraOn) {
          const created = createPreviewSimulatedCameraTrack(
            `P${num}`,
            colors[idx % colors.length]
          )
          if (created) {
            cameraTrack = created.track
            cleanups.push(created.stop)
          }
        }
        return {
          identity: `preview-user-${num}`,
          name,
          cameraTrack,
          audioTrack: null,
          screenTrack: null,
          cameraMuted: !cameraOn,
          micMuted: num % 2 === 1,
        }
      }
    )
    const frameId = window.requestAnimationFrame(() => {
      setPreviewSimulatedRemotes(generated)
    })
    return () => {
      window.cancelAnimationFrame(frameId)
      for (const stop of cleanups) stop()
      setPreviewSimulatedRemotes([])
    }
  }, [isServerMeeting, simulateTenPreview])

  useEffect(() => {
    if (connectionState !== "connected" || sessionEnded || ejectedMessage) {
      return
    }
    if (sessionClockStartRef.current === null) {
      sessionClockStartRef.current = Date.now()
    }
    const updateElapsed = () => {
      if (sessionClockStartRef.current === null) return
      setElapsedSeconds(
        Math.max(
          0,
          Math.floor((Date.now() - sessionClockStartRef.current) / 1000)
        )
      )
    }
    const id = window.setInterval(updateElapsed, 1000)
    return () => window.clearInterval(id)
  }, [connectionState, ejectedMessage, sessionEnded])

  const {
    usingLiveKitMedia,
    micEnabled: effectiveMicEnabled,
    cameraEnabled: effectiveCameraEnabled,
    screenActive: effectiveScreenActive,
    screenShareDisabled,
  } = resolveEffectiveLiveMediaState({
    isServerMeeting,
    livekitStatus,
    localLiveKitMedia,
    serverMediaIntent: serverMediaIntentState,
    previewMedia: {
      micEnabled: media.micEnabled,
      cameraEnabled: media.cameraEnabled,
      screenActive: Boolean(media.screenStream),
    },
  })

  // Periodic 500ms tick for DataChannel 8s caption deadline and 6s bot watchdog / 20s warmup
  useEffect(() => {
    if (!isServerMeeting || sessionEnded || ejectedMessage) return
    const timer = window.setInterval(() => {
      const dc = dcSessionRef.current
      if (!dc) return
      const res = dc.tick(Date.now())
      if (res.changed) {
        setDcState(res.state)
        setTranslationStatus(res.state.status)
      }
    }, 500)
    return () => window.clearInterval(timer)
  }, [ejectedMessage, isServerMeeting, sessionEnded])

  // LiveKit WebRTC room lifecycle (connect with joinTicket, handle DataChannel bot & chat packets, reconnect cleanly)
  useEffect(() => {
    if (
      !isServerMeeting ||
      sessionEnded ||
      ejectedMessage ||
      sessionExiting ||
      !joinTicket
    ) {
      return
    }
    let cancelled = false

    // Release any pre-existing preview getUserMedia tracks before LiveKit captures camera/mic
    stopAllMediaRef.current()

    const controller = createLiveKitRoomController({
      onConnectionStatusChange: (nextStatus, errorMessage) => {
        if (cancelled) return
        setLivekitStatus(nextStatus)
        setLivekitError(errorMessage ?? null)
        if (nextStatus === "connected") {
          setConnectionState("connected")
        } else if (nextStatus === "connecting" || nextStatus === "reconnecting") {
          setConnectionState("reconnecting")
        } else {
          setConnectionState("disconnected")
        }
      },
      onRemoteParticipantsChange: (remotes) => {
        if (cancelled) return
        remoteMediaParticipantsRef.current = remotes
        setRemoteMediaParticipants(remotes)
        setChatMessages((prev) =>
          reconcileChatMessageSenders(prev, serverRosterRef.current, remotes)
        )
      },
      onLocalMediaChange: (local) => {
        if (cancelled) return
        setLocalLiveKitMedia(local)
      },
      onReconnected: () => {
        if (cancelled) return
        void fetchSnapshotOnce()
        setServerMediaIntentState(getCurrentMeetingMediaIntent())
        void applyServerMediaIntentOnReconnect({
          controller,
          getIntent: getCurrentMeetingMediaIntent,
          seqTracker: mediaToggleSeqRef.current,
          isControllerActive: () =>
            !cancelled && liveKitControllerRef.current === controller,
        })
      },
      onDataReceived: ({ payload, participantIdentity, topic }) => {
        if (cancelled) return
        const dc = getDcSession()
        if (topic === LIVE_CHAT_TOPIC) {
          const decoded = decodeLiveChatPacket({
            payload,
            publisherIdentity: participantIdentity,
            roster: serverRosterRef.current,
            remoteParticipants: remoteMediaParticipantsRef.current,
            botIdentity: dc.getState().botIdentity,
          })
          if (decoded) {
            setChatMessages((prev) =>
              prev.some((m) => m.id === decoded.id) ? prev : [...prev, decoded]
            )
          }
          return
        }
        const ingested = dc.ingestPacket(
          payload,
          participantIdentity,
          Date.now()
        )
        setDcState(ingested.state)
        setTranslationStatus(ingested.state.status)
        if (ingested.needsSnapshotResync) {
          void fetchSnapshotOnce()
        }
        prefetchAndDrainVisualQueue()
      },
    })

    liveKitControllerRef.current = controller

    void controller
      .connect({
        url: joinTicket.livekit_url,
        token: joinTicket.token,
      })
      .then((connected) => {
        if (!connected || cancelled) return
        setServerMediaIntentState(getCurrentMeetingMediaIntent())
        void applyServerMediaIntentOnReconnect({
          controller,
          getIntent: getCurrentMeetingMediaIntent,
          seqTracker: mediaToggleSeqRef.current,
          isControllerActive: () =>
            !cancelled && liveKitControllerRef.current === controller,
        })
      })

    return () => {
      cancelled = true
      remoteMediaParticipantsRef.current = []
      if (liveKitControllerRef.current === controller) {
        liveKitControllerRef.current = null
      }
      void controller.dispose()
    }
  }, [
    ejectedMessage,
    fetchSnapshotOnce,
    getCurrentMeetingMediaIntent,
    getDcSession,
    isServerMeeting,
    joinTicket,
    prefetchAndDrainVisualQueue,
    sessionEnded,
    sessionExiting,
  ])

  const selfProfileDisplayName =
    session.profile?.display_name || prefs.displayName || null

  const effectiveParticipants = useMemo(() => {
    if (!isServerMeeting) return participants
    return mergeServerRosterWithHands({
      participants: serverRoster,
      raisedHands: serverRaisedHands,
      selfUserId,
      activeSpeakerId: serverActiveSpeakerId,
      selfMicEnabled: effectiveMicEnabled,
      selfCameraEnabled: effectiveCameraEnabled,
      remoteMediaParticipants,
      botIdentity: dcState?.botIdentity ?? null,
      selfDisplayName: selfProfileDisplayName,
      selfRole: role,
    })
  }, [
    dcState?.botIdentity,
    effectiveCameraEnabled,
    effectiveMicEnabled,
    isServerMeeting,
    participants,
    remoteMediaParticipants,
    role,
    selfProfileDisplayName,
    selfUserId,
    serverActiveSpeakerId,
    serverRaisedHands,
    serverRoster,
  ])

  useEffect(() => {
    if (!isServerMeeting) return
    let active = true

    void Promise.resolve().then(async () => {
      if (!active) return
      const ticket = loadMeetingJoinTicket(meetingId)
      if (ticket) {
        setJoinTicket(ticket)
        setServerMeta({
          title: ticket.title,
          code: ticket.code,
          contextId: ticket.context_id,
          role: ticket.role,
        })
        setRole(ticket.role)
        setParticipants((prev) =>
          prev.map((p) => (p.isSelf ? { ...p, role: ticket.role } : p))
        )
        return
      }

      // Direct link / page reload without sessionStorage ticket: resolve metadata & request fresh LiveKit join token
      let resolvedTitle = "Pertemuan RuangSetara Live"
      let resolvedCode =
        (code ?? "").trim().toUpperCase() || meetingId.slice(0, 8).toUpperCase()

      if (code) {
        const res = await resolveMeetingByCode(code)
        if (!active) return
        if (!res.ok) {
          if (res.status === 401 || res.code === "AUTH_REQUIRED") {
            handleTerminalServerState({ kind: "redirect_login" })
            return
          }
          setConnectionState("disconnected")
          setLivekitError(res.message)
          return
        }
        resolvedTitle = res.data.title
        resolvedCode = res.data.code
        setServerMeta({
          title: res.data.title,
          code: res.data.code,
          contextId: res.data.context_id,
          role: res.data.role,
        })
        setRole(res.data.role)
        if (res.data.status === "ended" || res.data.status === "cancelled") {
          setSessionEnded(true)
          return
        }
      }

      const joinRes = await joinMeeting(meetingId)
      if (!active || sessionExitingRef.current) return
      if (!joinRes.ok) {
        if (joinRes.status === 401 || joinRes.code === "AUTH_REQUIRED") {
          handleTerminalServerState({ kind: "redirect_login" })
          return
        }
        if (joinRes.code === "ROOM_EJECTED") {
          handleTerminalServerState({
            kind: "ejected",
            message: joinRes.message,
          })
          return
        }
        if (joinRes.code === "ROOM_NOT_ACTIVE") {
          handleTerminalServerState({ kind: "room_ended" })
          return
        }
        setConnectionState("disconnected")
        setLivekitError(joinRes.message)
        return
      }

      const freshTicket: StoredMeetingJoinTicket = {
        ...joinRes.data,
        code: resolvedCode,
        title: resolvedTitle,
        issued_at_ms: Date.now(),
      }
      saveMeetingJoinTicket(freshTicket)
      setJoinTicket(freshTicket)
      setServerMeta({
        title: resolvedTitle,
        code: resolvedCode,
        contextId: joinRes.data.context_id,
        role: joinRes.data.role,
      })
      setRole(joinRes.data.role)
    })

    return () => {
      active = false
    }
  }, [code, handleTerminalServerState, isServerMeeting, meetingId])

  useEffect(() => {
    if (isServerMeeting) return
    const saved = loadPrejoinSelection()
    if (!saved) return
    if (saved.cameraEnabled || saved.micEnabled) {
      void applyMediaRef.current({
        wantCamera: saved.cameraEnabled,
        wantMic: saved.micEnabled,
        videoDeviceId: saved.videoDeviceId || undefined,
        audioDeviceId: saved.audioDeviceId || undefined,
      })
    }
  }, [isServerMeeting])

  const selfParticipant = useMemo(
    () => effectiveParticipants.find((p) => p.isSelf) ?? effectiveParticipants[0],
    [effectiveParticipants]
  )
  const selfHandRaised = Boolean(selfParticipant?.handRaised)
  const raisedHandCount = useMemo(
    () => effectiveParticipants.filter((p) => p.handRaised).length,
    [effectiveParticipants]
  )
  const activeRepeatRequests = useMemo(
    () =>
      repeatRequests.filter(
        (r) => r.status === "pending" || r.status === "acknowledged"
      ),
    [repeatRequests]
  )
  const pendingRepeatRequests = useMemo(
    () => repeatRequests.filter((r) => r.status === "pending"),
    [repeatRequests]
  )
  const pendingRepeatCount = activeRepeatRequests.length
  const latestPendingRepeat =
    pendingRepeatRequests[0] ?? activeRepeatRequests[0] ?? null
  const repeatCooldownRemainingSec =
    repeatCooldownUntilMs > 0
      ? Math.max(
          0,
          Math.ceil(
            (repeatCooldownUntilMs - Math.max(cooldownNowMs, 0)) / 1000
          )
        )
      : 0
  const hasContextSegmentAvailable = isServerMeeting
    ? Boolean(livePresentation.subtitleSegmentId)
    : translationStatus !== "idle" && Boolean(activeSegment?.segment_id)

  const statusMeta = LIVE_STATUS_META[livePresentation.effectiveStatus]
  const displayName =
    session.profile?.display_name || prefs.displayName || "Pengguna Contoh"

  const handleToggleMic = useCallback(async () => {
    const outcome = await dispatchLiveMediaToggle({
      kind: "mic",
      isServerMeeting,
      livekitStatus,
      currentEnabled: effectiveMicEnabled,
      deviceId: media.selectedMicId || undefined,
      getIntent: getCurrentMeetingMediaIntent,
      commitIntentPatch: commitMeetingMediaIntentPatch,
      seqTracker: mediaToggleSeqRef.current,
      liveKitController: liveKitControllerRef.current,
      previewMedia: media,
    })
    if (outcome.announcement) {
      setLiveAnnouncement(outcome.announcement)
    }
  }, [
    commitMeetingMediaIntentPatch,
    effectiveMicEnabled,
    getCurrentMeetingMediaIntent,
    isServerMeeting,
    livekitStatus,
    media,
  ])

  const handleToggleCamera = useCallback(async () => {
    const outcome = await dispatchLiveMediaToggle({
      kind: "camera",
      isServerMeeting,
      livekitStatus,
      currentEnabled: effectiveCameraEnabled,
      deviceId: media.selectedCameraId || undefined,
      getIntent: getCurrentMeetingMediaIntent,
      commitIntentPatch: commitMeetingMediaIntentPatch,
      seqTracker: mediaToggleSeqRef.current,
      liveKitController: liveKitControllerRef.current,
      previewMedia: media,
    })
    if (outcome.announcement) {
      setLiveAnnouncement(outcome.announcement)
    }
  }, [
    commitMeetingMediaIntentPatch,
    effectiveCameraEnabled,
    getCurrentMeetingMediaIntent,
    isServerMeeting,
    livekitStatus,
    media,
  ])

  const handleToggleScreenShare = useCallback(async () => {
    const outcome = await dispatchLiveMediaToggle({
      kind: "screen",
      isServerMeeting,
      livekitStatus,
      currentEnabled: effectiveScreenActive,
      getIntent: getCurrentMeetingMediaIntent,
      commitIntentPatch: commitMeetingMediaIntentPatch,
      seqTracker: mediaToggleSeqRef.current,
      liveKitController: liveKitControllerRef.current,
      previewMedia: media,
    })
    if (outcome.announcement) {
      setLiveAnnouncement(outcome.announcement)
    }
  }, [
    commitMeetingMediaIntentPatch,
    effectiveScreenActive,
    getCurrentMeetingMediaIntent,
    isServerMeeting,
    livekitStatus,
    media,
  ])

  const handleAvatarSequenceCueChange = useCallback(
    (event: SequenceCueChangeEvent) => {
      if (!isServerMeeting) return
      if (!shouldAdvanceLiveQueueOnCueEvent(event)) return
      const dc = dcSessionRef.current
      if (!dc) return
      const next = dc.clearActiveSequence()
      setDcState(next)
      setTranslationStatus(next.status)
      prefetchAndDrainVisualQueue()
    },
    [isServerMeeting, prefetchAndDrainVisualQueue]
  )

  async function handleSetActiveSpeaker(targetId: string | null) {
    if (!isServerMeeting || role !== "host" || speakerActionBusyId) return
    setSpeakerNotice(null)
    setSpeakerActionBusyId(targetId ?? "__clear__")
    const res = await setMeetingActiveSpeaker(meetingId, targetId)
    setSpeakerActionBusyId(null)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        handleTerminalServerState({ kind: "redirect_login" })
        return
      }
      if (res.code === "ROOM_EJECTED") {
        handleTerminalServerState({ kind: "ejected", message: res.message })
        return
      }
      if (res.code === "ROOM_NOT_ACTIVE") {
        handleTerminalServerState({ kind: "room_ended" })
        return
      }
    }

    const outcome = evaluateSpeakerFloorResponse(res, targetId)
    setSpeakerNotice(outcome.notice)
    setLiveAnnouncement(outcome.announcement)
    if (outcome.shouldSyncSnapshot) {
      void fetchSnapshotOnce()
    }
  }

  function updateVisualPreference(
    patch: Partial<{
      avatarEnabled: boolean
      captionsEnabled: boolean
      soundEnabled: boolean
      avatarSize: "normal" | "large"
      captionSize: "normal" | "large"
      preferredAvatar: AvatarCharacterOption
    }>
  ) {
    if (patch.avatarEnabled !== undefined) {
      setLocalAvatarEnabled(patch.avatarEnabled)
    }
    if (patch.captionsEnabled !== undefined) {
      setLocalCaptionsEnabled(patch.captionsEnabled)
    }
    if (patch.soundEnabled !== undefined) {
      setLocalSoundEnabled(patch.soundEnabled)
    }
    if (patch.avatarSize !== undefined) {
      setLocalAvatarSize(patch.avatarSize)
    }
    if (patch.captionSize !== undefined) {
      setLocalCaptionSize(patch.captionSize)
    }
    if (patch.preferredAvatar !== undefined) {
      setLocalPreferredAvatar(patch.preferredAvatar)
    }
    const saved = saveLocalPreferences({ ...prefs, ...patch })
    if (!saved) {
      setLiveAnnouncement(
        "Tampilan diperbarui untuk sesi ini, tetapi penyimpanan lokal browser sedang tidak tersedia."
      )
    }
    if (session.status === "authenticated") {
      void patchMyProfile(patch)
    }
  }

  function handleTabKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    currentIndex: number
  ) {
    const order: SideTab[] = ["chat", "participants", "repeat"]
    let nextIndex: number | null = null
    if (event.key === "ArrowRight") {
      nextIndex = (currentIndex + 1) % order.length
    } else if (event.key === "ArrowLeft") {
      nextIndex = (currentIndex - 1 + order.length) % order.length
    } else if (event.key === "Home") {
      nextIndex = 0
    } else if (event.key === "End") {
      nextIndex = order.length - 1
    }
    if (nextIndex === null) return
    event.preventDefault()
    const nextTab = order[nextIndex]
    setActiveTab(nextTab)
    tabButtonRefs.current[nextTab]?.focus()
  }

  async function handleCopyCode() {
    try {
      await navigator.clipboard.writeText(meetingMeta.code)
      setCopiedCode(true)
      window.setTimeout(() => setCopiedCode(false), 2000)
    } catch {
      setLiveAnnouncement(`Salin kode sesi secara manual: ${meetingMeta.code}`)
    }
  }

  async function handleToggleHand() {
    if (handActionBusy) return
    const next = !selfHandRaised
    setHandError(null)

    if (!isServerMeeting) {
      setParticipants((prev) =>
        prev.map((p) => (p.isSelf ? { ...p, handRaised: next } : p))
      )
      setLiveAnnouncement(
        next
          ? "Tangan diangkat. Host dapat melihat permintaan giliran Anda."
          : "Angkat tangan diturunkan."
      )
      return
    }

    setHandActionBusy(true)
    const res = await setMeetingHandRaise(meetingId, next)
    setHandActionBusy(false)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        handleTerminalServerState({ kind: "redirect_login" })
        return
      }
      if (res.code === "ROOM_EJECTED") {
        handleTerminalServerState({ kind: "ejected", message: res.message })
        return
      }
      if (res.code === "ROOM_NOT_ACTIVE") {
        handleTerminalServerState({ kind: "room_ended" })
        return
      }
      setHandError(res.message)
      setLiveAnnouncement(res.message)
      return
    }

    setServerRaisedHands(res.data.raised_hands)
    setLiveAnnouncement(
      res.data.raised
        ? "Tangan diangkat. Host dapat melihat permintaan giliran Anda."
        : "Angkat tangan diturunkan."
    )
  }

  async function handleSendRepeatRequest(
    mode: "context" | "general" = "context"
  ) {
    setRepeatNotice(null)

    if (!isServerMeeting) {
      const currentSegId =
        mode === "general" || translationStatus === "idle"
          ? null
          : activeSegment?.segment_id ?? null
      const duplicate = repeatRequests.some(
        (req) =>
          req.requesterId === "self-user" &&
          req.segmentId === currentSegId &&
          req.status === "pending"
      )
      if (duplicate) {
        setRepeatNotice({
          tone: "info",
          message:
            "Permintaan Minta Ulang untuk bagian ini sudah dikirim dan menunggu tanggapan host.",
        })
        setLiveAnnouncement(
          "Permintaan Minta Ulang untuk bagian ini sudah dikirim dan menunggu tanggapan host."
        )
        setSidePanelOpen(true)
        setActiveTab("repeat")
        return
      }

      const created: LiveRepeatRequest = {
        requestId: `rep-${Date.now()}`,
        requesterId: "self-user",
        requesterName: displayName,
        segmentId: currentSegId,
        contextText: currentSegId ? activeSegment.text_id : null,
        speakerName: currentSegId ? activeSegment.speaker_name : null,
        createdAtLabel: formatNowTime(),
        status: "pending",
      }
      setRepeatRequests((prev) => [created, ...prev])
      setSidePanelOpen(true)
      setActiveTab("repeat")
      setRepeatNotice({
        tone: "success",
        message: currentSegId
          ? "Permintaan Minta Ulang dengan konteks subtitle terkirim ke host."
          : "Permintaan Minta Ulang umum terkirim ke host.",
      })
      setLiveAnnouncement("Permintaan Minta Ulang dikirim ke host.")
      return
    }

    const targetSegmentId =
      mode === "context" && livePresentation.subtitleSegmentId
        ? livePresentation.subtitleSegmentId
        : null
    const nowMs = Date.now()
    const guard = resolveRepeatSubmitGuard({
      inFlight: repeatSubmitting,
      cooldownUntilMs: repeatCooldownUntilMs,
      nowMs,
      myActiveRequest: myActiveRepeatRef.current,
      targetSegmentId,
    })

    setSidePanelOpen(true)
    setActiveTab("repeat")

    if (!guard.allowed) {
      setRepeatNotice({
        tone: guard.reason === "cooldown" ? "warning" : "info",
        message: guard.message,
      })
      setLiveAnnouncement(guard.message)
      return
    }

    setRepeatSubmitting(true)
    const requestUuid = generateClientRequestUuid()
    const res = await createRepeatRequest(meetingId, {
      request_id: requestUuid,
      last_seen_segment_id: targetSegmentId,
    })
    setRepeatSubmitting(false)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        handleTerminalServerState({ kind: "redirect_login" })
        return
      }
      if (res.code === "ROOM_EJECTED") {
        handleTerminalServerState({ kind: "ejected", message: res.message })
        return
      }
      if (res.code === "ROOM_NOT_ACTIVE") {
        handleTerminalServerState({ kind: "room_ended" })
        return
      }
      if (res.status === 429 || res.code === "RATE_LIMITED") {
        const waitSec =
          res.retryAfterSeconds ?? REPEAT_COOLDOWN_FALLBACK_SECONDS
        const now = Date.now()
        setCooldownNowMs(now)
        setRepeatCooldownUntilMs(now + waitSec * 1000)
        setRepeatNotice({
          tone: "warning",
          message: `${res.message} (tunggu ${waitSec} detik)`,
        })
        setLiveAnnouncement(res.message)
        return
      }
      setRepeatNotice({
        tone: "error",
        message: res.message,
        retryMode: mode,
      })
      setLiveAnnouncement(res.message)
      return
    }

    const mapped = toLiveRepeatRequest(res.data)
    myActiveRepeatRef.current = res.data
    setMyActiveRepeat(res.data)
    setRepeatRequests((prev) => {
      const filtered = prev.filter((item) => item.requestId !== mapped.requestId)
      return [mapped, ...filtered]
    })
    const successMsg = res.data.deduped
      ? "Permintaan Minta Ulang serupa sudah tercatat dan menunggu tanggapan host."
      : targetSegmentId
        ? "Permintaan Minta Ulang dengan konteks subtitle terkirim ke host."
        : "Permintaan Minta Ulang umum terkirim ke host."
    setRepeatNotice({
      tone: res.data.deduped ? "info" : "success",
      message: successMsg,
    })
    setLiveAnnouncement(successMsg)
    void fetchSnapshotOnce()
  }

  async function handleUpdateRepeatStatus(
    requestId: string,
    nextStatus: "acknowledged" | "closed"
  ) {
    if (repeatActionBusyId) return
    setRepeatNotice(null)

    if (!isServerMeeting) {
      setRepeatRequests((prev) =>
        prev.map((item) =>
          item.requestId === requestId ? { ...item, status: nextStatus } : item
        )
      )
      setLiveAnnouncement(
        nextStatus === "acknowledged"
          ? "Permintaan Minta Ulang ditandai sedang ditanggapi."
          : "Permintaan Minta Ulang selesai dan ditutup."
      )
      return
    }

    setRepeatActionBusyId(requestId)
    const res =
      nextStatus === "acknowledged"
        ? await acknowledgeRepeatRequest(meetingId, requestId)
        : await closeRepeatRequest(meetingId, requestId)
    setRepeatActionBusyId(null)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        handleTerminalServerState({ kind: "redirect_login" })
        return
      }
      if (res.code === "ROOM_NOT_ACTIVE") {
        handleTerminalServerState({ kind: "room_ended" })
        return
      }
      setRepeatNotice({
        tone: res.status === 409 || res.status === 404 ? "warning" : "error",
        message: res.message,
      })
      setLiveAnnouncement(res.message)
      if (res.status === 409 || res.status === 404) {
        void fetchSnapshotOnce()
      }
      return
    }

    const updated = toLiveRepeatRequest(res.data)
    if (nextStatus === "closed") {
      closedRepeatArchiveRef.current = [
        updated,
        ...closedRepeatArchiveRef.current.filter(
          (item) => item.requestId !== updated.requestId
        ),
      ].slice(0, 10)
    }
    setRepeatRequests((prev) =>
      prev.map((item) =>
        item.requestId === updated.requestId ? updated : item
      )
    )
    const msg =
      nextStatus === "acknowledged"
        ? `Permintaan dari ${updated.requesterName} ditandai sedang ditanggapi.`
        : `Permintaan dari ${updated.requesterName} selesai dan ditutup.`
    setRepeatNotice({ tone: "success", message: msg })
    setLiveAnnouncement(msg)
    void fetchSnapshotOnce()
  }

  async function submitChatDraft() {
    if (chatSending) return
    setChatError(null)
    setChatRetryable(false)

    const now = Date.now()
    const recent = chatTimestampsRef.current.filter(
      (ts) => now - ts < CHAT_RATE_LIMIT_WINDOW_MS
    )
    if (recent.length >= CHAT_RATE_LIMIT_COUNT) {
      setChatError(
        "Batas kirim sementara tercapai (maks. 5 pesan per 10 detik). Tunggu sebentar lalu kirim ulang."
      )
      return
    }

    const messageId = `chat-${now}-${Math.random().toString(36).slice(2, 7)}`
    const controller = liveKitControllerRef.current
    setChatSending(true)
    const outcome = await dispatchLiveChatMessage({
      draft: chatDraft,
      isServerMeeting,
      isConnected: usingLiveKitMedia && Boolean(controller),
      publishPacket: controller
        ? (packet) => controller.publishChatPacket(packet)
        : undefined,
      messageId,
      senderId: selfUserId ?? "self-user",
      senderName: displayName,
      senderRole: role,
      nowMs: now,
      sentAtLabel: formatNowTime(),
    })
    setChatSending(false)

    if (!outcome.ok) {
      setChatError(outcome.error)
      setChatRetryable(outcome.retryable)
      return
    }

    chatTimestampsRef.current = [...recent, now]
    setChatMessages((prev) =>
      prev.some((m) => m.id === outcome.message.id)
        ? prev
        : [...prev, outcome.message]
    )
    setChatDraft("")
    setChatError(null)
    setChatRetryable(false)
  }

  function handleSendChat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void submitChatDraft()
  }

  async function handleConfirmEject() {
    if (!ejectTarget || ejectBusy) return
    setEjectError(null)

    if (!isServerMeeting) {
      setParticipants((prev) => prev.filter((p) => p.id !== ejectTarget.id))
      setLiveAnnouncement(
        `${ejectTarget.displayName} dikeluarkan dari ruang pertemuan.`
      )
      setEjectTarget(null)
      return
    }

    setEjectBusy(true)
    const target = ejectTarget
    const res = await ejectMeetingParticipant(meetingId, target.id)
    setEjectBusy(false)

    if (!res.ok) {
      if (res.status === 401 || res.code === "AUTH_REQUIRED") {
        handleTerminalServerState({ kind: "redirect_login" })
        return
      }
      if (res.code === "ROOM_NOT_ACTIVE") {
        handleTerminalServerState({ kind: "room_ended" })
        return
      }
      setEjectError(res.message)
      setLiveAnnouncement(res.message)
      return
    }

    setEjectTarget(null)
    setEjectError(null)
    setLiveAnnouncement(`${target.displayName} dikeluarkan dari ruang pertemuan.`)
    void fetchSnapshotOnce()
  }

  function handleForceExitToLive() {
    beginSessionExit()
    media.stopAllMedia({ lock: true })
    void liveKitControllerRef.current?.disconnect()
    if (isServerMeeting) {
      clearMeetingJoinTicket(meetingId)
    }
    setLeaveError(null)
    setEndError(null)
    setEndDialogOpen(false)
    router.push("/live")
  }

  async function handleLeaveOnly() {
    if (leaving || ending) return
    // Immediately lock/cancel in-flight seat recovery & snapshot polling before
    // disconnecting LiveKit so a late join response can never reconnect media.
    beginSessionExit()
    setLeaving(true)
    setEndError(null)
    setLeaveError(null)
    // Always stop local camera, microphone, screen share, and LiveKit session immediately.
    media.stopAllMedia({ lock: true })
    await liveKitControllerRef.current?.disconnect()

    if (isServerMeeting) {
      const res = await leaveMeeting(meetingId)
      if (!res.ok) {
        setLeaving(false)
        if (res.status === 401 || res.code === "AUTH_REQUIRED") {
          clearMeetingJoinTicket(meetingId)
          setEndDialogOpen(false)
          router.replace(
            buildLoginRedirectHref(
              `/live/${encodeURIComponent(meetingId)}${code ? `?code=${encodeURIComponent(code)}` : ""}`
            )
          )
          return
        }
        setLeaveError(
          res.message ||
            "Server belum mengonfirmasi Anda keluar dari pertemuan. Periksa koneksi lalu coba lagi."
        )
        setLiveAnnouncement(
          "Kamera dan mikrofon telah dimatikan, tetapi server belum mengonfirmasi Anda keluar. Silakan coba lagi."
        )
        return
      }
      clearMeetingJoinTicket(meetingId)
    }

    setLeaving(false)
    setEndDialogOpen(false)
    router.push("/live")
  }

  async function handleEndForAll() {
    if (leaving || ending) return
    setEnding(true)
    setEndError(null)
    if (isServerMeeting) {
      const res = await endMeeting(meetingId)
      if (!res.ok) {
        setEnding(false)
        if (res.status === 401 || res.code === "AUTH_REQUIRED") {
          beginSessionExit()
          router.replace(
            buildLoginRedirectHref(
              `/live/${encodeURIComponent(meetingId)}${code ? `?code=${encodeURIComponent(code)}` : ""}`
            )
          )
          return
        }
        setEndError(res.message)
        return
      }
      beginSessionExit()
      clearMeetingJoinTicket(meetingId)
    } else {
      beginSessionExit()
    }
    media.stopAllMedia({ lock: true })
    await liveKitControllerRef.current?.disconnect()
    setEnding(false)
    setEndDialogOpen(false)
    setSessionEnded(true)
  }

  async function handleReconnect() {
    if (sessionExitingRef.current) return
    if (!isServerMeeting) {
      setConnectionState("reconnecting")
      setLiveAnnouncement("Menyambung ulang ke ruang pertemuan...")
      window.setTimeout(() => {
        setConnectionState("connected")
        setLiveAnnouncement("Koneksi ke ruang pertemuan kembali tersambung.")
      }, 500)
      return
    }

    setConnectionState("reconnecting")
    setLivekitError(null)
    setLiveAnnouncement("Meminta tiket baru dan menyambung ulang ke LiveKit...")
    const joinRes = await joinMeeting(meetingId)
    if (!joinRes.ok) {
      if (joinRes.status === 401 || joinRes.code === "AUTH_REQUIRED") {
        handleTerminalServerState({ kind: "redirect_login" })
        return
      }
      if (joinRes.code === "ROOM_EJECTED") {
        handleTerminalServerState({
          kind: "ejected",
          message: joinRes.message,
        })
        return
      }
      if (joinRes.code === "ROOM_NOT_ACTIVE") {
        handleTerminalServerState({ kind: "room_ended" })
        return
      }
      setConnectionState("disconnected")
      setLivekitError(joinRes.message)
      return
    }

    const freshTicket: StoredMeetingJoinTicket = {
      ...joinRes.data,
      code: meetingMeta.code,
      title: meetingMeta.title,
      issued_at_ms: Date.now(),
    }
    saveMeetingJoinTicket(freshTicket)
    setJoinTicket(freshTicket)
    void fetchSnapshotOnce()
  }

  function handleSwitchRole(nextRole: LiveRole) {
    setRole(nextRole)
    setParticipants((prev) =>
      prev.map((p) => (p.isSelf ? { ...p, role: nextRole } : p))
    )
  }

  if (ejectedMessage) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#1b1822] p-4 text-[#1e1e24]">
        <Card
          padding="lg"
          radius="large"
          className="w-full max-w-md space-y-5 text-center"
        >
          <div className="space-y-2">
            <h1 className="font-display text-2xl font-bold text-[#1e1e24]">
              Anda dikeluarkan dari pertemuan
            </h1>
            <p className="text-sm leading-relaxed text-[#52525b]">
              {ejectedMessage}
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-3">
            <Button variant="primary" onClick={() => router.push("/live")}>
              Kembali ke RuangSetara Live
            </Button>
            <Button variant="outline" onClick={() => router.push("/dashboard")}>
              Ke Beranda
            </Button>
          </div>
        </Card>
      </div>
    )
  }

  if (sessionEnded) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#1b1822] p-4 text-[#1e1e24]">
        <Card
          padding="lg"
          radius="large"
          className="w-full max-w-md space-y-5 text-center"
        >
          <div className="space-y-2">
            <h1 className="font-display text-2xl font-bold text-[#1e1e24]">
              Pertemuan telah diakhiri
            </h1>
            <p className="text-sm leading-relaxed text-[#6b6b76]">
              Sesi {meetingMeta.title} ditutup untuk seluruh peserta. Tautan pertemuan lama tidak dapat dimasuki ulang.
            </p>
          </div>
          <div className="flex flex-wrap justify-center gap-3">
            <Button variant="primary" onClick={() => router.push("/live")}>
              Kembali ke RuangSetara Live
            </Button>
            <Button variant="outline" onClick={() => router.push("/dashboard")}>
              Ke Beranda
            </Button>
          </div>
        </Card>
      </div>
    )
  }

  const desktopGridClass =
    avatarEnabled && sidePanelOpen
      ? avatarSize === "large"
        ? "lg:grid-cols-[minmax(0,1fr)_396px_276px]"
        : "lg:grid-cols-[minmax(0,1fr)_332px_276px]"
      : avatarEnabled
        ? avatarSize === "large"
          ? "lg:grid-cols-[minmax(0,1fr)_420px]"
          : "lg:grid-cols-[minmax(0,1fr)_348px]"
        : sidePanelOpen
          ? "lg:grid-cols-[minmax(0,1fr)_292px]"
          : "lg:grid-cols-1"

  return (
    <div className="flex min-h-dvh flex-col bg-[#1b1822] text-white lg:h-dvh lg:overflow-hidden">
      {/* Compact Google Meet + Figma 497:1012 topbar */}
      <header className="sticky top-0 z-30 shrink-0 bg-[#1b1822] shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)]">
        <div className="mx-auto flex min-h-[64px] w-full max-w-[1600px] flex-wrap items-center justify-between gap-2.5 px-4 py-2 sm:px-6">
          <div className="flex min-w-0 items-center gap-3.5">
            <Link
              href="/dashboard"
              className="inline-flex shrink-0 items-center gap-2.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f8dcff]"
            >
              <Image
                src="/images/live/icon-logo.svg"
                alt=""
                width={30}
                height={30}
                className="h-[30px] w-[30px] shrink-0"
              />
              <span className="font-display hidden text-[16px] font-bold tracking-[-0.02em] text-white sm:inline">
                RuangSetara
              </span>
            </Link>

            <span
              aria-hidden="true"
              className="hidden text-[14px] text-[#3e364d] sm:inline"
            >
              |
            </span>

            <h1 className="truncate text-[14px] font-bold text-white sm:text-[15px]">
              {meetingMeta.title}
            </h1>

            <button
              type="button"
              onClick={() => void handleCopyCode()}
              className="inline-flex min-h-7 shrink-0 items-center gap-1.5 rounded-full bg-[#262130] px-2.5 py-1 text-[11px] font-semibold text-[#f8dcff] transition-colors hover:bg-[#352e42]"
            >
              <span>{meetingMeta.code}</span>
              <CopyIcon className="h-3 w-3 text-[#f8dcff]" />
              <span className="sr-only">
                {copiedCode ? "Kode berhasil disalin" : "Salin kode pertemuan"}
              </span>
              {copiedCode ? (
                <span className="text-[#fdfb95]">Disalin</span>
              ) : null}
            </button>

            <span
              title={contextMeta.label}
              className="hidden shrink-0 items-center rounded-full border border-[#5a3276] bg-[#301e40] px-2.5 py-1 text-[11px] font-semibold text-[#f8dcff] xl:inline-flex"
            >
              {contextMeta.shortLabel}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={[
                "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold",
                connectionState === "connected"
                  ? isServerMeeting
                    ? "bg-[#fee2e2] text-[#b91c1c]"
                    : "bg-[#f8dcff] text-[#6f0d82]"
                  : connectionState === "reconnecting"
                    ? "bg-[#fef3c7] text-[#92400e]"
                    : "bg-[#fee2e2] text-[#b91c1c]",
              ].join(" ")}
            >
              <span
                aria-hidden="true"
                className={[
                  "h-2 w-2 rounded-full",
                  connectionState === "connected"
                    ? isServerMeeting
                      ? "bg-[#b91c1c]"
                      : "bg-[#9312aa]"
                    : connectionState === "reconnecting"
                      ? "bg-[#d97706]"
                      : "bg-[#b91c1c]",
                ].join(" ")}
              />
              <span>
                {!isServerMeeting
                  ? connectionState === "connected"
                    ? elapsedSeconds !== null
                      ? `Pratinjau lokal · ${formatElapsedClock(elapsedSeconds)}`
                      : "Pratinjau lokal"
                    : connectionState === "reconnecting"
                      ? "Menyambung..."
                      : "Terputus"
                  : livekitStatus === "connected"
                    ? elapsedSeconds !== null
                      ? `Langsung · ${formatElapsedClock(elapsedSeconds)}`
                      : "Langsung"
                    : livekitStatus === "connecting" ||
                        livekitStatus === "reconnecting"
                      ? "Menyambung..."
                      : livekitStatus === "error"
                        ? "Koneksi terganggu"
                        : "Menunggu koneksi"}
              </span>
            </span>

            {!avatarEnabled ? (
              <StatusBadge tone={statusMeta.tone} label={statusMeta.label} />
            ) : null}

            <button
              type="button"
              onClick={() => {
                setSidePanelOpen(true)
                setActiveTab("participants")
              }}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-[#262130] px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[#352e42]"
            >
              <UsersIcon className="h-3.5 w-3.5 text-[#c7bdd2]" />
              <span>
                {effectiveParticipants.length}/{MAX_LIVE_PARTICIPANTS} peserta
              </span>
              {raisedHandCount > 0 ? (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-[#fdfb95] px-1.5 py-0.5 text-[10px] font-bold text-[#1e1e24]">
                  <HandRaiseIcon className="h-2.5 w-2.5" />
                  <span>{raisedHandCount}</span>
                </span>
              ) : null}
            </button>

            {!isServerMeeting ? (
              <button
                type="button"
                onClick={() => setQaSimulatorOpen((prev) => !prev)}
                aria-expanded={qaSimulatorOpen}
                className="min-h-8 rounded-full border border-[#3c344c] bg-[#262130] px-3 text-[11px] font-semibold text-[#e6deed] transition-colors hover:bg-[#352e42]"
              >
                Uji kondisi
              </button>
            ) : null}
          </div>
        </div>

        {/* Collapsible local QA simulator bar */}
        {qaSimulatorOpen ? (
          <div className="border-t border-[#322b40] bg-[#241e2e] px-3 py-2 sm:px-5">
            <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-2.5 text-[12px]">
              <p className="font-medium text-[#e6deed]">
                {isServerMeeting
                  ? `Panel uji lokal (peran server terkunci: ${role === "host" ? "Host" : "Peserta"}).`
                  : `Simulasi lokal (peran ${role === "host" ? "Host" : "Peserta"}): uji koneksi putus dan 6 status penerjemahan.`}
              </p>
              <div className="flex flex-wrap items-center gap-2">
                {!isServerMeeting ? (
                  <button
                    type="button"
                    onClick={() =>
                      handleSwitchRole(role === "host" ? "participant" : "host")
                    }
                    className="min-h-8 rounded-full bg-[#f8dcff] px-3 text-[11px] font-semibold text-[#6f0d82] hover:bg-[#f2c6ff]"
                  >
                    Ganti ke {role === "host" ? "Peserta" : "Host"}
                  </button>
                ) : null}
                {!isServerMeeting ? (
                  <button
                    type="button"
                    aria-pressed={simulateTenPreview}
                    onClick={() => setSimulateTenPreview((prev) => !prev)}
                    className={[
                      "min-h-10 rounded-full px-3 text-[11px] font-semibold transition-colors",
                      simulateTenPreview
                        ? "bg-[#fdfb95] text-[#1e1e24]"
                        : "border border-[#4a415d] bg-[#1b1822] text-white hover:bg-[#31293f]",
                    ].join(" ")}
                  >
                    {simulateTenPreview
                      ? "Matikan Simulasi 10 Peserta"
                      : "Simulasi 10 Peserta"}
                  </button>
                ) : null}
                {!isServerMeeting ? (
                  <button
                    type="button"
                    aria-pressed={simulateNoWebGL}
                    onClick={() => setSimulateNoWebGL((prev) => !prev)}
                    className={[
                      "min-h-10 rounded-full px-3 text-[11px] font-semibold transition-colors",
                      simulateNoWebGL
                        ? "bg-[#fdfb95] text-[#1e1e24]"
                        : "border border-[#4a415d] bg-[#1b1822] text-white hover:bg-[#31293f]",
                    ].join(" ")}
                  >
                    {simulateNoWebGL
                      ? "Pulihkan WebGL 3D"
                      : "Simulasi Tanpa WebGL"}
                  </button>
                ) : null}
                <button
                  type="button"
                  onClick={() =>
                    setConnectionState((prev) =>
                      prev === "connected" ? "disconnected" : "connected"
                    )
                  }
                  className="min-h-8 rounded-full border border-[#4a415d] bg-[#1b1822] px-3 text-[11px] font-semibold text-white hover:bg-[#31293f]"
                >
                  {connectionState === "connected"
                    ? "Simulasi Putus Koneksi"
                    : "Pulihkan Koneksi"}
                </button>
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#e6deed]">
                  <span>Status:</span>
                  <select
                    aria-label="Pilih status penerjemahan pratinjau"
                    value={translationStatus}
                    onChange={(event) =>
                      setTranslationStatus(
                        event.target.value as LiveTranslationStatus
                      )
                    }
                    className="min-h-8 rounded-lg border border-[#4a415d] bg-[#1b1822] px-2 text-[11px] text-white"
                  >
                    {(
                      Object.keys(LIVE_STATUS_META) as LiveTranslationStatus[]
                    ).map((key) => (
                      <option key={key} value={key}>
                        {LIVE_STATUS_META[key].label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>
          </div>
        ) : null}
      </header>

      {/* Main Viewport-Locked Workspace (Figma 497:1030) */}
      <main
        id="konten-utama"
        className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-3 px-3 py-3 sm:px-5 sm:pt-4 sm:pb-3 lg:min-h-0 lg:overflow-hidden"
      >
        {/* Polite status announcement region */}
        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {liveAnnouncement ?? ""}
        </div>

        {/* Compact connection & media alerts */}
        {connectionState === "disconnected" ? (
          <div
            role="alert"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 rounded-[14px] border border-[#f87171]/40 bg-[#3a1820] px-4 py-2.5 text-white"
          >
            <p className="text-[12px] text-[#fee2e2]">
              <strong className="font-bold text-[#fecaca]">
                Koneksi ke ruang pertemuan terputus.
              </strong>{" "}
              Periksa sambungan internet lalu sambung ulang.
            </p>
            <button
              type="button"
              onClick={() => void handleReconnect()}
              className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-white px-3.5 text-[11px] font-bold text-[#991b1b] hover:bg-[#fee2e2]"
            >
              <RefreshIcon className="h-3.5 w-3.5" />
              <span>Coba Sambung Ulang</span>
            </button>
          </div>
        ) : connectionState === "reconnecting" ? (
          <div
            role="status"
            className="shrink-0 rounded-[14px] border border-[#fbbf24]/40 bg-[#342a16] px-4 py-2 text-[12px] text-[#fef3c7]"
          >
            <strong className="font-bold">Menyambung ulang ke ruang pertemuan...</strong>{" "}
            Memulihkan koneksi dan status penerjemahan terbaru.
          </div>
        ) : null}

        {livekitError && connectionState !== "connected" ? (
          <div
            role="alert"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[#f87171]/40 bg-[#3a1820] px-4 py-2 text-[12px] text-[#fee2e2]"
          >
            <span>
              <strong className="font-bold text-[#fecaca]">
                Kendala sambungan LiveKit:
              </strong>{" "}
              {livekitError}
            </span>
            <button
              type="button"
              onClick={() => void handleReconnect()}
              className="min-h-8 cursor-pointer rounded-full bg-white px-3 text-[11px] font-bold text-[#991b1b] hover:bg-[#fee2e2]"
            >
              Sambung ulang
            </button>
          </div>
        ) : null}

        {media.permissionMessage ? (
          <div
            role="status"
            className="shrink-0 rounded-[14px] border border-[#fbbf24]/35 bg-[#322918] px-4 py-2 text-[12px] text-[#fef3c7]"
          >
            <strong className="font-bold">Izin kamera atau mikrofon dibatasi:</strong>{" "}
            {media.permissionMessage}
          </div>
        ) : null}

        {media.screenError ? (
          <div
            role="status"
            className="shrink-0 rounded-[14px] border border-[#fbbf24]/35 bg-[#322918] px-4 py-2 text-[12px] text-[#fef3c7]"
          >
            <strong className="font-bold">Berbagi layar tidak aktif:</strong>{" "}
            {media.screenError}
          </div>
        ) : null}

        {handError ? (
          <div
            role="alert"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[#f87171]/40 bg-[#3a1820] px-4 py-2 text-[12px] text-[#fee2e2]"
          >
            <span>
              <strong className="font-bold text-[#fecaca]">
                Gagal memperbarui angkat tangan:
              </strong>{" "}
              {handError}
            </span>
            <button
              type="button"
              onClick={() => setHandError(null)}
              className="min-h-8 cursor-pointer rounded-full border border-[#fecaca]/50 px-3 text-[11px] font-semibold text-[#fee2e2] hover:bg-[#4c1d28]"
            >
              Tutup
            </button>
          </div>
        ) : null}

        {snapshotSyncNotice ? (
          <div
            role="status"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2 rounded-[14px] border border-[#fbbf24]/35 bg-[#322918] px-4 py-2 text-[12px] text-[#fef3c7]"
          >
            <span>
              <strong className="font-bold">Sinkronisasi ruang tertunda:</strong>{" "}
              {snapshotSyncNotice}
            </span>
            <button
              type="button"
              onClick={() => void fetchSnapshotOnce({ manual: true })}
              className="min-h-8 cursor-pointer rounded-full bg-white px-3 text-[11px] font-bold text-[#4a4300] hover:bg-[#fef3c7]"
            >
              Muat ulang
            </button>
          </div>
        ) : null}

        {leaveError && !endDialogOpen ? (
          <div
            role="alert"
            className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 rounded-[14px] border border-[#f87171]/40 bg-[#3a1820] px-4 py-2.5 text-white"
          >
            <p className="text-[12px] text-[#fee2e2]">
              <strong className="font-bold text-[#fecaca]">
                Kamera &amp; mikrofon dimatikan, tetapi server belum mengonfirmasi keluar.
              </strong>{" "}
              {leaveError}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={leaving}
                onClick={() => void handleLeaveOnly()}
                className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-white px-3.5 text-[11px] font-bold text-[#991b1b] hover:bg-[#fee2e2] disabled:opacity-60"
              >
                <RefreshIcon className="h-3.5 w-3.5" />
                <span>{leaving ? "Mencoba keluar..." : "Coba Keluar Lagi"}</span>
              </button>
              <button
                type="button"
                disabled={leaving}
                onClick={handleForceExitToLive}
                className="inline-flex min-h-8 items-center rounded-full border border-[#fecaca]/50 bg-transparent px-3 text-[11px] font-semibold text-[#fee2e2] hover:bg-[#4c1d28] disabled:opacity-60"
              >
                Kembali ke /live
              </button>
            </div>
          </div>
        ) : null}

        {/* 3-Column Google Meet Grid: Stage + Subtitle | Visual BISINDO | White Side Drawer */}
        <div
          className={`grid flex-1 gap-4 lg:min-h-0 lg:overflow-hidden ${desktopGridClass}`}
        >
          {/* Column 1: LiveKit Media Stage + Compact Subtitle Strip */}
          <div className="flex min-w-0 flex-col gap-3 lg:min-h-0 lg:overflow-hidden">
            <LiveMediaStage
              isServerMeeting={isServerMeeting}
              livekitStatus={livekitStatus}
              meetingTitle={meetingMeta.title}
              contextId={meetingMeta.contextId}
              contextLabel={contextMeta.label}
              contextShortLabel={contextMeta.shortLabel}
              contextHint={contextMeta.hint}
              role={role}
              selfUserId={selfUserId}
              displayName={displayName}
              selfMicEnabled={effectiveMicEnabled}
              selfHandRaised={selfHandRaised}
              activeSpeakerId={
                isServerMeeting
                  ? serverActiveSpeakerId
                  : simulateTenPreview
                    ? "preview-user-2"
                    : null
              }
              botIdentity={dcState?.botIdentity ?? null}
              roster={serverRoster}
              raisedHands={
                isServerMeeting
                  ? serverRaisedHands
                  : simulateTenPreview
                    ? [
                        {
                          user_id: "preview-user-10",
                          display_name: "Peserta 10",
                          raised: true,
                          updated_at: "2027-01-01T03:00:00Z",
                        },
                      ]
                    : []
              }
              localMedia={localLiveKitMedia}
              fallbackLocalCameraStream={
                !isServerMeeting && media.cameraEnabled
                  ? media.cameraStream
                  : null
              }
              fallbackLocalScreenStream={
                !isServerMeeting ? media.screenStream : null
              }
              remoteParticipants={
                isServerMeeting
                  ? remoteMediaParticipants
                  : simulateTenPreview
                    ? previewSimulatedRemotes
                    : []
              }
              previewCaptionHint={
                !isServerMeeting
                  ? translationStatus === "idle"
                    ? "Mode pratinjau lokal · Belum ada ucapan aktif. Buka 'Uji kondisi' untuk mensimulasikan subtitle & status terjemahan."
                    : `Contoh pratinjau (${contextMeta.shortLabel}): ${activeSegment.text_id}`
                  : null
              }
              speakerMuted={!soundEnabled}
            />

            {/* Compact single-strip Subtitle bar matching Figma 497:1055 */}
            {captionsEnabled ? (
              <section
                aria-label="Subtitle bahasa Indonesia"
                data-subtitle-bar="true"
                className="flex shrink-0 flex-wrap items-center justify-between gap-3 rounded-[14px] bg-[#262130] px-5 py-3"
              >
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <span className="shrink-0 rounded-full bg-[#fdfb95] px-2.5 py-1 text-[10px] font-bold text-[#1e1e24]">
                    CC
                  </span>
                  <p
                    aria-live="polite"
                    className={[
                      "min-w-0 flex-1 leading-snug text-white",
                      captionSize === "large"
                        ? "text-[18px] font-semibold sm:text-[20px]"
                        : "text-[14px] font-semibold sm:text-[16px]",
                    ].join(" ")}
                  >
                    <span className="text-[#f8dcff]">
                      {livePresentation.subtitleSpeakerName}:
                    </span>{" "}
                    {livePresentation.subtitleText
                      ? `"${livePresentation.subtitleText}"`
                      : livePresentation.isDisrupted
                        ? "Layanan terjemahan sedang terganggu. Audio, video, dan chat tetap berjalan."
                        : "Menunggu ucapan pembicara aktif..."}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    aria-pressed={captionSize === "large"}
                    onClick={() =>
                      updateVisualPreference({
                        captionSize:
                          captionSize === "normal" ? "large" : "normal",
                      })
                    }
                    className="min-h-11 rounded-full bg-[#1b1822] px-3.5 text-[11px] font-semibold text-[#e6deed] transition-colors hover:bg-[#352e42]"
                  >
                    {captionSize === "large" ? "Teks Besar" : "Teks Normal"}
                  </button>
                </div>
              </section>
            ) : null}
          </div>

          {/* Column 2: Real 3D VRM Avatar Stage (S2-12) */}
          <LiveAvatarStage
            avatarId={preferredAvatar}
            avatarSize={avatarSize}
            enabled={avatarEnabled}
            cueSequence={isServerMeeting ? (dcState?.activeSequence ?? null) : null}
            cueClipsById={liveClipSnapshot.clipsById}
            serverClockOffsetMs={dcState?.serverClockOffsetMs ?? 0}
            activeRoomEpoch={dcState?.roomEpoch ?? null}
            activeSpeakerEpoch={dcState?.speakerEpoch ?? null}
            liveSessionActive={
              isServerMeeting && !sessionEnded && !ejectedMessage
            }
            presentation={livePresentation}
            forceNoWebGL={!isServerMeeting && simulateNoWebGL}
            onSelectAvatar={(nextId) =>
              updateVisualPreference({ preferredAvatar: nextId })
            }
            onToggleAvatarSize={() =>
              updateVisualPreference({
                avatarSize: avatarSize === "large" ? "normal" : "large",
              })
            }
            onEngineFallbackChange={setAvatarEngineFallback}
            onSequenceCueChange={handleAvatarSequenceCueChange}
          />

          {/* Column 3: Crisp White Side Drawer (Figma 497:1083) */}
          {sidePanelOpen ? (
            <aside
              aria-label="Panel komunikasi ruang pertemuan"
              className="flex min-w-0 flex-col overflow-hidden rounded-[20px] bg-white text-[#1e1e24] shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)] lg:min-h-0"
            >
              {/* WAI-ARIA pill tablist (Figma 497:1084) */}
              <div
                role="tablist"
                aria-label="Tab panel pertemuan"
                className="flex shrink-0 items-center gap-1.5 px-4 pt-4 pb-2.5"
              >
                {(
                  [
                    {
                      id: "chat" as const,
                      label: "Diskusi",
                    },
                    {
                      id: "participants" as const,
                      label: `Peserta (${effectiveParticipants.length})`,
                    },
                    {
                      id: "repeat" as const,
                      label:
                        pendingRepeatCount > 0
                          ? `Ulang (${pendingRepeatCount})`
                          : "Ulang",
                    },
                  ] as const
                ).map((tab, index) => {
                  const selected = activeTab === tab.id
                  const isRepeatHighlight =
                    tab.id === "repeat" && (selected || pendingRepeatCount > 0)
                  return (
                    <button
                      key={tab.id}
                      ref={(el) => {
                        tabButtonRefs.current[tab.id] = el
                      }}
                      role="tab"
                      type="button"
                      id={`tab-${tab.id}`}
                      aria-selected={selected}
                      aria-controls={`panel-${tab.id}`}
                      tabIndex={selected ? 0 : -1}
                      onClick={() => setActiveTab(tab.id)}
                      onKeyDown={(event) => handleTabKeyDown(event, index)}
                      className={[
                        "min-h-11 flex-1 whitespace-nowrap rounded-full px-2.5 text-[11px] font-semibold transition-colors",
                        selected && tab.id === "repeat"
                          ? "bg-[#fdfb95] text-[#4a4300]"
                          : selected
                            ? "bg-[#f8dcff] text-[#6f0d82]"
                            : isRepeatHighlight
                              ? "bg-[#fdfb95] text-[#4a4300] hover:bg-[#fcf874]"
                              : "bg-[#f7f7fa] text-[#52525b] hover:bg-[#efeaf5] hover:text-[#1e1e24]",
                      ].join(" ")}
                    >
                      {tab.label}
                    </button>
                  )
                })}
              </div>

              {/* Tab 1: Diskusi (Figma 497:1091) */}
              {activeTab === "chat" ? (
                <div
                  role="tabpanel"
                  id="panel-chat"
                  aria-labelledby="tab-chat"
                  className="flex min-h-0 flex-1 flex-col overflow-hidden"
                >
                  <div className="flex-1 space-y-2.5 overflow-y-auto px-4 py-1.5">
                    <ul className="space-y-2.5">
                      {chatMessages.map((msg) => (
                        <li
                          key={msg.id}
                          className="rounded-[12px] bg-[#f7f7fa] px-3 py-2.5 shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)]"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-bold text-[#6f0d82]">
                              {msg.senderName}
                              {msg.senderRole === "host" &&
                              !msg.senderName.includes("Host")
                                ? " (Host)"
                                : ""}
                            </span>
                            <span className="text-[10px] text-[#5c5c66]">
                              {msg.sentAtLabel}
                            </span>
                          </div>
                          <p className="mt-1 break-words text-[12px] leading-[1.4] text-[#1e1e24]">
                            {msg.text}
                          </p>
                        </li>
                      ))}
                    </ul>

                    {latestPendingRepeat ? (
                      <div className="space-y-2 rounded-[14px] bg-[#fdfb95] px-3.5 py-3 text-[#1e1e24] shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-[#1e1e24]">
                            Minta Ulang · {latestPendingRepeat.requesterName}
                          </span>
                          <span className="rounded-full bg-white px-2.5 py-1 text-[9px] font-semibold text-[#4a4300]">
                            Baru
                          </span>
                        </div>
                        <p className="text-[11px] font-medium leading-[1.4] text-[#4a4300]">
                          {latestPendingRepeat.contextText
                            ? `"${latestPendingRepeat.contextText}"`
                            : "Meminta pengulangan penjelasan terbaru."}
                        </p>
                        {role === "host" ? (
                          <div className="flex flex-wrap gap-2">
                            {latestPendingRepeat.status === "pending" ? (
                              <button
                                type="button"
                                disabled={
                                  repeatActionBusyId ===
                                  latestPendingRepeat.requestId
                                }
                                onClick={() =>
                                  void handleUpdateRepeatStatus(
                                    latestPendingRepeat.requestId,
                                    "acknowledged"
                                  )
                                }
                                className="min-h-11 flex-1 cursor-pointer rounded-full bg-white px-3 text-[11px] font-semibold text-[#6f0d82] transition-colors hover:bg-[#fdf4ff] disabled:cursor-not-allowed disabled:opacity-60"
                              >
                                Tanggapi
                              </button>
                            ) : null}
                            <button
                              type="button"
                              disabled={
                                repeatActionBusyId ===
                                latestPendingRepeat.requestId
                              }
                              onClick={() =>
                                void handleUpdateRepeatStatus(
                                  latestPendingRepeat.requestId,
                                  "closed"
                                )
                              }
                              className="min-h-11 flex-1 cursor-pointer rounded-full bg-[#9312aa] px-3 text-[11px] font-semibold text-white shadow-[0_2px_4px_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0f8f] disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              {repeatActionBusyId ===
                              latestPendingRepeat.requestId
                                ? "Menyimpan..."
                                : "Tandai selesai"}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  <form
                    onSubmit={handleSendChat}
                    noValidate
                    className="shrink-0 space-y-1.5 bg-white px-4 pt-2.5 pb-4"
                  >
                    <label htmlFor="live-chat-input" className="sr-only">
                      Kirim pesan diskusi
                    </label>
                    <div className="flex items-center gap-2 rounded-full bg-[#f7f7fa] py-1.5 pl-3.5 pr-1.5 focus-within:ring-2 focus-within:ring-[#9312aa]">
                      <input
                        id="live-chat-input"
                        type="text"
                        disabled={chatSending}
                        value={chatDraft}
                        onChange={(event) => {
                          setChatDraft(event.target.value)
                          if (chatError) {
                            setChatError(null)
                            setChatRetryable(false)
                          }
                        }}
                        placeholder="Tulis pesan..."
                        className="min-h-11 min-w-0 flex-1 bg-transparent text-[12px] text-[#1e1e24] placeholder:text-[#5c5c66] focus:outline-none disabled:opacity-60"
                      />
                      <button
                        type="submit"
                        disabled={chatSending}
                        className="min-h-11 shrink-0 rounded-full bg-[#9312aa] px-4 text-[11px] font-semibold text-white shadow-[0_2px_4px_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0f8f] disabled:opacity-60"
                      >
                        {chatSending ? "Mengirim..." : "Kirim"}
                      </button>
                    </div>
                    {chatError ? (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] font-medium text-[#b91c1c]"
                      >
                        <span>{chatError}</span>
                        {chatRetryable ? (
                          <button
                            type="button"
                            disabled={chatSending}
                            onClick={() => void submitChatDraft()}
                            className="inline-flex min-h-8 shrink-0 cursor-pointer items-center rounded-full border border-[#fca5a5] bg-white px-3 text-[11px] font-bold text-[#991b1b] hover:bg-[#fee2e2] disabled:opacity-60"
                          >
                            Coba kirim lagi
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </form>
                </div>
              ) : null}

              {/* Tab 2: Peserta (internally scrollable) */}
              {activeTab === "participants" ? (
                <div
                  role="tabpanel"
                  id="panel-participants"
                  aria-labelledby="tab-participants"
                  className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3.5"
                >
                  <p className="text-[12px] text-[#52525b]">
                    Maksimal {MAX_LIVE_PARTICIPANTS} peserta bersamaan termasuk host.
                  </p>
                  {speakerNotice ? (
                    <div
                      role="status"
                      className="rounded-[12px] border border-[#fcd34d] bg-[#fef3c7] px-3 py-2 text-[11px] font-medium text-[#92400e]"
                    >
                      {speakerNotice}
                    </div>
                  ) : null}
                  {(() => {
                    const participantsPanelMode =
                      resolveParticipantsPanelViewState({
                        isServerMeeting,
                        serverSnapshotLoaded,
                        participantCount: effectiveParticipants.length,
                      })
                    if (participantsPanelMode === "loading") {
                      return (
                        <p
                          role="status"
                          className="rounded-[14px] border border-[#ece7f2] bg-[#faf8fc] p-3 text-[12px] text-[#52525b]"
                        >
                          Memuat daftar peserta aktif dari server...
                        </p>
                      )
                    }
                    if (participantsPanelMode === "empty") {
                      return (
                        <p className="rounded-[14px] border border-[#ece7f2] bg-[#faf8fc] p-3 text-[12px] text-[#52525b]">
                          Belum ada peserta aktif yang tercatat di ruang ini.
                        </p>
                      )
                    }
                    return (
                      <>
                        {participantsPanelMode === "list_syncing" ? (
                          <p
                            role="status"
                            className="rounded-[12px] border border-[#ece7f2] bg-[#faf8fc] px-3 py-2 text-[11px] text-[#52525b]"
                          >
                            Menyelaraskan status peserta dan peran dari server...
                          </p>
                        ) : null}
                        <ul className="space-y-2">
                          {effectiveParticipants.map((person) => {
                            const isCurrentFloor =
                              Boolean(serverActiveSpeakerId) &&
                              serverActiveSpeakerId?.toLowerCase() ===
                                person.id.toLowerCase()
                            const isSpeakerBusy =
                              speakerActionBusyId === person.id ||
                              (isCurrentFloor &&
                                speakerActionBusyId === "__clear__")
                            return (
                              <li
                                key={person.id}
                                className="space-y-2 rounded-[14px] border border-[#ece7f2] bg-[#faf8fc] p-3"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div className="min-w-0 space-y-0.5">
                                    <p className="truncate text-[13px] font-semibold text-[#1e1e24]">
                                      {person.displayName}
                                    </p>
                                    <p className="text-[11px] text-[#52525b]">
                                      {person.role === "host" ? "Host" : "Peserta"}
                                      {person.isSpeaking ? " · Pembicara aktif" : ""}
                                      {person.handRaised ? " · Angkat tangan" : ""}
                                    </p>
                                  </div>
                                </div>

                                {role === "host" ? (
                                  <div className="flex flex-wrap gap-1.5">
                                    {isServerMeeting ? (
                                      <Button
                                        variant={isCurrentFloor ? "soft" : "outline"}
                                        size="sm"
                                        disabled={Boolean(speakerActionBusyId)}
                                        onClick={() =>
                                          void handleSetActiveSpeaker(
                                            isCurrentFloor ? null : person.id
                                          )
                                        }
                                      >
                                        {isSpeakerBusy
                                          ? "Menyimpan..."
                                          : isCurrentFloor
                                            ? "Cabut giliran"
                                            : "Beri giliran"}
                                      </Button>
                                    ) : null}
                                    {!person.isSelf ? (
                                      <Button
                                        variant="outline"
                                        size="sm"
                                        onClick={() => {
                                          setEjectError(null)
                                          setEjectTarget(person)
                                        }}
                                      >
                                        Keluarkan
                                      </Button>
                                    ) : null}
                                  </div>
                                ) : null}
                              </li>
                            )
                          })}
                        </ul>
                      </>
                    )
                  })()}
                </div>
              ) : null}

              {/* Tab 3: Smart Repeat Request (internally scrollable) */}
              {activeTab === "repeat" ? (
                <div
                  role="tabpanel"
                  id="panel-repeat"
                  aria-labelledby="tab-repeat"
                  className="flex min-h-0 flex-1 flex-col overflow-hidden"
                >
                  <div className="shrink-0 space-y-2.5 border-b border-[#ece7f2] p-3">
                    <div className="space-y-2 rounded-[14px] border border-[#e7df6d] bg-[#fefce8] p-3">
                      <p className="text-[12px] font-bold text-[#4a4300]">
                        Minta Ulang tanpa mikrofon
                      </p>
                      <p className="text-[11px] leading-relaxed text-[#4a4300]">
                        {hasContextSegmentAvailable
                          ? "Akan menautkan konteks subtitle terbaru atau pilih permintaan umum."
                          : "Belum ada subtitle terbaru. Permintaan akan dikirim sebagai permintaan umum ke host."}
                      </p>
                      <button
                        type="button"
                        disabled={
                          repeatSubmitting || repeatCooldownRemainingSec > 0
                        }
                        onClick={() =>
                          void handleSendRepeatRequest(
                            hasContextSegmentAvailable ? "context" : "general"
                          )
                        }
                        className="inline-flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-full bg-[#fdfb95] px-4 text-[12px] font-bold text-[#1e1e24] ring-1 ring-[#d8cf4f] transition-colors hover:bg-[#fcf874] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <RepeatHandIcon className="h-4 w-4" />
                        <span>
                          {repeatSubmitting
                            ? "Mengirim Minta Ulang..."
                            : repeatCooldownRemainingSec > 0
                              ? `Tunggu ${repeatCooldownRemainingSec} detik...`
                              : hasContextSegmentAvailable
                                ? "Kirim Minta Ulang (Konteks)"
                                : "Kirim Minta Ulang Umum"}
                        </span>
                      </button>

                      {hasContextSegmentAvailable ? (
                        <button
                          type="button"
                          disabled={
                            repeatSubmitting || repeatCooldownRemainingSec > 0
                          }
                          onClick={() => void handleSendRepeatRequest("general")}
                          className="inline-flex min-h-11 w-full cursor-pointer items-center justify-center rounded-full border border-[#d8cf4f] bg-white px-3.5 text-[12px] font-semibold text-[#4a4300] transition-colors hover:bg-[#fefce8] focus-visible:outline focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa] disabled:cursor-not-allowed disabled:opacity-60"
                        >
                          Permintaan Umum (Tanpa Konteks)
                        </button>
                      ) : null}
                    </div>

                    {repeatNotice ? (
                      <div
                        role={repeatNotice.tone === "error" ? "alert" : "status"}
                        aria-live="polite"
                        className={[
                          "space-y-2 rounded-[12px] border px-3 py-2 text-[12px]",
                          repeatNotice.tone === "error"
                            ? "border-[#fca5a5] bg-[#fee2e2] text-[#991b1b]"
                            : repeatNotice.tone === "warning"
                              ? "border-[#fcd34d] bg-[#fef3c7] text-[#92400e]"
                              : repeatNotice.tone === "success"
                                ? "border-[#86efac] bg-[#dcfce7] text-[#166534]"
                                : "border-[#d8b4e2] bg-[#fdf4ff] text-[#6f0d82]",
                        ].join(" ")}
                      >
                        <p className="font-medium leading-snug">
                          {repeatNotice.message}
                        </p>
                        {repeatNotice.retryMode ? (
                          <button
                            type="button"
                            disabled={repeatSubmitting}
                            onClick={() =>
                              void handleSendRepeatRequest(
                                repeatNotice.retryMode
                              )
                            }
                            className="inline-flex min-h-9 cursor-pointer items-center rounded-full bg-white px-3 text-[11px] font-bold text-[#991b1b] ring-1 ring-[#fca5a5] hover:bg-[#fef2f2]"
                          >
                            Coba Kirim Lagi
                          </button>
                        ) : null}
                      </div>
                    ) : null}

                    {role !== "host" && myActiveRepeat ? (
                      <div className="space-y-1 rounded-[12px] border border-[#d8b4e2] bg-[#fdf4ff] p-2.5 text-[11px] text-[#6f0d82]">
                        <p className="font-bold">
                          Status permintaan Anda:{" "}
                          {getRepeatStatusCopy(myActiveRepeat.status).label}
                        </p>
                        <p className="leading-snug text-[#4a1d57]">
                          {
                            getRepeatStatusCopy(myActiveRepeat.status)
                              .participantDetail
                          }
                        </p>
                      </div>
                    ) : null}
                  </div>

                  <div className="flex-1 overflow-y-auto p-3">
                    {isServerMeeting && !serverSnapshotLoaded ? (
                      <p role="status" className="text-[12px] text-[#52525b]">
                        Memuat antrean Minta Ulang dari server...
                      </p>
                    ) : repeatRequests.length === 0 ? (
                      <p className="text-[12px] text-[#52525b]">
                        Belum ada permintaan Minta Ulang pada sesi ini.
                      </p>
                    ) : (
                      <ul className="space-y-2">
                        {repeatRequests.map((req) => {
                          const meta = getRepeatStatusCopy(req.status)
                          const isBusyItem =
                            repeatActionBusyId === req.requestId
                          return (
                            <li
                              key={req.requestId}
                              className={[
                                "space-y-1.5 rounded-[14px] border p-3",
                                req.status === "pending"
                                  ? "border-[#e7df6d] bg-[#fefce8]"
                                  : req.status === "acknowledged"
                                    ? "border-[#d8b4e2] bg-[#fdf4ff]"
                                    : "border-[#ece7f2] bg-[#faf8fc]",
                              ].join(" ")}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span className="text-[12px] font-bold text-[#1e1e24]">
                                  {req.requesterName} · {req.createdAtLabel}
                                </span>
                                <StatusBadge
                                  tone={meta.tone}
                                  label={meta.label}
                                />
                              </div>
                              <p className="text-[12px] leading-relaxed text-[#52525b]">
                                {req.contextText
                                  ? `"${req.contextText}"`
                                  : req.segmentId
                                    ? "Terkait potongan subtitle terbaru."
                                    : "Permintaan umum tanpa potongan subtitle."}
                              </p>
                              {role === "host" && req.status !== "closed" ? (
                                <div className="flex flex-wrap gap-2 pt-0.5">
                                  {req.status === "pending" ? (
                                    <Button
                                      variant="soft"
                                      size="sm"
                                      disabled={isBusyItem}
                                      onClick={() =>
                                        void handleUpdateRepeatStatus(
                                          req.requestId,
                                          "acknowledged"
                                        )
                                      }
                                    >
                                      {isBusyItem ? "Menyimpan..." : "Tanggapi"}
                                    </Button>
                                  ) : null}
                                  <Button
                                    variant="outline"
                                    size="sm"
                                    disabled={isBusyItem}
                                    onClick={() =>
                                      void handleUpdateRepeatStatus(
                                        req.requestId,
                                        "closed"
                                      )
                                    }
                                  >
                                    {isBusyItem
                                      ? "Menyimpan..."
                                      : "Tandai Selesai"}
                                  </Button>
                                </div>
                              ) : null}
                            </li>
                          )
                        })}
                      </ul>
                    )}
                  </div>
                </div>
              ) : null}
            </aside>
          ) : null}
        </div>
      </main>

      {/* Centered Google Meet Control Dock matching Figma 497:1116 */}
      <footer className="sticky bottom-0 z-20 shrink-0 border-t border-[#2a2436] bg-[#1b1822] pb-[env(safe-area-inset-bottom)] md:border-t-0">
        {/* Mobile expandable tray */}
        {mobileMoreOpen ? (
          <div className="border-b border-[#2e283b] bg-[#241f2d] px-3 py-2.5 md:hidden">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={screenShareDisabled}
                aria-pressed={effectiveScreenActive}
                onClick={() => void handleToggleScreenShare()}
                className={[
                  "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold disabled:cursor-not-allowed disabled:opacity-55",
                  effectiveScreenActive
                    ? "bg-[#9312aa] text-white"
                    : "border border-[#453c57] bg-[#1b1822] text-white",
                ].join(" ")}
              >
                <ScreenShareIcon className="h-4 w-4" />
                <span>
                  {effectiveScreenActive ? "Hentikan Layar" : "Bagikan layar"}
                </span>
              </button>

              <button
                type="button"
                aria-pressed={selfHandRaised}
                disabled={handActionBusy}
                onClick={() => void handleToggleHand()}
                className={[
                  "inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold disabled:cursor-not-allowed disabled:opacity-60",
                  selfHandRaised
                    ? "bg-[#fdfb95] text-[#1e1e24]"
                    : "border border-[#453c57] bg-[#1b1822] text-white",
                ].join(" ")}
              >
                <HandRaiseIcon className="h-4 w-4" />
                <span>
                  {selfHandRaised ? "Turunkan tangan" : "Angkat tangan"}
                </span>
              </button>

              <button
                type="button"
                aria-pressed={soundEnabled}
                aria-label="Suara pembicara"
                onClick={() =>
                  updateVisualPreference({ soundEnabled: !soundEnabled })
                }
                className={[
                  "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-bold",
                  soundEnabled
                    ? "bg-[#f8dcff] text-[#6f0d82]"
                    : "border border-[#453c57] bg-[#1b1822] text-white",
                ].join(" ")}
              >
                {soundEnabled ? (
                  <VolumeOnIcon className="h-4 w-4" />
                ) : (
                  <VolumeOffIcon className="h-4 w-4" />
                )}
                <span>{soundEnabled ? "Suara" : "Senyap"}</span>
              </button>

              <button
                type="button"
                aria-pressed={captionsEnabled}
                onClick={() =>
                  updateVisualPreference({ captionsEnabled: !captionsEnabled })
                }
                className={[
                  "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-bold",
                  captionsEnabled
                    ? "bg-[#f8dcff] text-[#6f0d82]"
                    : "border border-[#453c57] bg-[#1b1822] text-white",
                ].join(" ")}
              >
                <CaptionIcon className="h-4 w-4" />
                <span>CC</span>
              </button>

              <button
                type="button"
                aria-pressed={avatarEnabled}
                onClick={() =>
                  updateVisualPreference({ avatarEnabled: !avatarEnabled })
                }
                className={[
                  "inline-flex min-h-11 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-bold",
                  avatarEnabled
                    ? "bg-[#f8dcff] text-[#6f0d82]"
                    : "border border-[#453c57] bg-[#1b1822] text-white",
                ].join(" ")}
              >
                <AccessibilityIcon className="h-4 w-4" />
                <span>Avatar</span>
              </button>
            </div>
          </div>
        ) : null}

        {/* Mobile compact 1-row 6-button bar */}
        <div className="grid grid-cols-6 gap-1.5 px-2 py-2 md:hidden">
          <button
            type="button"
            aria-pressed={effectiveMicEnabled}
            onClick={() => void handleToggleMic()}
            className={[
              "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-[12px] px-1 text-[11px] font-semibold",
              effectiveMicEnabled
                ? "bg-[#9312aa] text-white"
                : "bg-white text-[#1e1e24]",
            ].join(" ")}
          >
            {effectiveMicEnabled ? (
              <MicIcon className="h-4 w-4" />
            ) : (
              <MicOffIcon className="h-4 w-4" />
            )}
            <span>Mic</span>
          </button>

          <button
            type="button"
            aria-pressed={effectiveCameraEnabled}
            onClick={() => void handleToggleCamera()}
            className={[
              "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-[12px] px-1 text-[11px] font-semibold",
              effectiveCameraEnabled
                ? "bg-[#9312aa] text-white"
                : "bg-[#262130] text-white",
            ].join(" ")}
          >
            {effectiveCameraEnabled ? (
              <VideoLiveIcon className="h-4 w-4" />
            ) : (
              <CameraOffIcon className="h-4 w-4" />
            )}
            <span>Kamera</span>
          </button>

          <button
            type="button"
            disabled={repeatSubmitting}
            onClick={() =>
              void handleSendRepeatRequest(
                hasContextSegmentAvailable ? "context" : "general"
              )
            }
            className="flex min-h-11 cursor-pointer flex-col items-center justify-center gap-0.5 rounded-[12px] bg-[#fdfb95] px-1 text-[11px] font-bold text-[#1e1e24] disabled:cursor-not-allowed disabled:opacity-60"
          >
            <RepeatHandIcon className="h-4 w-4" />
            <span>Ulang</span>
          </button>

          <button
            type="button"
            aria-expanded={sidePanelOpen}
            onClick={() => setSidePanelOpen((prev) => !prev)}
            className={[
              "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-[12px] px-1 text-[11px] font-semibold",
              sidePanelOpen
                ? "bg-[#f8dcff] text-[#6f0d82]"
                : "bg-[#262130] text-white",
            ].join(" ")}
          >
            <ChatBubbleIcon className="h-4 w-4" />
            <span>Panel</span>
          </button>

          <button
            type="button"
            aria-expanded={mobileMoreOpen}
            onClick={() => setMobileMoreOpen((prev) => !prev)}
            className={[
              "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-[12px] px-1 text-[11px] font-semibold",
              mobileMoreOpen
                ? "bg-[#f8dcff] text-[#6f0d82]"
                : "bg-[#262130] text-white",
            ].join(" ")}
          >
            <CaptionIcon className="h-4 w-4" />
            <span>Lainnya</span>
          </button>

          <button
            type="button"
            disabled={leaving || ending}
            onClick={() => {
              if (role === "host") {
                setEndError(null)
                setEndDialogOpen(true)
              } else {
                void handleLeaveOnly()
              }
            }}
            className="flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-[12px] bg-[#dc2626] px-1 text-[11px] font-bold text-white disabled:opacity-60"
          >
            <PhoneOffIcon className="h-4 w-4" />
            <span>Keluar</span>
          </button>
        </div>

        {/* Desktop & Tablet Centered Control Dock (Figma 497:1116) */}
        <div className="mx-auto hidden min-h-[78px] max-w-[1600px] flex-wrap items-center justify-center gap-2.5 px-4 py-3 md:flex lg:gap-3 lg:px-6">
          <button
            type="button"
            aria-pressed={effectiveMicEnabled}
            aria-label={
              effectiveMicEnabled ? "Matikan mikrofon" : "Nyalakan mikrofon"
            }
            onClick={() => void handleToggleMic()}
            className={[
              "flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full transition-colors",
              effectiveMicEnabled
                ? "bg-[#9312aa] text-white hover:bg-[#7b0f8f]"
                : "bg-white text-[#1e1e24] hover:bg-[#f4eff6]",
            ].join(" ")}
          >
            {effectiveMicEnabled ? (
              <MicIcon className="h-5 w-5" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src="/images/live/icon-mic-muted.svg"
                alt=""
                aria-hidden="true"
                width={18}
                height={18}
                className="h-[18px] w-[18px] shrink-0"
              />
            )}
          </button>

          <button
            type="button"
            aria-pressed={effectiveCameraEnabled}
            aria-label={
              effectiveCameraEnabled ? "Matikan kamera" : "Nyalakan kamera"
            }
            onClick={() => void handleToggleCamera()}
            className={[
              "flex h-[46px] w-[46px] shrink-0 items-center justify-center rounded-full transition-colors",
              effectiveCameraEnabled
                ? "bg-[#9312aa] text-white hover:bg-[#7b0f8f]"
                : "bg-[#262130] text-white hover:bg-[#352e42]",
            ].join(" ")}
          >
            {effectiveCameraEnabled ? (
              <VideoLiveIcon className="h-5 w-5" />
            ) : (
              <CameraOffIcon className="h-5 w-5" />
            )}
          </button>

          <button
            type="button"
            disabled={screenShareDisabled}
            aria-pressed={effectiveScreenActive}
            onClick={() => void handleToggleScreenShare()}
            className={[
              "inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-4 text-[12px] font-semibold shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)] transition-colors disabled:cursor-not-allowed disabled:opacity-55 lg:gap-2",
              effectiveScreenActive
                ? "bg-[#9312aa] text-white hover:bg-[#7b0f8f]"
                : "bg-[#262130] text-white hover:bg-[#352e42]",
            ].join(" ")}
          >
            <ScreenShareIcon className="h-4 w-4" />
            <span>
              {effectiveScreenActive ? "Hentikan layar" : "Bagikan layar"}
            </span>
          </button>

          <button
            type="button"
            aria-pressed={selfHandRaised}
            disabled={handActionBusy}
            onClick={() => void handleToggleHand()}
            className={[
              "inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-4 text-[12px] font-semibold shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)] transition-colors disabled:cursor-not-allowed disabled:opacity-60 lg:gap-2",
              selfHandRaised
                ? "bg-[#fdfb95] text-[#1e1e24]"
                : "bg-[#262130] text-white hover:bg-[#352e42]",
            ].join(" ")}
          >
            <HandRaiseIcon className="h-4 w-4" />
            <span>
              {handActionBusy
                ? "Memperbarui..."
                : selfHandRaised
                  ? "Turunkan tangan"
                  : "Angkat tangan"}
            </span>
          </button>

          <button
            type="button"
            disabled={repeatSubmitting}
            onClick={() =>
              void handleSendRepeatRequest(
                hasContextSegmentAvailable ? "context" : "general"
              )
            }
            className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-[#fdfb95] px-[18px] text-[12px] font-semibold text-[#1e1e24] shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)] transition-colors hover:bg-[#fcf874] disabled:cursor-not-allowed disabled:opacity-60 lg:gap-2"
          >
            <RepeatHandIcon className="h-4 w-4" />
            <span>
              {repeatSubmitting ? "Mengirim..." : "Minta Ulang"}
            </span>
          </button>

          <button
            type="button"
            aria-pressed={soundEnabled}
            aria-label="Suara pembicara"
            onClick={() =>
              updateVisualPreference({ soundEnabled: !soundEnabled })
            }
            className={[
              "inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)] transition-colors",
              soundEnabled
                ? "bg-[#f8dcff] text-[#6f0d82] hover:bg-[#f2c6ff]"
                : "bg-[#262130] text-[#e6deed] hover:bg-[#352e42]",
            ].join(" ")}
          >
            {soundEnabled ? (
              <VolumeOnIcon className="h-4 w-4" />
            ) : (
              <VolumeOffIcon className="h-4 w-4" />
            )}
            <span>{soundEnabled ? "Suara" : "Senyap"}</span>
          </button>

          <button
            type="button"
            aria-pressed={captionsEnabled}
            onClick={() =>
              updateVisualPreference({ captionsEnabled: !captionsEnabled })
            }
            className={[
              "inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)] transition-colors",
              captionsEnabled
                ? "bg-[#f8dcff] text-[#6f0d82] hover:bg-[#f2c6ff]"
                : "bg-[#262130] text-[#e6deed] hover:bg-[#352e42]",
            ].join(" ")}
          >
            <CaptionIcon className="h-4 w-4" />
            <span>CC</span>
          </button>

          <button
            type="button"
            aria-pressed={avatarEnabled}
            onClick={() =>
              updateVisualPreference({ avatarEnabled: !avatarEnabled })
            }
            className={[
              "inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)] transition-colors",
              avatarEnabled
                ? "bg-[#f8dcff] text-[#6f0d82] hover:bg-[#f2c6ff]"
                : "bg-[#262130] text-[#e6deed] hover:bg-[#352e42]",
            ].join(" ")}
          >
            <AccessibilityIcon className="h-4 w-4" />
            <span>Avatar</span>
          </button>

          <button
            type="button"
            aria-expanded={sidePanelOpen}
            onClick={() => setSidePanelOpen((prev) => !prev)}
            className={[
              "inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)] transition-colors",
              sidePanelOpen
                ? "bg-[#342c44] text-white ring-1 ring-[#7c5699]"
                : "bg-[#262130] text-[#e6deed] hover:bg-[#352e42]",
            ].join(" ")}
          >
            <ChatBubbleIcon className="h-4 w-4" />
            <span>Panel</span>
          </button>

          <button
            type="button"
            disabled={leaving || ending}
            onClick={() => {
              if (role === "host") {
                setEndError(null)
                setEndDialogOpen(true)
              } else {
                void handleLeaveOnly()
              }
            }}
            className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-full bg-[#dc2626] px-5 text-[12px] font-semibold text-white shadow-[0_2px_4px_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#b91c1c] disabled:opacity-60 lg:gap-2"
          >
            <PhoneOffIcon className="h-4 w-4" />
            <span>
              {leaving
                ? "Keluar..."
                : role === "host"
                  ? "Keluar Panggilan"
                  : "Keluar"}
            </span>
          </button>
        </div>
      </footer>

      {/* Host confirmation dialog: Leave vs End for all */}
      <Dialog
        open={endDialogOpen}
        onClose={() => {
          if (!leaving && !ending) setEndDialogOpen(false)
        }}
        title="Akhiri atau keluar dari pertemuan?"
        description="Sebagai host, Anda dapat mengakhiri sesi untuk seluruh peserta atau keluar sementara tanpa menutup ruangan."
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={leaving || ending}
              onClick={() => setEndDialogOpen(false)}
            >
              Batal
            </Button>
            {leaveError ? (
              <Button
                variant="ghost"
                size="sm"
                disabled={leaving || ending}
                onClick={handleForceExitToLive}
              >
                Kembali ke /live
              </Button>
            ) : null}
            <Button
              variant="outline"
              size="sm"
              disabled={leaving || ending}
              onClick={() => void handleLeaveOnly()}
            >
              {leaving
                ? "Keluar..."
                : leaveError
                  ? "Coba Keluar Lagi"
                  : "Keluar Saja"}
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={leaving || ending}
              onClick={() => void handleEndForAll()}
            >
              {ending ? "Mengakhiri..." : "Akhiri untuk Semua"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {endError ? (
            <Alert
              tone="error"
              title="Gagal mengakhiri pertemuan"
              description={endError}
            />
          ) : null}
          {leaveError ? (
            <Alert
              tone="error"
              title="Server belum mengonfirmasi keluar"
              description={`Kamera dan mikrofon lokal sudah dimatikan. ${leaveError}`}
            />
          ) : null}
          <p className="text-sm leading-relaxed text-[#6b6b76]">
            Jika pertemuan diakhiri untuk semua peserta, tautan sesi ini tidak dapat dimasuki kembali.
          </p>
        </div>
      </Dialog>

      {/* Host confirmation dialog: Eject participant */}
      <Dialog
        open={Boolean(ejectTarget)}
        onClose={() => {
          if (!ejectBusy) {
            setEjectTarget(null)
            setEjectError(null)
          }
        }}
        title="Keluarkan peserta dari ruang?"
        description={
          ejectTarget
            ? `${ejectTarget.displayName} akan dikeluarkan dari sesi ini.`
            : undefined
        }
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              disabled={ejectBusy}
              onClick={() => {
                setEjectTarget(null)
                setEjectError(null)
              }}
            >
              Batal
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={ejectBusy}
              onClick={() => void handleConfirmEject()}
            >
              {ejectBusy
                ? "Mengeluarkan..."
                : ejectError
                  ? "Coba Keluarkan Lagi"
                  : "Keluarkan Peserta"}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {ejectError ? (
            <Alert
              tone="error"
              title="Gagal mengeluarkan peserta"
              description={ejectError}
            />
          ) : null}
          <p className="text-sm leading-relaxed text-[#52525b]">
            Peserta yang dikeluarkan langsung dicabut aksesnya dan tidak dapat masuk kembali ke sesi yang sama.
          </p>
        </div>
      </Dialog>
    </div>
  )
}
