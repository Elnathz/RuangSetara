/**
 * LIVE FRONTEND CONTRACTS & NON-PRIVATE PREVIEW FIXTURES (WBS S1-19 / S2-06 / S2-07)
 *
 * Tipe event, context_id (FR-13), dan status di file ini mengikuti
 * packages/contracts/live-v1.md (PR #1 / #15), assets/catalog/contexts.json (PR #13),
 * dan TDD v1.1 §5.2, §7, §13, §15.4.
 */

import type { StatusTone } from "@/components/ui"

export const MAX_LIVE_PARTICIPANTS = 10
export const MAX_CHAT_LENGTH = 500
export const CHAT_RATE_LIMIT_COUNT = 5
export const CHAT_RATE_LIMIT_WINDOW_MS = 10_000

export type LearningContextId =
  | "general"
  | "ipa_wujud"
  | "math_bangun_datar"
  | "pti_basic"
  | "db_basic" // Historical records only.

export const DEFAULT_LEARNING_CONTEXT: LearningContextId = "general"

export const LEARNING_CONTEXT_OPTIONS: ReadonlyArray<{
  id: LearningContextId
  label: string
  shortLabel: string
  hint: string
}> = [
  {
    id: "general",
    label: "Umum",
    shortLabel: "Umum",
    hint: "Percakapan kelas dan diskusi umum (bawaan).",
  },
  {
    id: "ipa_wujud",
    label: "IPA: Perubahan Wujud Benda",
    shortLabel: "IPA",
    hint: "Istilah: padat, cair, gas, panas, dingin, mencair, membeku, menguap, mengembun, menyublim.",
  },
  {
    id: "math_bangun_datar",
    label: "Matematika: Bangun Datar",
    shortLabel: "Matematika",
    hint: "Istilah: persegi, persegi panjang, segitiga, lingkaran, sisi, sudut, luas, keliling, panjang, lebar.",
  },
  {
    id: "pti_basic",
    label: "PTI: Perangkat Keras dan Perangkat Lunak",
    shortLabel: "PTI",
    hint: "Istilah: komputer, perangkat keras, monitor, keyboard, mouse, perangkat lunak, sistem operasi, aplikasi, program, peramban.",
  },
]

export function readLearningContext(value: unknown): LearningContextId {
  if (value === "db_basic") return value
  return LEARNING_CONTEXT_OPTIONS.find((item) => item.id === value)?.id ?? DEFAULT_LEARNING_CONTEXT
}

export function getLearningContextMeta(id: LearningContextId) {
  if (id === "db_basic") {
    return {
      id,
      label: "Informatika: Dasar Basis Data",
      shortLabel: "Basis Data",
      hint: "Konteks lama yang tersimpan pada materi ini.",
    }
  }
  return (
    LEARNING_CONTEXT_OPTIONS.find((item) => item.id === id) ??
    LEARNING_CONTEXT_OPTIONS[0]
  )
}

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
  status: "pending" | "acknowledged" | "closed"
}

export interface ResolvedMeetingPreview {
  meetingId: string
  code: string
  title: string
  contextId: LearningContextId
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
      contextId: "general",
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
      title: "Tutorial Matematika: Bangun Datar",
      contextId: "math_bangun_datar",
      scheduleLabel: "Besok, 10.00 WIB",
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
      contextId: "general",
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
      contextId: "general",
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
        ? "Pembahasan IPA: Perubahan Wujud Benda"
        : `Pertemuan RuangSetara (${code})`,
    contextId: code === "RS7K4M2P" ? "ipa_wujud" : "general",
    scheduleLabel: "Dimulai pukul 09.00 WIB",
    hostName: "Pengajar Contoh",
    participantCount: 6,
    maxParticipants: MAX_LIVE_PARTICIPANTS,
    availability: "active",
    defaultRole: "host",
  }
}

