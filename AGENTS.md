# AGENTS.md | RuangSetara

Instruksi repositori untuk anggota tim dan asisten coding. Berlaku sejak 25 Desember 2026. Gunakan instruksi yang lebih spesifik di subdirektori jika ada. Baca sumber dan pahami perubahan sebelum menulis kode.

## 1. Acuan dan batas produk

- PRD RuangSetara v2.2 menetapkan ruang lingkup produk dan pengalaman pengguna. TDD v1.0 menetapkan kontrak, arsitektur dan strategi teknis. WBS yang aktif menetapkan PIC, ID pekerjaan, jadwal serta status prioritas.
- Keputusan terbaru: deployment development mulai Sprint 1, target 26 Desember. Full-stack adalah Ilham. P1/P2 dibekukan di WBS. Jika ada konflik dokumen, catat dan tanyakan Farros sebelum mengubah scope atau kontrak.
- P0: dua layanan, Live (ucapan ke subtitle dan avatar BISINDO secara langsung, Smart Repeat Request) dan Studio (file audio/video ke subtitle dan urutan animasi yang selaras dengan pemutar). Tidak ada LMS, kelas permanen, tugas, nilai, atau forum sekolah.
- P1 diaktifkan hanya melalui keputusan Farros setelah kesiapan P0, proposal, video awal dan tenggat dikonfirmasi. P2 setelah kompetisi. Jangan menambahkan atau menampilkan fitur yang dibekukan.
- Target internal: pembuktian awal 27 Desember, integrasi awal 30 Desember, P0 2 Januari, rilis/berkas/video awal 5 Januari, video final 8 Januari, paket final 9 Januari. Batas resmi 10 Januari 2027 menurut konfirmasi tim.

## 2. Ownership dan handoff

| Role | PIC | Ownership utama |
| --- | --- | --- |
| Project Manager, Backend, AI & 3D Engineer | Farros | Keputusan scope, arsitektur mesin penerjemahan, STT dan VAD, NLP, validasi kosakata, motion extraction, rig, animasi, layanan FastAPI AI, pengujian AI dan gate rilis. |
| Full-Stack Engineer | Ilham | Core app server, Supabase Auth dan Postgres, RLS dan migrasi, LiveKit, layanan akun, room, repeat, upload, antrean dan koleksi Studio, CI/CD, VPS dan keamanan deployment. |
| Frontend Engineer | Iqbal (norelac) | Client UI, integrasi API, Live dan Studio, pemutar, avatar browser, status penerjemahan, aksesibilitas dan responsivitas. |
| UI/UX Designer & Documentation | Delvia | Figma, prototipe, komponen desain, handoff ke Iqbal, pemeriksaan visual internal, proposal, storyboard dan video. Bukan pemilik kode, data AI atau server. |

- Farros dan Ilham menyetujui kontrak layanan bersama. Ilham bertanggung jawab atas otorisasi pada server aplikasi, Farros pada validasi dan akses layanan internal, Iqbal pada konsumsi kontrak.
- Iqbal dan Delvia menyepakati tampilan. Ilham menghubungkan layanan dan akses. Farros menyerahkan rig, manifest, cue dan contoh data yang aman untuk integrasi.
- Perubahan shared contract, schema, route publik atau kebijakan akses wajib diberitahukan kepada pihak terdampak dan diperiksa oleh pemiliknya.
- Jangan mengambil pekerjaan role lain secara diam-diam. Buat issue atau pembicaraan singkat untuk menghindari perubahan bertabrakan. Kepemilikan tidak berarti melarang bantuan.
- Jangan membuat komit palsu, mengatasnamakan anggota, merekrut calon pengguna atas nama Delvia, atau menandai WBS selesai tanpa bukti nyata.

## 3. Struktur repository

| Lokasi | Pemilik utama |
| --- | --- |
| apps/web/app, components, features | Iqbal (UI) dan Ilham (server routes) |
| apps/web/lib/server | Ilham |
| services/ai | Farros |
| packages/contracts | Farros + Ilham, review Iqbal |
| supabase/migrations | Ilham |
| assets/catalog, avatars, animations, tools/motion | Farros |
| infrastructure, .github/workflows | Ilham |
| docs, proposal dan artefak desain | Delvia, dengan review Farros dan pemilik teknis |

Monorepo ini menggunakan pnpm dan uv. Jangan membuat repo kedua untuk frontend, backend, AI, atau aset. Pisahkan perubahan berdasarkan modul dan issue.

## 4. Alur kerja setiap tugas

