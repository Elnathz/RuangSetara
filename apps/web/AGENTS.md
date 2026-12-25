# Instruksi Web

Pemilik: Iqbal untuk UI/client, Ilham untuk server routes, auth dan data layer. Delvia menyediakan desain. Farros menyediakan format cue dan gerakan.

- UI di components dan features, server-only di lib/server, routes di app. Jangan memindah logika otorisasi ke browser.
- Gunakan desain Figma yang disetujui dan komponen aksesibel. Uji HP/laptop, keyboard, status loading/error, subtitle, avatar, dan fallback.
- Jika kontrak belum siap, gunakan fixture nonpribadi yang jelas ditandai di kode/test. Jangan menjadikan fixture hasil produk sebenarnya.
- Jangan membuka P1 yang dibekukan. Ikuti PRD Live/Studio, bukan LMS.
- Uji dengan pnpm lint, pnpm typecheck dan pnpm build dari root. Beri screenshot jika perubahan visual. Handoff dan review lintas-role.
