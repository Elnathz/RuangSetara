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
| `failed` | `failed`, atau belum ada jika validasi unggahan gagal | Tampilkan error yang dikembalikan. Tawarkan **Coba lagi** jika `data.can_retry` bernilai `true`. |
| `deleting` | `cancelled` jika job telah dibatalkan | Tutup akses ke pemutar dan tampilkan status penghapusan. |

Ringkasan aset selalu memuat `can_retry` sebagai boolean. Server mengirim `true` jika aset gagal, sumber yang valid masih tersedia, dan penyebab gagal bisa dicoba lagi. `NO_SPEECH` dan `UNSUPPORTED_MEDIA` menghasilkan `false`. `job` bernilai `null` sebelum job dibuat. Saat menerima permintaan retry, server memeriksa lagi akses, status, dan ketersediaan sumber.

| `job.stage` | Tahap pemrosesan |
| --- | --- |
| `validating` | Memeriksa sumber |
| `extracting_audio` | Mengambil audio |
| `stt` | Mengenali ucapan |
| `translating` | Menyusun isyarat |
| `saving_manifest` | Menyimpan hasil |

`stage` bernilai `null` ketika belum ada tahap yang dilaporkan. `progress` bernilai `null` jika persentase belum dapat diukur. Tampilkan `100` setelah hasil siap. `error_code` bernilai `null` selama job belum gagal. Server tidak mengirim lease, checkpoint, lokasi file internal, atau isi transkrip dalam ringkasan job.

```json
{
  "data": {
    "asset_id": "00000000-0000-4000-8000-000000000401",
    "status": "processing",
    "can_retry": false,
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

Contoh kegagalan sementara ketika file sumber masih tersedia.

```json
{
  "data": {
    "asset_id": "00000000-0000-4000-8000-000000000402",
    "status": "failed",
    "can_retry": true,
    "job": {
      "job_id": "00000000-0000-4000-8000-000000000502",
      "status": "failed",
      "stage": "stt",
      "progress": null,
      "error_code": "PROVIDER_UNAVAILABLE"
    }
  },
  "request_id": "00000000-0000-4000-8000-000000000604"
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
  "rig_version": "rs-humanoid-v1",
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
- `rig_version` mencatat versi rig yang ditargetkan oleh klip dalam hasil tersebut. Pemutar memeriksa `rig_version` dan `library_version` sebelum memutar cue. Jika klip hilang, versi tidak kompatibel, atau 3D gagal tampil, pertahankan subtitle yang valid.
- Gunakan `currentTime` pemutar sebagai jam utama. Saat pause atau buffering, hentikan kemajuan animasi. Saat seek, hentikan cue lama dan hitung ulang posisi animasi dari waktu media yang baru.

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

- Bentuk ringkasan `job`, nilai `stage`, dan `can_retry` di tingkat aset diusulkan untuk review Farros, Ilham, dan Iqbal. TDD memuat kolom internal job. Contoh di atas mengusulkan bentuk respons untuk browser.
- Farros dan Iqbal menyepakati penyajian segmen `partial` dan `unrecognized`, termasuk apakah `unrecognized` perlu masuk manifest v1. Contoh di atas mencakup `supported` dan `text_only`.
- Untuk P0, Farros dan Iqbal perlu mengonfirmasi apakah ekspresi nonmanual cukup dibawa di dalam klip atau memerlukan `expression_preset` opsional seperti di TDD §12.3.