1. Tentukan siapa pemilik pekerjaan. Baca WBS ID, PRD/TDD bagian terkait, AGENTS.md dan instruksi subdirektori.
2. Orientasi dengan Graphify untuk hubungan antarfile, lalu verifikasi file yang benar-benar akan diubah.
3. Ambil branch develop terbaru. Buat branch per fitur: `feat/s1-13-auth`, `fix/s4-02-mobile-layout`, atau `docs/s1-08-proposal`. Jangan memakai branch per orang.
4. Buat perubahan kecil, tidak menambah dependensi tanpa kebutuhan, dan hindari refactor di luar tugas.
5. Jalankan lint, typecheck, build dan tes yang relevan. Laporkan perintah serta hasil aktual. Jika belum bisa menguji, sebutkan alasannya.
6. Commit ringkas, contoh `feat(auth): add session validation (S1-13)`. Buka PR ke develop dengan WBS ID, FR ID jika ada, bukti uji, risiko dan reviewer.
7. Selalu minta minimal satu reviewer bukan author. Perubahan kontrak, keamanan dan database perlu review silang pemilik teknis. Rilis develop ke main hanya setelah gate Farros.
8. Perbarui status WBS dan bukti setelah hasil benar-benar diterima. Jangan mengubah main secara langsung untuk pekerjaan fitur.

## 5. Aturan implementasi

### Web dan aksesibilitas

- Next.js App Router, TypeScript strict, Tailwind dan shadcn/ui sesuai desain yang disetujui. Pertahankan pemisahan Server Component dan Client Component. Jangan mengirim rahasia ke client.
- Gunakan komponen ulang, form dengan label, navigasi keyboard, fokus terlihat, kontras memadai, responsif, dan feedback loading/error. Tangan serta wajah avatar harus terlihat.
- Render 3D secara lazy di browser. Sinkronkan avatar dan subtitle terhadap sumber waktu resmi. Preferensi avatar hanya berlaku pada pemiliknya.
- Jangan hardcode fitur sukses atau video contoh menjadi seolah hasil penerjemahan aktual.

### Backend dan data

- Otorisasi setiap operasi sensitif pada data layer atau route handler. RLS wajib untuk data milik pengguna. Identitas dan role berasal dari sesi server, bukan input browser.
- Gunakan migrasi berurutan. Validasi server untuk file MP4/MP3/WAV, maksimal 150 MB dan 10 menit, kepemilikan, status pekerjaan, room dan kapasitas. Satu room aktif global, maksimum 10 manusia termasuk host, dengan bot terpisah.
- LiveKit SFU siap pakai. Tidak membangun SFU sendiri. Cegah permintaan repeat ganda, simpan konteks yang sah, dan dukung kondisi jaringan gagal.
- Simpan file privat pada volume server. Jangan menaruh materi pribadi di folder publik, GitHub, Graphify atau storage tanpa otorisasi.

### AI dan 3D

- Prioritas pembuktian ucapan baru ke subtitle dan gerakan avatar, bukan jumlah kosakata yang diklaim. STT lokal Faster-Whisper, VAD, aturan BISINDO dan registry gerakan dengan sumber legal.
- Gunakan pose/hand/face landmark offline, retarget dan inspeksi tangan, wajah, makna, ragam dan transisi. Satu rig konsisten. KalidoKit hanya kandidat adapter offline sesuai TDD.
- Tampilkan status Mendengarkan, Menyusun isyarat, Menampilkan isyarat atau Teks ditampilkan sesuai kondisi nyata. Untuk istilah tak didukung gunakan fallback teks, tidak menebak gerak.
- Live didahulukan dari Studio. Benchmark STT pada VPS, tidak mengandalkan laptop Farros untuk layanan publik. Catat waktu tunggu, cakupan, kualitas dan keterbatasan aktual.
- Jangan menyatakan terjemahan menggantikan penuh juru bahasa isyarat atau mengklaim validasi pengguna sebelum ada hasil yang sah.

### Dokumentasi dan etika

- Bahasa Indonesia jelas dan tidak bertele-tele. Dokumentasikan tujuan, alur, keputusan, keterbatasan, lisensi, sumber dataset dan hasil yang diuji. Gunakan data ilustratif berizin.
- Tidak mengarang hasil, feedback calon pengguna, kutipan, lisensi, atau performa. Proposal dan video menunjukkan masukan baru yang benar-benar diproses.
- Jangan menyimpan kontak, akun juri, biometrik, wawancara privat, rahasia, data anak, file mentah, atau prompt yang mengandung data privat di repo.

## 6. Secrets dan deployment

