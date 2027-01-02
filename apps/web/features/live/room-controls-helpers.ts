/**
 * LIVE ROOM SMART REPEAT & CONTROLS HELPERS (WBS S2-07 / S2-03)
 *
 * Modul murni tanpa ketergantungan DOM/React agar alur Minta Ulang (konteks &
 * permintaan umum, anti-duplikasi, cooldown 429, transisi host/peserta),
 * penggabungan roster + angkat tangan, dan backoff polling snapshot dapat diuji
 * secara deterministik di Node.
 */

import type { ApiResult } from "../api/client"
import type { LiveParticipant, LiveRepeatRequest, LiveRole } from "./contracts"
import type {
  LiveKitConnectionStatus,
  RemoteMediaParticipant,
} from "./livekit-room-controller"
import type {
  JoinMeetingResponse,
  ServerHandRaiseEntry,
  ServerMeetingSnapshot,
  ServerRepeatItem,
  ServerSnapshotParticipant,
  StoredMeetingJoinTicket,
} from "./meetings-api"

export const DEFAULT_SNAPSHOT_POLL_MS = 4000
export const REPEAT_COOLDOWN_FALLBACK_SECONDS = 5
export const DEFAULT_SEAT_RECOVERY_COOLDOWN_MS = 25000

export function generateClientRequestUuid(): string {
  if (
    typeof globalThis.crypto !== "undefined" &&
    typeof globalThis.crypto.randomUUID === "function"
  ) {
    return globalThis.crypto.randomUUID().toLowerCase()
  }
  const hex = () => Math.floor(Math.random() * 16).toString(16)
  const block = (n: number) => Array.from({ length: n }, hex).join("")
  const variant = ((Math.floor(Math.random() * 4) + 8) & 0xf).toString(16)
  return `${block(8)}-${block(4)}-4${block(3)}-${variant}${block(3)}-${block(12)}`
}

export function formatIsoTimeHm(iso: string | null | undefined): string {
  if (!iso) return "--.--"
  const parsed = new Date(iso)
  if (Number.isNaN(parsed.getTime())) return "--.--"
  const hh = String(parsed.getHours()).padStart(2, "0")
  const mm = String(parsed.getMinutes()).padStart(2, "0")
  return `${hh}.${mm}`
}

export function toLiveRepeatRequest(item: ServerRepeatItem): LiveRepeatRequest {
  return {
    requestId: item.request_id,
    requesterId: item.requester_id,
    requesterName: item.requester_name,
    segmentId: item.segment_id,
    contextText: item.context_text,
    speakerName: item.speaker_name,
    createdAtLabel: formatIsoTimeHm(item.created_at),
    status: item.status,
  }
}

function isLiveBotIdentity(
  identity: string,
  botIdentity?: string | null
): boolean {
  const normalized = identity.trim().toLowerCase()
  if (!normalized) return true
  const normalizedBot = botIdentity?.trim().toLowerCase() ?? ""
  if (normalizedBot && normalized === normalizedBot) return true
  return normalized.startsWith("rs-bot-")
}

function resolveRemoteMediaDisplayName(
  remote: Pick<RemoteMediaParticipant, "identity" | "name">
): string {
  const cleanName = remote.name.trim()
  if (
    cleanName.length > 0 &&
    cleanName.toLowerCase() !== remote.identity.trim().toLowerCase()
  ) {
    return cleanName
  }
  return "Peserta"
}

