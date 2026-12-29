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
