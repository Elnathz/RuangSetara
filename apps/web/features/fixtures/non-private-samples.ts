/**
 * NON-PRIVATE UI FIXTURES (WBS S1-15 / S2-06)
 *
 * Data contoh ini hanya dipakai sementara untuk memverifikasi layout,
 * komponen status, loading, empty, dan error state sebelum integrasi API
 * Full-Stack (Ilham) pada WBS S2-06 dan S2-08.
 *
 * Jangan gunakan data ini seolah-olah hasil penerjemahan aktual atau data
 * pengguna nyata.
 */

import type { StatusTone } from "@/components/ui"
import type { LearningContextId } from "@/features/live/contracts"

export interface FixtureMeeting {
  id: string
  code: string
  title: string
  contextId: LearningContextId
  scheduleLabel: string
  role: "Host" | "Peserta"
  status: "Dijadwalkan" | "Berlangsung" | "Selesai"
  statusTone: StatusTone
  participantNote: string
}

export interface FixtureStudioAsset {
  id: string
  title: string
  topic: string
  format: "MP4" | "MP3" | "WAV"
  durationLabel: string
  updatedLabel: string
  status: "Menunggu" | "Sedang diproses" | "Siap diputar" | "Gagal"
  statusTone: StatusTone
  note: string
}

export const FIXTURE_MEETINGS: FixtureMeeting[] = [
  {
    id: "fixture-live-01",
    code: "RS7K4M2P",
    title: "Pembahasan IPA: Perubahan Wujud Benda",
    contextId: "ipa_wujud",
    scheduleLabel: "Hari ini, 09.00 WIB",
    role: "Host",
    status: "Berlangsung",
    statusTone: "active",
    participantNote: "6/10 peserta · Maks. 10 peserta termasuk host",
  },
  {
    id: "fixture-live-02",
    code: "RSWAIT01",
    title: "Tutorial Matematika: Bangun Datar",
    contextId: "math_bangun_datar",
    scheduleLabel: "Besok, 10.00 WIB",
    role: "Host",
    status: "Dijadwalkan",
    statusTone: "waiting",
    participantNote: "Menunggu host memulai sesi",
  },
  {
    id: "fixture-live-03",
    code: "RS9N3T8Q",
    title: "Sesi Diskusi Percakapan Kelas Umum",
    contextId: "general",
    scheduleLabel: "Kemarin, 14.00 WIB",
    role: "Peserta",
    status: "Selesai",
    statusTone: "neutral",
    participantNote: "Tautan sesi berakhir tidak dapat dimasuki ulang",
  },
]

export const FIXTURE_STUDIO_ASSETS: FixtureStudioAsset[] = [
  {
    id: "fixture-studio-01",
    title: "Perubahan wujud benda.mp4 (Contoh)",
    topic: "IPA: Perubahan Wujud Benda",
    format: "MP4",
    durationLabel: "8 menit 42 detik",
    updatedLabel: "Pribadi",
    status: "Siap diputar",
    statusTone: "ready",
    note: "8 menit 42 detik · Pribadi",
  },
  {
    id: "fixture-studio-02",
    title: "Pengantar bangun datar.mp4 (Contoh)",
    topic: "Matematika: Bangun Datar",
    format: "MP4",
    durationLabel: "5 menit 18 detik",
    updatedLabel: "Pribadi",
    status: "Sedang diproses",
    statusTone: "processing",
    note: "5 menit 18 detik · Pribadi",
  },
  {
    id: "fixture-studio-03",
    title: "Rekaman diskusi tanpa suara.wav (Contoh)",
    topic: "Uji kondisi gagal",
    format: "WAV",
    durationLabel: "1 menit 10 detik",
    updatedLabel: "Pribadi",
    status: "Gagal",
    statusTone: "error",
    note: "Gagal: ucapan tidak terdeteksi",
  },
]

export const LIVE_STATUS_LEGEND: ReadonlyArray<{
  label: string
  tone: StatusTone
  meaning: string
}> = [
  {
    label: "Mendengarkan...",
    tone: "processing",
    meaning: "Sistem menerima ucapan pembicara aktif.",
  },
  {
    label: "Menyusun isyarat...",
    tone: "processing",
    meaning: "Ucapan dikenali dan padanan gerak sedang disiapkan.",
  },
  {
    label: "Menampilkan isyarat",
    tone: "active",
    meaning: "Avatar menampilkan padanan BISINDO yang tersedia.",
  },
  {
    label: "Teks ditampilkan",
    tone: "warning",
    meaning: "Padanan isyarat belum tersedia, subtitle tetap tampil dan avatar netral.",
  },
  {
    label: "Menunggu ucapan",
    tone: "waiting",
    meaning: "Tidak ada ucapan baru yang sedang diproses.",
  },
  {
    label: "Terjemahan terganggu",
    tone: "error",
    meaning: "Layanan terjemahan bermasalah; suara, video, dan chat tetap dapat digunakan.",
  },
]