export function mergeServerRosterWithHands(params: {
  participants: readonly ServerSnapshotParticipant[]
  raisedHands: readonly ServerHandRaiseEntry[]
  selfUserId: string | null
  activeSpeakerId: string | null
  selfMicEnabled: boolean
  selfCameraEnabled: boolean
  remoteMediaParticipants?: readonly Pick<
    RemoteMediaParticipant,
    "identity" | "name" | "cameraMuted" | "micMuted"
  >[]
  botIdentity?: string | null
  selfDisplayName?: string | null
  selfRole?: LiveRole
}): LiveParticipant[] {
  const selfLower = params.selfUserId?.trim().toLowerCase() ?? null
  const speakerLower = params.activeSpeakerId?.trim().toLowerCase() ?? null
  const raisedSet = new Set(
    params.raisedHands
      .filter((entry) => entry.raised)
      .map((entry) => entry.user_id.trim().toLowerCase())
  )

  const remoteById = new Map<
    string,
    Pick<RemoteMediaParticipant, "identity" | "name" | "cameraMuted" | "micMuted">
  >()
  for (const remote of params.remoteMediaParticipants ?? []) {
    if (isLiveBotIdentity(remote.identity, params.botIdentity)) continue
    const idLower = remote.identity.trim().toLowerCase()
    if (!remoteById.has(idLower)) {
      remoteById.set(idLower, remote)
    }
  }

  const seenIds = new Set<string>()
  const merged: LiveParticipant[] = []

  for (const member of params.participants) {
    const idLower = member.id.trim().toLowerCase()
    if (!idLower || seenIds.has(idLower)) continue
    seenIds.add(idLower)
    const isSelf = selfLower !== null && idLower === selfLower
    const liveRemote = !isSelf ? remoteById.get(idLower) : undefined
    merged.push({
      id: member.id,
      displayName: isSelf ? `${member.display_name} (Anda)` : member.display_name,
      role: member.role,
      isSelf,
      isSpeaking: speakerLower !== null && idLower === speakerLower,
      micEnabled: isSelf
        ? params.selfMicEnabled
        : liveRemote
          ? !liveRemote.micMuted
          : false,
      cameraEnabled: isSelf
        ? params.selfCameraEnabled
        : liveRemote
          ? !liveRemote.cameraMuted
          : false,
      handRaised: raisedSet.has(idLower),
    })
  }

  // Fallback when snapshot has not landed yet or is recovering: keep self visible
  const cleanSelfName = params.selfDisplayName?.trim() ?? ""
  if (selfLower && !seenIds.has(selfLower) && cleanSelfName.length > 0) {
    seenIds.add(selfLower)
    merged.push({
      id: params.selfUserId!,
      displayName: `${cleanSelfName} (Anda)`,
      role: params.selfRole ?? "participant",
      isSelf: true,
      isSpeaking: speakerLower !== null && selfLower === speakerLower,
      micEnabled: params.selfMicEnabled,
      cameraEnabled: params.selfCameraEnabled,
      handRaised: raisedSet.has(selfLower),
    })
  }

  // Fallback for human participants already connected in LiveKit before the next snapshot poll
  for (const [idLower, remote] of remoteById.entries()) {
    if (seenIds.has(idLower)) continue
    if (selfLower && idLower === selfLower) continue
    seenIds.add(idLower)
    merged.push({
      id: remote.identity,
      displayName: resolveRemoteMediaDisplayName(remote),
      role: "participant",
      isSelf: false,
      isSpeaking: speakerLower !== null && idLower === speakerLower,
      micEnabled: !remote.micMuted,
      cameraEnabled: !remote.cameraMuted,
      handRaised: raisedSet.has(idLower),
    })
  }

  return merged
}

export interface RepeatReconcileResult {
  items: LiveRepeatRequest[]
  myActiveRequest: ServerRepeatItem | null
  participantJustClosedId: string | null
  participantJustAcknowledgedId: string | null
}

/**
 * Menyelaraskan state Minta Ulang antara snapshot server dan arsip lokal sesi aktif:
 * - Host melihat antrean FIFO `host_queue` (pending & acknowledged) diikuti item
 *   yang baru saja ditutup pada sesi ini.
 * - Peserta melihat `my_pending` (pending atau acknowledged). Jika permintaan
 *   yang sebelumnya aktif hilang dari `my_pending` di snapshot baru, artinya host
 *   telah menutupnya -> tampilkan status selesai dan beri notifikasi aksesibel.
 */
