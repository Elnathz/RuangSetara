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
  MaximizeIcon,
  MicIcon,
  MicOffIcon,
  PhoneOffIcon,
  RefreshIcon,
  RepeatHandIcon,
  ScreenShareIcon,
  StatusBadge,
  UsersIcon,
  VideoLiveIcon,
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
import {
  CHAT_RATE_LIMIT_COUNT,
  CHAT_RATE_LIMIT_WINDOW_MS,
  DEFAULT_LEARNING_CONTEXT,
  getLearningContextMeta,
  getPreviewRoomSamples,
  INITIAL_ROOM_PARTICIPANTS,
  LIVE_STATUS_META,
  MAX_CHAT_LENGTH,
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
import {
  acknowledgeRepeatRequest,
  clearMeetingJoinTicket,
  closeRepeatRequest,
  createRepeatRequest,
  ejectMeetingParticipant,
  endMeeting,
  getMeetingSnapshot,
  isUuidString,
  leaveMeeting,
  loadMeetingJoinTicket,
  resolveMeetingByCode,
  setMeetingHandRaise,
  type ServerHandRaiseEntry,
  type ServerMeetingSnapshot,
  type ServerRepeatItem,
  type ServerSnapshotParticipant,
  type ServerSnapshotSegment,
  type StoredMeetingJoinTicket,
} from "@/features/live/meetings-api"
import {
  DEFAULT_SNAPSHOT_POLL_MS,
  REPEAT_COOLDOWN_FALLBACK_SECONDS,
  generateClientRequestUuid,
  getRepeatStatusCopy,
  mergeServerRosterWithHands,
  reconcileServerRepeatState,
  resolveRepeatSubmitGuard,
  resolveSnapshotPollOutcome,
  toLiveRepeatRequest,
} from "@/features/live/room-controls-helpers"
import {
  loadPrejoinSelection,
  useMediaDevices,
} from "@/features/live/use-media-devices"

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

function getInitials(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
  if (parts.length === 0) return "RS"
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return `${parts[0][0]}${parts[1][0]}`.toUpperCase()
}

export function LiveRoomView({
  meetingId,
  code,
  initialRole = "host",
}: LiveRoomViewProps) {
  const router = useRouter()
  const localVideoRef = useRef<HTMLVideoElement>(null)
  const screenVideoRef = useRef<HTMLVideoElement>(null)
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
    useState<LiveConnectionState>("connected")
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
  const [serverRaisedHands, setServerRaisedHands] = useState<
    ServerHandRaiseEntry[]
  >([])
  const [serverActiveSpeakerId, setServerActiveSpeakerId] = useState<
    string | null
  >(null)
  const [serverRecentSegments, setServerRecentSegments] = useState<
    ServerSnapshotSegment[]
  >([])
  const [snapshotSyncNotice, setSnapshotSyncNotice] = useState<string | null>(
    null
  )

  const latestServerSegment =
    serverRecentSegments.length > 0
      ? serverRecentSegments[serverRecentSegments.length - 1]
      : null
  const activeSegment = useMemo(() => {
    if (isServerMeeting && latestServerSegment) {
      const speakerMember = serverRoster.find(
        (member) =>
          member.id.toLowerCase() ===
          latestServerSegment.speaker_id.toLowerCase()
      )
      return {
        segment_id: latestServerSegment.segment_id,
        text_id: latestServerSegment.text_id,
        speaker_name: speakerMember?.display_name ?? "Pembicara Aktif",
      }
    }
    return previewSamples.segment
  }, [
    isServerMeeting,
    latestServerSegment,
    previewSamples.segment,
    serverRoster,
  ])

  const [sampleContextId, setSampleContextId] = useState(meetingMeta.contextId)
  const [chatMessages, setChatMessages] = useState<LiveChatMessage[]>(
    () => previewSamples.chat
  )
  const [chatDraft, setChatDraft] = useState("")
  const [chatError, setChatError] = useState<string | null>(null)
  const chatTimestampsRef = useRef<number[]>([])

  const [repeatRequests, setRepeatRequests] = useState<LiveRepeatRequest[]>(
    () => (isServerMeeting ? [] : previewSamples.repeatRequests)
  )
  if (sampleContextId !== meetingMeta.contextId) {
    setSampleContextId(meetingMeta.contextId)
    setChatMessages(previewSamples.chat)
    if (!isServerMeeting) {
      setRepeatRequests(previewSamples.repeatRequests)
    }
  }
  const [myActiveRepeat, setMyActiveRepeat] = useState<ServerRepeatItem | null>(
    null
  )
  const myActiveRepeatRef = useRef<ServerRepeatItem | null>(null)
  const closedRepeatArchiveRef = useRef<LiveRepeatRequest[]>([])
  const snapshotSeqRef = useRef(0)

  const [repeatSubmitting, setRepeatSubmitting] = useState(false)
  const [repeatActionBusyId, setRepeatActionBusyId] = useState<string | null>(
    null
  )
  const [repeatCooldownUntilMs, setRepeatCooldownUntilMs] = useState(0)
  const [cooldownNowMs, setCooldownNowMs] = useState(0)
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

  const applyServerSnapshot = useCallback(
    (snapshot: ServerMeetingSnapshot) => {
      setServerSnapshotLoaded(true)
      setSnapshotSyncNotice(null)
      setConnectionState("connected")
      setServerRoster(snapshot.participants)
      setServerActiveSpeakerId(snapshot.active_speaker_id)
      setServerRecentSegments(snapshot.recent_segments)
      setTranslationStatus(snapshot.status)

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
    [selfUserId]
  )

  const handleTerminalServerState = useCallback(
    (
      outcome:
        | { kind: "redirect_login" }
        | { kind: "ejected"; message: string }
        | { kind: "room_ended" }
    ) => {
      stopAllMediaRef.current()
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
    [code, meetingId, router]
  )

  const fetchSnapshotOnce = useCallback(
    async (signal?: AbortSignal): Promise<number | null> => {
      if (!isServerMeeting) return null
      const seq = ++snapshotSeqRef.current
      const res = await getMeetingSnapshot(meetingId, { signal })
      if (signal?.aborted || seq !== snapshotSeqRef.current) {
        return null
      }
      const outcome = resolveSnapshotPollOutcome(res, DEFAULT_SNAPSHOT_POLL_MS)
      if (outcome.action === "apply") {
        applyServerSnapshot(outcome.snapshot)
        return outcome.nextDelayMs
      }
      if (outcome.action === "redirect_login") {
        handleTerminalServerState({ kind: "redirect_login" })
        return null
      }
      if (outcome.action === "ejected") {
        handleTerminalServerState({
          kind: "ejected",
          message: outcome.message,
        })
        return null
      }
      if (outcome.action === "room_ended") {
        handleTerminalServerState({ kind: "room_ended" })
        return null
      }
      setSnapshotSyncNotice(outcome.message)
      return outcome.nextDelayMs
    },
    [
      applyServerSnapshot,
      handleTerminalServerState,
      isServerMeeting,
      meetingId,
    ]
  )

  useEffect(() => {
    if (!isServerMeeting || sessionEnded || ejectedMessage) return
    let cancelled = false
    let timerId: number | null = null
    let currentController: AbortController | null = null

    const scheduleNext = (delayMs: number) => {
      if (cancelled) return
      if (timerId !== null) window.clearTimeout(timerId)
      timerId = window.setTimeout(() => {
        void runPoll()
      }, delayMs)
    }

    const runPoll = async () => {
      if (cancelled) return
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "hidden"
      ) {
        return
      }
      currentController?.abort()
      const controller = new AbortController()
      currentController = controller
      const nextDelay = await fetchSnapshotOnce(controller.signal)
      if (!cancelled && nextDelay !== null) {
        scheduleNext(nextDelay)
      }
    }

    const handleVisibility = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState === "visible" &&
        !cancelled
      ) {
        void runPoll()
      }
    }

    void runPoll()
    document.addEventListener("visibilitychange", handleVisibility)

    return () => {
      cancelled = true
      document.removeEventListener("visibilitychange", handleVisibility)
      currentController?.abort()
      if (timerId !== null) window.clearTimeout(timerId)
    }
  }, [ejectedMessage, fetchSnapshotOnce, isServerMeeting, sessionEnded])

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

  const effectiveParticipants = useMemo(() => {
    if (!isServerMeeting) return participants
    return mergeServerRosterWithHands({
      participants: serverRoster,
      raisedHands: serverRaisedHands,
      selfUserId,
      activeSpeakerId: serverActiveSpeakerId,
      selfMicEnabled: media.micEnabled,
      selfCameraEnabled: media.cameraEnabled,
    })
  }, [
    isServerMeeting,
    media.cameraEnabled,
    media.micEnabled,
    participants,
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

      if (!code) return
      const res = await resolveMeetingByCode(code)
      if (!active) return
      if (!res.ok) {
        if (res.status === 401 || res.code === "AUTH_REQUIRED") {
          router.replace(
            buildLoginRedirectHref(
              `/live/${encodeURIComponent(meetingId)}?code=${encodeURIComponent(code)}`
            )
          )
        }
        return
      }
      setServerMeta({
        title: res.data.title,
        code: res.data.code,
        contextId: res.data.context_id,
        role: res.data.role,
      })
      setRole(res.data.role)
      setParticipants((prev) =>
        prev.map((p) => (p.isSelf ? { ...p, role: res.data.role } : p))
      )
      if (res.data.status === "ended" || res.data.status === "cancelled") {
        setSessionEnded(true)
      }
    })

    return () => {
      active = false
    }
  }, [code, isServerMeeting, meetingId, router])

  useEffect(() => {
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
  }, [])

  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = media.cameraStream
    }
  }, [media.cameraStream])

  useEffect(() => {
    if (screenVideoRef.current) {
      screenVideoRef.current.srcObject = media.screenStream
    }
  }, [media.screenStream])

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
    ? Boolean(latestServerSegment?.segment_id)
    : translationStatus !== "idle" && Boolean(activeSegment?.segment_id)

  const statusMeta = LIVE_STATUS_META[translationStatus]
  const displayName =
    session.profile?.display_name || prefs.displayName || "Pengguna Contoh"
  const activeVrmFile =
    preferredAvatar === "character_2"
      ? "bisindo-female.vrm"
      : "bisindo-male.vrm"
  const activeVrmLabel =
    preferredAvatar === "character_2" ? "Wanita" : "Pria"

  function updateVisualPreference(
    patch: Partial<{
      avatarEnabled: boolean
      captionsEnabled: boolean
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
      mode === "context" && latestServerSegment?.segment_id
        ? latestServerSegment.segment_id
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

  function handleSendChat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setChatError(null)
    const trimmed = chatDraft.trim()
    if (!trimmed) {
      setChatError("Tulis pesan terlebih dahulu sebelum mengirim.")
      return
    }
    if (trimmed.length > MAX_CHAT_LENGTH) {
      setChatError(`Pesan chat maksimal ${MAX_CHAT_LENGTH} karakter.`)
      return
    }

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

    chatTimestampsRef.current = [...recent, now]
    const message: LiveChatMessage = {
      id: `chat-${now}`,
      senderId: "self-user",
      senderName: displayName,
      senderRole: role,
      text: trimmed,
      sentAtLabel: formatNowTime(),
    }
    setChatMessages((prev) => [...prev, message])
    setChatDraft("")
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
    media.stopAllMedia()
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
    setLeaving(true)
    setEndError(null)
    setLeaveError(null)
    // Always stop local camera, microphone, and screen share immediately.
    media.stopAllMedia()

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
      clearMeetingJoinTicket(meetingId)
    }
    media.stopAllMedia()
    setEnding(false)
    setEndDialogOpen(false)
    setSessionEnded(true)
  }

  function handleReconnect() {
    setConnectionState("reconnecting")
    setLiveAnnouncement("Menyambung ulang ke ruang pertemuan...")
    window.setTimeout(() => {
      setConnectionState("connected")
      setLiveAnnouncement("Koneksi ke ruang pertemuan kembali tersambung.")
    }, 500)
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
        ? "lg:grid-cols-[minmax(0,1fr)_380px_288px]"
        : "lg:grid-cols-[minmax(0,1fr)_312px_288px]"
      : avatarEnabled
        ? avatarSize === "large"
          ? "lg:grid-cols-[minmax(0,1fr)_420px]"
          : "lg:grid-cols-[minmax(0,1fr)_340px]"
        : sidePanelOpen
          ? "lg:grid-cols-[minmax(0,1fr)_304px]"
          : "lg:grid-cols-1"

  const hasActiveVideo = Boolean(
    media.screenStream || (media.cameraEnabled && media.cameraStream)
  )

  return (
    <div className="flex min-h-dvh flex-col bg-[#1b1822] text-white lg:h-dvh lg:overflow-hidden">
      {/* Compact Google Meet + Figma 497:1012 / 547:969 topbar */}
      <header className="sticky top-0 z-30 shrink-0 border-b border-[#2a2436] bg-[#1b1822]">
        <div className="mx-auto flex min-h-[58px] w-full max-w-[1600px] flex-wrap items-center justify-between gap-2.5 px-3 py-2 sm:px-5">
          <div className="flex min-w-0 items-center gap-2.5">
            <Link
              href="/dashboard"
              className="inline-flex shrink-0 items-center gap-2 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#f8dcff]"
            >
              <Image
                src="/images/live/icon-logo.svg"
                alt=""
                width={26}
                height={26}
                className="h-[26px] w-[26px] shrink-0"
              />
              <span className="font-display hidden text-[15px] font-bold tracking-[-0.02em] text-white sm:inline">
                RuangSetara
              </span>
            </Link>

            <span
              aria-hidden="true"
              className="hidden h-4 w-px bg-[#383148] sm:inline-block"
            />

            <h1 className="truncate text-[14px] font-semibold text-white sm:text-[15px]">
              {meetingMeta.title}
            </h1>

            <button
              type="button"
              onClick={() => void handleCopyCode()}
              className="inline-flex min-h-7 shrink-0 items-center gap-1.5 rounded-full bg-[#262130] px-2.5 py-0.5 text-[11px] font-semibold text-[#e6deed] transition-colors hover:bg-[#352e42]"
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
              className="hidden shrink-0 items-center rounded-full border border-[#5a3276] bg-[#301e40] px-2.5 py-0.5 text-[11px] font-semibold text-[#f8dcff] xl:inline-flex"
            >
              {contextMeta.shortLabel}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={[
                "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold",
                connectionState === "connected"
                  ? "bg-[#f8dcff] text-[#6f0d82]"
                  : connectionState === "reconnecting"
                    ? "bg-[#fef3c7] text-[#92400e]"
                    : "bg-[#fee2e2] text-[#991b1b]",
              ].join(" ")}
            >
              <span
                aria-hidden="true"
                className={[
                  "h-2 w-2 rounded-full",
                  connectionState === "connected"
                    ? "bg-[#9312aa]"
                    : connectionState === "reconnecting"
                      ? "bg-[#d97706]"
                      : "bg-[#991b1b]",
                ].join(" ")}
              />
              <span>
                {connectionState === "connected"
                  ? joinTicket
                    ? "Tiket sesi siap · S2-12"
                    : isServerMeeting
                      ? "Sesi server"
                      : "Pratinjau lokal"
                  : connectionState === "reconnecting"
                    ? "Menyambung..."
                    : "Terputus"}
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
              className="inline-flex min-h-8 items-center gap-1.5 rounded-full bg-[#262130] px-3 py-1 text-[12px] font-semibold text-[#e6deed] transition-colors hover:bg-[#352e42]"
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

            <button
              type="button"
              onClick={() => setQaSimulatorOpen((prev) => !prev)}
              aria-expanded={qaSimulatorOpen}
              className="min-h-8 rounded-full border border-[#3c344c] bg-[#262130] px-3 text-[11px] font-semibold text-[#e6deed] transition-colors hover:bg-[#352e42]"
            >
              Uji kondisi
            </button>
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

      {/* Main Viewport-Locked Workspace (zero page scroll on desktop lg+) */}
      <main
        id="konten-utama"
        className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col gap-2.5 px-3 py-2.5 sm:px-4 sm:py-3 lg:min-h-0 lg:overflow-hidden"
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
              onClick={handleReconnect}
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
              onClick={() => void fetchSnapshotOnce()}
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
          className={`grid flex-1 gap-3 lg:min-h-0 lg:overflow-hidden ${desktopGridClass}`}
        >
          {/* Column 1: Stage (fills remaining height) + Compact Subtitle Strip */}
          <div className="flex min-w-0 flex-col gap-2.5 lg:min-h-0 lg:overflow-hidden">
            {/* Main Stage: aspect-video on mobile, viewport-locked flex-1 on desktop */}
            <section
              aria-label="Area materi dan pembicara"
              className="relative flex aspect-video w-full flex-col overflow-hidden rounded-[20px] border border-[#2e283b] bg-[#14111a] lg:aspect-auto lg:min-h-0 lg:flex-1"
            >
              {media.screenStream ? (
                <>
                  <video
                    ref={screenVideoRef}
                    autoPlay
                    playsInline
                    muted
                    className="absolute inset-0 h-full w-full bg-black object-contain"
                  />
                  <div className="absolute left-3.5 top-3.5 z-10 inline-flex items-center gap-2 rounded-full bg-[#1b1822]/90 px-3 py-1.5 text-[12px] font-semibold text-white backdrop-blur-sm">
                    <ScreenShareIcon className="h-3.5 w-3.5 text-[#f8dcff]" />
                    <span>Anda sedang berbagi layar</span>
                  </div>
                </>
              ) : media.cameraEnabled && media.cameraStream ? (
                <video
                  ref={localVideoRef}
                  autoPlay
                  playsInline
                  muted
                  className="absolute inset-0 h-full w-full scale-x-[-1] object-cover"
                />
              ) : (
                /* Honest local preview stage when neither screen share nor camera is active */
                <div className="flex h-full w-full flex-col justify-between bg-white p-5 text-[#1e1e24] sm:p-7">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="rounded-full bg-[#f4f1f8] px-3 py-1 text-[11px] font-semibold text-[#52525b]">
                      Pratinjau area materi (belum berbagi layar)
                    </span>
                    <span className="rounded-full bg-[#f8dcff] px-3 py-1 text-[11px] font-bold text-[#6f0d82]">
                      {contextMeta.label}
                    </span>
                  </div>

                  <div className="my-auto space-y-4 py-3">
                    <div className="space-y-1.5">
                      <h2 className="font-display text-[22px] font-bold leading-[1.2] tracking-[-0.02em] text-[#1e1e24] sm:text-[30px]">
                        {meetingMeta.title}
                      </h2>
                      <p className="max-w-xl text-[13px] leading-relaxed text-[#6b6b76] sm:text-[14px]">
                        {contextMeta.hint}
                      </p>
                    </div>

                    {meetingMeta.contextId === "ipa_wujud" ? (
                      <div className="flex flex-wrap items-center gap-2.5 pt-1 text-[13px] font-bold">
                        <span className="rounded-[12px] bg-[#f8dcff] px-5 py-2.5 text-[#6f0d82]">
                          Padat
                        </span>
                        <span aria-hidden="true" className="text-[#6b6b76]">
                          →
                        </span>
                        <span className="rounded-[12px] bg-[#fdfb95] px-5 py-2.5 text-[#4a4300]">
                          Cair
                        </span>
                        <span aria-hidden="true" className="text-[#6b6b76]">
                          →
                        </span>
                        <span className="rounded-[12px] bg-[#dbeafe] px-5 py-2.5 text-[#1d4ed8]">
                          Gas
                        </span>
                      </div>
                    ) : null}

                    <p className="text-[13px] font-semibold text-[#6f0d82]">
                      {translationStatus === "idle"
                        ? "Mode pratinjau lokal · Belum ada ucapan aktif. Buka 'Uji kondisi' untuk mensimulasikan subtitle & status terjemahan."
                        : `Contoh pratinjau (${contextMeta.shortLabel}): ${activeSegment.text_id}`}
                    </p>
                  </div>

                  <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                    <div className="inline-flex w-fit items-center gap-2.5 rounded-full bg-[#1b1822] py-1.5 pl-2 pr-4 text-white">
                      <span
                        aria-hidden="true"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#9312aa] text-[11px] font-bold text-white"
                      >
                        {getInitials(displayName)}
                      </span>
                      <span className="truncate text-[12px] font-semibold">
                        {displayName} · {role === "host" ? "Host / Pembicara aktif" : "Peserta"}
                      </span>
                    </div>
                    <span className="text-[11px] text-[#6b6b76]">
                      Aktifkan kamera atau Bagikan layar di bilah bawah
                    </span>
                  </div>
                </div>
              )}

              {/* Floating Google Meet speaker pill on bottom-left when live video/screen is active */}
              {hasActiveVideo ? (
                <div className="absolute bottom-3.5 left-3.5 z-10 inline-flex max-w-[calc(100%-28px)] items-center gap-2.5 rounded-full border border-[#3d354d] bg-[#1b1822]/90 py-1.5 pl-2 pr-4 text-white shadow-lg backdrop-blur-sm">
                  <span
                    aria-hidden="true"
                    className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#9312aa] text-[11px] font-bold text-white"
                  >
                    {getInitials(displayName)}
                  </span>
                  <span className="truncate text-[12px] font-semibold text-white">
                    {displayName}
                  </span>
                  <span className="shrink-0 text-[11px] text-[#d8d0dc]">
                    · {media.micEnabled ? "Mikrofon aktif" : "Mikrofon mati"}
                    {selfHandRaised ? " · Angkat tangan" : ""}
                  </span>
                </div>
              ) : null}
            </section>

            {/* Compact single-strip Subtitle bar matching Figma 497:1012 */}
            {captionsEnabled ? (
              <section
                aria-label="Subtitle bahasa Indonesia"
                className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 rounded-[16px] border border-[#322b40] bg-[#262130] px-4 py-2.5"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <span className="shrink-0 rounded-full bg-[#fdfb95] px-2.5 py-0.5 text-[11px] font-extrabold text-[#1e1e24]">
                    CC
                  </span>
                  <p
                    className={[
                      "min-w-0 flex-1 leading-snug text-white",
                      captionSize === "large"
                        ? "text-[16px] font-medium sm:text-[18px]"
                        : "text-[13px] font-medium sm:text-[14px]",
                    ].join(" ")}
                  >
                    <span className="font-semibold text-[#f8dcff]">
                      {activeSegment.speaker_name}:
                    </span>{" "}
                    {translationStatus === "idle"
                      ? "Menunggu ucapan pembicara aktif..."
                      : translationStatus === "disrupted"
                        ? "Layanan terjemahan sedang terganggu. Audio, video, dan chat tetap berjalan."
                        : `"${activeSegment.text_id}"`}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateVisualPreference({
                        captionSize:
                          captionSize === "normal" ? "large" : "normal",
                      })
                    }
                    className="min-h-8 rounded-full border border-[#4a415d] bg-[#1b1822] px-2.5 text-[11px] font-semibold text-[#e6deed] hover:bg-[#352e42]"
                  >
                    {captionSize === "large" ? "Teks Besar" : "Teks Normal"}
                  </button>
                </div>
              </section>
            ) : null}
          </div>

          {/* Column 2: Sleek Visual BISINDO 3D Panel matching Figma 497:1012 */}
          {avatarEnabled ? (
            <section
              aria-label="Panel avatar 3D BISINDO"
              className="flex min-w-0 flex-col gap-2.5 rounded-[20px] border border-[#322b40] bg-[#262130] p-3 lg:min-h-0 lg:overflow-hidden"
            >
              {/* Top status badge row */}
              <div className="flex shrink-0 items-center justify-between gap-2">
                <StatusBadge
                  tone={statusMeta.tone}
                  label={statusMeta.label}
                />
                <span className="text-[11px] font-semibold text-[#cfc6d8]">
                  Slot VRM 3D (S1-16)
                </span>
              </div>

              {/* Honest S1-16 VRM slot placeholder until PR #19 & S2-12 are mounted */}
              <div
                data-vrm-model={activeVrmFile}
                className="flex min-h-[240px] flex-1 flex-col items-center justify-center gap-3 rounded-[16px] bg-[#1b1822] p-5 text-center lg:min-h-0"
              >
                <span
                  aria-hidden="true"
                  className="flex h-[74px] w-[74px] items-center justify-center rounded-full bg-[#f8dcff] text-[#9312aa] shadow-[0_8px_24px_rgba(147,18,170,0.28)]"
                >
                  <AccessibilityIcon className="h-9 w-9" />
                </span>

                <div className="space-y-1">
                  <p className="text-[14px] font-bold text-white">
                    {translationStatus === "disrupted"
                      ? "Visual isyarat terganggu"
                      : "Slot pemutar avatar 3D VRM (S1-16)"}
                  </p>
                  <p className="text-[11px] font-semibold text-[#f8dcff]">
                    Model terpilih: {activeVrmLabel} · Mode pratinjau lokal
                  </p>
                  <p className="max-w-[230px] text-[12px] leading-relaxed text-[#cfc6d8]">
                    {statusMeta.helper}
                  </p>
                </div>
              </div>

              {/* Single compact footer row matching Figma 497:1012: Wanita | Pria + Perbesar */}
              <div className="flex shrink-0 items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label="Pilih karakter avatar BISINDO"
                  className="inline-flex rounded-full bg-[#1b1822] p-0.5"
                >
                  {(
                    [
                      { id: "character_2" as const, label: "Wanita" },
                      { id: "character_1" as const, label: "Pria" },
                    ] as const
                  ).map((opt) => {
                    const selected = preferredAvatar === opt.id
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() =>
                          updateVisualPreference({ preferredAvatar: opt.id })
                        }
                        className={[
                          "min-h-9 rounded-full px-3.5 text-[12px] font-bold transition-colors",
                          selected
                            ? "bg-[#9312aa] text-white"
                            : "text-[#d8d0dc] hover:text-white",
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
                  onClick={() =>
                    updateVisualPreference({
                      avatarSize: avatarSize === "large" ? "normal" : "large",
                    })
                  }
                  className={[
                    "inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold transition-colors",
                    avatarSize === "large"
                      ? "bg-[#f8dcff] text-[#6f0d82]"
                      : "bg-[#1b1822] text-[#e6deed] hover:bg-[#332c40]",
                  ].join(" ")}
                >
                  <MaximizeIcon className="h-3.5 w-3.5" />
                  <span>{avatarSize === "large" ? "Normal" : "Perbesar"}</span>
                </button>
              </div>
            </section>
          ) : null}

          {/* Column 3: Crisp White Side Drawer (internally scrollable, pinned tabs & input) */}
          {sidePanelOpen ? (
            <aside
              aria-label="Panel komunikasi ruang pertemuan"
              className="flex min-w-0 flex-col overflow-hidden rounded-[20px] bg-white text-[#1e1e24] lg:min-h-0"
            >
              {/* WAI-ARIA pill tablist */}
              <div
                role="tablist"
                aria-label="Tab panel pertemuan"
                className="grid shrink-0 grid-cols-3 gap-1 border-b border-[#ece7f2] p-2"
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
                        "min-h-10 rounded-full px-2 text-[12px] font-bold transition-colors",
                        selected && tab.id === "repeat"
                          ? "bg-[#fdfb95] text-[#4a4300]"
                          : selected
                            ? "bg-[#f8dcff] text-[#6f0d82]"
                            : isRepeatHighlight
                              ? "bg-[#fefce8] text-[#4a4300] hover:bg-[#fdfb95]"
                              : "bg-[#f7f7fa] text-[#52525b] hover:bg-[#efeaf5] hover:text-[#1e1e24]",
                      ].join(" ")}
                    >
                      {tab.label}
                    </button>
                  )
                })}
              </div>

              {/* Tab 1: Diskusi (internally scrollable messages + pinned bottom input) */}
              {activeTab === "chat" ? (
                <div
                  role="tabpanel"
                  id="panel-chat"
                  aria-labelledby="tab-chat"
                  className="flex min-h-0 flex-1 flex-col overflow-hidden"
                >
                  <div className="flex-1 space-y-2.5 overflow-y-auto p-3.5">
                    <ul className="space-y-2">
                      {chatMessages.map((msg) => (
                        <li
                          key={msg.id}
                          className="rounded-[14px] bg-[#f7f7fa] p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span
                              className={[
                                "text-[12px] font-bold",
                                msg.senderRole === "host"
                                  ? "text-[#9312aa]"
                                  : "text-[#1e1e24]",
                              ].join(" ")}
                            >
                              {msg.senderName}
                            </span>
                            <span className="text-[11px] text-[#6b6b76]">
                              {msg.sentAtLabel}
                            </span>
                          </div>
                          <p className="mt-1 break-words text-[13px] leading-relaxed text-[#33333d]">
                            {msg.text}
                          </p>
                        </li>
                      ))}
                    </ul>

                    {latestPendingRepeat ? (
                      <div className="space-y-2 rounded-[16px] border border-[#ebe36c] bg-[#fdfb95] p-3.5 text-[#1e1e24]">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-bold text-[#4a4300]">
                            Minta Ulang · {latestPendingRepeat.requesterName}
                          </span>
                          <span className="rounded-full bg-white px-2 py-0.5 text-[10px] font-bold text-[#4a4300]">
                            Baru
                          </span>
                        </div>
                        <p className="text-[12px] leading-relaxed text-[#1e1e24]">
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
                                className="min-h-11 flex-1 cursor-pointer rounded-full bg-white px-3 text-[12px] font-bold text-[#6f0d82] ring-1 ring-[#9312aa]/40 transition-colors hover:bg-[#fdf4ff] disabled:cursor-not-allowed disabled:opacity-60"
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
                              className="min-h-11 flex-1 cursor-pointer rounded-full bg-[#9312aa] px-3 text-[12px] font-semibold text-white transition-colors hover:bg-[#7b0f8f] disabled:cursor-not-allowed disabled:opacity-60"
                            >
                              {repeatActionBusyId ===
                              latestPendingRepeat.requestId
                                ? "Menyimpan..."
                                : "Tandai Selesai"}
                            </button>
                          </div>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  <form
                    onSubmit={handleSendChat}
                    noValidate
                    className="shrink-0 space-y-1.5 border-t border-[#ece7f2] bg-white p-3"
                  >
                    <label htmlFor="live-chat-input" className="sr-only">
                      Kirim pesan diskusi
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="live-chat-input"
                        type="text"
                        value={chatDraft}
                        onChange={(event) => {
                          setChatDraft(event.target.value)
                          if (chatError) setChatError(null)
                        }}
                        placeholder="Tulis pesan..."
                        className="min-h-10 min-w-0 flex-1 rounded-full border border-[#e3dce7] bg-[#f7f7fa] px-3.5 text-[13px] text-[#1e1e24] placeholder:text-[#6b6b76] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#9312aa]"
                      />
                      <button
                        type="submit"
                        className="min-h-10 shrink-0 rounded-full bg-[#9312aa] px-4 text-[12px] font-semibold text-white transition-colors hover:bg-[#7b0f8f]"
                      >
                        Kirim
                      </button>
                    </div>
                    {chatError ? (
                      <p
                        role="alert"
                        className="px-1 text-[11px] font-medium text-[#b91c1c]"
                      >
                        {chatError}
                      </p>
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
                  {isServerMeeting && !serverSnapshotLoaded ? (
                    <p
                      role="status"
                      className="rounded-[14px] border border-[#ece7f2] bg-[#faf8fc] p-3 text-[12px] text-[#52525b]"
                    >
                      Memuat daftar peserta aktif dari server...
                    </p>
                  ) : effectiveParticipants.length === 0 ? (
                    <p className="rounded-[14px] border border-[#ece7f2] bg-[#faf8fc] p-3 text-[12px] text-[#52525b]">
                      Belum ada peserta aktif yang tercatat di ruang ini.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {effectiveParticipants.map((person) => (
                        <li
                          key={person.id}
                          className="flex items-center justify-between gap-2 rounded-[14px] border border-[#ece7f2] bg-[#faf8fc] p-3"
                        >
                          <div className="min-w-0 space-y-0.5">
                            <p className="truncate text-[13px] font-semibold text-[#1e1e24]">
                              {person.displayName}
                            </p>
                            <p className="text-[11px] text-[#52525b]">
                              {person.role === "host" ? "Host" : "Peserta"}
                              {person.isSpeaking ? " · Berbicara" : ""}
                              {person.handRaised ? " · Angkat tangan" : ""}
                            </p>
                          </div>

                          {role === "host" && !person.isSelf ? (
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
                        </li>
                      ))}
                    </ul>
                  )}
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

      {/* Centered Google Meet Control Dock matching Figma 497:1012 & 547:969 */}
      <footer className="sticky bottom-0 z-20 shrink-0 border-t border-[#2a2436] bg-[#1b1822] pb-[env(safe-area-inset-bottom)]">
        {/* Mobile expandable tray */}
        {mobileMoreOpen ? (
          <div className="border-b border-[#2e283b] bg-[#241f2d] px-3 py-2.5 md:hidden">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                aria-pressed={Boolean(media.screenStream)}
                onClick={() => void media.toggleScreenShare()}
                className={[
                  "inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-semibold",
                  media.screenStream
                    ? "bg-[#9312aa] text-white"
                    : "border border-[#453c57] bg-[#1b1822] text-white",
                ].join(" ")}
              >
                <ScreenShareIcon className="h-4 w-4" />
                <span>
                  {media.screenStream ? "Hentikan Layar" : "Bagikan layar"}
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
                aria-pressed={captionsEnabled}
                onClick={() =>
                  updateVisualPreference({ captionsEnabled: !captionsEnabled })
                }
                className={[
                  "inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-bold",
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
                  "inline-flex min-h-10 items-center gap-1.5 rounded-full px-3.5 text-[12px] font-bold",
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
            aria-pressed={media.micEnabled}
            onClick={() => void media.toggleMic()}
            className={[
              "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-[12px] px-1 text-[11px] font-semibold",
              media.micEnabled
                ? "bg-[#9312aa] text-white"
                : "bg-white text-[#1e1e24]",
            ].join(" ")}
          >
            {media.micEnabled ? (
              <MicIcon className="h-4 w-4" />
            ) : (
              <MicOffIcon className="h-4 w-4" />
            )}
            <span>Mic</span>
          </button>

          <button
            type="button"
            aria-pressed={media.cameraEnabled}
            onClick={() => void media.toggleCamera()}
            className={[
              "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-[12px] px-1 text-[11px] font-semibold",
              media.cameraEnabled
                ? "bg-[#9312aa] text-white"
                : "bg-[#262130] text-white",
            ].join(" ")}
          >
            {media.cameraEnabled ? (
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

        {/* Desktop & Tablet Centered Control Dock (wraps cleanly at 768px-1020px with zero clipping) */}
        <div className="mx-auto hidden min-h-[70px] max-w-[1600px] flex-wrap items-center justify-center gap-2 px-3 py-2.5 md:flex lg:gap-2.5 lg:px-5">
          <button
            type="button"
            aria-pressed={media.micEnabled}
            aria-label={
              media.micEnabled ? "Matikan mikrofon" : "Nyalakan mikrofon"
            }
            onClick={() => void media.toggleMic()}
            className={[
              "flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full transition-colors",
              media.micEnabled
                ? "bg-[#9312aa] text-white hover:bg-[#7b0f8f]"
                : "bg-white text-[#1e1e24] hover:bg-[#f4eff6]",
            ].join(" ")}
          >
            {media.micEnabled ? (
              <MicIcon className="h-5 w-5" />
            ) : (
              <MicOffIcon className="h-5 w-5" />
            )}
          </button>

          <button
            type="button"
            aria-pressed={media.cameraEnabled}
            aria-label={
              media.cameraEnabled ? "Matikan kamera" : "Nyalakan kamera"
            }
            onClick={() => void media.toggleCamera()}
            className={[
              "flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full transition-colors",
              media.cameraEnabled
                ? "bg-[#9312aa] text-white hover:bg-[#7b0f8f]"
                : "bg-[#262130] text-white hover:bg-[#352e42]",
            ].join(" ")}
          >
            {media.cameraEnabled ? (
              <VideoLiveIcon className="h-5 w-5" />
            ) : (
              <CameraOffIcon className="h-5 w-5" />
            )}
          </button>

          <button
            type="button"
            aria-pressed={Boolean(media.screenStream)}
            onClick={() => void media.toggleScreenShare()}
            className={[
              "inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold transition-colors lg:gap-2 lg:px-4 lg:text-[13px]",
              media.screenStream
                ? "bg-[#9312aa] text-white hover:bg-[#7b0f8f]"
                : "bg-[#262130] text-white hover:bg-[#352e42]",
            ].join(" ")}
          >
            <ScreenShareIcon className="h-4 w-4" />
            <span>
              {media.screenStream ? "Hentikan layar" : "Bagikan layar"}
            </span>
          </button>

          <button
            type="button"
            aria-pressed={selfHandRaised}
            disabled={handActionBusy}
            onClick={() => void handleToggleHand()}
            className={[
              "inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 lg:gap-2 lg:px-4 lg:text-[13px]",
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
            className="inline-flex min-h-[44px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full bg-[#fdfb95] px-3 text-[12px] font-bold text-[#1e1e24] transition-colors hover:bg-[#fcf874] disabled:cursor-not-allowed disabled:opacity-60 lg:gap-2 lg:px-4 lg:text-[13px]"
          >
            <RepeatHandIcon className="h-4 w-4" />
            <span>
              {repeatSubmitting ? "Mengirim..." : "Minta Ulang"}
            </span>
          </button>

          <button
            type="button"
            aria-pressed={captionsEnabled}
            onClick={() =>
              updateVisualPreference({ captionsEnabled: !captionsEnabled })
            }
            className={[
              "inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-full px-3 text-[12px] font-bold transition-colors lg:px-4 lg:text-[13px]",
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
              "inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-full px-3 text-[12px] font-bold transition-colors lg:px-4 lg:text-[13px]",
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
              "inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold transition-colors lg:px-4 lg:text-[13px]",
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
            className="inline-flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-full bg-[#dc2626] px-4 text-[12px] font-bold text-white transition-colors hover:bg-[#b91c1c] disabled:opacity-60 lg:gap-2 lg:px-5 lg:text-[13px]"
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
