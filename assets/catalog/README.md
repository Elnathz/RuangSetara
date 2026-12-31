# Katalog BISINDO

Daftar kosakata, sumber dataset, izin penggunaan, ragam, kualitas, status tinjauan dan versi. Data mentah tidak di-commit. Jangan menandai entri sebagai tervalidasi jika belum ada bukti.

Versi 0.2.0 memuat 70 istilah Umum dan masing-masing 10 istilah untuk IPA, Matematika, dan PTI. PTI mencakup perangkat keras dan perangkat lunak. Sepuluh entri PTI masih berstatus `planned`. Jangan menerbitkan gerakan sebelum tinjauan makna dan aset.

Gunakan `context_ids` untuk kosakata aktif dan `readable_context_ids` saat memproses ruang atau aset yang sudah tersimpan. Konteks lama `db_basic` tidak memiliki istilah bidang dalam katalog baru. Pertahankan identitas lama dan gunakan teks bila tidak ada aturan umum yang disetujui.

## Uji materi Live dan Studio

Gunakan kalimat berikut sebagai contoh, lalu uji kalimat baru dari penutur lain. Simpan rekaman dan hasil pengenalan di luar Git.

| Materi | Contoh ucapan | Makna yang perlu diperiksa |
| --- | --- | --- |
| IPA | Es mencair menjadi air. Air yang membeku tidak berubah menjadi gas. | Arah perubahan wujud dan kata “tidak” |
| Matematika | Persegi panjang dengan panjang enam dan lebar dua memiliki luas dua belas satuan persegi. | Nama bangun, kedua ukuran dan luas |
| PTI | Keyboard dan mouse adalah perangkat keras. Sistem operasi bukan aplikasi. | Kedua kategori dan kata “bukan” |

1. Buat pertemuan baru untuk setiap materi. Pastikan pilihan bawaan Umum dan periksa kembali konteks setelah bergabung. Ucapkan contoh bergantian dengan peserta kedua.
2. Unggah rekaman yang sama ke Studio dengan konteks yang sesuai. Periksa konteks setelah muat ulang, urutan subtitle, waktu pemutaran dan nama istilah. Jangan gunakan pratinjau sebagai bukti pemrosesan.
3. Periksa subtitle untuk angka dan negasi secara terpisah dari WER. Misalnya, “12” dan “dua belas” setara secara makna. Jangan setujui gerakan hanya karena subtitle benar.
4. Pisahkan hasil per materi, kondisi normal dan bising, serta sebelum dan sesudah transmisi LiveKit. Catat jumlah kata acuan dan kesalahan. Untuk Live, ukur waktu dari akhir ucapan sampai subtitle terlihat di penerima. Target internal WER normal di bawah 15%, WER bising di bawah 25% dan median Live di bawah 1.500 ms.
