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

Jalankan dari `services/ai` untuk memeriksa kontrak waktu, fallback, dan penerima unggahan.

```powershell
uv run --locked pytest -q tests/test_studio_manifest.py tests/test_studio_upload.py
```

## Penerima unggahan biner (`upload.py`, Issue #62)

`PUT /uploads/{asset_id}` memverifikasi token capability HMAC-SHA256 (`Authorization: Bearer <upload_token>` menggunakan `UPLOAD_SIGNING_KEY` yang sama dengan `apps/web/lib/server/studio-validation.ts`), memeriksa sisa ruang disk (`MIN_FREE_BYTES`, bawaan 8 GB), menerima stream maksimal 150 MB tanpa buffering penuh di RAM, memeriksa magic bytes dan integritas/durasi `<= 10 menit` melalui PyAV (`av`), menyimpan berkas secara atomik ke `MEDIA_ROOT/staging/<owner_id>/<asset_id>.<format>`, lalu memanggil RPC `enqueue_studio_upload` (atau `fail_studio_upload` pada penolakan 413/415/422).
