import Link from "next/link"
import { PublicHeader } from "@/components/layout/public-header"
import {
  ParallaxLayer,
  PointerTiltCard,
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
  "Simpan pribadi & putar ulang sinkron",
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

const highlightTextClass =
  "bg-gradient-to-r from-[#b81fc7] via-[#c7329d] to-[#b26a32] bg-clip-text font-bold text-transparent"

export default function HomePage() {
  return (
    <div className="min-h-screen bg-white text-[#1e1e24]">
      <PublicHeader showSectionLinks />

      <main id="konten-utama">
        {/* Hero Section (Figma 503:982 + layered scroll parallax) */}
        <section
          id="beranda"
          className="relative overflow-hidden bg-[#fcf9ff]"
        >
          {/* Decorative soft radial blurs & dot grid with multi-depth scroll parallax */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 overflow-hidden select-none"
          >
            <ParallaxLayer
              speed={-0.16}
              maxOffset={54}
              className="absolute -top-[140px] -left-[160px]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/landing/hero-ellipse-1.svg"
                alt=""
                width={460}
                height={460}
                className="h-[520px] w-[520px] max-w-none opacity-95"
              />
            </ParallaxLayer>
            <ParallaxLayer
              speed={0.18}
              maxOffset={60}
              className="absolute top-[20px] right-[-100px]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/landing/hero-ellipse-2.svg"
                alt=""
                width={480}
                height={480}
                className="h-[540px] w-[540px] max-w-none opacity-95"
              />
            </ParallaxLayer>
            <ParallaxLayer
              speed={-0.1}
              maxOffset={48}
              className="absolute -top-[320px] right-[-260px]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/landing/hero-ellipse-3.svg"
                alt=""
                width={827}
                height={827}
                className="h-[860px] w-[860px] max-w-none opacity-90"
              />
            </ParallaxLayer>
            <ParallaxLayer
              speed={0.14}
              maxOffset={50}
              className="absolute -bottom-[220px] left-[52%]"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/landing/hero-ellipse-4.svg"
                alt=""
                width={500}
                height={500}
                className="h-[560px] w-[560px] max-w-none opacity-90"
              />
            </ParallaxLayer>
            <ParallaxLayer
              speed={-0.22}
              maxOffset={42}
              className="absolute top-11 right-12 hidden lg:block"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/landing/hero-dots.svg"
                alt=""
                width={160}
                height={120}
                className="h-[120px] w-[160px]"
              />
            </ParallaxLayer>
          </div>

          <div className="relative mx-auto flex max-w-[1440px] flex-col items-center justify-between gap-10 px-5 py-14 sm:px-10 sm:py-16 lg:min-h-[620px] lg:flex-row lg:gap-12 lg:px-20 lg:py-[60px]">
            <div className="flex w-full max-w-[560px] flex-col items-start gap-[22px]">
              <span className="inline-flex items-center rounded-full bg-[#f8dcff] px-3 py-1.5 text-[11px] font-semibold tracking-[0.04em] text-[#6f0d82] shadow-[0_10px_24px_-4px_rgba(36,18,54,0.10)]">
                PLATFORM BELAJAR INKLUSIF
              </span>

              <h1 className="text-[36px] font-bold leading-[1.08] tracking-[-0.02em] text-[#1e1e24] sm:text-[46px] lg:text-[54px]">
                Satu Ruang,
                <br />
                Banyak Cara Belajar
              </h1>

              <p className="text-[15px] font-normal leading-[1.58] text-[#6b6b76] sm:text-[16px]">
                Ikuti kelas langsung maupun materi rekaman dengan subtitle Bahasa Indonesia dan visual BISINDO otomatis, sesuai kebutuhanmu.
              </p>

              <div className="flex flex-wrap items-center gap-3.5 pt-1">
                <Link
                  href="/register"
                  className="inline-flex min-h-12 items-center justify-center rounded-full bg-[#9312aa] px-7 text-[14px] font-semibold text-white shadow-[0_8px_20px_-4px_rgba(147,18,170,0.22)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#7b0e8f] hover:shadow-[0_12px_24px_-4px_rgba(147,18,170,0.32)] active:translate-y-0"
                >
                  Buat Akun
                </Link>
                <Link
                  href="/login"
                  className="inline-flex min-h-12 items-center justify-center rounded-full bg-[#fdf4ff] px-7 text-[14px] font-semibold text-[#9312aa] shadow-[0_10px_22px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.03)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#f8dcff] active:translate-y-0"
                >
                  Masuk
                </Link>
              </div>
            </div>

            <ParallaxLayer
              speed={-0.08}
              maxOffset={32}
              className="w-full max-w-[664px] shrink-0 lg:w-[52%]"
            >
              <PointerTiltCard maxTiltDeg={2.8}>
                <div className="rs-float-slow relative aspect-[664/284] w-full overflow-hidden">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src="/images/landing/hero-illustration.png"
                    alt="Ilustrasi lima peserta belajar yang saling merangkul dalam ruang belajar inklusif RuangSetara"
                    width={2000}
                    height={2000}
                    fetchPriority="high"
                    className="pointer-events-none absolute -top-[67.34%] left-0 h-[233.78%] w-full max-w-none"
                  />
                </div>
              </PointerTiltCard>
            </ParallaxLayer>
          </div>
        </section>

        {/* About Section (Figma 503:1050 + centered gradient highlight copy per user screenshot) */}
        <section id="tentang-kami" className="bg-white">
          <div className="mx-auto flex max-w-[1440px] flex-col items-center gap-10 px-5 py-16 sm:px-10 lg:flex-row lg:gap-16 lg:px-20 lg:py-[88px]">
            <RevealOnScroll className="w-full shrink-0 lg:w-[520px]">
              <ParallaxLayer speed={-0.06} maxOffset={24}>
                <PointerTiltCard maxTiltDeg={3.5}>
                  <div className="group relative flex h-[280px] w-full flex-col justify-end overflow-hidden rounded-[28px] bg-[#fdf4ff] p-5 shadow-[0_14px_34px_-4px_rgba(36,18,54,0.07),0_2px_6px_0_rgba(36,18,54,0.04)] transition-shadow duration-300 hover:shadow-[0_22px_44px_-8px_rgba(36,18,54,0.13)] sm:h-[350px] sm:p-7 lg:h-[388px]">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src="/images/landing/mini-app-preview.png"
                      alt="Ilustrasi laptop menampilkan antarmuka pembelajaran inklusif RuangSetara"
                      width={4096}
                      height={3072}
                      className="pointer-events-none absolute inset-0 h-full w-full object-cover transition-transform duration-500 ease-out group-hover:scale-[1.03]"
                    />
                    <div className="relative z-10 flex flex-wrap items-center gap-2.5">
                      <span className="inline-flex items-center rounded-full bg-white px-3 py-1.5 text-[11px] font-semibold text-[#6f0d82] shadow-[0_10px_24px_-4px_rgba(36,18,54,0.10)] transition-transform duration-200 group-hover:-translate-y-0.5">
                        Live Real-Time
                      </span>
                      <span className="inline-flex items-center rounded-full bg-[#fdfb95] px-3 py-1.5 text-[11px] font-semibold text-[#4a4300] shadow-[0_10px_24px_-4px_rgba(36,18,54,0.10)] transition-transform duration-200 delay-75 group-hover:-translate-y-0.5">
                        Studio Mandiri
                      </span>
                      <span className="inline-flex items-center rounded-full bg-[#f8dcff] px-3 py-1.5 text-[11px] font-semibold text-[#6f0d82] shadow-[0_10px_24px_-4px_rgba(36,18,54,0.10)] transition-transform duration-200 delay-150 group-hover:-translate-y-0.5">
                        Ramah Tuli
                      </span>
                    </div>
                  </div>
                </PointerTiltCard>
              </ParallaxLayer>
            </RevealOnScroll>

            <RevealOnScroll delayMs={120} className="min-w-0 flex-1">
              <h2 className="mx-auto max-w-[660px] text-center text-[22px] font-semibold leading-[1.52] tracking-[-0.01em] text-[#1e1e24] sm:text-[26px] lg:text-[30px]">
                <span className={highlightTextClass}>RuangSetara</span> menjawab
                keterbatasan materi berbasis suara dengan menghadirkan{" "}
                <span className={highlightTextClass}>BISINDO otomatis</span>{" "}
                agar peserta yang mengalami kesulitan mendengar bisa belajar
                bersama dalam{" "}
                <span className={highlightTextClass}>satu ruang</span>.
              </h2>
            </RevealOnScroll>
          </div>
        </section>

        {/* Modes Section (Figma 503:1071) */}
        <section id="fitur" className="bg-white">
          <div className="mx-auto max-w-[1440px] px-5 pt-4 pb-16 sm:px-10 lg:px-20 lg:pt-10 lg:pb-[88px]">
            <RevealOnScroll>
              <div className="flex flex-col gap-7 rounded-[28px] bg-[#fcf9ff] p-6 shadow-[0_14px_34px_-4px_rgba(36,18,54,0.07),0_2px_6px_0_rgba(36,18,54,0.04)] sm:p-8 lg:rounded-[32px] lg:p-10">
                <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
                  <h2 className="text-[26px] font-bold tracking-[-0.01em] text-[#1e1e24] lg:text-[30px]">
                    Dua Mode Belajar
                  </h2>
                  <p className="max-w-[330px] text-[13px] leading-[1.5] text-[#6b6b76] md:text-right">
                    Satu akun untuk pertemuan langsung maupun pengolahan materi video dan audio secara mandiri.
                  </p>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  {/* RuangSetara Live card */}
                  <article className="flex flex-col justify-between gap-4 rounded-[24px] bg-[#f8dcff] px-6 py-7 shadow-[0_10px_22px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.03)] transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_18px_36px_-8px_rgba(147,18,170,0.18)] sm:px-8 sm:py-[30px]">
                    <div className="space-y-4">
                      <div className="space-y-2.5">
                        <h3 className="text-[22px] font-bold text-[#1e1e24] sm:text-[24px]">
                          RuangSetara Live
                        </h3>
                        <p className="text-[14px] leading-[1.45] text-[#1e1e24]">
                          Gabung pakai kode kelas. Avatar, subtitle, dan chat dalam satu ruang.
                        </p>
                      </div>

                      <ul className="space-y-[9px]">
                        {liveBullets.map((item) => (
                          <li key={item} className="flex items-center gap-2.5">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src="/images/landing/icon-chk.svg"
                              alt=""
                              aria-hidden="true"
                              width={16}
                              height={16}
                              className="h-4 w-4 shrink-0"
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
                        className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#9312aa] px-[22px] text-[13px] font-semibold text-white shadow-[0_8px_20px_-4px_rgba(147,18,170,0.22)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#7b0e8f]"
                      >
                        Mulai Live
                      </Link>
                    </div>
                  </article>

                  {/* RuangSetara Studio card */}
                  <article className="flex flex-col justify-between gap-4 rounded-[24px] bg-[#fdfb95] px-6 py-7 shadow-[0_10px_22px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.03)] transition-all duration-300 hover:-translate-y-1 hover:shadow-[0_18px_36px_-8px_rgba(74,67,0,0.16)] sm:px-8 sm:py-[30px]">
                    <div className="space-y-4">
                      <div className="space-y-2.5">
                        <h3 className="text-[22px] font-bold text-[#1e1e24] sm:text-[24px]">
                          RuangSetara Studio
                        </h3>
                        <p className="text-[14px] leading-[1.45] text-[#1e1e24]">
                          Unggah video atau audio. Putar ulang dengan subtitle dan BISINDO.
                        </p>
                      </div>

                      <ul className="space-y-[9px]">
                        {studioBullets.map((item) => (
                          <li key={item} className="flex items-center gap-2.5">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src="/images/landing/icon-chk.svg"
                              alt=""
                              aria-hidden="true"
                              width={16}
                              height={16}
                              className="h-4 w-4 shrink-0"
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
                        className="inline-flex min-h-11 items-center justify-center rounded-full bg-white px-[22px] text-[13px] font-semibold text-[#1e1e24] shadow-[0_10px_22px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.03)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#fdf4ff]"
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

        {/* Steps Section: Tiga Langkah Mudah untuk Memulai */}
        <section id="aksesibilitas" className="bg-white">
          <div className="mx-auto flex max-w-[1440px] flex-col items-center gap-9 px-5 pt-5 pb-16 sm:px-10 lg:px-20 lg:pb-[88px]">
            <RevealOnScroll>
              <h2 className="text-center text-[26px] font-bold tracking-[-0.01em] text-[#1e1e24] sm:text-[30px]">
                Tiga Langkah Mudah untuk Memulai
              </h2>
            </RevealOnScroll>

            <ol className="grid w-full gap-6 md:grid-cols-3">
              {startSteps.map((step, index) => (
                <li key={step.badge} className="h-full">
                  <RevealOnScroll delayMs={index * 100} className="h-full">
                    <div className="flex h-full flex-col items-start gap-3.5 rounded-[28px] border border-[#d6d0dc] bg-white p-7 shadow-[0_14px_30px_-10px_rgba(36,18,54,0.08)] transition-all duration-300 hover:-translate-y-1 hover:border-[#c89ae0] hover:shadow-[0_20px_36px_-10px_rgba(147,18,170,0.14)]">
                      <span className="inline-flex items-center rounded-full bg-[#f8dcff] px-3.5 py-1.5 text-[10px] font-bold tracking-[0.04em] text-[#6f0d82]">
                        {step.badge}
                      </span>
                      <h3 className="text-[18px] font-bold leading-snug text-[#1e1e24]">
                        {step.title}
                      </h3>
                      <p className="text-[13px] leading-[1.55] text-[#6b6b76]">
                        {step.description}
                      </p>
                    </div>
                  </RevealOnScroll>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* CTA Section (Figma 503:1141 + parallax decorative glows) */}
        <section className="bg-white">
          <div className="mx-auto max-w-[1440px] px-5 pb-16 sm:px-10 lg:px-20 lg:pb-[88px]">
            <RevealOnScroll>
              <div className="relative flex min-h-[300px] flex-col items-center justify-center overflow-hidden rounded-[32px] bg-[#9312aa] px-6 py-12 text-center shadow-[0_14px_34px_-4px_rgba(36,18,54,0.07),0_2px_6px_0_rgba(36,18,54,0.04)] sm:px-12 lg:min-h-[340px] lg:rounded-[36px]">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 overflow-hidden select-none"
                >
                  <ParallaxLayer
                    speed={-0.14}
                    maxOffset={40}
                    className="absolute -top-[140px] -left-[140px]"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src="/images/landing/cta-ellipse-1.svg"
                      alt=""
                      width={360}
                      height={360}
                      className="h-[420px] w-[420px] max-w-none"
                    />
                  </ParallaxLayer>
                  <ParallaxLayer
                    speed={0.14}
                    maxOffset={40}
                    className="absolute -right-[110px] -bottom-[140px]"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src="/images/landing/cta-ellipse-2.svg"
                      alt=""
                      width={380}
                      height={380}
                      className="h-[440px] w-[440px] max-w-none"
                    />
                  </ParallaxLayer>
                </div>

                <div className="relative z-10 flex max-w-[680px] flex-col items-center gap-[18px]">
                  <h2 className="text-[28px] font-extrabold leading-[1.18] tracking-[-0.015em] text-white sm:text-[34px] lg:text-[40px]">
                    Wujudkan kelas yang lebih inklusif
                  </h2>
                  <p className="max-w-[500px] text-[14px] leading-[1.55] text-[#f8dcff] sm:text-[15px]">
                    Mulai sesi RuangSetara Live atau olah materi di Studio dengan subtitle otomatis dan pendamping BISINDO.
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-3.5 pt-1">
                    <Link
                      href="/register"
                      className="inline-flex min-h-12 items-center justify-center rounded-full bg-[#fdfb95] px-7 text-[14px] font-bold text-[#1e1e24] shadow-[0_10px_22px_-4px_rgba(36,18,54,0.08)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#fbf772]"
                    >
                      Mulai sekarang
                    </Link>
                    <a
                      href="#aksesibilitas"
                      className="inline-flex min-h-12 items-center justify-center rounded-full bg-white px-7 text-[14px] font-semibold text-[#1e1e24] shadow-[0_10px_22px_-4px_rgba(36,18,54,0.08)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#fdf4ff]"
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
        <div className="mx-auto flex max-w-[1440px] flex-col gap-9 px-5 pt-14 pb-10 sm:px-10 lg:px-20 lg:pt-16">
          <div className="grid gap-10 md:grid-cols-2 lg:grid-cols-[minmax(0,360px)_1fr_1fr_1fr] lg:gap-16">
            <div className="flex flex-col items-start gap-3.5">
              <Link
                href="/"
                className="inline-flex items-center gap-2.5 rounded-xl"
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/landing/icon-f-logo.svg"
                  alt=""
                  aria-hidden="true"
                  width={32}
                  height={32}
                  className="h-8 w-8 shrink-0"
                />
                <span className="text-[17px] font-bold text-[#1e1e24]">
                  RuangSetara
                </span>
              </Link>
              <p className="text-[13px] leading-[1.55] text-[#6b6b76]">
                Platform belajar inklusif dengan subtitle Bahasa Indonesia otomatis dan visual BISINDO untuk kelas langsung maupun materi rekaman.
              </p>
            </div>

            <div className="flex flex-col gap-3">
              <p className="text-[11px] font-bold tracking-[0.04em] text-[#9312aa]">
                PRODUK
              </p>
              <ul className="space-y-2.5 text-[13px] text-[#6b6b76]">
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
                  <Link href="/dashboard" className="hover:text-[#9312aa]">
                    Beranda Aplikasi
                  </Link>
                </li>
              </ul>
            </div>

            <div className="flex flex-col gap-3">
              <p className="text-[11px] font-bold tracking-[0.04em] text-[#9312aa]">
                BANTUAN
              </p>
              <ul className="space-y-2.5 text-[13px] text-[#6b6b76]">
                <li>
                  <a href="#tentang-kami" className="hover:text-[#9312aa]">
                    Tentang RuangSetara
                  </a>
                </li>
                <li>
                  <a href="#fitur" className="hover:text-[#9312aa]">
                    Mode Belajar
                  </a>
                </li>
                <li>
                  <Link href="/settings" className="hover:text-[#9312aa]">
                    Pengaturan Aksesibilitas
                  </Link>
                </li>
                <li>
                  <Link href="/login" className="hover:text-[#9312aa]">
                    Masuk Akun
                  </Link>
                </li>
              </ul>
            </div>

            <div className="flex flex-col gap-3">
              <p className="text-[11px] font-bold tracking-[0.04em] text-[#9312aa]">
                KONTAK &amp; PRIVASI
              </p>
              <ul className="space-y-2.5 text-[13px] text-[#6b6b76]">
                <li>
                  <a
                    href="mailto:halo@ruangsetara.id"
                    className="hover:text-[#9312aa]"
                  >
                    halo@ruangsetara.id
                  </a>
                </li>
                <li className="text-[12px] leading-[1.5] text-[#6b6b76]">
                  Pertemuan langsung tidak direkam otomatis. Unggahan Studio disimpan pribadi untuk pemilik akun.
                </li>
                <li className="text-[12px] leading-[1.5] text-[#6b6b76]">
                  RuangSetara adalah alat bantu aksesibilitas belajar dan tidak menggantikan peran Juru Bahasa Isyarat (JBI) profesional.
                </li>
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
