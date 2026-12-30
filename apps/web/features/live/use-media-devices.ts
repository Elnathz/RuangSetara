"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import {
  createMediaLifecycleGuard,
  stopAllTracks,
} from "./media-lifecycle-guard"

export type MediaPermissionState =
  | "idle"
  | "requesting"
  | "ready"
  | "denied"
  | "not_found"
  | "unsupported"
  | "error"

export interface MediaDeviceOption {
  deviceId: string
  label: string
}

export interface PrejoinMediaSelection {
  cameraEnabled: boolean
  micEnabled: boolean
  videoDeviceId: string
  audioDeviceId: string
}

const PREJOIN_STORAGE_KEY = "ruangsetara.s1_19.prejoin_media.v1"

export function savePrejoinSelection(selection: PrejoinMediaSelection): boolean {
  if (typeof window === "undefined") return false
  try {
    window.sessionStorage.setItem(PREJOIN_STORAGE_KEY, JSON.stringify(selection))
    return true
  } catch {
    return false
  }
}

export function loadPrejoinSelection(): PrejoinMediaSelection | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.sessionStorage.getItem(PREJOIN_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PrejoinMediaSelection>
    return {
      cameraEnabled: Boolean(parsed.cameraEnabled),
      micEnabled: Boolean(parsed.micEnabled),
      videoDeviceId: typeof parsed.videoDeviceId === "string" ? parsed.videoDeviceId : "",
      audioDeviceId: typeof parsed.audioDeviceId === "string" ? parsed.audioDeviceId : "",
    }
  } catch {
    return null
  }
}

function stopStream(stream: MediaStream | null) {
  stopAllTracks(stream)
}

function mapMediaError(error: unknown): { state: MediaPermissionState; message: string } {
  const name = error instanceof Error ? error.name : ""
  if (name === "NotAllowedError" || name === "PermissionDeniedError") {
    return {
      state: "denied",
      message:
        "Izin kamera atau mikrofon ditolak oleh browser. Anda tetap dapat bergabung untuk membaca subtitle, melihat avatar BISINDO, menggunakan chat, dan mengirim Minta Ulang.",
    }
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return {
      state: "not_found",
      message:
        "Kamera atau mikrofon tidak ditemukan pada perangkat ini. Anda tetap dapat mengikuti sesi tanpa menyalakan perangkat.",
    }
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return {
      state: "error",
      message:
        "Kamera atau mikrofon sedang digunakan aplikasi lain. Tutup aplikasi tersebut atau lanjutkan sesi tanpa perangkat.",
    }
  }
  return {
    state: "error",
    message:
      "Perangkat media belum dapat diakses saat ini. Anda tetap dapat masuk ke pertemuan tanpa kamera atau mikrofon.",
  }
}

