import Link from "next/link"
import { PublicHeader } from "@/components/layout/public-header"
import { LandingLegalLinks } from "@/features/landing/landing-legal-links"
import {
  ParallaxLayer,
  RevealOnScroll,
} from "@/features/landing/landing-motion"

const liveBullets = [
  "Gabung pakai kode unik",
  "Atur ukuran subtitle & avatar",
  "Tombol Minta Ulang instan",
]

const studioBullets = [
  "Dukung MP4, MP3, dan WAV",
  "Putar ulang per segmen",
  "Ekspor transkrip & MP4 (P1)",
]

const startSteps = [
  {
    badge: "LANGKAH 01",
    title: "Masuk atau unggah materi",
    description:
      "Gabung ke kelas RuangSetara Live dengan kode singkat, atau unggah video dan audio di Studio.",
  },
  {
    badge: "LANGKAH 02",
    title: "Atur sesuai kebutuhan",
    description:
      "Sesuaikan ukuran subtitle, posisi avatar BISINDO, dan kenyamanan audio langsung di layar.",
  },
  {
    badge: "LANGKAH 03",
    title: "Belajar dengan ritmemu",
    description:
      "Gunakan tombol Minta Ulang saat sesi langsung, atau ulangi segmen materi di Studio.",
  },
]

