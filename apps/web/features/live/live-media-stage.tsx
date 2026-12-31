"use client"

import { useEffect, useRef } from "react"
import type { LocalTrack, RemoteTrack } from "livekit-client"
import { HandRaiseIcon, MicOffIcon, ScreenShareIcon } from "@/components/ui"
import type { LearningContextId, LiveRole } from "./contracts"
import {
  resolveLiveMediaStageLayout,
  type LiveStageParticipantTile,
} from "./live-media-stage-layout"
import type {
  LiveKitConnectionStatus,
  LocalMediaState,
  RemoteMediaParticipant,
} from "./livekit-room-controller"
import type {
  ServerHandRaiseEntry,
  ServerSnapshotParticipant,
} from "./meetings-api"

type AttachableTrack = LocalTrack | RemoteTrack

function LiveTrackVideo({
  track,
  muted = false,
  mirrored = false,
  fit = "cover",
  className = "",
}: {
  track: AttachableTrack
  muted?: boolean
  mirrored?: boolean
  fit?: "cover" | "contain"
  className?: string
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    const el = videoRef.current
    if (!el) return
    track.attach(el)
    return () => {
      track.detach(el)
    }
  }, [track])

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted={muted}
      className={[
        "h-full w-full",
        fit === "contain" ? "bg-black object-contain" : "object-cover",
        mirrored ? "scale-x-[-1]" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    />
  )
}

function FallbackMediaStreamVideo({
  stream,
  mirrored = false,
  fit = "cover",
  className = "",
}: {
  stream: MediaStream
  mirrored?: boolean
  fit?: "cover" | "contain"
  className?: string
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.srcObject = stream
    }
  }, [stream])

  return (
    <video
      ref={videoRef}
      autoPlay
      playsInline
      muted
      className={[
        "h-full w-full",
        fit === "contain" ? "bg-black object-contain" : "object-cover",
        mirrored ? "scale-x-[-1]" : "",
        className,
      ]
        .filter(Boolean)
        .join(" ")}
    />
  )
}

