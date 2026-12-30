/**
 * LIVEKIT WEBRTC ROOM CONTROLLER (WBS S2-12)
 *
 * Pembungkus tipis atas `livekit-client` dengan injeksi konstruktor `Room`
 * agar siklus koneksi, reconnect, publikasi kamera/mikrofon/berbagi layar,
 * penerimaan track remote, dan penerimaan DataChannel bot terisolasi bersih
 * dan dapat diuji secara deterministik di Node.
 */

import {
  ConnectionState,
  Room,
  RoomEvent,
  Track,
  type LocalTrack,
  type LocalTrackPublication,
  type RemoteParticipant,
  type RemoteTrack,
  type RemoteTrackPublication,
} from "livekit-client"

export type LiveKitConnectionStatus =
  | "disconnected"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "error"

export interface LocalMediaState {
  cameraTrack: LocalTrack | null
  screenTrack: LocalTrack | null
  cameraEnabled: boolean
  micEnabled: boolean
  screenEnabled: boolean
}

export interface RemoteMediaParticipant {
  identity: string
  name: string
  cameraTrack: RemoteTrack | null
  audioTrack: RemoteTrack | null
  screenTrack: RemoteTrack | null
  cameraMuted: boolean
  micMuted: boolean
}

export interface LiveKitRoomAdapter {
  readonly state: ConnectionState
  readonly remoteParticipants: Map<string, RemoteParticipant>
  readonly localParticipant: {
    identity: string
    trackPublications?: Map<string, LocalTrackPublication>
    isCameraEnabled?: boolean
    isMicrophoneEnabled?: boolean
    isScreenShareEnabled?: boolean
    setCameraEnabled: (
      enabled: boolean,
      options?: { deviceId?: string }
    ) => Promise<LocalTrackPublication | undefined>
    setMicrophoneEnabled: (
      enabled: boolean,
      options?: { deviceId?: string }
    ) => Promise<LocalTrackPublication | undefined>
    setScreenShareEnabled: (
      enabled: boolean
    ) => Promise<LocalTrackPublication | undefined>
    publishData: (
      data: Uint8Array,
      options?: { reliable?: boolean; topic?: string }
    ) => Promise<void>
  }
  on: (event: RoomEvent, listener: (...args: unknown[]) => void) => unknown
  off: (event: RoomEvent, listener: (...args: unknown[]) => void) => unknown
  connect: (url: string, token: string) => Promise<void>
  disconnect: (stopTracks?: boolean) => Promise<void>
}

export interface LiveKitRoomControllerCallbacks {
  onConnectionStatusChange?: (
    status: LiveKitConnectionStatus,
    errorMessage?: string
  ) => void
  onRemoteParticipantsChange?: (
    participants: readonly RemoteMediaParticipant[]
  ) => void
  onLocalMediaChange?: (localMedia: LocalMediaState) => void
  onDataReceived?: (params: {
    payload: Uint8Array
    participantIdentity: string | null
    topic?: string
  }) => void
  onReconnected?: () => void
  onDisconnected?: () => void
}

export interface LiveKitRoomController {
  connect: (params: { url: string; token: string }) => Promise<boolean>
  disconnect: () => Promise<void>
  setCameraEnabled: (enabled: boolean, deviceId?: string) => Promise<boolean>
  setMicEnabled: (enabled: boolean, deviceId?: string) => Promise<boolean>
  setScreenShareEnabled: (enabled: boolean) => Promise<boolean>
  publishChatPacket: (payload: Uint8Array) => Promise<boolean>
  getConnectionStatus: () => LiveKitConnectionStatus
  getRemoteParticipants: () => readonly RemoteMediaParticipant[]
  getLocalMediaState: () => LocalMediaState
  dispose: () => Promise<void>
}

export const EMPTY_LOCAL_MEDIA_STATE: LocalMediaState = {
  cameraTrack: null,
  screenTrack: null,
  cameraEnabled: false,
  micEnabled: false,
  screenEnabled: false,
}

export function extractLocalMediaState(
  localParticipant: LiveKitRoomAdapter["localParticipant"] | null | undefined
): LocalMediaState {
  if (!localParticipant) return EMPTY_LOCAL_MEDIA_STATE
  let cameraTrack: LocalTrack | null = null
  let screenTrack: LocalTrack | null = null
  let cameraEnabled = Boolean(localParticipant.isCameraEnabled)
  let micEnabled = Boolean(localParticipant.isMicrophoneEnabled)
  let screenEnabled = Boolean(localParticipant.isScreenShareEnabled)

  const pubs = localParticipant.trackPublications
  if (pubs) {
    for (const pub of pubs.values()) {
      if (pub.source === Track.Source.Camera) {
        cameraEnabled = !pub.isMuted && Boolean(pub.track)
        if (!pub.isMuted && pub.track) {
          cameraTrack = pub.track
        }
      } else if (pub.source === Track.Source.Microphone) {
        micEnabled = !pub.isMuted && Boolean(pub.track)
      } else if (pub.source === Track.Source.ScreenShare) {
        screenEnabled = !pub.isMuted && Boolean(pub.track)
        if (!pub.isMuted && pub.track) {
          screenTrack = pub.track
        }
      }
    }
  }

  return {
    cameraTrack,
    screenTrack,
    cameraEnabled,
    micEnabled,
    screenEnabled,
  }
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1"])

/**
 * Validasi URL LiveKit sebelum melakukan koneksi WebRTC:
 * - Produksi wajib wss://
 * - ws:// hanya diizinkan pada host loopback lokal untuk pengembangan.
 */
export function isSafeLiveKitUrl(url: string): boolean {
  const trimmed = url.trim()
  if (!trimmed) return false
  try {
    const parsed = new URL(trimmed)
    if (parsed.username || parsed.password) return false
    if (parsed.protocol === "wss:") return Boolean(parsed.hostname)
    if (parsed.protocol === "ws:") {
      return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())
    }
    return false
  } catch {
    return false
  }
}

