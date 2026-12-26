import type { Metadata } from "next"
import type { ReactNode } from "react"
import "./globals.css"

export const metadata: Metadata = {
  title: {
    default: "RuangSetara | Pembelajaran Inklusif Berbasis BISINDO",
    template: "%s | RuangSetara",
  },
  description:
    "Platform pembelajaran daring inklusif dengan subtitle dan avatar 3D BISINDO otomatis untuk kelas langsung dan pengolahan materi audiovisual.",
}

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="id">
      <body>
        <a
          href="#konten-utama"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-lg focus:bg-[#0f766e] focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-white"
        >
          Langsung ke konten utama
        </a>
        {children}
      </body>
    </html>
  )
}
