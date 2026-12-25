# Panduan Setup RuangSetara

**ITC 2026 | Panduan internal tim**
Sumber keputusan: PRD RuangSetara v2.2, TDD RuangSetara v1.0 dan WBS terbaru.

Repo: [Elnathz/RuangSetara](https://github.com/Elnathz/RuangSetara)
WBS: [Work Breakdown Structure RuangSetara](https://docs.google.com/spreadsheets/d/1-4Il05Mt-OC2VAs6aTyX3MmpdUnd7hheEzAZv2DgWss/edit)

Panduan ini dipakai untuk memulai pekerjaan bersama, bukan pengganti PRD atau TDD. Bagian yang belum diimplementasikan dijelaskan sebagai pekerjaan berikutnya.

## 1. Urutan setup

| Tahap | PIC | Hasil yang harus tersedia |
| --- | --- | --- |
| 1. Akses GitHub dan pembagian tugas | Farros | Tim dapat mengakses repo dan mengetahui tugas pertama di WBS |
| 2. Siapkan perangkat dan clone repo | Farros, Ilham, Iqbal | Web dan API dapat dijalankan secara lokal |
| 3. Desain awal dan proposal | Delvia | Link Figma, alur Live dan Studio, rancangan komponen aksesibilitas, outline proposal |
| 4. Kontrak antarbagian | Farros dan Ilham, dikonfirmasi Iqbal | Format subtitle, timeline isyarat, status proses dan kode error disepakati |
| 5. Supabase dan LiveKit | Ilham | Proyek development siap dan kredensial tersimpan aman |
| 6. VPS, DNS dan staging | Ilham dan Farros | Subdomain development dapat dibuka dengan HTTPS sebelum fitur selesai |
| 7. Proof of concept terjemahan dan avatar | Farros, Iqbal | Jalur ucapan ke subtitle dan animasi awal terbukti, kemudian diperluas |
| 8. Integrasi dan pengujian | Seluruh tim | P0 selesai dan stabil sebelum memilih P1/P2 |

Target staging awal: 26 Desember 2026 (sesuai WBS). Target P0: 2 Januari 2027. Pembuatan demo awal: 5 Januari, video final 8 Januari, perapihan paket pengumpulan 9 Januari. Tanggal 10 Januari hanya cadangan dan pengumpulan maksimal. Jangan memindahkan kegiatan membuat demo pertama ke tanggal 10.

## 2. Persiapan GitHub

Repository awal dibuat private untuk menghindari kebocoran kode, kredensial dan pemakaian aset yang belum jelas izinnya. Farros tetap pemilik. Jika guidebook mewajibkan akses juri, pastikan mekanisme akses yang diizinkan sebelum submission dan audit repository sebelum mengubah visibilitas.

Farros membuka **Settings > Collaborators** dan mengundang akun anggota:

- Iqbal: `norelac`.
- Ilham: konfirmasi username GitHub.
- Delvia: konfirmasi username GitHub, bila perlu akses dokumentasi.

Tidak perlu membagikan akun GitHub atau personal access token. Invite harus diterima oleh masing-masing akun. Delvia dapat memakai Figma dan Drive tanpa harus memasang semua runtime.

### 2.1 Alur branch

- `main`: rilis stabil, bukan tempat pengembangan harian.
- `develop`: branch integrasi dan sumber deployment staging.
- `feat/<kode-wbs>-<nama-fitur>`: satu branch untuk satu tugas atau fitur yang terukur, bukan branch permanen per orang.
- `fix/<kode-wbs>-<masalah>`: perbaikan kecil setelah integrasi.
- `docs/<nama>`: proposal, keputusan dan panduan.

Contoh penggunaan:

```bash
git clone https://github.com/Elnathz/RuangSetara.git
cd RuangSetara
git switch develop
git pull --ff-only origin develop
git switch -c feat/s1-07-staging
# Kerjakan perubahan, jalankan pemeriksaan, kemudian commit.
git add <file-yang-diubah>
git commit -m "feat: prepare staging deployment"
git push -u origin feat/s1-07-staging
```

Ganti kode contoh sesuai WBS. Buat pull request ke develop dan jelaskan apa yang dibuat, cara menguji, hasil pengujian dan risiko. Farros meninjau kontrak engine dan perubahan scope. Ilham meninjau integrasi, migrasi dan deployment. Iqbal meninjau antarmuka, Delvia meninjau kesesuaian desain. Jangan merge PR sendiri sebelum ada review lain jika menyentuh P0 sensitif. Jangan commit file .env, video pengguna, data mentah, model besar atau hasil build.

GitHub Actions menjalankan lint, typecheck, build web dan pytest. Untuk repo private, periksa sisa kuota Actions pada akun. Nyalakan ruleset yang mencegah push langsung ke main/develop dan memerlukan PR serta check bila paket GitHub mendukungnya. Bila tidak, lakukan kontrol review secara manual. Jangan mengasumsikan aturan branch telah aktif.

## 3. Perangkat dan dependensi lokal

| Komponen | Versi / keterangan |
| --- | --- |
| Git | Versi stabil dengan Git Credential Manager |
| Node.js | 22 LTS, minimal 22.13.0 |
| pnpm | 11.25.0, sesuai packageManager dan lockfile |
| Python | 3.11, dipakai layanan AI |
| uv | 0.13.15, untuk environment dan lockfile Python |
| Docker | Docker Desktop dengan WSL2 di Windows atau Docker Engine + Compose plugin di Linux |
| Graphify | 0.9.133, CLI dari paket `graphifyy` |
| Blender, FFmpeg | Diperlukan ketika pipeline motion dan Studio mulai dikerjakan, bukan untuk health check |

Instal Git dan Node.js dari situs resmi. Instal Python 3.11 atau gunakan uv untuk mengunduh runtime. Pada Windows PowerShell:

```powershell
git --version
node --version
npm install --global pnpm@11.25.0
pnpm --version
winget install --id=astral-sh.uv -e
uv --version
uv python install 3.11
```

Jika uv belum terdeteksi, buka terminal baru. Gunakan versi uv 0.13.15 untuk menyamakan CI bila versi winget berbeda. Pada Linux/macOS, ikuti instruksi resmi uv, lalu jalankan perintah Python yang sama. Tidak perlu memasang GPU driver jika hanya mengerjakan frontend.

### 3.1 Web

Dari root repository:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Buka http://localhost:3000. Health check web: http://localhost:3000/api/healthz. Hasil awal yang diharapkan adalah status ok dan service web. Halaman awal hanya scaffold.

Sebelum membuka PR:

```bash
pnpm lint
pnpm typecheck
pnpm build
```

Hentikan dev server dulu sebelum build jika terjadi konflik output Next.js.

### 3.2 AI service

Buka terminal berbeda:

```bash
cd services/ai
uv sync --locked
uv run uvicorn app.main:app --reload --port 8000
```

Buka http://localhost:8000/healthz. Hasil adalah status ok dan service ai. Ini liveness, bukan bukti STT atau avatar sudah siap. Dari folder yang sama jalankan `uv run --locked pytest -q`.

Farros menggunakan Legion RTX 5060, RAM 32 GB untuk eksperimen ekstraksi motion, model dan preprocessing lokal. Jangan mewajibkan GPU di VPS. Pasang faster-whisper, MediaPipe, FFmpeg, adapter KalidoKit dan dependensi 3D secara bertahap berdasarkan TDD setelah proof of concept, lalu lock versi yang berhasil. Jangan menambah model generatif berat atau API berbayar ke P0.

### 3.3 Menjalankan komponen dengan Docker

Dari root:

```bash
cp .env.example .env
docker compose --env-file .env -f infrastructure/compose.yml config --quiet
docker compose --env-file .env -f infrastructure/compose.yml up -d --build --wait
docker compose --env-file .env -f infrastructure/compose.yml ps
```

Di PowerShell gunakan `Copy-Item .env.example .env` pada langkah pertama. Buka http://localhost:8080/api/healthz. AI hanya di jaringan container. Untuk melihat log gunakan `docker compose --env-file .env -f infrastructure/compose.yml logs -f web ai caddy`. Untuk berhenti gunakan `docker compose --env-file .env -f infrastructure/compose.yml down` tanpa opsi -v. Opsi -v menghapus volume.

Docker Compose awal belum membawa LiveKit self-hosted, STT atau database lokal. Variabel untuk integrasi tersedia di contoh .env, namun belum digunakan seluruhnya. Saat implementasi, berikan tiap container hanya secret yang dibutuhkannya.

## 4. AGENTS.md dan Graphify

Semua anggota yang melakukan vibecoding wajib memberi AI agent akses ke repository dan membaca AGENTS.md. Instruksi utama berlaku untuk semua anggota, kemudian instruksi scoped mempersempit aturan berdasarkan folder kerja.

| Role | File instruksi utama |
| --- | --- |
| Farros | AGENTS.md, services/ai/AGENTS.md, assets/AGENTS.md |
| Ilham | AGENTS.md, apps/web/AGENTS.md, infrastructure/AGENTS.md, supabase/AGENTS.md |
| Iqbal | AGENTS.md, apps/web/AGENTS.md, assets/AGENTS.md untuk integrasi |
| Delvia | AGENTS.md, docs/AGENTS.md |

Graphify adalah alat pemetaan codebase, bukan engine BISINDO dan bukan dependency runtime. Tujuannya agar agent memahami hubungan antarfolder dan perubahan yang terdampak sebelum membuat patch.

```bash
uv tool install graphifyy==0.9.133
uv tool update-shell
graphify --version
```

Buka terminal baru jika command belum ditemukan. Instalasi skill project Codex sudah disertakan di .codex/skills/graphify. Tidak perlu memasang ulang skill itu setiap clone. Jika memakai AI client lain, cek dokumentasinya:

```bash
graphify install --help
```

Untuk project ini, gunakan code-only lokal. Dari root:

```bash
graphify update .
graphify query "web health endpoint dan AI health endpoint"
```

Graphify membuat graphify-out/ yang sudah dikecualikan dari Git. Jika tidak tersedia atau terjadi error, baca file langsung dan laporkan kendalanya. Jangan membuat graph semantik dari rekaman, dataset mentah, file .env, atau dokumentasi yang berisi data pribadi. Jangan memberikan API key hanya demi graph. Installer Codex memakai hook Graphify, sehingga instal CLI sebelum membuka repo pada client yang menjalankan hook. Jika hook tidak didukung client, gunakan CLI manual.

Prompt awal yang bisa disalin ke AI coding agent:

> Baca AGENTS.md dan AGENTS.md scoped pada folder terkait. Role saya [role]. Tugas WBS saya [ID dan tujuan]. Gunakan Graphify code-only untuk orientasi codebase bila tersedia. Baca bagian PRD dan TDD yang relevan. Jelaskan rencana dan file yang akan diubah. Implementasikan hanya tugas tersebut, pertahankan kontrak antarbagian, jalankan pengujian dan berikan ringkasan hasil. Jangan commit secret, jangan menambah fitur P1/P2 tanpa izin PM, dan jangan deploy atau mengubah database production tanpa persetujuan.

Skill lain seperti pengujian, desain, accessibility review, debugging, Git dan dokumentasi boleh dipilih masing-masing anggota. Jangan menginstal plugin atau dependency yang tidak diperlukan hanya karena direkomendasikan agent.

## 5. Supabase dan LiveKit

Ilham menyiapkan proyek development. Farros menyetujui struktur data dan keamanan, Iqbal memakai antarmuka yang telah disepakati.

### 5.1 Supabase

1. Buat project melalui dashboard Supabase, beri nama ruangsetara-dev, pilih region yang dekat dengan pengguna dan paket yang sesuai anggaran.
2. Simpan password database di password manager. Password ini bukan password VPS.
3. Ambil project URL, publishable key dan server-only secret key dari konfigurasi API. Gunakan connection string dari menu Connect untuk kebutuhan migrasi langsung atau pooler sesuai dokumentasi.
4. Simpan ke .env lokal atau apps/web/.env.local saat integrasi web dibuat. Jangan beri prefix NEXT_PUBLIC_ ke server key, database URL, token internal maupun LiveKit API secret.
5. Tambahkan migration SQL ke supabase/migrations. Gunakan RLS pada setiap tabel pengguna dan storage policy untuk file privat. Terapkan migrasi ke development lebih dulu, cek akses lintas akun, baru ke production setelah review.
6. Pakai bucket private dan signed URL berumur pendek. Jangan menyimpan media pengguna di GitHub. Batas awal 150 MB/10 menit adalah batas aplikasi, bukan jaminan batas paket storage Supabase. TDD menggunakan media privat pada penyimpanan yang dikendalikan aplikasi, sehingga cek batas paket sebelum memutuskan lokasi media.
7. Pisahkan project production dan development bila kuota paket memungkinkan. Bila tidak, buat keputusan eksplisit dengan PM. Jangan uji data sensitif pada database yang dipakai demo.

### 5.2 LiveKit

Gunakan LiveKit Cloud sebagai jalur awal sesuai TDD, dengan opsi self-hosted setelah ada alasan dan pengujian. Buat project development, simpan URL dan API key/secret secara aman. Server mengeluarkan token terbatas berdasarkan role meeting. Jangan pernah menaruh API secret di frontend.

Sebelum mengunci layanan, periksa pricing, batas participant-minute, egress, TURN, region dan billing di dashboard. Jangan menjanjikan tidak terbatas pada paket gratis. Uji 10 peserta manusia dan bot STT secara bertahap, satu room aktif serta satu job Studio pada MVP. Jangan membuat banyak akun untuk mengakali kuota. Bila cloud tidak cukup, evaluasi self-hosted, turunkan beban uji non-esensial atau atur anggaran dengan PM. Self-hosted bukan otomatis lebih murah dan memerlukan konfigurasi media UDP/TURN serta bandwidth.

## 6. Setup VPS Depa

Target rancangan: 4 vCPU, RAM 8 GB, storage 40 GB, Ubuntu LTS (22.04 atau 24.04, pilih image yang mendukung Docker resmi). Berdasarkan estimasi yang dibahas, instance Rp66.000/bulan ditambah jaringan/IP publik sekitar Rp25.000, total sekitar Rp91.000 sebelum domain dan biaya lain. Harga/IP dan perhitungan prorata harus diperiksa ulang di dashboard sebelum membuat instance. Jangan membeli resource dua kali atau mengubah server Pulih.

### 6.1 Akses awal dan hardening

SSH key tidak wajib untuk membuat instance jika Depa menyediakan password login. IP dan password VPS cukup untuk akses awal bila login SSH dengan password memang aktif. Password database tidak memberi akses SSH.

```bash
ssh <username-vps>@<ip-publik>
```

Gunakan akun non-root dengan sudo. Jika provider hanya membuat root, masuk sekali untuk menyiapkan pengguna baru, tambahkan sudo dan uji login baru pada terminal kedua sebelum mengubah login root atau konfigurasi SSH. Jangan menempelkan password ke command, GitHub, WBS maupun chat publik.

Perbarui OS. Aktifkan firewall dengan tetap memberi akses SSH yang benar, serta port 80 dan 443. Batasi port 22 ke IP administrator jika stabil. Jangan mengubah firewall tanpa memastikan akses konsol provider tersedia. Docker dapat menerbitkan port yang tidak mengikuti aturan UFW sebagaimana diasumsikan, jadi hanya proxy Caddy yang boleh publish port.

```bash
sudo apt update
sudo apt upgrade
sudo apt install -y git ca-certificates curl
```

Pasang Docker Engine dan Compose plugin dari repository apt resmi, ikuti [panduan Ubuntu](https://docs.docker.com/engine/install/ubuntu/) sesuai versi OS, bukan script acak. Verifikasi:

```bash
sudo docker version
sudo docker compose version
```

Untuk operasi manual, gunakan sudo. Keanggotaan grup docker memiliki hak setara root, sehingga jangan menambah anggota tim yang tidak perlu.

### 6.2 Domain dan DNS

Setelah memiliki domain .my.id, misalnya ruangsetara.my.id (contoh, belum dibeli), buat record berikut pada DNS:

| Record | Name | Target |
| --- | --- | --- |
| A | dev | IP publik VPS RuangSetara |
| A | @ | IP publik VPS RuangSetara, hanya saat production diputuskan |

Jangan memakai IP Pulih tanpa perencanaan reverse proxy, isolasi dan kapasitas. IP publik yang sama tidak dapat ditempel langsung ke dua VM independen sekaligus tanpa mekanisme jaringan yang memang disediakan provider. Saran awal satu VPS RuangSetara terpisah, satu IP publik, staging didahulukan. Gunakan DNS only bila proxy pihak ketiga mengganggu validasi TLS. Verifikasi DNS dengan `nslookup dev.<domain-kamu>`. Caddy memperoleh HTTPS jika DNS dan port 80/443 dapat diakses.

### 6.3 Clone repo dan deploy awal

```bash
sudo install -d -o "$USER" -g "$USER" /srv/ruangsetara
cd /srv/ruangsetara
git clone -b develop https://github.com/Elnathz/RuangSetara.git .
cp .env.example .env
chmod 600 .env
nano .env
```

Untuk repo private, clone perlu akses GitHub. Gunakan credential manager yang aman atau setup read-only deploy key khusus pada VPS (public key masuk Settings > Deploy keys, private key tetap di VPS). Jangan memasukkan token ke URL clone. GitHub deploy key ini berbeda dari key untuk GitHub Actions masuk ke VPS.

Edit nilai lokal berikut, gunakan domain nyata:

```dotenv
APP_DOMAIN=dev.ruangsetara.my.id
APP_URL=https://dev.ruangsetara.my.id
HOST_HTTP_PORT=80
HOST_HTTPS_PORT=443
CADDY_CONFIG=Caddyfile.staging
STAGING_USER=team
STAGING_PASSWORD_HASH='<bcrypt-hash>'
```

Buat hash secara interaktif:

```bash
sudo docker run --rm -it caddy:2.10-alpine caddy hash-password
```

Isi STAGING_PASSWORD_HASH dengan hasil hash, pertahankan kutip tunggal pada .env agar karakter dolar tidak diinterpolasi. Share password staging secara privat, bukan hash ataupun file .env. Jangan pakai password VPS.

```bash
sudo docker compose --env-file .env -f infrastructure/compose.yml config --quiet
sudo docker compose --env-file .env -f infrastructure/compose.yml up -d --build --wait
sudo docker compose --env-file .env -f infrastructure/compose.yml ps
```

Akses domain development melalui HTTPS dan login basic auth. Uji endpoint /api/healthz, cek log dan pastikan port AI/Next.js tidak terbuka publik. Jangan mulai fitur aplikasi jika staging awal belum bisa diakses, tetapi pekerjaan desain/engine/frontend boleh terus paralel.

### 6.4 Update staging dan deploy otomatis

Selama awal pengerjaan, deployment manual aman dan sederhana:

```bash
cd /srv/ruangsetara
git switch develop
git pull --ff-only origin develop
sudo docker compose --env-file .env -f infrastructure/compose.yml up -d --build --wait
```

Workflow Quality checks sudah disiapkan. Workflow deploy-staging bersifat manual (workflow_dispatch) dan default nonaktif sampai dikonfigurasi. Deploy hanya dari develop yang sudah lolos review dan CI. Setelah setup manual berhasil, Ilham dapat mengaktifkan workflow pada GitHub dengan persetujuan Farros:

- Buat environment staging melalui Settings > Environments. Aktifkan approval apabila paket mendukung.
- Buat key SSH khusus Actions menuju user deployment terbatas. Jangan menggunakan akun root atau password VPS.
- Pastikan user deployment bisa menarik private repo dan menjalankan Docker. Akses Docker setara root, jadi user ini harus eksklusif bagi deployment dan diaudit.
- Set environment secrets STAGING_SSH_HOST, STAGING_SSH_USER, STAGING_SSH_KEY, STAGING_KNOWN_HOSTS. Isi known hosts dengan host key yang telah diverifikasi melalui konsol provider. Jangan menggunakan StrictHostKeyChecking=no.
- Tambahkan repository variable STAGING_DEPLOY_ENABLED dengan nilai true setelah semua pemeriksaan. Jalankan manual dari branch develop dan periksa log.

Tidak perlu membuka SSH password authentication untuk Actions. Jika deployment gagal, matikan variable, catat commit terakhir sehat, hindari menghapus volume atau membalik migration secara gegabah. Backup data sebelum perubahan schema. Untuk rollback kode, checkout commit sehat yang telah diverifikasi, build kembali, lalu atur perbaikan lewat PR.

Production menggunakan main dan domain publik setelah P0 stabil. Gunakan secret dan data terpisah, tidak menjalankan dua stack AI berat di VPS 4 core tanpa benchmark. Jangan mematikan basic auth staging hanya demi demo. Untuk akses juri, persiapkan domain rilis dan akun uji yang diotorisasi.

## 7. Pembagian pekerjaan pertama

- **Farros:** tetapkan kontrak engine dengan Ilham/Iqbal, pilih data publik berizin, benchmark STT lokal, uji ekstraksi pose/hand, retarget satu rig avatar, buat katalog kecil dan prototipe penerjemahan. Jangan menghabiskan sprint melatih model sebelum alur inti berfungsi.
- **Ilham:** setup Supabase, environment, akses user, token meeting, orchestrator Studio, deployment staging dan review backend aplikasi. Koordinasi engine melalui kontrak, bukan implementasi duplikat.
- **Iqbal:** siapkan layout Live dan Studio, komponen subtitle, avatar panel, status loading/fallback, video player dan state aksesibilitas, gunakan kontrak engine. Jadikan placeholder yang jelas saat menunggu integrasi.
- **Delvia:** mulai wireframe, user flow, design system, desain desktop/mobile, prototype Figma untuk Live dan Studio, outline proposal dan narasi demo. Fokus desain dan proposal sejak hari pertama, tidak diwajibkan mencari calon pengguna. Tunjukkan state loading, error, koneksi terputus, avatar nonaktif, subtitle dan repeat request pada rancangan.

Tidak ada fitur LMS, tugas atau ruang kelas permanen. P0 harus dapat dibuktikan secara nyata. P1/P2 tetap ada di WBS tetapi dibekukan hingga P0 melewati gate. Jangan menjadikan fitur pengenalan BISINDO ke teks, admin, ekspor, rekaman atau fitur opsional sebagai hambatan P0.

## 8. Definition of done untuk setup

- Repo private dapat diklon oleh anggota yang diundang, branch per fitur dan PR tersedia.
- Local Next.js dan FastAPI berjalan, pemeriksaan dasar lulus.
- Graphify dapat diinstal, instruksi role tersedia, output graph tidak terunggah.
- Docker Compose dirender dengan konfigurasi yang benar dan berjalan di VPS ketika akses tersedia.
- Subdomain staging HTTPS dapat dibuka tim, terproteksi dan hanya proxy publik.
- Proyek Supabase dan LiveKit development terhubung dengan akses minimum ketika fitur diintegrasikan.
- PRD, TDD dan WBS tetap menjadi rujukan. Catat keputusan baru dalam docs/adr.

Scaffold ini menyediakan liveness web/AI, contoh environment, lockfile, CI, konfigurasi container dan panduan. Meeting, auth, STT, penerjemahan, avatar, Studio, deployment nyata dan koneksi Supabase/LiveKit masih membutuhkan pengerjaan dan pengujian. Tidak ada klaim seluruh fitur sudah selesai.

## Referensi resmi

- [GitHub: collaborating on repositories](https://docs.github.com/en/repositories)
- [GitHub: Actions](https://docs.github.com/en/actions)
- [Next.js](https://nextjs.org/docs)
- [Supabase](https://supabase.com/docs)
- [LiveKit](https://docs.livekit.io/)
- [Docker Engine di Ubuntu](https://docs.docker.com/engine/install/ubuntu/)
- [Caddy](https://caddyserver.com/docs/)
- [uv](https://docs.astral.sh/uv/)
- [Graphify](https://github.com/safishamsi/graphify)
