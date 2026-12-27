import type { Metadata } from "next"
import { DashboardView } from "@/features/dashboard/dashboard-view"

export const metadata: Metadata = {
  title: "Beranda",
  description: "Akses cepat ke RuangSetara Live dan RuangSetara Studio.",
}

export default function DashboardPage() {
  return <DashboardView />
}
