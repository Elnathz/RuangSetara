import type { LiveRole } from "./contracts"
import type {
  LocalMediaState,
  RemoteMediaParticipant,
} from "./livekit-room-controller"
import type {
  ServerHandRaiseEntry,
  ServerSnapshotParticipant,
} from "./meetings-api"

export type LiveMediaStageMode =
  | "screen_share"
  | "participant_grid"
  | "solo_camera"
  | "empty_slide"

export interface LiveStageParticipantTile {
  key: string
  identity: string
  displayName: string
  role: LiveRole
  isSelf: boolean
  isActiveSpeaker: boolean
  handRaised: boolean
  micMuted: boolean
  cameraTrack: RemoteMediaParticipant["cameraTrack"] | LocalMediaState["cameraTrack"]
  useFallbackLocalCamera: boolean
}

export interface LiveMediaStageLayout {
  mode: LiveMediaStageMode
  humanRemotes: RemoteMediaParticipant[]
  screenOwnerLabel: string | null
  screenTrack: RemoteMediaParticipant["screenTrack"] | LocalMediaState["screenTrack"]
  screenIsLocal: boolean
  useFallbackLocalScreen: boolean
  tiles: LiveStageParticipantTile[]
  showFilmstrip: boolean
}

export interface PaginatedStageTiles {
  pageIndex: number
  totalPages: number
  pageSize: number
  totalTiles: number
  rangeStart: number
  rangeEnd: number
  visibleTiles: LiveStageParticipantTile[]
  hasPrev: boolean
  hasNext: boolean
}

export function getStageGridPageSize(isCompactViewport: boolean): number {
  return isCompactViewport ? 4 : 6
}

export function clampStageGridPageIndex(
  requestedPageIndex: number,
  totalTiles: number,
  pageSize: number
): number {
  const safePageSize = Math.max(1, Math.floor(pageSize))
  const totalPages = Math.max(1, Math.ceil(Math.max(0, totalTiles) / safePageSize))
  const safeRequested = Number.isFinite(requestedPageIndex)
    ? Math.floor(requestedPageIndex)
    : 0
  return Math.max(0, Math.min(totalPages - 1, safeRequested))
}

export function paginateStageTiles(
  tiles: readonly LiveStageParticipantTile[],
  requestedPageIndex: number,
  pageSize: number
): PaginatedStageTiles {
  const safePageSize = Math.max(1, Math.floor(pageSize))
  const totalTiles = tiles.length
  const totalPages = Math.max(1, Math.ceil(totalTiles / safePageSize))
  const pageIndex = clampStageGridPageIndex(
    requestedPageIndex,
    totalTiles,
    safePageSize
  )
  const startIdx = pageIndex * safePageSize
  const visibleTiles = tiles.slice(startIdx, startIdx + safePageSize)

  return {
    pageIndex,
    totalPages,
    pageSize: safePageSize,
    totalTiles,
    rangeStart: totalTiles === 0 ? 0 : startIdx + 1,
    rangeEnd: startIdx + visibleTiles.length,
    visibleTiles,
    hasPrev: pageIndex > 0,
    hasNext: pageIndex < totalPages - 1,
  }
}

export function filterHumanRemoteParticipants(
  remoteParticipants: readonly RemoteMediaParticipant[],
  botIdentity: string | null
): RemoteMediaParticipant[] {
  const normalizedBot = botIdentity?.trim().toLowerCase() ?? ""
  return remoteParticipants.filter((p) => {
    const id = p.identity.trim().toLowerCase()
    if (!id) return false
    if (normalizedBot && id === normalizedBot) return false
    return !id.startsWith("rs-bot-")
  })
}

