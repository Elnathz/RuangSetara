/**
 * LIVE FRONTEND CONTRACTS & NON-PRIVATE PREVIEW FIXTURES (WBS S1-19)
 *
 * Tipe event dan status di file ini mengikuti packages/contracts/live-v1.md
 * (hasil merge S1-09) dan TDD §7, §13, §15.4.
 *
 * Data peserta, segmen, dan ruangan contoh di bawah bersifat non-pribadi
 * untuk pengujian alur Prejoin dan Ruang Live sebelum integrasi LiveKit (S1-14)
 * serta API meeting/repeat backend (S2-02, S2-03, S2-04, S2-06).
 */

import type { StatusTone } from "@/components/ui"

export const MAX_LIVE_PARTICIPANTS = 10
export const MAX_CHAT_LENGTH = 500
export const CHAT_RATE_LIMIT_COUNT = 5
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000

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

export type LiveConnectionState = "connected" | "reconnecting" | "disconnected"

export type LiveRole = "host" | "participant"

export type MeetingAvailabilityState =
  | "active"
  | "waiting_host"
  | "full"
  | "ended"
  | "cancelled"
  | "invalid"

export interface LiveParticipant {
  id: string
  displayName: string
  role: LiveRole
  isSelf?: boolean
  micEnabled: boolean
  cameraEnabled: boolean
  handRaised: boolean
  isSpeaking?: boolean
}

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

export interface LiveCaptionSegment {
  segment_id: string
  seq: number
  text_id: string
  spoken_end_at: string
  speaker_id: string
  speaker_name: string
  speaker_epoch: number
  mode: "supported" | "partial" | "text_only" | null
  animation_plan: LiveAnimationPlan | null
}

export interface LiveChatMessage {
  id: string
  senderId: string
  senderName: string
  senderRole: LiveRole
  text: string
  sentAtLabel: string
}

export interface LiveRepeatRequest {
  requestId: string
  requesterId: string
  requesterName: string
  segmentId: string | null
  contextText: string | null
  speakerName: string | null
  createdAtLabel: string
  status: "sent" | "acknowledged" | "closed"
}

export interface ResolvedMeetingPreview {
  meetingId: string
  code: string
  title: string
  scheduleLabel: string
  hostName: string
  participantCount: number
  maxParticipants: number
  availability: MeetingAvailabilityState
  defaultRole: LiveRole
}

export const LIVE_STATUS_META: Record<
  LiveTranslationStatus,
  { label: string; tone: StatusTone; helper: string }
> = {
  idle: {
    label: "Menunggu ucapan",
    tone: "waiting",
    helper: "Belum ada ucapan baru. Avatar berada pada posisi netral.",
  },
  listening: {
    label: "Mendengarkan...",
    tone: "processing",
    helper: "Menerima suara pembicara aktif untuk dikenali.",
  },
  translating: {
    label: "Menyusun isyarat...",
    tone: "processing",
    helper: "Ucapan dikenali dan padanan gerak BISINDO sedang disiapkan.",
  },
  signing: {
    label: "Menampilkan isyarat",
    tone: "active",
    helper: "Avatar memutar padanan BISINDO yang tersedia.",
  },
  text_only: {
    label: "Teks ditampilkan",
    tone: "warning",
    helper: "Padanan isyarat belum tersedia. Subtitle tetap tampil dan avatar netral.",
  },
  disrupted: {
    label: "Terjemahan terganggu",
    tone: "error",
    helper: "Layanan terjemahan bermasalah. Audio, video, dan chat tetap berjalan.",
  },
}

const MEETING_CODE_PATTERN = /^[A-Z0-9]{6,12}$/

export function normalizeMeetingCode(raw: string): string {
  return raw.trim().toUpperCase()
}

export function isValidMeetingCode(code: string): boolean {
  return MEETING_CODE_PATTERN.test(code)
}

