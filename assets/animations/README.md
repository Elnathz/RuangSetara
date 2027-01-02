# Animasi

Klip isyarat dan manifest versi hanya diterbitkan setelah pemeriksaan gerakan, makna oleh penutur Tuli, sumber, dan izin penggunaan. Jangan mengunggah file besar atau data mentah. Pisahkan gerakan contoh dari hasil yang ditinjau.

## Alur penerbitan klip yang lolos tinjauan

1. Pastikan klip JSON lokal mengikuti skema kanonik `rs-humanoid-v1` (`clip_id`, `rig_version`, `duration_ms`, `tracks`, opsional `expression_tracks`) dan telah memiliki bukti tinjauan manusia (`review_ref`), ragam (`variant`), sumber (`source_id`), serta lisensi yang sah (`license`).
2. Jalankan dry-run terlebih dahulu dari root repo:

```powershell
services\ai\.venv\Scripts\python.exe tools\motion\publish_clip.py `
  --clip raw-datasets\s1-18\...\halo.json `
  --concept-id general.halo `
  --gloss-id bisindo:halo `
  --variant bisindo `
  --review-ref REV-2027-01-02-01 `
  --license "CC BY 4.0" `
  --source-id "D3:Sapaan/Halo/Halo_041.npy" `
  --dry-run
```

3. Hapus `--dry-run` untuk menyalin klip tervalidasi ke `apps/web/public/animations/<library_version>/<clip_id>.json`, memperbarui `assets/catalog/clips.json` dan `assets/catalog/glossary.jsonl`, serta memverifikasi integritas SHA-256 dan resolusi akhir secara otomatis.
4. Untuk memeriksa konsistensi katalog kapan saja:

```powershell
services\ai\.venv\Scripts\python.exe tools\motion\publish_clip.py --verify-catalog
```
