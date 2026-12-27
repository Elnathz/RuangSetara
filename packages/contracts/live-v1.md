# Kontrak event Live v1

Draft S1-09 untuk FR-06. Event Live menghubungkan bot penerjemahan, layanan pertemuan, dan browser. Farros memeriksa keluaran bot, Ilham memeriksa integrasi LiveKit dan identitas pengirim, dan Iqbal memeriksa tampilan subtitle, status, serta pemutaran animasi.

## Format umum

Setiap objek dikirim sebagai satu paket data LiveKit. Caption final, rencana animasi, dan perubahan status penting memakai paket andal. Batas payload internal adalah 12 KiB.

| Field | Aturan |
| --- | --- |
| `schema_version` | Angka `1`. |
| `event_id`, `room_id` | UUID event dan UUID room. Browser menggunakan `event_id` untuk membuang duplikat. |
| `room_epoch`, `speaker_epoch` | Bilangan bulat. `room_epoch` berubah saat worker restart. `speaker_epoch` berubah saat pembicara aktif berganti. |
| `seq` | Nomor urut yang meningkat dalam satu `room_epoch`. |
| `topic`, `data` | Nama event dan payload sesuai tabel di bawah. |
| `sent_at` | Waktu pengiriman dari server dalam ISO 8601 UTC. |

Browser memeriksa identitas pengirim dari LiveKit terhadap snapshot server. Abaikan event dari pengirim, versi, atau room yang tidak cocok, serta event dengan `room_epoch` atau `speaker_epoch` yang lebih lama dari nilai aktif. Gunakan `event_id` untuk deduplikasi dan `seq` untuk urutan dalam `room_epoch` yang sama.

Saat koneksi pulih atau bot terverifikasi mengirim `room_epoch` yang lebih baru, ambil `GET /api/v1/meetings/{id}/snapshot` sebelum melanjutkan animasi. Snapshot menjadi acuan untuk identitas pengirim, epoch aktif, status, dan 1–2 segmen terakhir yang masih relevan. Saat `room_epoch` berubah, kosongkan antrean dan reset urutan. Pada room epoch yang sama, event terurut dari bot terverifikasi boleh menaikkan `speaker_epoch`. Batalkan cue dari pembicara sebelumnya. Subtitle dari snapshot boleh tampil sebagai konteks. Putar hanya rencana yang cocok dengan epoch aktif dan masih dalam tenggat awalnya.

Jika heartbeat bot berhenti melewati ambang awal 5–8 detik dari TDD §7.3, tampilkan status gangguan penerjemahan. Video, audio pertemuan, dan chat tetap berfungsi selama koneksinya tersedia.

## Snapshot Live

`GET /api/v1/meetings/{id}/snapshot` mengembalikan respons `{ data, request_id }` untuk anggota room yang berwenang. Bentuk di bawah adalah usulan bagian penerjemahan untuk review. Kontrol room dan state Minta Ulang mengikuti akses host dan peserta pada TDD §15.2.

- `room_id`, `room_epoch`, dan `speaker_epoch` mengikat event ke room, worker, dan pembicara aktif. `bot_identity` adalah identitas publisher LiveKit dari server. Jika nilainya `null` atau heartbeat putus, browser mengambil ulang snapshot dengan jeda bertahap selama room aktif. Pakai event hanya dari identitas yang diverifikasi melalui snapshot.
- `last_seq` adalah nomor urut event terakhir dalam `room_epoch` yang sudah tercakup pada snapshot. Nilainya `null` jika belum ada event. Setelah memasang snapshot, abaikan event dengan `seq` hingga `last_seq` dalam epoch yang sama. Abaikan snapshot yang lebih lama jika browser sudah menerapkan urutan yang lebih baru pada epoch yang sama.
- `server_now` adalah waktu server dalam ISO 8601 UTC saat respons dibentuk. Browser menggunakannya untuk memperkirakan selisih jam dan menilai tenggat cue. `status` dan `reason` memakai nilai yang sama dengan `rs.status`.
- `active_speaker_id` adalah UUID pembicara aktif atau `null`. `participants` menyediakan pasangan `id` dan `display_name` untuk label pembicara. `speaker_id` pada caption mengacu pada `id` tersebut bila anggota masih ada di roster.
- `recent_segments` berisi paling banyak dua caption relevan, terurut menurut `seq` dalam `room_epoch` yang sama. Tiap entri memakai field `rs.caption.final` dengan nilai `mode` terakhir yang diketahui. `animation_plan` berisi payload `rs.animation.plan` atau `null`. Pakai `spoken_end_at` dan `expires_at` semula saat menyambung kembali. Segmen dari pembicara sebelumnya dapat memberi konteks subtitle selama masih relevan.