export const INITIAL_ROOM_PARTICIPANTS: LiveParticipant[] = [
  {
    id: "self-user",
    displayName: "Anda (Pengajar Contoh)",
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

export interface PreviewRoomSamples {
  segment: LiveCaptionSegment
  chat: LiveChatMessage[]
  repeatRequests: LiveRepeatRequest[]
}

const CONTEXT_PREVIEW_SAMPLES: Record<LearningContextId, PreviewRoomSamples> = {
  ipa_wujud: {
    segment: {
      segment_id: "00000000-0000-4000-8000-000000000201",
      seq: 41,
      text_id: "Mencair adalah perubahan benda padat menjadi cair saat dipanaskan.",
      spoken_end_at: "2027-01-03T02:00:00Z",
      speaker_id: "self-user",
      speaker_name: "Anda (Pengajar Contoh)",
      speaker_epoch: 1,
      mode: "text_only",
      animation_plan: null,
    },
    chat: [
      {
        id: "chat-ipa-1",
        senderId: "participant-02",
        senderName: "Peserta Contoh 1",
        senderRole: "participant",
        text: "Apakah es batu yang dibiarkan di meja termasuk contoh mencair?",
        sentAtLabel: "09.12",
      },
      {
        id: "chat-ipa-2",
        senderId: "self-user",
        senderName: "Anda (Pengajar Contoh)",
        senderRole: "host",
        text: "Iya tepat sekali, kita bahas perubahannya sekarang.",
        sentAtLabel: "09.13",
      },
    ],
    repeatRequests: [
      {
        requestId: "rep-ipa-1",
        requesterId: "participant-03",
        requesterName: "Peserta Contoh 2",
        segmentId: "00000000-0000-4000-8000-000000000201",
        contextText: "Mencair adalah perubahan benda padat menjadi cair saat dipanaskan.",
        speakerName: "Anda (Pengajar Contoh)",
        createdAtLabel: "09.14",
        status: "pending",
      },
    ],
  },
  math_bangun_datar: {
    segment: {
      segment_id: "00000000-0000-4000-8000-000000000202",
      seq: 41,
      text_id: "Keliling persegi dihitung dengan menjumlahkan keempat sisi yang sama panjang.",
      spoken_end_at: "2027-01-03T02:00:00Z",
      speaker_id: "self-user",
      speaker_name: "Anda (Pengajar Contoh)",
      speaker_epoch: 1,
      mode: "text_only",
      animation_plan: null,
    },
    chat: [
      {
        id: "chat-math-1",
        senderId: "participant-02",
        senderName: "Peserta Contoh 1",
        senderRole: "participant",
        text: "Jika panjang sisi persegi 6 cm, berarti kelilingnya 24 cm ya?",
        sentAtLabel: "10.05",
      },
      {
        id: "chat-math-2",
        senderId: "self-user",
        senderName: "Anda (Pengajar Contoh)",
        senderRole: "host",
        text: "Benar, empat kali enam sama dengan 24 cm.",
        sentAtLabel: "10.06",
      },
    ],
    repeatRequests: [
      {
        requestId: "rep-math-1",
        requesterId: "participant-03",
        requesterName: "Peserta Contoh 2",
        segmentId: "00000000-0000-4000-8000-000000000202",
        contextText: "Keliling persegi dihitung dengan menjumlahkan keempat sisi yang sama panjang.",
        speakerName: "Anda (Pengajar Contoh)",
        createdAtLabel: "10.07",
        status: "pending",
      },
    ],
  },
  pti_basic: {
    segment: {
      segment_id: "00000000-0000-4000-8000-000000000205",
      seq: 41,
      text_id: "Keyboard dan mouse termasuk perangkat keras komputer.",
      spoken_end_at: "2027-01-03T02:00:00Z",
      speaker_id: "self-user",
      speaker_name: "Anda (Pengajar Contoh)",
      speaker_epoch: 1,
      mode: "text_only",
      animation_plan: null,
    },
    chat: [
      {
        id: "chat-pti-1",
        senderId: "participant-02",
        senderName: "Peserta Contoh 1",
        senderRole: "participant",
        text: "Kalau peramban termasuk apa?",
        sentAtLabel: "13.10",
      },
      {
        id: "chat-pti-2",
        senderId: "self-user",
        senderName: "Anda (Pengajar Contoh)",
        senderRole: "host",
        text: "Peramban adalah aplikasi. Aplikasi termasuk perangkat lunak.",
        sentAtLabel: "13.11",
      },
    ],
    repeatRequests: [
      {
        requestId: "rep-pti-1",
        requesterId: "participant-03",
        requesterName: "Peserta Contoh 2",
        segmentId: "00000000-0000-4000-8000-000000000205",
        contextText: "Keyboard dan mouse termasuk perangkat keras komputer.",
        speakerName: "Anda (Pengajar Contoh)",
        createdAtLabel: "13.12",
        status: "pending",
      },
    ],
  },
  db_basic: {
    segment: {
      segment_id: "00000000-0000-4000-8000-000000000203",
      seq: 41,
      text_id: "Kunci utama dipakai untuk membedakan setiap baris data secara unik di dalam tabel.",
      spoken_end_at: "2027-01-03T02:00:00Z",
      speaker_id: "self-user",
      speaker_name: "Anda (Pengajar Contoh)",
      speaker_epoch: 1,
      mode: "supported",
      animation_plan: null,
    },
    chat: [
      {
        id: "chat-db-1",
        senderId: "participant-02",
        senderName: "Peserta Contoh 1",
        senderRole: "participant",
        text: "Apakah kunci asing selalu merujuk ke kunci utama pada tabel lain?",
        sentAtLabel: "13.10",
      },
      {
        id: "chat-db-2",
        senderId: "self-user",
        senderName: "Anda (Pengajar Contoh)",
        senderRole: "host",
        text: "Ya, kunci asing menghubungkan relasi antartabel agar data tetap konsisten.",
        sentAtLabel: "13.11",
      },
    ],
    repeatRequests: [
      {
        requestId: "rep-db-1",
        requesterId: "participant-03",
        requesterName: "Peserta Contoh 2",
        segmentId: "00000000-0000-4000-8000-000000000203",
        contextText: "Kunci utama dipakai untuk membedakan setiap baris data secara unik di dalam tabel.",
        speakerName: "Anda (Pengajar Contoh)",
        createdAtLabel: "13.12",
        status: "pending",
      },
    ],
  },
  general: {
    segment: {
      segment_id: "00000000-0000-4000-8000-000000000204",
      seq: 41,
      text_id: "Selamat datang di kelas hari ini, silakan ajukan pertanyaan lewat diskusi atau tombol Minta Ulang.",
      spoken_end_at: "2027-01-03T02:00:00Z",
      speaker_id: "self-user",
      speaker_name: "Anda (Pengajar Contoh)",
      speaker_epoch: 1,
      mode: "supported",
      animation_plan: null,
    },
    chat: [
      {
        id: "chat-gen-1",
        senderId: "participant-02",
        senderName: "Peserta Contoh 1",
        senderRole: "participant",
        text: "Halo semua, subtitle di layar saya sudah terbaca jelas.",
        sentAtLabel: "08.05",
      },
      {
        id: "chat-gen-2",
        senderId: "self-user",
        senderName: "Anda (Pengajar Contoh)",
        senderRole: "host",
        text: "Terima kasih konfirmasinya, kita mulai materinya perlahan ya.",
        sentAtLabel: "08.06",
      },
    ],
    repeatRequests: [
      {
        requestId: "rep-gen-1",
        requesterId: "participant-03",
        requesterName: "Peserta Contoh 2",
        segmentId: "00000000-0000-4000-8000-000000000204",
        contextText: "Selamat datang di kelas hari ini, silakan ajukan pertanyaan lewat diskusi atau tombol Minta Ulang.",
        speakerName: "Anda (Pengajar Contoh)",
        createdAtLabel: "08.07",
        status: "pending",
      },
    ],
  },
}

export function getPreviewRoomSamples(
  contextId: LearningContextId
): PreviewRoomSamples {
  return CONTEXT_PREVIEW_SAMPLES[contextId] ?? CONTEXT_PREVIEW_SAMPLES.general
}

export const INITIAL_ROOM_SEGMENTS: LiveCaptionSegment[] = [
  CONTEXT_PREVIEW_SAMPLES.ipa_wujud.segment,
]

export const INITIAL_ROOM_CHAT: LiveChatMessage[] =
  CONTEXT_PREVIEW_SAMPLES.ipa_wujud.chat

export const INITIAL_REPEAT_REQUESTS: LiveRepeatRequest[] =
  CONTEXT_PREVIEW_SAMPLES.ipa_wujud.repeatRequests
