# studio

`manifest.build_manifest()` menerima WAV mono PCM16 16 kHz yang sudah
dinormalisasi oleh worker. Batas audio 10 menit. Fungsi memakai VAD, STT, dan
resolver yang sama dengan Live, serta mengembalikan manifest v1 dengan konteks,
versi, subtitle, dan waktu cue dalam milidetik dari awal media.

Jika klip tidak disetujui atau durasinya melewati ucapan berikutnya atau akhir
media, subtitle tetap tampil sebagai `text_only`. Audio tanpa subtitle
menghasilkan `NoSpeechError`. Worker memetakan error itu ke `NO_SPEECH`.

Pemanggil wajib mengirim fungsi transkripsi asinkron. Untuk Small ID Q8,
gunakan `transcribe=worker.studio` dari instance `SpeechWorker` yang juga
dipakai oleh bot Live. Isi `engine_version` sesuai model yang digunakan.
Tanpa callback, fungsi menolak permintaan sebelum membaca WAV.

Jalankan Studio pada tugas terpisah. Jangan menunggu hasil Studio dari
dalam blok `worker.live_session()` karena sesi itu menahan akses Studio
sampai keluar. Penguncian ini hanya berlaku di satu proses. Antrean server
tetap mengatur prioritas lintas proses. Pemanggil menangani normalisasi
media, status job, dan penyimpanan manifest.

Jalankan dari `services/ai` untuk memeriksa kontrak waktu, fallback, penerima unggahan, normalisasi audio, worker antrean, dan streaming media internal.

```powershell
uv run --locked pytest -q tests/test_studio_manifest.py tests/test_studio_upload.py tests/test_studio_audio.py tests/test_studio_worker.py tests/test_studio_media.py
```

## Penerima unggahan biner (`upload.py`, Issue #62)

`PUT /uploads/{asset_id}` memverifikasi token capability HMAC-SHA256 (`Authorization: Bearer <upload_token>` menggunakan `UPLOAD_SIGNING_KEY` yang sama dengan `apps/web/lib/server/studio-validation.ts`), memeriksa sisa ruang disk (`MIN_FREE_BYTES`, bawaan 8 GB), menerima stream maksimal 150 MB tanpa buffering penuh di RAM, memeriksa magic bytes dan integritas/durasi `<= 10 menit` melalui PyAV (`av`), menyimpan berkas secara atomik ke `MEDIA_ROOT/staging/<owner_id>/<asset_id>.<format>`, lalu memanggil RPC `enqueue_studio_upload` (atau `fail_studio_upload` pada penolakan 413/415/422).

## Normalisasi audio & worker antrean Studio (`audio.py`, `worker.py`, `media.py`)

- `audio.extract_normalized_wav()` mengekstrak audio dari MP4, MP3, atau WAV lokal ke WAV mono PCM16 16 kHz menggunakan PyAV (`protocol_whitelist=file`, tanpa eksekusi shell, batas thread dan batas durasi maksimal 10 menit).
- `worker.StudioWorker` mengonsumsi RPC antrean PostgreSQL (`recover_expired_studio_jobs`, `release_expired_studio_uploads`, `claim_next_studio_job`, `heartbeat_studio_job`, `pause_studio_job_for_live`, `commit_studio_job_result`, `fail_studio_job`, `finalize_deleted_studio_asset`), menjaga prioritas Live dengan checkpoint atomik saat `should_pause=true`, tidak pernah melaporkan progress 100% sebelum commit atomik, dan membersihkan berkas privat aset berstatus `deleting`.
- `media.py` menyediakan endpoint internal `GET`/`HEAD /internal/v1/studio/sources/stream` (dilindungi `X-Internal-Token`, mendukung HTTP `Range` 206/416, `Cache-Control: private, no-store`, dan `X-Content-Type-Options: nosniff`) agar Next.js dapat memproksi pemutaran terotorisasi `/api/v1/studio/assets/[id]/media`.
- Worker berjalan otomatis pada lifespan FastAPI ketika `SUPABASE_URL` dan `SUPABASE_SECRET_KEY` terisi (dapat dinonaktifkan dengan `STUDIO_WORKER_ENABLED=false`), atau dijalankan mandiri via `uv run python -m studio.worker`.
