"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { useState, type FormEvent } from "react"
import { Alert } from "@/components/ui"
import { sanitizeReturnTo } from "@/features/api/client"
import {
  loginWithPassword,
  signupWithPassword,
} from "@/features/auth/account-session"

export interface AuthFormProps {
  mode: "login" | "register"
}

interface FieldErrors {
  name?: string
  email?: string
  password?: string
}

export function AuthForm({ mode }: AuthFormProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const returnTo = sanitizeReturnTo(searchParams.get("returnTo"))

  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [showPassword, setShowPassword] = useState(false)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [submitting, setSubmitting] = useState(false)
  const [statusMessage, setStatusMessage] = useState<{
    tone: "info" | "success" | "error"
    title: string
    description: string
    showLoginLink?: boolean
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
        errors.name = "Nama lengkap wajib diisi."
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

    return errors
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setStatusMessage(null)

    const errors = validate()
    setFieldErrors(errors)
    if (Object.keys(errors).length > 0) {
      return
    }

    setSubmitting(true)
    try {
      if (isRegister) {
        const result = await signupWithPassword({
          name: name.trim(),
          email: email.trim(),
          password,
        })
        if (!result.ok) {
          const title =
            result.code === "CONFLICT"
              ? "Pendaftaran tidak dapat dilanjutkan"
              : result.code === "RATE_LIMITED"
                ? "Terlalu banyak percobaan pendaftaran"
                : result.code === "PROVIDER_UNAVAILABLE"
                  ? "Layanan autentikasi belum tersedia"
                  : "Gagal membuat akun"
          const retryNote =
            result.code === "RATE_LIMITED" && result.retryAfterSeconds
              ? ` Coba lagi sekitar ${result.retryAfterSeconds} detik lagi.`
              : ""
          setStatusMessage({
            tone: "error",
            title,
            description: `${result.message}${retryNote}`,
          })
          return
        }

        if (result.data.session_active) {
          router.replace(returnTo)
          router.refresh()
          return
        }

        setStatusMessage({
          tone: "success",
          title: "Akun berhasil dibuat",
          description:
            "Silakan masuk memakai alamat email dan kata sandi yang baru saja Anda daftarkan.",
          showLoginLink: true,
        })
        return
      }

      const result = await loginWithPassword({
        email: email.trim(),
        password,
      })
      if (!result.ok) {
        const title =
          result.status === 401 || result.code === "AUTH_REQUIRED"
            ? "Gagal masuk ke akun"
            : result.code === "RATE_LIMITED"
              ? "Terlalu banyak percobaan masuk"
              : result.code === "PROVIDER_UNAVAILABLE"
                ? "Layanan autentikasi belum tersedia"
                : "Terjadi kendala saat masuk"
        const retryNote =
          result.code === "RATE_LIMITED" && result.retryAfterSeconds
            ? ` Coba lagi sekitar ${result.retryAfterSeconds} detik lagi.`
            : ""
        setStatusMessage({
          tone: "error",
          title,
          description: `${result.message}${retryNote}`,
        })
        return
      }

      router.replace(returnTo)
      router.refresh()
    } finally {
      setSubmitting(false)
    }
  }

  function handleGoogleSignInClick() {
    setStatusMessage({
      tone: "info",
      title: "Masuk dengan Google belum tersedia",
      description:
        "Opsi masuk dengan akun Google sedang disiapkan pada layanan backend. Untuk saat ini, silakan masuk memakai email dan kata sandi.",
    })
  }

  const inputBaseClass =
    "w-full min-h-[46px] rounded-[14px] bg-[#f4f1f8] px-[16px] py-[13px] text-[13px] text-[#1e1e24] placeholder:text-[#6b6b76] border border-transparent transition-colors focus:border-[#9312aa] focus:bg-white focus-visible:outline-[3px] focus-visible:outline-offset-2 focus-visible:outline-[#9312aa]"

  return (
    <section
      aria-label={isRegister ? "Formulir pendaftaran akun" : "Formulir masuk akun"}
      className={[
        "flex w-full flex-col rounded-[28px] bg-white px-6 py-7 shadow-[0_24px_48px_-8px_rgba(36,18,54,0.09),0_4px_12px_0_rgba(36,18,54,0.05)] sm:px-[36px]",
        isRegister ? "gap-[18px] sm:py-[32px]" : "gap-[22px] sm:py-[34px]",
      ].join(" ")}
    >
      {/* Segmented tabs matching Figma 502:971 / 629:1008 */}
      <nav
        aria-label="Pilih masuk atau buat akun"
        className="grid grid-cols-2 gap-[4px] rounded-full bg-[#f4f1f8] p-[5px]"
      >
        <Link
          href={loginHref}
          aria-current={!isRegister ? "page" : undefined}
          className={[
            "inline-flex min-h-[40px] items-center justify-center rounded-full py-[10px] text-[13px] leading-none transition-all",
            !isRegister
              ? "bg-white font-bold text-[#9312aa] shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)]"
              : "font-medium text-[#595966] hover:text-[#1e1e24]",
          ].join(" ")}
        >
          Masuk
        </Link>
        <Link
          href={registerHref}
          aria-current={isRegister ? "page" : undefined}
          className={[
            "inline-flex min-h-[40px] items-center justify-center rounded-full py-[10px] text-[13px] leading-none transition-all",
            isRegister
              ? "bg-white font-bold text-[#9312aa] shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)]"
              : "font-medium text-[#595966] hover:text-[#1e1e24]",
          ].join(" ")}
        >
          Buat Akun
        </Link>
      </nav>

      {/* Header matching Figma 502:976 / 629:1013 */}
      <div className="flex flex-col gap-[6px] text-center">
        <h1 className="text-[24px] font-bold leading-snug text-[#1e1e24]">
          {isRegister ? "Buat akun baru" : "Selamat datang kembali"}
        </h1>
        <p className="text-[13px] leading-normal text-[#6b6b76]">
          {isRegister
            ? "Satu akun untuk RuangSetara Live & Studio."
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
            statusMessage.showLoginLink ? (
              <Link
                href={loginHref}
                className="inline-flex min-h-10 items-center justify-center rounded-full bg-[#9312aa] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#7b0e8f]"
              >
                Lanjut ke halaman Masuk
              </Link>
            ) : undefined
          }
        />
      ) : null}

      {/* Email / Password form */}
      <form
        onSubmit={handleSubmit}
        noValidate
        className={[
          "flex flex-col",
          isRegister ? "gap-[18px]" : "gap-[22px]",
        ].join(" ")}
      >
        {isRegister ? (
          <div className="flex flex-col gap-[6px]">
            <label
              htmlFor="auth-name"
              className="text-[12px] font-semibold text-[#1e1e24]"
            >
              Nama lengkap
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

        <div className="flex flex-col gap-[6px]">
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

        <div className="flex flex-col gap-[6px]">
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

        {/* Forgot Password Note matching Figma 629:967 (Login) */}
        {!isRegister ? (
          <div className="flex items-start gap-[10px] rounded-[12px] bg-[#fdf4ff] px-[14px] py-[10px]">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/auth/icon-info-pwd.svg"
              alt=""
              aria-hidden="true"
              width={16}
              height={16}
              className="mt-0.5 size-[16px] shrink-0"
            />
            <p className="text-[11px] font-normal leading-[1.45] text-[#6f0d82]">
              Lupa kata sandi? Hubungi dukungan RuangSetara di{" "}
              <a
                href="mailto:halo@ruangsetara.id"
                className="font-semibold underline decoration-[#6f0d82]/40 underline-offset-2 hover:text-[#9312aa]"
              >
                halo@ruangsetara.id
              </a>
              .
            </p>
          </div>
        ) : (
          <p className="text-center text-[11px] font-normal leading-normal text-[#6b6b76]">
            Tidak wajib mencantumkan status disabilitas atau asal sekolah.
          </p>
        )}

        <button
          type="submit"
          disabled={submitting}
          aria-busy={submitting || undefined}
          className="inline-flex min-h-[46px] w-full items-center justify-center rounded-full bg-[#9312aa] px-[20px] py-[14px] text-[14px] font-semibold leading-none text-white shadow-[0_2px_4px_0_rgba(147,18,170,0.08),0_6px_16px_-2px_rgba(147,18,170,0.16)] transition-colors hover:bg-[#7b0e8f] active:bg-[#630b73] disabled:opacity-60"
        >
          {submitting
            ? isRegister
              ? "Memeriksa data..."
              : "Memeriksa akun..."
            : isRegister
              ? "Daftar sekarang"
              : "Masuk"}
        </button>
      </form>

      {/* Bottom switch link matching Figma 502:989 / 629:1031 */}
      <p className="text-center text-[12px] text-[#6b6b76]">
        {isRegister ? (
          <>
            Sudah punya akun?{" "}
            <Link
              href={loginHref}
              className="font-bold text-[#9312aa] hover:underline"
            >
              Masuk di sini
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

      {/* Sign in with Google button matching Figma 621:1294 (Login) */}
      {!isRegister ? (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={handleGoogleSignInClick}
            className="inline-flex min-h-[44px] items-center justify-center gap-[10px] rounded-full border border-[#c1d5f6] bg-white px-[16px] py-[10px] text-[14px] font-medium leading-none text-[#1f1f1f] transition-colors hover:bg-[#f8faff] active:bg-[#eef4ff]"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/auth/logo-google.svg"
              alt=""
              aria-hidden="true"
              width={18}
              height={18}
              className="size-[18px] shrink-0"
            />
            <span>Masuk dengan Google</span>
          </button>
        </div>
      ) : null}
    </section>
  )
}
