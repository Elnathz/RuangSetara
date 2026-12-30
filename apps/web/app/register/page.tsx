import type { Metadata } from "next"
import { Suspense } from "react"
import { LoadingState } from "@/components/ui"
import { AuthForm } from "@/features/auth/auth-form"
import { AuthShell } from "@/features/auth/auth-shell"

export const metadata: Metadata = {
  title: "Buat Akun",
  description: "Buat akun RuangSetara secara mandiri untuk akses Live dan Studio.",
}

export default function RegisterPage() {
  return (
    <AuthShell compact>
      <Suspense
        fallback={
          <div className="w-full rounded-[28px] bg-white p-8 shadow-sm">
            <LoadingState label="Menyiapkan formulir pendaftaran..." rows={4} />
          </div>
        }
      >
        <AuthForm mode="register" />
      </Suspense>
    </AuthShell>
  )
}
