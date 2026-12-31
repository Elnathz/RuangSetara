"use client"

import { useEffect, useRef } from "react"
import type { LocalTrack, RemoteTrack } from "livekit-client"
import { ScreenShareIcon } from "@/components/ui"
import type { LearningContextId, LiveRole } from "./contracts"
import type {
  LiveKitConnectionStatus,
  LocalMediaState,
  RemoteMediaParticipant,
} from "./livekit-room-controller"
import type { ServerSnapshotParticipant } from "./meetings-api"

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

export interface LiveMediaStageProps {
  isServerMeeting: boolean
  livekitStatus: LiveKitConnectionStatus
  meetingTitle: string
  contextId: LearningContextId
  contextLabel: string
  contextShortLabel: string
  contextHint: string
  role: LiveRole
  displayName: string
  selfMicEnabled: boolean
  selfHandRaised: boolean
  activeSpeakerId: string | null
  botIdentity: string | null
  roster: readonly ServerSnapshotParticipant[]
  localMedia: LocalMediaState
  fallbackLocalCameraStream: MediaStream | null
  fallbackLocalScreenStream: MediaStream | null
  remoteParticipants: readonly RemoteMediaParticipant[]
  previewCaptionHint: string | null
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
  displayName,
  selfMicEnabled,
  selfHandRaised,
  activeSpeakerId,
  botIdentity,
  roster,
  localMedia,
  fallbackLocalCameraStream,
  fallbackLocalScreenStream,
  remoteParticipants,
  previewCaptionHint,
}: LiveMediaStageProps) {
  const fallbackLocalVideoRef = useRef<HTMLVideoElement | null>(null)
  const fallbackScreenVideoRef = useRef<HTMLVideoElement | null>(null)

  useEffect(() => {
    if (fallbackLocalVideoRef.current) {
      fallbackLocalVideoRef.current.srcObject = fallbackLocalCameraStream
    }
  }, [fallbackLocalCameraStream])

  useEffect(() => {
    if (fallbackScreenVideoRef.current) {
      fallbackScreenVideoRef.current.srcObject = fallbackLocalScreenStream
    }
  }, [fallbackLocalScreenStream])

  const humanRemotes = remoteParticipants.filter((p) => {
    if (
      botIdentity &&
      p.identity.toLowerCase() === botIdentity.trim().toLowerCase()
    ) {
      return false
    }
    return !p.identity.toLowerCase().startsWith("rs-bot-")
  })

  const resolveDisplayName = (identity: string, fallbackName: string) => {
    const member = roster.find(
      (entry) => entry.id.toLowerCase() === identity.toLowerCase()
    )
    return member?.display_name ?? fallbackName
  }

  const remoteScreenOwner = humanRemotes.find((p) => Boolean(p.screenTrack))
  const hasLocalLiveKitScreen = Boolean(localMedia.screenTrack)
  const hasLocalFallbackScreen =
    !hasLocalLiveKitScreen && Boolean(fallbackLocalScreenStream)
  const hasLocalLiveKitCamera = Boolean(
    localMedia.cameraEnabled && localMedia.cameraTrack
  )
  const hasLocalFallbackCamera =
    !hasLocalLiveKitCamera && Boolean(fallbackLocalCameraStream)
  const remoteCameras = humanRemotes.filter((p) => Boolean(p.cameraTrack))

  const hasAnyLiveVideo = Boolean(
    remoteScreenOwner ||
      hasLocalLiveKitScreen ||
      hasLocalFallbackScreen ||
      remoteCameras.length > 0 ||
      hasLocalLiveKitCamera ||
      hasLocalFallbackCamera
  )

  return (
    <section
      aria-label="Area materi dan pembicara"
      className="relative flex aspect-video w-full flex-col overflow-hidden rounded-[20px] border border-[#2e283b] bg-[#14111a] lg:aspect-auto lg:min-h-0 lg:flex-1"
    >
      {/* Hidden audio tracks for all connected remote human participants */}
      {humanRemotes.map((remote) =>
        remote.audioTrack ? (
          <LiveTrackAudio key={`aud-${remote.identity}`} track={remote.audioTrack} />
        ) : null
      )}

      {remoteScreenOwner && remoteScreenOwner.screenTrack ? (
        <>
          <LiveTrackVideo
            track={remoteScreenOwner.screenTrack}
            fit="contain"
            className="absolute inset-0"
          />
          <div className="absolute left-3.5 top-3.5 z-10 inline-flex items-center gap-2 rounded-full bg-[#1b1822]/90 px-3 py-1.5 text-[12px] font-semibold text-white backdrop-blur-sm">
            <ScreenShareIcon className="h-3.5 w-3.5 text-[#f8dcff]" />
            <span>
              {resolveDisplayName(
                remoteScreenOwner.identity,
                remoteScreenOwner.name
              )}{" "}
              sedang berbagi layar
            </span>
          </div>
        </>
      ) : hasLocalLiveKitScreen && localMedia.screenTrack ? (
        <>
          <LiveTrackVideo
            track={localMedia.screenTrack}
            muted
            fit="contain"
            className="absolute inset-0"
          />
          <div className="absolute left-3.5 top-3.5 z-10 inline-flex items-center gap-2 rounded-full bg-[#1b1822]/90 px-3 py-1.5 text-[12px] font-semibold text-white backdrop-blur-sm">
            <ScreenShareIcon className="h-3.5 w-3.5 text-[#f8dcff]" />
            <span>Anda sedang berbagi layar</span>
          </div>
        </>
      ) : hasLocalFallbackScreen ? (
        <>
          <video
            ref={fallbackScreenVideoRef}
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
      ) : remoteCameras.length > 0 ? (
        <div
          className={[
            "grid h-full w-full gap-2 p-2.5",
            remoteCameras.length === 1
              ? "grid-cols-1"
              : remoteCameras.length <= 4
                ? "grid-cols-2"
                : "grid-cols-3",
          ].join(" ")}
        >
          {remoteCameras.map((remote) => {
            const label = resolveDisplayName(remote.identity, remote.name)
            const isSpeaking =
              Boolean(activeSpeakerId) &&
              activeSpeakerId?.toLowerCase() === remote.identity.toLowerCase()
            return (
              <div
                key={`cam-${remote.identity}`}
                className={[
                  "relative overflow-hidden rounded-[14px] bg-[#1e1928]",
                  isSpeaking ? "ring-2 ring-[#fdfb95]" : "border border-[#2f283e]",
                ].join(" ")}
              >
                {remote.cameraTrack ? (
                  <LiveTrackVideo track={remote.cameraTrack} />
                ) : null}
                <div className="absolute bottom-2.5 left-2.5 inline-flex max-w-[calc(100%-20px)] items-center gap-2 rounded-full bg-[#1b1822]/85 px-3 py-1 text-[11px] font-semibold text-white backdrop-blur-sm">
                  <span className="truncate">{label}</span>
                  {isSpeaking ? (
                    <span className="shrink-0 rounded-full bg-[#fdfb95] px-1.5 py-0.5 text-[9px] font-bold text-[#1e1e24]">
                      Pembicara
                    </span>
                  ) : null}
                </div>
              </div>
            )
          })}

          {hasLocalLiveKitCamera && localMedia.cameraTrack ? (
            <div className="absolute right-3.5 bottom-3.5 z-10 h-28 w-40 overflow-hidden rounded-[14px] border border-[#4a415d] bg-black shadow-lg sm:h-32 sm:w-48">
              <LiveTrackVideo track={localMedia.cameraTrack} muted mirrored />
              <span className="absolute bottom-1.5 left-2 rounded-full bg-[#1b1822]/85 px-2 py-0.5 text-[10px] font-semibold text-white">
                Anda
              </span>
            </div>
          ) : null}
        </div>
      ) : hasLocalLiveKitCamera && localMedia.cameraTrack ? (
        <LiveTrackVideo
          track={localMedia.cameraTrack}
          muted
          mirrored
          className="absolute inset-0"
        />
      ) : hasLocalFallbackCamera ? (
        <video
          ref={fallbackLocalVideoRef}
          autoPlay
          playsInline
          muted
          className="absolute inset-0 h-full w-full scale-x-[-1] object-cover"
        />
      ) : (
        /* Clean context & room stage when no video/screen track is currently active */
        <div className="flex h-full w-full flex-col justify-between bg-white p-5 text-[#1e1e24] sm:p-7">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="rounded-full bg-[#f4f1f8] px-3 py-1 text-[11px] font-semibold text-[#52525b]">
              {isServerMeeting
                ? livekitStatus === "connected"
                  ? "Ruang LiveKit aktif · Kamera & berbagi layar belum dinyalakan"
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

          <div className="my-auto space-y-4 py-3">
            <div className="space-y-1.5">
              <h2 className="font-display text-[22px] font-bold leading-[1.2] tracking-[-0.02em] text-[#1e1e24] sm:text-[30px]">
                {meetingTitle}
              </h2>
              <p className="max-w-xl text-[13px] leading-relaxed text-[#6b6b76] sm:text-[14px]">
                {contextHint}
              </p>
            </div>

            {contextId === "ipa_wujud" ? (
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

            {previewCaptionHint ? (
              <p className="text-[13px] font-semibold text-[#6f0d82]">
                {previewCaptionHint}
              </p>
            ) : (
              <p className="text-[13px] font-medium text-[#52525b]">
                Konteks materi aktif: {contextShortLabel}.{" "}
                {humanRemotes.length > 0
                  ? `${humanRemotes.length} peserta lain terhubung lewat audio LiveKit.`
                  : "Nyalakan kamera, mikrofon, atau berbagi layar di bilah kontrol bawah."}
              </p>
            )}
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
                {displayName} ·{" "}
                {role === "host" ? "Host" : "Peserta"}
                {selfMicEnabled ? " · Mikrofon aktif" : " · Mikrofon mati"}
              </span>
            </div>
            <span className="text-[11px] text-[#6b6b76]">
              Aktifkan kamera atau Bagikan layar di bilah bawah
            </span>
          </div>
        </div>
      )}

      {/* Floating Google Meet speaker pill on bottom-left when live video/screen is active */}
      {hasAnyLiveVideo ? (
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
      ) : null}
    </section>
  )
}
