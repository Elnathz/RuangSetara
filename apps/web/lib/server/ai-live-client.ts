import { randomUUID } from "node:crypto"
import { isValidUuid } from "./meeting-validation.ts"

export type LiveTranslationStatus =
  | "idle"
  | "listening"
  | "translating"
  | "signing"
  | "text_only"
  | "disrupted"

export type LiveTranslationReason =
  | "no_supported_sign"
  | "late_segment"
  | "stt_unrecognized"
  | "bot_error"
  | null

export interface LiveAnimationCue {
  clip_id: string
  at_ms: number
  duration_ms: number
  transition_ms: number
}

export interface LiveAnimationPlan {
  segment_id: string
  library_version: string
  rig_version: string
  starts_at: string
  expires_at: string
  cues: LiveAnimationCue[]
}

export interface LiveRecentSegment {
  segment_id: string
  seq: number
  text_id: string
  spoken_end_at: string
  speaker_id: string
  speaker_epoch: number
  mode: "supported" | "text_only" | null
  animation_plan: LiveAnimationPlan | null
}

export interface AiLiveSessionStatus {
  room_id: string
  room_epoch: number | null
  bot_identity: string | null
  active_speaker_id: string | null
  speaker_epoch: number
  last_seq: number | null
  recent_segments: LiveRecentSegment[]
  status: LiveTranslationStatus
  reason: LiveTranslationReason
  starting?: boolean
}

export interface AiLiveSpeakerResult {
  room_id: string
  room_epoch: number
  active_speaker_id: string | null
  speaker_epoch: number
  accepted: boolean
  status: LiveTranslationStatus
  reason: LiveTranslationReason
}

export type AiBridgeResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; reason: "bot_error"; timedOut?: boolean }

export interface AiClientConfig {
  baseUrl: string
  internalToken: string
  fetchImpl?: typeof fetch
  startTimeoutMs?: number
}

const ALLOWED_SPEAKER_KEYS = new Set(["speaker_id", "room_epoch"])
const LIVE_STATUS_SET = new Set<LiveTranslationStatus>([
  "idle",
  "listening",
  "translating",
  "signing",
  "text_only",
  "disrupted",
])
const TEXT_ONLY_REASONS = new Set<Exclude<LiveTranslationReason, null>>([
  "no_supported_sign",
  "late_segment",
])
const DISRUPTED_REASONS = new Set<Exclude<LiveTranslationReason, null>>([
  "stt_unrecognized",
  "bot_error",
  "late_segment",
])

export function normalizeLiveBridgeStatus(
  rawStatus: unknown,
  rawReason: unknown
): { status: LiveTranslationStatus; reason: LiveTranslationReason } {
  if (
    typeof rawStatus !== "string" ||
    !LIVE_STATUS_SET.has(rawStatus as LiveTranslationStatus)
  ) {
    return { status: "disrupted", reason: "bot_error" }
  }
  const status = rawStatus as LiveTranslationStatus
  if (status === "disrupted") {
    const reason =
      typeof rawReason === "string" &&
      DISRUPTED_REASONS.has(rawReason as Exclude<LiveTranslationReason, null>)
        ? (rawReason as LiveTranslationReason)
        : "bot_error"
    return { status, reason }
  }
  if (status === "text_only") {
    const reason =
      typeof rawReason === "string" &&
      TEXT_ONLY_REASONS.has(rawReason as Exclude<LiveTranslationReason, null>)
        ? (rawReason as LiveTranslationReason)
        : "no_supported_sign"
    return { status, reason }
  }
  return { status, reason: null }
}

