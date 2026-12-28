import type { Metadata } from "next"
import { LiveRoomView } from "@/features/live/live-room-view"
import type { LiveRole } from "@/features/live/contracts"

export const metadata: Metadata = {
  title: "Ruang Pertemuan - RuangSetara Live",
  description:
    "Ruang pertemuan langsung inklusif dengan subtitle bahasa Indonesia, slot avatar 3D BISINDO, chat, angkat tangan, dan Minta Ulang.",
}

function safeDecodeParam(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export default async function LiveRoomPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ code?: string; role?: string }>
}) {
  const { id } = await params
  const resolvedSearch = await searchParams
  const initialRole: LiveRole =
    resolvedSearch.role === "participant" ? "participant" : "host"

  return (
    <LiveRoomView
      meetingId={safeDecodeParam(id)}
      code={resolvedSearch.code}
      initialRole={initialRole}
    />
  )
}
