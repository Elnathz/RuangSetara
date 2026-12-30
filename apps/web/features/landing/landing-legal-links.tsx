"use client"

import { useState } from "react"
import { Button, Dialog } from "@/components/ui"

type LegalModalKind = "privacy" | "terms" | null

export function LandingLegalLinks() {
  const [openModal, setOpenModal] = useState<LegalModalKind>(null)

  return (
    <>
      <li>
        <button
          type="button"
          onClick={() => setOpenModal("privacy")}
          className="cursor-pointer text-left text-[13px] font-normal text-[#6b6b76] transition-colors hover:text-[#9312aa] focus-visible:rounded-md"
        >
          Kebijakan Privasi
        </button>
      </li>
      <li>
        <button
          type="button"
          onClick={() => setOpenModal("terms")}
          className="cursor-pointer text-left text-[13px] font-normal text-[#6b6b76] transition-colors hover:text-[#9312aa] focus-visible:rounded-md"
        >
          Syarat &amp; Ketentuan
        </button>
      </li>

      <Dialog
        open={openModal === "privacy"}
        onClose={() => setOpenModal(null)}
        title="Kebijakan Privasi RuangSetara"
        description="Ringkasan pengelolaan data akun, pertemuan Live, dan unggahan Studio."
        footer={
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => setOpenModal(null)}
          >
            Mengerti
          </Button>
        }
      >
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-[#52525b]">
          <li>
            Pertemuan langsung pada RuangSetara Live tidak direkam otomatis dan transkrip ucapan tidak disimpan permanen setelah sesi selesai.
          </li>
          <li>
            Berkas media (MP4, MP3, WAV) yang diunggah ke RuangSetara Studio disimpan secara pribadi untuk pemilik akun. Saat dihapus, materi langsung dikeluarkan dari daftar dan aksesnya ditutup, kemudian pembersihan berkas fisik diproses bertahap di server.
          </li>
          <li>
            Preferensi aksesibilitas (ukuran subtitle, ukuran avatar, dan pilihan karakter) bersifat pribadi dan tidak mengubah tampilan peserta lain.
          </li>
        </ul>
      </Dialog>

      <Dialog
        open={openModal === "terms"}
        onClose={() => setOpenModal(null)}
        title="Syarat & Ketentuan Penggunaan"
        description="Batasan layanan alat bantu aksesibilitas belajar RuangSetara."
        footer={
          <Button
            type="button"
            variant="primary"
            size="sm"
            onClick={() => setOpenModal(null)}
          >
            Mengerti
          </Button>
        }
      >
        <ul className="list-disc space-y-2 pl-5 text-sm leading-relaxed text-[#52525b]">
          <li>
            RuangSetara adalah alat bantu aksesibilitas belajar berbasis subtitle Bahasa Indonesia dan avatar 3D BISINDO, dan tidak menggantikan peran Juru Bahasa Isyarat (JBI) profesional.
          </li>
          <li>
            Pengguna bertanggung jawab memastikan materi audio atau video yang diunggah ke Studio memiliki izin penggunaan yang sah.
          </li>
          <li>
            Ketika padanan isyarat belum tersedia pada pustaka yang lolos tinjauan, sistem akan menampilkan subtitle Bahasa Indonesia secara jujur dengan avatar pada posisi netral.
          </li>
        </ul>
      </Dialog>
    </>
  )
}
