# stt

WebRTC memotong audio mono PCM16 16 kHz per 20 ms. Setelah segmen terkumpul,
`SpeechWorker` memakai Silero dari `faster-whisper` untuk memeriksa ucapan.
Whisper.cpp melakukan transkripsi dengan dua thread CPU. Saat Silero menolak
derau, callback mengembalikan `None`. Teks kosong berarti pengenal sudah
dijalankan dan tidak mengenali kata.

## Menjalankan tes

Dari `services/ai`, jalankan `uv sync --locked` lalu
`uv run --locked pytest -q tests/test_stt_local.py`. Tes derau memakai model
Silero yang dibundel dalam paket. Tes ini tidak memerlukan bobot Whisper.

## Integrasi worker

Gunakan satu instance `SpeechWorker` dalam satu event loop. Selama room aktif,
gunakan `async with worker.live_session() as recognize` dan teruskan
`transcribe=recognize` ke `LiveKitBridge` setelah pembaruan #21. Di Studio,
teruskan `transcribe=worker.studio` ke `build_manifest` setelah #20. Jalankan
pekerjaan Studio pada tugas terpisah. Menunggunya di dalam blok sesi Live akan
menahan keduanya. Segmen Studio yang sedang berjalan selesai lebih dulu.
Kunci ini hanya berlaku dalam satu proses. Penjadwalan lintas proses tetap
memerlukan koordinasi antrean server.

## Berkas eksternal

Pada Linux, sediakan `/usr/local/bin/whisper-cli` serta
`/data/models/ggml-base-id-q8_0.bin` untuk Live dan
`/data/models/ggml-small-id-q8_0.bin` untuk Studio. Pada Windows lokasi
default adalah `raw-datasets/stt-benchmark`, dengan CLI di
`whisper-cpp/whisper-cli.exe`. Atur `RS_WHISPER_CLI` dan `RS_MODEL_DIR`
untuk mengganti jalur tersebut di proses worker. Paket Python tidak memasang
CLI atau bobot GGML. Image AI perlu memuat modul worker dan mendapat akses
baca ke bobot sebelum pengujian VPS.

## Small ID persisten untuk Live di Linux

Atur `RS_WHISPER_WORKER=/opt/whisper/rs-whisper` pada proses bot untuk
mengaktifkan Small ID di `live_session()`. Siapkan
`ggml-small-id-q8_0.bin` di `RS_MODEL_DIR` (default `/data/models`).
Tanpa variabel worker, sesi tetap memakai Base ID per segmen.
Pemanggilan langsung `worker.live()` di luar sesi juga tetap memakai Base ID.
Selama sesi persisten gunakan callback dari `live_session()` saja.

`infrastructure/Dockerfile.ai` mengompilasi worker bersama whisper.cpp
v1.9.6 dan menaruhnya di samping backend CPU dalam `/opt/whisper`.
Aktivasi bersifat opsional. Setelah bobot dipasang di volume AI, periksa
pemuatan dan penutupan worker dari root proyek tanpa membuka room.

```sh
docker compose --env-file .env -f infrastructure/compose.yml exec -T --interactive=false \
  -e RS_WHISPER_WORKER=/opt/whisper/rs-whisper ai /app/.venv/bin/python -c '
import asyncio
from stt.local import SpeechWorker
async def check():
    async with SpeechWorker().live_session():
        print("Small ID siap")
asyncio.run(check())'
```

Jalankan pemeriksaan ini saat tidak ada inferensi lain. Perintah hanya
mengatur variabel pada proses uji. Untuk kembali ke Base ID, hapus
`RS_WHISPER_WORKER` dari konfigurasi proses bot sebelum membuka sesi baru.
Jangan menyimpan bobot model atau executable dalam Git.

Satu proses anak memuat bobot saat masuk sesi, memakai dua thread, beam 5,
bahasa Indonesia dan konteks audio 256. Tunggu proses siap sebelum
menghubungkan callback. Status mikrofon siap tetap menunggu frame pertama.
Setiap segmen diproses tanpa riwayat teks. Protokol stdin/stdout lokal memakai
penanda kesiapan `RS01`, lalu panjang uint32 little-endian diikuti PCM16
mono 16 kHz (maksimal 5 detik) atau balasan UTF-8 (maksimal 16 KiB).
Saat startup gagal, sesi gagal dibuka. Saat inferensi dibatalkan, worker
menunggu maksimal 600 ms untuk membaca dan membuang satu balasan lama.
Selama itu ucapan berikutnya menunggu. Jika balasan lengkap dan valid,
proses tetap siap tanpa memuat ulang model. Jika batas waktu terlewati,
balasan rusak, atau pembatalan terjadi lagi saat menunggu, proses dihentikan.
Ucapan berikutnya memulai proses baru. Batas inferensi tetap 8 detik.
Keluar dari bridge sebelum keluar dari sesi agar tugas aktif ikut dibatalkan.
Mode ini tidak mengunduh model, membuka port, atau memulai bot secara otomatis.
