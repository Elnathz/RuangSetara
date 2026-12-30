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

Jalankan dari `services/ai` untuk memeriksa kontrak waktu dan fallback.

```powershell
uv run --locked pytest -q tests/test_studio_manifest.py
```
