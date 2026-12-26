"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useState, type ReactNode } from "react"
import {
  AccessibilityIcon,
  CloseIcon,
  HomeIcon,
  MenuIcon,
  SettingsIcon,
  StudioFilmIcon,
  VideoLiveIcon,
} from "@/components/ui"

interface NavItem {
  href: string
  label: string
  shortLabel: string
  icon: typeof HomeIcon
}

const navItems: NavItem[] = [
  { href: "/dashboard", label: "Beranda", shortLabel: "Beranda", icon: HomeIcon },
  { href: "/live", label: "RuangSetara Live", shortLabel: "Live", icon: VideoLiveIcon },
  { href: "/studio", label: "RuangSetara Studio", shortLabel: "Studio", icon: StudioFilmIcon },
  { href: "/settings", label: "Pengaturan", shortLabel: "Atur", icon: SettingsIcon },
]

export interface AppShellProps {
  title: string
  subtitle?: string
  actions?: ReactNode
  children: ReactNode
}

export function AppShell({ title, subtitle, actions, children }: AppShellProps) {
  const pathname = usePathname()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)

  const isActive = (href: string) =>
    pathname === href || (href !== "/dashboard" && pathname.startsWith(`${href}/`))

  return (
    <div className="min-h-screen bg-[#f9f7fa] text-[#333333] lg:flex">
      {/* Desktop sticky sidebar */}
      <aside
        aria-label="Navigasi utama"
        className="hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-64 lg:shrink-0 lg:flex-col lg:overflow-y-auto lg:border-r lg:border-[#e3dce7] lg:bg-white"
      >
        <div className="flex h-18 shrink-0 items-center border-b border-[#ece6ef] px-6">
          <Link
            href="/"
            className="font-display text-2xl font-semibold tracking-[-0.01em] text-[#9317a8] hover:text-[#7b128e]"
          >
            RuangSetara
          </Link>
        </div>

        <nav className="flex-1 space-y-1.5 p-3.5" aria-label="Menu RuangSetara">
          <p className="px-3 pb-1 pt-2 text-xs font-semibold text-[#595959]">
            Ruang belajar
          </p>
          {navItems.map((item) => {
            const active = isActive(item.href)
            const Icon = item.icon
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={[
                  "flex min-h-11 items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-semibold transition-colors",
                  active
                    ? "bg-[#f8d3ff] text-[#333333]"
                    : "text-[#595959] hover:bg-[#f4eff6] hover:text-[#333333]",
                ].join(" ")}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span>{item.label}</span>
              </Link>
            )
          })}
        </nav>

        <div className="mt-auto shrink-0 border-t border-[#ece6ef] p-4">
          <div className="rounded-2xl border border-[#e6b9f0] bg-[#fdf4ff] p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#7b128e]">
              <AccessibilityIcon className="h-4 w-4 shrink-0" />
              <span>Preferensi pribadi</span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#595959]">
              Avatar BISINDO dan subtitle aktif secara bawaan dan dapat diubah kapan saja.
            </p>
            <Link
              href="/settings"
              className="mt-2 inline-block text-xs font-semibold text-[#9317a8] underline underline-offset-4 hover:text-[#7b128e]"
            >
              Atur aksesibilitas
            </Link>
          </div>

          <div className="mt-4 flex items-center justify-between gap-2 px-1">
            <div className="flex min-w-0 items-center gap-2.5">
              <span
                aria-hidden="true"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#333333] text-xs font-bold text-white"
              >
                RS
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-[#333333]">
                  Akun Contoh
                </p>
                <p className="truncate text-xs text-[#595959]">
                  Pratinjau S1-15
                </p>
              </div>
            </div>
            <Link
              href="/login"
              className="rounded-full px-3 py-1.5 text-xs font-semibold text-[#9317a8] hover:bg-[#fdf4ff]"
            >
              Masuk
            </Link>
          </div>
        </div>
      </aside>

      {/* Main content area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-[#e3dce7] bg-white">
          <div className="mx-auto flex h-18 max-w-6xl items-center justify-between gap-3 px-4 sm:px-6 lg:px-8">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                aria-expanded={mobileMenuOpen}
                aria-controls="navigasi-seluler"
                className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-[#d8d0dc] px-3.5 text-sm font-semibold text-[#333333] hover:bg-[#f4eff6] lg:hidden"
              >
                {mobileMenuOpen ? (
                  <CloseIcon className="h-4 w-4" />
                ) : (
                  <MenuIcon className="h-4 w-4" />
                )}
                <span>Menu</span>
              </button>

              <div className="min-w-0">
                <h1 className="font-display truncate text-2xl font-semibold tracking-tight text-[#333333]">
                  {title}
                </h1>
                {subtitle ? (
                  <p className="hidden truncate text-xs text-[#595959] sm:block">
                    {subtitle}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <Link
                href="/settings"
                className="hidden items-center gap-1.5 rounded-full border border-[#e6b9f0] bg-[#fdf4ff] px-3.5 py-2 text-xs font-semibold text-[#7b128e] hover:bg-[#f8d3ff] sm:inline-flex"
              >
                <AccessibilityIcon className="h-4 w-4" />
                <span>Aksesibilitas aktif</span>
              </Link>
              {actions}
            </div>
          </div>

          {mobileMenuOpen ? (
            <nav
              id="navigasi-seluler"
              aria-label="Menu seluler"
              className="border-t border-[#ece6ef] bg-white px-4 py-3 lg:hidden"
            >
              <div className="space-y-1">
                {navItems.map((item) => {
                  const active = isActive(item.href)
                  const Icon = item.icon
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileMenuOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className={[
                        "flex min-h-11 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold",
                        active
                          ? "bg-[#f8d3ff] text-[#333333]"
                          : "text-[#595959] hover:bg-[#f4eff6] hover:text-[#333333]",
                      ].join(" ")}
                    >
                      <Icon className="h-5 w-5 shrink-0" />
                      <span>{item.label}</span>
                    </Link>
                  )
                })}
                <div className="mt-2 flex items-center justify-between border-t border-[#ece6ef] px-3 pt-2.5">
                  <Link
                    href="/"
                    onClick={() => setMobileMenuOpen(false)}
                    className="min-h-11 inline-flex items-center text-sm font-semibold text-[#595959] hover:text-[#333333]"
                  >
                    Halaman publik
                  </Link>
                  <Link
                    href="/login"
                    onClick={() => setMobileMenuOpen(false)}
                    className="min-h-11 inline-flex items-center text-sm font-semibold text-[#9317a8] hover:text-[#7b128e]"
                  >
                    Masuk / Daftar
                  </Link>
                </div>
              </div>
            </nav>
          ) : null}
        </header>

        <main
          id="konten-utama"
          className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-24 sm:px-6 sm:py-8 lg:px-8 lg:pb-10"
        >
          {children}
        </main>

        {/* Mobile bottom navigation */}
        <nav
          aria-label="Navigasi cepat seluler"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-[#e3dce7] bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
        >
          <div className="grid grid-cols-4">
            {navItems.map((item) => {
              const active = isActive(item.href)
              const Icon = item.icon
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={[
                    "flex min-h-14 flex-col items-center justify-center gap-1 px-2 py-2 text-xs font-semibold",
                    active ? "text-[#9317a8]" : "text-[#595959]",
                  ].join(" ")}
                >
                  <Icon className="h-5 w-5" />
                  <span>{item.shortLabel}</span>
                </Link>
              )
            })}
          </div>
        </nav>
      </div>
    </div>
  )
}
