import type { Metadata } from "next"
import { Suspense } from "react"
import { PublicHeader } from "@/components/layout/public-header"
import { LoadingState } from "@/components/ui"
import { AuthForm } from "@/features/auth/auth-form"

export const metadata: Metadata = {
  title: "Daftar Akun",
  description: "Buat akun RuangSetara secara mandiri untuk akses Live dan Studio.",
}

export default function RegisterPage() {
  return (
    <div className="min-h-screen bg-[#f9f7fa]">
      <PublicHeader />
      <main
        id="konten-utama"
        className="mx-auto flex max-w-6xl justify-center px-4 py-10 sm:px-6 sm:py-14"
      >
        <Suspense
          fallback={
            <div className="w-full max-w-md">
              <LoadingState label="Menyiapkan formulir pendaftaran..." rows={4} />
            </div>
          }
        >
          <AuthForm mode="register" />
        </Suspense>
      </main>
    </div>
  )
}
