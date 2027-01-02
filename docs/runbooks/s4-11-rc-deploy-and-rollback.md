# Runbook Deploy RC & Rollback (WBS S4-11 / TDD §18.3 & §19.2)

Dokumen ini menjadi panduan operasional ringkas untuk rilis kandidat (**RC**, target 5 Januari 2027), verifikasi kesehatan layanan pasca-deploy, dan prosedur rollback aman pada VPS RuangSetara.

> **Keamanan:** Jangan pernah menuliskan nilai secret, password, token, atau data pribadi pengguna ke dalam dokumen, log, atau commit repository.

## 1. Checklist Pra-Deploy RC

1. **Integrasi kode & CI hijau:**
   - Pastikan seluruh PR P0 target RC telah di-merge ke `develop` dan workflow `Quality checks` (`ci.yml`) lulus untuk `web` dan `ai`.
   - Catat commit SHA kandidat rilis (`git rev-parse origin/develop`), versi `LIBRARY_VERSION`, dan `RIG_VERSION`.
2. **Backup database pra-migrasi (wajib sebelum perubahan skema):**
   - Pastikan backup terbaru tersedia di VPS sebelum menjalankan migrasi SQL baru.
   - Jangan jalankan migrasi destruktif tanpa backup terverifikasi.
3. **Migrasi Supabase berurutan (`supabase/migrations/`):**
   - Pastikan seluruh migrasi mulai dari `20261229000001_init_p0_schema_and_rls.sql` hingga migrasi terbaru (termasuk `20261231000007_pti_context.sql` yang sudah ada di `develop` dan `20261230000006_studio_job_queue_rpcs.sql` setelah PR `#46` di-merge) sudah diterapkan dan RLS aktif pada seluruh tabel `public.*`.
4. **Kapasitas VPS & kuota eksternal (`TDD §19.2`):**
   - Cek ruang disk bebas di VPS (`df -h`): peringatan `< 10 GB`, tolak unggahan `< 8 GB`.
   - Cek penggunaan kuota LiveKit Cloud dan Supabase Free (pastikan proyek Supabase aktif/tidak pause).
   - Verifikasi seluruh variabel wajib di `/srv/ruangsetara/.env` sesuai `.env.example` tersedia (`APP_DOMAIN`, `APP_URL`, `CADDY_CONFIG`, `STAGING_USER`/`STAGING_PASSWORD_HASH` untuk staging, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `AI_INTERNAL_URL`, `INTERNAL_API_TOKEN`, `UPLOAD_SIGNING_KEY`, `MEDIA_ROOT`, `LIBRARY_VERSION`, `RIG_VERSION`), serta seluruh feature flag P1 (`BISINDO_RECOGNITION`, `STUDIO_CORRECTION`, `RECORDING`, `SHARE`, `EXPORT`, `RESET_PASSWORD`, `ADMIN`, `QUOTA`) tetap `false`.

## 2. Prosedur Deploy (Staging / RC)

Deployment otomatis berjalan melalui `.github/workflows/deploy-staging.yml` setiap kali commit masuk ke `develop` (dengan `vars.STAGING_DEPLOY_ENABLED == 'true'`) atau melalui `workflow_dispatch`. Kedua job (`quality` dan `deploy`) tetap memeriksa `github.ref == 'refs/heads/develop'` serta `vars.STAGING_DEPLOY_ENABLED == 'true'` pada dispatch manual.

Untuk pemicu manual (`workflow_dispatch`) — jalankan hanya saat deploy sudah disetujui, flag bernilai `true`, dan target branch benar:
```sh
gh variable get STAGING_DEPLOY_ENABLED
gh workflow run deploy-staging.yml --ref develop
gh run list --workflow deploy-staging.yml --branch develop --event workflow_dispatch --limit 5
gh run view "$RUN_ID" --json headSha,conclusion,jobs
```
Pilih `$RUN_ID` yang sesuai waktu serta SHA target, pastikan job `deploy` berstatus `success` (bukan `skipped`), lalu cocokkan revisi aktif staging dengan `headSha` sebelum smoke test.

Alur yang dieksekusi workflow di VPS (`/srv/ruangsetara`):
1. `git fetch origin develop` dan verifikasi working tree bersih (`git status --porcelain`).
2. `git checkout develop && git merge --ff-only <COMMIT_SHA>`.
3. `docker compose --env-file .env -f infrastructure/compose.yml config --quiet`.
4. `docker compose --env-file .env -f infrastructure/compose.yml up -d --build --wait`.
5. Healthcheck internal container:
   - `web`: `GET http://127.0.0.1:3000/api/healthz` -> `200`
   - `web`: `POST http://127.0.0.1:3000/api/v1/studio/uploads` (tanpa sesi) -> `401` / `403`
   - `ai`: `GET http://127.0.0.1:8000/healthz` -> `200`