function LiveTrackAudio({ track }: { track: RemoteTrack }) {
  const audioRef = useRef<HTMLAudioElement | null>(null)

  useEffect(() => {
    const el = audioRef.current
    if (!el) return
    track.attach(el)
    return () => {
      track.detach(el)
    }
  }, [track])

  return <audio ref={audioRef} autoPlay playsInline className="sr-only" />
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

function ParticipantTileCard({
  tile,
  fallbackLocalCameraStream,
  compact = false,
}: {
  tile: LiveStageParticipantTile
  fallbackLocalCameraStream: MediaStream | null
  compact?: boolean
}) {
  const hasVideo =
    Boolean(tile.cameraTrack) ||
    (tile.useFallbackLocalCamera && Boolean(fallbackLocalCameraStream))

  return (
    <div
      data-testid={tile.isSelf ? "live-tile-self" : `live-tile-${tile.identity}`}
      className={[
        "relative flex items-center justify-center overflow-hidden bg-[#241e30]",
        compact
          ? "h-[84px] w-[140px] shrink-0 rounded-[12px] sm:h-[94px] sm:w-[158px]"
          : "min-h-[150px] rounded-[16px]",
        tile.isActiveSpeaker
          ? "ring-2 ring-[#fdfb95]"
          : "border border-[#332b42]",
      ].join(" ")}
    >
      {tile.cameraTrack ? (
        <LiveTrackVideo
          track={tile.cameraTrack}
          muted={tile.isSelf}
          mirrored={tile.isSelf}
          className="absolute inset-0"
        />
      ) : tile.useFallbackLocalCamera && fallbackLocalCameraStream ? (
        <FallbackMediaStreamVideo
          stream={fallbackLocalCameraStream}
          mirrored
          className="absolute inset-0"
        />
      ) : (
        <div className="flex flex-col items-center justify-center gap-1.5 px-3 text-center">
          <span
            aria-hidden="true"
            className={[
              "flex items-center justify-center rounded-full font-bold",
              compact
                ? "h-9 w-9 text-[12px]"
                : "h-14 w-14 text-[18px] sm:h-16 sm:w-16 sm:text-[20px]",
              tile.isSelf || tile.role === "host"
                ? "bg-[#9312aa] text-white"
                : "bg-[#3c2d54] text-[#f8dcff]",
            ].join(" ")}
          >
            {getInitials(tile.displayName)}
          </span>
          {!compact ? (
            <span className="text-[11px] font-medium text-[#b8b0c4]">
              Kamera mati
            </span>
          ) : null}
        </div>
      )}

      {/* Top-right badges: active speaker / raised hand */}
      {tile.isActiveSpeaker || tile.handRaised ? (
        <div className="absolute right-2 top-2 z-10 flex items-center gap-1">
          {tile.isActiveSpeaker ? (
            <span className="rounded-full bg-[#fdfb95] px-2 py-0.5 text-[10px] font-bold text-[#1e1e24]">
              Pembicara
            </span>
          ) : null}
          {tile.handRaised ? (
            <span
              aria-label={`${tile.displayName} mengangkat tangan`}
              className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#fdfb95] text-[#1e1e24]"
            >
              <HandRaiseIcon className="h-3.5 w-3.5" />
            </span>
          ) : null}
        </div>
      ) : null}

      {/* Bottom-left Google Meet participant pill */}
      <div
        className={[
          "absolute bottom-2 left-2 z-10 inline-flex max-w-[calc(100%-16px)] items-center gap-1.5 rounded-full bg-[#1b1822]/85 px-2.5 py-1 text-white backdrop-blur-sm",
          compact ? "text-[10px]" : "text-[11px]",
          hasVideo ? "" : "border border-[#383047]",
        ].join(" ")}
      >
        {tile.micMuted ? (
          <MicOffIcon
            aria-label="Mikrofon mati"
            className="h-3 w-3 shrink-0 text-[#fca5a5]"
          />
        ) : (
          <span
            aria-hidden="true"
            className="h-2 w-2 shrink-0 rounded-full bg-[#4ade80]"
          />
        )}
        <span className="truncate font-semibold">
          {tile.isSelf ? `${tile.displayName} (Anda)` : tile.displayName}
        </span>
      </div>
    </div>
  )
}

export interface LiveMediaStageProps {
  isServerMeeting: boolean
  livekitStatus: LiveKitConnectionStatus
  meetingTitle: string
  contextId: LearningContextId
  contextLabel: string
  contextShortLabel: string
  contextHint: string
  role: LiveRole
  selfUserId: string | null
  displayName: string
  selfMicEnabled: boolean
  selfHandRaised: boolean
  activeSpeakerId: string | null
  botIdentity: string | null
  roster: readonly ServerSnapshotParticipant[]
  raisedHands: readonly ServerHandRaiseEntry[]
  localMedia: LocalMediaState
  fallbackLocalCameraStream: MediaStream | null
  fallbackLocalScreenStream: MediaStream | null
  remoteParticipants: readonly RemoteMediaParticipant[]
  previewCaptionHint: string | null
}

function getParticipantGridColsClass(tileCount: number): string {
  if (tileCount <= 1) return "grid-cols-1"
  if (tileCount === 2) return "grid-cols-1 sm:grid-cols-2"
  if (tileCount <= 4) return "grid-cols-2"
  if (tileCount <= 6) return "grid-cols-2 sm:grid-cols-3"
  return "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4"
}

export function LiveMediaStage({
  isServerMeeting,
  livekitStatus,
  meetingTitle,
  contextId,
  contextLabel,
  contextShortLabel,
  contextHint,
  role,
  selfUserId,
  displayName,
  selfMicEnabled,
  selfHandRaised,
  activeSpeakerId,
  botIdentity,
  roster,
  raisedHands,
  localMedia,
  fallbackLocalCameraStream,
  fallbackLocalScreenStream,
  remoteParticipants,
  previewCaptionHint,
}: LiveMediaStageProps) {
  const layout = resolveLiveMediaStageLayout({
    selfUserId,
    displayName,
    role,
    selfMicEnabled,
    selfHandRaised,
    activeSpeakerId,
    botIdentity,
    roster,
    raisedHands,
    localMedia,
    hasFallbackLocalCamera: Boolean(fallbackLocalCameraStream),
    hasFallbackLocalScreen: Boolean(fallbackLocalScreenStream),
    remoteParticipants,
  })

  return (
    <section
      aria-label="Area materi dan pembicara"
      data-stage-mode={layout.mode}
      className="relative flex aspect-video w-full flex-col overflow-hidden rounded-[20px] bg-[#14111a] shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)] lg:aspect-auto lg:min-h-0 lg:flex-1"
    >
      {/* Hidden audio tracks for all connected remote human participants */}
      {layout.humanRemotes.map((remote) =>
        remote.audioTrack ? (
          <LiveTrackAudio
            key={`aud-${remote.identity}`}
            track={remote.audioTrack}
          />
        ) : null
      )}

      {layout.mode === "screen_share" ? (
        <div className="flex h-full min-h-0 w-full flex-col">
          <div className="relative min-h-0 flex-1 overflow-hidden bg-black">
            {layout.screenTrack ? (
              <LiveTrackVideo
                track={layout.screenTrack}
                muted={layout.screenIsLocal}
                fit="contain"
                className="absolute inset-0"
              />
            ) : layout.useFallbackLocalScreen && fallbackLocalScreenStream ? (
              <FallbackMediaStreamVideo
                stream={fallbackLocalScreenStream}
                fit="contain"
                className="absolute inset-0"
              />
            ) : null}

            {layout.screenOwnerLabel ? (
              <div className="absolute left-3.5 top-3.5 z-10 inline-flex items-center gap-2 rounded-full bg-[#1b1822]/90 px-3 py-1.5 text-[12px] font-semibold text-white backdrop-blur-sm">
                <ScreenShareIcon className="h-3.5 w-3.5 text-[#f8dcff]" />
                <span>{layout.screenOwnerLabel}</span>
              </div>
            ) : null}
          </div>

          {layout.showFilmstrip ? (
            <div
              aria-label="Deretan kamera peserta"
              className="flex shrink-0 items-center gap-2 overflow-x-auto border-t border-[#2b2438] bg-[#181421] p-2"
            >
              {layout.tiles.map((tile) => (
                <ParticipantTileCard
                  key={tile.key}
                  tile={tile}
                  fallbackLocalCameraStream={fallbackLocalCameraStream}
                  compact
                />
              ))}
            </div>
          ) : null}
        </div>
      ) : layout.mode === "participant_grid" ? (
        <div
          aria-label="Grid peserta ruang pertemuan"
          className={[
            "grid h-full min-h-0 w-full auto-rows-fr gap-2.5 p-3",
            getParticipantGridColsClass(layout.tiles.length),
          ].join(" ")}
        >
          {layout.tiles.map((tile) => (
            <ParticipantTileCard
              key={tile.key}
              tile={tile}
              fallbackLocalCameraStream={fallbackLocalCameraStream}
            />
          ))}
        </div>
      ) : layout.mode === "solo_camera" ? (
        <div className="relative h-full w-full">
          {localMedia.cameraEnabled && localMedia.cameraTrack ? (
            <LiveTrackVideo
              track={localMedia.cameraTrack}
              muted
              mirrored
              className="absolute inset-0"
            />
          ) : fallbackLocalCameraStream ? (
            <FallbackMediaStreamVideo
              stream={fallbackLocalCameraStream}
              mirrored
              className="absolute inset-0"
            />
          ) : null}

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
              · {selfMicEnabled ? "Mikrofon aktif" : "Mikrofon mati"}
              {selfHandRaised ? " · Angkat tangan" : ""}
            </span>
          </div>
        </div>
      ) : (
        /* Clean context & room stage matching Figma 497:1032 when alone with no video/screen track active */
        <div className="flex h-full w-full flex-col justify-between bg-white px-6 pt-6 pb-5 text-[#1e1e24] sm:px-9 sm:pt-7 sm:pb-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-full bg-[#f7f7fa] px-3 py-1 text-[11px] font-semibold text-[#5c5c66]">
              {isServerMeeting
                ? livekitStatus === "connected"
                  ? "Ruang LiveKit aktif · Menunggu peserta atau kamera dinyalakan"
                  : livekitStatus === "connecting" ||
                      livekitStatus === "reconnecting"
                    ? "Menyambungkan ke server media LiveKit..."
                    : "Mode ruang server · Menunggu sambungan media LiveKit"
                : "Pratinjau area materi (belum berbagi layar)"}
            </span>
            <span className="rounded-full bg-[#f8dcff] px-3 py-1 text-[11px] font-bold text-[#6f0d82]">
              {contextLabel}
            </span>
          </div>

          <div className="my-auto space-y-[18px] py-3">
            <div className="space-y-2">
              <h2 className="font-display text-[24px] font-extrabold leading-[1.15] tracking-[-0.02em] text-[#1e1e24] sm:text-[34px]">
                {meetingTitle}
              </h2>
              <p className="max-w-2xl text-[14px] leading-relaxed text-[#5c5c66] sm:text-[16px]">
                {contextHint}
              </p>
            </div>

            {contextId === "ipa_wujud" ? (
              <div className="flex flex-wrap items-center gap-3 pt-0.5 sm:gap-4">
                <span className="rounded-[16px] bg-[#f8dcff] px-6 py-3.5 text-[16px] font-bold text-[#6f0d82] sm:px-7 sm:py-[18px] sm:text-[18px]">
                  Padat
                </span>
                <span
                  aria-hidden="true"
                  className="text-[20px] font-bold text-[#5c5c66] sm:text-[22px]"
                >
                  →
                </span>
                <span className="rounded-[16px] bg-[#fdfb95] px-6 py-3.5 text-[16px] font-bold text-[#4a4300] sm:px-7 sm:py-[18px] sm:text-[18px]">
                  Cair
                </span>
                <span
                  aria-hidden="true"
                  className="text-[20px] font-bold text-[#5c5c66] sm:text-[22px]"
                >
                  →
                </span>
                <span className="rounded-[16px] bg-[#dbeafe] px-6 py-3.5 text-[16px] font-bold text-[#1d4ed8] sm:px-7 sm:py-[18px] sm:text-[18px]">
                  Gas
                </span>
              </div>
            ) : null}

            {previewCaptionHint ? (
              <p className="text-[14px] font-semibold text-[#6f0d82] sm:text-[15px]">
                {previewCaptionHint}
              </p>
            ) : (
              <p className="text-[14px] font-semibold text-[#6f0d82] sm:text-[15px]">
                Konteks materi aktif: {contextShortLabel}. Nyalakan kamera,
                mikrofon, atau berbagi layar di bilah kontrol bawah.
              </p>
            )}
          </div>

          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="inline-flex w-fit items-center gap-3 rounded-full bg-[#1b1822] py-2 pl-3 pr-3.5 text-white">
              <span
                aria-hidden="true"
                className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#9312aa] text-[10px] font-bold text-white"
              >
                {getInitials(displayName)}
              </span>
              <span className="truncate text-[12px] font-semibold">
                {displayName} ·{" "}
                {role === "host" ? "Host / Pembicara" : "Peserta"}
                {selfMicEnabled ? " · Mikrofon aktif" : " · Mikrofon mati"}
              </span>
            </div>
            <span className="text-[11px] font-medium text-[#5c5c66]">
              Aktifkan kamera atau Bagikan layar di bilah bawah
            </span>
          </div>
        </div>
      )}
    </section>
  )
}