export function validateSpeakerFloorInput(
  raw: unknown
):
  | { ok: true; speakerId: string | null; roomEpoch: number | null }
  | { ok: false; message: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, message: "Format permintaan pembicara aktif tidak valid." }
  }
  const obj = raw as Record<string, unknown>
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_SPEAKER_KEYS.has(key)) {
      return { ok: false, message: `Field '${key}' tidak diizinkan.` }
    }
  }
  let roomEpoch: number | null = null
  if (obj.room_epoch !== undefined && obj.room_epoch !== null) {
    if (
      typeof obj.room_epoch !== "number" ||
      !Number.isInteger(obj.room_epoch) ||
      obj.room_epoch < 1
    ) {
      return { ok: false, message: "room_epoch harus berupa bilangan bulat positif." }
    }
    roomEpoch = obj.room_epoch
  }
  if (obj.speaker_id === null || obj.speaker_id === undefined) {
    return { ok: true, speakerId: null, roomEpoch }
  }
  if (typeof obj.speaker_id !== "string" || !isValidUuid(obj.speaker_id.trim())) {
    return { ok: false, message: "speaker_id harus berupa UUID valid atau null." }
  }
  return { ok: true, speakerId: obj.speaker_id.trim().toLowerCase(), roomEpoch }
}

function resolveAiClientConfig(override?: Partial<AiClientConfig>): AiClientConfig | null {
  const baseUrl = (
    override?.baseUrl ??
    process.env.AI_INTERNAL_URL ??
    "http://ai:8000"
  )
    .trim()
    .replace(/\/+$/, "")
  const internalToken = (
    override?.internalToken ??
    process.env.INTERNAL_API_TOKEN ??
    ""
  ).trim()

  if (!baseUrl || !internalToken) {
    return null
  }
  return {
    baseUrl,
    internalToken,
    fetchImpl: override?.fetchImpl ?? fetch,
    startTimeoutMs: override?.startTimeoutMs,
  }
}

async function aiInternalRequest<T>(
  path: string,
  options: {
    method: "GET" | "POST" | "DELETE"
    body?: unknown
    requestId?: string
    timeoutMs: number
    config?: Partial<AiClientConfig>
  }
): Promise<AiBridgeResult<T>> {
  const cfg = resolveAiClientConfig(options.config)
  if (!cfg) {
    return { ok: false, status: 503, reason: "bot_error" }
  }

  const headers: Record<string, string> = {
    "X-Internal-Token": cfg.internalToken,
    Accept: "application/json",
  }
  if (options.requestId) {
    headers["X-Request-Id"] = options.requestId
  }
  if (options.body !== undefined) {
    headers["Content-Type"] = "application/json"
  }

  try {
    const response = await (cfg.fetchImpl ?? fetch)(`${cfg.baseUrl}${path}`, {
      method: options.method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(options.timeoutMs),
    })

    if (!response.ok) {
      return { ok: false, status: response.status, reason: "bot_error" }
    }

    const parsed = (await response.json()) as { data?: T }
    if (!parsed || typeof parsed !== "object" || parsed.data === undefined) {
      return { ok: false, status: 502, reason: "bot_error" }
    }
    return { ok: true, data: parsed.data }
  } catch (err) {
    const name = err instanceof Error ? err.name : ""
    const timedOut = name === "TimeoutError" || name === "AbortError"
    return { ok: false, status: 503, reason: "bot_error", timedOut }
  }
}

export async function startAiLiveSession(
  params: {
    roomId: string
    roomEpoch: number
    livekitUrl: string
    botToken: string
    participants: string[]
    contextId: string
    attemptId?: string
    providerRoom?: string
    requestId?: string
  },
  config?: Partial<AiClientConfig>
): Promise<AiBridgeResult<AiLiveSessionStatus>> {
  const attemptId = params.attemptId?.trim() || randomUUID()
  const result = await aiInternalRequest<AiLiveSessionStatus>(
    "/internal/v1/live/sessions",
    {
      method: "POST",
      body: {
        room_id: params.roomId,
        room_epoch: params.roomEpoch,
        livekit_url: params.livekitUrl,
        bot_token: params.botToken,
        participants: params.participants,
        context_id: params.contextId,
        attempt_id: attemptId,
        ...(params.providerRoom ? { provider_room: params.providerRoom } : {}),
      },
      requestId: params.requestId,
      timeoutMs: config?.startTimeoutMs ?? 10_000,
      config,
    }
  )

  if (!result.ok && result.timedOut) {
    // Reconcile/cancel only this specific attempt so a delayed DELETE never kills a newer retry.
    await stopAiLiveSession(
      {
        roomId: params.roomId,
        roomEpoch: params.roomEpoch,
        attemptId,
        requestId: params.requestId,
      },
      config
    )
  }

  return result
}