- Gunakan .env lokal atau secret manager. .env.example hanya nama variabel dan contoh nonrahasia.
- Password VPS berbeda dari password database dan API credentials. IP/username/password boleh untuk provisioning manual bila diizinkan, gunakan akun non-root dengan sudo.
- Untuk CI/CD otomatis gunakan SSH key khusus deployment dan verifikasi known hosts. Pisahkan akses GitHub baca repo dari akses server. Jangan memakai password anggota, root login, atau private key bersama.
- Develop untuk integrasi staging, main untuk rilis stabil. Jangan mengubah VPS Pulih. Jangan menjalankan dua stack AI berat bersamaan sebelum kapasitas teruji.
- Jangan membuka port FastAPI, DB atau Next.js langsung ke internet. Caddy menjadi pintu HTTPS. Staging dilindungi, production mengikuti otorisasi aplikasi.
- Jangan menjalankan deploy, reset database, penghapusan volume, perubahan firewall atau rotasi secret tanpa otorisasi Farros/Ilham dan rencana pemulihan.

## 7. Commands

Dari root repo:

```bash
pnpm install --frozen-lockfile
pnpm dev
pnpm lint
pnpm typecheck
pnpm build
```

AI, dari `services/ai`:

```bash
uv sync --locked
uv run uvicorn app.main:app --reload --port 8000
uv run --locked pytest -q
```

Docker Compose dari root:

```bash
docker compose --env-file .env -f infrastructure/compose.yml config --quiet
docker compose --env-file .env -f infrastructure/compose.yml up -d --build
```

Perintah setup lengkap ada di SETUP.md. Scaffold awal hanya mendukung pemeriksaan liveness web/AI. Implementasikan fitur dari WBS secara bertahap.

## 8. Graphify, wajib untuk orientasi lintas modul

- Skill resmi Graphify CLI (paket PyPI `graphifyy`, bukan paket lain yang namanya mirip) terpasang dalam lingkup project untuk Codex. Ikuti panduan SETUP.md bila CLI belum tersedia di perangkat.
- Baca laporan graph yang tersedia atau gunakan `graphify query "pertanyaan tentang modul"` sebelum menyentuh alur lebih dari satu komponen. Graph hanya indeks, bukan pengganti pembacaan file sumber dan pengujian.
- Bangun indeks code-only lokal untuk menjaga biaya dan privasi. File `.graphifyignore` mengecualikan kredensial, rekaman, dataset mentah, bobot model dan keluaran graph. Periksa daftar file sebelum pemrosesan yang menggunakan model.
- Refresh graph setelah perubahan kode yang signifikan atau perpindahan branch dengan `graphify update .`. Jika graph belum ada, gunakan skill Graphify untuk membangun graph code-only terlebih dulu. Jangan menghambat pekerjaan kecil bila graph belum tersedia.
- Jangan commit `graphify-out/`. Skill dan kebijakan repo boleh di-commit. Jangan mengirim dokumen atau media privat ke pemrosesan semantik.
- Skill tambahan boleh mengikuti preferensi masing-masing anggota selama tidak mengubah keputusan TDD, tidak menginstal dependency produksi tanpa review, tidak meminta rahasia, dan tidak menambah scope.

## graphify

Build a local code-only knowledge graph at graphify-out/. Generated results are not tracked in Git.

When the user types `/graphify`, use the installed graphify skill or instructions before doing anything else.

Rules:
- When graphify-out/graph.json exists, use the graph before your first grep, search or source-file read for a codebase question, and put this rule in every subagent prompt that explores code. For a precise structural lookup, run a terse `file:line` command — `graphify def NAME`, `graphify callers NAME` / `graphify callees NAME` (add `--depth 3` for callers of callers), `graphify chain FROM TO`, `graphify importers FILE`, `graphify tests NAME`, or `graphify outline FILE`; `callers` already cross-checks with rg, so do not grep again to confirm. Use `graphify query "<question>"` for a broad question about how a feature spans files. Read raw files only for the lines these commands point to. Use `graphify path "<A>" "<B>"` for relationships and `graphify explain "<concept>"` for focused concepts. When the answer is under a Markdown heading, `graphify section "<heading>"` prints that section's text, so the .md need not be opened. These return a scoped subgraph, usually much smaller than GRAPH_REPORT.md or raw grep output.
- Dirty graphify-out/ files are expected after hooks or incremental updates; dirty graph files are not a reason to skip graphify. Only skip graphify if the task is about stale or incorrect graph output, or the user explicitly says not to use it.
- If graphify-out/wiki/index.md exists, use it for broad navigation instead of raw source browsing.
- Read graphify-out/GRAPH_REPORT.md only for broad architecture review or when query/path/explain do not surface enough context.
- After modifying code, run `graphify update .` to keep the graph current (AST-only, no API cost).
