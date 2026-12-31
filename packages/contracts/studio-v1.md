# Kontrak hasil Studio v1

Kontrak final v1 (WBS S1-09 · FR-08, FR-09, FR-10, FR-13) berdasarkan kesepakatan lintas-role pada Issue #3. Acuan bentuk data adalah TDD v1.1 §5.2, §12.2–12.3, dan §15.1–15.3.

## Kompatibilitas materi FR-13

Pilihan baru adalah `general` (bawaan), `ipa_wujud`, `math_bangun_datar`, dan `pti_basic` (PTI, perangkat keras dan perangkat lunak). Katalog 0.2.0 mengganti sepuluh istilah Basis Data dengan sepuluh istilah PTI. Gerakan memerlukan persetujuan terpisah.

ID `db_basic` tetap sah pada respons untuk data lama. Tampilkan label Basis Data dan pertahankan ID serta versi hasil asli. Tolak ID ini saat membuat atau mengganti konteks. Retry menggunakan ID aset dan konteks semula. Jangan mengganti konteks atau versi manifest terdahulu.

## Status aset dan job

`GET /api/v1/studio/assets/{id}` memberi metadata aset dan ringkasan pemrosesan kepada pemilik. Aset mewakili materi di koleksi dan menyimpan `context_id` (`general | ipa_wujud | math_bangun_datar | pti_basic | db_basic`, default `general`, immutable setelah masuk antrean). Satu job dapat menjalani beberapa percobaan otomatis dengan ID yang sama. Retry manual membuat job baru untuk file sumber yang sama.

| Status aset | Status job terkait | Perilaku browser |
| --- | --- | --- |
| `uploading` | Belum ada | Tampilkan jumlah byte yang diketahui dari unggahan. |
| `queued` | `queued` atau `paused` | Tampilkan **Menunggu**. |
| `processing` | `running` atau `paused` | Saat `running`, tampilkan tahap yang tersedia. Saat `paused`, tampilkan **Menunggu**. |
| `ready` | `ready` | Buka pemutar setelah manifest hasil siap diakses. |
| `failed` | `failed`, atau belum ada jika validasi unggahan gagal | Tampilkan error yang dikembalikan. Tawarkan **Coba lagi** jika `data.can_retry` bernilai `true`. |
| `deleting` | `cancelled` jika job telah dibatalkan | Tutup akses ke pemutar dan tampilkan status penghapusan. |

Ringkasan aset selalu memuat `context_id` (`string`, salah satu dari `general | ipa_wujud | math_bangun_datar | pti_basic | db_basic`, default `general`) dan `can_retry` (`boolean`). Server mengirim `can_retry: true` hanya jika aset berstatus `failed` karena penyebab sementara (mis. `PROVIDER_UNAVAILABLE` atau worker restart), keberadaan file sumber yang valid sudah terverifikasi di volume, dan tidak ada job aktif lain di akun yang sama. Jika keberadaan sumber belum dapat dipastikan, `error_code` bernilai `null`, terjadi kegagalan permanen (`NO_SPEECH`, `UNSUPPORTED_MEDIA`, `DURATION_LIMIT`, `UPLOAD_TOO_LARGE`), atau masih ada job aktif lain di akun yang sama, server wajib mengirim `can_retry: false`. `job` bernilai `null` sebelum job dibuat. Saat menerima permintaan retry, server memeriksa lagi akses, status, dan ketersediaan sumber.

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
    "context_id": "ipa_wujud",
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

Contoh kegagalan sementara yang **boleh dicoba ulang** (`can_retry: true`) ketika file sumber masih tersedia:

```json
{
  "data": {
    "asset_id": "00000000-0000-4000-8000-000000000402",
    "context_id": "ipa_wujud",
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

Contoh kegagalan permanen yang **dilarang dicoba ulang** (`can_retry: false`):

```json
{
  "data": {
    "asset_id": "00000000-0000-4000-8000-000000000403",
    "context_id": "general",
    "status": "failed",
    "can_retry": false,
    "job": {
      "job_id": "00000000-0000-4000-8000-000000000503",
      "status": "failed",
      "stage": "stt",
      "progress": null,
      "error_code": "NO_SPEECH"
    }
  },
  "request_id": "00000000-0000-4000-8000-000000000605"
}
```

## Manifest pemutaran

`GET /api/v1/studio/assets/{id}/manifest` mengembalikan manifest hasil yang sudah tersimpan untuk aset milik pengguna. Parameter `version` opsional. Jika kosong, server mengembalikan versi aktif yang sudah tersimpan. Contoh di bawah menunjukkan isi `data` pada respons sukses, dengan klip ilustratif.

```json
{
  "schema_version": 1,
  "asset_id": "00000000-0000-4000-8000-000000000401",
  "context_id": "ipa_wujud",
  "result_version": 1,
  "engine_version": "rs-fixture-engine-1",
  "glossary_version": "0.1.0",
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
- `context_id`, `glossary_version`, `library_version`, dan `rig_version` mencatat versi konteks dan aset yang digunakan saat pemrosesan. Pemutar memeriksa `rig_version` dan `library_version` sebelum memutar cue. Jika klip hilang, versi tidak kompatibel, atau 3D gagal tampil, pertahankan subtitle yang valid.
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

## Keputusan final & catatan lanjutan (Issue #3)

- Disepakati oleh Farros, Ilham, dan Iqbal: bentuk ringkasan `job`, lima nilai `stage`, aturan `can_retry`, penambahan `context_id` pada ringkasan aset serta `context_id` dan `glossary_version` pada manifest pemutaran.
- Catatan lanjutan Farros & Iqbal: penyajian segmen `partial`/`unrecognized` pada pemutar (`S2-13`) dan apakah ekspresi nonmanual cukup dibawa di dalam klip atau memerlukan `expression_preset` opsional (TDD §12.3).