export async function setAiLiveSpeaker(
  params: {
    roomId: string
    roomEpoch: number
    speakerId: string | null
    participants?: string[]
    requestId?: string
  },
  config?: Partial<AiClientConfig>
): Promise<AiBridgeResult<AiLiveSpeakerResult>> {
  return aiInternalRequest<AiLiveSpeakerResult>(
    `/internal/v1/live/sessions/${encodeURIComponent(params.roomId)}/speaker`,
    {
      method: "POST",
      body: {
        room_epoch: params.roomEpoch,
        speaker_id: params.speakerId,
        ...(params.participants ? { participants: params.participants } : {}),
      },
      requestId: params.requestId,
      timeoutMs: 3_000,
      config,
    }
  )
}

export async function stopAiLiveSession(
  params: {
    roomId: string
    roomEpoch?: number
    attemptId?: string
    requestId?: string
  },
  config?: Partial<AiClientConfig>
): Promise<AiBridgeResult<{ room_id: string; stopped: boolean }>> {
  const searchParams = new URLSearchParams()
  if (typeof params.roomEpoch === "number") {
    searchParams.set("room_epoch", String(params.roomEpoch))
  }
  if (params.attemptId) {
    searchParams.set("attempt_id", params.attemptId)
  }
  const qs = searchParams.toString() ? `?${searchParams.toString()}` : ""
  return aiInternalRequest<{ room_id: string; stopped: boolean }>(
    `/internal/v1/live/sessions/${encodeURIComponent(params.roomId)}${qs}`,
    {
      method: "DELETE",
      requestId: params.requestId,
      timeoutMs: 5_000,
      config,
    }
  )
}

export async function getAiLiveSessionStatus(
  params: {
    roomId: string
    requestId?: string
  },
  config?: Partial<AiClientConfig>
): Promise<AiBridgeResult<AiLiveSessionStatus>> {
  return aiInternalRequest<AiLiveSessionStatus>(
    `/internal/v1/live/sessions/${encodeURIComponent(params.roomId)}`,
    {
      method: "GET",
      requestId: params.requestId,
      timeoutMs: 2_000,
      config,
    }
  )
}

export type ActiveBotBumpEpochResult =
  | { kind: "updated"; roomEpoch: number; status: string }
  | { kind: "not_updated" }
  | { kind: "error" }

export type ActiveBotReadMeetingResult =
  | { kind: "found"; roomEpoch: number; status: string }
  | { kind: "not_found" }
  | { kind: "error" }

export interface ActiveBotReconcileResult {
  action:
    | "keep_healthy"
    | "skip_starting"
    | "skip_uncertain"
    | "skip_not_active"
    | "skip_db_error"
    | "skip_concurrent_bump"
    | "restarted"
  roomEpoch: number
  translationStatus: "ready" | "disrupted"
}