export function extractRemoteMediaParticipants(
  remoteParticipants: Map<string, RemoteParticipant>
): RemoteMediaParticipant[] {
  const result: RemoteMediaParticipant[] = []
  for (const participant of remoteParticipants.values()) {
    let cameraTrack: RemoteTrack | null = null
    let audioTrack: RemoteTrack | null = null
    let screenTrack: RemoteTrack | null = null
    let cameraMuted = true
    let micMuted = true

    for (const pub of participant.trackPublications.values()) {
      const publication = pub as RemoteTrackPublication
      if (publication.source === Track.Source.Camera) {
        cameraMuted = publication.isMuted
        if (publication.isSubscribed && publication.track) {
          cameraTrack = publication.track
        }
      } else if (publication.source === Track.Source.Microphone) {
        micMuted = publication.isMuted
        if (publication.isSubscribed && publication.track) {
          audioTrack = publication.track
        }
      } else if (publication.source === Track.Source.ScreenShare) {
        if (publication.isSubscribed && publication.track) {
          screenTrack = publication.track
        }
      }
    }

    result.push({
      identity: participant.identity,
      name: participant.name || participant.identity,
      cameraTrack,
      audioTrack,
      screenTrack,
      cameraMuted,
      micMuted,
    })
  }
  return result
}

function createDefaultLiveKitRoom(): LiveKitRoomAdapter {
  const room = new Room({
    adaptiveStream: true,
    dynacast: true,
  })
  return room as unknown as LiveKitRoomAdapter
}

