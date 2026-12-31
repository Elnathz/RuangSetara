import type { Metadata } from "next"
import { LiveInstantStartView } from "@/features/live/live-instant-start-view"

export const metadata: Metadata = {
  title: "Mulai Pertemuan Sekarang - RuangSetara Live",
  description:
    "Buat dan mulai sesi pembelajaran RuangSetara Live secara instan dengan kode dan tautan undangan unik.",
}

export default function LiveInstantStartPage() {
  return <LiveInstantStartView />
}
