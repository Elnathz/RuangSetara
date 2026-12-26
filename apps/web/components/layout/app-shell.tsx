"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"
import { useState, type ReactNode } from "react"
import {
  AccessibilityIcon,
  BrandMarkIcon,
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
    <div className="min-h-screen bg-[#f6f8fa] text-[#17314a] lg:flex">
      {/* Desktop sidebar */}
      <aside
        aria-label="Navigasi utama"
        className="hidden lg:flex lg:w-64 lg:shrink-0 lg:flex-col lg:border-r lg:border-[#d5dfe8] lg:bg-white"
      >
        <div className="flex h-16 items-center gap-2.5 border-b border-[#e2eaf1] px-5">
          <Link
            href="/"
            className="flex items-center gap-2.5 rounded-lg py-1 text-[#17314a]"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#0f766e] text-white">
              <BrandMarkIcon className="h-5 w-5" />
            </span>
            <span className="text-base font-bold tracking-tight">RuangSetara</span>
          </Link>
        </div>

        <nav className="flex-1 space-y-1 p-3" aria-label="Menu RuangSetara">
          <p className="px-3 pb-1.5 pt-2 text-xs font-semibold uppercase tracking-wide text-[#4a6075]">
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
                  "flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors",
                  active
                    ? "bg-[#e6f6f3] text-[#115e59]"
                    : "text-[#334155] hover:bg-[#eef3f7] hover:text-[#17314a]",
                ].join(" ")}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span>{item.label}</span>
              </Link>
            )
          })}
        </nav>

        <div className="border-t border-[#e2eaf1] p-4">
          <div className="rounded-xl bg-[#f0faf8] border border-[#99d8cf] p-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#115e59]">
              <AccessibilityIcon className="h-4 w-4 shrink-0" />
              <span>Preferensi pribadi</span>
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#334155]">
              Avatar BISINDO dan subtitle aktif bawaan dan dapat diubah kapan saja.
            </p>
            <Link
              href="/settings"
              className="mt-2 inline-block text-xs font-semibold text-[#0f766e] underline underline-offset-4 hover:text-[#115e59]"
            >
              Atur aksesibilitas
            </Link>
          </div>

          <div className="mt-4 flex items-center justify-between gap-2 px-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <span
                aria-hidden="true"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#17314a] text-xs font-bold text-white"
              >
                RS
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-[#17314a]">
                  Akun Contoh
                </p>
                <p className="truncate text-xs text-[#4a6075]">
                  Sesi pratinjau S1-15
                </p>
              </div>
            </div>
            <Link
              href="/login"
              className="rounded-md px-2 py-1.5 text-xs font-semibold text-[#4a6075] hover:bg-[#eef3f7] hover:text-[#17314a]"
            >
              Masuk
            </Link>
          </div>
        </div>
      </aside>

      {/* Main area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-30 border-b border-[#d5dfe8] bg-white">
          <div className="mx-auto flex min-h-16 max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                aria-expanded={mobileMenuOpen}
                aria-controls="navigasi-seluler"
                aria-label={mobileMenuOpen ? "Tutup menu navigasi" : "Buka menu navigasi"}
                className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg border border-[#d5dfe8] text-[#17314a] hover:bg-[#eef3f7] lg:hidden"
              >
                {mobileMenuOpen ? (
                  <CloseIcon className="h-5 w-5" />
                ) : (
                  <MenuIcon className="h-5 w-5" />
                )}
              </button>

              <div className="min-w-0">
                <h1 className="truncate text-lg font-bold tracking-tight text-[#17314a] sm:text-xl">
                  {title}
                </h1>
                {subtitle ? (
                  <p className="hidden truncate text-xs text-[#4a6075] sm:block">
                    {subtitle}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <Link
                href="/settings"
                className="hidden items-center gap-1.5 rounded-lg border border-[#99d8cf] bg-[#e6f6f3] px-3 py-2 text-xs font-semibold text-[#115e59] hover:bg-[#d5f0eb] sm:inline-flex"
              >
                <AccessibilityIcon className="h-4 w-4" />
                <span>Aksesibilitas aktif</span>
              </Link>
              {actions}
            </div>
          </div>

          {/* Mobile expandable menu */}
          {mobileMenuOpen ? (
            <nav
              id="navigasi-seluler"
              aria-label="Menu seluler"
              className="border-t border-[#e2eaf1] bg-white px-4 py-3 lg:hidden"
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
                        "flex min-h-11 items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-semibold",
                        active
                          ? "bg-[#e6f6f3] text-[#115e59]"
                          : "text-[#334155] hover:bg-[#eef3f7]",
                      ].join(" ")}
                    >
                      <Icon className="h-5 w-5 shrink-0" />
                      <span>{item.label}</span>
                    </Link>
                  )
                })}
                <div className="pt-2 border-t border-[#e2eaf1] mt-2 flex items-center justify-between px-3 py-1">
                  <Link
                    href="/"
                    onClick={() => setMobileMenuOpen(false)}
                    className="text-sm font-semibold text-[#4a6075] hover:text-[#17314a]"
                  >
                    Halaman publik
                  </Link>
                  <Link
                    href="/login"
                    onClick={() => setMobileMenuOpen(false)}
                    className="text-sm font-semibold text-[#0f766e] hover:text-[#115e59]"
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
          className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 pb-24 sm:px-6 lg:pb-10"
        >
          {children}
        </main>

        {/* Mobile bottom navigation */}
        <nav
          aria-label="Navigasi cepat seluler"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-[#d5dfe8] bg-white lg:hidden"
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
                    active ? "text-[#0f766e]" : "text-[#4a6075]",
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
