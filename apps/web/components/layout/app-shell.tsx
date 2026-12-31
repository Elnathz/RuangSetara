"use client"

import Link from "next/link"
import { usePathname, useRouter } from "next/navigation"
import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react"
import {
  CloseIcon,
  HomeIcon,
  MenuIcon,
  SettingsIcon,
  StudioFilmIcon,
  VideoLiveIcon,
} from "@/components/ui"
import {
  getHighContrastSnapshot,
  getPreferencesSnapshot,
  getServerHighContrastSnapshot,
  getServerPreferencesSnapshot,
  subscribeHighContrast,
  subscribePreferences,
} from "@/features/auth/accessibility-preferences"
import {
  getAccountSessionSnapshot,
  getServerAccountSessionSnapshot,
  isLogoutConfirmed,
  logoutAccount,
  refreshAccountSession,
  subscribeAccountSession,
} from "@/features/auth/account-session"

interface SidebarNavItem {
  href: string
  label: string
  icon: string
  activeIcon?: string
  matchPath: string
}

const sidebarItems: SidebarNavItem[] = [
  {
    href: "/dashboard",
    label: "Beranda",
    icon: "/images/app/nav-beranda.svg",
    activeIcon: "/images/app/nav-beranda-active.svg",
    matchPath: "/dashboard",
  },
  {
    href: "/live",
    label: "Live",
    icon: "/images/app/nav-live.svg",
    matchPath: "/live",
  },
  {
    href: "/live#jadwal",
    label: "Jadwal & Riwayat",
    icon: "/images/app/nav-jadwal.svg",
    activeIcon: "/images/app/nav-jadwal-active.svg",
    matchPath: "/live#jadwal",
  },
  {
    href: "/studio",
    label: "Studio",
    icon: "/images/app/nav-studio.svg",
    matchPath: "/studio",
  },
  {
    href: "/settings",
    label: "Pengaturan",
    icon: "/images/app/nav-pengaturan.svg",
    activeIcon: "/images/app/nav-pengaturan-active.svg",
    matchPath: "/settings",
  },
  {
    href: "/bantuan",
    label: "Bantuan",
    icon: "/images/app/nav-bantuan.svg",
    activeIcon: "/images/app/nav-bantuan-active.svg",
    matchPath: "/bantuan",
  },
]

const mobileBottomItems = [
  { href: "/dashboard", label: "Beranda", icon: HomeIcon },
  { href: "/live", label: "Live", icon: VideoLiveIcon },
  { href: "/studio", label: "Studio", icon: StudioFilmIcon },
  { href: "/settings", label: "Atur", icon: SettingsIcon },
]

export interface AppShellProps {
  title: string
  breadcrumb?: string
  subtitle?: string
  hidePageHeader?: boolean
  actions?: ReactNode
  activeNav?: string
  children: ReactNode
}