```json
{
  "data": {
    "room_id": "00000000-0000-4000-8000-000000000101",
    "bot_identity": "rs-bot-room-101",
    "server_now": "2027-01-03T02:00:13Z",
    "room_epoch": 2,
    "speaker_epoch": 7,
    "last_seq": 44,
    "active_speaker_id": "00000000-0000-4000-8000-000000000301",
    "status": "text_only",
    "reason": "no_supported_sign",
    "participants": [
      { "id": "00000000-0000-4000-8000-000000000301", "display_name": "Pengajar Contoh" }
    ],
    "recent_segments": [
      {
        "segment_id": "00000000-0000-4000-8000-000000000202",
        "seq": 43,
        "text_id": "Perhatikan proses sublimasi",
        "spoken_end_at": "2027-01-03T02:00:10Z",
        "speaker_id": "00000000-0000-4000-8000-000000000301",
        "speaker_epoch": 7,
        "mode": "text_only",
        "animation_plan": null
      }
    ]
  },
  "request_id": "00000000-0000-4000-8000-000000000603"
}
```

## Tiga event penerjemahan

| Topic | Payload minimum | Perilaku browser |
| --- | --- | --- |
| `rs.caption.final` | `segment_id`, `seq`, `text_id`, `spoken_end_at`, `speaker_id`, `speaker_epoch`, `mode`. `seq` dan `speaker_epoch` mengikuti metadata event. | Tampilkan teks Indonesia dari `text_id` begitu caption diterima. `mode: null` berarti hasil pencarian isyarat masih menunggu. |
| `rs.animation.plan` | `segment_id`, `library_version`, `rig_version`, `starts_at`, `expires_at`, `cues`. Tiap cue memuat `clip_id`, `at_ms`, `duration_ms`, dan `transition_ms`. | Cocokkan dengan caption lewat `segment_id`. Putar hanya `clip_id` yang disetujui di manifest library dan kompatibel dengan rig. Jika klip hilang atau versi tidak kompatibel, gunakan fallback teks dan posisi netral. |
| `rs.status` | `status`, `speaker_id`, `epoch`, `reason`, dan `segment_id` jika status berlaku untuk segmen tertentu. `epoch` mengikuti `room_epoch`. | Untuk status `text_only` pada segmen, pertahankan subtitle, kembalikan avatar ke posisi netral, dan tampilkan **Teks ditampilkan**. Jika ucapan gagal dikenali, sampaikan gangguan tanpa membuat subtitle. |

### Nilai status dan alasan

| `data.status` | Label UI | Nilai `data.reason` |
| --- | --- | --- |
| `idle` | Menunggu ucapan | `null` |
| `listening` | Mendengarkan | `null` |
| `translating` | Menyusun isyarat | `null` |
| `signing` | Menampilkan isyarat | `null` |
| `text_only` | Teks ditampilkan | `no_supported_sign`, `late_segment` |
| `disrupted` | Terjemahan terganggu | `stt_unrecognized`, `bot_error`, `late_segment` |

