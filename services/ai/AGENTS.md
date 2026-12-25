# Instruksi AI dan 3D

Farros adalah owner. Review perubahan event dan kontrak bersama Ilham dan Iqbal.

- Python, FastAPI, STT lokal Faster-Whisper, VAD, penerjemah berbasis aturan dan manifest animasi sesuai TDD.
- Pisahkan Live, STT, translation, Studio dan recognition opsional. recognition P1 dibekukan.
- Uji input baru nyata, waktu tunggu, durasi, fallback, kualitas jari/wajah dan animasi. Tidak mengarang output atau akurasi.
- Data mentah, frame pengguna, bobot dan credential tidak boleh masuk repo atau graph. Catat sumber, izin dan versi.
- Jalankan uv sync --locked dan uv run --locked pytest -q. Penguncian dependensi dan resource limits wajib sebelum release.
