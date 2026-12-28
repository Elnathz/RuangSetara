import type { Metadata } from "next"
import { PrejoinView } from "@/features/live/prejoin-view"

export const metadata: Metadata = {
  title: "Ruang Persiapan Pertemuan - RuangSetara Live",
  description:
    "Periksa kamera, mikrofon, dan preferensi aksesibilitas sebelum bergabung ke sesi RuangSetara Live.",
}

function safeDecodeParam(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

export default async function JoinMeetingPage({
  params,
}: {
  params: Promise<{ code: string }>
}) {
  const { code } = await params
  return <PrejoinView code={safeDecodeParam(code)} />
}