export function resolveLiveMediaStageLayout(params: {
  selfUserId: string | null
  displayName: string
  role: LiveRole
  selfMicEnabled: boolean
  selfHandRaised: boolean
  activeSpeakerId: string | null
  botIdentity: string | null
  roster: readonly ServerSnapshotParticipant[]
  raisedHands: readonly ServerHandRaiseEntry[]
  localMedia: Pick<
    LocalMediaState,
    "cameraEnabled" | "cameraTrack" | "screenTrack"
  >
  hasFallbackLocalCamera: boolean
  hasFallbackLocalScreen: boolean
  remoteParticipants: readonly RemoteMediaParticipant[]
}): LiveMediaStageLayout {
  const humanRemotes = filterHumanRemoteParticipants(
    params.remoteParticipants,
    params.botIdentity
  )

  const rosterById = new Map<string, ServerSnapshotParticipant>()
  for (const member of params.roster) {
    rosterById.set(member.id.toLowerCase(), member)
  }

  const raisedHandSet = new Set<string>()
  for (const entry of params.raisedHands) {
    if (entry.raised && entry.user_id) {
      raisedHandSet.add(entry.user_id.toLowerCase())
    }
  }

  const normalizedActiveSpeaker =
    params.activeSpeakerId?.trim().toLowerCase() ?? null
  const normalizedSelfId = params.selfUserId?.trim().toLowerCase() ?? null

  const resolveDisplayName = (identity: string, fallbackName: string) =>
    rosterById.get(identity.toLowerCase())?.display_name ?? fallbackName

  const remoteScreenOwner = humanRemotes.find((p) => Boolean(p.screenTrack))
  const hasLocalLiveKitScreen = Boolean(params.localMedia.screenTrack)
  const hasLocalFallbackScreen =
    !hasLocalLiveKitScreen && params.hasFallbackLocalScreen

  const hasLocalLiveKitCamera = Boolean(
    params.localMedia.cameraEnabled && params.localMedia.cameraTrack
  )
  const hasLocalFallbackCamera =
    !hasLocalLiveKitCamera && params.hasFallbackLocalCamera

  const remoteTiles: LiveStageParticipantTile[] = humanRemotes.map((remote) => {
    const idLower = remote.identity.toLowerCase()
    const rosterMember = rosterById.get(idLower)
    return {
      key: `remote-${remote.identity}`,
      identity: remote.identity,
      displayName: resolveDisplayName(remote.identity, remote.name),
      role: rosterMember?.role === "host" ? "host" : "participant",
      isSelf: false,
      isActiveSpeaker:
        Boolean(normalizedActiveSpeaker) && normalizedActiveSpeaker === idLower,
      handRaised: raisedHandSet.has(idLower),
      micMuted: remote.micMuted,
      cameraTrack: remote.cameraTrack,
      useFallbackLocalCamera: false,
    }
  })

  const selfTile: LiveStageParticipantTile = {
    key: "self-local",
    identity: params.selfUserId ?? "self",
    displayName: params.displayName,
    role: params.role,
    isSelf: true,
    isActiveSpeaker:
      Boolean(normalizedActiveSpeaker) &&
      Boolean(normalizedSelfId) &&
      normalizedActiveSpeaker === normalizedSelfId,
    handRaised: params.selfHandRaised,
    micMuted: !params.selfMicEnabled,
    cameraTrack: hasLocalLiveKitCamera ? params.localMedia.cameraTrack : null,
    useFallbackLocalCamera: hasLocalFallbackCamera,
  }

  // Sort tiles Google Meet style: active speaker first, then live cameras, then self/others
  const tiles = [...remoteTiles, selfTile].sort((a, b) => {
    if (a.isActiveSpeaker !== b.isActiveSpeaker) {
      return a.isActiveSpeaker ? -1 : 1
    }
    const aHasCam = Boolean(a.cameraTrack) || a.useFallbackLocalCamera
    const bHasCam = Boolean(b.cameraTrack) || b.useFallbackLocalCamera
    if (aHasCam !== bHasCam) {
      return aHasCam ? -1 : 1
    }
    if (a.isSelf !== b.isSelf) {
      return a.isSelf ? 1 : -1
    }
    return a.displayName.localeCompare(b.displayName, "id")
  })

  if (remoteScreenOwner && remoteScreenOwner.screenTrack) {
    return {
      mode: "screen_share",
      humanRemotes,
      screenOwnerLabel: `Layar dibagikan: ${resolveDisplayName(
        remoteScreenOwner.identity,
        remoteScreenOwner.name
      )}`,
      screenTrack: remoteScreenOwner.screenTrack,
      screenIsLocal: false,
      useFallbackLocalScreen: false,
      tiles,
      showFilmstrip:
        humanRemotes.length > 0 ||
        hasLocalLiveKitCamera ||
        hasLocalFallbackCamera,
    }
  }

  if (hasLocalLiveKitScreen && params.localMedia.screenTrack) {
    return {
      mode: "screen_share",
      humanRemotes,
      screenOwnerLabel: "Anda sedang berbagi layar",
      screenTrack: params.localMedia.screenTrack,
      screenIsLocal: true,
      useFallbackLocalScreen: false,
      tiles,
      showFilmstrip:
        humanRemotes.length > 0 ||
        hasLocalLiveKitCamera ||
        hasLocalFallbackCamera,
    }
  }

  if (hasLocalFallbackScreen) {
    return {
      mode: "screen_share",
      humanRemotes,
      screenOwnerLabel: "Anda sedang berbagi layar",
      screenTrack: null,
      screenIsLocal: true,
      useFallbackLocalScreen: true,
      tiles,
      showFilmstrip:
        humanRemotes.length > 0 ||
        hasLocalLiveKitCamera ||
        hasLocalFallbackCamera,
    }
  }

  if (humanRemotes.length > 0) {
    return {
      mode: "participant_grid",
      humanRemotes,
      screenOwnerLabel: null,
      screenTrack: null,
      screenIsLocal: false,
      useFallbackLocalScreen: false,
      tiles,
      showFilmstrip: false,
    }
  }

  if (hasLocalLiveKitCamera || hasLocalFallbackCamera) {
    return {
      mode: "solo_camera",
      humanRemotes,
      screenOwnerLabel: null,
      screenTrack: null,
      screenIsLocal: false,
      useFallbackLocalScreen: false,
      tiles: [selfTile],
      showFilmstrip: false,
    }
  }

  return {
    mode: "empty_slide",
    humanRemotes,
    screenOwnerLabel: null,
    screenTrack: null,
    screenIsLocal: false,
    useFallbackLocalScreen: false,
    tiles: [selfTile],
    showFilmstrip: false,
  }
}
