# Technical Design Document (TDD) RuangSetara

**Platform Pembelajaran Inklusif Berbasis BISINDO Otomatis**

- Ditujukan: Tim Pengembang dan Dosen Pembimbing
- Kompetisi: ITC 9.0, Kategori Mahasiswa, Sektor Pendidikan
- Versi: 1.1, rancangan teknis berdasarkan PRD v2.3
- Tanggal revisi: 27 Desember 2026
- Target pengumpulan: 10 Januari 2027 pukul 23.59 WIB (konfirmasi pengguna)
- Target MVP + video demo: 8 Januari 2027 (maksimum 9 Januari); release candidate 5 Januari

## Daftar Isi

1. [Pendahuluan dan kendali dokumen](#1-pendahuluan-dan-kendali-dokumen)
2. [Kebutuhan teknis dan batasan sistem](#2-kebutuhan-teknis-dan-batasan-sistem)
3. [Pemilihan teknologi dan keputusan arsitektur](#3-pemilihan-teknologi-dan-keputusan-arsitektur)
4. [Arsitektur sistem](#4-arsitektur-sistem)
5. [Basis data dan model data](#5-basis-data-dan-model-data)
6. [Authentication dan hak akses](#6-authentication-dan-hak-akses)
7. [Live Meeting Engine](#7-live-meeting-engine)
8. [Speech Recognition Engine](#8-speech-recognition-engine)
9. [BISINDO Translation Engine](#9-bisindo-translation-engine)
10. [Dataset dan pengolahan data BISINDO](#10-dataset-dan-pengolahan-data-bisindo)
11. [Avatar 3D dan Animation Engine](#11-avatar-3d-dan-animation-engine)
12. [Studio Processing Engine](#12-studio-processing-engine)
13. [Smart Repeat Request](#13-smart-repeat-request)
14. [Komunikasi dua arah dan fitur P1](#14-komunikasi-dua-arah-dan-fitur-p1)
15. [API Specification dan Event Contract](#15-api-specification-dan-event-contract)
16. [Frontend Architecture dan aksesibilitas](#16-frontend-architecture-dan-aksesibilitas)
17. [Keamanan, privasi dan hak penggunaan](#17-keamanan-privasi-dan-hak-penggunaan)
18. [Deployment, biaya dan infrastruktur](#18-deployment-biaya-dan-infrastruktur)
19. [Performa, kapasitas dan observability](#19-performa-kapasitas-dan-observability)
20. [Testing dan Quality Assurance](#20-testing-dan-quality-assurance)
21. [Repository dan standar pengembangan](#21-repository-dan-standar-pengembangan)
22. [Pembagian tanggung jawab dan tahapan](#22-pembagian-tanggung-jawab-dan-tahapan)
23. [Risiko teknis dan mitigasi](#23-risiko-teknis-dan-mitigasi)
24. [Kesiapan rilis dan kepatuhan ITC](#24-kesiapan-rilis-dan-kepatuhan-itc)
- [Lampiran A. Matriks keterlacakan PRD](#lampiran-a-matriks-keterlacakan-prd)
- [Lampiran B. Referensi teknis dan sumber data](#lampiran-b-referensi-teknis-dan-sumber-data)

## 1. Pendahuluan dan kendali dokumen

### 1.1 Tujuan

TDD ini menerjemahkan kebutuhan produk RuangSetara pada Product Requirements Document (PRD) v2.3 menjadi rancangan implementasi yang dapat dibangun, diintegrasikan, diuji dan dijelaskan oleh empat anggota tim. Dokumen menjadi kontrak kerja teknis lintas peran, bukan pengganti PRD, proposal lomba, WBS, atau bukti bahwa aplikasi telah selesai. Penetapan teknologi mengacu pada kebutuhan, kesepakatan pengguna pada 25 Desember, Guidebook ITC 9.0, dokumentasi resmi teknologi dan batas anggaran Rp100.000.

RuangSetara adalah aplikasi web full-stack yang mengubah ucapan bahasa Indonesia menjadi subtitle dan rangkaian gerakan BISINDO pada avatar 3D. Live mendukung pertemuan langsung, sedangkan Studio mengolah file video atau audio agar dapat diputar dengan visual isyarat. Kedua mode berbagi mesin bahasa dan koleksi animasi. Sasaran teknis adalah menampilkan hasil dari ucapan baru tanpa pemilihan gerakan manual serta mendukung partisipasi dalam ruang yang sama. Kualitas pemahaman pengguna BISINDO menjadi ukuran utama, bukan banyaknya fitur atau gerakan.

### 1.2 Sumber otoritatif dan perubahan yang disetujui

| Sumber | Penggunaan |
| --- | --- |
| [S1] PRD RuangSetara v2.3, 27 Desember 2026 | Acuan fitur, batas, prioritas, hak akses, kualitas dan penerimaan. |
| [S2] Guidebook ITC 9.0, halaman tercetak 2, 5-13 | Acuan kompetisi web full-stack, validasi, orisinalitas, hosting, repo, proposal dan penilaian. |
| [S3] Keputusan diskusi tim/pengguna 25 Desember | Deadline 10 Januari, VPS baru, stack, anggaran, dataset publik, client-side avatar, NLP tanpa LLM eksternal P0, tiga paket materi, hybrid library offline, 100 target/actual approved, jadwal 8/9 Januari (revisi 27 Desember), branch per fitur. |
| [R01]-[R23] Dokumentasi dan dataset | Dasar kemampuan vendor, batas layanan, lisensi, dan pilihan implementasi. Bukan pengganti persetujuan scope. |

Guidebook menyebut 6 Januari (hal. 5) vs 10 Januari, 23.59 WIB (hal. 6). Rencana pengguna 10 Januari perlu bukti panitia. Siapkan RC 5 Januari untuk antisipasi tanggal 6; target internal MVP+demo 8 Januari, maksimum 9 Januari. Jadwal resmi mengalahkan rencana internal.

Keputusan revisi 31 Desember: tiga materi tetap, masing-masing 10 entri unik (IPA Perubahan Wujud Benda, Matematika Bangun Datar, Pengantar Teknologi Informasi (PTI) tentang perangkat keras dan perangkat lunak) + 70 umum. Rilis hanya jumlah benar-benar approved; alfabet/angka terpisah. P0 Live, Studio, Minta Ulang, selector konteks, resolver dan hybrid offline library; P1 reverse camera tetap frozen sampai gate P0.

### 1.3 Cara menggunakan TDD

- P0 wajib diutamakan, P1 bersyarat setelah P0 stabil, P2 tidak dijanjikan pada kompetisi.
- Keputusan bertanda target atau gate harus dibuktikan dengan pengujian. Catat aktual, konfigurasi, bukti dan keputusan pada ADR (Architecture Decision Record).
- Perubahan yang memengaruhi API, schema, scope atau anggaran melalui issue dan PR yang ditinjau oleh pemilik komponen terkait. PRD tetap menjadi sumber perilaku produk.
- Semua nilai konfigurasi awal, ukuran avatar, batas kapasitas global, ambang latency dan model STT merupakan rancangan teknis yang harus diuji. Tidak ada hasil benchmark, hasil validasi atau klaim akurasi fiktif.
- Dokumen tidak menetapkan nama personel. Penugasan individu, estimasi jam dan ketergantungan rinci akan ditetapkan dalam WBS.

## 2. Kebutuhan teknis dan batasan sistem

### 2.1 Kebutuhan fungsional (P0)

| ID | Kebutuhan sistem | Acuan PRD |
| --- | --- | --- |
| FR-01 | Registrasi mandiri nama, email, kata sandi, login, logout, profil dan preferensi aksesibilitas persisten | 2.1 |
| FR-02 | Landing publik, beranda Live/Studio, jadwal, riwayat dan panduan penggunaan | 2.2, 2.3.9 |
| FR-03 | Buat/jadwalkan/ubah/batalkan sebelum mulai, host mulai manual, kode dan tautan per sesi | 2.3.1 |
| FR-04 | Prejoin, kembali setelah login, kapasitas 10 orang termasuk host, reconnect, hak akses | 2.3.2 |
| FR-05 | Audio/video, screen sharing, active speaker, daftar peserta, host eject/end, chat dan angkat tangan | 2.3.3, 2.3.6 |
| FR-06 | STT bahasa Indonesia, subtitle, penerjemahan ucapan baru ke animasi berdasarkan satu pembicara aktif, fallback dan status | 2.3.4-5, 2.5 |
| FR-07 | Minta Ulang dengan konteks subtitle terakhir atau permintaan umum, deduplikasi, tanggapi dan selesai | 2.3.7 |
| FR-08 | Unggah MP4, MP3, WAV, judul wajib, topik/deskripsi opsional, validasi dan antrean | 2.4.1-3 |
| FR-09 | Studio menggunakan engine yang sama, hasil dapat diputar ulang, sinkron pada play/pause/seek | 2.4.2, 2.4.5 |
| FR-10 | Koleksi privat, cari, edit judul/deskripsi, retry tanpa sumber duplikat, hapus | 2.4.3, 2.4.6 |
| FR-11 | Avatar semi-realistis, satu rig standar, preferensi privat, satu avatar stabil dahulu, karakter kedua jika lulus | 2.5 |
| FR-13 | Konteks umum/IPA/matematika/PTI pada Live dan Studio, glosarium, alias, resolver approved-only, fallback | 2.5.2a |
| FR-14 | Hybrid offline video + landmark sequence + keyframe image refinement, retarget, QA dan versioned approved library | 2.5.2b |
| FR-12 | Perlindungan kapasitas, status kegagalan, hak penggunaan, privasi dan operasional minimum | 2.6, 4.1-4.3 |

### 2.2 Batas kapasitas dan target nonfungsional

| ID | Parameter | Target desain / cara membuktikan |
| --- | --- | --- |
| NF-01 | Live 10 orang | 10 manusia termasuk host + 1 worker internal LiveKit. Uji masuk, penuh, reconnect, host eject/end. |
| NF-02 | Jeda Live | Target p50 subtitle 1-3 detik, p50 awal visual 3-5 detik setelah akhir potongan ucapan. Laporkan p95, tidak menjanjikan sebelum benchmark. |
| NF-03 | Studio | File maksimal 150 MB desimal (150.000.000 byte), durasi maksimal 600 detik, MP4/MP3/WAV. Uji batas tepat dan lebih. |
| NF-04 | Sinkronisasi | Target drift cue <=250 ms dari timeline terjadwal saat steady playback. Ukur seek, pause, perubahan kecepatan bila didukung. |
| NF-05 | Beban | Awal satu room Live aktif secara global, satu job Studio berjalan global saat tidak berbenturan dengan Live, satu pekerjaan aktif per akun. Room lain tetap dapat dijadwalkan. |
| NF-06 | Penyimpanan | Kapasitas 40 GB disk VPS. Batas awal data media 15 GB dan reserve minimum 8 GB disk bebas. Ukur ulang setelah deploy. |
| NF-07 | Aksesibilitas | Navigasi keyboard, fokus dan label jelas, status teks, kontras, layout HP, wajah/tangan avatar terlihat, preferensi lokal per akun. |
| NF-08 | Keamanan | HTTPS, RLS, otorisasi tiap resource, batas upload, akses file privat, token pendek, tidak menyimpan audio Live secara default. |
| NF-09 | Komputasi klien | Target avatar <=10 MB unduhan awal dan 30 FPS perangkat yang memadai. Uji pada HP nyata, tidak mengurangi detail isyarat yang penting. |
| NF-10 | Reliabilitas | Error terstruktur, retry terbatas dan idempoten, logging tanpa konten pribadi, restart dapat memulihkan job Studio dan menghentikan state Live lama dengan benar. |

Batas satu Live aktif global adalah keputusan operasional awal karena VPS 4 vCPU belum dibuktikan sanggup menangani dua STT sekaligus. Ini bukan batas anggota per sesi dan tidak melarang penjadwalan banyak sesi. Peningkatan setelah uji beban adalah keputusan terukur, bukan janji. Durasi meeting sendiri tidak dibatasi 10 menit oleh PRD. Di luar lingkup: LMS, kelas permanen, tugas, nilai, absensi, PDF tanpa audio, pembayaran serta penerjemahan universal.

### 2.3 P1 dan P2

P1 urutan kesepakatan: BISINDO-to-Text (10 entri), koreksi segmen, rekam lokal ke Studio, berbagi berizin, ekspor MP4 lokal, lalu pemulihan password, admin, notifikasi tambahan, kuota 500 MB dan cleanup terjadwal. Jangan mulai P1 yang membutuhkan waktu kritis jika dua P0 belum lulus smoke test 2 Januari. P2 meliputi pengenalan kalimat BISINDO kompleks, BISINDO-to-Speech, buffer pengulangan visual pribadi dan perluasan ragam. Tidak ada tombol fitur yang belum aktif.

## 3. Pemilihan teknologi dan keputusan arsitektur

### 3.1 Stack yang ditetapkan

| Lapisan | Teknologi | Alasan dan pembatas |
| --- | --- | --- |
| Web & API aplikasi | Next.js App Router, React, TypeScript | Satu codebase UI dan server routes, mudah dibagi modul. Server penuh di VPS, komponen 3D lazy load di browser. |
| UI | Tailwind CSS, shadcn/ui | Komponen aksesibel yang dapat dimodifikasi. Desain RuangSetara sendiri. |
| Database/Auth | Supabase Free, PostgreSQL, Supabase Auth, @supabase/ssr | Mengurangi pekerjaan auth/database dan mendukung RLS. Periksa batas, backup dan status layanan. |
| Video conference | LiveKit Cloud Build. Self-hosted LiveKit sebagai fallback | SFU siap pakai, SDK browser/Python. Hindari membangun WebRTC SFU. Kuota hard cap, bukan unlimited. [R01-R05] |
| AI service | Python 3.11 (kandidat kompatibel), FastAPI, Pydantic | Pemrosesan audio, kontrak internal, model inference dan pipeline offline. |
| STT | Faster-Whisper multilingual, CTranslate2 CPU INT8 | Tanpa biaya API, benchmark base/small dengan VAD. GPU laptop untuk eksperimen, bukan syarat layanan publik. [R08] |
| Audio/file | FFmpeg, ffprobe, Silero VAD | Decode, validasi media, resampling serta deteksi suara. Gunakan build berizin dan batasi proses. |
| Bahasa dan animasi | Python rule-based, glossary registry, sequencer | Deterministik, dapat ditinjau, tanpa LLM eksternal P0. |
| Dataset/motion | MediaPipe Tasks/Holistic sesuai versi yang lolos, KalidoKit adapter, Blender | Ekstraksi offline, retargeting, koreksi. KalidoKit deprecated, tidak dikunci sebagai runtime. [R09-R11] |
| 3D web | Three.js, React Three Fiber, three-vrm (kandidat), VRM/glTF | Skinning dan ekspresi di browser, satu library animasi. Pilih rig setelah smoke test. |
| Job/Storage | PostgreSQL queue, persistent volume VPS, Supabase Storage untuk foto | Tidak perlu Redis/queue service terpisah. File 150 MB tidak muat di Supabase Free per object. |
| Infrastruktur | Ubuntu 24.04 LTS, Docker Compose, Caddy, GitHub Actions | Deployment sederhana, TLS, reproducible build, isolasi layanan. |

Gunakan Node.js 22 LTS sebagai baseline kompatibilitas Next.js (dokumentasi instalasi menyebut minimum 20.9), Python 3.11 untuk AI. Versi persis Next.js, React, React Three Fiber, Three.js, three-vrm, MediaPipe, CTranslate2, FFmpeg image dan LiveKit SDK dikunci di lockfile setelah smoke test. Jangan menggunakan tag latest pada production. Catat versi aktual, digest image dan hasil uji kompatibilitas di docs/adr. [R06, R07]

### 3.2 Architecture Decision Record (ADR)

| ADR | Keputusan / alternatif yang ditolak | Konsekuensi dan gate |
| --- | --- | --- |
| ADR-01 | Monorepo, modular application backend + AI internal. Tidak memakai LMS atau banyak microservice. | Ringkas untuk 4 anggota. Kontrak antarbahasa tetap wajib. |
| ADR-02 | LiveKit Cloud Free utama dibanding self-host/membangun SFU. | Beban CPU pindah dari VPS, kuota dan routing eksternal harus diukur. Self-host fallback diuji sebelum rilis. |
| ADR-03 | Faster-Whisper lokal CPU INT8 production, GPU laptop offline. | Tidak bayar API. p95 dan RTF wajib diukur, pilih model berdasarkan hasil. |
| ADR-04 | NLP deterministik dan glossary yang disetujui, bukan LLM bebas. | Cakupan terbatas dan dapat ditelusuri. Tidak mengarang gloss. |
| ADR-05 | Animasi offline, browser render dari timeline, bukan video avatar server. | Ponsel perlu optimasi, satu perintah untuk seluruh room, tidak perlu GPU di VPS. |
| ADR-06 | Supabase Auth/Postgres + disk privat VPS. | RLS diperlukan, persistent disk serta backup wajib. Supabase bukan penyimpanan media besar. |
| ADR-07 | PostgreSQL queue, batas global, prioritas Live dengan pause Studio. | Tidak perlu broker baru. Claim atomik, lease/heartbeat dan idempotensi harus benar. |
| ADR-08 | P1 recording dan ekspor di browser, bukan server burn-in. | Codec dan perangkat bervariasi. Sembunyikan bila gagal gate. |
| ADR-09 | Rig VRM standar, KalidoKit hanya kandidat adapter offline. | Wajib uji posisi jari, telapak, ekspresi dan area signing. Ganti adapter jika gagal. |
| ADR-10 | Data publik berizin dan satu ragam regional yang ditinjau. | Tiga paket tetap; istilah di dalam paket dapat ditukar dengan review. Jumlah aktual berdasarkan audit. |
| ADR-11 | Tidak memakai akun bergantian untuk melampaui kuota gratis. | Budget terkendali. Monitor, cadangkan deployment self-host, jangan migrasi sesi aktif. |

## 4. Arsitektur sistem

### 4.1 Diagram konteks dan kontainer

Gambar 1. Arsitektur konteks RuangSetara. Garis menunjukkan komunikasi utama, bukan pemrosesan semua data di server web.

```mermaid
flowchart TD
  U["Browser pengguna: Live / Studio / avatar 3D"] -->|"HTTPS"| C["Caddy: TLS dan reverse proxy"]
  U -->|"WebRTC + data room"| L["LiveKit Cloud Free: SFU"]
  C --> W["Next.js: UI, API, otorisasi"]
  W -->|"Auth dan query berizin"| S["Supabase: Auth + PostgreSQL"]
  W -->|"Internal API / upload stream"| A["FastAPI: kontrol Live dan pipeline media"]
  A -->|"Bot audio dan data"| L
  A -->|"Job claim, metadata"| S
  A --> P["Inference worker: STT + NLP + sequencer"]
  A --> D["Volume privat: media, manifest, temp"]
  W -->|"Aset versi tetap"| M["Avatar + animation library"]
  O["Laptop dev: dataset, MediaPipe, Blender"] -->|"Aset lolos QA"| M
```

Browser merender avatar menggunakan library gerak yang telah dibangun. Audio Live berlangsung melalui LiveKit tanpa melewati Next.js sebagai relay. Worker internal bergabung sebagai peserta sistem, subscribe audio pembicara yang dipilih, lalu mengirim subtitle dan sequence ID ke room. Studio menyimpan sumber dan timeline berbasis waktu, bukan mengulang AI setiap kali ditonton.

### 4.2 Batas komponen dan trust boundary

| Komponen | Tanggung jawab | Tidak bertanggung jawab |
| --- | --- | --- |
| Browser | UI, WebRTC SDK, player, avatar, preferensi, preview, P1 rekam/ekspor lokal | Mengeluarkan token room, memilih gloss tanpa engine, akses file langsung. |
| Next.js | Session, middleware/route auth, domain meeting, RLS, API kontrak, metadata, filter route | Inferensi berat, mencampur raw video, menjalankan GPU. |
| FastAPI control | Verifikasi internal, bot room, event authoritative, orkestrasi unggah/file, heartbeat | Mengelola password, melayani domain publik tanpa otorisasi. |
| Inference child process | STT, rules, timeline, worker job, prioritas resource | Rendering avatar, keputusan izin pengguna. |
| Supabase | Identitas, row ownership, transaksi, job/manifest metadata | File video 150 MB, state chat/teks Live persisten. |
| Volume data | Sumber privat, file temp, manifest immutable | Tempat file publik tanpa pemeriksaan izin. |
| LiveKit | Media transport dan data room | Penyimpanan riwayat akademik, interpretasi bahasa. |

Batas keamanan: browser tidak dipercaya untuk identitas, host role, durasi atau file MIME. Next.js memverifikasi user dari Supabase, lalu mengirim request internal signed dengan request ID, timestamp dan credential service. FastAPI hanya berada pada jaringan Compose. Auth DB hanya melalui kredensial berizin. Event authoritative berasal dari bot atau tindakan backend, bukan klaim client. Client boleh membawa cursor, bukan isi konteks repeat yang dipercaya.

### 4.3 Alokasi pemrosesan dan jalur kegagalan

Satu proses inferensi persistent memuat model Whisper sekali. Kontrol Live dan API tetap asynchronous sehingga inferensi tidak memblokir status, chat dan repeat. Live diprioritaskan. Studio berjalan per chunk dengan checkpoint dan berhenti mengambil chunk baru jika Live aktif. Satu panggilan STT yang sedang berjalan tidak dijamin dapat dipreempt, sehingga chunk Studio dibatasi 10-15 detik audio dan start Live menunggu chunk tersebut selesai atau membatalkan pekerjaan secara aman jika melampaui timeout. State Live disimpan di memory per room dengan TTL, tidak pada PostgreSQL. Restart bot mengeluarkan indikator terganggu, membuat epoch baru dan klien membuang animasi lama. Studio dapat dilanjutkan dari lease/checkpoint tanpa duplicate source.

## 5. Basis data dan model data

### 5.1 ERD konseptual

Gambar 2. Hubungan utama tabel persisten. State repeat, chat, subtitle Live dan audio sementara tidak menjadi tabel riwayat.

```mermaid
erDiagram
  AUTH_USERS ||--|| PROFILES : owns
  AUTH_USERS ||--o{ MEETINGS : hosts
  MEETINGS ||--o{ MEETING_MEMBERS : contains
  AUTH_USERS ||--o{ MEETING_MEMBERS : joins
  AUTH_USERS ||--o{ STUDIO_ASSETS : owns
  STUDIO_ASSETS ||--o{ STUDIO_JOBS : processes
  STUDIO_ASSETS ||--o{ STUDIO_RESULTS : versions
  STUDIO_RESULTS ||--o{ STUDIO_SEGMENTS : describes
  STUDIO_ASSETS ||--o{ STUDIO_SHARES : grants_P1
  AUTH_USERS ||--o{ STUDIO_SHARES : receives_P1
```

### 5.2 Kamus data P0

Semua timestamp database menggunakan timestamptz UTC. Saat tampil gunakan zona Asia/Jakarta (WIB) atau zona perangkat dengan label yang jelas. ID utama UUID, FK ke auth.users melalui UUID. Enum status dapat diwujudkan CHECK constraints agar mudah migrasi. Kolom created_at/updated_at default now() dan timestamp update terkontrol. Jenis data di bawah adalah kontrak implementasi, bukan schema yang telah diterapkan.

| Tabel | Kolom inti, constraint dan tujuan |
| --- | --- |
| auth.users (managed) | Supabase menyimpan identitas dan hash password. Jangan membuat tabel password sendiri. |
| profiles | id uuid PK/FK auth.users, display_name text 1-80, avatar_path text nullable, preferred_avatar text, avatar_enabled bool default true, captions_enabled bool default true, avatar_size smallint, caption_size smallint, sound_enabled bool, updated_at. |
| meetings | id uuid PK, host_id uuid FK, code text UNIQUE, title text 1-120, description text <=500 nullable, scheduled_at timestamptz nullable, planned_minutes int nullable, status scheduled/active/ended/cancelled, provider_room text UNIQUE, started_at, ended_at, created_at, updated_at. |
| meeting_members | meeting_id uuid FK, user_id uuid FK, role host/participant, state reserved/joined/left/ejected, reserved_until timestamptz nullable, first_joined_at, last_seen_at, left_at, hidden_at nullable. PK(meeting_id,user_id). Menyimpan metadata kehadiran saja, bukan log akademik. |
| studio_assets | id uuid PK, owner_id uuid FK, title text 1-120, topic text nullable <=100, description text <=500, original_name text sanitized, media_type audio/video, source_format mp4/mp3/wav, source_key text UNIQUE, playback_key text nullable, bytes bigint CHECK 1..150000000, duration_ms int CHECK 1..600000, status uploading/queued/processing/ready/failed/deleting, current_result_id uuid nullable, created_at, updated_at, deleted_at nullable. |
| studio_jobs | id uuid PK, asset_id uuid FK, owner_id uuid FK, kind initial/retry/correction, status queued/running/paused/ready/failed/cancelled, stage text, progress smallint nullable CHECK 0..100, attempt smallint, idempotency_key text, lease_until, heartbeat_at, checkpoint_key nullable, error_code nullable, created_at, started_at, finished_at. UNIQUE(owner_id,idempotency_key). |
| studio_results | id uuid PK, asset_id uuid FK, version int, engine_version text, library_version text, manifest_key text, checksum text, duration_ms int, created_at, UNIQUE(asset_id,version). Upload manifest atomik sebelum pointer asset diganti. |
| studio_segments | id uuid PK, result_id uuid FK, seq int, start_ms int, end_ms int, text_id text, mode supported/partial/text_only/unrecognized, timeline_json jsonb (atau referensi key manifest), UNIQUE(result_id,seq), CHECK end_ms>start_ms. |
| studio_shares (P1) | asset_id uuid FK, viewer_id uuid FK, can_download bool default false, revoked_at nullable, created_at. PK(asset_id,viewer_id). |
| system_capacity | singleton row per resource, reserved_bytes bigint, active_room_id uuid nullable, updated_at. Diakses melalui transaksi server saja. Reservasi disk dapat direkonsiliasi dengan keadaan disk aktual. |

Profile photo disimpan pada bucket terkontrol. Tidak ada tabel sekolah, kelas, tugas, nilai, disabilitas, atau rekaman percakapan Live. P1 notifikasi tambahan menggunakan notification metadata bila diimplementasikan, bukan informasi percakapan. Sign library dan dataset registry disimpan sebagai manifest versioned di repository/artifact, bukan koleksi video mentah di PostgreSQL. Foreign key current_result_id ditambahkan setelah studio_results dibuat, pointer hanya boleh menunjuk result milik asset yang sama.

**Schema tambahan FR-13.** Tambahkan context_id NOT NULL DEFAULT general pada meetings dan studio_assets, pilihan baru general / ipa_wujud / math_bangun_datar / pti_basic. Pertahankan db_basic pada data lama tanpa menafsirkan ulang sebagai PTI. Tolak pembuatan dan peralihan baru ke db_basic. Host hanya dapat mengubah context sebelum start; Studio context immutable setelah enqueue (buat proses baru secara eksplisit jika perlu). Simpan context_id, glossary_version, library_version pada segment/manifest metadata. Topic/deskripsi bebas tetap bukan context_id. Registry file JSON version-controlled (bukan LMS atau RAG); DB hanya menyimpan versi, ID konteks dan hasil. API server memvalidasi enum dan hak akses.

### 5.3 Index, transaksi dan RLS

| Index atau transaksi | Alasan |
| --- | --- |
| meetings(host_id,scheduled_at), meetings(code) UNIQUE | Daftar host dan pencarian kode sesi. |
| meeting_members(user_id,last_seen_at), PK(meeting_id,user_id) | Riwayat akun, join dan reconnect idempoten. |
| studio_assets(owner_id,created_at DESC), (owner_id,status) | Koleksi dan status. P0 pencarian ILIKE judul/topic dengan limit. Trigram hanya jika terukur perlu. |
| studio_jobs(status,created_at), (owner_id,status), UNIQUE(owner_id,idempotency_key) | Claim FIFO dan dedup. Partial UNIQUE(owner_id) WHERE status IN ('running','paused') untuk satu job aktif per user. |
| studio_results(asset_id,version) UNIQUE, studio_segments(result_id,seq) UNIQUE | Timeline versioned, pemutaran konsisten. |
| RLS profiles | SELECT/UPDATE sendiri. Nama/foto peserta disediakan melalui endpoint room roster minimum, bukan buka profil semua user. |
| RLS meetings/members | Host atau anggota yang berwenang melihat detail privat. Resolve kode lewat RPC/API terautentikasi hanya memberi judul/status minimum. Host saja ubah lifecycle, backend saja ubah reservation state. |
| RLS Studio | Owner melihat/mengubah metadata. Viewer P1 hanya baca hasil dengan share aktif. Jobs/results/segments join ke owner atau share read. Tidak ada write worker oleh client. |
| RLS/storage | Default deny. Bucket profile dibatasi prefix user UUID dan ukuran. File media tidak ditaruh di public bucket. |

Operasi create room, reserve seat, claim job dan kapasitas dilakukan melalui transaksi/RPC server-side dengan row lock. Mutasi sensitif tidak diekspos sebagai direct browser insert. Server menggunakan user token untuk query normal. Secret key yang melewati RLS hanya dipakai layanan terisolasi dan selalu memeriksa owner/role. [R13]

### 5.4 Siklus status dan konsistensi

Meeting: scheduled -> active -> ended, scheduled -> cancelled. Buat langsung menghasilkan scheduled dan start eksplisit. Tidak ada transisi ended ke active. Studio: uploading -> queued -> processing -> ready, atau failed/cancelled. Job paused kembali queued/running dari checkpoint, status tampilan aset menunggu/processing sesuai kondisi. Hapus mengubah asset deleting, menolak akses baru, membatalkan job/lease, lalu menghapus file sumber, playback, manifest, segmen dan metadata terkait secara aman. Jika penghapusan filesystem gagal, simpan tombstone internal agar rekonsiliasi manual dapat menyelesaikannya tanpa memunculkan data kembali.

## 6. Authentication dan hak akses

### 6.1 Authentication flow

Registrasi menggunakan email dan password Supabase dengan input nama. Server memvalidasi format email, password (minimum 8 karakter, rekomendasi 12), panjang profil dan rate limit. Session dikelola @supabase/ssr, cookie Secure, SameSite=Lax dan refresh melalui flow SDK. Jangan simpan token atau password di log. Logout menghapus session lokal dan mencabut refresh session sesuai SDK. Error login tidak membocorkan apakah email terdaftar. Profil dibuat idempoten setelah user terautentikasi melalui upsert/trigger yang diuji.

Supabase hosted default SMTP hanya mengirim ke alamat anggota tim dengan batas yang rendah (dokumentasi menyebut 2 email per jam). [R14] Agar registrasi mandiri P0 benar-benar berfungsi tanpa SMTP berbayar, rancangan awal **email/password dengan konfirmasi email dinonaktifkan** khusus versi kompetisi. Ini berarti alamat belum terbukti dimiliki pengguna. Jangan gunakan email tidak terverifikasi untuk otorisasi maupun recovery. Batasi pendaftaran dan login, gunakan UUID untuk ownership. Jika tim memiliki SMTP gratis yang sah dan teruji untuk email umum, aktifkan verifikasi sebelum rilis. Password reset tetap P1, hanya jika verifikasi dan SMTP dapat diuji. Tanpa itu tampilkan jalur dukungan, bukan tombol mati. Peserta juri memiliki akun yang diuji, tidak menggunakan kredensial pribadi anggota.

### 6.2 Matriks otorisasi

| Operasi | Pengunjung | User | Host room | Peserta room | Pemilik Studio / viewer |
| --- | --- | --- | --- | --- | --- |
| Landing, login dan daftar | Ya | Ya | Ya | Ya | Ya |
| Buat meeting / Studio | Tidak | Ya | Ya | Ya | Ya |
| Resolve kode | Setelah masuk | Ya | Ya | Ya | Tidak relevan |
| Start, edit, cancel, end, eject | Tidak | Tidak | Room miliknya | Tidak | Tidak |
| Join dan baca roster | Tidak | Jika izin/kode valid | Ya | Ya | Tidak |
| Chat, angkat tangan, repeat | Tidak | Tidak di luar sesi | Ya | Ya | Tidak |
| Tanggapi/tutup repeat | Tidak | Tidak | Ya | Tidak | Tidak |
| File/result Studio | Tidak | Hanya miliknya | Hanya miliknya | Hanya miliknya | Owner atau viewer P1 yang diberi izin |
| Edit, retry, hapus, bagikan | Tidak | Hanya miliknya | Hanya miliknya | Hanya miliknya | Owner saja |

Akses admin operasional adalah credential staffing internal terpisah, tidak membuat role pengajar/siswa tetap dan tidak boleh membuka file privat tanpa dasar. Jika panel P1 ada, role admin server managed dan audit. Tidak ada endpoint client yang mempercayai owner_id atau role dari body.

### 6.3 Deep link dan preferensi

Route /join/{code} boleh menyajikan landing sign-in tanpa informasi pribadi. Setelah auth, simpan returnTo berbentuk relative path yang diizinkan, bukan URL arbitrary. Untuk kode salah, expired, cancelled, ended, host belum mulai atau full, tampilkan error dan CTA yang tepat. Preferensi akun disimpan per user, perubahan segera diterapkan browser dan sync setelah debounce. Simpan default avatar/subtitle on. Jika satu karakter belum siap, gunakan avatar pertama dan tidak menawarkan pilihan yang gagal. Tidak meminta diagnosis atau jenjang pendidikan.

## 7. Live Meeting Engine

### 7.1 Alur koneksi dan pengendalian room

Gambar 3. Sequence join, translation dan delivery ke satu room.

```mermaid
sequenceDiagram
  participant H as Host
  participant W as Web API
  participant DB as PostgreSQL
  participant L as LiveKit
  participant B as AI bot
  participant P as Peserta
  H->>W: start meeting
  W->>DB: lock kapasitas, status active
  W->>L: create room, max 11
  W->>B: start internal room worker
  P->>W: join code + session
  W->>DB: reserve seat secara atomik
  W-->>P: scoped token + URL
  P->>L: connect WebRTC
  L-->>W: webhook join
  L->>B: audio pembicara aktif
  B-->>L: subtitle + animation cue
  L-->>H: media dan data
  L-->>P: media dan data
```

Host membuat meeting, server menghasilkan kode random kriptografis (8 karakter base32 yang mudah dibaca, UNIQUE, retry bila collision). Room ID internal tidak sama dengan kode. Dengan DB transaction lock, start mengecek host, status scheduled dan kapasitas global. Buat room melalui server SDK dengan max participants 11, satu kursi bot internal dan 10 manusia. Bila provider gagal setelah DB reservasi, rollback status atau rekonsiliasi secara idempoten. Bot harus terhubung sebelum membuka seat ke 10 manusia. Jika bot mati, room media tetap berfungsi namun translation status terganggu dan kapasitas manusia tetap maksimum 10 melalui admission. Pembuatan dan penjadwalan tidak menghabiskan kuota meeting ketika belum connect.

Token join hanya diberikan setelah autentikasi, code/ID valid, status aktif, role dan kapasitas dicek. DB row lock meeting menghapus reservation expired lalu menghitung reserved/joined manusia. Reservasi 60 detik, token join TTL 2 menit usulan, identity user UUID/meeting binding. Login ulang perangkat sama tidak menambah manusia. Terapkan satu koneksi aktif per identitas, beri peringatan jika session lama diganti. Token pendek bukan revocation sempurna, maka ejected user ditolak join baru dan webhook/rekonsiliasi memutus reconnect yang tidak sah. Revisi mekanisme bila SDK memberi refresh token berbeda. Uji replay sebelum menyatakan aman. Jangan mengandalkan token expiry sebagai satu-satunya pengaman.

Webhook LiveKit diverifikasi memakai signature SDK dengan raw body dan secret. Handler idempoten per event ID, status join/leave diperbarui sesuai room dan identity. Rekonsiliasi roster dengan RoomService setelah disconnect, restart atau webhook terlambat. Host eject melalui API server dan role check, removeParticipant. Host end melakukan delete/close room, tandai ended, hentikan bot dan lepaskan global slot. End ulang aman. Peserta leave menutup koneksi lokal, tidak mengubah status meeting. Room tanpa host aktif diberi grace reconnect awal 90 detik dan informasi, kemudian backend mengakhiri jika host tidak kembali. Jika hanya bot tersisa, tutup bot dan room agar kuota tidak terbuang. Jadwal batal/selesai link lama tidak dapat masuk.

### 7.2 Media, active speaker dan kontrol

SDK browser menangani kamera, mikrofon, screen share dan permissions. Prejoin selalu mengizinkan join tanpa kamera/mikrofon. Satu screen share ditonjolkan dan host dapat menentukan presentasi utama melalui event. Jangan mematikan isyarat ketika slide aktif. Host tidak menyalakan mikrofon peserta secara paksa. Tampilkan active speaker, daftar user, koneksi reconnecting/failed. Audio keep separate dari visual avatar. Gunakan simulcast/adaptive stream dan dynacast jika tersedia untuk menghindari subscribe video resolusi tinggi seluruh peserta. Uji pengaturan, default main video 360p/480p, thumbnail 180p, screen share sampai 720p jika jaringan baik. Turunkan kualitas ketika bandwidth rendah.

AI bot menggunakan LiveKit Python RTC SDK. Identity service system khusus dan grant canSubscribe/canPublishData, tanpa publish kamera/mic. Subscribe hanya satu audio track yang valid berdasarkan active speaker events dan tingkat suara, bukan semua track ke STT sekaligus. Terapkan hysteresis 300-500 ms (target) untuk mengurangi flicker saat orang bergantian, prioritas host ketika giliran dipegang. Pergantian pembicara: flush segmen layak, naikkan speaker_epoch, reset VAD dan jangan mencampur audio dari speaker berbeda. Bila ucapan overlap tidak jelas, gunakan yang dapat dikenali atau status terganggu. Tidak ada speaker diarization penuh P0.

Chat transient melalui reliable LiveKit data packet dengan topic chat.message, sender diambil dari identity publisher, body plain text max 500 karakter, limit 5 pesan/10 detik per user (UI dan integritas event). Angkat tangan berupa state ephemeral (request ke API server, bot broadcast hand.updated, host dapat merespons). Tidak otomatis menjadi riwayat/Studio. Bila bot gagal, chat peer-to-peer melalui SFU tetap berfungsi, status repeat/hand authority yang tidak tersedia diberi penjelasan. Room status menggunakan indikator visual dan teks. Frontend hanya memerankan host dari backend claims.

### 7.3 State machine penerjemahan Live

Gambar 4. Siklus pemrosesan segmen dan fallback.

```mermaid
flowchart TD
  I["Menunggu ucapan"] --> A["Mendengarkan: VAD aktif"]
  A -->|"Potongan selesai"| T["STT"]
  T -->|"Teks valid"| N["Menyusun isyarat"]
  T -->|"Gagal / tidak jelas"| E["Terjemahan terganggu"]
  N -->|"Padanan tersedia"| R["Menampilkan isyarat"]
  N -->|"Tidak didukung"| F["Teks ditampilkan + netral"]
  R --> I
  F --> I
  E --> I
  A -->|"Hening / speaker berganti"| I
```

Setiap segmen final mempunyai room_id, speaker_id, speaker_epoch, segment_id, seq, end_at, caption dan cue. Publish caption segera setelah STT final, publish visual setelah NLP selesai, status terpisah. Satu buffer per room, terbaru diprioritaskan. Tidak menyimpan audio Live ke file. Saat reconnect, client meminta snapshot status dan 1-2 potongan terakhir yang masih relevan untuk konteks, bukan transcript historis. Reliable packet tidak menjamin replay jika putus. Batasi payload <=16 KiB sesuai rekomendasi LiveKit, kirim cue IDs bukan keyframe. [R04] Ketika bot putus, klien timeout heartbeat awal 5-8 detik dan menunjukkan gangguan. Media, chat dan host end tidak tergantung kesuksesan STT.

### 7.4 Strategi kuota dan pergantian provider

LiveKit Cloud Build memberikan 5.000 participant-minutes dan 50 GB downstream per bulan menurut dokumentasi pada 25 Desember 2026. Kuota gratis dibagi antarproyek pengguna dan operasi baru gagal setelah hard cap. Reset pada awal bulan kalender. [R01] Mengganti akun untuk menghindari limit tidak menjadi strategi. Selain risiko kepatuhan, keys, room, token dan sesi tidak dapat dianggap pindah otomatis.

Hitung satu sesi 10 manusia + 1 bot x 30 menit = 330 participant-minutes. Bila 10 manusia rata-rata menerima 1 Mbps, media downstream ilustratif 10 x 1 Mbps x 1.800 detik / 8 = sekitar 2,25 GB (desimal), belum termasuk overhead, bot, data, reconnect. Jika 3 Mbps, sekitar 6,75 GB. Angka nyata di dashboard yang digunakan. Dengan reserve 25%, rencana maksimal 3.750 menit dan 37,5 GB per bulan, bukan target harus dihabiskan. Secara hitungan menit sekitar 11 sesi 30 menit dengan 11 koneksi, tetapi bandwidth dapat menjadi batas lebih dulu. Pemeriksaan quota manual setiap hari, sebelum uji 10 peserta dan demo. Alert internal 60%, 75%, 90%. Di 75% kurangi tes nonkritis, di 90% aktifkan runbook fallback untuk sesi baru. Kuota Desember dan Januari tidak digabung bebas, dashboard adalah sumber kebenaran.

Default routing LiveKit Cloud memilih edge terdekat. [R05] Latency media bukan latency penerjemahan. Uji RTT, jitter, packet loss, reconnect dan segmen end-to-end dari jaringan rumah, kampus/mobile dan VPS Indonesia. Tidak mengasumsikan region tertentu atau zero latency. Jika cloud gagal atau reserve tidak aman, siapkan LiveKit server self-hosted dengan URL, key dan secret tersendiri, firewall, TLS dan TURN sesuai Bab 18. Provider switch hanya setelah room aktif ditutup, konfigurasi dan smoke test baru, token diterbitkan ulang. Jangan mengubah provider di tengah sesi. Jika self-host pada VPS 4 vCPU tidak lulus beban bersama STT, fokus pembatasan penggunaan dan sisakan kuota cloud, bukan mengklaim bebas gangguan.

## 8. Speech Recognition Engine

### 8.1 Desain pipeline

Gambar 5. STT bersama untuk masukan Live dan Studio. Tidak menggunakan speaker-independent diarization penuh maupun cloud STT wajib.

```mermaid
flowchart TD
  L["Live: PCM track pembicara aktif"] --> P["PCM mono 16 kHz"]
  S["Studio: ffmpeg decode file"] --> P
  P --> V["VAD dan segmentasi"]
  V --> W["Faster-Whisper multilingual"]
  W --> Q["Timestamp, teks dan validasi"]
  Q -->|"Dapat dikenali"| C["Subtitle segmen final"]
  Q -->|"Hening / tidak andal"| E["Status / tanpa teks palsu"]
  C --> N["NLP + sequencer"]
```

Whisper merupakan model pengenal ucapan, bukan penerjemah BISINDO. LiveKit AudioStream di Python menerima frame audio dari track yang dipilih, resample mono 16kHz signed PCM 16-bit ke float sesuai model. [R03] Buffer sementara memory maksimal 8 detik per room. VAD memisahkan ucapan dan hening. Parameter awal: frame VAD sekitar 20-30ms sesuai adapter, minimum speech 250ms, silence endpoint 500-800ms, chunk target 2-4 detik, maksimum 5 detik. Untuk kalimat panjang pecah di boundary wajar, beri overlap sekitar 200ms jika dibutuhkan, deduplikasi token timestamp. Hindari chunk terpotong yang menghilangkan konteks. Studio memakai segmen VAD/chunk 10-15 detik agar checkpoint dapat dilanjutkan dan tidak memblokir Live lama.

Model persistent CPU INT8, multilingual (bukan varian .en), language='id' dan task='transcribe'. Coba base dan small, beam size 1-3 untuk Live dan 3-5 Studio jika sesuai benchmark. Batasi cpu_threads awal 2 dan num_workers 1, ukur kenaikan 3 thread saat mode Studio. Freeze model dan konfigurasi yang lulus. Live menggunakan potongan audio incremental, bukan klaim Whisper streaming native. Untuk Studio, timestamp global = offset chunk + timestamp model. Validasi monotonic dan batas durasi. No-speech, avg_logprob, compression ratio dan kualitas output dievaluasi berdasarkan data uji. Ambang awal mengikuti default model kemudian kalibrasi. Tidak menampilkan teks palsu pada audio hening. Jangan menggunakan confidence STT seolah-olah probabilitas semantik yang terkalibrasi.

### 8.2 Benchmark dan recovery

| Uji | Data yang dicatat | Keputusan |
| --- | --- | --- |
| CPU VPS base INT8 vs small INT8 | WER/CER, RTF, p50/p95 durasi decode, CPU/RAM | Pilih model yang lulus kebutuhan bahasa dan latency, bukan model terbesar. |
| GPU laptop | Waktu batch, kualitas output, kompatibilitas CUDA dan VRAM | Dipakai eksperimen dan ekstraksi offline. Bukan dependency production. |
| VAD | 2+ pembicara, hening, bising, perubahan speaker | Tidak mencampur suara, tidak mengarang kata saat hening. |
| Overload | 10 peserta + satu STT, job Studio menunggu | Live prioritas, queue tidak tumbuh tanpa batas. |
| Failure | Model tidak termuat, timeout, disconnect | Caption bila tersedia, status gangguan, restart model/worker terkontrol. |

RTF = waktu komputasi / durasi audio. Target Live RTF <1, lebih baik <=0,5 untuk menyisakan waktu VAD, NLP dan queue. Target Studio awal <=1,5x durasi file saat tidak ada Live, laporkan waktu actual termasuk antrean. Jangan klaim capaian dari benchmark repo yang memakai CPU berbeda. [R08] Jika VPS gagal, uji base INT8/VAD, kurangi beam, batasi satu Live, pause Studio. Groq Free atau provider lain hanya opsi eksperimen setelah persetujuan data dan cek limit, bukan dependensi/kredensial default. Juri tidak perlu laptop developer aktif.

## 9. BISINDO Translation Engine

### 9.1 Pendekatan linguistik terkontrol

Pipeline tidak menerjemahkan kata demi kata dan tidak melatih LLM. Teks Indonesia adalah subtitle yang terpisah dari representasi gloss (label internal untuk isyarat). Gunakan kamus frasa yang telah direview, aturan urutan dan konteks yang diperiksa oleh pengguna BISINDO ragam rujukan. Gloss bukan bahasa BISINDO lengkap. Tidak ada susunan gloss yang disebut benar tanpa review. Sistem menangani cakupan terbatas, bukan penerjemah universal.

Tahap implementasi:

1. Normalisasi huruf, Unicode, spasi, angka, kata pengisi yang aman dan variasi ejaan. Pertahankan kata negasi, pertanyaan, waktu dan aspek yang memengaruhi makna. Jangan hapus semua stopword.
2. Segmentasi frasa, kamus alias dan longest valid phrase match. Frasa terverifikasi didahulukan dibanding kata tunggal. Catat span asal.
3. Analisis konteks sederhana berbasis pola domain: sapaan, pertanyaan, permintaan ulang, penjelasan topik. Aturan memiliki rule_id, versi, kondisi, output gloss_ids, referensi review dan contoh negatif. Jika tidak ada aturan sah, teks-only untuk span yang tidak dapat disampaikan.
4. Resolver mengambil gloss yang berstatus approved dan asset animasi kompatibel dengan versi rig/library. Urutan berdasarkan aturan yang diperiksa, bukan susunan bahasa Indonesia secara otomatis.
5. Sequencer menentukan durasi asli clip dan transisi, event expression, marker start/end. Jika makna tidak lengkap atau timing tidak layak, jangan menghilangkan negasi atau detail penting secara diam-diam. Beri fallback pada span/segmen yang terdampak.
6. Keluarkan subtitle asli, visual_plan, coverage_mode, unsupported_spans dan versi. Live distribusi per segmen, Studio menulis timeline global.

**Konteks P0 dan implementasi saat ini.** Resolver yang ada baru melakukan exact full-phrase match ke satu clip approved dengan review_ref, rig dan library kompatibel. Pertahankan guard ini. Implementasi baru: normalize → tentukan context_id dari metadata → cari alias full phrase dalam paket dan umum → reject ambiguity/negasi jika aturan tidak cocok → periksa semantic review → resolve clip approved → sequence; multi-clip hanya rule tervalidasi (bukan gabung kata otomatis). NLP tidak membuat motion atau mengubah isi ajar. Tidak ada upload pengetahuan wajib maupun LLM/RAG. PDF/PPT extraction P2 hanya menyarankan terminologi, butuh review pengajar dan tidak menambahkan clip.

Pada pti_basic, “peramban” dan “browser” merujuk ke pti.peramban. Pertahankan negasi pada “Monitor bukan perangkat lunak”. Tampilkan teks bila padanan lengkap belum disetujui. H₂O tetap teks/notasi berdasarkan STT dan aturan teruji. Pada math_bangun_datar, “luas persegi adalah sisi kali sisi” hanya divisualkan jika aturan dan urutan lengkap approved; slide tetap terlihat. Pada IPA, “es mencair” membutuhkan padanan lengkap.

Kontrak fungsi: resolve(text_original, context_id, glossary_version, library_version, rig_version) → {subtitle_original, context_id, matched_concept_ids, coverage_mode, unsupported_spans, reason, visual_plan, versions}. Unknown context HTTP 400; alias collision → ambiguous_context; missing approved → missing_approved_clip. Raw subtitle tidak ditimpa. Unit test minimal exact, alias, context collision, negation, unseen terms, missing/mismatched clip, general default, stale version dan timing.

### 9.2 Registry dan contoh data

Contoh struktur registry (ilustrasi ID dan review status, bukan klaim isyarat telah disetujui).

```json
{
  "gloss_id": "rs:belajar",
  "language": "BISINDO",
  "variant": "to_be_confirmed",
  "aliases_id": ["belajar", "mempelajari"],
  "source_ref": "WL-BISINDO:Belajar",
  "license_ref": "CC-BY-NC-4.0",
  "clip_id": "belajar_v1",
  "duration_ms": 1400,
  "rig_version": "rs-humanoid-v1",
  "review_status": "pending"
}
```

Registry menyimpan gloss_id unik, kategori (classroom/topic/alphabet/number), variant, aliases, source_dataset/version/label, clip checksum, license, reviewer_code, tanggal review, outcome dan alasan. Hanya approved masuk manifest rilis. Alias tidak menambah hitungan kosakata. P1 koreksi subtitle hanya re-run segment teks ke resolver dan sequencer, bukan STT.

Registry konteks: contexts.json menyimpan id, label, target_count dan version. glossary.jsonl: concept_id, context_id, category, term_id, aliases[], definition_id, example_utterances[], source_ref, gloss_id nullable, status, semantic_review_ref. Satu konsep unik dihitung sekali walau punya alias. Entry planned/found tidak boleh masuk runtime approved mapping. Contoh pti.peramban memiliki alias browser, status planned dan gloss_id null. Contoh bentuk kontrak; bukan klaim ada isyarat.

### 9.3 Aturan fallback dan timing

| Kondisi | Output |
| --- | --- |
| Frasa atau aturan valid dan clip approved | Subtitle + visual. Status menampilkan isyarat. |
| Semantik hanya sebagian terdukung | Text-only pada span atau segmen yang tidak andal, status Teks ditampilkan. Jangan visualisasi makna salah. |
| Nama/akronim/istilah pendek <=5 huruf | Fingerspell hanya jika semua huruf approved dan konteks tepat. Live maksimal satu istilah per segmen. |
| Angka 0-10 | Clip angka approved sesuai konteks. Angka di luar dukungan tetap teks jika tidak ada padanan yang disahkan. |
| Istilah panjang, ambigu, ragam tidak sesuai | Netral dan subtitle, tidak mengambil clip sembarang atau mengeja seluruh kalimat. |
| STT gagal / audio hening | Tidak menciptakan ucapan. Status sesuai dan posisi netral. |
| Animasi terlalu lambat/tertunda | Live drop segmen lama secara eksplisit, jangan mempercepat gerakan hingga tidak terbaca. Studio fallback bila timeline tidak muat. |

Queue Live memegang maksimal 2 segmen relevan, target umur segmen maksimum 8 detik sejak akhir ucapan. Pada segmen lama beyond cap, batalkan cue lama dan kirim status text-only/disrupted dengan reason='late_segment'. Teks yang valid tetap tersedia. Jika animasi sedang berjalan, akhiri pada batas transisi aman bila mungkin, reset neutral ketika epoch berubah. Studio tidak membuang segmen karena antrean, tetapi timing cue harus berada di interval yang benar dan tidak melebihi durasi file. Target cakupan 100 gloss/frasa + alfabet/angka terpisah diuji per item dan per frasa. Coverage dihitung dengan definisi: supported spans / seluruh span bermakna yang dianotasi, dan catat tingkat keterpahaman terpisah. Tidak menyebut 100 entri sebagai 100% penerjemahan.

## 10. Dataset dan pengolahan data BISINDO

### 10.1 Audit sumber publik

| Dataset dan rujukan | Kandungan yang diketahui | Strategi pemakaian |
| --- | --- | --- |
| D1 Tito Sugiharto, BISINDO Video Dataset V3 (30 Jun 2026), DOI 10.17632/f33k9w86wr.3 [D1] | Video dan gambar alfabet, angka, keluarga, intro, hari dan cerita pendek. CC BY 4.0. Jumlah gloss unik dan ragam aktual belum dihitung. | Prioritas untuk alfabet, angka, percakapan. Inventaris folder/label, segmentasi video kategori, pilih yang sesuai varian. |
| D2 WL-BISINDO, 2025 [D2] | 1.600 video RGB, 32 gloss terisolasi, 5 signer Banten, sekitar 2,16 GB. CC BY-NC 4.0 menurut repo. | Coverage label aktual antara lain Belajar, Lagi, Air, Cari, Ingat, Apa, Siapa, Kapan, Mengapa, Bagaimana. P1 recognition signer split. Audit hak pemakaian kompetisi/nonkomersial, izin turunan/publikasi sebelum deploy. Jangan gunakan untuk komersial tanpa izin. |
| D3 Sutoyo dkk., Landmark Extraction for Non-Manual Markers V3 (13 Okt 2026), DOI 10.17632/yzhzkzbnmw.3 [D3] | NPY landmark MediaPipe dari rekaman 30 FPS, dictionary/struktur dataset tersedia, CC BY 4.0. | Potensi mempercepat ekstraksi dan P1. Periksa format, koordinat, missing landmarks, label, representasi wajah, ragam dan rekonstruksi. Jumlah kelas belum diverifikasi. |
| D4 A Multimodal BISINDO Corpus, DOI 10.17632/235c78xbmk.1 [D4] | 26 alfabet, 19.760 sampel citra dilaporkan, video publik satu pemeran dengan wajah dianonimkan. CC BY 4.0. | Referensi bentuk tangan/fingerspelling. Tidak untuk ekspresi wajah, tidak menghapus anonimisasi. |
| D5 Dataset of BISINDO, DOI 10.17632/m8y229yvrm.1 [D5] | Citra alfabet A-Z, CC BY 4.0. | Referensi statis dan uji bentuk tangan, bukan sumber motion lengkap. |
| D6 Teman Isyarat repo [D6] | Menyebut 20 kata, ragam Jawa Tengah, tetapi batch saat ditinjau berisi mock/sample, dataset lengkap belum tersedia. | Watchlist saja. Jangan menghitung atau memakai mock sebagai data nyata. |
| D7 Sanjaya dkk., BISINDO alphabet image dataset [D7] | A-Z, sumber citra dari beberapa perangkat/signer; CC BY 4.0. | Referensi bentuk tangan; audit label, signer dan ragam sebelum pemakaian. |
| D8 Wiryawan dkk., BISINDO image dataset [D8] | Citra alfabet dan gestur umum; CC BY 4.0; daftar gloss belum diinventaris. | Kandidat image reference untuk umum; jangan klaim tersedia istilah tiga topik. |

Tidak semua data publik dapat otomatis dipakai. Verifikasi lisensi dataset dan aset turunannya, atribusi, hak penggunaan untuk kompetisi (termasuk bila ada hadiah), persetujuan terkait penggunaan rekaman, hak redistribusi dan varian. Jika status hak ambigu, hubungi pemilik data atau gunakan sumber CC BY yang jelas, jangan deploy data dari sumber tersebut hingga diselesaikan. Jangan mengunduh kamus/video privat, scraping tanpa izin, mengganti BISINDO dengan SIBI, atau mencampur ragam tanpa review. P0 hanya dataset publik yang sah, tidak merekam data baru untuk pelatihan sesuai keputusan pengguna. Validasi calon pengguna tetap dilakukan secara terpisah.

### 10.2 Coverage matrix dan keputusan 27 Desember

Buat assets/catalog/coverage.csv: target_id, context_id, category, term_id, gloss_id, dataset_id, source_label, variant, source_path/hash, license, status_legal, status_motion, reviewer_code, semantic_review_ref, status_review, release_version, reason. Status planned/found/rights_ok/extracted/retargeted/reviewed/approved/rejected. Hanya approved dihitung. Satu ragam rujukan dipilih bersama pengguna; variasi sumber tidak otomatis identik. Tidak ada bukti paket di bawah sudah lengkap.

| Paket kosakata | Target unik | Daftar kebutuhan awal (belum menjadi isyarat approved) |
| --- | ---: | --- |
| Umum kelas | 70 | Sapaan, instruksi, pertanyaan, tanggapan, aktivitas, waktu, komunikasi dan Minta Ulang. |
| IPA: Perubahan Wujud Benda | 10 | padat, cair, gas, panas, dingin, mencair, membeku, menguap, mengembun, menyublim. |
| Matematika: Bangun Datar | 10 | persegi, persegi panjang, segitiga, lingkaran, sisi, sudut, luas, keliling, panjang, lebar. |
| PTI: Perangkat Keras dan Perangkat Lunak | 10 | komputer, perangkat keras, monitor, keyboard, mouse, perangkat lunak, sistem operasi, aplikasi, program, peramban. |
| Total | 100 | 70 umum + 10 + 10 + 10. Abjad A-Z (26) dan angka 0-10 (11) dilaporkan terpisah. |

D1/D2/D3 dipakai untuk audit umum dan motion; D1/D4/D5/D7/D8 untuk referensi bentuk, abjad dan beberapa label umum. D1 menyediakan video dan JPG frame: pasangkan berdasarkan video ID, waktu/frame_index/FPS dan checksum, verifikasi benar klip yang sama. D3 kandidat sequence siap pakai; WBS mencatat enam array kandidat 30×447, mapping dimensi, koordinat dan varian tetap harus dicek. Tidak ada bukti sumber publik tersebut memiliki seluruh 30 istilah khusus. Prioritaskan izin, reviewer dan kebutuhan materi. Jika tidak ditemukan, catat gap dan teks-only. P1 10 kelas terpisah (tidak dihitung dua kali).

Snapshot bukti WBS 27 Desember: 5 GLB preview kandidat, HaMeR refinement 4 frame dilaporkan median reprojection error alfabet 5,31 → 4,19 px dan nama hari 7,92 → 3,77 px; crossing A 2/60 frame, hari 0/74 frame dan 0/511 sampel interpolasi. Ini bukti eksperimen geometri, bukan validasi makna. Jumlah approved yang tercatat pada snapshot: 0. Jangan mengganti status pekerjaan terdahulu, jangan publish sebagai approved sebelum review.

### 10.3 Pipeline offline dan versioning (P0)

Gambar 6. Hybrid image + video/landmark, pembuatan animation library offline.

```mermaid
flowchart TD
 A["Audit sumber, ragam, hak, label"] --> V["Video asli + timestamp / NPY kompatibel"]
 A --> I["Frame JPG berpasangan / referensi sah"]
 V --> M["Landmark sequence: tangan, pose, wajah"]
 I --> H["Keyframe refinement image/HaMeR"]
 M --> B["Baseline retarget"]
 M --> F["Fusion keyframe ke sequence"]
 H --> F
 F --> R["Refined retarget + koreksi Blender"]
 B --> Q["QA baseline vs refined"]
 R --> Q
 Q -->|"Makna & hak lolos"| L["Approved clip + manifest"]
 Q -->|"Gagal"| X["Perbaiki / tolak; teks-only"]
```

Langkah implementasi dan deliverable:

| Tahap | Cara dan hasil |
| --- | --- |
| 1. Audit data | Sumber D1-D8, label gloss, ragam, rights (termasuk aset/model turunan), kualitas, signer, format. Simpan coverage CSV dan source manifest. D1 paired JPG/video diprioritaskan. Foto terpisah D4/D5/D7/D8 hanya referensi bentuk jika label/varian sepadan, tidak menggantikan lintasan. |
| 2. Baseline | Decode video dengan FPS asli, timestamp, frame_index, handedness. MediaPipe hand/pose/face → NPY/NPZ dengan confidence/missing flags; D3 melalui adapter setelah schema audit. Normalisasi skala bahu, camera vs world coordinate, orientasi, handedness; pertahankan durasi dan posisi relatif tubuh, wajah, dua tangan. |
| 3. Image refinement | Pilih keyframe jelas, confidence rendah/occlusion atau perubahan handshape sebagai kandidat. Gunakan gambar video yang sama (frame terpasang), model single-image hand mesh seperti HaMeR jika lisensi model/weights/MANO dan derivatif diizinkan. Cocokkan kamera/koordinat, bone constraints, handedness. Foto lain hanya referensi visual, jangan yang beda signer langsung dianggap ground truth. |
| 4. Fusion | Align keyframe exact timestamp, confidence-gated correction terhadap baseline. Interpolasi terbatas pada jendela, jaga lintasan, elbow/wrist, contact, palm normal, tempo, ekspresi; jangan mengisi gap panjang/gesture yang hilang. Jika refinement buruk/jitter/occlusion, fallback baseline atau reject. Tidak train model baru. |
| 5. Retarget | Quaternion/axis rig adapter, IK dan rotasi tulang jari, koreksi Blender, ekspor glTF/GLB. Preview depan/samping, cek rig_version dan asset checksum. Satu klip dapat dipakai semua avatar kompatibel. |
| 6. QA | Bandingkan baseline/refined dengan sampel timestamp identik: reprojection px, jitter/jerk, joint limits, mesh crossing, tangan-wajah/tubuh, kontinuitas dan durasi. Reviewer BISINDO memeriksa handshape, orientasi, lokasi, movement, nonmanual dan makna. Nilai geometri saja tidak cukup. Pilih versi yang lolos, tunggu review bila perlu; catat reject reason. |
| 7. Publish | Manifest hanya approved, clip_id, gloss_id, source/license/hash, reviewer/ref, rig/library/version, durasi, coverage. Test dengan ucapan baru via Live/Studio. Simpan raw dataset/cache di luar Git; publikasi hanya yang diizinkan. |

Minimalkan waktu: 1-3 sumber terbaik per gloss; buktikan dulu satu klip approved end-to-end sebelum batch. Kualitas image/sequence tidak otomatis naik: ukur pada baseline yang sama dan jangan publish clip yang lebih buruk. Foto tunggal tidak menyimpan gerak dan ekspresi temporal; tidak boleh disintesis diam-diam menjadi klip dinamis. Catat hasil aktual, jangan menyalin benchmark eksternal sebagai hasil tim.

HaMeR merupakan opsi refinement offline: https://geopavlakos.github.io/hamer/ dan https://github.com/geopavlakos/hamer. Audit terpisah code license, weights, MANO, dataset model dan hak redistribusi output. Gunakan baseline jika belum sah. Pipeline tidak wajib menjalankan HaMeR di server produksi.

## 11. Avatar 3D dan Animation Engine

### 11.1 Standar aset dan rig

Aset menggunakan base humanoid berizin, diadaptasi dengan desain visual sendiri: dewasa semi-realistis/stylized, pakaian polos kontras, rambut tidak menutupi wajah/tangan. VRoid base tertentu CC0, tetapi tiap model dan aset tambahan harus dikonfirmasi lisensinya. [R12] Pilih VRM 1.0 bila rig dan format berhasil diuji, atau glTF/GLB dengan metadata mapping internal. Keduanya tidak membuat makna gerakan otomatis benar. Avatar pria dan wanita harus memakai hierarchy, penamaan normalized bones, neutral pose, local axes, scale dan expression mapping yang kompatibel, bukan dua koleksi clip.

| Bagian rig | Kebutuhan |
| --- | --- |
| Root/torso | hips, spine, chest, neck, head, shoulder bilateral. |
| Lengan | upperArm, lowerArm, hand bilateral, posisi relatif dada/wajah dan reach yang wajar. |
| Jari | thumb, index, middle, ring, little dengan proximal/intermediate/distal sesuai definisi rig, termasuk thumb mapping spesifik VRM. |
| Wajah | Blink, alis, bukaan mulut, orientasi kepala dan expression yang diperlukan. Jangan hilangkan ekspresi nonmanual yang mengubah makna. |
| Rotasi | Local quaternion normalized, konsisten rest pose, shortest-path SLERP, hindari gimbal lock saat runtime. |
| Kamera signing | Tampilan torso sampai ruang gerak atas, framing tidak memotong tangan saat terangkat. Ponsel dapat memperbesar visual. |

Satu rig canonical rs-humanoid-v1 dengan mapping bone name -> normalized slot, rest quaternion, axis correction, avatar height dan reference proportions. Dua mesh/karakter diikat ke rig canonical yang kompatibel. Test T-pose dan neutral pose, gross motion, setiap jari, tanda dua tangan, silang tangan, tangan dekat wajah, nonmanual marker. Bila rig kedua berbeda secara substansial, jangan rilis pilihan kedua hingga retarget tervalidasi.

### 11.2 Retargeting dan format animasi

KalidoKit adalah kinematics/blendshape solver yang kompatibel dengan input landmark tertentu, tetapi repo resminya deprecated. [R10] Gunakan hanya sebagai adapter offline eksperimen, pin versi, periksa schema input MediaPipe, lisensi kode dan output. Adapter bukan STT, bukan model BISINDO, bukan generator animasi tanpa dataset. Pipeline alternatif custom menggunakan vektor landmark antar sendi, palm basis, inverse kinematics terbatas untuk target wrist/elbow, konversi ke rotasi lokal melalui inverse parent transform dan rest-pose correction. Untuk jari, hitung arah dan fleksi sesuai chain tulang, bukan hanya menggerakkan pergelangan. Face landmarks atau blendshapes dipetakan ke ekspresi rig yang ada.

Lakukan smoothing temporal ringan (misalnya filter median/One Euro setelah benchmark) dan QC jitter, missing frame, wrist flip, handedness. Koreksi manual di Blender bila posisi menyimpang, sendi tidak wajar atau dua tangan bertabrakan. Jangan melakukan smoothing yang menghapus gerakan linguistik penting. Klaim kualitas wajib berdasarkan review manusia. Bake clip ke format keyframe canonical (JSON quaternion+expression terkompresi atau AnimationClip glTF). Baseline pilih JSON versioned, loader mengubah ke Three.js QuaternionKeyframeTrack/NumberKeyframeTrack. Simpan di library asset static immutable. Tidak mengirim seluruh keyframe melalui LiveKit. Bila hasil animasi terlalu berat, konversi keyframe teruji ke glTF animation dengan mapping kompatibel, pertahankan schema clip_id.

```json
{
  "clip_id": "contoh_clip_v1",
  "rig_version": "rs-humanoid-v1",
  "duration_ms": 1200,
  "fps_source": 30,
  "tracks": [
    {
      "bone": "leftHand",
      "t_ms": [0, 40],
      "q_xyzw": [[0, 0, 0, 1], [0, 0, 0, 1]]
    }
  ],
  "expression_tracks": [],
  "review_status": "pending"
}
```

Contoh di atas hanya schema ilustratif, bukan gerakan isyarat. Data sebenarnya memuat semua bone/ekspresi yang diperlukan dan validasi durasi/timestamp. Manifest menautkan rig_version, library_version, SHA-256 file, entry/gloss_id, duration, license dan approved state. Frontend menolak clip mismatch/missing dan menampilkan teks.

### 11.3 Runtime animation sequencer

Live menerima sequence berbasis offset dan deadline terhadap jam monotonic room worker, menghitung clock offset server melalui ping API/snapshot dan memutar clip yang masih fresh. P0 tidak mencoba sinkronisasi frame terhadap video Live secara presisi karena audio/playback network bervariasi. Prioritaskan urutan, speaker identity dan visual yang tidak tertinggal. Gunakan mixer/clip action, transition 80-150ms sebagai kandidat awal dan hanya jika titik akhir kompatibel serta makna tidak rusak. Hindari blending buta antar handshape. Bila gap, neutral pose terkontrol. Jika bus event lama tiba setelah epoch baru, buang. Subtitle tetap terlihat sesuai preferensi.

Studio menggunakan clock media element currentTime sebagai sumber waktu tunggal. Binary search cue aktif pada manifest sorted by t_start_ms. Set mixer action time = currentTime - cue_start, set playback/paused sesuai media. Seek: cancel action lama, reset blend/neutral, hitung cue baru dan set time langsung. requestVideoFrameCallback bila tersedia, fallback RAF/timeupdate. Pada buffering/pause freeze animator. Saat avatar diganti, load mesh baru yang kompatibel dan seek ke posisi saat ini, tidak reprocess STT. Jika browser tidak mendukung WebGL atau context lost, tampilkan fallback subtitle dan aksi mencoba kembali. Model <=10 MB target, tekstur 512-1024px, material sederhana, kurangi bayangan/physics/hair detail, lazy-load, cache fingerprint, DPR cap 1.5-2 dan target 30 FPS. Jangan mengurangi detail jari/wajah demi angka FPS tanpa review.

Gambar 7. Rendering berbasis clip ID pada perangkat pengguna.

```mermaid
flowchart TD
  E["Engine: cue id, offset, durasi, versi"] --> B["Browser: cek manifest dan waktu"]
  M["Cache avatar dan klip approved"] --> B
  B -->|"Kompatibel dan relevan"| R["Animation mixer + expression"]
  B -->|"Hilang / terlambat"| F["Teks + posisi netral"]
  R --> V["Canvas avatar 3D"]
  V --> U["Pengguna: ukuran dan karakter pribadi"]
  F --> U
```

## 12. Studio Processing Engine

### 12.1 Upload, validasi dan keamanan file

Gambar 8. Pipeline Studio asinkron.

```mermaid
flowchart TD
  U["Pilih file + judul"] --> C["Auth + cek kapasitas / reservasi"]
  C --> V["Stream upload ke staging privat"]
  V --> P["Magic bytes + ffprobe + durasi"]
  P -->|"Tidak sah"| X["Gagal, hapus staging, release reservasi"]
  P -->|"Valid"| Q["Simpan source atomik + enqueue"]
  Q --> A["Claim job / ekstraksi audio"]
  A --> T["STT chunked + checkpoint"]
  T --> N["NLP + animation timeline"]
  N --> M["Validasi manifest + commit result"]
  M --> R["Siap diputar + subtitle + avatar"]
  T -->|"Gagal"| F["Failed, retry source yang sama"]
  Q -->|"Live aktif"| W["Menunggu prioritas Live"]
  W --> A
```

Upload P0 melalui route HTTPS same-origin yang diproksikan ke FastAPI streaming dengan token internal upload capability berumur pendek dan scope asset/user (bukan membaca seluruh 150 MB di memory Next.js). Next.js menerima permintaan init, memvalidasi title, ukuran yang diklaim, format, hak pengguna, lalu reserve disk via transaksi. Caddy route upload khusus ke FastAPI, request body max 151 MB termasuk overhead terbatas, API tetap menghitung byte aktual <=150.000.000. Capability opaque/short JWT dengan nonce, expiry dan asset/user binding, sekali digunakan, bukan kredensial Supabase admin. Simpan sebagai UUID random di /data/staging, jangan memakai nama file dari client sebagai path. Tolak Content-Length terlalu besar, batasi streaming tanpa header, timeout upload awal 10 menit, hapus file parsial jika terputus. FastAPI memvalidasi magic bytes, format/stream container, ffprobe timeout, duration <=600 detik, audio stream ada, codec dapat decode. Tolak corrupt, unsupported dan tidak ada ucapan saat STT memutuskan no-speech. MP4 container valid tidak menjamin video dapat diputar seluruh browser, maka simpan sumber asli dan normalisasi playback hanya jika diperlukan (contoh H.264/AAC untuk MP4), tanpa mengganti isi. FFmpeg limit thread, duration, size output dan time limit. Jangan mengeksekusi argumen shell tidak dipercaya, nonaktifkan akses URL/protokol jaringan pada decode.

Temp file di-rename atomik ke private volume source/{owner_uuid}/{asset_uuid}. Setelah commit source, enqueue di DB. Jika proses crash di antara file dan DB, reconciler memeriksa orphan berdasarkan upload reservation expired, tidak membuat asset siap palsu. Preview video memakai Range request yang terotorisasi, Content-Type benar, no public caching dan no sniff. Untuk audio MP3/WAV tampilkan avatar/subtitle saja. Jika MIME atau codec gagal, beri error yang dapat ditindaklanjuti. Ukuran source asli disimpan, turunan dan checkpoint dihitung dalam kapasitas global. Cache statis hanya avatar/library publik yang berizin, bukan video private.

### 12.2 Queue dan state

Gunakan PostgreSQL-backed queue. Job klaim dengan RPC/transaksi SELECT ... FOR UPDATE SKIP LOCKED, cek satu global runner dan tidak ada running/paused job lain untuk owner, kemudian set running, attempt++, lease 60 detik dan heartbeat 15 detik (target awal). Job polling 2-5 detik saat idle, exponential delay saat DB gagal. Satu unit inference global, FIFO Studio selama tidak ada Live. Pada Live aktif, job Studio baru queued. Job running menyelesaikan chunk terbatas, tulis checkpoint atomik dan pindah paused, lalu resume setelah Live ended. Deadline/lease expired dipulihkan menjadi queued maksimum 2 percobaan otomatis untuk error transient. Error invalid/no-speech tidak auto retry. Retry manual membuat job id baru dengan source sama, idempotency_key per aksi, tidak menggandakan file. Job yang terhapus/cancelled tidak boleh commit manifest.

| Status internal | Status UI | Tindakan |
| --- | --- | --- |
| uploading | Mengunggah | Tampilkan byte aktual, gagal jika putus. |
| queued / paused | Menunggu | Jelaskan antrean atau prioritas Live. |
| running | Sedang diproses | Tahap validasi/ekstraksi/STT/translasi, persen hanya bila terukur. |
| ready | Siap diputar | Akses manifest siap atomik. |
| failed | Gagal | Error code manusiawi dan retry bila layak. |
| cancelled / deleting | Menghapus | Blok akses, cleanup idempoten. |

Checkpoint memuat asset_id, job_id, source checksum, model version, last_committed_chunk, partial transcript/timeline private dan engine/library version. Worker memeriksa lease owner dan current attempt sebelum commit. Hasil akhir ditulis tmp -> fsync/rename, checksum, lalu commit result dan pointer DB dalam satu transaksi. Jika gagal, manifest lama bila ada tetap utuh. Jangan menampilkan progress 100% sampai commit. Capture stage, durasi dan reason tanpa menulis isi transkrip pada log operasional.

### 12.3 Manifest playback, koleksi dan retensi

```json
{
  "schema_version": 1,
  "asset_id": "uuid",
  "result_version": 1,
  "engine_version": "rs-engine-1",
  "library_version": "rs-lib-1",
  "duration_ms": 60000,
  "segments": [
    {
      "segment_id": "uuid",
      "start_ms": 1000,
      "end_ms": 4000,
      "text_id": "Mari belajar",
      "mode": "text_only",
      "cues": []
    }
  ]
}
```

Cue supported berisi clip_id, t_start_ms, t_end_ms, transition_ms dan optional expression preset. Contoh text_only menunjukkan fallback sah. Manifest menempatkan cue/segment pada rentang 0..duration, start<=end, nomor urut unik, non-overlap sesuai aturan. Subtitle dihasilkan dari teks STT, bukan gloss. Tampilan koleksi: cari judul/topik, sort updated_at desc, cursor/page size 20, show title, format, duration, timestamp, status. PATCH metadata tidak menjalankan AI lagi. Delete menghentikan lease, menolak stream berikutnya dan membersihkan source, playback, checkpoint, manifest, result row. Akses langsung setelah delete harus 404/403, kontrol Range termasuk pemeriksaan setiap request. Bersihkan staging dan temp setelah gagal/segera secara aman. Operasional manual P0 memeriksa stale file dan reserve per hari. Cleanup terjadwal dan personal quota 500 MB adalah P1.

## 13. Smart Repeat Request

### 13.1 State dan data transient

Minta Ulang adalah fitur P0 yang memberi konteks ucapan terakhir tanpa membutuhkan mikrofon. Tidak menjeda meeting, bukan AI penjelas dan bukan replay otomatis. Client mengirim request_id idempoten dari aksi pengguna dan optional last_seen_segment_id, server memverifikasi membership lalu bot mengambil segmen final relevan terakhir dari memory, bukan menerima caption buatan client. Jika teks belum tersedia atau tidak relevan dengan epoch, request generic tanpa teks. Konteks berisi segment_id nullable, speaker_id/display_name, spoken_at dan caption ringkas maksimal 240 karakter. Identitas peminta dari autentikasi. TTL sampai akhir room, ring buffer finalized segment 2 entri maksimal dan stale context misalnya >30 detik menjadi generic. Tidak menyimpan dalam riwayat Studio atau meeting.

Gambar 9. Sequence Minta Ulang.

```mermaid
sequenceDiagram
  participant P as Peserta
  participant W as Web API
  participant B as Room bot
  participant H as Host
  P->>W: POST repeat request_id
  W->>B: auth + context lookup
  B->>B: dedup by user dan segment
  B-->>H: repeat.created
  B-->>P: repeat.ack
  H->>W: Tanggapi
  W->>B: verify host, mark acknowledged
  B-->>P: repeat.updated
  H->>H: jelaskan ulang dengan suara/chat
  H->>W: Selesai
  W->>B: mark closed
  B-->>P: status Ditanggapi/selesai
```

State pending -> acknowledged -> closed. UI peserta menampilkan Permintaan dikirim, Ditanggapi ketika host menanggapi, dan selesai ketika host menutup. Host menerima panel FIFO dan timestamp, boleh menanggapi satu atau lebih tanpa memblokir audio. Dedup key (room_id,requester_id,segment_id atau generic bucket 30 detik), idempotency request_id dan cooldown awal 5 detik. Pending request yang sama dikembalikan alih-alih dibuat ulang. P0 snapshot reconnect menyertakan request milik peserta dan list pending untuk host, tidak dikirim ke seluruh room jika tidak diperlukan. Jika room worker restart, status transient mungkin hilang. Tampilkan bahwa request sebelumnya tidak diketahui dan dapat dikirim ulang, bukan menjamin telah ditanggapi.

## 14. Komunikasi dua arah dan fitur P1

### 14.1 BISINDO-to-Text (P1 utama)

Bukan kebalikan otomatis dari text-to-animation. P1 kamera adalah pengenalan 10 kelas isolated yang sah dan tervalidasi, bukan hybrid library P0. Pisahkan kelas statis (pose/frame + landmark, beberapa frame untuk kestabilan) dan dinamis (landmark sequence 1-3 detik). Routing kelas berdasarkan hasil klasifikasi/gerak terukur; jika ragu reject. Uji multi-signer split independen, macro F1 ≥0,75 dan recall tiap kelas ≥0,6 sebagai target internal usulan, bukan hasil. Preview/edit/konfirmasi sebelum chat. Tidak mengirim label otomatis. Freeze sampai P0 lulus dan PM eksplisit menyetujui satu P1 sebelum 8 Jan; jika tidak, chat manual.

Gambar 10. Alur pengenalan isyarat terbatas.

```mermaid
flowchart TD
  C["Pengguna pilih Isyarat ke Teks"] --> P["Izin kamera dan capture sukarela"]
  P --> M["Frame stabil / landmark sequence"]
  M --> K["Classifier 10 kelas + reject"]
  K -->|"Meragukan"| F["Informasi gagal + chat manual"]
  K -->|"Kandidat"| T["Preview teks yang dapat diedit"]
  T -->|"Konfirmasi kirim"| H["Chat Live atas nama pengguna"]
  T -->|"Batal"| E["Buang capture dan prediksi"]
```

Usulan implementasi: MediaPipe di browser hanya setelah trigger, kirim sequence landmark sementara (atau inferensi lokal TFLite/ONNX jika lolos kompatibilitas) ke endpoint internal melalui web auth. Capture 1-3 detik target, tidak merekam kontinu dan tidak menyimpan frame. Server mengembalikan kandidat dan uncertain, bukan mempublikasikan. User edit, batalkan atau konfirmasi Kirim melalui chat biasa. Jika camera tidak diizinkan, WebGL/CPU overload atau model tidak layak, chat manual tetap tersedia. P2 menambah continuous recognition/grammar dan speech hanya setelah teks dikonfirmasi, bukan target kompetisi.

### 14.2 Koreksi subtitle

Owner mengirim segment_id, result_version, revised_text dan idempotency key. Backend cek version/owner, optimistic concurrency, 409 bila stale. Re-run teks -> gloss -> cue hanya untuk segmen yang dikoreksi, dan segmen tetangga bila alasan konteks tercatat. Tidak memanggil STT lagi. Buat result manifest versi baru, pertahankan interval dan bagian lain, validasi timing. Commit atomik pointer, UI status pembaruan. Jika proses gagal, result lama masih dapat diputar dan indikator gagal. Test jumlah panggilan STT tidak berubah.

### 14.3 Perekaman Live dan ekspor lokal

Rekam P1 host-only, persetujuan eksplisit peserta sebelum capture dan indikator terlihat. Capture tayangan/slides yang diizinkan dan audio track consent melalui browser MediaRecorder/canvas/audio mixer, bukan galeri semua peserta. Batas 600 detik dan 150 MB, peringatan saat mendekati limit, stop otomatis rekaman, meeting tetap aktif. MediaRecorder dapat menghasilkan WebM. PRD hanya menerima MP4/MP3/WAV. Lakukan uji dukungan MIME MP4 melalui isTypeSupported atau konversi lokal yang benar ke MP4 bila resource memungkinkan. Jangan rename WebM menjadi MP4. Jika tidak lolos, sembunyikan fungsi rekam. Tawarkan preview lokal dan pengiriman ke Studio yang sudah ada, pemulihan lokal jika upload gagal.

Ekspor P1 membentuk video yang memuat sumber, avatar dan subtitle via canvas capture + sinkronisasi audio dan encoder browser (WebCodecs + muxer yang kompatibel jika tersedia). Gate berdasarkan codec, audio sync, ukuran, RAM dan browser. Ekspor MP4 yang benar-benar dapat diputar, tidak memindahkan beban ke server. Tidak menyimpan file gabungan permanen di VPS. Source audio dapat memakai canvas avatar/subtitle. Jika perangkat tidak mampu, Studio player tetap berfungsi, export tidak ditampilkan. Gunakan file milik pengguna atau izin unduh P1.

### 14.4 Berbagi, admin dan notifikasi

Share P1 berbasis user UUID yang diberi izin. Link bukan bearer permission. Owner grant/revoke, can_download flag, viewer read-only, cek setiap media Range dan manifest. Pencabutan tidak menarik salinan yang telah diunduh. P1 quota 500 MB per akun menghitung ukuran source+derived yang diputuskan dan dijelaskan di UI, update atomik saat upload/delete. Admin P1 read metadata operasional dan status, audit aksi tanpa konten. Cleanup terjadwal untuk orphan/expired staging dan job lease, tidak menghapus materi aktif. Notifikasi in-app tambahan setelah fitur inti. Recovery password P1 melalui verified email/SMTP yang sah, token sekali pakai dan tidak bocor di log.

## 15. API Specification dan Event Contract

### 15.1 Ketentuan umum

Base URL /api/v1 same-origin HTTPS. JSON UTF-8 kecuali unggah/stream media. Session cookie Supabase tervalidasi server, request mutation periksa Origin/CSRF terutama cookie auth, server tidak mempercayai field user_id dari browser. Time/duration integer millisecond, timestamp ISO UTC, ID UUID, code room uppercase. OpenAPI FastAPI internal + schema TypeScript/Zod yang disinkronkan dari packages/contracts. Response envelope {data, request_id}. Error {error:{code,message,retryable},request_id}. Idempotency-Key untuk create/start/join reservation/upload init/retry/repeat/correction. Jika payload berbeda untuk key sama, 409. Pagination cursor opaque. Error status: 400 invalid input, 401 unauthenticated, 403 forbidden, 404 absent/privat disamarkan, 409 conflict/full/state, 413 too large, 415 media unsupported, 422 duration/no speech, 429 rate limit, 503 unavailable/capacity. Tidak mengirim stack trace ke UI.

### 15.2 Endpoint publik P0

| Method dan path | Request utama | Response / pengamanan |
| --- | --- | --- |
| POST /auth/signup | name,email,password | 201 session atau status. Validasi dan rate limit. |
| POST /auth/login | email,password | 200 session cookie. Error generik. |
| POST /auth/logout | - | 204. revoke sesuai SDK dan clear cookie. |
| GET /me | - | 200 profil sendiri dan preferensi. |
| PATCH /me | name,preferences | 200 updated, allowlist fields. |
| POST /me/photo | image upload | 200 path foto. MIME, 2 MB target, owner. |
| GET /meetings | upcoming/history, cursor | 200 list authorized. per user. |
| POST /meetings | title,scheduled_at?, planned_minutes?, description?, context_id? | 201 id/code/join URL. |
| GET /meetings/code/{code} | - | 200 minimal title/status, auth dan rate limit. |
| PATCH /meetings/{id} | schedule/title/desc/context_id (scheduled only) | 200 host, scheduled only. |
| POST /meetings/{id}/cancel | - | 200 host scheduled only. |
| POST /meetings/{id}/start | - | 200 active, host + capacity lock. |
| POST /meetings/{id}/join | device metadata optional | 200 token,url,room_id,role, expiry. atomic reservation. |
| POST /meetings/{id}/leave | - | 204 metadata only. |
| POST /meetings/{id}/end | - | 200 host, idempotent. |
| POST /meetings/{id}/eject | target_user_id | 204 host only. remove + block join. |
| DELETE /meetings/{id}/history | - | 204 hide own history, not room. |
| GET /meetings/{id}/snapshot | - | 200 context_id, roster, speaker/status, epoch, own/host repeat state. |
| POST /meetings/{id}/hand | raised bool | 200 state. active member. |
| POST /meetings/{id}/repeat | request_id,last_seen_segment_id? | 201/200 ack, server context. |
| POST /meetings/{id}/repeat/{rid}/ack | - | 200 host only. |
| POST /meetings/{id}/repeat/{rid}/close | - | 200 host only, idempotent. |
| POST /studio/uploads | title,topic?,desc?,context_id?,bytes,format | 201 upload capability, asset_id, limit. |
| PUT /uploads/{asset_id} | application/octet-stream. upload capability | 202 after validation/enqueue. streaming limit. |
| GET /studio/assets | search, status, cursor | 200 scoped list. |
| GET /studio/assets/{id} | - | 200 metadata and stage owner. |
| PATCH /studio/assets/{id} | title,topic,description | 200 owner-only. |
| POST /studio/assets/{id}/retry | request key | 202 job id. source exists, no duplicate. |
| GET /studio/assets/{id}/manifest | version optional | 200 owner/authorized viewer and committed version. |
| GET /studio/assets/{id}/media | Range optional | 200/206 authenticated. 416 invalid Range. |
| DELETE /studio/assets/{id} | - | 202 deleting. opaque result, idempotent. |

Path /uploads/{asset_id} uses Caddy upload route, API /api/v1 prefix applied. Internal bot control e.g. POST /internal/rooms/{id}/start, stop, snapshot, repeat, hand. /internal/health. authenticated service-to-service only. LiveKit webhook /api/v1/webhooks/livekit accepts signed provider requests, idempotent. P1: PATCH /studio/assets/{id}/segments/{sid}, POST/DELETE /studio/assets/{id}/shares/{viewer_id}, POST /meetings/{id}/recognize, POST /auth/recover, only register routes where feature enabled. No admin endpoint exposed until implemented.

### 15.3 Contoh API

```json
{
  "data": {
    "meeting_id": "uuid",
    "status": "active",
    "livekit_url": "wss://provider.example",
    "token": "<short-lived-room-token>",
    "identity": "user-uuid",
    "role": "participant",
    "expires_in_s": 120
  },
  "request_id": "req-uuid"
}
```

```json
{
  "error": {
    "code": "ROOM_FULL",
    "message": "Pertemuan sudah penuh.",
    "retryable": true
  },
  "request_id": "req-uuid"
}
```

### 15.4 Event contract Live (schema v1)

LiveKit reliable data packets untuk final caption, cue, repeat dan kontrol. Browser memverifikasi publisher identity sesuai server snapshot dan topik. data chat ditandai sebagai chat dari publisher sebenarnya, tidak dapat menjadi system event. Seq monoton per room_epoch dan event_id dedup. Epoch berubah ketika worker restart. speaker_epoch berubah ketika speaker berganti. Heartbeat status lossy boleh digunakan, tetapi state penting wajib reliable dan snapshot pada reconnect. Payload max 12 KiB internal agar di bawah rekomendasi 16 KiB. [R04] Jam server ISO UTC + t_rel_ms monotonic untuk ordering, jangan mempercayai clock client sebagai kebenaran.

| Topic | Publisher | Data minimal dan consumer |
| --- | --- | --- |
| rs.status | Bot/server | status, speaker_id, epoch, reason. semua peserta. |
| rs.caption.final | Bot | segment_id, seq, text_id, spoken_end_at, speaker_id, speaker_epoch, mode. semua. |
| rs.animation.plan | Bot | segment_id, library_version, rig_version, expires_at, cues. semua. |
| rs.hand.updated | Bot | member_id, raised, updated_at. semua/host. |
| rs.repeat.created | Bot | request_id, requester_id, context atau null. host saja. |
| rs.repeat.ack/updated | Bot | request_id, state, timestamp. peminta dan host. |
| rs.chat.message | Member via SDK | id, text <=500, sent_at. author dari publisher identity. |
| rs.room.ended | Server/bot | reason/status. semua, client keluar. |

```json
{
  "schema_version": 1,
  "event_id": "evt-uuid",
  "room_id": "room-uuid",
  "room_epoch": 2,
  "speaker_epoch": 7,
  "seq": 42,
  "topic": "rs.animation.plan",
  "sent_at": "2027-01-03T02:00:00Z",
  "data": {
    "segment_id": "seg-uuid",
    "library_version": "rs-lib-1",
    "rig_version": "rs-humanoid-v1",
    "starts_at": "2027-01-03T02:00:01Z",
    "expires_at": "2027-01-03T02:00:08Z",
    "cues": [
      {"clip_id": "approved_clip_id", "at_ms": 0,
       "duration_ms": 1300, "transition_ms": 100}
    ]
  }
}
```

Contoh hanya kontrak, clip_id harus berasal dari manifest approved. Client tidak menjalankan event yang unknown version, malformed, salah room atau kadaluarsa. Subtitle/animation digabung berdasarkan segment_id. On missing cue/status, render neutral dan informasi, tidak menerka animasi. API error registry bersama: AUTH_REQUIRED, ROOM_NOT_ACTIVE, ROOM_FULL, ROOM_EJECTED, TRANSLATION_UNAVAILABLE, STORAGE_CAPACITY, UPLOAD_TOO_LARGE, UNSUPPORTED_MEDIA, DURATION_LIMIT, NO_SPEECH, JOB_BUSY, STALE_VERSION, QUOTA_NEAR_LIMIT, PROVIDER_UNAVAILABLE, RESOURCE_NOT_FOUND.

## 16. Frontend Architecture dan aksesibilitas

### 16.1 Routing dan modul

| Route | Komponen / integrasi |
| --- | --- |
| / | Landing, bantuan dan penjelasan cakupan. |
| /login, /register | Form auth, returnTo, validation. |
| /dashboard | CTA Live/Studio, schedule/history terbaru, job status. |
| /live, /live/new, /live/schedule | Code, jadwal, create/edit/cancel host. |
| /join/[code] | Decode invitation, auth dan prejoin. |
| /live/[id] | LiveKitRoom, participant tiles, presentation, caption panel, avatar, chat, hand, repeat, controls. |
| /studio | Private collection, filter/search, retry/delete. |
| /studio/new | File/title/topic/desc, size, upload progress. |
| /studio/[id] | Status, preview/player, avatar, timeline dan P1 controls. |
| /settings | Profil dan preferensi, bantuan akun. |

App Router memisahkan server components untuk shell/initial data dan client components untuk interaksi, media, WebGL. Dynamic import avatar tanpa SSR, jangan load model pada landing. State server data dengan fetch/query cache yang invalidated setelah mutation, UI state lokal (Zustand optional jika kompleks, jangan buat dua sumber kebenaran), LiveKit SDK hooks untuk media. Player state bergantung currentTime HTMLMediaElement, bukan timer terpisah. Kontrak dari packages/contracts. Jangan expose secret NEXT_PUBLIC selain publishable URL/key yang memang aman. Cache avatar/library dengan fingerprint dan manifest versi. UI mockup PRD §8 menjadi acuan, TDD tidak mendesain ulang fitur.

### 16.2 Aksesibilitas dan UI error

Laptop: main speaker/screen share dan avatar berdampingan, caption dengan nama pembicara, kontrol chat/repeat. HP: susun vertikal atau switch view yang mempertahankan subtitle dan akses avatar, jangan memotong tangan ketika zoom. Button label jelas, focus visible, tab order mengikuti interaksi, target sentuh memadai, status teks dan warna/ikon redundan. Gunakan aria-live polite untuk status dan repeat, hindari membacakan setiap caption cepat kepada screen reader tanpa kontrol. Kontras teks dan background target WCAG 2.2 AA untuk komponen relevan, verifikasi dengan tool dan pengguna. Pengaturan pribadi default on, simpan setelah debounce. Subtitle tidak harus selalu on jika pengguna memilih off, status fallback tetap dapat terlihat. Jika jaringan/WebGL gagal, tawarkan reconnect atau teks. Tidak tampilkan badge yang mengatakan sistem telah tervalidasi jika belum, dan tidak tampilkan tombol fitur yang belum berfungsi. Batas cakupan dan ketidaktersediaan padanan tetap disampaikan dengan jujur.

## 17. Keamanan, privasi dan hak penggunaan

### 17.1 Threat model ringkas

| Ancaman | Kontrol utama |
| --- | --- |
| IDOR file, room, share | Auth server per request, RLS owner, share check, Range authorization, UUID bukan izin. |
| Token room bocor / peserta mengganggu | Token scoped pendek, reservation, server role checks, rate limit, eject/reconnect guard, revoke access di backend. |
| Upload malware/path traversal/DoS | Batas byte/durasi, magic bytes+ffprobe, UUID paths, FFmpeg subprocess restricted, no shell, timeout, disk reserve, satu job. |
| XSS/CSRF lewat caption/chat | Render sebagai plain text, escaping, CSP, Origin check, SameSite, tidak eval output, no untrusted HTML. |
| Service credentials bocor | .env private, secrets repo/server, akses minimum, rotate, no private key API/public logs. |
| Manipulasi event system | Identity publisher validation, authoritative backend action, seq/epoch/dedupe, schema validation, server timestamp. |
| Data pribadi peserta | Data minimization, audio transient, no recording default, no uploads for training, log redaction, explicit consent P1. |
| Dependency/aset ilegal | Pin lockfiles, audit dependency/license inventory, source attribution, no unauthorized mirrors/dataset redistribution. |
| Backup dan storage corruption | Backup metadata/db dan authorized sample, verify restore, permission 0700 volume, health & disk alert. |

Gunakan HTTPS otomatis Caddy, HSTS setelah DNS/TLS terverifikasi, secure headers, no-index untuk material pribadi tetapi bukan pengganti otorisasi. Rate limit awal auth 10 attempts/5 menit per IP+account key, resolve kode 20/min/user, upload init 3/min/user, mutation 30/min/user. Sesuaikan dengan kondisi jaringan bersama dan jangan menyimpan IP mentah lebih lama dari kebutuhan keamanan. Service API private Docker network, worker non-root, limit CPU/memory/ulimit, mount read-only root bila kompatibel, tmp storage khusus, secrets dari environment. DB migration melalui role khusus, jangan memberi service_role key di frontend. Logs hanya request_id, route, status, duration, resource IDs yang diperlukan, tanpa audio/teks/secret. Gunakan rotating log dan retention awal 7 hari.

### 17.2 Privasi dan hak penggunaan

Landing/kebijakan menjelaskan sumber audio Live diproses untuk transkripsi, LiveKit pihak ketiga sebagai transport, Supabase provider identitas dan data, durasi penyimpanan file Studio sampai dihapus. Tidak mengklaim end-to-end encryption yang mencegah bot melihat audio karena bot harus subscribe audio. WebRTC transport terenkripsi sesuai provider dan HTTPS untuk API. P1 capture consent eksplisit, bukan opt-out tersembunyi. Tidak gunakan suara/video atau isyarat user untuk training tanpa persetujuan baru. Untuk kompetisi validasi diutamakan pengguna dewasa. Jika anak terlibat persetujuan wali dan lembaga sesuai kebutuhan, minimalkan identitas. Jangan mempublikasikan rekaman privat. Dataset dan avatar memiliki inventory ATTRIBUTION.md, lisensi, URL, hash, izin modifikasi/redistribusi. Pisahkan file NC jika pemakaian belum jelas. Bukti validasi minimal tidak memuat wajah atau nama tanpa izin.

## 18. Deployment, biaya dan infrastruktur

### 18.1 Infrastruktur utama

VPS baru Depa terpisah dari Pulih. Screenshot pengguna menunjukkan 4 vCPU shared, RAM 8 GB, disk 40 GB, Rp66.000/bulan atau Rp92/jam, tanpa dedicated CPU dan auto backup. Public IP diperkirakan Rp25.000/bulan oleh pengguna, sehingga total nominal Rp91.000/bulan sebelum domain/pajak atau perubahan tarif. Depa menagih berdasarkan pemakaian dari saldo untuk instance, storage dan IP. [R17] Pastikan checkout dan aturan penagihan IP sebelum membeli. Tidak perlu memakai IP Pulih bersama. DNS A ke IP VPS (domain .my.id pilihan tim, nama belum dibeli), HTTPS. Kedua instance dapat berjalan bersamaan dengan IP masing-masing. Jangan mengubah Pulih untuk menghemat biaya RuangSetara.

| Komponen | Biaya rencana dan asumsi |
| --- | --- |
| VPS 4 vCPU / 8 GB / 40 GB | Rp66.000/bulan, Rp92/jam dari screenshot. 384 jam (16 hari penuh) sekitar Rp35.328. |
| Public IP | Rp25.000/bulan estimasi pengguna, jika pro-rata 16/30 bulan sekitar Rp13.333, jika ditagih penuh Rp25.000. Verifikasi panel. |
| Domain .my.id | Belum ada harga final/registrar, anggarkan dari sisa maksimal Rp100.000, cek masa aktif/pajak. |
| LiveKit Cloud Free | Rp0 selama dalam kuota hard cap. Tidak upgrade otomatis atau membuat akun pengganti. |
| Supabase Free | Rp0 dalam kuota. 500 MB database, 1 GB storage, file maks 50 MB dan kuota egress. [R15] |
| TLS, STT, NLP, software | Rp0 lisensi layanan utama, tetap ada biaya komputasi VPS. |
| Total indikatif 16 hari | Rp48.661 jika IP pro-rata, Rp60.328 jika IP penuh, belum domain dan pajak. Sebulan nominal Rp91.000 belum domain. |

Angka biaya bukan invoice. Perpanjang uptime sampai juri selesai menilai, bukan mematikan tepat tanggal submit, cek saldo dua instance karena saldo akun bisa dipakai Pulih juga. Jika domain dan VPS total melewati budget, gunakan domain yang memang tersedia dengan izin (subdomain resmi tim) atau hitung ulang ukuran/jam dengan target pengujian, jangan mengorbankan uptime tanpa koordinasi. Cadangkan saldo dan backup. Tidak mengaktifkan layanan billable tanpa persetujuan.

### 18.2 Topologi deployment

Gambar 11. Topologi production dan lingkungan offline.

```mermaid
flowchart TD
  U["Browser publik"] -->|"HTTPS 443"| C["VPS Depa: Caddy"]
  U -->|"WebRTC"| LK["LiveKit Cloud"]
  C --> W["web: Next.js 3000"]
  C -->|"upload scoped"| AI["ai-control: FastAPI 8000"]
  W -->|"private network"| AI
  AI --> P["inference child / worker"]
  AI --> D["Volume media privat"]
  W --> DB["Supabase Auth + Postgres"]
  AI --> DB
  AI --> LK
  G["GitHub CI + image/artifact"] -->|"deploy SSH"| C
  L["Laptop dev + GPU"] -->|"library approved version"| G
```

Caddy public 80/443. Web 3000 dan FastAPI 8000 hanya expose internal Docker network, kecuali upload scope route melalui reverse_proxy. Mount persistent /data/media, /data/staging, /data/jobs, Caddy certificates. Gunakan network service names web/ai, healthchecks, restart policy, image tags commit SHA, no root, resource ceilings. Estimasi RAM: OS+Caddy 0,7-1 GB, Next 0,5-1 GB, FastAPI/control/bot 0,5-1 GB, model base/small CPU 1,5-3 GB tergantung versi, worker/FFmpeg 0,5-1 GB, sisa headroom. Ini perkiraan untuk pengujian, bukan hasil pengukuran. Batas awal memory AI 4,5 GB, web 1,5 GB dan sisa OS. Inference max 2-3 CPU threads dan pause Studio. Uji CPU steal shared vCPU pada jam berbeda. Storage 40 GB: sistem/image/log/model ~12-16 GB, media budget 15 GB, temp dan headroom sisanya. Jangan mengasumsikan 40 GB seluruhnya untuk upload. Admission memeriksa fs free >8 GB setelah reservasi worst-case source+playback+temp (misalnya 3x ukuran sumber + 100 MB), global data limit 15 GB, dan stale reserve reconciled. Jika tidak cukup 503 sebelum upload. Limit dapat diperbarui jika berdasarkan pengukuran.

### 18.3 Environment dan deployment runbook

| Environment | Tujuan |
| --- | --- |
| Local dev | Docker Compose web+AI, local Supabase CLI atau project dev jika tersedia, LiveKit local/dev project. Clips fixture jelas bukan hasil akhir. |
| Integration (develop) | Uji schema/API/fixture dan smoke deployment. Gunakan DB dev terpisah atau local, jangan memakai data production di CI. |
| Production (main) | VPS baru, project Supabase production, LiveKit Cloud project dengan quota real, domain publik. |

Environment variables minimal: APP_URL, SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, SUPABASE_SECRET_KEY (server-only), DATABASE_URL/role terbatas, LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET, INTERNAL_API_TOKEN/HMAC key, UPLOAD_SIGNING_KEY, MEDIA_ROOT, MAX_UPLOAD_BYTES, MAX_DURATION_MS, MAX_ACTIVE_ROOMS, STUDIO_MAX_RUNNING, MEDIA_BUDGET_BYTES, MIN_FREE_BYTES, STT_MODEL, STT_CPU_THREADS, LIBRARY_VERSION, RIG_VERSION. Jangan commit nilai. .env.example hanya nama dan contoh non-rahasia. Feature flags BISINDO_RECOGNITION, STUDIO_CORRECTION, RECORDING, SHARE, EXPORT, RESET_PASSWORD, ADMIN, QUOTA default false.

Langkah deployment:

1. Provision VPS Ubuntu dengan SSH key, user non-root sudo, disable password root login, update security packages. Verifikasi biaya dan saldo, DNS A domain milik tim, firewall 22 terbatas admin jika memungkinkan, 80/443 publik.
2. Buat Supabase project, region terdekat yang tersedia, jalankan migrations dengan backup, test RLS, seed akun juri dan data aman. Periksa limit pause 1 minggu pada Free, pastikan aktivitas dan kesiapan sebelum demo. [R15]
3. Buat LiveKit Cloud project pada satu akun sah, simpan secrets, webhook signature dan routing. Monitor kuota, uji room 2 user lalu 10. Siapkan provider config alternatif.
4. Build web dan AI image dengan lock/digest, pre-download model yang dipilih ke volume model, verifikasi checksum/library manifest dan lisensi. Copy .env securely, siapkan volumes permission, docker compose config lalu up -d.
5. Jalankan migrate sebelum release atau gunakan backward-compatible expand/contract. Caddy valid domain otomatis mengelola TLS bila DNS/port benar. [R18] Curl /healthz (liveness) dan /readyz (DB, model, manifest, capacity metadata, tanpa secret).
6. Smoke test akun juri, join link, Live new speech+repeat, upload/Studio/seek/delete, responsif, permission. Deploy release tag v1.0.0 dan catat SHA, library version, migration, waktu dan hasil smoke.
7. Rollback: stop admission, tunggu/akhiri room secara terkoordinasi, kembali image+manifest compatible sebelumnya. Jangan menurunkan DB schema destruktif dengan data pengguna. Backup schema/metadata dan snapshot yang aman sebelum migration. Jika restore diperlukan, jalankan pada environment terpisah dahulu. Backup media yang diizinkan ke lokasi terenkripsi lokal secara manual P0, bukan membagikan ke repo. Tidak ada jaminan pemulihan media jika disk hilang tanpa backup.

### 18.4 Fallback self-hosted LiveKit

Deploy via Compose profile terpisah, bukan saat Live aktif. Gunakan konfigurasi VM resmi dan validated LiveKit release, endpoint rtc.{domain}, DNS ke VPS, token key/secret baru, public IP advertised benar. Port 7880 API internal di belakang TLS, ICE TCP 7881, UDP mux 7882 atau port range UDP 50000-60000 sesuai config, TURN sesuai konfigurasi resmi. [R19] Jangan buka semua port tanpa kebutuhan. TURN/TLS dan HTTPS sama-sama bisa memerlukan 443, gunakan setup multiplexer/TLS routing resmi yang kompatibel atau konfigurasi port yang telah diuji. Jangan memaksa dua listener mengikat port yang sama. Uji konektivitas jaringan membatasi UDP dan mobile. Bandwidth serta CPU VPS dibebankan pada SFU dan STT, maka uji 10 peserta lengkap sebelum menganggap fallback siap. Jika tidak lolos, fallback tidak dipublikasikan sebagai solusi tak terbatas. Provider switch maintenance procedure: freeze create/start, close session, set URL/secret, start bot dengan provider baru, smoke 2/10 peserta, reopen admission. Tidak memindah chat, token, repeat atau audio sesi lama.

## 19. Performa, kapasitas dan observability

### 19.1 Definisi latency dan SLO internal

Ukur dengan timestamp monotonic pada proses yang sama dan koreksi offset bila lintas perangkat. Untuk ucapan baru, t0 akhir potongan suara terdeteksi (dan anotasi audio referensi bila perlu), t1 VAD finalize, t2 STT selesai, t3 caption diterima browser, t4 plan diterima, t5 frame gerakan mulai tampak. Caption latency = t3-t0, visual latency = t5-t0, engine compute = t2-t1 + NLP compute, PRD juga meminta catat t5-t2 (sejak terucap/teks dikenali). Jangan memulai jam hanya setelah STT dan menyatakan real-time. Dengan 2-4 detik potongan, pengguna dapat merasakan jeda juga selama menunggu potongan selesai. Track p50/p95 dan sample count.

| Bagian | Target awal / tindakan |
| --- | --- |
| Media LiveKit | Ukur WebRTC RTT, jitter, packet loss, downstream per room dari stats SDK. Target RTT p95 <250ms sebagai sasaran lab, bukan jaminan lokasi. |
| VAD/segment | Silence finalize 0,5-0,8 detik, chunk max 5 detik. Benchmark. |
| STT + NLP | STT RTF <=0,5 ideal, NLP lookup target <=100ms p95, ukur CPU shared. |
| Caption / visual | p50 1-3 detik caption, 3-5 detik visual sejak akhir segmen. p95 target <=8 detik visual dan drop late. Catat actual. |
| Studio | Proses 10 menit tanpa crash, RTF target <=1,5 tanpa Live, queue time terpisah. |
| Rendering | 30 FPS target perangkat layak, drift <=250ms terhadap jadwal cue Studio. |
| Disk dan RAM | Disk reserve 8 GB, RSS/CPU per service, queue age, OOM dan CPU steal. |

### 19.2 Load management, monitoring dan runbook

Monitoring minimum P0: Docker stats, df -h, structured logs, healthchecks, job heartbeat, provider dashboard, manual audit Daily Ops. Tambahkan endpoint metrics internal jika sempat (counter req, 4xx/5xx, stage seconds, active room, queue age, failure count, dropped cues, free disk, STT latency). Tidak mengekspos data private pada metrik. Tidak perlu Prometheus/Grafana full stack P0. Alert internal: disk free <10 GB warn, <8 GB reject upload, CPU >85% berkepanjangan atau OOM => pause Studio/reduce video dan benchmark ulang, p95 >8 detik => drop late dan tune, dashboard LiveKit 60/75/90% => tindakan Bab 7.4. Supabase quota/storage/egress diperiksa setiap hari. Jika DB offline, tolak state mutation dan upload baru, jangan menunjukkan job sukses palsu. Meeting media yang sudah aktif dapat tetap berjalan selama transport tersedia, tetapi server control/translation diberi status bila terpengaruh. Jangan menampilkan status healthy pada subsystem yang gagal.

## 20. Testing dan Quality Assurance

### 20.1 Strategi test dan acceptance

Test unit Python (pytest) untuk normalization, dictionary/review status, fallback/sequence monotonic, VAD segmentation, lease/checkpoint. TypeScript unit Vitest atau setara untuk schemas, UI state, timing dan authorization guards. Integration menggunakan test project lokal/dev, RLS SQL tests/pgTAP jika tersedia, LiveKit room test, FFmpeg fixtures valid/invalid, migration. E2E Playwright untuk signup, deep link, create/join, P0 Studio, repeat dengan dua session. Fixture sintetis hanya untuk test kontrak dan kegagalan, tidak boleh diperlihatkan sebagai translation hasil nyata. Uji akhir melibatkan input baru, dua pembicara dan 10 peserta nyata/terkontrol dengan media, bukan 10 koneksi kosong. Catat perangkat, jaringan, versi, tanggal, expected/actual, pass/fail dan bukti.

| Test ID | Skenario dan kriteria penerimaan |
| --- | --- |
| T01 FR-01 | Register akun baru, login/logout, profil/preferensi persisten, deep link login kembali, email unverified tidak dipercaya untuk recovery. |
| T02 FR-03-04 | Host create langsung/jadwal, edit cancel sebelum start, kode salah, belum mulai, ended, nonhost tidak dapat start/end/eject. |
| T03 FR-04-05 | 10 manusia + bot aktif, peserta ke-11 ditolak atomik. Join dua browser bersamaan, host eject, replay token/reconnect, link lama gagal. |
| T04 FR-05 | Kamera/mic permission denial tetap join, screen share, roster, chat identity/XSS, hand raise, active speaker switching, host end semua keluar. |
| T05 FR-06 | >=10 ucapan baru dari >=2 pembicara, rekam t0..t5, status, no-speech/noise/overlap, tidak ada caption palsu. |
| T06 FR-06/11 | Approved phrase, negasi, konteks, panjang nama <=5 huruf, satu ejaan Live, istilah panjang, missing clip, epoch switch/late, netral dan teks. |
| T16 FR-13/14 | Empat context_id, alias/ambigu/negasi/version, raw subtitle, fixture bukan approved, baseline/refined QA, source license dan manifest, 10 target per paket vs actual approved, review manusia; input baru Live/Studio. |
| T07 FR-07 | Repeat dengan konteks final dan tanpa teks, duplicate, host ack/close, peserta melihat status, nonhost aksi ditolak, ucapan ulang diterjemahkan baru. |
| T08 FR-08 | MP4/MP3/WAV valid, bytes 150 MB tepat dan >150 MB, durasi 600s dan >600s, MIME palsu/corrupt/no audio/no speech, judul kosong. |
| T09 FR-08/10 | Upload disconnect, retry idempoten, restart worker/lease, satu job aktif/user, Live pause Studio, quota global, storage full dan delete. |
| T10 FR-09 | Play/pause/seek awal tengah akhir, avatar switch tanpa STT, audio-only, reload, range auth, cue bound dan drift. |
| T11 FR-10/12 | User A tidak akses file/manifest/segments B lewat direct URL/API, edit/delete owner only, delete sumber + hasil, private default. |
| T12 FR-11 | Uji avatar dari sisi wajah/jari/palm/expression, HP/laptop, WebGL failure, contrast, keyboard, zoom subtitle, tidak memotong tangan. |
| T13 NF-01-10 | 10 peserta dengan screen share, 30 menit rencana, ukur p50/p95/RTF/FPS/CPU/disk/kuota. reconnect mobile. deploy rollback. |
| T14 P1 (jika dirilis) | P1 sign 10 class signer independent, uncertainty, camera consent/cancel, preview/edit/confirm chat, no capture persistence. |
| T15 P1 (jika dirilis) | Segment correction tanpa STT, version conflict, recording consent, MP4 valid, sharing revoke, 500 MB quota dan cleanup/recovery sesuai fitur. |

### 20.2 Evaluasi bahasa dan validasi calon pengguna

Buat test set 10+ ucapan baru, sekurang-kurangnya dua speaker, kelas umum dan tiga topik (minimal 2 ucapan baru per topik), input ambigu, negasi dan rumus, contoh di luar cakupan. Untuk STT, manual reference transcript yang berizin lalu WER=(S+D+I)/N (substitution, deletion, insertion), CER untuk tokenisasi karakter. Dokumentasikan noise dan speaker, jangan menggunakan train clips sebagai pengujian unseen. Untuk terjemahan, reviewer BISINDO menilai unit: sesuai makna, sebagian sesuai, salah, tidak didukung. Catat N, jumlah approved, jumlah diuji, full/partial/text_only, intelligibility dan contoh gagal. Untuk cakupan, numerator gloss unik approved, denominator target 100 + abjad/angka dilaporkan terpisah. Sign recognition P1 gunakan test split by signer, macro F1 dan confusion. Validasi dengan minimal tiga calon pengguna sesuai guidebook, ideal 2 pengguna BISINDO dan 1 pengajar dewasa, optional peserta dengar. Catat kategori pengguna, pertanyaan, temuan dan perubahan. Mintakan persetujuan. Jangan menilai keterpahaman hanya oleh developer.

| Aspek validasi | Pertanyaan / aktivitas |
| --- | --- |
| Akses Live | Dapat bergabung, tahu siapa bicara, memahami status, memperbesar visual tanpa menutup materi? |
| Makna gerakan | Apakah bentuk tangan, urutan, orientasi dan ekspresi dapat dipahami? Bagian mana membingungkan? |
| Smart Repeat | Dapat meminta dan mengetahui tanggapan tanpa mikrofon? Konteks tepat? |
| Studio | Dapat upload dan putar ulang, cari bagian sulit, bedakan teks-only dan visual? |
| Hambatan | Jeda, perangkat, kualitas kamera, ukuran avatar dan bahasa yang tidak didukung. |

Tidak menyebut sistem replacement penuh juru bahasa isyarat. Dokumentasikan hasil aktual hanya setelah pengujian. Definisi done setiap fitur: source merged melalui review, test lulus, API/error states lengkap, aksesibilitas ditinjau, tidak melanggar scope, README/ADR diperbarui, demo dengan input baru.

## 21. Repository dan standar pengembangan

### 21.1 Struktur monorepo

```text
ruangsetara/
  apps/web/
    app/                  # routes & server handlers
    components/           # design system
    features/live/
    features/studio/
    features/auth/
    lib/server/           # auth, DB, room, service adapters
  services/ai/
    app/                  # FastAPI control endpoints
    live/                 # bot, VAD, events
    stt/                  # provider, model lifecycle
    translation/          # rules, resolver, sequencer
    studio/               # queue, checkpoints, media
    recognition/          # P1 isolated signs
    tests/
  packages/contracts/     # JSON Schema, TS generated types
  assets/
    catalog/              # coverage, registry, licenses
    avatars/              # approved assets only
    animations/           # clips + versioned manifest
  tools/motion/           # extraction, retarget, validation
  supabase/migrations/
  infrastructure/         # Dockerfiles, compose, Caddyfile
  docs/adr/
  docs/tests/
  docs/ATTRIBUTION.md
  .github/workflows/
  .env.example
  AGENTS.md
  README.md
```

Repo tidak menyimpan dataset mentah, user uploads, weights besar tanpa izin, secrets, build cache. Pin pnpm-lock.yaml, Python dependency lock (uv/pip-tools), container digests. Migrations numbered, schema change review Full-Stack. README berisi tujuan, stack, arsitektur, setup local, .env example, migration, run, test, demo account delivery mechanism, batas penggunaan, dataset/license dan deklarasi AI. Production credentials juri diserahkan melalui form resmi, bukan repo public. AGENTS.md mencatat ownership, commands, naming, kontrak dan larangan menambah scope/secret.

### 21.2 Branching, review dan CI/CD

Branch per fitur dari develop: feature/rs-XXX-nama-fitur, fix/rs-XXX-nama-bug, docs/rs-XXX. Issue dengan FR ID, acceptance test, owner role, dependensi. Pull request ke develop, minimal satu reviewer bukan author, review cross-role untuk kontrak. Rebase/merge konsisten dan kecil, jangan branch per orang yang menumpuk. Branch develop untuk integration dan main untuk production, PR release develop -> main setelah gate. Hotfix dari main, merge balik develop. Protected branch bila plan mendukung, atau disiplin review manual jika tidak. GitHub Actions lint/typecheck, unit tests, contract schema validation, migration dry-run, build web/AI image dan vulnerability scan ringan. Jangan menjalankan CI yang memerlukan secrets production pada PR tak dipercaya. Deploy main/tag dengan approval/manual trigger, health check, rollback. Juri mendapatkan repo sesuai guidebook dan riwayat commit yang asli.

## 22. Pembagian tanggung jawab dan tahapan

### 22.1 Ownership teknis tanpa nama

| Role | Tanggung jawab utama / deliverable |
| --- | --- |
| Project Manager, Backend, AI & 3D Engineer | Arah scope, ADR, audit dataset/rig, VAD/STT, NLP, source clips, animation registry, AI contract dan benchmark. Berikan fixture nyata awal, review cross-role. Tidak memiliki auth/room DB/deploy. |
| Full-Stack Engineer | Next server/API, Supabase/RLS, meeting lifecycle dan LiveKit control, upload/queue/storage, authorization, deployment, monitoring, repeat state. Integrasikan bot melalui kontrak. |
| Frontend Engineer | UI routes/prejoin/player, LiveKit SDK, avatar canvas dan animation runtime, subtitle/status/repeat, Studio sync, responsive. Bantu validasi loader/rig dan codec lokal. |
| UI/UX Designer & Documentation | Design system dan flow, kontak pengguna, coverage matrix administrative/review coordination, QA/acceptance, proposal, video, atribusi/deklarasi AI dan bahan presentasi. Tidak bertanggung jawab sendirian atas perbaikan kode. |

RACI sederhana: PM accountable scope/AI, Full-Stack accountable aplikasi/infrastruktur, Frontend accountable UX implementation/player, UI/UX accountable research dan design/docs. Seluruh role bertanggung jawab atas test komponen sendiri dan integration QA. Full-Stack membantu pengelolaan queue dan bot control sehingga PM tidak membuat dua backend lengkap. Frontend menangani animation runtime, PM fokus library/retarget, UI/UX membantu audit label/rights dan review logistics. Jangan menjadikan full-stack cadangan semua fitur. Nama PIC, jam kerja dan task ID masuk WBS setelah personel tetap.

### 22.2 Timeline dan stage gate

| Periode (WIB) | Pekerjaan dan gate |
| --- | --- |
| 25-27 Des | WBS historis tetap. Audit, PoC avatar, kontrak dan desain awal. Kunci tiga paket + hybrid P0. |
| 28-30 Des | PM: audit D1-D8, context registry, resolver, baseline/refinement, review pertama. FS: room/repeat/upload/queue/context. FE: status/avatar/player/context. UX: review, test dan kontak 3 pengguna. G2: room lintas akun, repeat, file baru diproses/fallback. |
| 31 Des-2 Jan | G3: integrasi input baru Live/Studio, satu approved clip, Minta Ulang, seek, fallback; freeze P1 jika belum lulus. |
| 3-5 Jan | QA 10 peserta, 10+ ucapan baru, 3 calon pengguna, 3 format, privasi, latency, hybrid dan coverage; RC, mulai video/demo dan proposal. Kandidat 5 Jan jika 6 Jan tenggat resmi. |
| 6-7 Jan | Fix blocking, regression, hosting/test perangkat eksternal. P1 frozen; hanya maksimal satu jika semua P0 lulus lebih awal dan PM setuju, tanpa mengganggu demo. |
| 8 Jan | MVP + video demo final target, paket proposal/repo/hosting/akun juri siap. Scope freeze. |
| 9 Jan | Batas mutlak MVP/demo; final smoke dan koreksi blocking saja. |
| 10 Jan | Submit jika resmi terkonfirmasi. Pastikan hosting tetap aktif. |

Daily standup, integration check dan triage blocking. Rilis jumlah approved nyata, tidak hardcode ucapan demo dan tidak membuat klaim 100 approved. WBS adalah sumber status/bukti, jadwal revisi tidak mengubah status yang telah dicatat.

## 23. Risiko teknis dan mitigasi

| Risiko / dampak | Pemicu dan mitigasi / owner role |
| --- | --- |
| Dataset tidak mencakup 100 dan tiga paket / tinggi | Audit 27 Des, daftar unique approved, sesuaikan istilah di dalam paket, jangan menghitung abjad dua kali. PM + UX. |
| Retarget jari/wajah tidak benar / tinggi | PoC 5-10 klip, rig standard, koreksi Blender, reviewer BISINDO, custom adapter jika KalidoKit gagal. PM + FE. |
| STT VPS 4 vCPU lambat / tinggi | Base vs small INT8 benchmark, VAD chunks, 1 room aktif, prioritize Live, pause Studio, ukuran aktual. PM + FS. |
| Kuota cloud / tinggi | Dashboard 60/75/90%, reserve sesi juri, self-host diuji, tidak ganti akun untuk circumvent. FS. |
| Penyimpanan penuh, worker crash / tinggi | 15 GB budget/8 GB reserve, lease/checkpoint, delete/staging cleanup, retry idempoten. FS. |
| Auth/SMTP free tidak mampu registrasi / tinggi | Unverified email sementara P0, rate limit, verified SMTP P1 jika dapat diuji, tester account. FS. |
| Ponsel lemah / sedang | Lazy load, model target, adaptive video, fallback subtitle, profiling perangkat. FE + UX. |
| P1 recognition salah / tinggi | Signer-independent split, reject threshold, preview/confirm, freeze jika tidak lulus. PM + FE. |
| Timeline overload / tinggi | Ownership tegas, parallel G1, freeze P1 Jan2, WBS granular, buffer 6-10 Jan. PM. |
| Hak penggunaan ambigu / tinggi | License/source registry, review ragam dan izin kompetisi, tidak rilis D2 bila status meragukan. PM + UX. |
| VPS/domain/budget / tinggi | Verify checkout, saldo bersama Pulih, domain resmi, uptime selama juri, backup/rollback. FS. |
| Validasi terlambat / tinggi | Reachout sejak hari satu, minimal 3 calon user, dokumen temuan nyata. UX. |

## 24. Kesiapan rilis dan kepatuhan ITC

### 24.1 Release gate checklist

- [ ] P0 Live dan Studio berjalan dengan masukan baru, satu library approved dan status/fallback tepat.
- [ ] Uji 10 peserta termasuk host, worker bot internal bukan peserta manusia, repeat konteks/generic/duplikat/tanggapi, reconnect, end.
- [ ] Studio tiga format, 150 MB / 600 detik, retry/delete, sync play/pause/seek, file pribadi.
- [ ] Cakupan approved, model/rig/library version, benchmark latency p50/p95 dan actual, data legal dan review pengguna.
- [ ] Tidak ada menu LMS, fitur belum siap disembunyikan, P1 hanya bila tes spesifik lulus.
- [ ] HTTPS/domain, uptime/saldo, kuota, RLS, secrets, backup, smoke akun baru dan akun juri dari jaringan eksternal.
- [ ] Minimum 3 calon pengguna, temuan nyata dan keputusan perbaikan, izin yang sesuai.
- [ ] Repo public atau dapat diakses juri, README lengkap, commit asli, declaration AI, attribution.
- [ ] Proposal PDF sesuai format guidebook (bukan template TDD), surat keaslian, video demo 3-5 menit, link semua dapat dibuka.
- [ ] Seluruh anggota dapat menjelaskan implementasi, keterbatasan dan alasan pilihan. Finalisasi sebelum 10 Januari 23.59 WIB.

### 24.2 Keterkaitan penilaian guidebook

Guidebook ITC 9.0 kategori mahasiswa meminta aplikasi interaktif dinamis full-stack dengan backend dan database (hal. 2), proposal dengan teknologi dan alasan, validasi minimal tiga calon pengguna, UI mockups, batas dan keberlanjutan (hal. 7), video demo 3-5 menit alur utama lengkap dan pengenalan tim/teknologi (hal. 8), orisinalitas, responsive, fungsi tanpa error, kebebasan framework/library (hal. 9), hosting dan GitHub yang dapat diakses, akun juri jika perlu login, serta deklarasi penggunaan AI sebagai bantuan yang dipahami dan dimodifikasi tim (hal. 10). Gunakan format proposal resmi yang terpisah dari TDD.

| Aspek penilaian resmi | Pembuktian yang perlu ditunjukkan |
| --- | --- |
| Proposal: fungsionalitas 30%, inovasi 20%, masalah dan target 15% (hal. 11) | Dua alur nyata, shared engine, makna/cakupan yang diuji, validasi dan batas jujur. |
| Demo: demonstrasi fitur 35%, UX 25% (hal. 12) | Ucapan baru Live, Minta Ulang dengan tanggapan, unggah file baru Studio dan hasil playback sinkron, status fallback. |
| Final: teknis/pemahaman implementasi 40%, UI/UX/fungsi 25%, dampak 20%, pitching 15% (hal. 13) | Jelaskan STT -> gloss -> animasi, rig, storage/kuota, keamanan, benchmark dan kontribusi tim. |

Penggunaan library, model pre-trained, dataset dan bantuan coding AI bukan alasan untuk menyalin project lain. Tim mengembangkan aturan bahasa, pipeline, integrasi, UX dan sistem kontrol sendiri, memeriksa dan memahami kode, dokumentasikan sumber serta modifikasi. Klarifikasi kepada panitia bila izin sumber atau penggunaan AI produk tidak jelas. Jangan mengklaim first/only atau akurasi yang belum diukur. Demo menampilkan satu alur lengkap dengan input baru dan Studio yang benar-benar berjalan, proses yang dipercepat dengan potongan dijelaskan jujur. TDD ini dokumen rancangan internal, tidak mengklaim hasil penilaian.

## Lampiran A. Matriks keterlacakan PRD

| PRD v2.3 | Requirement | Bagian TDD / pengujian |
| --- | --- | --- |
| 1.2-1.5, 4.3 | Dua layanan no LMS | 1-4, 24 / G1-G4 |
| 2.1-2.2 | FR-01, FR-02 | 5, 6, 15, 16 / T01 |
| 2.3.1-3, 2.3.9 | FR-03-05 | 5, 7, 15 / T02-T04 |
| 2.3.4-5, 2.5.2-3 | FR-06, NF-02 | 8-11, 19 / T05-T06 |
| 2.3.7 | FR-07 | 13, 15 / T07 |
| 2.4.1-3, 4.1 | FR-08, NF-03, NF-05, NF-06 | 5, 12, 18 / T08-T09 |
| 2.4.5-6 | FR-09, FR-10 | 11, 12, 15 / T10-T11 |
| 2.5.2a-2.5.2b | FR-13, FR-14 | 5, 9-11, 15, 20 / T16 |
| 2.5.1, 2.5.4 | FR-11 | 10-11, 16 / T12 |
| 2.6, 4.2 | FR-12 | 17-19 / T09, T11, T13 |
| 2.3.8, 2.3.10, 2.4.4, 2.4.6 | P1/P2 | 14, 15 / T14-T15 |
| 5.1-5.4 | Prioritas/penerimaan/ITC | 2, 19-20, 24 / G1-G4 |
| 6 dan 7 | Role dan jadwal | 21-23 / release gate |

## Lampiran B. Referensi teknis dan sumber data

Tanggal peninjauan awal batas layanan: 25 Desember 2026; revisi konteks/dataset: 27 Desember 2026. URL resmi di bawah perlu diperiksa lagi pada deployment karena harga, versi, layanan dan batas dapat berubah. File lokal PRD dan guidebook adalah sumber utama keputusan fitur. Referensi berikut mendukung kemampuan dan batas teknis, bukan bukti benchmark RuangSetara.

- [S1] Product Requirements Document RuangSetara, v2.3, 27 Desember 2026.
- [S2] Guidebook ITC 9.0, aturan kategori Mahasiswa, hal. tercetak 2, 5-13.
- [S3] Diskusi dan konfirmasi pengguna tanggal 25 Desember 2026, termasuk screenshot Depa, tenggat, stack, anggaran dan persetujuan awal; revisi 27 Desember mengunci ketiga paket dan jadwal 8/9 Januari.
- [R01] LiveKit, Quotas and limits: https://docs.livekit.io/deploy/admin/quotas-and-limits/
- [R02] LiveKit, Self-hosting overview: https://docs.livekit.io/transport/self-hosting/
- [R03] LiveKit, Processing raw media tracks: https://docs.livekit.io/transport/media/raw-tracks/
- [R04] LiveKit, Data packets: https://docs.livekit.io/transport/data/packets/
- [R05] LiveKit, Regions: https://docs.livekit.io/deploy/admin/regions/
- [R06] Next.js, Installation: https://nextjs.org/docs/app/getting-started/installation
- [R07] Next.js, Deploying to different platforms: https://nextjs.org/docs/app/guides/deploying-to-platforms
- [R08] SYSTRAN, Faster Whisper repository and benchmarks: https://github.com/SYSTRAN/faster-whisper
- [R09] Google AI Edge, MediaPipe: https://ai.google.dev/edge/mediapipe/solutions/guide
- [R10] Yeemachine, KalidoKit (deprecated): https://github.com/yeemachine/kalidokit
- [R11] VRM Consortium, VRM format: https://vrm-consortium.org/en/
- [R12] VRoid FAQ, Sample model licenses: https://vroid.pixiv.help/hc/en-us/articles/4402614652569
- [R13] Supabase, Row Level Security: https://supabase.com/docs/guides/database/postgres/row-level-security
- [R14] Supabase, Custom SMTP: https://supabase.com/docs/guides/auth/auth-smtp
- [R15] Supabase pricing and upload limits: https://supabase.com/pricing dan https://supabase.com/docs/guides/storage/uploads/file-limits
- [R16] FFmpeg, ffprobe Documentation: https://ffmpeg.org/ffprobe.html
- [R17] Depa, hourly VPS billing and API: https://depa.id/ dan https://api.depa.id/
- [R18] Caddy, Automatic HTTPS: https://caddyserver.com/docs/automatic-https
- [R19] LiveKit, ports/firewall and VM: https://docs.livekit.io/transport/self-hosting/ports-firewall/ dan https://docs.livekit.io/transport/self-hosting/vm/
- [R20] LiveKit, adaptive stream and subscription: https://docs.livekit.io/transport/media/subscribe/
- [R21] Groq, Rate limits (opsi cadangan, bukan dependency): https://console.groq.com/docs/rate-limits
- [R22] Cloudflare R2, Pricing (opsi bila disetujui, pay-as-you-go): https://developers.cloudflare.com/r2/pricing/
- [R23] LiveKit server, Apache 2.0: https://github.com/livekit/livekit
- [D1] Sugiharto, Tito (2026). BISINDO Video Dataset, V3. DOI 10.17632/f33k9w86wr.3. https://data.mendeley.com/datasets/f33k9w86wr/3
- [D2] Kindy, G. O., Leonali, G., Lucky, H. (2025). Word-Level BISINDO: A Novel Video Indonesian Sign Language Dataset and Baseline Methods. Procedia Computer Science 269, 249-258. DOI 10.1016/j.procs.2025.08.277. https://github.com/AceKinnn/WL-BISINDO
- [D3] Sutoyo, R., Ho, N., Luman, J., Ramadhana, M. (2026). Indonesian Sign Language (BISINDO) Dataset: Landmark Extraction for capturing Non-Manual Markers, V3. DOI 10.17632/yzhzkzbnmw.3. https://data.mendeley.com/datasets/yzhzkzbnmw/3
- [D4] Nur Hayati, L., dkk. (2025). A Multimodal BISINDO Corpus: Annotated Images and Videos for Indonesian Sign Language Hand Gesture Recognition. DOI 10.17632/235c78xbmk.1. https://data.mendeley.com/datasets/235c78xbmk/1
- [D5] Indra, Dolly (2026). Dataset of BISINDO. DOI 10.17632/m8y229yvrm.1. https://data.mendeley.com/datasets/m8y229yvrm/1
- [D6] Teman Isyarat dataset repository (watchlist, mock/sample pada saat tinjauan): https://github.com/temanisyarat/dataset


- [D7] Sanjaya dkk., BISINDO alphabet image dataset: https://data.mendeley.com/datasets/ywnjpbcz8m/1
- [D8] Wiryawan dkk., BISINDO image dataset: https://data.mendeley.com/datasets/xh6bmx73n6/1
- [R24] Pavlakos dkk., HaMeR, Recovering 3D Hands from Images: https://geopavlakos.github.io/hamer/ (riset rekonstruksi tangan dari citra; bukan evaluasi BISINDO).
- [R25] WFD/WASLI, pernyataan penggunaan avatar bahasa isyarat: https://wfdeaf.org/ (avatar alat bantu, penilaian komunitas Tuli penting).
- [R26] UNESCO, Global Education Monitoring Report 2020, Inclusion and education: https://www.unesco.org/gem-report/en/inclusion (inklusi, akses beragam dan dukungan pembelajaran).
- [R27] Gallaudet University, Deaf and Hard of Hearing Students: https://gallaudet.edu/ (contoh ekosistem pendidikan tinggi dan akses bahasa; bukan bukti efektivitas RuangSetara).

Referensi di atas menjadi dasar audit dan arah riset pengguna. Data publik yang dinyatakan tersedia belum otomatis diunduh, diperiksa seluruh label, disahkan atau diuji dalam produk. Untuk peluang pasar, lakukan pilot dengan pengguna BISINDO dan pengajar, ukur task completion, pemahaman, preferensi dan biaya, serta audit lisensi komersial tiap clip/model. Tidak menjanjikan terjemahan seluruh matematika, kimia, atau materi perguruan tinggi.

### Riset pendidikan yang mendukung keputusan produk

| Sumber | Temuan / implikasi desain | Batas generalisasi |
| --- | --- | --- |
| [E1] Leton (2022), How to Build Mathematical Abilities in Deaf Students? A Grounded Theory. https://doi.org/10.23960/jpp.v12.i2.202240 | 45 siswa Tuli dari empat SMP di Indonesia; aspek visual dan pemahaman merupakan bagian dari model belajar. RuangSetara menjaga diagram dan notasi matematika serta akses visual. | Tidak menguji avatar/NLP RuangSetara. |
| [E2] Choiriyan, Rahmawati, Agustyaningrum, Analysis of Interaction Patterns Among Deaf Students Through The Peer Tutor Method in Mathematics Learning. https://doi.org/10.31943/mathline.v11i1.1080 | Bahasan bangun datar dan interaksi peer tutor; materi visual, komunikasi dan klarifikasi penting. | Tidak mengukur efektivitas otomatisasi. |
| [E3] Communicating about science and engineering practices and the nature of science (2020), Journal of Research in Science Teaching. https://doi.org/10.1002/tea.21619 | Keterbatasan terminologi ASL bidang sains menegaskan kebutuhan glosarium kontekstual, penjelasan dan fallback. | ASL bukan BISINDO; tidak boleh memindahkan gerakan tanpa review. |
| [E4] American Chemical Society, Teaching Chemistry to Students with Disabilities, ed. 5. https://www.acs.org/content/dam/acsorg/about/governance/committees/cwd/teaching-chemistry-to-students-with-disabilities-5th-edition.pdf | Istilah sains bisa belum punya padanan; materi/definisi tertulis, caption dan chat membantu klarifikasi. Rumus harus tetap terbaca. | Panduan praktis, bukan pengujian sistem. |
| [E5] Aprilia & Nisa (2022), Communication Patterns of Deaf Students with Hearing Lecturer in the Classroom. https://journal.bakrie.ac.id/index.php/Journal_Communication_spectrum/article/view/2277 | Studi kualitatif di tiga perguruan tinggi Jawa Tengah mengenai variasi media komunikasi. Desain menyediakan subtitle, visual, chat dan repeat. | Studi lokal kualitatif; tidak menghitung pasar atau kebutuhan universal. |
| [E6] Dikti, Panduan layanan kelas daring untuk pengajaran dan mahasiswa Tuli/HOH/disabilitas rungu di perguruan tinggi (2020). https://dikti.kemdikbud.go.id/wp-content/uploads/2020/05/Panduan-Kuliah-Online-Disabilitas_200520.pdf | Kebutuhan akses berbeda: caption, JBI, juru tik dan lain-lain. Preferensi peserta, teks dan peran JBI harus dipertahankan. | Panduan, bukan bukti akurasi model. |

Hipotesis research gap RuangSetara: belum dibuktikan apakah resolver konteks terbatas dengan hybrid avatar library yang tervalidasi dan fallback yang transparan meningkatkan pemahaman dan partisipasi pada satu alur Live dan Studio bahasa Indonesia. Studi tersebut mendukung kebutuhan, bukan klaim kebaruan/efektivitas produk. Lakukan pilot terkontrol pascakompetisi (mis. subtitle saja vs subtitle + avatar approved, dengan akses JBI jika dibutuhkan), uji pemahaman pada soal baru dan kenyamanan, serta evaluasi kualitas bahasa dengan reviewer. Untuk MVP, validasi minimal tiga calon pengguna adalah eksploratif, bukan uji efektivitas populasi.
