# ADR 0001: Kerangka awal
Status: usulan baseline implementasi 25 Desember 2026, bukan klaim fitur selesai.

- Monorepo berbasis Next.js App Router, FastAPI, Supabase, LiveKit, Docker Compose dan Caddy sesuai TDD v1.0.
- Node.js 22 LTS (minimal 22.13 untuk pnpm 11), Python 3.11, lockfile pnpm dan uv.
- Next.js 16.5.2 dipilih dari rilis keamanan resmi 15 Desember 2026. Notasi versi image hanya baseline, pin digest sebelum rilis.
- Endpoint health hanya menyatakan service berjalan. Tidak menyatakan STT, dataset atau avatar siap.
- Development pada branch develop dan subdomain staging. Rilis main setelah gate, bukan dua stack AI berat bersamaan.
- SSH key opsional saat provisioning. CI/CD otomatis hanya setelah kredensial deployment terpisah dan host key diverifikasi.
- Graphify untuk orientasi dan analisis codebase, bukan bukti fungsi atau pengganti pengujian.
