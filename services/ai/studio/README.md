# studio

`manifest.build_manifest()` menerima WAV mono PCM16 16 kHz yang sudah
dinormalisasi oleh worker. Batas audio 10 menit. Fungsi memakai VAD, STT, dan
resolver yang sama dengan Live, serta mengembalikan manifest v1 dengan konteks,
versi, subtitle, dan waktu cue dalam milidetik dari awal media.

Jika klip tidak disetujui atau durasinya melewati ucapan berikutnya atau akhir
media, subtitle tetap tampil sebagai `text_only`. Audio tanpa subtitle
menghasilkan `NoSpeechError`. Worker memetakan error itu ke `NO_SPEECH`.

Versi ini diuji lokal dengan Whisper Base ID. Worker yang kelak memanggil fungsi
ini menangani normalisasi media, status job, dan penyimpanan manifest.

Jalankan dari `services/ai` untuk memeriksa kontrak waktu dan fallback.

```powershell
uv run --locked pytest -q tests/test_studio_manifest.py
```