export function createLiveKitRoomController(
  callbacks: LiveKitRoomControllerCallbacks,
  options?: {
    createRoom?: () => LiveKitRoomAdapter
  }
): LiveKitRoomController {
  const createRoom = options?.createRoom ?? createDefaultLiveKitRoom
  let room: LiveKitRoomAdapter | null = null
  let status: LiveKitConnectionStatus = "disconnected"
  let connectSeq = 0
  let disposed = false
  let boundListeners: Array<[RoomEvent, (...args: unknown[]) => void]> = []

  function setStatus(next: LiveKitConnectionStatus, errorMessage?: string): void {
    status = next
    callbacks.onConnectionStatusChange?.(next, errorMessage)
  }

  function emitRemoteParticipants(): void {
    if (!room) {
      callbacks.onRemoteParticipantsChange?.([])
      return
    }
    callbacks.onRemoteParticipantsChange?.(
      extractRemoteMediaParticipants(room.remoteParticipants)
    )
  }

  function emitLocalMedia(): void {
    if (!room) {
      callbacks.onLocalMediaChange?.(EMPTY_LOCAL_MEDIA_STATE)
      return
    }
    callbacks.onLocalMediaChange?.(extractLocalMediaState(room.localParticipant))
  }

  function detachListeners(target: LiveKitRoomAdapter): void {
    for (const [event, listener] of boundListeners) {
      target.off(event, listener)
    }
    boundListeners = []
  }

  function bindRoomListeners(target: LiveKitRoomAdapter): void {
    const onParticipantsChanged = () => {
      if (room !== target) return
      emitRemoteParticipants()
      emitLocalMedia()
    }

    const onReconnecting = () => {
      if (room !== target) return
      setStatus("reconnecting")
    }

    const onReconnected = () => {
      if (room !== target) return
      setStatus("connected")
      emitRemoteParticipants()
      emitLocalMedia()
      callbacks.onReconnected?.()
    }

    const onDisconnected = () => {
      if (room !== target) return
      detachListeners(target)
      room = null
      setStatus("disconnected")
      callbacks.onRemoteParticipantsChange?.([])
      callbacks.onLocalMediaChange?.(EMPTY_LOCAL_MEDIA_STATE)
      callbacks.onDisconnected?.()
    }

    const onDataReceived = (
      payloadArg: unknown,
      participantArg: unknown,
      _kindArg: unknown,
      topicArg: unknown
    ) => {
      if (room !== target) return
      if (!(payloadArg instanceof Uint8Array)) return
      const participant = participantArg as RemoteParticipant | undefined
      const topic = typeof topicArg === "string" ? topicArg : undefined
      callbacks.onDataReceived?.({
        payload: payloadArg,
        participantIdentity: participant?.identity ?? null,
        topic,
      })
    }

    const entries: Array<[RoomEvent, (...args: unknown[]) => void]> = [
      [RoomEvent.ParticipantConnected, onParticipantsChanged],
      [RoomEvent.ParticipantDisconnected, onParticipantsChanged],
      [RoomEvent.TrackSubscribed, onParticipantsChanged],
      [RoomEvent.TrackUnsubscribed, onParticipantsChanged],
      [RoomEvent.LocalTrackPublished, onParticipantsChanged],
      [RoomEvent.LocalTrackUnpublished, onParticipantsChanged],
      [RoomEvent.TrackMuted, onParticipantsChanged],
      [RoomEvent.TrackUnmuted, onParticipantsChanged],
      [RoomEvent.Reconnecting, onReconnecting],
      [RoomEvent.Reconnected, onReconnected],
      [RoomEvent.Disconnected, onDisconnected],
      [RoomEvent.DataReceived, onDataReceived],
    ]

    for (const [event, listener] of entries) {
      target.on(event, listener)
    }
    boundListeners = entries
  }

  async function disconnectCurrentRoom(): Promise<void> {
    const current = room
    room = null
    if (!current) return
    detachListeners(current)
    try {
      await current.disconnect(true)
    } catch {
      // Ignore cleanup errors during disconnect
    }
    callbacks.onRemoteParticipantsChange?.([])
    callbacks.onLocalMediaChange?.(EMPTY_LOCAL_MEDIA_STATE)
  }

  async function connect(params: {
    url: string
    token: string
  }): Promise<boolean> {
    if (disposed) return false
    const cleanUrl = params.url.trim()
    const cleanToken = params.token.trim()
    if (!isSafeLiveKitUrl(cleanUrl) || !cleanToken) {
      setStatus("error", "URL LiveKit atau token bergabung tidak valid.")
      return false
    }

    const mySeq = ++connectSeq
    if (room) {
      await disconnectCurrentRoom()
      if (disposed || mySeq !== connectSeq) {
        return false
      }
    }

    const nextRoom = createRoom()
    room = nextRoom
    bindRoomListeners(nextRoom)
    setStatus("connecting")

    try {
      await nextRoom.connect(cleanUrl, cleanToken)
      if (disposed || mySeq !== connectSeq || room !== nextRoom) {
        detachListeners(nextRoom)
        await nextRoom.disconnect(true).catch(() => {})
        return false
      }
      setStatus("connected")
      emitRemoteParticipants()
      emitLocalMedia()
      return true
    } catch (error) {
      if (room === nextRoom) {
        detachListeners(nextRoom)
        room = null
        await nextRoom.disconnect(true).catch(() => {})
        const msg =
          error instanceof Error && error.message
            ? error.message
            : "Gagal terhubung ke server media LiveKit."
        setStatus("error", msg)
      }
      return false
    }
  }

  async function disconnect(): Promise<void> {
    connectSeq += 1
    await disconnectCurrentRoom()
    setStatus("disconnected")
  }

  async function setCameraEnabled(
    enabled: boolean,
    deviceId?: string
  ): Promise<boolean> {
    if (!room || status !== "connected") return false
    try {
      await room.localParticipant.setCameraEnabled(
        enabled,
        enabled && deviceId ? { deviceId } : undefined
      )
      emitLocalMedia()
      return true
    } catch {
      return false
    }
  }

  async function setMicEnabled(
    enabled: boolean,
    deviceId?: string
  ): Promise<boolean> {
    if (!room || status !== "connected") return false
    try {
      await room.localParticipant.setMicrophoneEnabled(
        enabled,
        enabled && deviceId ? { deviceId } : undefined
      )
      emitLocalMedia()
      return true
    } catch {
      return false
    }
  }

  async function setScreenShareEnabled(enabled: boolean): Promise<boolean> {
    if (!room || status !== "connected") return false
    try {
      await room.localParticipant.setScreenShareEnabled(enabled)
      emitLocalMedia()
      return true
    } catch {
      return false
    }
  }

  async function publishChatPacket(payload: Uint8Array): Promise<boolean> {
    if (!room || status !== "connected") return false
    if (payload.byteLength === 0 || payload.byteLength > 4096) return false
    try {
      await room.localParticipant.publishData(payload, {
        reliable: true,
        topic: "chat.message",
      })
      return true
    } catch {
      return false
    }
  }

  async function dispose(): Promise<void> {
    disposed = true
    connectSeq += 1
    await disconnectCurrentRoom()
    status = "disconnected"
  }

  return {
    connect,
    disconnect,
    setCameraEnabled,
    setMicEnabled,
    setScreenShareEnabled,
    publishChatPacket,
    getConnectionStatus: () => status,
    getRemoteParticipants: () =>
      room ? extractRemoteMediaParticipants(room.remoteParticipants) : [],
    getLocalMediaState: () =>
      room ? extractLocalMediaState(room.localParticipant) : EMPTY_LOCAL_MEDIA_STATE,
    dispose,
  }
}