export function reconcileServerRepeatState(params: {
  role: LiveRole
  snapshotRepeat: ServerMeetingSnapshot["repeat"]
  previousMyPending: ServerRepeatItem | null
  closedArchive: readonly LiveRepeatRequest[]
}): RepeatReconcileResult {
  const { role, snapshotRepeat, previousMyPending, closedArchive } = params
  const nextMyPending = snapshotRepeat.my_pending ?? null

  let participantJustClosedId: string | null = null
  let participantJustAcknowledgedId: string | null = null

  if (previousMyPending) {
    if (!nextMyPending) {
      participantJustClosedId = previousMyPending.request_id
    } else if (
      nextMyPending.request_id === previousMyPending.request_id &&
      previousMyPending.status === "pending" &&
      nextMyPending.status === "acknowledged"
    ) {
      participantJustAcknowledgedId = nextMyPending.request_id
    }
  }

  const nextClosedArchive: LiveRepeatRequest[] = [...closedArchive]
  if (
    participantJustClosedId &&
    previousMyPending &&
    !nextClosedArchive.some((item) => item.requestId === participantJustClosedId)
  ) {
    nextClosedArchive.unshift({
      ...toLiveRepeatRequest(previousMyPending),
      status: "closed",
    })
  }

  if (role === "host") {
    const activeItems = snapshotRepeat.host_queue.map(toLiveRepeatRequest)
    const activeIds = new Set(activeItems.map((item) => item.requestId))
    const archivedOnly = nextClosedArchive
      .filter((item) => !activeIds.has(item.requestId))
      .slice(0, 10)
    return {
      items: [...activeItems, ...archivedOnly],
      myActiveRequest: nextMyPending,
      participantJustClosedId,
      participantJustAcknowledgedId,
    }
  }

  const participantItems: LiveRepeatRequest[] = []
  const seen = new Set<string>()
  if (nextMyPending) {
    const mapped = toLiveRepeatRequest(nextMyPending)
    participantItems.push(mapped)
    seen.add(mapped.requestId)
  }
  for (const archived of nextClosedArchive) {
    if (!seen.has(archived.requestId)) {
      participantItems.push(archived)
      seen.add(archived.requestId)
    }
    if (participantItems.length >= 6) break
  }

  return {
    items: participantItems,
    myActiveRequest: nextMyPending,
    participantJustClosedId,
    participantJustAcknowledgedId,
  }
}

export type RepeatSubmitGuardResult =
  | { allowed: true }
  | {
      allowed: false
      reason: "in_flight" | "cooldown" | "already_pending"
      remainingSeconds?: number
      message: string
    }

export function resolveRepeatSubmitGuard(params: {
  inFlight: boolean
  cooldownUntilMs: number
  nowMs: number
  myActiveRequest: ServerRepeatItem | null
  targetSegmentId: string | null
}): RepeatSubmitGuardResult {
  if (params.inFlight) {
    return {
      allowed: false,
      reason: "in_flight",
      message: "Sedang mengirim permintaan Minta Ulang...",
    }
  }

  if (params.cooldownUntilMs > params.nowMs) {
    const remainingSeconds = Math.max(
      1,
      Math.ceil((params.cooldownUntilMs - params.nowMs) / 1000)
    )
    return {
      allowed: false,
      reason: "cooldown",
      remainingSeconds,
      message: `Tunggu ${remainingSeconds} detik sebelum mengirim Minta Ulang baru.`,
    }
  }

  if (
    params.myActiveRequest &&
    params.myActiveRequest.status === "pending" &&
    (params.myActiveRequest.segment_id ?? null) ===
      (params.targetSegmentId ?? null)
  ) {
    return {
      allowed: false,
      reason: "already_pending",
      message:
        "Permintaan Minta Ulang yang sama sudah tercatat dan sedang menunggu tanggapan host.",
    }
  }

  return { allowed: true }
}

