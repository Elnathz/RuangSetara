import {
  AccessToken,
  RoomServiceClient,
  WebhookReceiver,
  type WebhookEvent,
} from "livekit-server-sdk"

export class LiveKitConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "LiveKitConfigError"
  }
}

export interface LiveKitEnvConfig {
  url: string
  httpUrl: string
  apiKey: string
  apiSecret: string
}

// TDD §7.1: 10 human participants + 1 internal AI bot = max 11.
export const LIVEKIT_MAX_PARTICIPANTS = 11
export const LIVEKIT_TOKEN_TTL_SECONDS = 120

export function getLiveKitConfig(): LiveKitEnvConfig {
  const url = process.env.LIVEKIT_URL?.trim()
  const apiKey = process.env.LIVEKIT_API_KEY?.trim()
  const apiSecret = process.env.LIVEKIT_API_SECRET?.trim()

  if (!url || !apiKey || !apiSecret) {
    throw new LiveKitConfigError(
      "LIVEKIT_URL, LIVEKIT_API_KEY, dan LIVEKIT_API_SECRET belum dikonfigurasi pada server."
    )
  }

  const httpUrl = url
    .replace(/^wss:\/\//i, "https://")
    .replace(/^ws:\/\//i, "http://")

  return { url, httpUrl, apiKey, apiSecret }
}

/**
 * @deprecated Prefer the authoritative `meetings.provider_room` returned by `start_meeting_with_lock`
 * (which binds the room name to `room_epoch`: `rs-room-<meetingId>-e<epoch>`).
 */
export function buildProviderRoomName(meetingId: string, roomEpoch?: number): string {
  return roomEpoch !== undefined
    ? `rs-room-${meetingId}-e${roomEpoch}`
    : `rs-room-${meetingId}`
}

export async function ensureLiveKitRoom(roomName: string): Promise<void> {
  const { httpUrl, apiKey, apiSecret } = getLiveKitConfig()
  const client = new RoomServiceClient(httpUrl, apiKey, apiSecret)
  await client.createRoom({
    name: roomName,
    maxParticipants: LIVEKIT_MAX_PARTICIPANTS,
    emptyTimeout: 300,
  })
}

export async function deleteLiveKitRoom(roomName: string): Promise<void> {
  const { httpUrl, apiKey, apiSecret } = getLiveKitConfig()
  const client = new RoomServiceClient(httpUrl, apiKey, apiSecret)
  try {
    await client.deleteRoom(roomName)
  } catch {
    // Idempotent: room may already be closed or expired on the SFU.
  }
}

export function isLiveKitNotFoundError(err: unknown): boolean {
  if (!err || typeof err !== "object") return false
  const candidate = err as { status?: unknown; code?: unknown }
  return candidate.status === 404 || candidate.code === "not_found"
}

export async function removeLiveKitParticipant(
  roomName: string,
  identity: string
): Promise<void> {
  const { httpUrl, apiKey, apiSecret } = getLiveKitConfig()
  const client = new RoomServiceClient(httpUrl, apiKey, apiSecret)
  try {
    await client.removeParticipant(roomName, identity)
  } catch (err) {
    // Only treat missing participant/room as idempotent success; surface transient/auth errors.
    if (isLiveKitNotFoundError(err)) {
      return
    }
    throw err
  }
}

/**
 * Query LiveKit RoomService to confirm whether a participant identity is still
 * present in the room (used to reconcile ambiguous null-SID / unseen-SID leaves).
 */
export async function isLiveKitParticipantPresent(
  roomName: string,
  identity: string
): Promise<boolean> {
  const { httpUrl, apiKey, apiSecret } = getLiveKitConfig()
  const client = new RoomServiceClient(httpUrl, apiKey, apiSecret)
  try {
    await client.getParticipant(roomName, identity)
    return true
  } catch (err) {
    if (isLiveKitNotFoundError(err)) {
      return false
    }
    throw err
  }
}

export async function verifyAndParseLiveKitWebhook(
  rawBody: string,
  authHeader: string,
  credentials?: { apiKey: string; apiSecret: string }
): Promise<WebhookEvent> {
  const { apiKey, apiSecret } = credentials ?? getLiveKitConfig()
  const receiver = new WebhookReceiver(apiKey, apiSecret)
  return receiver.receive(rawBody, authHeader)
}

export async function createLiveKitJoinToken(params: {
  roomName: string
  userId: string
  displayName: string
  role: "host" | "participant"
}): Promise<{ token: string; livekitUrl: string; expiresInSeconds: number }> {
  const { url, apiKey, apiSecret } = getLiveKitConfig()
  const token = new AccessToken(apiKey, apiSecret, {
    identity: params.userId,
    name: params.displayName,
    ttl: LIVEKIT_TOKEN_TTL_SECONDS,
    metadata: JSON.stringify({ role: params.role }),
  })

  token.addGrant({
    room: params.roomName,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: true,
  })

  return {
    token: await token.toJwt(),
    livekitUrl: url,
    expiresInSeconds: LIVEKIT_TOKEN_TTL_SECONDS,
  }
}

export async function createLiveKitBotToken(
  params: {
    roomId: string
    providerRoom: string
    ttlSeconds?: number
  },
  credentials?: { url: string; apiKey: string; apiSecret: string }
): Promise<{ token: string; livekitUrl: string; identity: string }> {
  const { url, apiKey, apiSecret } = credentials ?? getLiveKitConfig()
  const identity = `rs-bot-${params.roomId}`
  const token = new AccessToken(apiKey, apiSecret, {
    identity,
    name: "RuangSetara Translator Bot",
    ttl: params.ttlSeconds ?? LIVEKIT_TOKEN_TTL_SECONDS,
    metadata: JSON.stringify({ role: "bot" }),
  })

  // Matches services/ai/live/session.py permission checks:
  // can_publish=False, can_subscribe=True, can_publish_data=True.
  token.addGrant({
    room: params.providerRoom,
    roomJoin: true,
    canPublish: false,
    canSubscribe: true,
    canPublishData: true,
  })

  return {
    token: await token.toJwt(),
    livekitUrl: url,
    identity,
  }
}
