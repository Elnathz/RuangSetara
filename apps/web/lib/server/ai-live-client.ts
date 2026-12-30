import { isValidUuid } from "./meeting-validation.ts"

export interface AiLiveSessionStatus {
  room_id: string
  room_epoch: number | null
  bot_identity: string | null
  active_speaker_id: string | null
  speaker_epoch: number
  status: "ready" | "starting" | "disrupted" | "idle"
  reason: string | null
}

export interface AiLiveSpeakerResult {
  room_id: string
  room_epoch: number
  active_speaker_id: string | null
  speaker_epoch: number
  accepted: boolean
  status: string
  reason: string | null
}

export type AiBridgeResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; reason: string }

export interface AiClientConfig {
  baseUrl: string
  internalToken: string
  fetchImpl?: typeof fetch
}

const ALLOWED_SPEAKER_KEYS = new Set(["speaker_id"])

export function validateSpeakerFloorInput(
  raw: unknown
): { ok: true; speakerId: string | null } | { ok: false; message: string } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ok: false, message: "Format permintaan pembicara aktif tidak valid." }
  }
  const obj = raw as Record<string, unknown>
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_SPEAKER_KEYS.has(key)) {
      return { ok: false, message: `Field '${key}' tidak diizinkan.` }
    }
  }
  if (obj.speaker_id === null || obj.speaker_id === undefined) {
    return { ok: true, speakerId: null }
  }
  if (typeof obj.speaker_id !== "string" || !isValidUuid(obj.speaker_id.trim())) {
    return { ok: false, message: "speaker_id harus berupa UUID valid atau null." }
  }
  return { ok: true, speakerId: obj.speaker_id.trim().toLowerCase() }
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
  } catch {
    return { ok: false, status: 503, reason: "bot_error" }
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
    requestId?: string
  },
  config?: Partial<AiClientConfig>
): Promise<AiBridgeResult<AiLiveSessionStatus>> {
  return aiInternalRequest<AiLiveSessionStatus>("/internal/v1/live/sessions", {
    method: "POST",
    body: {
      room_id: params.roomId,
      room_epoch: params.roomEpoch,
      livekit_url: params.livekitUrl,
      bot_token: params.botToken,
      participants: params.participants,
      context_id: params.contextId,
    },
    requestId: params.requestId,
    timeoutMs: 10_000,
    config,
  })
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
      timeoutMs: 2_500,
      config,
    }
  )
}

export async function stopAiLiveSession(
  params: {
    roomId: string
    roomEpoch?: number
    requestId?: string
  },
  config?: Partial<AiClientConfig>
): Promise<AiBridgeResult<{ room_id: string; stopped: boolean }>> {
  const query =
    params.roomEpoch !== undefined ? `?room_epoch=${encodeURIComponent(String(params.roomEpoch))}` : ""
  return aiInternalRequest<{ room_id: string; stopped: boolean }>(
    `/internal/v1/live/sessions/${encodeURIComponent(params.roomId)}${query}`,
    {
      method: "DELETE",
      requestId: params.requestId,
      timeoutMs: 2_500,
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
