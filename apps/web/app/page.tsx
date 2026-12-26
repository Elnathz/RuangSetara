import Link from "next/link"
import { PublicHeader } from "@/components/layout/public-header"
import {
  AccessibilityIcon,
  ButtonLink,
  CaptionIcon,
  Card,
  RepeatHandIcon,
  StatusBadge,
  StudioFilmIcon,
  UploadIcon,
  VideoLiveIcon,
} from "@/components/ui"
import { LIVE_STATUS_LEGEND } from "@/features/fixtures/non-private-samples"

export default function HomePage() {
  return (
    <div className="min-h-screen bg-[#f6f8fa] text-[#17314a]">
      <PublicHeader showSectionLinks />

      <main id="konten-utama">
        {/* Hero */}
        <section className="border-b border-[#d5dfe8] bg-white">
          <div className="mx-auto grid max-w-6xl gap-10 px-4 py-12 sm:px-6 lg:grid-cols-12 lg:items-center lg:py-16">
            <div className="space-y-6 lg:col-span-7">
              <p className="inline-flex items-center gap-2 rounded-md border border-[#99d8cf] bg-[#e6f6f3] px-3 py-1.5 text-xs font-semibold text-[#115e59]">
                <AccessibilityIcon className="h-4 w-4 shrink-0" />
                <span>Pembelajaran daring inklusif berbasis BISINDO</span>
              </p>

              <h1 className="text-3xl font-bold leading-tight tracking-tight text-[#17314a] sm:text-4xl lg:text-[2.65rem]">
                Ikuti kelas langsung dan olah video belajar dengan subtitle serta avatar 3D BISINDO.
              </h1>

              <p className="max-w-2xl text-base leading-relaxed text-[#4a6075] sm:text-lg">
                RuangSetara membantu pengajar, peserta Tuli, peserta dengar, dan pembelajar mandiri berada di ruang belajar yang sama. Ucapan bahasa Indonesia diolah menjadi teks dan rangkaian visual BISINDO tanpa mengharuskan pengajar mengatur gerakan satu per satu.
              </p>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <ButtonLink href="/register" variant="primary" size="lg">
                  Daftar akun RuangSetara
                </ButtonLink>
                <ButtonLink href="/dashboard" variant="outline" size="lg">
                  Lihat beranda aplikasi
                </ButtonLink>
              </div>

              <p className="text-xs leading-relaxed text-[#4a6075]">
                Pengaturan avatar dan subtitle bersifat pribadi. Anda tidak perlu mengisi status disabilitas atau membuat kelas permanen untuk mulai belajar.
              </p>
            </div>

            {/* Product overview panel */}
            <div className="lg:col-span-5">
              <Card tone="tinted" padding="md" className="space-y-5">
                <div className="space-y-1">
                  <p className="text-xs font-semibold uppercase tracking-wide text-[#115e59]">
                    Dua layanan dalam satu akun
                  </p>
                  <h2 className="text-lg font-bold text-[#17314a]">
                    Satu mesin penerjemahan untuk dua situasi belajar
                  </h2>
                </div>

                <div className="space-y-3">
                  <div className="flex items-start gap-3 rounded-xl border border-[#b5e4dc] bg-white p-3.5">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#e6f6f3] text-[#0f766e]">
                      <VideoLiveIcon className="h-5 w-5" />
                    </span>
                    <div className="space-y-0.5">
                      <p className="text-sm font-bold text-[#17314a]">RuangSetara Live</p>
                      <p className="text-xs leading-relaxed text-[#4a6075]">
                        Pertemuan daring hingga 10 peserta dengan subtitle langsung, avatar BISINDO, dan tombol Minta Ulang.
                      </p>
                    </div>
                  </div>

                  <div className="flex items-start gap-3 rounded-xl border border-[#b5e4dc] bg-white p-3.5">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#e6f6f3] text-[#0f766e]">
                      <StudioFilmIcon className="h-5 w-5" />
                    </span>
                    <div className="space-y-0.5">
                      <p className="text-sm font-bold text-[#17314a]">RuangSetara Studio</p>
                      <p className="text-xs leading-relaxed text-[#4a6075]">
                        Unggah video MP4 atau audio MP3 dan WAV (maks. 150 MB, 10 menit) untuk diputar ulang bersama visual BISINDO.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="border-t border-[#bfe5df] pt-4">
                  <p className="text-xs font-semibold text-[#115e59]">
                    Status penerjemahan selalu terbuka bagi pengguna:
                  </p>
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {LIVE_STATUS_LEGEND.slice(0, 4).map((item) => (
                      <StatusBadge
                        key={item.label}
                        tone={item.tone}
                        label={item.label}
                      />
                    ))}
                  </div>
                </div>
              </Card>
            </div>
          </div>
        </section>

        {/* Two core services */}
        <section id="layanan" className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:py-16">
          <div className="max-w-2xl space-y-2">
            <h2 className="text-2xl font-bold tracking-tight text-[#17314a] sm:text-3xl">
              Fokus pada akses materi, bukan administrasi kelas
            </h2>
            <p className="text-sm leading-relaxed text-[#4a6075] sm:text-base">
              RuangSetara melengkapi cara belajar yang sudah ada tanpa menambah beban pengelolaan tugas, rapor, atau kelas permanen.
            </p>
          </div>

          <div className="mt-8 grid gap-6 lg:grid-cols-12">
            <Card padding="lg" className="flex flex-col justify-between gap-6 lg:col-span-7">
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#0f766e] text-white">
                    <VideoLiveIcon className="h-5 w-5" />
                  </span>
                  <div>
                    <h3 className="text-lg font-bold text-[#17314a]">RuangSetara Live</h3>
                    <p className="text-xs font-medium text-[#4a6075]">
                      Pertemuan mandiri dengan tautan atau kode sesi
                    </p>
                  </div>
                </div>

                <p className="text-sm leading-relaxed text-[#334155]">
                  Host membuat atau menjadwalkan pertemuan dan membagikan kode sesi. Peserta masuk ke ruang yang sama dengan tampilan kamera, berbagi layar, chat teks, angkat tangan, subtitle otomatis, dan avatar 3D BISINDO.
                </p>

                <dl className="grid gap-3 border-t border-[#e2eaf1] pt-4 sm:grid-cols-2">
                  <div className="space-y-1">
                    <dt className="flex items-center gap-1.5 text-xs font-bold text-[#17314a]">
                      <RepeatHandIcon className="h-4 w-4 text-[#0f766e]" />
                      <span>Minta Ulang (Smart Repeat)</span>
                    </dt>
                    <dd className="text-xs leading-relaxed text-[#4a6075]">
                      Peserta dapat meminta pengulangan bagian penjelasan terakhir kepada host tanpa harus menyalakan mikrofon.
                    </dd>
                  </div>
                  <div className="space-y-1">
                    <dt className="flex items-center gap-1.5 text-xs font-bold text-[#17314a]">
                      <CaptionIcon className="h-4 w-4 text-[#0f766e]" />
                      <span>Preferensi pribadi per peserta</span>
                    </dt>
                    <dd className="text-xs leading-relaxed text-[#4a6075]">
                      Ukuran subtitle, tampilan avatar, dan suara diatur sendiri tanpa mengubah tampilan peserta lain.
                    </dd>
                  </div>
                </dl>
              </div>

              <div>
                <ButtonLink href="/live" variant="secondary" size="sm">
                  Buka halaman Live
                </ButtonLink>
              </div>
            </Card>

            <Card tone="muted" padding="lg" className="flex flex-col justify-between gap-6 lg:col-span-5">
              <div className="space-y-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#17314a] text-white">
                    <UploadIcon className="h-5 w-5" />
                  </span>
                  <div>
                    <h3 className="text-lg font-bold text-[#17314a]">RuangSetara Studio</h3>
                    <p className="text-xs font-medium text-[#4a6075]">
                      Pengolahan video dan audio mandiri
                    </p>
                  </div>
                </div>

                <p className="text-sm leading-relaxed text-[#334155]">
                  Siapa saja yang memiliki akun dapat mengunggah video MP4 atau audio MP3 dan WAV berbahasa Indonesia. Hasil disimpan di koleksi pribadi dengan pemutar yang menyelaraskan waktu media, subtitle, dan gerakan avatar.
                </p>

                <ul className="space-y-2 border-t border-[#cbd5e1] pt-4 text-xs leading-relaxed text-[#334155]">
                  <li>Batas unggahan awal: 150 MB dan durasi maksimal 10 menit per file.</li>
                  <li>Satu pekerjaan pemrosesan aktif per akun agar layanan tetap stabil.</li>
                  <li>File asli dan hasil pengolahan bersifat pribadi secara bawaan.</li>
                </ul>
              </div>

              <div>
                <ButtonLink href="/studio" variant="outline" size="sm">
                  Buka halaman Studio
                </ButtonLink>
              </div>
            </Card>
          </div>
        </section>

        {/* How it works */}
        <section id="cara-kerja" className="border-y border-[#d5dfe8] bg-white">
          <div className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:py-16">
            <div className="max-w-2xl space-y-2">
              <h2 className="text-2xl font-bold tracking-tight text-[#17314a]">
                Alur penerjemahan ucapan ke BISINDO
              </h2>
              <p className="text-sm leading-relaxed text-[#4a6075]">
                Live dan Studio berbagi satu mesin pengenalan ucapan dan kamus gerak BISINDO yang sama.
              </p>
            </div>

            <ol className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
              {[
                {
                  step: "Langkah 1",
                  title: "Kenali ucapan",
                  body: "Suara pembicara aktif pada Live atau audio dari file Studio diubah menjadi segmen teks bahasa Indonesia berwaktu.",
                },
                {
                  step: "Langkah 2",
                  title: "Pilih padanan BISINDO",
                  body: "Mesin mencocokkan frasa dan kosakata yang telah ditinjau pada ragam rujukan, bukan menerjemahkan kata per kata secara kaku.",
                },
                {
                  step: "Langkah 3",
                  title: "Tangani istilah tanpa padanan",
                  body: "Jika isyarat tidak tersedia atau meragukan, avatar berhenti pada posisi netral dan subtitle tetap tampil dengan status Teks ditampilkan.",
                },
                {
                  step: "Langkah 4",
                  title: "Tampilkan di browser",
                  body: "Avatar 3D digerakkan langsung pada perangkat pengguna mengikuti waktu penjelasan sehingga ukuran dan karakter dapat disesuaikan pribadi.",
                },
              ].map((item) => (
                <li
                  key={item.step}
                  className="rounded-xl border border-[#d5dfe8] bg-[#f8fafc] p-5"
                >
                  <p className="text-xs font-bold text-[#0f766e]">{item.step}</p>
                  <h3 className="mt-1.5 text-base font-bold text-[#17314a]">
                    {item.title}
                  </h3>
                  <p className="mt-2 text-xs leading-relaxed text-[#4a6075]">
                    {item.body}
                  </p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        {/* Honest scope & limitations */}
        <section id="cakupan" className="mx-auto max-w-6xl px-4 py-12 sm:px-6 lg:py-16">
          <Card padding="lg" className="grid gap-8 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-5">
              <h2 className="text-2xl font-bold tracking-tight text-[#17314a]">
                Cakupan dan batasan yang perlu diketahui
              </h2>
              <p className="text-sm leading-relaxed text-[#4a6075]">
                RuangSetara dirancang sebagai alat bantu akses belajar yang jujur terhadap kondisi penerjemahan saat ini.
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:col-span-7">
              <div className="rounded-xl border border-[#e2eaf1] bg-[#f8fafc] p-4">
                <h3 className="text-sm font-bold text-[#17314a]">
                  Menggunakan BISINDO, bukan SIBI
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#4a6075]">
                  Pengembangan awal memprioritaskan percakapan kelas umum dan contoh materi pelajaran yang telah ditinjau, bukan seluruh ragam daerah sekaligus.
                </p>
              </div>
              <div className="rounded-xl border border-[#e2eaf1] bg-[#f8fafc] p-4">
                <h3 className="text-sm font-bold text-[#17314a]">
                  Tidak menebak gerakan palsu
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#4a6075]">
                  Bagian tanpa padanan isyarat yang sah tidak diganti dengan gerakan acak. Subtitle tetap tersedia sejauh ucapan dapat dikenali.
                </p>
              </div>
              <div className="rounded-xl border border-[#e2eaf1] bg-[#f8fafc] p-4">
                <h3 className="text-sm font-bold text-[#17314a]">
                  Bukan pengganti juru bahasa isyarat
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#4a6075]">
                  Untuk pembahasan yang kompleks atau konteks khusus, pendampingan juru bahasa isyarat profesional tetap diperlukan.
                </p>
              </div>
              <div className="rounded-xl border border-[#e2eaf1] bg-[#f8fafc] p-4">
                <h3 className="text-sm font-bold text-[#17314a]">
                  Privasi materi dan suara
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[#4a6075]">
                  Suara pada pertemuan langsung tidak otomatis disimpan sebagai rekaman permanen, dan unggahan Studio bersifat pribadi secara bawaan.
                </p>
              </div>
            </div>
          </Card>
        </section>
      </main>

      <footer className="border-t border-[#d5dfe8] bg-white">
        <div className="mx-auto flex max-w-6xl flex-col gap-4 px-4 py-8 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <div className="space-y-1">
            <p className="text-sm font-bold text-[#17314a]">RuangSetara</p>
            <p className="text-xs text-[#4a6075]">
              Platform pembelajaran daring inklusif berbasis BISINDO otomatis.
            </p>
          </div>
          <nav aria-label="Tautan bawah" className="flex flex-wrap gap-4 text-xs font-semibold text-[#334155]">
            <Link href="/dashboard" className="hover:text-[#0f766e]">
              Beranda
            </Link>
            <Link href="/live" className="hover:text-[#0f766e]">
              Live
            </Link>
            <Link href="/studio" className="hover:text-[#0f766e]">
              Studio
            </Link>
            <Link href="/settings" className="hover:text-[#0f766e]">
              Pengaturan
            </Link>
            <Link href="/login" className="hover:text-[#0f766e]">
              Masuk
            </Link>
          </nav>
        </div>
      </footer>
    </div>
  )
}
