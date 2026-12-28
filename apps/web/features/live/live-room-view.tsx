"use client"

import Link from "next/link"
import { useRouter } from "next/navigation"
import {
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
import {
  getPreferencesSnapshot,
  getServerPreferencesSnapshot,
  saveLocalPreferences,
  subscribePreferences,
} from "@/features/auth/accessibility-preferences"
import {
  CHAT_RATE_LIMIT_COUNT,
  CHAT_RATE_LIMIT_WINDOW_MS,
  INITIAL_REPEAT_REQUESTS,
  INITIAL_ROOM_CHAT,
  INITIAL_ROOM_PARTICIPANTS,
  INITIAL_ROOM_SEGMENTS,
  LIVE_STATUS_META,
  MAX_CHAT_LENGTH,
  MAX_LIVE_PARTICIPANTS,
  resolveFixtureMeetingByCode,
  type LiveChatMessage,
  type LiveConnectionState,
  type LiveParticipant,
  type LiveRepeatRequest,
  type LiveRole,
  type LiveTranslationStatus,
} from "@/features/live/contracts"
import {
  loadPrejoinSelection,
  useMediaDevices,
} from "@/features/live/use-media-devices"

type SideTab = "participants" | "chat" | "repeat"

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

export function LiveRoomView({
  meetingId,
  code,
  initialRole = "host",
}: LiveRoomViewProps) {
  const router = useRouter()
  const localVideoRef = useRef<HTMLVideoElement>(null)
  const screenVideoRef = useRef<HTMLVideoElement>(null)

  const meetingMeta = useMemo(
    () => resolveFixtureMeetingByCode(code ?? meetingId),
    [code, meetingId]
  )

  const prefs = useSyncExternalStore(
    subscribePreferences,
    getPreferencesSnapshot,
    getServerPreferencesSnapshot
  )

  const [role, setRole] = useState<LiveRole>(initialRole)
  const [connectionState, setConnectionState] =
    useState<LiveConnectionState>("connected")
  const [translationStatus, setTranslationStatus] =
    useState<LiveTranslationStatus>("signing")
  const [participants, setParticipants] = useState<LiveParticipant[]>(() =>
    INITIAL_ROOM_PARTICIPANTS.map((p) =>
      p.isSelf ? { ...p, role: initialRole } : p
    )
  )
  const [activeSegment] = useState(INITIAL_ROOM_SEGMENTS[0])
  const [chatMessages, setChatMessages] =
    useState<LiveChatMessage[]>(INITIAL_ROOM_CHAT)
  const [chatDraft, setChatDraft] = useState("")
  const [chatError, setChatError] = useState<string | null>(null)
  const chatTimestampsRef = useRef<number[]>([])

  const [repeatRequests, setRepeatRequests] = useState<LiveRepeatRequest[]>(
    INITIAL_REPEAT_REQUESTS
  )
  const [liveAnnouncement, setLiveAnnouncement] = useState<string | null>(null)

  const [sidePanelOpen, setSidePanelOpen] = useState(true)
  const [activeTab, setActiveTab] = useState<SideTab>("participants")
  const tabButtonRefs = useRef<Partial<Record<SideTab, HTMLButtonElement | null>>>(
    {}
  )
  const [visualControlsOpen, setVisualControlsOpen] = useState(false)
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false)
  const [qaSimulatorOpen, setQaSimulatorOpen] = useState(false)
  const [copiedCode, setCopiedCode] = useState(false)

  const [endDialogOpen, setEndDialogOpen] = useState(false)
  const [ejectTarget, setEjectTarget] = useState<LiveParticipant | null>(null)
  const [sessionEnded, setSessionEnded] = useState(false)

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

  const avatarEnabled = localAvatarEnabled ?? prefs.avatarEnabled
  const captionsEnabled = localCaptionsEnabled ?? prefs.captionsEnabled
  const avatarSize = localAvatarSize ?? prefs.avatarSize
  const captionSize = localCaptionSize ?? prefs.captionSize

  const media = useMediaDevices()
  const applyMediaRef = useRef(media.applyMediaRequest)

  useEffect(() => {
    applyMediaRef.current = media.applyMediaRequest
  }, [media.applyMediaRequest])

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
    () => participants.find((p) => p.isSelf) ?? participants[0],
    [participants]
  )
  const selfHandRaised = Boolean(selfParticipant?.handRaised)
  const pendingRepeatCount = repeatRequests.filter(
    (r) => r.status === "sent"
  ).length

  const statusMeta = LIVE_STATUS_META[translationStatus]

  function updateVisualPreference(
    patch: Partial<{
      avatarEnabled: boolean
      captionsEnabled: boolean
      avatarSize: "normal" | "large"
      captionSize: "normal" | "large"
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
    const saved = saveLocalPreferences({ ...prefs, ...patch })
    if (!saved) {
      setLiveAnnouncement(
        "Tampilan diperbarui untuk sesi ini, tetapi penyimpanan lokal browser sedang tidak tersedia."
      )
    }
  }

  function handleTabKeyDown(
    event: ReactKeyboardEvent<HTMLButtonElement>,
    currentIndex: number
  ) {
    const order: SideTab[] = ["participants", "chat", "repeat"]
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

  function handleToggleHand() {
    const next = !selfHandRaised
    setParticipants((prev) =>
      prev.map((p) => (p.isSelf ? { ...p, handRaised: next } : p))
    )
    setLiveAnnouncement(
      next ? "Tangan diangkat. Host dapat melihat permintaan giliran Anda." : "Angkat tangan diturunkan."
    )
  }

  function handleSendRepeatRequest() {
    const currentSegId =
      translationStatus === "idle" ? null : activeSegment?.segment_id ?? null
    const duplicate = repeatRequests.some(
      (req) =>
        req.requesterId === "self-user" &&
        req.segmentId === currentSegId &&
        req.status === "sent"
    )
    if (duplicate) {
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
      requesterName: prefs.displayName || "Anda",
      segmentId: currentSegId,
      contextText: currentSegId ? activeSegment.text_id : null,
      speakerName: currentSegId ? activeSegment.speaker_name : null,
      createdAtLabel: formatNowTime(),
      status: "sent",
    }
    setRepeatRequests((prev) => [created, ...prev])
    setSidePanelOpen(true)
    setActiveTab("repeat")
    setLiveAnnouncement("Permintaan Minta Ulang dikirim ke host.")
  }

  function handleUpdateRepeatStatus(
    requestId: string,
    nextStatus: "acknowledged" | "closed"
  ) {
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
      senderName: prefs.displayName || "Anda",
      senderRole: role,
      text: trimmed,
      sentAtLabel: formatNowTime(),
    }
    setChatMessages((prev) => [...prev, message])
    setChatDraft("")
  }

  function handleConfirmEject() {
    if (!ejectTarget) return
    setParticipants((prev) => prev.filter((p) => p.id !== ejectTarget.id))
    setLiveAnnouncement(`${ejectTarget.displayName} dikeluarkan dari ruang pertemuan.`)
    setEjectTarget(null)
  }

  function handleLeaveOnly() {
    media.stopAllMedia()
    setEndDialogOpen(false)
    router.push("/live")
  }

  function handleEndForAll() {
    media.stopAllMedia()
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

  if (sessionEnded) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#f9f7fa] p-4 text-[#333333]">
        <Card padding="lg" radius="large" className="w-full max-w-md space-y-5 text-center">
          <div className="space-y-2">
            <h1 className="font-display text-2xl font-semibold text-[#333333]">
              Pertemuan telah diakhiri
            </h1>
            <p className="text-sm leading-relaxed text-[#595959]">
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

  const avatarColClass =
    avatarSize === "large" ? "lg:col-span-6" : "lg:col-span-5"
  const stageColClass = !avatarEnabled
    ? "lg:col-span-12"
    : avatarSize === "large"
      ? "lg:col-span-6"
      : "lg:col-span-7"

  return (
    <div className="flex min-h-screen flex-col bg-[#f9f7fa] text-[#333333]">
      {/* Top session header */}
      <header className="sticky top-0 z-30 border-b border-[#e3dce7] bg-white">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <Link
              href="/dashboard"
              className="font-display shrink-0 text-xl font-semibold text-[#9317a8] hover:text-[#7b128e]"
            >
              RuangSetara
            </Link>
            <span aria-hidden="true" className="text-[#d8d0dc]">
              /
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-semibold text-[#333333] sm:text-base">
                {meetingMeta.title}
              </h1>
              <div className="flex flex-wrap items-center gap-2 text-xs text-[#595959]">
                <span>Kode: {meetingMeta.code}</span>
                <button
                  type="button"
                  onClick={() => void handleCopyCode()}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold text-[#9317a8] hover:bg-[#fdf4ff]"
                >
                  <CopyIcon className="h-3.5 w-3.5" />
                  <span>{copiedCode ? "Disalin" : "Salin"}</span>
                </button>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 rounded-full border border-[#e3dce7] bg-[#f9f7fa] px-3 py-1.5 text-xs font-semibold text-[#333333]">
              <UsersIcon className="h-3.5 w-3.5 text-[#595959]" />
              <span>
                {participants.length}/{MAX_LIVE_PARTICIPANTS} peserta
              </span>
            </span>

            <span className="inline-flex items-center rounded-full border border-[#e6b9f0] bg-[#fdf4ff] px-3 py-1.5 text-xs font-semibold text-[#7b128e]">
              Peran: {role === "host" ? "Host" : "Peserta"}
            </span>

            <StatusBadge
              tone={
                connectionState === "connected"
                  ? "active"
                  : connectionState === "reconnecting"
                    ? "processing"
                    : "error"
              }
              label={
                connectionState === "connected"
                  ? "Terhubung"
                  : connectionState === "reconnecting"
                    ? "Menyambung ulang..."
                    : "Koneksi terputus"
              }
            />

            <button
              type="button"
              onClick={() => setQaSimulatorOpen((prev) => !prev)}
              aria-expanded={qaSimulatorOpen}
              className="min-h-11 rounded-full border border-[#d8d0dc] bg-white px-3 text-xs font-semibold text-[#595959] hover:bg-[#f4eff6] hover:text-[#333333]"
            >
              Uji kondisi (S1-19)
            </button>
          </div>
        </div>

        {/* Collapsible S1-19 local QA bar (honest non-production simulator) */}
        {qaSimulatorOpen ? (
          <div className="border-t border-[#ece6ef] bg-[#fdf4ff] px-4 py-3 sm:px-6">
            <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 text-xs">
              <p className="font-medium text-[#4b2854]">
                Mode pratinjau lokal S1-19 (sebelum koneksi LiveKit S1-14): uji peran, koneksi, dan 6 status kontrak live-v1.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    handleSwitchRole(role === "host" ? "participant" : "host")
                  }
                  className="min-h-9 rounded-full border border-[#9317a8] bg-white px-3 font-semibold text-[#9317a8] hover:bg-[#f8d3ff]"
                >
                  Ganti ke {role === "host" ? "Peserta" : "Host"}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setConnectionState((prev) =>
                      prev === "connected" ? "disconnected" : "connected"
                    )
                  }
                  className="min-h-9 rounded-full border border-[#c7c7c7] bg-white px-3 font-semibold text-[#333333] hover:bg-[#f4eff6]"
                >
                  {connectionState === "connected"
                    ? "Simulasi Putus Koneksi"
                    : "Pulihkan Koneksi"}
                </button>
                <label className="inline-flex items-center gap-1.5 font-semibold text-[#333333]">
                  <span>Status:</span>
                  <select
                    aria-label="Pilih status penerjemahan pratinjau"
                    value={translationStatus}
                    onChange={(event) =>
                      setTranslationStatus(
                        event.target.value as LiveTranslationStatus
                      )
                    }
                    className="min-h-9 rounded-lg border border-[#d8d0dc] bg-white px-2 text-xs text-[#333333]"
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

      {/* Main Live workspace */}
      <main
        id="konten-utama"
        className="mx-auto flex w-full max-w-[1440px] flex-1 flex-col gap-4 px-4 py-4 sm:px-6"
      >
        {/* Polite status & repeat announcement region (per TDD §16.2) */}
        <div aria-live="polite" aria-atomic="true" className="sr-only">
          {liveAnnouncement ?? ""}
        </div>

        {connectionState === "disconnected" ? (
          <Alert
            tone="error"
            title="Koneksi ke ruang pertemuan terputus"
            description="Jaringan terputus. Periksa sambungan internet Anda lalu tekan tombol di samping untuk masuk kembali ke sesi."
            action={
              <Button variant="primary" size="sm" onClick={handleReconnect}>
                <RefreshIcon className="h-4 w-4" />
                <span>Coba Sambung Ulang</span>
              </Button>
            }
          />
        ) : connectionState === "reconnecting" ? (
          <Alert
            tone="warning"
            title="Menyambung ulang ke ruang pertemuan..."
            description="Sistem sedang memulihkan koneksi dan menyinkronkan status penerjemahan terbaru."
          />
        ) : null}

        {media.permissionMessage ? (
          <Alert
            tone="warning"
            title="Izin kamera atau mikrofon dibatasi"
            description={media.permissionMessage}
          />
        ) : null}

        {media.screenError ? (
          <Alert
            tone="warning"
            title="Berbagi layar tidak aktif"
            description={media.screenError}
          />
        ) : null}

        <div className="grid flex-1 gap-4 lg:grid-cols-12">
          {/* Primary Stage + Avatar + Subtitle column */}
          <div
            className={[
              "flex min-w-0 flex-col gap-4",
              sidePanelOpen ? "lg:col-span-8" : "lg:col-span-12",
            ].join(" ")}
          >
            {/* Video/Screen Stage + Avatar BISINDO side-by-side on desktop, stacked on mobile */}
            <div className="grid gap-4 lg:grid-cols-12">
              {/* Speaker / Screen Share Stage */}
              <section
                aria-label="Area materi dan pembicara"
                className={`flex min-w-0 flex-col gap-3 ${stageColClass}`}
              >
                <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-[#d8d0dc] bg-[#1f1924] text-white">
                  {media.screenStream ? (
                    <>
                      <video
                        ref={screenVideoRef}
                        autoPlay
                        playsInline
                        muted
                        className="h-full w-full object-contain bg-black"
                      />
                      <div className="absolute left-3 top-3 flex items-center gap-2 rounded-full bg-[#1a141f]/90 px-3 py-1 text-xs font-semibold text-white">
                        <ScreenShareIcon className="h-3.5 w-3.5 text-[#f8d3ff]" />
                        <span>Anda sedang berbagi layar</span>
                      </div>
                    </>
                  ) : media.cameraEnabled && media.cameraStream ? (
                    <video
                      ref={localVideoRef}
                      autoPlay
                      playsInline
                      muted
                      className="h-full w-full scale-x-[-1] object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center">
                      <span
                        aria-hidden="true"
                        className="flex h-16 w-16 items-center justify-center rounded-full bg-[#9317a8] font-display text-xl font-semibold text-white"
                      >
                        {role === "host" ? "HS" : "PS"}
                      </span>
                      <div className="space-y-1">
                        <p className="text-sm font-semibold text-white">
                          {prefs.displayName || "Pengguna Contoh"}
                        </p>
                        <p className="text-xs text-[#e3dce7]">
                          Pembicara aktif · Kamera dimatikan
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="absolute bottom-3 left-3 flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-[#1a141f]/85 px-3 py-1 text-xs font-semibold text-white">
                      {media.screenStream
                        ? "Layar dibagikan"
                        : "Pembicara aktif: Anda"}
                    </span>
                    {selfHandRaised ? (
                      <span className="rounded-full bg-[#f8d3ff] px-3 py-1 text-xs font-semibold text-[#333333]">
                        Tangan diangkat
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* Compact participant tile strip */}
                <div
                  aria-label="Peserta di ruang"
                  className="grid grid-cols-2 gap-2.5 sm:grid-cols-3"
                >
                  {participants.slice(0, 6).map((person) => (
                    <div
                      key={person.id}
                      className={[
                        "flex items-center justify-between gap-2 rounded-xl border bg-white px-3 py-2.5",
                        person.isSpeaking
                          ? "border-[#9317a8] bg-[#fdf4ff]"
                          : "border-[#e3dce7]",
                      ].join(" ")}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-[#333333]">
                          {person.displayName}
                        </p>
                        <p className="text-[11px] text-[#595959]">
                          {person.role === "host" ? "Host" : "Peserta"}
                          {person.isSpeaking ? " · Berbicara" : ""}
                        </p>
                      </div>
                      {person.handRaised ? (
                        <span
                          title="Angkat tangan"
                          aria-label={`${person.displayName} mengangkat tangan`}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#f8d3ff] text-[#333333]"
                        >
                          <HandRaiseIcon className="h-3.5 w-3.5" />
                        </span>
                      ) : null}
                    </div>
                  ))}
                </div>
              </section>

              {/* Dedicated 3D BISINDO Avatar Panel (Plug-in slot for S1-16) */}
              {avatarEnabled ? (
                <section
                  aria-label="Panel avatar 3D BISINDO"
                  className={`flex min-w-0 flex-col rounded-2xl border border-[#e6b9f0] bg-white p-4 ${avatarColClass}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ece6ef] pb-3">
                    <div className="space-y-1">
                      <p className="text-xs font-semibold text-[#7b128e]">
                        Avatar 3D BISINDO
                      </p>
                      <StatusBadge
                        tone={statusMeta.tone}
                        label={statusMeta.label}
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          updateVisualPreference({
                            avatarSize:
                              avatarSize === "normal" ? "large" : "normal",
                          })
                        }
                        aria-pressed={avatarSize === "large"}
                        className="inline-flex min-h-9 items-center gap-1 rounded-full border border-[#d8d0dc] bg-white px-3 text-xs font-semibold text-[#333333] hover:bg-[#fdf4ff]"
                      >
                        <MaximizeIcon className="h-3.5 w-3.5" />
                        <span>
                          {avatarSize === "large" ? "Normal" : "Perbesar"}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          updateVisualPreference({ avatarEnabled: false })
                        }
                        className="min-h-9 rounded-full px-2.5 text-xs font-semibold text-[#595959] hover:bg-[#f4eff6] hover:text-[#333333]"
                      >
                        Sembunyikan
                      </button>
                    </div>
                  </div>

                  {/* Framing area preserving face, torso, and hands across desktop & mobile */}
                  <div className="mt-3 flex min-h-[240px] flex-1 flex-col items-center justify-center rounded-2xl border border-dashed border-[#d69be2] bg-[#fdf4ff] p-5 text-center sm:min-h-[280px]">
                    <span
                      aria-hidden="true"
                      className="flex h-14 w-14 items-center justify-center rounded-2xl bg-[#f8d3ff] text-[#7b128e]"
                    >
                      <AccessibilityIcon className="h-7 w-7" />
                    </span>
                    <p className="mt-3 text-sm font-semibold text-[#333333]">
                      {translationStatus === "disrupted"
                        ? "Visual isyarat sedang terganggu"
                        : translationStatus === "text_only" ||
                            translationStatus === "idle"
                          ? "Avatar pada posisi netral"
                          : "Slot pemutar avatar 3D VRM (S1-16)"}
                    </p>
                    <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#4b2854]">
                      {statusMeta.helper}
                    </p>
                    <p className="mt-3 rounded-lg bg-white px-2.5 py-1 text-[11px] font-medium text-[#595959]">
                      Bingkai menjaga area wajah dan kedua tangan tetap utuh.
                    </p>
                  </div>
                </section>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e3dce7] bg-white px-4 py-3 lg:col-span-12">
                  <p className="text-xs font-medium text-[#595959]">
                    Avatar 3D BISINDO disembunyikan secara pribadi. Status saat ini:{" "}
                    <strong className="text-[#333333]">{statusMeta.label}</strong>
                  </p>
                  <Button
                    variant="soft"
                    size="sm"
                    onClick={() =>
                      updateVisualPreference({ avatarEnabled: true })
                    }
                  >
                    Tampilkan Avatar
                  </Button>
                </div>
              )}
            </div>

            {/* High-Contrast Synchronized Subtitle Bar */}
            {captionsEnabled ? (
              <section
                aria-label="Subtitle bahasa Indonesia"
                className="rounded-2xl bg-[#26202b] px-5 py-4 text-white"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-[#f8d3ff]">
                    Pembicara: {activeSegment.speaker_name}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        updateVisualPreference({
                          captionSize:
                            captionSize === "normal" ? "large" : "normal",
                        })
                      }
                      className="min-h-8 rounded-full border border-[#5b4d66] px-3 text-xs font-semibold text-white hover:bg-[#3a3042]"
                    >
                      Teks: {captionSize === "large" ? "Besar" : "Normal"}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        updateVisualPreference({ captionsEnabled: false })
                      }
                      className="min-h-8 rounded-full px-2.5 text-xs font-semibold text-[#e3dce7] hover:bg-[#3a3042]"
                    >
                      Sembunyikan
                    </button>
                  </div>
                </div>

                <p
                  className={[
                    "mt-2 font-medium leading-relaxed text-white",
                    captionSize === "large"
                      ? "text-base sm:text-xl"
                      : "text-sm sm:text-base",
                  ].join(" ")}
                >
                  {translationStatus === "idle"
                    ? "Menunggu ucapan pembicara aktif..."
                    : translationStatus === "disrupted"
                      ? "Ucapan belum dapat dikenali saat layanan penerjemahan terganggu. Anda tetap dapat menggunakan audio, video, atau chat."
                      : activeSegment.text_id}
                </p>
              </section>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-[#e3dce7] bg-white px-4 py-3">
                <p className="text-xs font-medium text-[#595959]">
                  Subtitle bahasa Indonesia disembunyikan secara pribadi.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    updateVisualPreference({ captionsEnabled: true })
                  }
                >
                  Tampilkan Subtitle
                </Button>
              </div>
            )}
          </div>

          {/* Side Panel: Participants, Chat, Smart Repeat Request */}
          {sidePanelOpen ? (
            <aside
              aria-label="Panel komunikasi ruang pertemuan"
              className="flex min-w-0 flex-col rounded-2xl border border-[#e3dce7] bg-white lg:col-span-4"
            >
              <div
                role="tablist"
                aria-label="Tab panel pertemuan"
                className="grid grid-cols-3 border-b border-[#ece6ef] p-1.5"
              >
                {(
                  [
                    {
                      id: "participants" as const,
                      label: `Peserta (${participants.length})`,
                    },
                    {
                      id: "chat" as const,
                      label: `Chat (${chatMessages.length})`,
                    },
                    {
                      id: "repeat" as const,
                      label:
                        pendingRepeatCount > 0
                          ? `Ulang (${pendingRepeatCount})`
                          : "Minta Ulang",
                    },
                  ] as const
                ).map((tab, index) => {
                  const selected = activeTab === tab.id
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
                        "min-h-11 rounded-xl px-2 text-xs font-semibold transition-colors",
                        selected
                          ? "bg-[#f8d3ff] text-[#333333]"
                          : "text-[#595959] hover:bg-[#f4eff6] hover:text-[#333333]",
                      ].join(" ")}
                    >
                      {tab.label}
                    </button>
                  )
                })}
              </div>

              {/* Tab 1: Participants */}
              {activeTab === "participants" ? (
                <div
                  role="tabpanel"
                  id="panel-participants"
                  aria-labelledby="tab-participants"
                  className="flex-1 space-y-2.5 p-4"
                >
                  <p className="text-xs text-[#595959]">
                    Maksimal {MAX_LIVE_PARTICIPANTS} peserta bersamaan termasuk host.
                  </p>
                  <ul className="space-y-2">
                    {participants.map((person) => (
                      <li
                        key={person.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-[#ece6ef] bg-[#f9f7fa] p-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <p className="truncate text-sm font-semibold text-[#333333]">
                            {person.displayName}
                          </p>
                          <p className="text-xs text-[#595959]">
                            {person.role === "host" ? "Host" : "Peserta"}
                            {person.handRaised ? " · Angkat tangan" : ""}
                          </p>
                        </div>

                        {role === "host" && !person.isSelf ? (
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={() => setEjectTarget(person)}
                          >
                            Keluarkan
                          </Button>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {/* Tab 2: Transient Chat */}
              {activeTab === "chat" ? (
                <div
                  role="tabpanel"
                  id="panel-chat"
                  aria-labelledby="tab-chat"
                  className="flex flex-1 flex-col justify-between gap-3 p-4"
                >
                  <div className="space-y-2.5">
                    <p className="text-xs text-[#595959]">
                      Chat hanya berlangsung selama sesi aktif dan tidak otomatis menjadi rekaman.
                    </p>
                    <ul className="max-h-72 space-y-2 overflow-y-auto pr-1">
                      {chatMessages.map((msg) => (
                        <li
                          key={msg.id}
                          className="rounded-xl border border-[#ece6ef] bg-[#f9f7fa] p-3"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[#333333]">
                              {msg.senderName}
                            </span>
                            <span className="text-[11px] text-[#595959]">
                              {msg.sentAtLabel}
                            </span>
                          </div>
                          <p className="mt-1 break-words text-sm leading-relaxed text-[#333333]">
                            {msg.text}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <form onSubmit={handleSendChat} noValidate className="space-y-2 border-t border-[#ece6ef] pt-3">
                    <label
                      htmlFor="live-chat-input"
                      className="flex items-center justify-between text-xs font-semibold text-[#333333]"
                    >
                      <span>Kirim pesan chat</span>
                      <span className="font-normal text-[#595959]">
                        {chatDraft.length}/{MAX_CHAT_LENGTH}
                      </span>
                    </label>
                    <textarea
                      id="live-chat-input"
                      rows={2}
                      value={chatDraft}
                      onChange={(event) => {
                        setChatDraft(event.target.value)
                        if (chatError) setChatError(null)
                      }}
                      placeholder="Tulis pertanyaan atau tanggapan..."
                      className="w-full rounded-xl border border-[#d8d0dc] bg-white px-3 py-2 text-sm text-[#333333] placeholder:text-[#656565]"
                    />
                    {chatError ? (
                      <p role="alert" className="text-xs font-medium text-[#b91c1c]">
                        {chatError}
                      </p>
                    ) : null}
                    <Button type="submit" variant="primary" size="sm" fullWidth>
                      Kirim Pesan
                    </Button>
                  </form>
                </div>
              ) : null}

              {/* Tab 3: Smart Repeat Request (Minta Ulang) */}
              {activeTab === "repeat" ? (
                <div
                  role="tabpanel"
                  id="panel-repeat"
                  aria-labelledby="tab-repeat"
                  className="flex flex-1 flex-col gap-3 p-4"
                >
                  <div className="space-y-2 rounded-xl border border-[#e6b9f0] bg-[#fdf4ff] p-3.5">
                    <p className="text-xs font-semibold text-[#7b128e]">
                      Minta Ulang tanpa menyalakan mikrofon
                    </p>
                    <p className="text-xs leading-relaxed text-[#4b2854]">
                      Mengirim konteks subtitle terakhir kepada host agar penjelasan dapat diulang atau disederhanakan.
                    </p>
                    <Button
                      variant="primary"
                      size="sm"
                      fullWidth
                      onClick={handleSendRepeatRequest}
                    >
                      <RepeatHandIcon className="h-4 w-4" />
                      <span>Kirim Minta Ulang</span>
                    </Button>
                  </div>

                  {repeatRequests.length === 0 ? (
                    <p className="text-xs text-[#595959]">
                      Belum ada permintaan Minta Ulang pada sesi ini.
                    </p>
                  ) : (
                    <ul className="space-y-2.5">
                      {repeatRequests.map((req) => (
                        <li
                          key={req.requestId}
                          className="space-y-2 rounded-xl border border-[#ece6ef] bg-[#f9f7fa] p-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[#333333]">
                              {req.requesterName} · {req.createdAtLabel}
                            </span>
                            <StatusBadge
                              tone={
                                req.status === "sent"
                                  ? "warning"
                                  : req.status === "acknowledged"
                                    ? "processing"
                                    : "ready"
                              }
                              label={
                                req.status === "sent"
                                  ? "Permintaan dikirim"
                                  : req.status === "acknowledged"
                                    ? "Ditanggapi"
                                    : "Selesai"
                              }
                            />
                          </div>
                          <p className="text-xs leading-relaxed text-[#595959]">
                            {req.contextText
                              ? `Konteks: "${req.contextText}"`
                              : "Permintaan umum tanpa potongan subtitle sebelumnya."}
                          </p>
                          {role === "host" && req.status !== "closed" ? (
                            <div className="flex flex-wrap gap-2 pt-1">
                              {req.status === "sent" ? (
                                <Button
                                  variant="soft"
                                  size="sm"
                                  onClick={() =>
                                    handleUpdateRepeatStatus(
                                      req.requestId,
                                      "acknowledged"
                                    )
                                  }
                                >
                                  Tanggapi
                                </Button>
                              ) : null}
                              <Button
                                variant="outline"
                                size="sm"
                                onClick={() =>
                                  handleUpdateRepeatStatus(
                                    req.requestId,
                                    "closed"
                                  )
                                }
                              >
                                Tandai Selesai
                              </Button>
                            </div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </aside>
          ) : null}
        </div>

        {/* Personal visual preference bar when toggled */}
        {visualControlsOpen ? (
          <Card padding="sm" className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#7b128e]">
              <AccessibilityIcon className="h-4 w-4" />
              <span>Pengaturan tampilan pribadi (tidak memengaruhi peserta lain)</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={avatarEnabled ? "soft" : "outline"}
                size="sm"
                aria-pressed={avatarEnabled}
                onClick={() =>
                  updateVisualPreference({ avatarEnabled: !avatarEnabled })
                }
              >
                Avatar: {avatarEnabled ? "Aktif" : "Mati"}
              </Button>
              <Button
                variant={captionsEnabled ? "soft" : "outline"}
                size="sm"
                aria-pressed={captionsEnabled}
                onClick={() =>
                  updateVisualPreference({ captionsEnabled: !captionsEnabled })
                }
              >
                Subtitle: {captionsEnabled ? "Aktif" : "Mati"}
              </Button>
              <Button
                variant={avatarSize === "large" ? "soft" : "outline"}
                size="sm"
                aria-pressed={avatarSize === "large"}
                onClick={() =>
                  updateVisualPreference({
                    avatarSize: avatarSize === "large" ? "normal" : "large",
                  })
                }
              >
                Ukuran Avatar: {avatarSize === "large" ? "Diperbesar" : "Normal"}
              </Button>
              <Button
                variant={captionSize === "large" ? "soft" : "outline"}
                size="sm"
                aria-pressed={captionSize === "large"}
                onClick={() =>
                  updateVisualPreference({
                    captionSize: captionSize === "large" ? "normal" : "large",
                  })
                }
              >
                Teks Subtitle: {captionSize === "large" ? "Besar" : "Normal"}
              </Button>
            </div>
          </Card>
        ) : null}
      </main>

      {/* Bottom meeting control bar: single compact row on mobile, full bar on md+ */}
      <footer className="sticky bottom-0 z-20 border-t border-[#e3dce7] bg-white pb-[env(safe-area-inset-bottom)]">
        {mobileMoreOpen ? (
          <div className="border-b border-[#ece6ef] bg-[#f9f7fa] px-3 py-2.5 md:hidden">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                variant={media.screenStream ? "primary" : "outline"}
                size="sm"
                aria-pressed={Boolean(media.screenStream)}
                onClick={() => void media.toggleScreenShare()}
              >
                <ScreenShareIcon className="h-4 w-4" />
                <span>
                  {media.screenStream ? "Hentikan Layar" : "Berbagi Layar"}
                </span>
              </Button>
              <Button
                variant={selfHandRaised ? "soft" : "outline"}
                size="sm"
                aria-pressed={selfHandRaised}
                onClick={handleToggleHand}
              >
                <HandRaiseIcon className="h-4 w-4" />
                <span>{selfHandRaised ? "Turunkan Tangan" : "Angkat Tangan"}</span>
              </Button>
              <Button
                variant={visualControlsOpen ? "soft" : "outline"}
                size="sm"
                aria-expanded={visualControlsOpen}
                onClick={() => setVisualControlsOpen((prev) => !prev)}
              >
                <CaptionIcon className="h-4 w-4" />
                <span>Tampilan</span>
              </Button>
            </div>
          </div>
        ) : null}

        {/* Mobile compact 1-row bar */}
        <div className="grid grid-cols-6 gap-1 px-2 py-2 md:hidden">
          <button
            type="button"
            aria-pressed={media.micEnabled}
            onClick={() => void media.toggleMic()}
            className={[
              "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] font-semibold",
              media.micEnabled
                ? "bg-[#9317a8] text-white"
                : "border border-[#d8d0dc] bg-white text-[#333333]",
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
              "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] font-semibold",
              media.cameraEnabled
                ? "bg-[#9317a8] text-white"
                : "border border-[#d8d0dc] bg-white text-[#333333]",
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
            onClick={handleSendRepeatRequest}
            className="flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl bg-[#f8d3ff] px-1 text-[11px] font-semibold text-[#333333]"
          >
            <RepeatHandIcon className="h-4 w-4" />
            <span>Ulang</span>
          </button>

          <button
            type="button"
            aria-expanded={sidePanelOpen}
            onClick={() => setSidePanelOpen((prev) => !prev)}
            className={[
              "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] font-semibold",
              sidePanelOpen
                ? "bg-[#fdf4ff] text-[#7b128e] border border-[#e6b9f0]"
                : "border border-[#d8d0dc] bg-white text-[#333333]",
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
              "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] font-semibold",
              mobileMoreOpen
                ? "bg-[#fdf4ff] text-[#7b128e] border border-[#e6b9f0]"
                : "border border-[#d8d0dc] bg-white text-[#333333]",
            ].join(" ")}
          >
            <CaptionIcon className="h-4 w-4" />
            <span>Lainnya</span>
          </button>

          <button
            type="button"
            onClick={() => {
              if (role === "host") {
                setEndDialogOpen(true)
              } else {
                handleLeaveOnly()
              }
            }}
            className="flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-xl bg-[#b91c1c] px-1 text-[11px] font-semibold text-white"
          >
            <PhoneOffIcon className="h-4 w-4" />
            <span>Keluar</span>
          </button>
        </div>

        {/* Desktop & tablet full control bar */}
        <div className="mx-auto hidden max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 py-3 sm:px-6 md:flex">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={media.micEnabled ? "primary" : "outline"}
              size="sm"
              aria-pressed={media.micEnabled}
              onClick={() => void media.toggleMic()}
            >
              {media.micEnabled ? (
                <MicIcon className="h-4 w-4" />
              ) : (
                <MicOffIcon className="h-4 w-4" />
              )}
              <span>{media.micEnabled ? "Mikrofon" : "Mic Mati"}</span>
            </Button>

            <Button
              variant={media.cameraEnabled ? "primary" : "outline"}
              size="sm"
              aria-pressed={media.cameraEnabled}
              onClick={() => void media.toggleCamera()}
            >
              {media.cameraEnabled ? (
                <VideoLiveIcon className="h-4 w-4" />
              ) : (
                <CameraOffIcon className="h-4 w-4" />
              )}
              <span>{media.cameraEnabled ? "Kamera" : "Kamera Mati"}</span>
            </Button>

            <Button
              variant={media.screenStream ? "primary" : "outline"}
              size="sm"
              aria-pressed={Boolean(media.screenStream)}
              onClick={() => void media.toggleScreenShare()}
            >
              <ScreenShareIcon className="h-4 w-4" />
              <span>
                {media.screenStream ? "Hentikan Layar" : "Berbagi Layar"}
              </span>
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant={selfHandRaised ? "soft" : "outline"}
              size="sm"
              aria-pressed={selfHandRaised}
              onClick={handleToggleHand}
            >
              <HandRaiseIcon className="h-4 w-4" />
              <span>{selfHandRaised ? "Turunkan Tangan" : "Angkat Tangan"}</span>
            </Button>

            <Button
              variant="soft"
              size="sm"
              onClick={handleSendRepeatRequest}
            >
              <RepeatHandIcon className="h-4 w-4" />
              <span>Minta Ulang</span>
            </Button>

            <Button
              variant={visualControlsOpen ? "soft" : "outline"}
              size="sm"
              aria-expanded={visualControlsOpen}
              onClick={() => setVisualControlsOpen((prev) => !prev)}
            >
              <CaptionIcon className="h-4 w-4" />
              <span>Tampilan</span>
            </Button>

            <Button
              variant={sidePanelOpen ? "soft" : "outline"}
              size="sm"
              aria-expanded={sidePanelOpen}
              onClick={() => setSidePanelOpen((prev) => !prev)}
            >
              <ChatBubbleIcon className="h-4 w-4" />
              <span>Panel</span>
            </Button>

            <Button
              variant="danger"
              size="sm"
              onClick={() => {
                if (role === "host") {
                  setEndDialogOpen(true)
                } else {
                  handleLeaveOnly()
                }
              }}
            >
              <PhoneOffIcon className="h-4 w-4" />
              <span>{role === "host" ? "Akhiri / Keluar" : "Keluar"}</span>
            </Button>
          </div>
        </div>
      </footer>

      {/* Host confirmation dialog: Leave vs End for all */}
      <Dialog
        open={endDialogOpen}
        onClose={() => setEndDialogOpen(false)}
        title="Akhiri atau keluar dari pertemuan?"
        description="Sebagai host, Anda dapat mengakhiri sesi untuk seluruh peserta atau keluar sementara tanpa menutup ruangan."
        footer={
          <>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setEndDialogOpen(false)}
            >
              Batal
            </Button>
            <Button variant="outline" size="sm" onClick={handleLeaveOnly}>
              Keluar Saja
            </Button>
            <Button variant="danger" size="sm" onClick={handleEndForAll}>
              Akhiri untuk Semua
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-[#595959]">
          Jika pertemuan diakhiri untuk semua peserta, tautan sesi ini tidak dapat dimasuki kembali.
        </p>
      </Dialog>

      {/* Host confirmation dialog: Eject participant */}
      <Dialog
        open={Boolean(ejectTarget)}
        onClose={() => setEjectTarget(null)}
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
              onClick={() => setEjectTarget(null)}
            >
              Batal
            </Button>
            <Button variant="danger" size="sm" onClick={handleConfirmEject}>
              Keluarkan Peserta
            </Button>
          </>
        }
      >
        <p className="text-sm leading-relaxed text-[#595959]">
          Pada versi terintegrasi (S2-03), peserta yang dikeluarkan juga akan dicegah masuk kembali ke sesi yang sama.
        </p>
      </Dialog>
    </div>
  )
}
