# Kontrak event Live v1

Kontrak final v1 (WBS S1-09 · FR-06, FR-07, FR-13) berdasarkan kesepakatan lintas-role pada Issue #3. Event Live menghubungkan bot penerjemahan (Farros), layanan pertemuan & server LiveKit (Ilham), serta browser (Iqbal).

## Kompatibilitas materi FR-13

Pilihan baru adalah `general` (bawaan), `ipa_wujud`, `math_bangun_datar`, dan `pti_basic` (PTI, perangkat keras dan perangkat lunak). Katalog 0.2.0 mengganti sepuluh istilah Basis Data dengan sepuluh istilah PTI. Gerakan memerlukan persetujuan terpisah.

ID `db_basic` tetap sah pada respons untuk data lama. Tampilkan label Basis Data dan pertahankan ID serta versi hasil asli. Tolak ID ini saat membuat atau mengganti konteks. Saat mengubah judul jadwal lama, hilangkan `context_id` jika tidak diganti. Snapshot dan tiket tetap membawa ID asli.

## Identitas LiveKit dan otoritas epoch

- **Identitas peserta:** Server aplikasi menerbitkan token LiveKit peserta dengan `identity = <user_uuid>` (UUID akun pada Supabase).
- **Identitas bot:** Bot penerjemahan bergabung dengan `identity = rs-bot-<room_id>`. Browser hanya memproses event sistem yang publisher-nya cocok dengan `bot_identity` pada snapshot server.
- **Roster & prioritas host:** Server mengirim daftar peserta aktif beserta `host_id` ke bot untuk memungkinkan prioritas pembicara host (TDD §7.2).
- **Pembagian epoch & urutan:**
  - **Server aplikasi** menetapkan `room_epoch` secara monoton setiap kali worker dimulai atau di-restart, dan menyimpannya sebagai acuan snapshot.
  - **Bot penerjemahan** menaikkan `speaker_epoch` saat pergantian pembicara aktif terkonfirmasi dan menaikkan `seq` secara monoton dalam satu `room_epoch`.

## Format umum

Setiap objek dikirim sebagai satu paket data LiveKit. Caption final, rencana animasi, dan perubahan status penting memakai paket andal (`reliable: true`). Batas payload internal adalah **12 KiB**.

| Field | Aturan |
| --- | --- |
| `schema_version` | Angka `1`. |
| `event_id`, `room_id` | UUID event dan UUID room. Browser menggunakan `event_id` untuk membuang duplikat. |
| `room_epoch`, `speaker_epoch` | Bilangan bulat. `room_epoch` ditetapkan server dan berubah saat worker restart. `speaker_epoch` ditetapkan bot dan berubah saat pembicara aktif berganti. |
| `seq` | Nomor urut yang meningkat monoton dalam satu `room_epoch`. |
| `topic`, `data` | Nama event dan payload sesuai tabel di bawah. |
| `sent_at` | Waktu pengiriman dari server/bot dalam ISO 8601 UTC. |

Seluruh acuan waktu pada v1 memakai **ISO 8601 UTC** (`server_now`, `sent_at`, `spoken_end_at`, `starts_at`, `expires_at`) bersama `seq` untuk urutan. Field `t_rel_ms` **tidak digunakan pada v1**.

Browser memeriksa identitas pengirim dari LiveKit terhadap snapshot server. Abaikan event dari pengirim, versi, atau room yang tidak cocok, serta event dengan `room_epoch` atau `speaker_epoch` yang lebih lama dari nilai aktif. Gunakan `event_id` untuk deduplikasi dan `seq` untuk urutan dalam `room_epoch` yang sama.

Saat koneksi pulih atau bot terverifikasi mengirim `room_epoch` yang lebih baru, ambil `GET /api/v1/meetings/{id}/snapshot` sebelum melanjutkan animasi. Snapshot menjadi acuan untuk identitas pengirim, `context_id`, epoch aktif, status, roster, state Minta Ulang, dan 1–2 segmen terakhir yang masih relevan. Saat `room_epoch` berubah, kosongkan antrean dan reset urutan. Pada `room_epoch` yang sama, event terurut dari bot terverifikasi boleh menaikkan `speaker_epoch`. Batalkan cue dari pembicara sebelumnya. Subtitle dari snapshot boleh tampil sebagai konteks. Putar hanya rencana yang cocok dengan epoch aktif dan masih dalam tenggat awalnya.

