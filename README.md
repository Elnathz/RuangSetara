# RuangSetara

Ruang belajar daring inklusif dengan subtitle dan avatar BISINDO 3D dari ucapan Bahasa Indonesia.

Dua fitur inti: **Live** untuk pertemuan langsung dan **Studio** untuk mengolah video atau audio menjadi materi yang dapat diputar dengan isyarat. RuangSetara bukan LMS dan tidak menggantikan juru bahasa isyarat profesional.

## Mulai bekerja

1. Baca [SETUP.md](SETUP.md) untuk persiapan perangkat, GitHub, Supabase dan VPS.
2. Baca [AGENTS.md](AGENTS.md) dan instruksi pada folder sesuai role sebelum meminta AI agent menulis kode.
3. Kerjakan tugas sesuai prioritas dan tanggal di [WBS](https://docs.google.com/spreadsheets/d/1-4Il05Mt-OC2VAs6aTyX3MmpdUnd7hheEzAZv2DgWss/edit).

## Pembagian tim

| Anggota | Role | Kepemilikan |
| --- | --- | --- |
| Farros | PM, Backend, AI dan 3D | Engine penerjemahan, library animasi, kontrak AI, keputusan scope |
| Ilham | Full-stack | Core app, Supabase, LiveKit, Studio orchestration, deployment |
| Iqbal (norelac) | Frontend | Implementasi tampilan, aksesibilitas dan integrasi visual |
| Delvia | UI/UX dan Dokumentasi | Desain, proposal, materi presentasi dan alur demo |

## Struktur

- `apps/web`: aplikasi Next.js
- `services/ai`: layanan internal FastAPI
- `packages/contracts`: kontrak antarbagian
- `assets`, `tools/motion`: katalog isyarat, avatar dan pipeline motion
- `supabase/migrations`: perubahan database
- `infrastructure`: Docker Compose, Caddy dan deployment
- `docs`: catatan keputusan dan pengujian

Branch `develop` untuk integrasi, `main` untuk rilis stabil. Setiap fitur memakai branch sendiri dan pull request.

**Status awal:** scaffold web dan API health check. Fitur komunikasi, pengenalan ucapan, penerjemahan BISINDO, avatar, autentikasi dan Studio belum diimplementasikan. Data dan kredensial tidak berada di repository.
