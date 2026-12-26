import Link from "next/link"
import { PublicHeader } from "@/components/layout/public-header"
import { ButtonLink, StatusBadge } from "@/components/ui"
import { LIVE_STATUS_LEGEND } from "@/features/fixtures/non-private-samples"

const workflowSteps = [
  {
    number: "01",
    title: "Ucapan bahasa Indonesia dikenali",
    description:
      "Sistem menangkap suara pembicara aktif pada Live atau audio dari file MP4, MP3, dan WAV di Studio lalu membentuk segmen subtitle berwaktu.",
  },
  {
    number: "02",
    title: "Padanan BISINDO dipilih berdasarkan konteks",
    description:
      "Mesin mencocokkan frasa dan kosakata BISINDO yang sudah ditinjau pada ragam rujukan, bukan menyusun gerakan kata demi kata secara kaku.",
  },
  {
    number: "03",
    title: "Posisi netral saat isyarat belum tersedia",
    description:
      "Jika istilah belum memiliki padanan yang andal, avatar tetap pada posisi netral dan subtitle ditampilkan bersama status Teks ditampilkan.",
  },
  {
    number: "04",
    title: "Avatar 3D diputar langsung di perangkat peserta",
    description:
      "Setiap peserta mengatur ukuran avatar, ukuran subtitle, dan suara secara pribadi tanpa mengubah tampilan peserta lain.",
  },
]

const learningRoles = [
  {
    tag: "01",
    role: "Pengajar (guru, dosen, tutor)",
    benefit:
      "Menjelaskan materi lewat suara dan berbagi layar seperti biasa tanpa memilih gerakan isyarat secara manual, lalu menanggapi permintaan Minta Ulang peserta.",
    highlight: "Tanpa pilih gerakan manual",
  },
  {
    tag: "02",
    role: "Peserta Tuli dan kurang dengar",
    benefit:
      "Mengikuti penjelasan melalui avatar 3D BISINDO dan subtitle, memperbesar area tangan serta wajah, dan mengirim Minta Ulang tanpa menyalakan mikrofon.",
    highlight: "Visual isyarat dan Minta Ulang",
  },
  {
    tag: "03",
    role: "Peserta dengar dan hambatan bicara",
    benefit:
      "Mengikuti sesi di ruang yang sama melalui suara, teks, chat, atau angkat tangan, serta dapat menyalakan avatar kapan saja untuk mengenal BISINDO.",
    highlight: "Partisipasi suara atau teks",
  },
  {
    tag: "04",
    role: "Pembelajar mandiri",
    benefit:
      "Mengolah file video MP4 atau audio MP3 dan WAV (maks. 150 MB, 10 menit) di Studio untuk belajar ulang kapan saja dari koleksi pribadi.",
    highlight: "Olah materi kapan saja",
  },
]