export function useMediaDevices(initialSelection?: Partial<PrejoinMediaSelection>) {
  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null)
  const [screenStream, setScreenStream] = useState<MediaStream | null>(null)
  const [cameraEnabled, setCameraEnabled] = useState(
    Boolean(initialSelection?.cameraEnabled)
  )
  const [micEnabled, setMicEnabled] = useState(Boolean(initialSelection?.micEnabled))
  const [cameras, setCameras] = useState<MediaDeviceOption[]>([])
  const [mics, setMics] = useState<MediaDeviceOption[]>([])
  const [selectedCameraId, setSelectedCameraId] = useState(
    initialSelection?.videoDeviceId ?? ""
  )
  const [selectedMicId, setSelectedMicId] = useState(
    initialSelection?.audioDeviceId ?? ""
  )
  const [permissionState, setPermissionState] = useState<MediaPermissionState>("idle")
  const [permissionMessage, setPermissionMessage] = useState<string | null>(null)
  const [screenError, setScreenError] = useState<string | null>(null)

  const cameraStreamRef = useRef<MediaStream | null>(null)
  const screenStreamRef = useRef<MediaStream | null>(null)
  const lifecycleGuardRef = useRef(createMediaLifecycleGuard())

  const refreshDevices = useCallback(async () => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.enumerateDevices
    ) {
      return
    }
    try {
      const devices = await navigator.mediaDevices.enumerateDevices()
      const videoInputs = devices
        .filter((d) => d.kind === "videoinput")
        .map((d, index) => ({
          deviceId: d.deviceId,
          label: d.label || `Kamera ${index + 1}`,
        }))
      const audioInputs = devices
        .filter((d) => d.kind === "audioinput")
        .map((d, index) => ({
          deviceId: d.deviceId,
          label: d.label || `Mikrofon ${index + 1}`,
        }))
      setCameras(videoInputs)
      setMics(audioInputs)
      setSelectedCameraId((current) =>
        current && videoInputs.some((d) => d.deviceId === current)
          ? current
          : videoInputs[0]?.deviceId ?? ""
      )
      setSelectedMicId((current) =>
        current && audioInputs.some((d) => d.deviceId === current)
          ? current
          : audioInputs[0]?.deviceId ?? ""
      )
    } catch {
      // Ignore enumerate failure when permissions are blocked
    }
  }, [])

  const applyMediaRequest = useCallback(
    async (opts: {
      wantCamera: boolean
      wantMic: boolean
      videoDeviceId?: string
      audioDeviceId?: string
    }) => {
      if (lifecycleGuardRef.current.isLockedOrDisposed()) {
        stopStream(cameraStreamRef.current)
        cameraStreamRef.current = null
        setCameraStream(null)
        setCameraEnabled(false)
        setMicEnabled(false)
        return false
      }

      if (
        typeof navigator === "undefined" ||
        !navigator.mediaDevices ||
        !navigator.mediaDevices.getUserMedia
      ) {
        lifecycleGuardRef.current.invalidateCamera()
        stopStream(cameraStreamRef.current)
        cameraStreamRef.current = null
        setCameraStream(null)
        setCameraEnabled(false)
        setMicEnabled(false)
        setPermissionState("unsupported")
        setPermissionMessage(
          "Browser ini tidak mendukung akses kamera atau mikrofon melalui WebRTC. Anda tetap dapat mengikuti sesi lewat teks, avatar, dan chat."
        )
        return false
      }

      if (!opts.wantCamera && !opts.wantMic) {
        lifecycleGuardRef.current.invalidateCamera()
        stopStream(cameraStreamRef.current)
        cameraStreamRef.current = null
        setCameraStream(null)
        setCameraEnabled(false)
        setMicEnabled(false)
        return true
      }

      const token = lifecycleGuardRef.current.beginCameraRequest()
      if (!token) {
        return false
      }

      setPermissionState("requesting")
      setPermissionMessage(null)

      stopStream(cameraStreamRef.current)
      cameraStreamRef.current = null

      try {
        const videoConstraint: boolean | MediaTrackConstraints = opts.wantCamera
          ? opts.videoDeviceId
            ? { deviceId: { exact: opts.videoDeviceId } }
            : true
          : false
        const audioConstraint: boolean | MediaTrackConstraints = opts.wantMic
          ? opts.audioDeviceId
            ? { deviceId: { exact: opts.audioDeviceId } }
            : true
          : false

        const stream = await navigator.mediaDevices.getUserMedia({
          video: videoConstraint,
          audio: audioConstraint,
        })

        const committed = lifecycleGuardRef.current.commitCameraStream(
          token,
          stream
        )
        if (!committed.accepted) {
          return false
        }

        cameraStreamRef.current = committed.stream
        setCameraStream(committed.stream)
        setCameraEnabled(
          opts.wantCamera && committed.stream.getVideoTracks().length > 0
        )
        setMicEnabled(
          opts.wantMic && committed.stream.getAudioTracks().length > 0
        )
        setPermissionState("ready")
        setPermissionMessage(null)
        await refreshDevices()
        return true
      } catch (error) {
        if (!lifecycleGuardRef.current.isCameraTokenCurrent(token)) {
          return false
        }
        const mapped = mapMediaError(error)
        setCameraStream(null)
        setCameraEnabled(false)
        setMicEnabled(false)
        setPermissionState(mapped.state)
        setPermissionMessage(mapped.message)
        await refreshDevices()
        return false
      }
    },
    [refreshDevices]
  )

  const toggleCamera = useCallback(async () => {
    const nextCamera = !cameraEnabled
    await applyMediaRequest({
      wantCamera: nextCamera,
      wantMic: micEnabled,
      videoDeviceId: selectedCameraId || undefined,
      audioDeviceId: selectedMicId || undefined,
    })
  }, [applyMediaRequest, cameraEnabled, micEnabled, selectedCameraId, selectedMicId])

  const toggleMic = useCallback(async () => {
    const nextMic = !micEnabled
    await applyMediaRequest({
      wantCamera: cameraEnabled,
      wantMic: nextMic,
      videoDeviceId: selectedCameraId || undefined,
      audioDeviceId: selectedMicId || undefined,
    })
  }, [applyMediaRequest, cameraEnabled, micEnabled, selectedCameraId, selectedMicId])

  const changeCamera = useCallback(
    async (deviceId: string) => {
      setSelectedCameraId(deviceId)
      if (cameraEnabled) {
        await applyMediaRequest({
          wantCamera: true,
          wantMic: micEnabled,
          videoDeviceId: deviceId || undefined,
          audioDeviceId: selectedMicId || undefined,
        })
      }
    },
    [applyMediaRequest, cameraEnabled, micEnabled, selectedMicId]
  )

  const changeMic = useCallback(
    async (deviceId: string) => {
      setSelectedMicId(deviceId)
      if (micEnabled) {
        await applyMediaRequest({
          wantCamera: cameraEnabled,
          wantMic: true,
          videoDeviceId: selectedCameraId || undefined,
          audioDeviceId: deviceId || undefined,
        })
      }
    },
    [applyMediaRequest, cameraEnabled, micEnabled, selectedCameraId]
  )

  const stopScreenShare = useCallback(() => {
    lifecycleGuardRef.current.invalidateScreen()
    stopStream(screenStreamRef.current)
    screenStreamRef.current = null
    setScreenStream(null)
  }, [])

  const toggleScreenShare = useCallback(async () => {
    setScreenError(null)
    if (screenStreamRef.current) {
      stopScreenShare()
      return
    }
    if (lifecycleGuardRef.current.isLockedOrDisposed()) {
      return
    }
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.getDisplayMedia
    ) {
      setScreenError("Browser ini belum mendukung fitur berbagi layar.")
      return
    }
    const token = lifecycleGuardRef.current.beginScreenRequest()
    if (!token) {
      return
    }
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: false,
      })
      const committed = lifecycleGuardRef.current.commitScreenStream(
        token,
        stream
      )
      if (!committed.accepted) {
        return
      }
      const [videoTrack] = committed.stream.getVideoTracks()
      if (videoTrack) {
        videoTrack.addEventListener("ended", () => {
          if (screenStreamRef.current === committed.stream) {
            screenStreamRef.current = null
            setScreenStream(null)
          }
        })
      }
      screenStreamRef.current = committed.stream
      setScreenStream(committed.stream)
    } catch (error) {
      if (!lifecycleGuardRef.current.isScreenTokenCurrent(token)) {
        return
      }
      const name = error instanceof Error ? error.name : ""
      if (name === "NotAllowedError" || name === "AbortError") {
        setScreenError("Berbagi layar dibatalkan atau izin tidak diberikan.")
      } else {
        setScreenError("Gagal memulai berbagi layar. Periksa izin sistem perangkat Anda.")
      }
    }
  }, [stopScreenShare])

  const stopAllMedia = useCallback(
    (options?: { lock?: boolean }) => {
      lifecycleGuardRef.current.invalidateAll(options)
      stopStream(cameraStreamRef.current)
      cameraStreamRef.current = null
      setCameraStream(null)
      setCameraEnabled(false)
      setMicEnabled(false)
      stopScreenShare()
    },
    [stopScreenShare]
  )

  useEffect(() => {
    if (
      typeof navigator === "undefined" ||
      !navigator.mediaDevices ||
      !navigator.mediaDevices.enumerateDevices
    ) {
      return
    }
    let active = true
    const loadDevices = async () => {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices()
        if (!active) return
        const videoInputs = devices
          .filter((d) => d.kind === "videoinput")
          .map((d, index) => ({
            deviceId: d.deviceId,
            label: d.label || `Kamera ${index + 1}`,
          }))
        const audioInputs = devices
          .filter((d) => d.kind === "audioinput")
          .map((d, index) => ({
            deviceId: d.deviceId,
            label: d.label || `Mikrofon ${index + 1}`,
          }))
        setCameras(videoInputs)
        setMics(audioInputs)
        setSelectedCameraId((current) =>
          current && videoInputs.some((d) => d.deviceId === current)
            ? current
            : videoInputs[0]?.deviceId ?? ""
        )
        setSelectedMicId((current) =>
          current && audioInputs.some((d) => d.deviceId === current)
            ? current
            : audioInputs[0]?.deviceId ?? ""
        )
      } catch {
        // Ignore enumerate failure when permissions are blocked
      }
    }
    void loadDevices()
    if (!navigator.mediaDevices.addEventListener) {
      return () => {
        active = false
      }
    }
    const handleDeviceChange = () => {
      void loadDevices()
    }
    navigator.mediaDevices.addEventListener("devicechange", handleDeviceChange)
    return () => {
      active = false
      navigator.mediaDevices.removeEventListener("devicechange", handleDeviceChange)
    }
  }, [])

  useEffect(() => {
    const guard = lifecycleGuardRef.current
    guard.activate()
    return () => {
      guard.dispose()
      stopStream(cameraStreamRef.current)
      stopStream(screenStreamRef.current)
      cameraStreamRef.current = null
      screenStreamRef.current = null
    }
  }, [])

  return {
    cameraStream,
    screenStream,
    cameraEnabled,
    micEnabled,
    cameras,
    mics,
    selectedCameraId,
    selectedMicId,
    permissionState,
    permissionMessage,
    screenError,
    setScreenError,
    applyMediaRequest,
    toggleCamera,
    toggleMic,
    changeCamera,
    changeMic,
    toggleScreenShare,
    stopScreenShare,
    stopAllMedia,
  }
}
