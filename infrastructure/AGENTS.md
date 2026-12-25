# Instruksi Infrastruktur

Owner: Ilham. Farros menyetujui keputusan biaya dan release.

- Ubuntu 24.04 LTS, Docker Compose, Caddy, VPS RuangSetara terpisah dari Pulih. Pisahkan staging dari production dengan konfigurasi dan database yang sah. Jangan gandakan beban AI.
- Password untuk login awal dapat digunakan, SSH key spesifik deployment direkomendasikan bila mengaktifkan CI/CD.
- Port web dan AI tetap internal. HTTPS via Caddy. Jaga staging terautentikasi. Tidak menaruh .env, SSH key atau kredensial di repo.
- Verifikasi DNS, konfigurasi Compose, healthcheck, kapasitas, rollback dan saldo. Jangan menjalankan operasi destruktif tanpa persetujuan.
- PR dari develop ke main setelah gate. Simpan commit SHA/image tag, hasil smoke dan catatan rilis.
