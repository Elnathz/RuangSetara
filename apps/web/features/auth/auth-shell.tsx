import Link from "next/link"
import type { ReactNode } from "react"

export interface AuthShellProps {
  children: ReactNode
}

/**
 * Auth layout matching Figma node 502:959 (01 · Masuk & Daftar)
 * with local downloaded radial background assets.
 */
export function AuthShell({ children }: AuthShellProps) {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[#faf7fd] px-4 py-10 sm:px-6">
      {/* Decorative soft radial blurs from Figma 502:959 */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden select-none"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/auth/auth-ellipse-1.svg"
          alt=""
          width={887}
          height={887}
          className="rs-float-slow absolute -top-[360px] -left-[460px] h-[887px] w-[887px] max-w-none"
        />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/auth/auth-ellipse-2.svg"
          alt=""
          width={520}
          height={520}
          className="absolute right-[-140px] -bottom-[140px] h-[520px] w-[520px] max-w-none"
        />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src="/images/auth/auth-ellipse-3.svg"
          alt=""
          width={790}
          height={790}
          className="absolute -top-[180px] right-[-240px] h-[790px] w-[790px] max-w-none"
        />
      </div>

      <main
        id="konten-utama"
        className="relative z-10 flex w-full max-w-[440px] flex-col items-center gap-7"
      >
        <Link
          href="/"
          className="inline-flex items-center gap-2.5 rounded-xl focus-visible:outline-offset-4"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/auth/auth-brand-logo.svg"
            alt=""
            aria-hidden="true"
            width={36}
            height={36}
            className="h-9 w-9 shrink-0"
          />
          <span className="text-[20px] font-bold tracking-[-0.01em] text-[#1e1e24]">
            RuangSetara
          </span>
        </Link>

        {children}

        <Link
          href="/"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-[13px] font-medium text-[#595966] transition-colors hover:text-[#9312aa]"
        >
          <span aria-hidden="true">←</span>
          <span>Kembali ke Beranda</span>
        </Link>
      </main>
    </div>
  )
}