export type SnapshotPollOutcome =
  | { action: "apply"; snapshot: ServerMeetingSnapshot; nextDelayMs: number }
  | { action: "redirect_login" }
  | { action: "ejected"; message: string }
  | { action: "room_ended"; message: string }
  | { action: "rejoin_seat"; nextDelayMs: number; message: string }
  | { action: "backoff"; nextDelayMs: number; message: string }
  | { action: "retry"; nextDelayMs: number; message: string }

export function resolveSnapshotPollOutcome(
  result: ApiResult<ServerMeetingSnapshot>,
  baseIntervalMs = DEFAULT_SNAPSHOT_POLL_MS
): SnapshotPollOutcome {
  if (result.ok) {
    return {
      action: "apply",
      snapshot: result.data,
      nextDelayMs: baseIntervalMs,
    }
  }

  if (result.status === 401 || result.code === "AUTH_REQUIRED") {
    return { action: "redirect_login" }
  }

  if (result.code === "ROOM_EJECTED") {
    return {
      action: "ejected",
      message:
        result.message ||
        "Anda telah dikeluarkan oleh host dan tidak dapat berinteraksi di ruang ini.",
    }
  }

  if (result.code === "ROOM_NOT_ACTIVE") {
    return {
      action: "room_ended",
      message:
        result.message || "Pertemuan sudah berakhir atau tidak lagi aktif.",
    }
  }

  if (result.status === 403 && result.code === "FORBIDDEN") {
    return {
      action: "rejoin_seat",
      nextDelayMs: Math.min(15000, baseIntervalMs * 2),
      message: result.message,
    }
  }

  if (result.status === 429 || result.code === "RATE_LIMITED") {
    const retryMs =
      (result.retryAfterSeconds ?? REPEAT_COOLDOWN_FALLBACK_SECONDS) * 1000
    return {
      action: "backoff",
      nextDelayMs: Math.max(baseIntervalMs, retryMs),
      message: result.message,
    }
  }

  return {
    action: "retry",
    nextDelayMs: Math.min(15000, baseIntervalMs * 2),
    message: result.message,
  }
}

export function getRepeatStatusCopy(status: LiveRepeatRequest["status"]): {
  tone: "warning" | "processing" | "ready"
  label: string
  participantDetail: string
} {
  switch (status) {
    case "pending":
      return {
        tone: "warning",
        label: "Menunggu host",
        participantDetail: "Permintaan sudah masuk ke antrean host.",
      }
    case "acknowledged":
      return {
        tone: "processing",
        label: "Ditanggapi host",
        participantDetail: "Host telah melihat permintaan Anda dan sedang mengulang penjelasan.",
      }
    case "closed":
      return {
        tone: "ready",
        label: "Selesai",
        participantDetail: "Permintaan Minta Ulang telah ditandai selesai oleh host.",
      }
  }
}

export type SnapshotFetchStepResult =
  | { kind: "applied"; nextDelayMs: number }
  | { kind: "retry"; nextDelayMs: number }
  | { kind: "stale"; nextDelayMs: number }
  | { kind: "aborted" }
  | { kind: "terminal" }

export type SnapshotTerminalOutcome =
  | { kind: "redirect_login" }
  | { kind: "ejected"; message: string }
  | { kind: "room_ended" }

export type SeatRecoveryOutcome = "recovered" | "terminal" | "failed"

export interface SnapshotPollCoordinatorOptions {
  baseIntervalMs?: number
  seatRecoveryCooldownMs?: number
  fetcher: (signal?: AbortSignal) => Promise<ApiResult<ServerMeetingSnapshot>>
  onApply: (snapshot: ServerMeetingSnapshot) => void
  onNotice: (message: string) => void
  onTerminal: (outcome: SnapshotTerminalOutcome) => void
  onRecoverSeat?: () => Promise<SeatRecoveryOutcome>
  isVisible?: () => boolean
  now?: () => number
  setTimer?: (fn: () => void, delayMs: number) => unknown
  clearTimer?: (handle: unknown) => void
}

