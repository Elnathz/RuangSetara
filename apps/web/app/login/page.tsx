import type { Metadata } from "next"
import { Suspense } from "react"
import { PublicHeader } from "@/components/layout/public-header"
import { LoadingState } from "@/components/ui"
import { AuthForm } from "@/features/auth/auth-form"

export const metadata: Metadata = {
  title: "Masuk",
  description: "Masuk ke akun RuangSetara untuk mengikuti Live dan membuka Studio.",
}

export default function LoginPage() {
  return (
    <div className="min-h-screen bg-[#f6f8fa]">
      <PublicHeader />
      <main
        id="konten-utama"
        className="mx-auto flex max-w-6xl justify-center px-4 py-10 sm:px-6 sm:py-14"
      >
        <Suspense
          fallback={
            <div className="w-full max-w-md">
              <LoadingState label="Menyiapkan formulir masuk..." rows={3} />
            </div>
          }
        >
          <AuthForm mode="login" />
        </Suspense>
      </main>
    </div>
  )
}
