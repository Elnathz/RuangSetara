import Link from "next/link"
import type { ReactNode } from "react"

export interface AuthShellProps {
  children: ReactNode
  compact?: boolean
}

/**
 * Auth layout matching Figma nodes 502:959 (01 Masuk) and 629:996 (01b Buat Akun)
 * with local downloaded radial background assets anchored to the 1440px Figma stage.
 */
export function AuthShell({ children, compact = false }: AuthShellProps) {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center overflow-hidden bg-[#faf7fd] px-4 py-10 sm:px-6">
      {/* Decorative soft radial blurs anchored to 1440px Figma canvas (full-bleed across wide screens) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden select-none"
      >
        <div className="relative mx-auto h-full max-w-[1440px]">
          <div className="rs-float-slow absolute top-[-356px] left-[-557px] size-[887px]">
            <div className="absolute inset-[-18.75%]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/auth/auth-ellipse-1.svg"
                alt=""
                width={1220}
                height={1220}
                className="block size-full max-w-none"
              />
            </div>
          </div>

          <div className="absolute top-[480px] left-[1060px] size-[520px]">
            <div className="absolute inset-[-21.15%]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/auth/auth-ellipse-2.svg"
                alt=""
                width={740}
                height={740}
                className="block size-full max-w-none"
              />
            </div>
          </div>

          <div className="absolute top-[-271px] left-[843px] size-[790px]">
            <div className="absolute inset-[-28.95%]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="/images/auth/auth-ellipse-3.svg"
                alt=""
                width={1248}
                height={1248}
                className="block size-full max-w-none"
              />
            </div>
          </div>
        </div>
      </div>

      <main
        id="konten-utama"
        className={[
          "relative z-10 flex w-full max-w-[440px] flex-col items-center",
          compact ? "gap-[24px]" : "gap-[28px]",
        ].join(" ")}
      >
        <Link
          href="/"
          className="inline-flex items-center gap-[10px] rounded-xl focus-visible:outline-offset-4"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/auth/auth-brand-logo.svg"
            alt=""
            aria-hidden="true"
            width={36}
            height={36}
            className="size-[36px] shrink-0"
          />
          <span className="text-[20px] font-bold tracking-[-0.01em] text-[#1e1e24]">
            RuangSetara
          </span>
        </Link>

        {children}

        <Link
          href="/"
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-[13px] font-medium text-[#6b6b76] transition-colors hover:text-[#9312aa]"
        >
          <span aria-hidden="true">←</span>
          <span>Kembali ke Beranda</span>
        </Link>
      </main>
    </div>
  )
}