export type ParticipantsPanelViewMode =
  | "loading"
  | "empty"
  | "list_syncing"
  | "list_ready"

export function resolveParticipantsPanelViewState(params: {
  isServerMeeting: boolean
  serverSnapshotLoaded: boolean
  participantCount: number
}): ParticipantsPanelViewMode {
  if (params.participantCount > 0) {
    return params.isServerMeeting && !params.serverSnapshotLoaded
      ? "list_syncing"
      : "list_ready"
  }
  if (params.isServerMeeting && !params.serverSnapshotLoaded) {
    return "loading"
  }
  return "empty"
}

export interface SnapshotPollCoordinator {
  start: () => Promise<SnapshotFetchStepResult>
  runPoll: () => Promise<SnapshotFetchStepResult>
  runSyncRefresh: () => Promise<SnapshotFetchStepResult>
  runManualRefresh: () => Promise<SnapshotFetchStepResult>
  handleVisibilityChange: () => void
  dispose: () => void
  isStopped: () => boolean
  hasScheduledTimer: () => boolean
}

export interface LiveSeatRecoveryController {
  recoverSeat: () => Promise<SeatRecoveryOutcome>
  beginExit: () => void
  dispose: () => void
  isExiting: () => boolean
}

/**
 * Pengendali pemulihan reservasi kursi DB (`POST /join`) yang aman terhadap
 * aksi Keluar (`handleLeaveOnly` / `handleEndForAll` / `handleForceExitToLive`
 * / status terminal):
 * - Single-flight: permintaan bersamaan berbagi satu promise.
 * - Begitu `beginExit()` dipanggil, permintaan `join` yang masih berjalan
 *   langsung dibatalkan lewat `AbortController` dan respons lama yang telat
 *   tiba diabaikan sebelum menyimpan tiket atau memicu koneksi/publikasi LiveKit.
 */
export function createLiveSeatRecoveryController(deps: {
  join: (signal: AbortSignal) => Promise<ApiResult<JoinMeetingResponse>>
  getTicketMetadata: () => { code: string; title: string }
  getLiveKitStatus: () => LiveKitConnectionStatus | undefined
  saveTicket: (ticket: StoredMeetingJoinTicket) => void
  applyTicket: (ticket: StoredMeetingJoinTicket) => void
  onRoleChange?: (role: LiveRole) => void
  onTerminal: (outcome: SnapshotTerminalOutcome) => void
  isMounted?: () => boolean
  now?: () => number
}): LiveSeatRecoveryController {
  let exiting = false
  let disposed = false
  let inFlightPromise: Promise<SeatRecoveryOutcome> | null = null
  let inFlightAbort: AbortController | null = null
  const isMounted = deps.isMounted ?? (() => true)
  const now = deps.now ?? (() => Date.now())

  function cancelInFlight(): void {
    inFlightAbort?.abort()
    inFlightAbort = null
  }

  function isInactive(): boolean {
    return exiting || disposed || !isMounted()
  }

  function recoverSeat(): Promise<SeatRecoveryOutcome> {
    if (isInactive()) {
      return Promise.resolve("terminal")
    }
    if (inFlightPromise) {
      return inFlightPromise
    }

    const controller = new AbortController()
    inFlightAbort = controller

    const task: Promise<SeatRecoveryOutcome> = (async () => {
      const joinRes = await deps.join(controller.signal)
      if (isInactive() || controller.signal.aborted) {
        return "terminal"
      }

      if (!joinRes.ok) {
        if (joinRes.code === "ABORTED") {
          return "terminal"
        }
        if (joinRes.status === 401 || joinRes.code === "AUTH_REQUIRED") {
          deps.onTerminal({ kind: "redirect_login" })
          return "terminal"
        }
        if (joinRes.code === "ROOM_EJECTED") {
          deps.onTerminal({ kind: "ejected", message: joinRes.message })
          return "terminal"
        }
        if (joinRes.code === "ROOM_NOT_ACTIVE") {
          deps.onTerminal({ kind: "room_ended" })
          return "terminal"
        }
        return "failed"
      }

      const meta = deps.getTicketMetadata()
      const freshTicket: StoredMeetingJoinTicket = {
        ...joinRes.data,
        code: meta.code,
        title: meta.title,
        issued_at_ms: now(),
      }
      deps.saveTicket(freshTicket)
      deps.onRoleChange?.(joinRes.data.role)

      // Keep active/in-flight LiveKit WebRTC connection uninterrupted while renewing DB seat reservation;
      // only replace joinTicket state if LiveKit is disconnected or errored.
      const lkStatus = deps.getLiveKitStatus()
      if (
        lkStatus !== "connected" &&
        lkStatus !== "connecting" &&
        lkStatus !== "reconnecting"
      ) {
        deps.applyTicket(freshTicket)
      }
      return "recovered"
    })().finally(() => {
      if (inFlightPromise === task) {
        inFlightPromise = null
      }
      if (inFlightAbort === controller) {
        inFlightAbort = null
      }
    })

    inFlightPromise = task
    return task
  }

  return {
    recoverSeat,
    beginExit: () => {
      exiting = true
      cancelInFlight()
    },
    dispose: () => {
      disposed = true
      cancelInFlight()
    },
    isExiting: () => exiting,
  }
}

