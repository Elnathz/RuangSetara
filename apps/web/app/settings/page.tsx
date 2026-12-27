import type { Metadata } from "next"
import { SettingsForm } from "@/features/auth/settings-form"

export const metadata: Metadata = {
  title: "Pengaturan",
  description: "Kelola profil dasar dan preferensi aksesibilitas RuangSetara.",
}

export default function SettingsPage() {
  return <SettingsForm />
}