export default function HomePage() {
  return (
    <div className="min-h-screen bg-white text-[#333333]">
      <PublicHeader showSectionLinks />

      <main id="konten-utama">
        {/* Hero section aligned with Figma node 535:258 */}
        <section
          id="beranda"
          className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10 lg:py-20"
        >
          <div className="grid items-center gap-10 lg:grid-cols-12 lg:gap-10">
            <div className="space-y-6 lg:col-span-6">
              <h1 className="font-display text-[2.5rem] font-semibold leading-[1.06] tracking-[-0.01em] text-[#333333] sm:text-[3.5rem] lg:text-[4.5rem]">
                Satu Ruang,
                <br />
                Banyak Cara Belajar
              </h1>

              <p className="max-w-xl text-base leading-7 text-[#656565] sm:text-lg">
                Ikuti kelas dan materi dengan subtitle Bahasa Indonesia dan visual BISINDO otomatis, sesuai kebutuhanmu.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <ButtonLink href="/register" variant="primary" size="lg">
                  Daftar Akun
                </ButtonLink>
                <ButtonLink href="/login" variant="soft" size="lg" className="min-w-40">
                  Masuk
                </ButtonLink>
              </div>

              <p className="text-xs leading-relaxed text-[#595959]">
                Atau{" "}
                <Link
                  href="/dashboard"
                  className="font-semibold text-[#9317a8] underline underline-offset-4 hover:text-[#7b128e]"
                >
                  buka pratinjau beranda aplikasi
                </Link>{" "}
                untuk melihat alur Live dan Studio tanpa membuat kelas permanen.
              </p>
            </div>

            <div className="lg:col-span-6">
              <div className="relative aspect-[664/284] w-full overflow-hidden rounded-3xl">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src="/images/hero-inclusivity.png"
                  alt="Ilustrasi lima peserta belajar yang saling merangkul dalam ruang belajar inklusif RuangSetara"
                  width={2000}
                  height={2000}
                  fetchPriority="high"
                  className="h-full w-full object-cover object-center"
                />
              </div>
            </div>
          </div>
        </section>

        {/* Section 1: Dua Cara untuk Belajar (Figma signature frame) */}
        <section
          id="layanan"
          className="mx-auto max-w-[1280px] px-4 pb-12 sm:px-6 sm:pb-16 lg:px-10 lg:pb-20"
        >
          <div className="rounded-3xl border border-[#c7c7c7] bg-white px-6 py-8 sm:px-10 sm:py-10 lg:rounded-[40px] lg:px-12 lg:py-12">
            <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
              <h2 className="font-display text-3xl font-semibold tracking-tight text-[#333333] sm:text-4xl">
                Dua Cara untuk Belajar
              </h2>
              <p className="max-w-md text-sm leading-6 text-[#656565]">
                Satu akun untuk pertemuan langsung maupun pengolahan materi video dan audio secara mandiri.
              </p>
            </div>

            <div className="mt-8 grid gap-6 md:grid-cols-2">
              <article className="flex flex-col justify-between gap-6 rounded-3xl bg-[#f8d3ff] p-6 text-[#333333] sm:p-8 lg:rounded-[36px] lg:p-9">
                <div className="space-y-3">
                  <h3 className="font-display text-2xl font-semibold leading-tight text-[#333333]">
                    RuangSetara Live
                  </h3>
                  <p className="text-[15px] leading-6 text-[#333333]">
                    Buat atau ikuti pertemuan dengan kode sesi untuk maksimal 10 peserta termasuk host. Gunakan avatar 3D BISINDO, subtitle, chat, angkat tangan, dan Minta Ulang dalam satu ruang.
                  </p>
                </div>
                <div>
                  <ButtonLink href="/live" variant="primary" size="sm">
                    Buka RuangSetara Live
                  </ButtonLink>
                </div>
              </article>

              <article className="flex flex-col justify-between gap-6 rounded-3xl bg-[#f8d3ff] p-6 text-[#333333] sm:p-8 lg:rounded-[36px] lg:p-9">
                <div className="space-y-3">
                  <h3 className="font-display text-2xl font-semibold leading-tight text-[#333333]">
                    RuangSetara Studio
                  </h3>
                  <p className="text-[15px] leading-6 text-[#333333]">
                    Unggah video MP4 atau audio MP3 dan WAV berbahasa Indonesia yang kamu miliki izinnya (maks. 150 MB dan 10 menit). Putar ulang hasilnya di koleksi pribadi dengan subtitle dan visual BISINDO yang sinkron.
                  </p>
                </div>
                <div>
                  <ButtonLink href="/studio" variant="outline" size="sm">
                    Buka RuangSetara Studio
                  </ButtonLink>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* Section 2: Cara Kerja (editorial ruled list) */}
        <section
          id="cara-kerja"
          className="border-y border-[#ece6ef] bg-[#f9f7fa]"
        >
          <div className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10 lg:py-20">
            <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
              <h2 className="font-display text-3xl font-semibold tracking-tight text-[#333333] sm:text-4xl">
                Cara kerja penerjemahan BISINDO
              </h2>
              <p className="max-w-md text-sm leading-6 text-[#595959]">
                RuangSetara Live dan Studio memakai satu mesin pengenalan ucapan dan koleksi gerak BISINDO yang sama.
              </p>
            </div>

            <ol className="mt-8 divide-y divide-[#e3dce7] border-y border-[#e3dce7]">
              {workflowSteps.map((step) => (
                <li
                  key={step.number}
                  className="grid gap-3 py-6 md:grid-cols-12 md:items-baseline md:gap-6"
                >
                  <span className="font-display text-2xl font-semibold text-[#9317a8] md:col-span-2">
                    {step.number}
                  </span>
                  <h3 className="text-base font-semibold text-[#333333] md:col-span-4">
                    {step.title}
                  </h3>
                  <p className="text-sm leading-6 text-[#595959] md:col-span-6">
                    {step.description}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Section 3: Belajar Sesuai Kebutuhanmu (balanced 2x2 roles + full-width status strip) */}
        <section
          id="aksesibilitas"
          className="mx-auto max-w-[1280px] px-4 py-12 sm:px-6 sm:py-16 lg:px-10 lg:py-20"
        >
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-end">
            <div className="max-w-2xl space-y-2">
              <h2 className="font-display text-3xl font-semibold tracking-tight text-[#333333] sm:text-4xl">
                Belajar sesuai kebutuhanmu, di ruang yang sama
              </h2>
              <p className="text-sm leading-6 text-[#595959] sm:text-base">
                RuangSetara tidak memisahkan akun berdasarkan status disabilitas dan tidak menggantikan sistem manajemen sekolah.
              </p>
            </div>
            <ButtonLink href="/settings" variant="outline" size="sm">
              Lihat preferensi tampilan
            </ButtonLink>
          </div>

          {/* 2x2 balanced role grid */}
          <div className="mt-8 grid gap-6 md:grid-cols-2">
            {learningRoles.map((item) => (
              <article
                key={item.role}
                className="flex flex-col justify-between gap-4 rounded-3xl border border-[#e3dce7] bg-[#f9f7fa] p-6 sm:p-7"
              >
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <h3 className="font-display text-xl font-semibold text-[#333333]">
                      {item.role}
                    </h3>
                    <span className="font-display text-sm font-semibold text-[#9317a8]">
                      {item.tag}
                    </span>
                  </div>
                  <p className="text-sm leading-6 text-[#595959]">
                    {item.benefit}
                  </p>
                </div>
                <p className="border-t border-[#e3dce7] pt-3 text-xs font-semibold text-[#4b2854]">
                  {item.highlight}
                </p>
              </article>
            ))}
          </div>

          {/* Unified full-width transparency & status strip */}
          <div className="mt-6 rounded-3xl border border-[#e6b9f0] bg-[#fdf4ff] p-6 sm:p-8 lg:rounded-[36px]">
            <div className="grid gap-8 lg:grid-cols-12 lg:items-start">
              <div className="space-y-3 lg:col-span-5">
                <h3 className="font-display text-2xl font-semibold text-[#333333]">
                  Status penerjemahan selalu terbuka
                </h3>
                <p className="text-sm leading-6 text-[#4b2854]">
                  Setiap kondisi penerjemahan ditandai dengan teks dan ikon agar peserta selalu mengetahui keadaan sistem saat sesi berjalan.
                </p>
                <p className="border-t border-[#e6b9f0] pt-3 text-xs leading-5 text-[#4b2854]">
                  RuangSetara memakai BISINDO untuk percakapan kelas dan materi terpilih, bukan SIBI dan bukan pengganti penuh juru bahasa isyarat profesional. Suara pertemuan langsung tidak direkam otomatis, dan unggahan Studio bersifat pribadi.
                </p>
              </div>

              <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
                {LIVE_STATUS_LEGEND.map((item) => (
                  <div
                    key={item.label}
                    className="space-y-1.5 rounded-2xl bg-white p-4"
                  >
                    <StatusBadge tone={item.tone} label={item.label} />
                    <p className="text-xs leading-5 text-[#595959]">
                      {item.meaning}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* Closing action band */}
        <section className="mx-auto max-w-[1280px] px-4 pb-12 sm:px-6 sm:pb-16 lg:px-10 lg:pb-20">
          <div className="flex flex-col items-start justify-between gap-6 rounded-3xl bg-[#f8d3ff] p-6 sm:p-10 md:flex-row md:items-center lg:rounded-[36px] lg:px-12 lg:py-11">
            <div className="max-w-xl space-y-2">
              <h2 className="font-display text-2xl font-semibold text-[#333333] sm:text-3xl">
                Siap memulai sesi belajar yang lebih setara?
              </h2>
              <p className="text-sm leading-6 text-[#333333]">
                Buat akun gratis untuk menjadwalkan pertemuan Live atau mengolah materi video dan audio pertama Anda di Studio.
              </p>
            </div>
            <div className="flex flex-wrap gap-3">
              <ButtonLink href="/register" variant="primary" size="lg">
                Daftar Akun
              </ButtonLink>
              <ButtonLink href="/dashboard" variant="outline" size="lg">
                Buka Beranda
              </ButtonLink>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-[#e3dce7] bg-white">
        <div className="mx-auto flex max-w-[1280px] flex-col gap-4 px-4 py-8 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-10">
          <div className="space-y-1">
            <p className="font-display text-lg font-semibold text-[#9317a8]">
              RuangSetara
            </p>
            <p className="text-xs text-[#595959]">
              Pembelajaran daring inklusif dengan subtitle Bahasa Indonesia dan avatar 3D BISINDO.
            </p>
          </div>
          <nav
            aria-label="Tautan bawah"
            className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-semibold text-[#595959]"
          >
            <Link href="/dashboard" className="py-1 hover:text-[#9317a8]">
              Beranda
            </Link>
            <Link href="/live" className="py-1 hover:text-[#9317a8]">
              Live
            </Link>
            <Link href="/studio" className="py-1 hover:text-[#9317a8]">
              Studio
            </Link>
            <Link href="/settings" className="py-1 hover:text-[#9317a8]">
              Pengaturan
            </Link>
            <Link href="/login" className="py-1 hover:text-[#9317a8]">
              Masuk
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  )
}
