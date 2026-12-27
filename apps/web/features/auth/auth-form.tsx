"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useState, type FormEvent } from "react"
import { Alert, Button, Card, InputField } from "@/components/ui"

export interface AuthFormProps {
  mode: "login" | "register"
}

const INTERNAL_ORIGIN = "https://ruangsetara.internal"
const ALLOWED_EXACT_RETURN_PATHS = new Set([
  "/",
  "/dashboard",
  "/live",
  "/studio",
  "/settings",
])
const ALLOWED_DYNAMIC_RETURN_PATTERNS = [
  /^\/join\/[A-Za-z0-9_-]{4,64}$/,
  /^\/live\/[A-Za-z0-9_-]{1,64}$/,
  /^\/studio\/[A-Za-z0-9_-]{1,64}$/,
]

function sanitizeReturnTo(raw: string | null): string {
  if (!raw) return "/dashboard"
  const trimmed = raw.trim()
  if (
    !trimmed.startsWith("/") ||
    trimmed.startsWith("//") ||
    trimmed.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(trimmed)
  ) {
    return "/dashboard"
  }

  try {
    const parsed = new URL(trimmed, INTERNAL_ORIGIN)
    if (parsed.origin !== INTERNAL_ORIGIN) return "/dashboard"
    if (parsed.username || parsed.password) return "/dashboard"

    const pathname = parsed.pathname
    const isAllowed =
      ALLOWED_EXACT_RETURN_PATHS.has(pathname) ||
      ALLOWED_DYNAMIC_RETURN_PATTERNS.some((pattern) => pattern.test(pathname))

    if (!isAllowed) return "/dashboard"

    return `${pathname}${parsed.search}${parsed.hash}`
  } catch {
    return "/dashboard"
  }
}

interface FieldErrors {
  name?: string
  email?: string
  password?: string
  confirmPassword?: string
}

