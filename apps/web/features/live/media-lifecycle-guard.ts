/**
 * MEDIA LIFECYCLE GUARD (WBS S2-07 / PR #35)
 *
 * Modul murni tanpa ketergantungan DOM/React agar pembatalan permintaan
 * getUserMedia / getDisplayMedia saat stopAllMedia, eject, atau unmount
 * dapat diverifikasi secara deterministik di Node.
 */

export interface StoppableTrack {
  stop: () => void
}

export interface StoppableMediaStream {
  getTracks: () => readonly StoppableTrack[]
}

export interface MediaRequestToken {
  readonly kind: "camera" | "screen"
  readonly seq: number
}

export interface MediaLifecycleGuard {
  beginCameraRequest: () => MediaRequestToken | null
  isCameraTokenCurrent: (token: MediaRequestToken | null) => boolean
  commitCameraStream: <T extends StoppableMediaStream>(
    token: MediaRequestToken | null,
    stream: T
  ) => { accepted: true; stream: T } | { accepted: false }
  beginScreenRequest: () => MediaRequestToken | null
  isScreenTokenCurrent: (token: MediaRequestToken | null) => boolean
  commitScreenStream: <T extends StoppableMediaStream>(
    token: MediaRequestToken | null,
    stream: T
  ) => { accepted: true; stream: T } | { accepted: false }
  invalidateCamera: () => void
  invalidateScreen: () => void
  invalidateAll: (options?: { lock?: boolean }) => void
  activate: () => void
  dispose: () => void
  isLockedOrDisposed: () => boolean
}

export function stopAllTracks(stream: StoppableMediaStream | null | undefined): void {
  if (!stream) return
  for (const track of stream.getTracks()) {
    track.stop()
  }
}

export function createMediaLifecycleGuard(): MediaLifecycleGuard {
  let cameraSeq = 0
  let screenSeq = 0
  let locked = false
  let disposed = false

  function isCameraTokenCurrent(token: MediaRequestToken | null): boolean {
    if (!token || token.kind !== "camera") return false
    if (disposed || locked) return false
    return token.seq === cameraSeq
  }

  function isScreenTokenCurrent(token: MediaRequestToken | null): boolean {
    if (!token || token.kind !== "screen") return false
    if (disposed || locked) return false
    return token.seq === screenSeq
  }

  return {
    beginCameraRequest() {
      if (disposed || locked) return null
      cameraSeq += 1
      return { kind: "camera", seq: cameraSeq }
    },
    isCameraTokenCurrent,
    commitCameraStream(token, stream) {
      if (!isCameraTokenCurrent(token)) {
        stopAllTracks(stream)
        return { accepted: false }
      }
      return { accepted: true, stream }
    },
    beginScreenRequest() {
      if (disposed || locked) return null
      screenSeq += 1
      return { kind: "screen", seq: screenSeq }
    },
    isScreenTokenCurrent,
    commitScreenStream(token, stream) {
      if (!isScreenTokenCurrent(token)) {
        stopAllTracks(stream)
        return { accepted: false }
      }
      return { accepted: true, stream }
    },
    invalidateCamera() {
      cameraSeq += 1
    },
    invalidateScreen() {
      screenSeq += 1
    },
    invalidateAll(options) {
      cameraSeq += 1
      screenSeq += 1
      if (options?.lock) {
        locked = true
      }
    },
    activate() {
      disposed = false
    },
    dispose() {
      disposed = true
      cameraSeq += 1
      screenSeq += 1
    },
    isLockedOrDisposed() {
      return disposed || locked
    },
  }
}