## 3. Verifikasi Pasca-Deploy (Smoke Check)

1. **Header keamanan & gerbang staging:**
   - `GET https://dev.ruangsetara.biz.id/api/healthz` (dengan kredensial staging) -> `200`, menyertakan `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, dan `Strict-Transport-Security`.
   - `POST https://dev.ruangsetara.biz.id/api/v1/webhooks/livekit` tanpa Basic Auth dengan tanda tangan palsu -> `401`.
2. **Alur inti aplikasi:**
   - Login -> `GET /api/v1/me` (`200`, `Cache-Control: no-store`).
   - Buat & mulai rapat Live (`pti_basic`), uji 2 pengguna (termasuk izin kamera/mikrofon & Smart Repeat), lalu akhiri rapat dan pastikan `system_capacity.active_room_id IS NULL`.
   - Unggah berkas Studio (`PUT /uploads/:id`), cek progres worker hingga `ready`, putar ulang dengan `Range` (`206`), lalu hapus materi dan pastikan data/berkas terbersihkan.
3. **Catat hasil rilis:**
   - Simpan SHA commit, waktu deploy, daftar migrasi aktif, dan hasil smoke check aktual di `docs/tests/`.

## 4. Prosedur Rollback Aman (`TDD §18.3` & `T13`)

> **Status uji:** Prosedur rollback di bawah ini adalah dokumen operasional; simulasi rollback aktual terhadap staging (`T13`) **belum diuji** dan akan dicatat hasilnya di `docs/tests/` setelah dijalankan.

Jalankan rollback apabila deploy baru menyebabkan healthcheck gagal, regresi P0 kritis pada Live/Studio, atau kebocoran otorisasi:

1. **Hentikan sesi aktif secara terkoordinasi:**
   - Akhiri pertemuan Live yang sedang berjalan dari UI/API agar `system_capacity.active_room_id` terlepas dan bot berhenti bersih.
2. **Kembalikan kode ke versi stabil terakhir:**
   - **Jalur utama (via GitHub & CI/CD):** siapkan revert di branch pemulihan dari `develop` terbaru:
     ```sh
     git fetch origin develop
     git switch -c fix/s4-11-rollback origin/develop
     git show -s --format='%H %P %s' "$BAD_SHA"
     ```
     - Jika commit memiliki **satu parent**, jalankan `git revert "$BAD_SHA"`.
     - Jika commit adalah **merge commit** (dua parent), periksa riwayat kedua parent terlebih dahulu; gunakan `git revert -m 1 "$BAD_SHA"` hanya jika parent pertama adalah `develop` sebelum merge (jika berbeda, pilih nomor parent `develop` yang benar).
     - Periksa diff dan jalankan tes, lalu ajukan PR ke `develop` agar workflow `deploy-staging.yml` melakukan deploy ulang dengan jejak audit lengkap.
   - **Jalur darurat (langsung di VPS bila CI/CD tidak dapat menunggu):**
     ```bash
     cd /srv/ruangsetara
     git checkout --detach <LAST_GOOD_SHA>
     docker compose --env-file .env -f infrastructure/compose.yml up -d --build --wait
     docker compose --env-file .env -f infrastructure/compose.yml ps
     ```
     *(Deploy CI/CD berikutnya tetap menjalankan `git checkout develop && git merge --ff-only`, sehingga posisi detached HEAD kembali bersih otomatis. Jangan menjalankan downgrade skema SQL destruktif terhadap database yang sudah berisi data pengguna; migrasi dirancang expand/backward-compatible.)*
3. **Verifikasi kesehatan pasca-rollback:**
   - Pastikan `web /api/healthz` (`200`), `ai /healthz` (`200`), login, dan akses koleksi Studio kembali normal.
   - Pastikan `public.system_capacity` memiliki `active_room_id IS NULL` bila tidak ada sesi Live aktif.
4. **Pemulihan backup database (hanya jika terjadi korupsi data):**
   - Uji restore dump pada proyek/database terpisah terlebih dahulu sebelum menyentuh lingkungan utama.
5. **Dokumentasikan insiden:**
   - Catat commit gagal, commit rollback, waktu kejadian, akar masalah, dan langkah pencegahan sebelum mencoba deploy ulang.

## 5. Audit Harian Minimum P0 (`TDD §19.2`)

- `docker stats --no-stream` (pantau CPU >85% berkepanjangan atau lonjakan RAM/OOM).
- `df -h` (pastikan ruang disk bebas >= 10 GB; bersihkan stale temp/staging bila perlu).
- Periksa baris `public.system_capacity` (`active_room_id`, `reserved_bytes`) dan aset `status = 'deleting'` yang tertunda.
