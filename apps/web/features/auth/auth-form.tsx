"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useState, type FormEvent } from "react"
import { Alert, Button } from "@/components/ui"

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
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirmPassword, setShowConfirmPassword] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [submitting, setSubmitting] = useState(false)
  const [statusMessage, setStatusMessage] = useState<{
    tone: "info" | "error"
    title: string
    description: string
  } | null>(null)

  const isRegister = mode === "register"
  const loginHref =
    returnTo !== "/dashboard"
      ? `/login?returnTo=${encodeURIComponent(returnTo)}`
      : "/login"
  const registerHref =
    returnTo !== "/dashboard"
      ? `/register?returnTo=${encodeURIComponent(returnTo)}`
      : "/register"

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
    // TODO(S2-06): Sambungkan ke POST /api/v1/auth/login dan POST /api/v1/auth/signup dari API S1-13.
    window.setTimeout(() => {
      setSubmitting(false)
      setStatusMessage({
        tone: "info",
        title: "Validasi formulir berhasil (pratinjau UI)",
        description:
          "Tampilan ini masih berada dalam mode pratinjau lokal sebelum penyambungan endpoint autentikasi email dan kata sandi pada tahap integrasi S2-06. Anda tetap dapat meninjau halaman beranda sekarang.",
      })
    }, 280)
  }

  const inputBaseClass =
    "w-full min-h-12 rounded-[14px] bg-[#f4f1f8] px-4 py-3 text-[13px] text-[#1e1e24] placeholder:text-[#6b6b76] border border-transparent transition-colors focus:border-[#9312aa] focus:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"

  return (
    <section
      aria-label={isRegister ? "Formulir pendaftaran akun" : "Formulir masuk akun"}
      className="flex w-full flex-col gap-[22px] rounded-[28px] bg-white px-6 py-7 shadow-[0_24px_48px_-8px_rgba(36,18,54,0.09),0_4px_12px_0_rgba(36,18,54,0.05)] sm:px-9 sm:py-[34px]"
    >
      {/* Segmented tabs matching Figma 502:971 */}
      <nav
        aria-label="Pilih masuk atau buat akun"
        className="grid grid-cols-2 gap-1 rounded-full bg-[#f4f1f8] p-[5px]"
      >
        <Link
          href={loginHref}
          aria-current={!isRegister ? "page" : undefined}
          className={[
            "inline-flex min-h-10 items-center justify-center rounded-full text-[13px] transition-all",
            !isRegister
              ? "bg-white font-bold text-[#9312aa] shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)]"
              : "font-medium text-[#5f5f6b] hover:text-[#1e1e24]",
          ].join(" ")}
        >
          Masuk
        </Link>
        <Link
          href={registerHref}
          aria-current={isRegister ? "page" : undefined}
          className={[
            "inline-flex min-h-10 items-center justify-center rounded-full text-[13px] transition-all",
            isRegister
              ? "bg-white font-bold text-[#9312aa] shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)]"
              : "font-medium text-[#5f5f6b] hover:text-[#1e1e24]",
          ].join(" ")}
        >
          Buat Akun
        </Link>
      </nav>

      {/* Header */}
      <div className="space-y-1.5 text-center">
        <h1 className="text-[24px] font-bold leading-snug text-[#1e1e24]">
          {isRegister ? "Buat akun RuangSetara" : "Selamat datang kembali"}
        </h1>
        <p className="text-[13px] leading-relaxed text-[#5f5f6b]">
          {isRegister
            ? "Satu akun untuk mulai belajar di Live & Studio."
            : "Masuk untuk mulai belajar di Live & Studio."}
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

      {/* Email / Password form (P0 email + password auth per PRD §2.1.1 & S1-13) */}
      <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-4">
        {isRegister ? (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="auth-name"
              className="text-[12px] font-semibold text-[#1e1e24]"
            >
              Nama tampilan
            </label>
            <input
              id="auth-name"
              name="name"
              type="text"
              placeholder="Nama lengkap Anda"
              autoComplete="name"
              required
              value={name}
              aria-invalid={fieldErrors.name ? true : undefined}
              aria-describedby={fieldErrors.name ? "auth-name-error" : undefined}
              onChange={(event) => {
                setName(event.target.value)
                if (fieldErrors.name) {
                  setFieldErrors((prev) => ({ ...prev, name: undefined }))
                }
              }}
              className={[
                inputBaseClass,
                fieldErrors.name ? "border-[#b91c1c] bg-[#fef2f2]" : "",
              ].join(" ")}
            />
            {fieldErrors.name ? (
              <p
                id="auth-name-error"
                role="alert"
                className="text-xs font-medium text-[#b91c1c]"
              >
                {fieldErrors.name}
              </p>
            ) : null}
          </div>
        ) : null}

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="auth-email"
            className="text-[12px] font-semibold text-[#1e1e24]"
          >
            Email
          </label>
          <input
            id="auth-email"
            name="email"
            type="email"
            placeholder="nama@email.com"
            autoComplete="email"
            required
            value={email}
            aria-invalid={fieldErrors.email ? true : undefined}
            aria-describedby={fieldErrors.email ? "auth-email-error" : undefined}
            onChange={(event) => {
              setEmail(event.target.value)
              if (fieldErrors.email) {
                setFieldErrors((prev) => ({ ...prev, email: undefined }))
              }
            }}
            className={[
              inputBaseClass,
              fieldErrors.email ? "border-[#b91c1c] bg-[#fef2f2]" : "",
            ].join(" ")}
          />
          {fieldErrors.email ? (
            <p
              id="auth-email-error"
              role="alert"
              className="text-xs font-medium text-[#b91c1c]"
            >
              {fieldErrors.email}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="auth-password"
            className="text-[12px] font-semibold text-[#1e1e24]"
          >
            Kata sandi
          </label>
          <div className="relative">
            <input
              id="auth-password"
              name="password"
              type={showPassword ? "text" : "password"}
              placeholder="Minimal 8 karakter"
              autoComplete={isRegister ? "new-password" : "current-password"}
              required
              value={password}
              aria-invalid={fieldErrors.password ? true : undefined}
              aria-describedby={
                fieldErrors.password ? "auth-password-error" : undefined
              }
              onChange={(event) => {
                setPassword(event.target.value)
                if (fieldErrors.password) {
                  setFieldErrors((prev) => ({ ...prev, password: undefined }))
                }
              }}
              className={[
                inputBaseClass,
                "pr-20",
                fieldErrors.password ? "border-[#b91c1c] bg-[#fef2f2]" : "",
              ].join(" ")}
            />
            <button
              type="button"
              onClick={() => setShowPassword((prev) => !prev)}
              aria-label={
                showPassword ? "Sembunyikan kata sandi" : "Tampilkan kata sandi"
              }
              className="absolute top-1/2 right-2 inline-flex min-h-9 -translate-y-1/2 items-center rounded-lg px-2.5 text-[11px] font-semibold text-[#6f0d82] hover:bg-[#f8dcff]/60"
            >
              {showPassword ? "Sembunyi" : "Lihat"}
            </button>
          </div>
          {fieldErrors.password ? (
            <p
              id="auth-password-error"
              role="alert"
              className="text-xs font-medium text-[#b91c1c]"
            >
              {fieldErrors.password}
            </p>
          ) : null}
        </div>

        {isRegister ? (
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor="auth-confirm-password"
              className="text-[12px] font-semibold text-[#1e1e24]"
            >
              Ulangi kata sandi
            </label>
            <div className="relative">
              <input
                id="auth-confirm-password"
                name="confirmPassword"
                type={showConfirmPassword ? "text" : "password"}
                placeholder="Ketik ulang kata sandi"
                autoComplete="new-password"
                required
                value={confirmPassword}
                aria-invalid={fieldErrors.confirmPassword ? true : undefined}
                aria-describedby={
                  fieldErrors.confirmPassword
                    ? "auth-confirm-password-error"
                    : undefined
                }
                onChange={(event) => {
                  setConfirmPassword(event.target.value)
                  if (fieldErrors.confirmPassword) {
                    setFieldErrors((prev) => ({
                      ...prev,
                      confirmPassword: undefined,
                    }))
                  }
                }}
                className={[
                  inputBaseClass,
                  "pr-20",
                  fieldErrors.confirmPassword
                    ? "border-[#b91c1c] bg-[#fef2f2]"
                    : "",
                ].join(" ")}
              />
              <button
                type="button"
                onClick={() => setShowConfirmPassword((prev) => !prev)}
                aria-label={
                  showConfirmPassword
                    ? "Sembunyikan konfirmasi kata sandi"
                    : "Tampilkan konfirmasi kata sandi"
                }
                className="absolute top-1/2 right-2 inline-flex min-h-9 -translate-y-1/2 items-center rounded-lg px-2.5 text-[11px] font-semibold text-[#6f0d82] hover:bg-[#f8dcff]/60"
              >
                {showConfirmPassword ? "Sembunyi" : "Lihat"}
              </button>
            </div>
            {fieldErrors.confirmPassword ? (
              <p
                id="auth-confirm-password-error"
                role="alert"
                className="text-xs font-medium text-[#b91c1c]"
              >
                {fieldErrors.confirmPassword}
              </p>
            ) : null}
          </div>
        ) : null}

        <button
          type="submit"
          disabled={submitting}
          aria-busy={submitting || undefined}
          className="mt-1 inline-flex min-h-12 w-full items-center justify-center rounded-full bg-[#9312aa] px-6 text-[14px] font-semibold text-white shadow-[0_2px_4px_0_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0e8f] active:bg-[#630b73] disabled:opacity-60"
        >
          {submitting
            ? isRegister
              ? "Memeriksa data..."
              : "Memeriksa akun..."
            : isRegister
              ? "Buat Akun"
              : "Masuk"}
        </button>
      </form>

      {!isRegister ? (
        <div className="rounded-[16px] border border-[#eae4f0] bg-[#faf8fc] px-4 py-3 text-[12px] leading-relaxed text-[#52525b]">
          <p className="font-semibold text-[#1e1e24]">Kendala kata sandi?</p>
          <p className="mt-0.5">
            Pada rilis awal ini, bantuan pemulihan kata sandi ditangani langsung melalui dukungan tim di{" "}
            <a
              href="mailto:halo@ruangsetara.id"
              className="font-semibold text-[#9312aa] underline underline-offset-2 hover:text-[#6f0d82]"
            >
              halo@ruangsetara.id
            </a>
            .
          </p>
        </div>
      ) : null}

      {/* Bottom switch link matching Figma 502:989 */}
      <p className="text-center text-[12px] text-[#5f5f6b]">
        {isRegister ? (
          <>
            Sudah punya akun?{" "}
            <Link
              href={loginHref}
              className="font-bold text-[#9312aa] hover:underline"
            >
              Masuk
            </Link>
          </>
        ) : (
          <>
            Belum punya akun?{" "}
            <Link
              href={registerHref}
              className="font-bold text-[#9312aa] hover:underline"
            >
              Buat akun
            </Link>
          </>
        )}
      </p>
    </section>
  )
}