export function resolveFixtureMeetingByCode(rawCode: string): ResolvedMeetingPreview {
  const code = normalizeMeetingCode(rawCode)

  if (!isValidMeetingCode(code)) {
    return {
      meetingId: "invalid",
      code: rawCode.trim() || "-",
      title: "Kode pertemuan tidak dikenali",
      scheduleLabel: "-",
      hostName: "-",
      participantCount: 0,
      maxParticipants: MAX_LIVE_PARTICIPANTS,
      availability: "invalid",
      defaultRole: "participant",
    }
  }

  if (code === "RSWAIT01") {
    return {
      meetingId: "live-wait-01",
      code,
      title: "Sesi Pengantar Matematika Dasar",
      scheduleLabel: "Hari ini, 13.00 WIB",
      hostName: "Pengajar Contoh",
      participantCount: 0,
      maxParticipants: MAX_LIVE_PARTICIPANTS,
      availability: "waiting_host",
      defaultRole: "participant",
    }
  }

  if (code === "RSFULL10") {
    return {
      meetingId: "live-full-10",
      code,
      title: "Diskusi Kelas Umum Terbuka",
      scheduleLabel: "Sedang berlangsung",
      hostName: "Pengajar Contoh",
      participantCount: MAX_LIVE_PARTICIPANTS,
      maxParticipants: MAX_LIVE_PARTICIPANTS,
      availability: "full",
      defaultRole: "participant",
    }
  }

  if (code === "RS9N3T8Q") {
    return {
      meetingId: "live-ended-02",
      code,
      title: "Sesi Diskusi Percakapan Kelas Umum",
      scheduleLabel: "Kemarin, 14.00 WIB",
      hostName: "Pengajar Contoh",
      participantCount: 0,
      maxParticipants: MAX_LIVE_PARTICIPANTS,
      availability: "ended",
      defaultRole: "participant",
    }
  }

  return {
    meetingId: code === "RS7K4M2P" ? "rs7k4m2p" : code.toLowerCase(),
    code,
    title:
      code === "RS7K4M2P"
        ? "Pembahasan IPA SMP: Perubahan Wujud Benda"
        : `Pertemuan RuangSetara (${code})`,
    scheduleLabel: "Sedang berlangsung (pratinjau lokal S1-19)",
    hostName: "Pengajar Contoh",
    participantCount: 3,
    maxParticipants: MAX_LIVE_PARTICIPANTS,
    availability: "active",
    defaultRole: "host",
  }
}

export const INITIAL_ROOM_PARTICIPANTS: LiveParticipant[] = [
  {
    id: "self-user",
    displayName: "Anda (Pengguna Contoh)",
    role: "host",
    isSelf: true,
    micEnabled: false,
    cameraEnabled: false,
    handRaised: false,
    isSpeaking: true,
  },
  {
    id: "participant-02",
    displayName: "Peserta Contoh 1",
    role: "participant",
    micEnabled: false,
    cameraEnabled: true,
    handRaised: false,
  },
  {
    id: "participant-03",
    displayName: "Peserta Contoh 2",
    role: "participant",
    micEnabled: false,
    cameraEnabled: false,
    handRaised: true,
  },
]

export const INITIAL_ROOM_SEGMENTS: LiveCaptionSegment[] = [
  {
    segment_id: "00000000-0000-4000-8000-000000000201",
    seq: 41,
    text_id: "Mari belajar tentang perubahan wujud benda padat menjadi cair.",
    spoken_end_at: "2027-01-03T02:00:00Z",
    speaker_id: "self-user",
    speaker_name: "Anda (Pengguna Contoh)",
    speaker_epoch: 1,
    mode: "supported",
    animation_plan: {
      segment_id: "00000000-0000-4000-8000-000000000201",
      library_version: "rs-fixture-1",
      rig_version: "rs-humanoid-v1",
      starts_at: "2027-01-03T02:00:01Z",
      expires_at: "2027-01-03T02:00:08Z",
      cues: [
        {
          clip_id: "fixture_mari_belajar",
          at_ms: 0,
          duration_ms: 1300,
          transition_ms: 100,
        },
      ],
    },
  },
]

export const INITIAL_ROOM_CHAT: LiveChatMessage[] = [
  {
    id: "chat-fixture-1",
    senderId: "participant-02",
    senderName: "Peserta Contoh 1",
    senderRole: "participant",
    text: "Halo, subtitle dan tampilan ruang sudah terlihat jelas.",
    sentAtLabel: "09.02",
  },
]

export const INITIAL_REPEAT_REQUESTS: LiveRepeatRequest[] = [
  {
    requestId: "rep-fixture-1",
    requesterId: "participant-03",
    requesterName: "Peserta Contoh 2",
    segmentId: "00000000-0000-4000-8000-000000000201",
    contextText: "Mari belajar tentang perubahan wujud benda padat menjadi cair.",
    speakerName: "Anda (Pengguna Contoh)",
    createdAtLabel: "09.03",
    status: "sent",
  },
]
