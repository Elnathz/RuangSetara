import Link from "next/link"
import { BrandMarkIcon, ButtonLink } from "@/components/ui"

export interface PublicHeaderProps {
  showSectionLinks?: boolean
}

export function PublicHeader({ showSectionLinks = false }: PublicHeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-[#d5dfe8] bg-white">
      <div className="mx-auto flex min-h-16 max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
        <Link
          href="/"
          className="flex items-center gap-2.5 rounded-lg py-1 text-[#17314a]"
        >
          <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0f766e] text-white">
            <BrandMarkIcon className="h-5 w-5" />
          </span>
          <span className="text-base font-bold tracking-tight sm:text-lg">
            RuangSetara
          </span>
        </Link>

        {showSectionLinks ? (
          <nav
            aria-label="Navigasi halaman utama"
            className="hidden items-center gap-6 md:flex"
          >
            <a
              href="#layanan"
              className="text-sm font-semibold text-[#334155] hover:text-[#0f766e]"
            >
              Layanan
            </a>
            <a
              href="#cara-kerja"
              className="text-sm font-semibold text-[#334155] hover:text-[#0f766e]"
            >
              Cara kerja
            </a>
            <a
              href="#cakupan"
              className="text-sm font-semibold text-[#334155] hover:text-[#0f766e]"
            >
              Cakupan BISINDO
            </a>
          </nav>
        ) : null}

        <div className="flex items-center gap-2">
          <ButtonLink href="/login" variant="ghost" size="sm">
            Masuk
          </ButtonLink>
          <ButtonLink href="/register" variant="primary" size="sm">
            Daftar akun
          </ButtonLink>
        </div>
      </div>
    </header>
  )
}