export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const returnTo = sanitizeReturnTo(searchParams.get("returnTo"))

  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [submitting, setSubmitting] = useState(false)
  const [statusMessage, setStatusMessage] = useState<{
    tone: "info" | "error"
    title: string
    description: string
  } | null>(null)

  const isRegister = mode === "register"

  function validate(): FieldErrors {
    const errors: FieldErrors = {}
    const trimmedEmail = email.trim()

    if (isRegister) {
      const trimmedName = name.trim()
      if (!trimmedName) {
        errors.name = "Nama tampilan wajib diisi."
      } else if (trimmedName.length > 80) {
        errors.name = "Nama maksimal 80 karakter."
      }
    }

    if (!trimmedEmail) {
      errors.email = "Alamat email wajib diisi."
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      errors.email = "Format alamat email belum sesuai."
    }

    if (!password) {
      errors.password = "Kata sandi wajib diisi."
    } else if (password.length < 8) {
      errors.password = "Kata sandi minimal 8 karakter."
    }

    if (isRegister && confirmPassword !== password) {
      errors.confirmPassword = "Konfirmasi kata sandi tidak sama."
    }

    return errors
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setStatusMessage(null)

    const errors = validate()
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) {
      return
    }

    setSubmitting(true)
    // TODO(S2-06): Sambungkan ke POST /api/v1/auth/login dan POST /api/v1/auth/signup setelah S1-13 selesai.
    window.setTimeout(() => {
      setSubmitting(false)
      setStatusMessage({
        tone: "info",
        title: "Validasi formulir berhasil (pratinjau UI S1-15)",
        description:
          "Layanan autentikasi Supabase sedang disiapkan pada WBS S1-13 dan akan dihubungkan di S2-06. Anda tetap dapat meninjau tampilan beranda sekarang.",
      })
    }, 300)
  }

  return (
    <Card padding="lg" radius="large" className="w-full max-w-md space-y-6">
      <div className="space-y-1.5">
        <h1 className="font-display text-3xl font-semibold tracking-tight text-[#333333]">
          {isRegister ? "Daftar Akun RuangSetara" : "Masuk ke RuangSetara"}
        </h1>
        <p className="text-sm leading-relaxed text-[#595959]">
          {isRegister
            ? "Satu akun memberi akses ke RuangSetara Live dan Studio tanpa perlu pendaftaran sekolah."
            : "Masuk untuk membuka pertemuan langsung, jadwal, dan koleksi Studio pribadi Anda."}
        </p>
      </div>

      {returnTo !== "/dashboard" ? (
        <Alert
          tone="info"
          title="Melanjutkan tujuan setelah masuk"
          description={`Setelah proses masuk berhasil, Anda akan diarahkan kembali ke ${returnTo}.`}
        />
      ) : null}

      {statusMessage ? (
        <Alert
          tone={statusMessage.tone}
          title={statusMessage.title}
          description={statusMessage.description}
          action={
            <Button
              variant="soft"
              size="sm"
              onClick={() => router.push(returnTo)}
            >
              Lanjut ke tampilan
            </Button>
          }
        />
      ) : null}

      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        {isRegister ? (
          <InputField
            id="auth-name"
            name="name"
            type="text"
            label="Nama tampilan"
            placeholder="Nama lengkap Anda"
            autoComplete="name"
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            error={fieldErrors.name}
          />
        ) : null}

        <InputField
          id="auth-email"
          name="email"
          type="email"
          label="Email"
          placeholder="email@domain.id"
          autoComplete="email"
          required
          value={email}
          onChange={(event) => setEmail(event.target.value)}
          error={fieldErrors.email}
        />

        <InputField
          id="auth-password"
          name="password"
          type="password"
          label="Kata sandi"
          placeholder="Minimal 8 karakter"
          autoComplete={isRegister ? "new-password" : "current-password"}
          hint={
            isRegister
              ? "Gunakan minimal 8 karakter (disarankan 12 karakter atau lebih)."
              : undefined
          }
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          error={fieldErrors.password}
        />

        {isRegister ? (
          <InputField
            id="auth-confirm-password"
            name="confirmPassword"
            type="password"
            label="Ulangi kata sandi"
            placeholder="Ketik ulang kata sandi"
            autoComplete="new-password"
            required
            value={confirmPassword}
            onChange={(event) => setConfirmPassword(event.target.value)}
            error={fieldErrors.confirmPassword}
          />
        ) : null}

        <Button
          type="submit"
          variant="primary"
          size="lg"
          fullWidth
          loading={submitting}
          loadingLabel={isRegister ? "Memeriksa data..." : "Memeriksa akun..."}
        >
          {isRegister ? "Daftar Akun" : "Masuk"}
        </Button>
      </form>

      {!isRegister ? (
        <div className="rounded-xl border border-[#ece6ef] bg-[#f9f7fa] p-3.5 text-xs leading-relaxed text-[#595959]">
          <p className="font-semibold text-[#333333]">Kendala kata sandi?</p>
          <p className="mt-1">
            Pemulihan kata sandi mandiri belum tersedia pada versi awal. Hubungi dukungan tim RuangSetara apabila Anda memerlukan bantuan akses akun.
          </p>
        </div>
      ) : (
        <p className="text-xs leading-relaxed text-[#595959]">
          RuangSetara tidak mewajibkan Anda mengisi informasi disabilitas atau jenjang pendidikan untuk menggunakan fitur aksesibilitas.
        </p>
      )}

      <div className="border-t border-[#ece6ef] pt-4 text-center text-sm text-[#595959]">
        {isRegister ? (
          <>
            Sudah memiliki akun?{" "}
            <Link
              href={
                returnTo !== "/dashboard"
                  ? `/login?returnTo=${encodeURIComponent(returnTo)}`
                  : "/login"
              }
              className="font-semibold text-[#9317a8] underline underline-offset-4 hover:text-[#7b128e]"
            >
              Masuk di sini
            </Link>
          </>
        ) : (
          <>
            Belum memiliki akun?{" "}
            <Link
              href={
                returnTo !== "/dashboard"
                  ? `/register?returnTo=${encodeURIComponent(returnTo)}`
                  : "/register"
              }
              className="font-semibold text-[#9317a8] underline underline-offset-4 hover:text-[#7b128e]"
            >
              Daftar akun baru
            </Link>
          </>
        )}
      </div>
    </Card>
  )
}
