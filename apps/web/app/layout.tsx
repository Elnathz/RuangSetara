import type { Metadata } from "next"
import { Plus_Jakarta_Sans } from "next/font/google"
import type { ReactNode } from "react"
import { HighContrastSync } from "@/components/layout/high-contrast-sync"
import "./globals.css"

const plusJakartaSans = Plus_Jakarta_Sans({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700", "800"],
  variable: "--font-jakarta",
  display: "swap",
})

export const metadata: Metadata = {
  title: {
    default: "RuangSetara | Satu Ruang, Banyak Cara Belajar",
    template: "%s | RuangSetara",
  },
  description:
    "Platform pembelajaran daring inklusif dengan subtitle Bahasa Indonesia dan visual avatar 3D BISINDO otomatis untuk pertemuan langsung dan pengolahan materi audiovisual.",
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id" className={plusJakartaSans.variable}>
      <body>
        <HighContrastSync />
        <a
          href="#konten-utama"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-[#9312aa] focus:px-5 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-white"
        >
          Langsung ke konten utama
        </a>
        {children}
      </body>
    </html>
  )
}
