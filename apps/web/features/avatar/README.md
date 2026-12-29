# Fitur Avatar 3D BISINDO (WBS S1-16)

Modul pemutar avatar VRM 1.0 sisi browser yang dapat dipakai ulang oleh RuangSetara Live (`S2-12`), RuangSetara Studio (`S2-13`), dan halaman uji lokal `/avatar`.

## Struktur
- `contracts.ts`: katalog dua kandidat VRM (`bisindo-male.vrm` dan `bisindo-female.vrm`), validator klip keyframe JSON canonical (TDD §11.2), dan pemetaan 6 status penerjemahan.
- `rig-diagnostic-clip.ts`: klip uji rig teknis lokal (bukan isyarat BISINDO) untuk memverifikasi pose netral, ruang gerak tangan, sendi jari, dan ekspresi wajah pada kedua VRM.
- `vrm-engine.ts`: controller Three.js + `@pixiv/three-vrm` (pose netral, framing otomatis per proporsi tulang, pemutar klip JSON canonical, pengelolaan WebGL context lost & cleanup GPU).
- `avatar-canvas.tsx`: komponen kanvas WebGL lazy-loaded tanpa SSR (`ssr: false`) dengan `ErrorBoundary`.
- `avatar-player.tsx`: pembungkus UI aksesibel dengan kontrol ukuran (`Normal` / `Diperbesar`), tampil/sembunyi, pilih karakter, dan fallback subtitle saat 3D gagal atau WebGL tidak tersedia.

## Sumber Aset Tunggal
File VRM disimpan sekali saja di `assets/avatars/` pada root repo. Skrip `apps/web/scripts/sync-avatars.mjs` menyalinnya ke `apps/web/public/avatars/` (di-gitignore) saat `predev` / `prebuild`.