export async function reconcileActiveMeetingBotStart(deps: {
  initialRoomEpoch: number
  getStatus: () => Promise<AiBridgeResult<AiLiveSessionStatus>>
  bumpEpoch: (expectedEpoch: number) => Promise<ActiveBotBumpEpochResult>
  readCurrentMeeting: () => Promise<ActiveBotReadMeetingResult>
  startBot: (roomEpoch: number) => Promise<AiBridgeResult<AiLiveSessionStatus>>
}): Promise<ActiveBotReconcileResult> {
  const existing = await deps.getStatus()
  if (!existing.ok) {
    // Timeout, 503, or network error does not confirm the bot is gone.
    // Preserve room_epoch and avoid starting a competing replacement bot.
    return {
      action: "skip_uncertain",
      roomEpoch: deps.initialRoomEpoch,
      translationStatus: "disrupted",
    }
  }

  const normalizedExisting = normalizeLiveBridgeStatus(
    existing.data.status,
    existing.data.reason
  )
  const existingEpoch = existing.data.room_epoch
  const validExistingEpoch =
    typeof existingEpoch === "number" &&
    Number.isInteger(existingEpoch) &&
    existingEpoch >= 1
      ? existingEpoch
      : null

  // Do not interrupt or bump room_epoch while an initial bot connect is still in flight.
  if (
    existing.data.starting === true &&
    validExistingEpoch !== null &&
    validExistingEpoch >= deps.initialRoomEpoch
  ) {
    return {
      action: "skip_starting",
      roomEpoch: validExistingEpoch,
      translationStatus: "disrupted",
    }
  }

  if (
    validExistingEpoch === deps.initialRoomEpoch &&
    normalizedExisting.status !== "disrupted"
  ) {
    return {
      action: "keep_healthy",
      roomEpoch: deps.initialRoomEpoch,
      translationStatus: "ready",
    }
  }

  if (
    validExistingEpoch !== null &&
    validExistingEpoch > deps.initialRoomEpoch &&
    normalizedExisting.status !== "disrupted"
  ) {
    return {
      action: "keep_healthy",
      roomEpoch: validExistingEpoch,
      translationStatus: "ready",
    }
  }

  // Only reached when AI responded HTTP 200 confirming the session is absent
  // (room_epoch === null), disrupted, or stuck on an older epoch.
  const bump = await deps.bumpEpoch(deps.initialRoomEpoch)
  if (bump.kind === "error") {
    return {
      action: "skip_db_error",
      roomEpoch: deps.initialRoomEpoch,
      translationStatus: "disrupted",
    }
  }

  let effectiveEpoch: number
  if (bump.kind === "updated") {
    if (
      bump.status !== "active" ||
      !Number.isInteger(bump.roomEpoch) ||
      bump.roomEpoch < 1
    ) {
      return {
        action: bump.status !== "active" ? "skip_not_active" : "skip_db_error",
        roomEpoch: deps.initialRoomEpoch,
        translationStatus: "disrupted",
      }
    }
    effectiveEpoch = bump.roomEpoch
  } else {
    // CAS matched 0 rows: confirm why before doing anything.
    const current = await deps.readCurrentMeeting()
    if (current.kind === "error" || current.kind === "not_found") {
      return {
        action: "skip_db_error",
        roomEpoch: deps.initialRoomEpoch,
        translationStatus: "disrupted",
      }
    }
    if (current.status !== "active") {
      return {
        action: "skip_not_active",
        roomEpoch: Number.isInteger(current.roomEpoch) && current.roomEpoch >= 1
          ? current.roomEpoch
          : deps.initialRoomEpoch,
        translationStatus: "disrupted",
      }
    }
    if (!Number.isInteger(current.roomEpoch) || current.roomEpoch <= deps.initialRoomEpoch) {
      return {
        action: "skip_db_error",
        roomEpoch: deps.initialRoomEpoch,
        translationStatus: "disrupted",
      }
    }
    // Another concurrent retry won the CAS bump and owns starting the new epoch bot.
    return {
      action: "skip_concurrent_bump",
      roomEpoch: current.roomEpoch,
      translationStatus: "disrupted",
    }
  }

  let aiRes: AiBridgeResult<AiLiveSessionStatus>
  try {
    aiRes = await deps.startBot(effectiveEpoch)
  } catch {
    return {
      action: "restarted",
      roomEpoch: effectiveEpoch,
      translationStatus: "disrupted",
    }
  }
  const translationStatus =
    aiRes.ok &&
    normalizeLiveBridgeStatus(aiRes.data.status, aiRes.data.reason).status !==
      "disrupted"
      ? "ready"
      : "disrupted"

  return {
    action: "restarted",
    roomEpoch: effectiveEpoch,
    translationStatus,
  }
}

export function buildActiveMeetingMembersFilter(nowIso: string): string {
  return `state.eq.joined,and(state.eq.reserved,reserved_until.gt.${nowIso})`
}

export function shouldStopLiveBotAfterWebhookLeave(params: {
  eventType: string
  finalOutcome: string
  meetingId: string | null | undefined
  activeMemberCount: number | null
  countError: unknown
}): boolean {
  if (params.eventType !== "participant_left") return false
  if (
    params.finalOutcome !== "left" &&
    params.finalOutcome !== "ignored_not_joined" &&
    params.finalOutcome !== "ignored_ejected"
  ) {
    return false
  }
  if (!params.meetingId || !params.meetingId.trim()) return false
  if (params.countError) return false
  return params.activeMemberCount === 0
}
