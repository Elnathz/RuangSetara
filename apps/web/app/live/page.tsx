import type { Metadata } from "next"
import { LiveEntryView } from "@/features/live/live-entry-view"

export const metadata: Metadata = {
  title: "RuangSetara Live",
  description: "Buat, jadwalkan, atau gabung ke pertemuan pembelajaran inklusif berbasis BISINDO.",
}

export default function LivePage() {
  return <LiveEntryView />
}
