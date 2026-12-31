"use client"

import Link from "next/link"
import { useEffect, useState, useSyncExternalStore } from "react"
import { CloseIcon, MenuIcon } from "@/components/ui"
import {
  getAccountSessionSnapshot,
  getServerAccountSessionSnapshot,
  refreshAccountSession,
  subscribeAccountSession,
} from "@/features/auth/account-session"

export interface PublicHeaderProps {
  showSectionLinks?: boolean
}

const sectionLinks = [
  { href: "#beranda", label: "Beranda" },
  { href: "#tentang-kami", label: "Tentang Kami" },
  { href: "#fitur", label: "Fitur" },
  { href: "#aksesibilitas", label: "Aksesibilitas" },
]

export function PublicHeader({ showSectionLinks = false }: PublicHeaderProps) {
  const [mobileNavOpen, setMobileNavOpen] = useState(false)
  const [activeHref, setActiveHref] = useState("#beranda")
  const session = useSyncExternalStore(
    subscribeAccountSession,
    getAccountSessionSnapshot,
    getServerAccountSessionSnapshot
  )
  const isAuthenticated =
    session.status === "authenticated" && Boolean(session.profile)

  useEffect(() => {
    void refreshAccountSession()
  }, [])

  useEffect(() => {
    if (!showSectionLinks || typeof IntersectionObserver === "undefined") return
    const sectionIds = ["beranda", "tentang-kami", "fitur", "aksesibilitas"]
    const elements = sectionIds
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => el !== null)
    if (elements.length === 0) return

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => b.intersectionRatio - a.intersectionRatio)
        if (visible[0]?.target.id) {
          setActiveHref(`#${visible[0].target.id}`)
        }
      },
      { rootMargin: "-25% 0px -55% 0px", threshold: [0.1, 0.35, 0.6] }
    )

    elements.forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [showSectionLinks])

  return (
    <header className="sticky top-0 z-30 bg-white shadow-[0_10px_22px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.03)]">
      <div className="mx-auto flex h-[76px] max-w-[1440px] items-center justify-between gap-4 px-5 sm:h-[82px] sm:px-10 lg:px-20">
        <Link
          href="/"
          className="inline-flex items-center gap-2.5 rounded-xl focus-visible:outline-offset-4"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/images/landing/icon-logo.svg"
            alt=""
            aria-hidden="true"
            width={34}
            height={34}
            className="h-[34px] w-[34px] shrink-0"
          />
          <span className="text-[18px] font-extrabold tracking-[-0.01em] text-[#9312aa]">
            RuangSetara
          </span>
        </Link>

        {showSectionLinks ? (
          <nav
            aria-label="Navigasi halaman utama"
            className="hidden items-center gap-[34px] md:flex"
          >
            {sectionLinks.map((item) => {
              const isActive = activeHref === item.href
              return (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={() => setActiveHref(item.href)}
                  className={[
                    "inline-flex min-h-11 flex-col items-center justify-center gap-1 text-[13px] transition-colors",
                    isActive
                      ? "font-bold text-[#9312aa]"
                      : "font-medium text-[#6b6b76] hover:text-[#1e1e24]",
                  ].join(" ")}
                >
                  <span>{item.label}</span>
                  <span
                    aria-hidden="true"
                    className={[
                      "h-[3px] w-7 rounded-full transition-opacity",
                      isActive ? "bg-[#9312aa] opacity-100" : "bg-transparent opacity-0",
                    ].join(" ")}
                  />
                </a>
              )
            })}
          </nav>
        ) : null}

        <div className="flex items-center gap-2.5">
          <div className="hidden items-center gap-2.5 sm:flex">
            {isAuthenticated ? (
              <>
                <Link
                  href="/bantuan"
                  className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#fdf4ff] px-5 text-[13px] font-semibold text-[#9312aa] shadow-[0_10px_22px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.03)] transition-colors hover:bg-[#f8dcff]"
                >
                  Bantuan
                </Link>
                <Link
                  href="/dashboard"
                  className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#9312aa] px-[22px] text-[13px] font-semibold text-white shadow-[0_8px_20px_-4px_rgba(147,18,170,0.22)] transition-colors hover:bg-[#7b0e8f]"
                >
                  Buka Dashboard
                </Link>
              </>
            ) : (
              <>
                <Link
                  href="/login"
                  className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#fdf4ff] px-5 text-[13px] font-semibold text-[#9312aa] shadow-[0_10px_22px_-4px_rgba(36,18,54,0.06),0_2px_6px_0_rgba(36,18,54,0.03)] transition-colors hover:bg-[#f8dcff]"
                >
                  Masuk
                </Link>
                <Link
                  href="/register"
                  className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#9312aa] px-[22px] text-[13px] font-semibold text-white shadow-[0_8px_20px_-4px_rgba(147,18,170,0.22)] transition-colors hover:bg-[#7b0e8f]"
                >
                  Buat Akun
                </Link>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => setMobileNavOpen((prev) => !prev)}
            aria-expanded={mobileNavOpen}
            aria-controls="menu-publik-seluler"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-[#eae4f0] bg-white px-3.5 text-sm font-semibold text-[#1e1e24] hover:bg-[#f8f6fb] md:hidden"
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
          className="border-t border-[#eae4f0] bg-white px-5 py-4 md:hidden"
        >
          <div className="space-y-1">
            {showSectionLinks
              ? sectionLinks.map((item) => (
                  <a
                    key={item.href}
                    href={item.href}
                    onClick={() => {
                      setActiveHref(item.href)
                      setMobileNavOpen(false)
                    }}
                    className={[
                      "flex min-h-11 items-center rounded-xl px-3 text-sm font-semibold",
                      activeHref === item.href
                        ? "bg-[#fdf4ff] text-[#9312aa]"
                        : "text-[#1e1e24] hover:bg-[#f8f6fb]",
                    ].join(" ")}
                  >
                    {item.label}
                  </a>
                ))
              : null}
            <div className="grid grid-cols-2 gap-2.5 pt-3">
              {isAuthenticated ? (
                <>
                  <Link
                    href="/bantuan"
                    onClick={() => setMobileNavOpen(false)}
                    className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#fdf4ff] px-4 text-sm font-semibold text-[#9312aa] hover:bg-[#f8dcff]"
                  >
                    Bantuan
                  </Link>
                  <Link
                    href="/dashboard"
                    onClick={() => setMobileNavOpen(false)}
                    className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#9312aa] px-4 text-sm font-semibold text-white hover:bg-[#7b0e8f]"
                  >
                    Buka Dashboard
                  </Link>
                </>
              ) : (
                <>
                  <Link
                    href="/login"
                    onClick={() => setMobileNavOpen(false)}
                    className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#fdf4ff] px-4 text-sm font-semibold text-[#9312aa] hover:bg-[#f8dcff]"
                  >
                    Masuk
                  </Link>
                  <Link
                    href="/register"
                    onClick={() => setMobileNavOpen(false)}
                    className="inline-flex min-h-11 items-center justify-center rounded-full bg-[#9312aa] px-4 text-sm font-semibold text-white hover:bg-[#7b0e8f]"
                  >
                    Buat Akun
                  </Link>
                </>
              )}
            </div>
          </div>
        </nav>
      ) : null}
    </header>
  )
}