**Heartbeat (`rs.heartbeat`):** Bot mengirim paket `rs.heartbeat` setiap **2 detik** (disarankan `reliable: false`) memakai envelope umum v1 yang sama. Payload minimum `data`:

```json
{
  "epoch": 2,
  "status": "listening",
  "active_speaker_id": "00000000-0000-4000-8000-000000000301",
  "last_seq": 44
}
```

**Aturan reset watchdog 6 detik:** Browser mereset penghitung gangguan **6 detik** hanya ketika menerima paket terverifikasi dari `bot_identity` pada `room_epoch` aktif untuk salah satu topik bot: `rs.heartbeat`, `rs.caption.final`, `rs.animation.plan`, atau `rs.status`. Paket dari peserta lain (mis. `chat.message`) atau dari `room_epoch` lama **tidak** mereset penghitung. Jika penghitung melewati **6 detik** tanpa paket bot yang valid, browser menampilkan status gangguan penerjemahan (`disrupted`). Video, audio pertemuan, dan chat tetap berfungsi selama koneksinya tersedia.

## Snapshot Live

`GET /api/v1/meetings/{id}/snapshot` mengembalikan respons `{ data, request_id }` untuk anggota room aktif yang berwenang.

- `room_id`, `context_id` (`general | ipa_wujud | math_bangun_datar | pti_basic | db_basic`), `room_epoch`, dan `speaker_epoch` mengikat sesi ke room, konteks materi, worker, dan pembicara aktif.
- `bot_identity` adalah identitas publisher LiveKit dari server (`rs-bot-<room_id>` atau `null`). Jika AI worker sedang down/belum terhubung, server **tetap mengembalikan HTTP 200** dari basis data dan state transien Minta Ulang dengan `bot_identity: null`, `status: "disrupted"`, `reason: "bot_error"`, `last_seq: null`, dan `recent_segments: []`. Browser mengambil ulang snapshot dengan jeda bertahap selama room aktif.
- `last_seq` adalah nomor urut event terakhir dalam `room_epoch` yang sudah tercakup pada snapshot (`null` jika belum ada event). Setelah memasang snapshot, abaikan event dengan `seq <= last_seq` pada epoch yang sama. Abaikan snapshot yang lebih lama jika browser sudah menerapkan urutan yang lebih baru pada epoch yang sama.
- `server_now` adalah waktu server dalam ISO 8601 UTC saat respons dibentuk. Browser menggunakannya untuk memperkirakan selisih jam dan menilai tenggat cue. `status` dan `reason` memakai nilai yang sama dengan `rs.status`.
- `active_speaker_id` adalah UUID pembicara aktif atau `null`. `participants` menyediakan `{ id, display_name, role }` (`host | participant`) untuk label pembicara. `speaker_id` pada caption mengacu pada `id` tersebut bila anggota masih ada di roster.
- `recent_segments` berisi paling banyak dua caption relevan, terurut menurut `seq` dalam `room_epoch` yang sama. Tiap entri memakai field `rs.caption.final` dengan nilai `mode` terakhir yang diketahui. `animation_plan` berisi payload `rs.animation.plan` atau `null`. Pakai `spoken_end_at` dan `expires_at` semula saat menyambung kembali.
- `repeat` menyediakan state transien Smart Repeat Request (`pending | acknowledged | closed`):
  - `my_pending`: permintaan aktif terbaru milik pemanggil memakai bentuk objek yang sama dengan item pada `host_queue` (atau `null`).
  - `host_queue`: antrean FIFO permintaan aktif (`pending` / `acknowledged`) khusus untuk host; selalu array kosong `[]` bagi non-host.
  - `context_text` dan `speaker_name` bertipe `string | null`: bernilai `null` pada permintaan umum tanpa `segment_id` maupun ketika server belum menyimpan ringkasan teks segmen tersebut (klien tidak mengirim teks subtitle tepercaya ke server).