/**
 * Koordinator polling snapshot tunggal (PR #35 review #2):
 * - Memisahkan respons kedaluwarsa (`stale`) dari status terminal (`terminal`).
 * - Memastikan tepat satu penjadwal timer tetap aktif meski polling berkala dan
 *   refresh manual setelah aksi saling tumpang tindih pada urutan respons mana pun.
 * - Memulihkan reservasi kursi DB lewat `onRecoverSeat` saat snapshot mendapat
 *   403 FORBIDDEN (mis. reservasi 60 detik berakhir sebelum webhook LiveKit tiba).
 */
export function createSnapshotPollCoordinator(
  options: SnapshotPollCoordinatorOptions
): SnapshotPollCoordinator {
  const baseIntervalMs = options.baseIntervalMs ?? DEFAULT_SNAPSHOT_POLL_MS
  const seatRecoveryCooldownMs =
    options.seatRecoveryCooldownMs ?? DEFAULT_SEAT_RECOVERY_COOLDOWN_MS
  const isVisible = options.isVisible ?? (() => true)
  const now = options.now ?? (() => Date.now())
  const setTimer =
    options.setTimer ??
    ((fn: () => void, delayMs: number) => setTimeout(fn, delayMs))
  const clearTimer =
    options.clearTimer ??
    ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))

  let stopped = false
  let latestSeq = 0
  let highestAppliedSeq = 0
  let lastDelayMs = baseIntervalMs
  let lastSeatRecoveryAttemptMs = Number.NEGATIVE_INFINITY
  let timerHandle: unknown = null
  let activePollController: AbortController | null = null

  function clearScheduledTimer(): void {
    if (timerHandle !== null) {
      clearTimer(timerHandle)
      timerHandle = null
    }
  }

  function scheduleSingleTimer(delayMs: number): void {
    if (stopped || !isVisible()) return
    clearScheduledTimer()
    timerHandle = setTimer(() => {
      timerHandle = null
      void runPoll()
    }, delayMs)
  }

  async function executeFetch(
    source: "poll" | "sync" | "manual",
    signal?: AbortSignal,
    allowSeatRecovery = true
  ): Promise<SnapshotFetchStepResult> {
    if (stopped) return { kind: "terminal" }
    const seq = ++latestSeq

    const res = await options.fetcher(signal)
    if (stopped) {
      return { kind: "terminal" }
    }
    if (signal?.aborted) {
      return { kind: "aborted" }
    }

    // Stale response (superseded by a newer request): never apply old data,
    // and never kill the polling schedule; keep a single timer alive.
    if (seq < latestSeq || seq <= highestAppliedSeq) {
      if (timerHandle === null && !stopped && isVisible()) {
        scheduleSingleTimer(lastDelayMs)
      }
      return { kind: "stale", nextDelayMs: lastDelayMs }
    }

    const outcome = resolveSnapshotPollOutcome(res, baseIntervalMs)
    if (outcome.action === "redirect_login") {
      stopped = true
      clearScheduledTimer()
      activePollController?.abort()
      options.onTerminal({ kind: "redirect_login" })
      return { kind: "terminal" }
    }
    if (outcome.action === "ejected") {
      stopped = true
      clearScheduledTimer()
      activePollController?.abort()
      options.onTerminal({ kind: "ejected", message: outcome.message })
      return { kind: "terminal" }
    }
    if (outcome.action === "room_ended") {
      stopped = true
      clearScheduledTimer()
      activePollController?.abort()
      options.onTerminal({ kind: "room_ended" })
      return { kind: "terminal" }
    }

    if (outcome.action === "rejoin_seat" && allowSeatRecovery && options.onRecoverSeat) {
      const currentNow = now()
      const canRecoverNow =
        source === "manual" ||
        currentNow - lastSeatRecoveryAttemptMs >= seatRecoveryCooldownMs
      if (canRecoverNow) {
        lastSeatRecoveryAttemptMs = currentNow
        const recovery = await options.onRecoverSeat()
        if (stopped) {
          return { kind: "terminal" }
        }
        if (signal?.aborted) {
          return { kind: "aborted" }
        }
        if (seq < latestSeq || seq <= highestAppliedSeq) {
          if (timerHandle === null && !stopped && isVisible()) {
            scheduleSingleTimer(lastDelayMs)
          }
          return { kind: "stale", nextDelayMs: lastDelayMs }
        }
        if (recovery === "terminal") {
          stopped = true
          clearScheduledTimer()
          activePollController?.abort()
          return { kind: "terminal" }
        }
        if (recovery === "recovered") {
          return executeFetch(source, signal, false)
        }
      }
    }

    if (outcome.action === "apply") {
      highestAppliedSeq = seq
      lastDelayMs = outcome.nextDelayMs
      options.onApply(outcome.snapshot)
      scheduleSingleTimer(outcome.nextDelayMs)
      return { kind: "applied", nextDelayMs: outcome.nextDelayMs }
    }

    lastDelayMs = outcome.nextDelayMs
    options.onNotice(outcome.message)
    scheduleSingleTimer(outcome.nextDelayMs)
    return { kind: "retry", nextDelayMs: outcome.nextDelayMs }
  }

  async function runPoll(): Promise<SnapshotFetchStepResult> {
    if (stopped) return { kind: "terminal" }
    if (!isVisible()) return { kind: "aborted" }
    clearScheduledTimer()
    activePollController?.abort()
    const controller = new AbortController()
    activePollController = controller
    return executeFetch("poll", controller.signal)
  }

  async function runSyncRefresh(): Promise<SnapshotFetchStepResult> {
    if (stopped) return { kind: "terminal" }
    return executeFetch("sync")
  }

  async function runManualRefresh(): Promise<SnapshotFetchStepResult> {
    if (stopped) return { kind: "terminal" }
    return executeFetch("manual")
  }

  function handleVisibilityChange(): void {
    if (stopped) return
    if (isVisible()) {
      void runPoll()
    } else {
      clearScheduledTimer()
      activePollController?.abort()
    }
  }

  function dispose(): void {
    stopped = true
    clearScheduledTimer()
    activePollController?.abort()
    activePollController = null
  }

  return {
    start: runPoll,
    runPoll,
    runSyncRefresh,
    runManualRefresh,
    handleVisibilityChange,
    dispose,
    isStopped: () => stopped,
    hasScheduledTimer: () => timerHandle !== null,
  }
}
