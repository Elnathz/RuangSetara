import type { Metadata } from "next"
import { BantuanView } from "@/features/help/bantuan-view"

export const metadata: Metadata = {
  title: "Bantuan & Cakupan BISINDO",
  description:
    "Panduan arti indikator penerjemahan Live, batasan layanan, cakupan kosakata awal BISINDO, dan pertanyaan umum RuangSetara.",
}

export default function BantuanPage() {
  return <BantuanView />
}