```json
{
  "data": {
    "room_id": "00000000-0000-4000-8000-000000000101",
    "context_id": "ipa_wujud",
    "bot_identity": "rs-bot-00000000-0000-4000-8000-000000000101",
    "server_now": "2027-01-03T02:00:13Z",
    "room_epoch": 2,
    "speaker_epoch": 7,
    "last_seq": 44,
    "active_speaker_id": "00000000-0000-4000-8000-000000000301",
    "status": "text_only",
    "reason": "no_supported_sign",
    "participants": [
      {
        "id": "00000000-0000-4000-8000-000000000301",
        "display_name": "Pengajar Contoh",
        "role": "host"
      },
      {
        "id": "00000000-0000-4000-8000-000000000302",
        "display_name": "Peserta Contoh",
        "role": "participant"
      }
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
    ],
    "repeat": {
      "my_pending": null,
      "host_queue": [
        {
          "request_id": "00000000-0000-4000-8000-000000000801",
          "requester_id": "00000000-0000-4000-8000-000000000302",
          "requester_name": "Peserta Contoh",
          "segment_id": "00000000-0000-4000-8000-000000000202",
          "context_text": null,
          "speaker_name": null,
          "status": "pending",
          "created_at": "2027-01-03T02:00:12Z",
          "acknowledged_at": null,
          "closed_at": null
        }
      ]
    }
  },
  "request_id": "00000000-0000-4000-8000-000000000603"
}
```

## Tiga event penerjemahan

| Topic | Payload minimum | Perilaku browser |
| --- | --- | --- |
| `rs.caption.final` | `segment_id`, `seq`, `text_id`, `spoken_end_at`, `speaker_id`, `speaker_epoch`, `mode`. `seq` dan `speaker_epoch` mengikuti metadata event. | Tampilkan teks Indonesia dari `text_id` begitu caption diterima. `mode: null` berarti hasil pencarian isyarat masih menunggu. |
| `rs.animation.plan` | `segment_id`, `library_version`, `rig_version`, `starts_at`, `expires_at`, `cues`. Tiap cue memuat `clip_id`, `at_ms`, `duration_ms`, dan `transition_ms`. | Cocokkan dengan caption lewat `segment_id`. Putar hanya `clip_id` yang disetujui di manifest library dan kompatibel dengan rig. Jika klip hilang atau versi tidak kompatibel, gunakan fallback teks dan posisi netral. |
| `rs.status` | `status`, `speaker_id`, `epoch`, `reason`, dan `segment_id` (`string \| null`). `epoch` selalu sama dengan `room_epoch`. `segment_id` diisi untuk status per segmen dan `null` untuk status tingkat room. | Untuk status `text_only` pada segmen, pertahankan subtitle, kembalikan avatar ke posisi netral, dan tampilkan **Teks ditampilkan**. Jika ucapan gagal dikenali, sampaikan gangguan tanpa membuat subtitle. |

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

## Contoh 4. Pergantian pembicara (A ke B)

Ketika pembicara aktif berganti dari peserta A (`speaker_epoch: 7`) ke peserta B (`speaker_epoch: 8`) pada `room_epoch` yang sama, browser membatalkan cue dari epoch lama dan memproses event baru.

```json
{
  "schema_version": 1,
  "event_id": "00000000-0000-4000-8000-000000000006",
  "room_id": "00000000-0000-4000-8000-000000000101",
  "room_epoch": 2,
  "speaker_epoch": 8,
  "seq": 46,
  "topic": "rs.caption.final",
  "sent_at": "2027-01-03T02:01:02Z",
  "data": {
    "segment_id": "00000000-0000-4000-8000-000000000205",
    "seq": 46,
    "text_id": "Apakah es mencair termasuk perubahan wujud",
    "spoken_end_at": "2027-01-03T02:01:01Z",
    "speaker_id": "00000000-0000-4000-8000-000000000302",
    "speaker_epoch": 8,
    "mode": null
  }
}
```

## Keputusan final (Issue #3)

- Disepakati oleh Farros (PM/AI), Ilham (Full-Stack), dan Iqbal (Frontend): `identity = <user_uuid>` untuk peserta, `rs-bot-<room_id>` untuk bot, `room_epoch` & `host_id` dari server, `speaker_epoch` & `seq` dari bot.
- Snapshot menyertakan `context_id`, `participants` dengan `role`, serta `repeat` (`my_pending`, `host_queue`, status `pending | acknowledged | closed`).
- `t_rel_ms` dihapus dari v1; heartbeat bot tiap 2 detik dengan timeout browser 6 detik; `mode: null` saat menunggu; `segment_id: null` untuk status tingkat room; `data.epoch === room_epoch`.
