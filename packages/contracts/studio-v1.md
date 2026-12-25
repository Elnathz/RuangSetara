# Kontrak hasil Studio v1

Draf S1-09 untuk FR-08, FR-09, dan FR-10. Acuan bentuk data adalah TDD §5.2, §12.2–12.3, dan §15.1–15.3.

## Status aset dan job

`GET /api/v1/studio/assets/{id}` memberi metadata aset dan ringkasan pemrosesan kepada pemilik. Aset mewakili materi di koleksi. Satu job dapat menjalani beberapa percobaan otomatis dengan ID yang sama. Retry manual membuat job baru untuk file sumber yang sama.

| Status aset | Status job terkait | Perilaku browser |
| --- | --- | --- |
| `uploading` | Belum ada | Tampilkan jumlah byte yang diketahui dari unggahan. |
| `queued` | `queued` atau `paused` | Tampilkan **Menunggu**. |
| `processing` | `running` atau `paused` | Saat `running`, tampilkan tahap yang tersedia. Saat `paused`, tampilkan **Menunggu**. |
| `ready` | `ready` | Buka pemutar setelah manifest hasil siap diakses. |
| `failed` | `failed`, atau belum ada jika validasi unggahan gagal | Tampilkan error yang dikembalikan. Tawarkan ulang jika server menyatakan bisa dicoba lagi dan sumber tersedia. |
| `deleting` | `cancelled` jika job telah dibatalkan | Tutup akses ke pemutar dan tampilkan status penghapusan. |

Contoh ringkasan minimal untuk review. `progress` bernilai `null` jika persentase belum dapat diukur. Tampilkan `100` setelah hasil siap. `error_code` bernilai `null` selama job belum gagal. Server tidak mengirim lease, checkpoint, lokasi file internal, atau isi transkrip dalam ringkasan job.

```json
{
  "data": {
    "asset_id": "00000000-0000-4000-8000-000000000401",
    "status": "processing",
    "job": {
      "job_id": "00000000-0000-4000-8000-000000000501",
      "status": "running",
      "stage": "stt",
      "progress": null,
      "error_code": null
    }
  },
  "request_id": "00000000-0000-4000-8000-000000000601"
}
```

## Manifest pemutaran

`GET /api/v1/studio/assets/{id}/manifest` mengembalikan manifest hasil yang sudah tersimpan untuk aset milik pengguna. Parameter `version` opsional. Jika kosong, server mengembalikan versi aktif yang sudah tersimpan. Contoh di bawah menunjukkan isi `data` pada respons sukses, dengan klip ilustratif.

```json
{
  "schema_version": 1,
  "asset_id": "00000000-0000-4000-8000-000000000401",
  "result_version": 1,
  "engine_version": "rs-fixture-engine-1",
  "library_version": "rs-fixture-1",
  "duration_ms": 9000,
  "segments": [
    {
      "segment_id": "00000000-0000-4000-8000-000000000701",
      "start_ms": 1000,
      "end_ms": 3500,
      "text_id": "Mari belajar",
      "mode": "supported",
      "cues": [
        {
          "clip_id": "fixture_mari_belajar",
          "t_start_ms": 1000,
          "t_end_ms": 2300,
          "transition_ms": 100
        }
      ]
    },
    {
      "segment_id": "00000000-0000-4000-8000-000000000702",
      "start_ms": 4000,
      "end_ms": 6600,
      "text_id": "Perhatikan proses sublimasi",
      "mode": "text_only",
      "cues": []
    }
  ]
}
```

- Waktu segmen dan cue adalah milidetik bulat dari awal media. Gunakan interval `[start_ms, end_ms)` untuk segmen dan `[t_start_ms, t_end_ms)` untuk cue. Segmen terurut dan tidak tumpang tindih. Cue berada di dalam segmennya, terurut menurut `t_start_ms`, dengan paling banyak satu cue aktif untuk setiap posisi media. `transition_ms` mengatur blend pemutar tanpa memperpanjang interval aktif cue.
- `text_id` berisi teks Bahasa Indonesia dari STT. `supported` mempunyai cue untuk bagian yang didukung. `partial` menyediakan cue hanya untuk bagian yang padanannya dapat dipercaya. `text_only` mempertahankan subtitle dengan `cues: []`. Pada `unrecognized`, tampilkan status gangguan tanpa membuat subtitle.
- Gunakan `currentTime` pemutar sebagai jam utama. Saat pause atau buffering, hentikan kemajuan animasi. Saat seek, hentikan cue lama dan hitung ulang posisi animasi dari waktu media yang baru. Jika klip hilang, versi library tidak kompatibel, atau 3D gagal tampil, pertahankan subtitle yang valid.

## Respons error API

API memakai bentuk `{ error: { code, message, retryable }, request_id }` menurut TDD §15.1. Contoh respons `415` untuk media yang tidak didukung.

```json
{
  "error": {
    "code": "UNSUPPORTED_MEDIA",
    "message": "Pilih file MP4, MP3, atau WAV.",
    "retryable": false
  },
  "request_id": "00000000-0000-4000-8000-000000000602"
}
```

Kode lain yang relevan mencakup `UPLOAD_TOO_LARGE` (`413`), `DURATION_LIMIT` (`422`), dan `NO_SPEECH` (`422` jika diketahui sebelum operasi API selesai). Jika `NO_SPEECH` baru diketahui setelah job berjalan, tampilkan dari ringkasan kegagalan job. Gunakan `request_id` untuk menelusuri error operasional. Respons publik tidak memuat stack trace.

## Untuk review

- Farros dan Ilham menyepakati bentuk objek `job`, nilai `stage`, serta field yang memberi tahu browser bahwa retry layak dan sumber masih tersedia. `error_code` saja tidak cukup untuk menentukannya. `stt` dan bentuk ringkasan di atas adalah usulan untuk handoff. TDD memuat kolom internal job, tetapi belum memberi contoh respons detail aset.
- Farros dan Iqbal menyepakati penyajian segmen `partial` dan `unrecognized`, termasuk apakah `unrecognized` perlu masuk manifest v1. Contoh di atas mencakup `supported` dan `text_only`.
