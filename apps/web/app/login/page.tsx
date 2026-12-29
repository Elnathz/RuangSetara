import type { Metadata } from "next"
import { Suspense } from "react"
import { LoadingState } from "@/components/ui"
import { AuthForm } from "@/features/auth/auth-form"
import { AuthShell } from "@/features/auth/auth-shell"

export const metadata: Metadata = {
  title: "Masuk",
  description: "Masuk ke akun RuangSetara untuk mengikuti Live dan membuka Studio.",
}

export default function LoginPage() {
  return (
    <AuthShell>
      <Suspense
        fallback={
          <div className="w-full rounded-[28px] bg-white p-8 shadow-sm">
            <LoadingState label="Menyiapkan formulir masuk..." rows={3} />
          </div>
        }
      >
        <AuthForm mode="login" />
      </Suspense>
    </AuthShell>
  )
}