export function AppShell({
  title,
  breadcrumb,
  subtitle,
  hidePageHeader = false,
  actions,
  activeNav,
  children,
}: AppShellProps) {
  const pathname = usePathname()
  const router = useRouter()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [loggingOut, setLoggingOut] = useState(false)
  const [logoutError, setLogoutError] = useState<string | null>(null)
  const prefs = useSyncExternalStore(
    subscribePreferences,
    getPreferencesSnapshot,
    getServerPreferencesSnapshot
  )
  const highContrast = useSyncExternalStore(
    subscribeHighContrast,
    getHighContrastSnapshot,
    getServerHighContrastSnapshot
  )
  const session = useSyncExternalStore(
    subscribeAccountSession,
    getAccountSessionSnapshot,
    getServerAccountSessionSnapshot
  )

  useEffect(() => {
    void refreshAccountSession()
  }, [])

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.dataset.highContrast = highContrast
        ? "true"
        : "false"
    }
  }, [highContrast])

  const isAuthenticated = session.status === "authenticated" && Boolean(session.profile)
  const displayName =
    session.profile?.display_name ||
    (session.status === "unauthenticated"
      ? "Belum masuk"
      : session.status === "error"
        ? "Sesi belum terhubung"
        : "Memeriksa sesi")
  const subLabel =
    session.profile?.email ||
    (session.status === "unauthenticated"
      ? "Masuk untuk sinkronisasi"
      : session.status === "error"
        ? "Layanan akun tidak tersedia"
        : "Menghubungkan ke server...")
  const initial = isAuthenticated
    ? displayName.trim().charAt(0).toUpperCase() || "R"
    : "R"

  async function handleLogout() {
    if (loggingOut) return
    setLoggingOut(true)
    setLogoutError(null)
    try {
      const result = await logoutAccount()
      if (!result.ok && !isLogoutConfirmed(result)) {
        setLogoutError(
          result.message ||
            "Server belum mengonfirmasi sesi keluar. Periksa koneksi Anda lalu coba lagi."
        )
        return
      }
      setMobileMenuOpen(false)
      router.replace("/login")
      router.refresh()
    } finally {
      setLoggingOut(false)
    }
  }
  const accessibilityActive = prefs.avatarEnabled || prefs.captionsEnabled
  const accessibilityPillLabel =
    prefs.avatarEnabled && prefs.captionsEnabled
      ? "Aksesibilitas aktif"
      : prefs.captionsEnabled
        ? "Subtitle aktif"
        : prefs.avatarEnabled
          ? "Avatar aktif"
          : "Aksesibilitas nonaktif"

  const isSidebarActive = (item: SidebarNavItem) => {
    if (activeNav) return item.href === activeNav
    if (item.href === "/live#jadwal") return false
    return (
      pathname === item.matchPath ||
      (item.matchPath !== "/dashboard" &&
        !item.matchPath.includes("#") &&
        pathname.startsWith(`${item.matchPath}/`))
    )
  }

  return (
    <div className="min-h-screen bg-[#f8f6fb] text-[#1e1e24] lg:flex">
      {/* Desktop sticky sidebar matching Figma 496:1020 / 535:1299 */}
      <aside
        aria-label="Navigasi utama"
        className="hidden lg:sticky lg:top-0 lg:flex lg:h-dvh lg:w-[248px] lg:shrink-0 lg:flex-col lg:justify-between lg:overflow-y-auto lg:bg-white lg:px-5 lg:py-6 lg:shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)]"
      >
        <div className="flex flex-col gap-7">
          <Link
            href="/dashboard"
            className="inline-flex items-center gap-2.5 rounded-xl focus-visible:outline-offset-4"
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/images/app/icon-logo.svg"
              alt=""
              aria-hidden="true"
              width={30}
              height={30}
              className="h-[30px] w-[30px] shrink-0"
            />
            <span className="text-[16px] font-bold tracking-[-0.01em] text-[#1e1e24]">
              RuangSetara
            </span>
          </Link>

          <nav className="flex flex-col gap-1.5" aria-label="Menu RuangSetara">
            <p className="px-3.5 pb-1 text-[10px] font-bold tracking-[0.06em] text-[#6b6b76]">
              RUANG BELAJAR
            </p>
            {sidebarItems.map((item) => {
              const active = isSidebarActive(item)
              const iconSrc = active && item.activeIcon ? item.activeIcon : item.icon
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={[
                    "flex min-h-11 items-center gap-3 rounded-[12px] px-3.5 py-2.5 text-[13px] transition-colors",
                    active
                      ? "bg-[#f8dcff] font-bold text-[#6f0d82]"
                      : "font-medium text-[#1e1e24] hover:bg-[#f7f7fa]",
                  ].join(" ")}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={iconSrc}
                    alt=""
                    aria-hidden="true"
                    width={18}
                    height={18}
                    className="h-[18px] w-[18px] shrink-0"
                  />
                  <span>{item.label}</span>
                </Link>
              )
            })}
          </nav>
        </div>

        <div className="mt-6 space-y-2">
          <Link
            href={isAuthenticated ? "/settings" : "/login"}
            className="flex items-center gap-2.5 rounded-[14px] bg-[#f7f7fa] px-3 py-2.5 shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)] transition-colors hover:bg-[#fdf4ff]"
          >
            <span
              aria-hidden="true"
              className="flex h-[34px] w-[34px] shrink-0 items-center justify-center rounded-full bg-[#9312aa] text-[13px] font-bold text-white"
            >
              {initial}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[12px] font-semibold text-[#1e1e24]">
                {displayName}
              </p>
              <p className="truncate text-[11px] text-[#6b6b76]">{subLabel}</p>
            </div>
          </Link>

          {isAuthenticated ? (
            <button
              type="button"
              disabled={loggingOut}
              onClick={() => void handleLogout()}
              className="flex min-h-10 w-full items-center justify-center rounded-[12px] border border-[#e3dce7] bg-white px-3 text-[12px] font-semibold text-[#52525b] transition-colors hover:border-[#fca5a5] hover:bg-[#fee2e2] hover:text-[#b91c1c] disabled:opacity-60"
            >
              {loggingOut ? "Keluar..." : "Keluar akun"}
            </button>
          ) : null}

          {logoutError ? (
            <div
              role="alert"
              className="space-y-2 rounded-[12px] border border-[#fecaca] bg-[#fef2f2] p-2.5 text-[11px] leading-relaxed text-[#991b1b]"
            >
              <p className="font-semibold">Belum dapat keluar dari akun</p>
              <p>{logoutError}</p>
              <button
                type="button"
                disabled={loggingOut}
                onClick={() => void handleLogout()}
                className="inline-flex min-h-8 items-center rounded-full border border-[#fca5a5] bg-white px-3 text-[11px] font-semibold text-[#991b1b] transition-colors hover:bg-[#fee2e2] disabled:opacity-60"
              >
                {loggingOut ? "Mencoba keluar..." : "Coba keluar lagi"}
              </button>
            </div>
          ) : null}
        </div>
      </aside>

      {/* Main content column */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 bg-white shadow-[0_8px_18px_-3px_rgba(36,18,54,0.05),0_2px_4px_0_rgba(36,18,54,0.03)]">
          <div className="mx-auto flex h-[68px] max-w-[1220px] items-center justify-between gap-3 px-4 sm:px-6 lg:px-9">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setMobileMenuOpen((prev) => !prev)}
                aria-expanded={mobileMenuOpen}
                aria-controls="navigasi-seluler"
                className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-[#eae4f0] px-3.5 text-sm font-semibold text-[#1e1e24] hover:bg-[#f7f7fa] lg:hidden"
              >
                {mobileMenuOpen ? (
                  <CloseIcon className="h-4 w-4" />
                ) : (
                  <MenuIcon className="h-4 w-4" />
                )}
                <span>Menu</span>
              </button>

              <p className="truncate text-[13px] font-medium text-[#6b6b76]">
                {breadcrumb ?? title}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-3">
              <Link
                href="/settings"
                className={[
                  "hidden min-h-9 items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-semibold transition-colors sm:inline-flex",
                  accessibilityActive
                    ? "bg-[#fdf4ff] text-[#6f0d82] hover:bg-[#f8dcff]"
                    : "bg-[#f4f1f8] text-[#52525b] hover:bg-[#eae4f0]",
                ].join(" ")}
              >
                <span
                  aria-hidden="true"
                  className={[
                    "h-2 w-2 rounded-full",
                    accessibilityActive ? "bg-[#9312aa]" : "bg-[#6b6b76]",
                  ].join(" ")}
                />
                <span>{accessibilityPillLabel}</span>
              </Link>
              {actions}
            </div>
          </div>

          {mobileMenuOpen ? (
            <nav
              id="navigasi-seluler"
              aria-label="Menu seluler"
              className="border-t border-[#eae4f0] bg-white px-4 py-3 lg:hidden"
            >
              <div className="space-y-1">
                {sidebarItems.map((item) => {
                  const active = isSidebarActive(item)
                  const iconSrc =
                    active && item.activeIcon ? item.activeIcon : item.icon
                  return (
                    <Link
                      key={item.href}
                      href={item.href}
                      onClick={() => setMobileMenuOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className={[
                        "flex min-h-11 items-center gap-3 rounded-[12px] px-3.5 py-2.5 text-sm",
                        active
                          ? "bg-[#f8dcff] font-bold text-[#6f0d82]"
                          : "font-medium text-[#1e1e24] hover:bg-[#f7f7fa]",
                      ].join(" ")}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={iconSrc}
                        alt=""
                        aria-hidden="true"
                        width={18}
                        height={18}
                        className="h-[18px] w-[18px] shrink-0"
                      />
                      <span>{item.label}</span>
                    </Link>
                  )
                })}
                <div className="mt-2 flex items-center justify-between border-t border-[#eae4f0] px-3 pt-2.5">
                  <Link
                    href="/"
                    onClick={() => setMobileMenuOpen(false)}
                    className="inline-flex min-h-11 items-center text-sm font-semibold text-[#6b6b76] hover:text-[#1e1e24]"
                  >
                    Halaman publik
                  </Link>
                  {isAuthenticated ? (
                    <button
                      type="button"
                      disabled={loggingOut}
                      onClick={() => void handleLogout()}
                      className="inline-flex min-h-11 items-center text-sm font-semibold text-[#b91c1c] hover:underline disabled:opacity-60"
                    >
                      {loggingOut ? "Keluar..." : "Keluar akun"}
                    </button>
                  ) : (
                    <Link
                      href="/login"
                      onClick={() => setMobileMenuOpen(false)}
                      className="inline-flex min-h-11 items-center text-sm font-semibold text-[#9312aa] hover:text-[#6f0d82]"
                    >
                      Masuk / Daftar
                    </Link>
                  )}
                </div>
                {logoutError ? (
                  <div
                    role="alert"
                    className="mt-2 space-y-2 rounded-[12px] border border-[#fecaca] bg-[#fef2f2] p-3 text-xs leading-relaxed text-[#991b1b]"
                  >
                    <p className="font-semibold">Belum dapat keluar dari akun</p>
                    <p>{logoutError}</p>
                    <button
                      type="button"
                      disabled={loggingOut}
                      onClick={() => void handleLogout()}
                      className="inline-flex min-h-9 items-center rounded-full border border-[#fca5a5] bg-white px-3.5 text-xs font-semibold text-[#991b1b] transition-colors hover:bg-[#fee2e2] disabled:opacity-60"
                    >
                      {loggingOut ? "Mencoba keluar..." : "Coba keluar lagi"}
                    </button>
                  </div>
                ) : null}
              </div>
            </nav>
          ) : null}
        </header>

        <main
          id="konten-utama"
          className="mx-auto w-full max-w-[1220px] flex-1 px-4 py-6 pb-24 sm:px-6 sm:py-7 lg:px-9 lg:pb-10"
        >
          {!hidePageHeader ? (
            <header className="mb-6 space-y-1.5">
              <h1 className="text-[24px] font-bold tracking-[-0.015em] text-[#1e1e24] sm:text-[28px]">
                {title}
              </h1>
              {subtitle ? (
                <p className="max-w-3xl text-[14px] leading-relaxed text-[#6b6b76]">
                  {subtitle}
                </p>
              ) : null}
            </header>
          ) : null}
          {children}
        </main>

        {/* Mobile bottom navigation */}
        <nav
          aria-label="Navigasi cepat seluler"
          className="fixed inset-x-0 bottom-0 z-30 border-t border-[#eae4f0] bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
        >
          <div className="grid grid-cols-4">
            {mobileBottomItems.map((item) => {
              const active =
                pathname === item.href ||
                (item.href !== "/dashboard" && pathname.startsWith(`${item.href}/`))
              const Icon = item.icon
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  className={[
                    "flex min-h-14 flex-col items-center justify-center gap-1 px-2 py-2 text-xs font-semibold",
                    active ? "text-[#9312aa]" : "text-[#6b6b76]",
                  ].join(" ")}
                >
                  <Icon className="h-5 w-5" />
                  <span>{item.label}</span>
                </Link>
              )
            })}
          </div>
        </nav>
      </div>
    </div>
  )
}
