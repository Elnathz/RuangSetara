import { buildLoginRedirectHref, type ApiResult } from "@/features/api/client"
import {
  DEFAULT_LEARNING_CONTEXT,
  type LearningContextId,
} from "@/features/live/contracts"
import type {
  CreateServerMeetingPayload,
  JoinMeetingResponse,
  ServerMeeting,
  StartMeetingResponse,
  StoredMeetingJoinTicket,
} from "@/features/live/meetings-api"
import type { PrejoinMediaSelection } from "@/features/live/use-media-devices"

export type InstantStartPhase = "idle" | "submitting" | "navigating"

export interface InstantStartState {
  title: string
  contextId: LearningContextId
  description: string
  micActiveOnJoin: boolean
  camActiveOnJoin: boolean
  phase: InstantStartPhase
  formError: string | null
  createdMeeting: ServerMeeting | null
  meetingStarted: boolean
}

export interface InstantStartDeps {
  createMeeting: (
    input: CreateServerMeetingPayload
  ) => Promise<ApiResult<ServerMeeting>>
  startMeeting: (meetingId: string) => Promise<ApiResult<StartMeetingResponse>>
  joinMeeting: (meetingId: string) => Promise<ApiResult<JoinMeetingResponse>>
  savePrejoinSelection: (selection: PrejoinMediaSelection) => boolean
  saveMeetingJoinTicket: (ticket: StoredMeetingJoinTicket) => void
  navigateToRoom: (href: string) => void
  redirectToLogin: (href: string) => void
  now?: () => number
}

export function isInstantStartLocked(state: Pick<InstantStartState, "phase">): boolean {
  return state.phase === "submitting" || state.phase === "navigating"
}

export function createInitialInstantStartState(): InstantStartState {
  return {
    title: "",
    contextId: DEFAULT_LEARNING_CONTEXT,
    description: "",
    micActiveOnJoin: true,
    camActiveOnJoin: true,
    phase: "idle",
    formError: null,
    createdMeeting: null,
    meetingStarted: false,
  }
}

export function createInstantStartController(
  deps: InstantStartDeps,
  onStateChange?: (snapshot: InstantStartState) => void
) {
  let state = createInitialInstantStartState()
  const now = deps.now ?? (() => Date.now())

  function emit(next: InstantStartState) {
    state = next
    onStateChange?.(state)
  }

  function getState(): InstantStartState {
    return state
  }

  function setTitle(value: string): boolean {
    if (isInstantStartLocked(state) || state.createdMeeting !== null) return false
    emit({
      ...state,
      title: value,
      formError: state.formError ? null : state.formError,
    })
    return true
  }

  function setContextId(value: LearningContextId): boolean {
    if (isInstantStartLocked(state) || state.createdMeeting !== null) return false
    emit({ ...state, contextId: value })
    return true
  }

  function setDescription(value: string): boolean {
    if (isInstantStartLocked(state) || state.createdMeeting !== null) return false
    emit({
      ...state,
      description: value,
      formError: state.formError ? null : state.formError,
    })
    return true
  }

  function toggleMic(): boolean {
    if (isInstantStartLocked(state)) return false
    emit({ ...state, micActiveOnJoin: !state.micActiveOnJoin })
    return true
  }

  function toggleCamera(): boolean {
    if (isInstantStartLocked(state)) return false
    emit({ ...state, camActiveOnJoin: !state.camActiveOnJoin })
    return true
  }

  function setFormError(message: string | null) {
    emit({ ...state, formError: message })
  }

  async function submit(): Promise<boolean> {
    if (isInstantStartLocked(state)) return false

    const loginRedirect = buildLoginRedirectHref("/live/start")
    let meeting = state.createdMeeting
    let started = state.meetingStarted

    if (!meeting) {
      const trimmedTitle = state.title.trim()
      if (!trimmedTitle) {
        emit({ ...state, formError: "Judul pertemuan wajib diisi." })
        return false
      }
      if (trimmedTitle.length > 120) {
        emit({ ...state, formError: "Judul pertemuan maksimal 120 karakter." })
        return false
      }
      const trimmedDesc = state.description.trim()
      if (trimmedDesc.length > 500) {
        emit({ ...state, formError: "Deskripsi singkat maksimal 500 karakter." })
        return false
      }

      emit({ ...state, phase: "submitting", formError: null })

      const createRes = await deps.createMeeting({
        title: trimmedTitle,
        description: trimmedDesc || null,
        scheduled_at: null,
        planned_minutes: null,
        context_id: state.contextId,
      })

      if (!createRes.ok) {
        emit({ ...state, phase: "idle" })
        if (createRes.status === 401 || createRes.code === "AUTH_REQUIRED") {
          deps.redirectToLogin(loginRedirect)
          return false
        }
        emit({ ...state, phase: "idle", formError: createRes.message })
        return false
      }

      meeting = createRes.data
      started = false
      emit({
        ...state,
        createdMeeting: meeting,
        meetingStarted: false,
      })
    } else {
      emit({ ...state, phase: "submitting", formError: null })
    }

    if (!started) {
      const startRes = await deps.startMeeting(meeting.id)
      if (!startRes.ok) {
        if (startRes.status === 401 || startRes.code === "AUTH_REQUIRED") {
          emit({ ...state, phase: "idle" })
          deps.redirectToLogin(loginRedirect)
          return false
        }
        emit({
          ...state,
          phase: "idle",
          formError: `${startRes.message} Pertemuan dengan kode ${meeting.code} sudah tersimpan. Tekan Lanjutkan masuk pertemuan untuk mencoba lagi atau buka Ruang Persiapan.`,
        })
        return false
      }

      meeting = {
        ...meeting,
        status: startRes.data.status,
        started_at: startRes.data.started_at,
      }
      started = true
      emit({
        ...state,
        createdMeeting: meeting,
        meetingStarted: true,
      })
    }

    const joinRes = await deps.joinMeeting(meeting.id)
    if (!joinRes.ok) {
      if (joinRes.status === 401 || joinRes.code === "AUTH_REQUIRED") {
        emit({ ...state, phase: "idle" })
        deps.redirectToLogin(loginRedirect)
        return false
      }
      emit({
        ...state,
        phase: "idle",
        formError: `${joinRes.message} Tekan Lanjutkan masuk pertemuan untuk mencoba lagi atau gunakan kode ${meeting.code} di Ruang Persiapan.`,
      })
      return false
    }

    deps.savePrejoinSelection({
      cameraEnabled: state.camActiveOnJoin,
      micEnabled: state.micActiveOnJoin,
      videoDeviceId: "",
      audioDeviceId: "",
    })

    deps.saveMeetingJoinTicket({
      ...joinRes.data,
      code: meeting.code,
      title: meeting.title,
      issued_at_ms: now(),
    })

    emit({ ...state, phase: "navigating", formError: null })
    deps.navigateToRoom(
      `/live/${encodeURIComponent(meeting.id)}?code=${encodeURIComponent(meeting.code)}`
    )
    return true
  }

  return {
    getState,
    setTitle,
    setContextId,
    setDescription,
    toggleMic,
    toggleCamera,
    setFormError,
    submit,
  }
}
