"use client"

import Link from "next/link"
import { AppShell } from "@/components/layout/app-shell"
import { LEARNING_CONTEXT_OPTIONS } from "@/features/live/contracts"

const LIVE_STATUS_ITEMS = [
  {
    label: "Mendengarkan...",
    pillClass: "bg-[#dbeafe] text-[#1d4ed8]",
    description:
      "Sistem menerima ucapan pembicara aktif dan menunggu potongan ucapan.",
  },
  {
    label: "Menyusun isyarat...",
    pillClass: "bg-[#f8dcff] text-[#6f0d82]",
    description:
      "Ucapan dikenali dan padanan gerak BISINDO sedang disiapkan.",
  },
  {
    label: "Menampilkan isyarat",
    pillClass: "bg-[#dcfce7] text-[#15803d]",
    description:
      "Avatar sedang menyampaikan bagian yang memiliki padanan.",
  },
  {
    label: "Teks ditampilkan",
    pillClass: "bg-[#fef3c7] text-[#92400e]",
    description:
      "Padanan isyarat belum tersedia. Subtitle tetap tampil jika ucapan dikenali.",
  },
  {
    label: "Menunggu ucapan",
    pillClass: "bg-[#ece8f2] text-[#4c4c57]",
    description: "Tidak ada ucapan baru. Avatar berada pada posisi netral.",
  },
  {
    label: "Terjemahan terganggu",
    pillClass: "bg-[#fee2e2] text-[#b91c1c]",
    description:
      "Ucapan atau gerak gagal diproses. Audio, video, dan chat tetap berjalan.",
  },
] as const

const COMPETITION_SCOPE_ITEMS = [
  {
    label: "Percakapan & kegiatan kelas",
    pill: "70 entri unik",
  },
  ...LEARNING_CONTEXT_OPTIONS.filter(({ id }) => id !== "general").map(({ label }) => ({
    label,
    pill: "10 istilah",
  })),
  {
    label: "Abjad (pengejaan terbatas <=5 huruf)",
    pill: "A-Z (26 bentuk)",
  },
  {
    label: "Angka dasar",
    pill: "0-10 (11 bentuk)",
  },
] as const

const FAQ_ITEMS = [
  {
    question: "Kenapa kamera tidak aktif?",
    answer:
      "Kamu tetap bisa masuk ke Live dan mengikuti subtitle, avatar, serta chat tanpa kamera.",
  },
  {
    question: "Bagaimana cara memakai Minta Ulang?",
    answer:
      "Tekan tombol Minta Ulang di Live tanpa menyalakan mikrofon. Host menerima konteks subtitle terakhir.",
  },
  {
    question: "Apakah file Studio bersifat publik?",
    answer:
      "Tidak. Semua materi pribadi secara bawaan dan hanya akunmu yang bisa membukanya.",
  },
] as const

export function BantuanView() {
  return (
    <AppShell
      title="Bantuan, Status & Cakupan BISINDO"
      breadcrumb="Bantuan / Panduan & Cakupan BISINDO"
      subtitle="Pahami arti indikator penerjemahan, batasan layanan, dan cakupan kosakata saat ini."
      activeNav="/bantuan"
    >
      <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_450px]">
        {/* Left Card: Arti indikator penerjemahan Live (Figma 498:1353) */}
        <section
          aria-labelledby="heading-indikator-live"
          className="rounded-[22px] bg-white px-5 py-5 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)] sm:px-6 sm:py-[22px]"
        >
          <h2
            id="heading-indikator-live"
            className="mb-3 text-[17px] font-bold text-[#1e1e24]"
          >
            Arti indikator penerjemahan Live
          </h2>

          <ul className="space-y-3">
            {LIVE_STATUS_ITEMS.map((item) => (
              <li
                key={item.label}
                className="flex flex-col items-start gap-2 rounded-[12px] bg-[#f7f7fa] px-3 py-2.5 sm:flex-row sm:items-center sm:gap-3"
              >
                <span
                  className={[
                    "inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-[11px] font-semibold leading-none",
                    item.pillClass,
                  ].join(" ")}
                >
                  {item.label}
                </span>
                <p className="text-[12px] leading-relaxed text-[#1e1e24]">
                  {item.description}
                </p>
              </li>
            ))}
          </ul>

          <div className="mt-4 flex flex-wrap items-center gap-2.5 border-t border-[#efeaf4] pt-4">
            <Link
              href="/settings"
              className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#fdf4ff] px-4 text-[12px] font-semibold text-[#6f0d82] transition-colors hover:bg-[#f8dcff]"
            >
              Atur preferensi aksesibilitas
            </Link>
            <Link
              href="/dashboard"
              className="inline-flex min-h-11 items-center justify-center rounded-full border border-[#e3dce7] bg-white px-4 text-[12px] font-semibold text-[#52525b] transition-colors hover:bg-[#f7f7fa]"
            >
              Kembali ke Beranda
            </Link>
          </div>
        </section>

        {/* Right Column: Cakupan Awal + FAQ (Figma 498:1379) */}
        <div className="flex flex-col gap-5">
          {/* Yellow Scope Card (Figma 498:1380) */}
          <section
            aria-labelledby="heading-cakupan-bisindo"
            className="flex flex-col gap-3 rounded-[22px] bg-[#fdfb95] px-[22px] py-5 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)]"
          >
            <span className="inline-flex w-fit items-center rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold tracking-[0.02em] text-[#4a4300]">
              CAKUPAN VERSI KOMPETISI
            </span>

            <h2
              id="heading-cakupan-bisindo"
              className="text-[17px] font-bold text-[#1e1e24]"
            >
              Target bahasa awal BISINDO
            </h2>

            <dl className="space-y-3">
              {COMPETITION_SCOPE_ITEMS.map((item) => (
                <div
                  key={item.label}
                  className="flex flex-wrap items-center justify-between gap-2"
                >
                  <dt className="text-[12px] font-medium text-[#1e1e24]">
                    {item.label}
                  </dt>
                  <dd className="inline-flex shrink-0 items-center rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold leading-none text-[#4a4300]">
                    {item.pill}
                  </dd>
                </div>
              ))}
            </dl>

            <p className="text-[11px] font-semibold leading-[1.45] text-[#4a4300]">
              RuangSetara bukan pengganti juru bahasa isyarat profesional.
              Daftar di atas adalah target kosakata kompetisi; istilah yang
              padanan geraknya belum tersedia tetap tampil sebagai subtitle
              Bahasa Indonesia tanpa menebak gerakan.
            </p>
          </section>

          {/* FAQ Card (Figma 498:1401) */}
          <section
            aria-labelledby="heading-faq-bantuan"
            className="flex flex-col gap-3 rounded-[22px] bg-white px-[22px] py-5 shadow-[0_12px_32px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.04)]"
          >
            <h2
              id="heading-faq-bantuan"
              className="text-[16px] font-bold text-[#1e1e24]"
            >
              Pertanyaan umum
            </h2>

            <dl className="space-y-3">
              {FAQ_ITEMS.map((item) => (
                <div key={item.question} className="space-y-0.5">
                  <dt className="text-[12px] font-bold text-[#6f0d82]">
                    {item.question}
                  </dt>
                  <dd className="text-[12px] leading-[1.45] text-[#5c5c66]">
                    {item.answer}
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        </div>
      </div>
    </AppShell>
  )
}