`reason` selalu ada. `no_supported_sign` berarti subtitle tersedia dan padanan gerak belum ada. `late_segment` berarti batas usia segmen tercapai. Gunakan `text_only` jika subtitle masih valid. `stt_unrecognized` berarti ucapan gagal dikenali, sedangkan `bot_error` berarti layanan bot terganggu. `speaker_id` boleh `null` bila status berlaku untuk room tanpa pembicara aktif.

`starts_at` dan `expires_at` memakai waktu server dalam ISO 8601 UTC. Pada jadwal normal, cue mulai pada `starts_at + at_ms`. Jika rencana tiba setelah `starts_at`, rencana boleh dimulai dari awal saat slot tersedia dengan offset antarklip yang sama, selama belum mencapai tenggat. Tenggat mulai adalah waktu yang lebih awal antara `expires_at` dan `spoken_end_at + 8.000 ms`. Jika slot baru tersedia pada atau sesudah tenggat, buang rencana yang belum dimulai. Pertahankan subtitle dan tampilkan **Teks ditampilkan** jika segmen itu masih aktif. Pakai estimasi waktu server dari sesi Live untuk menentukan jadwal.

## Batas tunggu saat hasil isyarat belum tiba

Untuk caption dengan `mode: null`, browser menunggu rencana animasi yang valid atau status yang menyelesaikan segmen hingga `spoken_end_at + 8.000 ms`. Batas awal ini mengikuti target usia segmen Live di TDD §9.3. Jika caption diterima setelah tenggat dan hasil isyarat masih belum tersedia, langsung gunakan fallback. Saat reconnect, hitung dari `spoken_end_at` yang sama.

Jika tenggat tercapai, pertahankan subtitle dan tandai segmen itu sebagai teks saja. Jika segmen tersebut masih aktif, kembalikan avatar ke posisi netral dan tampilkan **Teks ditampilkan**. Abaikan rencana animasi yang baru diterima untuk segmen yang sudah ditutup oleh timeout.

Antrean visual memegang maksimal dua segmen relevan. Pada batas usia 8 detik, batalkan cue lama yang tersisa. Jika klip sedang diputar, akhiri pada batas transisi aman bila tersedia, lalu kembali ke posisi netral jika segmen itu masih aktif. Bot melaporkan `reason: late_segment` melalui status yang sesuai. Pertahankan subtitle yang valid.

## Contoh 1. Subtitle dan klip

Objek dalam array berikut mewakili dua paket berurutan. ID, versi, dan klip bersifat ilustratif untuk integrasi.

```json
[
  {
    "schema_version": 1,
    "event_id": "00000000-0000-4000-8000-000000000001",
    "room_id": "00000000-0000-4000-8000-000000000101",
    "room_epoch": 2,
    "speaker_epoch": 7,
    "seq": 41,
    "topic": "rs.caption.final",
    "sent_at": "2027-01-03T02:00:01Z",
    "data": {
      "segment_id": "00000000-0000-4000-8000-000000000201",
      "seq": 41,
      "text_id": "Mari belajar",
      "spoken_end_at": "2027-01-03T02:00:00Z",
      "speaker_id": "00000000-0000-4000-8000-000000000301",
      "speaker_epoch": 7,
      "mode": null
    }
  },
  {
    "schema_version": 1,
    "event_id": "00000000-0000-4000-8000-000000000002",
    "room_id": "00000000-0000-4000-8000-000000000101",
    "room_epoch": 2,
    "speaker_epoch": 7,
    "seq": 42,
    "topic": "rs.animation.plan",
    "sent_at": "2027-01-03T02:00:02Z",
    "data": {
      "segment_id": "00000000-0000-4000-8000-000000000201",
      "library_version": "rs-fixture-1",
      "rig_version": "rs-humanoid-v1",
      "starts_at": "2027-01-03T02:00:02.300Z",
      "expires_at": "2027-01-03T02:00:08Z",
      "cues": [
        {
          "clip_id": "fixture_mari_belajar",
          "at_ms": 0,
          "duration_ms": 1300,
          "transition_ms": 100
        }
      ]
    }
  }
]
```