export default function HomePage() {
  return (
    <div className="min-h-screen bg-white text-[#1e1e24]">
      <PublicHeader showSectionLinks />

      <main id="konten-utama">
        {/* Hero Section (Figma 503:982) */}
        <section
          id="beranda"
          className="relative overflow-hidden bg-[#fcf9ff]"
        >
          {/* Decorative soft radial blurs & dot grid anchored to 1440px Figma canvas */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden select-none"
          >
            <div className="relative mx-auto h-full max-w-[1440px]">
              <ParallaxLayer
                speed={-0.12}
                maxOffset={36}
                className="absolute top-[-100px] left-[-140px] size-[460px]"
              >
                <div className="absolute inset-[-23.91%]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/images/landing/hero-ellipse-1.svg"
                    alt=""
                    width={680}
                    height={680}
                    className="block size-full max-w-none"
                  />
                </div>
              </ParallaxLayer>

              <ParallaxLayer
                speed={0.14}
                maxOffset={40}
                className="absolute top-[40px] left-[1020px] size-[480px]"
              >
                <div className="absolute inset-[-19.79%]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/images/landing/hero-ellipse-2.svg"
                    alt=""
                    width={670}
                    height={670}
                    className="block size-full max-w-none"
                  />
                </div>
              </ParallaxLayer>

              <ParallaxLayer
                speed={-0.08}
                maxOffset={32}
                className="absolute top-[-307px] left-[1020px] size-[827px]"
              >
                <div className="absolute inset-[-22.92%]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/images/landing/hero-ellipse-3.svg"
                    alt=""
                    width={1206}
                    height={1206}
                    className="block size-full max-w-none"
                  />
                </div>
              </ParallaxLayer>

              <ParallaxLayer
                speed={0.1}
                maxOffset={34}
                className="absolute top-[343px] left-[760px] size-[500px]"
              >
                <div className="absolute inset-[-30.56%]">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/images/landing/hero-ellipse-4.svg"
                    alt=""
                    width={806}
                    height={806}
                    className="block size-full max-w-none"
                  />
                </div>
              </ParallaxLayer>

              <ParallaxLayer
                speed={-0.16}
                maxOffset={28}
                className="absolute top-[44px] left-[1230px] hidden h-[120px] w-[160px] lg:block"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/landing/hero-dots.svg"
                  alt=""
                  width={160}
                  height={120}
                  className="block size-full max-w-none"
                />
              </ParallaxLayer>
            </div>

            <div className="absolute inset-x-0 bottom-0 h-28 bg-gradient-to-b from-transparent via-white/65 to-white sm:h-36" />
          </div>

          <div className="relative mx-auto flex max-w-[1440px] flex-col items-center justify-between gap-10 px-5 py-14 sm:px-10 sm:py-16 lg:h-[620px] lg:flex-row lg:gap-12 lg:px-[80px] lg:py-[60px]">
            <div className="flex w-full max-w-[560px] flex-col items-start gap-[22px] lg:shrink-0">
              <span className="inline-flex items-center rounded-full bg-[#f8dcff] px-[12px] py-[5px] text-[11px] font-semibold tracking-[0.02em] text-[#6f0d82] shadow-[0px_10px_24px_-4px_rgba(36,18,54,0.10)]">
                PLATFORM BELAJAR INKLUSIF
              </span>

              <h1 className="text-[36px] font-bold leading-[1.08] tracking-[-0.015em] text-[#1e1e24] sm:text-[46px] lg:text-[54px]">
                Satu Ruang,
                <br />
                Banyak Cara Belajar
              </h1>

              <p className="text-[15px] font-normal leading-[1.58] text-[#6b6b76] sm:text-[16px]">
                Ikuti kelas langsung maupun materi rekaman dengan subtitle Bahasa Indonesia dan visual BISINDO otomatis, sesuai kebutuhanmu.
              </p>

              <div className="flex flex-wrap items-center gap-[14px]">
                <Link
                  href="/register"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-[#9312aa] px-[28px] py-[14px] text-[14px] font-semibold leading-none text-white shadow-[0px_8px_20px_-4px_rgba(147,18,170,0.22)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#7b0e8f] hover:shadow-[0px_12px_24px_-4px_rgba(147,18,170,0.32)] active:translate-y-0"
                >
                  Buat Akun
                </Link>
                <Link
                  href="/login"
                  className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-[#fdf4ff] px-[28px] py-[14px] text-[14px] font-semibold leading-none text-[#9312aa] shadow-[0px_10px_22px_-4px_rgba(36,18,54,0.06),0px_2px_6px_0px_rgba(36,18,54,0.03)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#f8dcff] active:translate-y-0"
                >
                  Masuk
                </Link>
              </div>
            </div>

            <div className="relative aspect-[664/284] w-full max-w-[664px] shrink-0 overflow-hidden lg:h-[284px] lg:w-[664px]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/landing/hero-illustration.png"
                alt="Ilustrasi lima peserta belajar yang saling merangkul dalam ruang belajar inklusif RuangSetara"
                width={2000}
                height={2000}
                fetchPriority="high"
                className="pointer-events-none absolute top-[-67.34%] left-0 h-[233.78%] w-[99.99%] max-w-none"
              />
            </div>
          </div>
        </section>

        {/* About Section (Figma 503:1050) */}
        <section id="tentang-kami" className="bg-white">
          <div className="mx-auto flex max-w-[1440px] flex-col items-center gap-10 px-5 py-16 sm:px-10 lg:flex-row lg:gap-[144px] lg:px-[80px] lg:py-[88px]">
            <RevealOnScroll className="w-full shrink-0 lg:w-[520px]">
              <div className="group relative flex h-[280px] w-full flex-col items-start justify-end overflow-hidden rounded-[28px] bg-[#fdf4ff] p-4 shadow-[0px_14px_34px_-4px_rgba(36,18,54,0.07),0px_2px_6px_0px_rgba(36,18,54,0.04)] sm:h-[350px] sm:p-[28px] lg:h-[388px] lg:w-[520px]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/landing/mini-app-preview.png"
                  alt="Ilustrasi laptop menampilkan antarmuka pembelajaran inklusif RuangSetara"
                  width={4096}
                  height={3072}
                  className="pointer-events-none absolute inset-0 size-full rounded-[28px] object-cover transition-transform duration-500 ease-out group-hover:scale-[1.02]"
                />
                <div className="relative z-10 flex flex-wrap items-start gap-1.5 sm:gap-[10px]">
                  <span className="inline-flex items-center rounded-full bg-white px-2.5 py-1 text-[10px] font-semibold text-[#6f0d82] shadow-[0px_10px_24px_-4px_rgba(36,18,54,0.10)] sm:px-[12px] sm:py-[5px] sm:text-[11px]">
                    Live Real-Time
                  </span>
                  <span className="inline-flex items-center rounded-full bg-[#fdfb95] px-2.5 py-1 text-[10px] font-semibold text-[#4a4300] shadow-[0px_10px_24px_-4px_rgba(36,18,54,0.10)] sm:px-[12px] sm:py-[5px] sm:text-[11px]">
                    Studio Mandiri
                  </span>
                  <span className="inline-flex items-center rounded-full bg-[#f8dcff] px-2.5 py-1 text-[10px] font-semibold text-[#6f0d82] shadow-[0px_10px_24px_-4px_rgba(36,18,54,0.10)] sm:px-[12px] sm:py-[5px] sm:text-[11px]">
                    Ramah Disabilitas
                  </span>
                </div>
              </div>
            </RevealOnScroll>

            <RevealOnScroll
              delayMs={100}
              className="w-full max-w-[560px] lg:w-[560px] lg:shrink-0"
            >
              <h2 className="text-center text-[24px] font-medium leading-[1.65] text-[#333333] lg:leading-[41.416px]">
                <span className="bg-gradient-to-b from-[#d43ee8] to-[#85991d] bg-clip-text font-medium text-transparent">
                  RuangSetara
                </span>{" "}
                menjawab keterbatasan materi berbasis suara dengan menghadirkan{" "}
                <span className="bg-gradient-to-b from-[#d43ee8] to-[#85991d] bg-clip-text font-medium text-transparent">
                  BISINDO otomatis
                </span>{" "}
                agar peserta yang mengalami kesulitan mendengar bisa belajar
                bersama dalam{" "}
                <span className="bg-gradient-to-r from-[#d43ee8] from-[42%] to-[#85991d] bg-clip-text font-medium text-transparent">
                  satu ruang
                </span>
                .
              </h2>
            </RevealOnScroll>
          </div>
        </section>

        {/* Modes Section (Figma 503:1071) */}
        <section id="fitur" className="bg-white">
          <div className="mx-auto max-w-[1440px] px-5 pt-4 pb-16 sm:px-10 lg:px-[80px] lg:pt-[40px] lg:pb-[88px]">
            <RevealOnScroll>
              <div className="flex flex-col gap-[28px] rounded-[28px] bg-[#fcf9ff] p-6 shadow-[0px_14px_34px_-4px_rgba(36,18,54,0.07),0px_2px_6px_0px_rgba(36,18,54,0.04)] sm:p-8 lg:rounded-[32px] lg:p-[40px]">
                <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
                  <h2 className="text-[26px] font-bold text-[#1e1e24] lg:text-[30px]">
                    Dua Mode Belajar
                  </h2>
                  <p className="max-w-[340px] text-[13px] leading-[1.45] text-[#6b6b76] md:text-right">
                    Satu akun untuk pertemuan langsung maupun pengolahan materi video dan audio secara mandiri.
                  </p>
                </div>

                <div className="grid gap-[24px] md:grid-cols-2">
                  {/* RuangSetara Live card (Figma 503:1077) */}
                  <article className="flex flex-col justify-between gap-[16px] rounded-[24px] bg-[#f8dcff] px-6 py-7 shadow-[0px_10px_22px_-4px_rgba(36,18,54,0.06),0px_2px_6px_0px_rgba(36,18,54,0.03)] transition-transform duration-200 hover:-translate-y-0.5 sm:px-[32px] sm:py-[30px]">
                    <div className="flex flex-col gap-[16px]">
                      <h3 className="text-[22px] font-bold text-[#1e1e24] sm:text-[24px]">
                        RuangSetara Live
                      </h3>
                      <p className="text-[14px] leading-[1.45] text-[#1e1e24]">
                        Gabung pakai kode kelas. Avatar, subtitle, dan chat dalam satu ruang.
                      </p>

                      <ul className="flex flex-col gap-[9px]">
                        {liveBullets.map((item) => (
                          <li key={item} className="flex items-center gap-[10px]">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src="/images/landing/icon-chk.svg"
                              alt=""
                              aria-hidden="true"
                              width={16}
                              height={16}
                              className="size-[16px] shrink-0"
                            />
                            <span className="text-[13px] font-medium text-[#1e1e24]">
                              {item}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="pt-1">
                      <Link
                        href="/live"
                        className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-[#9312aa] px-[22px] py-[11px] text-[13px] font-semibold leading-none text-white shadow-[0px_8px_20px_-4px_rgba(147,18,170,0.22)] transition-colors hover:bg-[#7b0e8f]"
                      >
                        Mulai Live
                      </Link>
                    </div>
                  </article>

                  {/* RuangSetara Studio card (Figma 503:1100) */}
                  <article className="flex flex-col justify-between gap-[16px] rounded-[24px] bg-[#fdfb95] px-6 py-7 shadow-[0px_10px_22px_-4px_rgba(36,18,54,0.06),0px_2px_6px_0px_rgba(36,18,54,0.03)] transition-transform duration-200 hover:-translate-y-0.5 sm:px-[32px] sm:py-[30px]">
                    <div className="flex flex-col gap-[16px]">
                      <h3 className="text-[22px] font-bold text-[#1e1e24] sm:text-[24px]">
                        RuangSetara Studio
                      </h3>
                      <p className="text-[14px] leading-[1.45] text-[#1e1e24]">
                        Unggah video atau audio. Putar ulang dengan subtitle dan BISINDO.
                      </p>

                      <ul className="flex flex-col gap-[9px]">
                        {studioBullets.map((item) => (
                          <li key={item} className="flex items-center gap-[10px]">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src="/images/landing/icon-chk.svg"
                              alt=""
                              aria-hidden="true"
                              width={16}
                              height={16}
                              className="size-[16px] shrink-0"
                            />
                            <span className="text-[13px] font-medium text-[#1e1e24]">
                              {item}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="pt-1">
                      <Link
                        href="/studio"
                        className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-white px-[22px] py-[11px] text-[13px] font-semibold leading-none text-[#1e1e24] shadow-[0px_10px_22px_-4px_rgba(36,18,54,0.06),0px_2px_6px_0px_rgba(36,18,54,0.03)] transition-colors hover:bg-[#fdf4ff]"
                      >
                        Buka Studio
                      </Link>
                    </div>
                  </article>
                </div>
              </div>
            </RevealOnScroll>
          </div>
        </section>

        {/* Steps Section (Figma 503:1123) */}
        <section id="aksesibilitas" className="bg-white">
          <div className="mx-auto flex max-w-[1440px] flex-col items-center gap-[36px] px-5 pt-[20px] pb-16 sm:px-10 lg:px-[80px] lg:pb-[88px]">
            <RevealOnScroll>
              <h2 className="text-center text-[26px] font-bold text-[#1e1e24] sm:text-[30px]">
                Tiga Langkah Mudah untuk Memulai
              </h2>
            </RevealOnScroll>

            <ol className="grid w-full gap-6 md:grid-cols-3 lg:gap-[36px]">
              {startSteps.map((step, index) => (
                <li key={step.badge} className="h-full">
                  <RevealOnScroll delayMs={index * 80} className="h-full">
                    <div className="flex h-full flex-col items-start gap-[14px] rounded-[24px] bg-white p-[28px] shadow-[0px_14px_34px_-4px_rgba(36,18,54,0.07),0px_2px_6px_0px_rgba(36,18,54,0.04)] transition-transform duration-200 hover:-translate-y-0.5 lg:min-h-[170px]">
                      <span className="inline-flex items-center rounded-full bg-[#fdf4ff] px-[12px] py-[5px] text-[10px] font-semibold tracking-[0.02em] text-[#6f0d82]">
                        {step.badge}
                      </span>
                      <h3 className="text-[18px] font-bold leading-snug text-[#1e1e24]">
                        {step.title}
                      </h3>
                      <p className="text-[13px] font-normal leading-[1.5] text-[#6b6b76]">
                        {step.description}
                      </p>
                    </div>
                  </RevealOnScroll>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* CTA Section (Figma 503:1141) */}
        <section className="bg-white">
          <div className="mx-auto max-w-[1440px] px-5 pb-16 sm:px-10 lg:px-[80px] lg:pb-[88px]">
            <RevealOnScroll>
              <div className="relative flex min-h-[300px] flex-col items-center justify-center overflow-hidden rounded-[32px] bg-[#9312aa] px-6 py-12 text-center shadow-[0px_14px_34px_-4px_rgba(36,18,54,0.07),0px_2px_6px_0px_rgba(36,18,54,0.04)] sm:px-12 lg:h-[340px] lg:rounded-[36px]">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 overflow-hidden select-none"
                >
                  <div className="absolute top-[-120px] left-[-120px] size-[360px]">
                    <div className="absolute inset-[-26.39%]">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/images/landing/cta-ellipse-1.svg"
                        alt=""
                        width={550}
                        height={550}
                        className="block size-full max-w-none"
                      />
                    </div>
                  </div>
                  <div className="absolute top-[80px] left-[1020px] size-[380px]">
                    <div className="absolute inset-[-25%]">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src="/images/landing/cta-ellipse-2.svg"
                        alt=""
                        width={570}
                        height={570}
                        className="block size-full max-w-none"
                      />
                    </div>
                  </div>
                </div>

                <div className="relative z-10 flex max-w-[680px] flex-col items-center gap-[18px]">
                  <h2 className="text-[28px] font-extrabold leading-[1.2] text-white sm:text-[34px] lg:text-[40px]">
                    Wujudkan kelas yang lebih inklusif
                  </h2>
                  <p className="max-w-[490px] text-[14px] leading-[1.5] text-[#f8dcff] sm:text-[15px]">
                    Mulai sesi RuangSetara Live atau olah materi di Studio dengan subtitle otomatis dan pendamping BISINDO.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-[14px]">
                    <Link
                      href="/register"
                      className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-[#fdfb95] px-[28px] py-[13px] text-[14px] font-bold leading-none text-[#1e1e24] shadow-[0px_10px_22px_-4px_rgba(36,18,54,0.06),0px_2px_6px_0px_rgba(36,18,54,0.03)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#fbf772]"
                    >
                      Mulai sekarang
                    </Link>
                    <a
                      href="#aksesibilitas"
                      className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-white px-[28px] py-[13px] text-[14px] font-semibold leading-none text-[#1e1e24] shadow-[0px_10px_22px_-4px_rgba(36,18,54,0.06),0px_2px_6px_0px_rgba(36,18,54,0.03)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#fdf4ff]"
                    >
                      Pelajari cara kerja
                    </a>
                  </div>
                </div>
              </div>
            </RevealOnScroll>
          </div>
        </section>
      </main>

      {/* Footer (Figma 503:1153) */}
      <footer className="bg-[#faf8fc]">
        <div className="mx-auto flex max-w-[1440px] flex-col gap-[36px] px-5 pt-14 pb-[40px] sm:px-10 lg:px-[80px] lg:pt-[64px]">
          <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-[360px_1fr_1fr_1fr] lg:gap-[64px]">
            <div className="flex flex-col items-start gap-[14px]">
              <Link
                href="/"
                className="inline-flex items-center gap-[10px] rounded-xl"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/landing/icon-f-logo.svg"
                  alt=""
                  aria-hidden="true"
                  width={32}
                  height={32}
                  className="size-[32px] shrink-0"
                />
                <span className="text-[17px] font-bold text-[#1e1e24]">
                  RuangSetara
                </span>
              </Link>
              <p className="text-[13px] leading-[1.5] text-[#6b6b76]">
                Platform belajar inklusif dengan subtitle Bahasa Indonesia otomatis dan visual BISINDO untuk kelas langsung maupun materi rekaman.
              </p>
            </div>

            <div className="flex flex-col gap-[12px]">
              <p className="text-[11px] font-bold text-[#9312aa]">PRODUK</p>
              <ul className="flex flex-col gap-[12px] text-[13px] text-[#6b6b76]">
                <li>
                  <Link href="/live" className="hover:text-[#9312aa]">
                    RuangSetara Live
                  </Link>
                </li>
                <li>
                  <Link href="/studio" className="hover:text-[#9312aa]">
                    RuangSetara Studio
                  </Link>
                </li>
                <li>
                  <a href="#aksesibilitas" className="hover:text-[#9312aa]">
                    Cara Kerja
                  </a>
                </li>
                <li>
                  <a href="#fitur" className="hover:text-[#9312aa]">
                    Cakupan BISINDO
                  </a>
                </li>
              </ul>
            </div>

            <div className="flex flex-col gap-[12px]">
              <p className="text-[11px] font-bold text-[#9312aa]">BANTUAN</p>
              <ul className="flex flex-col gap-[12px] text-[13px] text-[#6b6b76]">
                <li>
                  <a href="#aksesibilitas" className="hover:text-[#9312aa]">
                    Panduan Penggunaan
                  </a>
                </li>
                <li>
                  <a href="#tentang-kami" className="hover:text-[#9312aa]">
                    Pertanyaan Umum
                  </a>
                </li>
                <li>
                  <Link href="/settings" className="hover:text-[#9312aa]">
                    Aksesibilitas
                  </Link>
                </li>
                <li>
                  <a
                    href="mailto:halo@ruangsetara.id"
                    className="hover:text-[#9312aa]"
                  >
                    Hubungi Kami
                  </a>
                </li>
              </ul>
            </div>

            <div className="flex flex-col gap-[12px]">
              <p className="text-[11px] font-bold text-[#9312aa]">
                KONTAK &amp; LEGAL
              </p>
              <ul className="flex flex-col gap-[12px] text-[13px] text-[#6b6b76]">
                <li>
                  <a
                    href="mailto:halo@ruangsetara.id"
                    className="hover:text-[#9312aa]"
                  >
                    halo@ruangsetara.id
                  </a>
                </li>
                <LandingLegalLinks />
              </ul>
            </div>
          </div>

          <div className="h-px w-full bg-[#eae4f0]" />

          <div className="flex flex-col items-start justify-between gap-2 text-[12px] text-[#6b6b76] sm:flex-row sm:items-center">
            <p>© 2026 RuangSetara. Hak cipta dilindungi.</p>
            <p>Dibuat untuk akses belajar yang lebih setara.</p>
          </div>
        </div>
      </footer>
    </div>
  )
}
