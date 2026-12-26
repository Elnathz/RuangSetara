/**
 * NON-PRIVATE UI FIXTURES (WBS S1-15)
 *
 * Data contoh ini hanya dipakai sementara untuk memverifikasi layout,
 * komponen status, loading, empty, dan error state sebelum integrasi API
 * Full-Stack (Ilham) pada WBS S2-06 dan S2-08.
 *
 * Jangan gunakan data ini seolah-olah hasil penerjemahan aktual atau data
 * pengguna nyata.
 */

import type { StatusTone } from "@/components/ui"

export interface FixtureMeeting {
  id: string
  code: string
  title: string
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
    title: "Pembahasan IPA SMP: Perubahan Wujud Benda",
    scheduleLabel: "Hari ini, 09.00 WIB",
    role: "Host",
    status: "Dijadwalkan",
    statusTone: "waiting",
    participantNote: "Batas sesi: maks. 10 peserta termasuk host",
  },
  {
    id: "fixture-live-02",
    code: "RS9N3T8Q",
    title: "Sesi Diskusi Percakapan Kelas Umum",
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
    title: "Pengantar Perubahan Wujud Benda (Contoh)",
    topic: "IPA SMP",
    format: "MP4",
    durationLabel: "04:15",
    updatedLabel: "Contoh ilustrasi",
    status: "Siap diputar",
    statusTone: "ready",
    note: "Pemutar sinkron disiapkan pada WBS S2-13",
  },
  {
    id: "fixture-studio-02",
    title: "Penjelasan Percakapan Kelas Dasar (Contoh)",
    topic: "Umum",
    format: "WAV",
    durationLabel: "02:40",
    updatedLabel: "Contoh ilustrasi",
    status: "Sedang diproses",
    statusTone: "processing",
    note: "Satu pekerjaan aktif per akun",
  },
  {
    id: "fixture-studio-03",
    title: "Rekaman Audio Tanpa Ucapan Jelas (Contoh)",
    topic: "Uji kondisi gagal",
    format: "MP3",
    durationLabel: "01:10",
    updatedLabel: "Contoh ilustrasi",
    status: "Gagal",
    statusTone: "error",
    note: "Audio tidak memuat ucapan yang dapat dikenali",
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