## Contoh 2. Subtitle saja

Bot mengirim status untuk segmen yang sama setelah pencarian padanan selesai.

Untuk uji timeout, kirim hanya paket caption pada contoh ini. Pada `2027-01-03T02:00:18Z`, browser harus menampilkan fallback teks. Rencana animasi untuk segmen tersebut yang tiba setelah tenggat harus diabaikan.

```json
[
  {
    "schema_version": 1,
    "event_id": "00000000-0000-4000-8000-000000000003",
    "room_id": "00000000-0000-4000-8000-000000000101",
    "room_epoch": 2,
    "speaker_epoch": 7,
    "seq": 43,
    "topic": "rs.caption.final",
    "sent_at": "2027-01-03T02:00:11Z",
    "data": {
      "segment_id": "00000000-0000-4000-8000-000000000202",
      "seq": 43,
      "text_id": "Perhatikan proses sublimasi",
      "spoken_end_at": "2027-01-03T02:00:10Z",
      "speaker_id": "00000000-0000-4000-8000-000000000301",
      "speaker_epoch": 7,
      "mode": null
    }
  },
  {
    "schema_version": 1,
    "event_id": "00000000-0000-4000-8000-000000000004",
    "room_id": "00000000-0000-4000-8000-000000000101",
    "room_epoch": 2,
    "speaker_epoch": 7,
    "seq": 44,
    "topic": "rs.status",
    "sent_at": "2027-01-03T02:00:12Z",
    "data": {
      "segment_id": "00000000-0000-4000-8000-000000000202",
      "status": "text_only",
      "speaker_id": "00000000-0000-4000-8000-000000000301",
      "epoch": 2,
      "reason": "no_supported_sign"
    }
  }
]
```

## Contoh 3. Rencana terlambat

Untuk uji ini, kirim caption pada contoh 2 tanpa paket status. Rencana berikut tiba pada `2027-01-03T02:00:18.100Z`, sesudah batas 8 detik walaupun `expires_at` lebih akhir. Browser harus mempertahankan subtitle dan mengabaikan rencana.

```json
{
  "schema_version": 1,
  "event_id": "00000000-0000-4000-8000-000000000005",
  "room_id": "00000000-0000-4000-8000-000000000101",
  "room_epoch": 2,
  "speaker_epoch": 7,
  "seq": 45,
  "topic": "rs.animation.plan",
  "sent_at": "2027-01-03T02:00:17Z",
  "data": {
    "segment_id": "00000000-0000-4000-8000-000000000202",
    "library_version": "rs-fixture-1",
    "rig_version": "rs-humanoid-v1",
    "starts_at": "2027-01-03T02:00:17.300Z",
    "expires_at": "2027-01-03T02:00:19Z",
    "cues": [
      {
        "clip_id": "fixture_clip_terlambat",
        "at_ms": 0,
        "duration_ms": 900,
        "transition_ms": 100
      }
    ]
  }
}
```

## Untuk review

- Tabel TDD §15.4 sudah mewajibkan `rig_version` meski contoh JSON belum memuatnya. Farros dan Ilham masih perlu menyepakati usulan `starts_at`, `segment_id` pada status, `mode: null` untuk caption yang menunggu, dan penyamaan `data.epoch` dengan `room_epoch`.
- Field snapshot dan enum status di atas adalah usulan untuk review Farros, Ilham, dan Iqbal. Browser dapat memakai `seq`, `starts_at`, dan `server_now` sesuai masukan Iqbal. TDD §15.4 juga menyebut `t_rel_ms`. Farros dan Ilham perlu menyelaraskan bagian itu dan memilih ambang heartbeat sebelum membakukan skema.
