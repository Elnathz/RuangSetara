"use client"

import Link from "next/link"
import { useState } from "react"
import { ButtonLink, CloseIcon, MenuIcon } from "@/components/ui"

export interface PublicHeaderProps {
  showSectionLinks?: boolean
}

const sectionLinks = [
  { href: "#beranda", label: "Beranda" },
  { href: "#layanan", label: "Layanan" },
  { href: "#cara-kerja", label: "Cara Kerja" },
  { href: "#aksesibilitas", label: "Aksesibilitas" },
]

export function PublicHeader({ showSectionLinks = false }: PublicHeaderProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false)

  return (
    <header className="sticky top-0 z-30 bg-white shadow-[0_6px_18px_rgba(51,51,51,0.06)]">
      <div className="mx-auto flex min-h-18 max-w-[1280px] items-center justify-between gap-4 px-4 py-3.5 sm:px-6 lg:px-10">
        <Link
          href="/"
          className="font-display text-2xl font-semibold tracking-[-0.01em] text-[#9317a8] hover:text-[#7b128e]"
        >
          RuangSetara
        </Link>

        <div className="flex items-center gap-4 lg:gap-7">
          {showSectionLinks ? (
            <nav
              aria-label="Navigasi halaman utama"
              className="hidden items-center gap-7 md:flex"
            >
              {sectionLinks.map((item, idx) => (
                <a
                  key={item.href}
                  href={item.href}
                  className={[
                    "py-2 text-sm font-semibold transition-colors",
                    idx === 0
                      ? "border-b-2 border-[#333333] text-[#333333]"
                      : "text-[#656565] hover:text-[#333333]",
                  ].join(" ")}
                >
                  {item.label}
                </a>
              ))}
            </nav>
          ) : null}

          <div className="hidden items-center gap-2.5 sm:flex">
            <ButtonLink href="/login" variant="outline" size="sm">
              Masuk
            </ButtonLink>
            <ButtonLink href="/register" variant="primary" size="sm">
              Daftar Akun
            </ButtonLink>
          </div>

          <button
            type="button"
            onClick={() => setMobileNavOpen((prev) => !prev)}
            aria-expanded={mobileNavOpen}
            aria-controls="menu-publik-seluler"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[#d8d0dc] px-3.5 text-sm font-semibold text-[#333333] hover:bg-[#f4eff6] md:hidden"
          >
            {mobileNavOpen ? (
              <CloseIcon className="h-4 w-4" />
            ) : (
              <MenuIcon className="h-4 w-4" />
            )}
            <span>Menu</span>
          </button>
        </div>
      </div>

      {mobileNavOpen ? (
        <nav
          id="menu-publik-seluler"
          aria-label="Navigasi seluler"
          className="border-t border-[#e9e2ec] bg-white px-4 py-4 md:hidden"
        >
          <div className="space-y-1">
            {showSectionLinks
              ? sectionLinks.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileNavOpen(false)}
                    className="flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold text-[#333333] hover:bg-[#f4eff6]"
                  >
                    {item.label}
                  </a>
                ))
              : null}
            <div className="grid grid-cols-2 gap-2.5 pt-3">
              <ButtonLink href="/login" variant="outline" size="sm" fullWidth>
                Masuk
              </ButtonLink>
              <ButtonLink href="/register" variant="primary" size="sm" fullWidth>
                Daftar Akun
              </ButtonLink>
            </div>
          </div>
        </nav>
      ) : null}
    </header>
  )
}
