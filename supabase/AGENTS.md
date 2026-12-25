# Instruksi Supabase

Owner: Ilham. Setiap perubahan kontrak basis data ditinjau bersama Farros.

- Migrasi berurutan dan RLS wajib. Validasi ownership, role dan room pada server.
- Jangan memakai secret key di client. Jangan mengubah production tanpa backup, review dan rencana rollback.
- Uji user A tidak bisa membaca/mengubah materi dan room milik user B tanpa izin.
- Koneksi dev dan production terpisah. Gunakan data nonpribadi, bukan rekaman peserta.
