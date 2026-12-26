import type { Metadata } from "next"
import { Afacad, Inter } from "next/font/google"
import type { ReactNode } from "react"
import "./globals.css"

const afacad = Afacad({
  subsets: ["latin"],
  weight: ["500", "600", "700"],
  variable: "--font-afacad",
  display: "swap",
})

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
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
    <html lang="id" className={`${afacad.variable} ${inter.variable}`}>
      <body>
        <a
          href="#konten-utama"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:bg-[#9317a8] focus:px-5 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-white"
        >
          Langsung ke konten utama
        </a>
        {children}
      </body>
    </html>
  )
}
