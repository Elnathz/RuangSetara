# Product Requirements Document (PRD) RuangSetara

**Platform Pembelajaran Inklusif Berbasis BISINDO Otomatis**

- Ditujukan: Tim Pengembang dan Dosen Pembimbing
- Kompetisi: ITC 9.0, Kategori Mahasiswa, Sektor Pendidikan
- Versi: 2.3, Konteks pendidikan dan hybrid library
- Tanggal revisi: 27 Desember 2026
- Target MVP dan video demo: 8 Januari 2027, batas internal 9 Januari; rencana pengumpulan 10 Januari 2027 (konfirmasi tenggat resmi panitia)

## Daftar Isi

- [1. Gambaran Umum Produk](#1-gambaran-umum-produk)
- [2. Fitur dan Ruang Lingkup yang Dikerjakan](#2-fitur-dan-ruang-lingkup-yang-dikerjakan)
- [3. Alur Penggunaan Produk](#3-alur-penggunaan-produk)
- [4. Batasan dan Ketentuan Penggunaan](#4-batasan-dan-ketentuan-penggunaan)
- [5. Prioritas Pengembangan dan Kriteria Penerimaan](#5-prioritas-pengembangan-dan-kriteria-penerimaan)
- [6. Pembagian Ruang Lingkup Tim](#6-pembagian-ruang-lingkup-tim)
- [7. Rencana Pengembangan hingga Pengumpulan](#7-rencana-pengembangan-hingga-pengumpulan)
- [8. Visualisasi Alur dan Rancangan Antarmuka](#8-visualisasi-alur-dan-rancangan-antarmuka)

## 1. Gambaran Umum Produk

### 1.1 Latar Belakang

Pembelajaran melalui pertemuan daring dan video memungkinkan pengajar menyampaikan materi dari berbagai tempat. Namun, sebagian besar isi penjelasan masih disampaikan melalui suara. Bagi peserta Tuli yang menggunakan Bahasa Isyarat Indonesia (BISINDO), suara dan teks saja belum tentu memberikan pengalaman belajar yang setara. Pengajar juga tidak selalu menguasai bahasa isyarat atau memiliki akses terhadap juru bahasa isyarat pada setiap kegiatan pembelajaran.

Hambatan serupa terjadi ketika siswa atau mahasiswa menerima video pembelajaran yang sebelumnya telah dibuat. Video tersebut mungkin dapat diakses oleh semua peserta, tetapi cara penyampaian informasinya belum tentu dapat dipahami oleh setiap orang. Ketergantungan siswa pada pengajar untuk membuat versi materi yang aksesibel turut membatasi kesempatan belajar secara mandiri.

RuangSetara dirancang untuk menjawab kedua situasi tersebut dengan menerjemahkan ucapan bahasa Indonesia menjadi subtitle dan gerakan BISINDO melalui karakter manusia tiga dimensi (avatar 3D). Pengajar tetap dapat menyampaikan materi dengan cara yang biasa digunakan, sedangkan peserta menentukan cara menerima informasi berdasarkan kebutuhannya. Sistem tidak mewajibkan adanya akun sekolah, kelas permanen, atau perubahan terhadap cara pengajar mengelola administrasi pembelajaran.

### 1.2 Tujuan dan Posisi Produk

RuangSetara adalah aplikasi web pembelajaran inklusif yang menyediakan penerjemahan ucapan bahasa Indonesia menjadi visual BISINDO secara otomatis, baik ketika kegiatan pembelajaran berlangsung secara langsung maupun ketika pengguna memproses materi audiovisual. Produk ini memiliki dua layanan utama dalam satu akun dan satu platform.

| Layanan | Fungsi utama | Hasil yang diterima pengguna |
| --- | --- | --- |
| RuangSetara Live | Pertemuan video untuk pembelajaran, diskusi, konsultasi akademik, atau tutorial. | Tayangan pembicara atau materi, suara, subtitle, dan avatar 3D BISINDO yang mengikuti ucapan pembicara aktif. |
| RuangSetara Studio | Mengolah video atau audio pembelajaran dari perangkat pengguna. | Materi yang dapat diputar kembali dengan subtitle dan visual BISINDO yang sinkron serta dapat diatur sesuai preferensi. |

Tujuan produk adalah memperluas akses belajar dalam ruang bersama, mengurangi ketergantungan terhadap penyesuaian manual setiap materi, dan mendukung partisipasi peserta tanpa memisahkan siswa Tuli dari siswa dengar. RuangSetara dapat dipakai sebagai sarana pendamping pembelajaran yang telah menggunakan platform lain, bukan sebagai pengganti sistem administrasi sekolah.

Kedua layanan menggunakan kemampuan penerjemahan yang sama. Live membutuhkan respons cepat karena pengguna sedang berinteraksi, sedangkan Studio dapat memproses materi terlebih dahulu dan mengutamakan peninjauan serta sinkronisasi hasil. Keberhasilan produk ditentukan oleh keterpahaman dan keterpakaian terjemahan, bukan jumlah menu. RuangSetara tidak diposisikan sebagai pengganti penuh juru bahasa isyarat.

### 1.3 Target Pengguna

| Kategori pengguna | Kebutuhan dan manfaat utama |
| --- | --- |
| Pengajar (guru, dosen, tutor) | Menjelaskan materi dalam pertemuan tanpa mengatur setiap gerakan avatar secara manual, atau mengubah video miliknya menjadi materi aksesibel. |
| Siswa Tuli dan kurang dengar | Mengikuti penjelasan melalui BISINDO dan subtitle, bertanya dalam ruang yang sama, dan mengolah materi mandiri. Jika P1 tersedia, pengguna BISINDO dapat menyampaikan isyarat terbatas menjadi teks. |
| Siswa dengar | Mengikuti pembelajaran melalui suara, teks, dan video dan tetap dapat mengaktifkan avatar apabila diinginkan dan belajar bersama teman Tuli. |
| Peserta dengan hambatan bicara | Menyampaikan pertanyaan atau tanggapan melalui chat dan permintaan giliran tanpa wajib berbicara. Jika menggunakan BISINDO, dapat mencoba BISINDO-to-Text terbatas pada P1. |
| Pembelajar mandiri | Memproses video atau audio pendidikan yang dimiliki atau diizinkan untuk digunakan, tanpa harus menjadi anggota suatu kelas atau mengadakan pertemuan. |

RuangSetara ditujukan untuk semua jenjang pendidikan, yaitu SD, SMP, SMA/SMK, dan perguruan tinggi. Jenjang tersebut merupakan konteks penggunaan, bukan jenis akun. Untuk versi kompetisi, contoh pembelajaran difokuskan pada percakapan kelas umum dan tiga paket materi sederhana: IPA Perubahan Wujud Benda, Matematika Bangun Datar, dan Informatika Dasar Basis Data. Pengujian awal sebaiknya melibatkan pengguna dewasa, sedangkan penggunaan oleh anak memerlukan pendampingan dan persetujuan yang sesuai.

### 1.4 Keunikan dan Pembeda Produk

Keunikan yang ditargetkan bukan keberadaan avatar 3D semata, melainkan kemampuan menyampaikan informasi dari ucapan baru dalam dua situasi pembelajaran yang berbeda. Guru dapat menjelaskan materi tanpa menyiapkan video isyarat terlebih dahulu, sementara mahasiswa dapat membuat versinya sendiri dari video yang telah tersedia. Keduanya menggunakan layanan penerjemahan yang konsisten. Smart Repeat Request atau Minta Ulang melengkapi Live dengan memberi peserta cara meminta penjelasan ulang berdasarkan bagian ucapan terakhir, tanpa harus menggunakan mikrofon atau mengetik ulang konteks.

| Aspek | Pertemuan dan pemutar video konvensional | RuangSetara |
| --- | --- | --- |
| Isi penjelasan | Umumnya melalui suara, video, dan pada sebagian layanan subtitle. | Menambahkan visual BISINDO yang dihasilkan dari ucapan pembicara. |
| Pembelajaran langsung | Menampilkan pembicara dan peserta. | Menampilkan pembicara, presentasi, subtitle, dan area avatar BISINDO di ruang yang sama. |
| Materi audiovisual | Video atau audio diputar sesuai sumber. | File dapat diolah menjadi materi dengan visual isyarat serta subtitle tanpa harus mengadakan pertemuan. |
| Pilihan akses | Bergantung pada fasilitas yang tersedia. | Pengguna dapat memilih avatar, ukuran tampilan, subtitle, dan suara tanpa mengubah pengaturan pengguna lain. |
| Permintaan penjelasan ulang | Peserta biasanya harus menyela atau menulis pertanyaan sendiri. | Peserta dapat meminta pembicara mengulang bagian penjelasan dengan konteks yang dikirim kepada host. |

Penerjemahan suara menjadi isyarat bukan teknologi yang sepenuhnya baru. Hear Me dan Let'sTalkSign Classroom telah menjadi pembanding pada PRD sebelumnya karena menawarkan pendekatan penerjemahan isyarat dan/atau aksesibilitas pendidikan. Oleh sebab itu, tim tidak akan mengklaim bahwa RuangSetara merupakan produk pertama atau satu-satunya. Pembeda yang diperlihatkan kepada juri harus didasarkan pada dua alur yang berjalan, penggunaan BISINDO yang relevan dengan pengguna Indonesia, pengalaman pemakaian, dan hasil pengujian nyata. Referensi pembanding untuk ditinjau kembali dalam proposal: hearme.id, letstalksign.org/lts/products/clsrmteach.php, dan pernyataan WFD/WASLI tentang avatar bahasa isyarat di wfdeaf.org.

### 1.5 Perubahan Ruang Lingkup

Berdasarkan kesepakatan tim, pengembangan sistem manajemen pembelajaran (Learning Management System atau LMS) dihentikan. Seluruh pengguna berinteraksi melalui ruang pertemuan yang berdiri sendiri dan Studio. Tidak ada kelas permanen yang perlu dibuat sebelum kegiatan belajar dapat berlangsung.

| Dihilangkan dari versi sebelumnya | Pengganti atau penyesuaian |
| --- | --- |
| Kelas permanen, pengelompokan mata pelajaran, anggota kelas, kode keanggotaan. | Ruang pertemuan mandiri dengan tautan atau kode per sesi. |
| Jadwal, pengumuman, dan materi dalam kelas, perpustakaan berdasarkan kelas. | Jadwal dan riwayat pertemuan pada akun, serta koleksi video pribadi di Studio. |
| Publikasi video ke kelas dan izin berdasarkan keanggotaan. | Hasil pribadi secara bawaan. Berbagi tautan kepada pengguna yang diberi izin merupakan fitur pendukung. |
| Akun pengajar dan siswa sebagai peran teknis tetap. | Satu jenis akun pengguna. Peran host dan peserta mengikuti pertemuan yang diakses. |

Perubahan ini tidak menghilangkan Live atau Studio. Smart Repeat Request sederhana diprioritaskan sebagai bagian dari Live. Perekaman, koreksi hasil, ekspor MP4, berbagi berizin, pemulihan kata sandi, panel admin, dan pengelolaan kuota menyeluruh tetap menjadi pengembangan pendukung setelah alur inti dapat digunakan. Tugas, nilai, kuis, ujian, absensi akademik, dan administrasi kurikulum tidak termasuk ruang lingkup.

## 2. Fitur dan Ruang Lingkup yang Dikerjakan

Bagian ini menjelaskan perilaku produk bagi pengguna, ketentuan pemakaian, dan kondisi ketika proses tidak dapat dijalankan. Pilihan framework, database, layanan pertemuan, pengenalan suara, AI, pengembangan gerak 3D, dan alat bantu pemindahan gerak ditentukan dalam Technical Design Document (TDD) setelah uji kelayakan. PRD menetapkan hasil, prioritas, dan batas penerimaan, bukan cara membangun setiap komponen.

### 2.1 Akun, Profil, dan Hak Akses

#### 2.1.1 Registrasi dan Akses Akun

Pengguna dapat mendaftar secara mandiri menggunakan nama, email, dan kata sandi. Setelah masuk, pengguna memperoleh akses ke Live dan Studio tanpa perlu didaftarkan oleh sekolah atau admin. Registrasi, masuk, keluar, serta pengelolaan profil dasar menjadi P0. Pemulihan kata sandi secara mandiri melalui email menjadi P1. Selama belum tersedia, pengguna memperoleh petunjuk menghubungi dukungan dan tidak melihat tombol pemulihan yang tidak berfungsi. Halaman informasi produk dapat diakses publik tanpa login.

Pengguna yang membuka tautan pertemuan sebelum masuk diarahkan untuk masuk atau mendaftar. Setelah berhasil, pengguna kembali ke pertemuan yang dituju, bukan harus mencari tautan kembali. Pengguna yang membuka tautan tidak valid, dibatalkan, telah berakhir, atau tidak diizinkan memperoleh penjelasan yang sesuai dan jalan kembali ke beranda.

#### 2.1.2 Profil dan Preferensi Aksesibilitas

Pengguna dapat mengubah nama, foto profil, dan pilihan aksesibilitas. Avatar dan subtitle diaktifkan secara bawaan saat membuka Live atau pemutar Studio. Pengguna dapat menyesuaikan karakter, memperbesar area isyarat, mengatur ukuran subtitle, serta menampilkan atau menyembunyikan visual sesuai kebutuhan. Pengaturan tersebut hanya memengaruhi pengalaman pengguna yang bersangkutan dan dapat digunakan kembali pada sesi berikutnya.

Pengguna tidak wajib mengungkap status disabilitas, diagnosis, asal sekolah, atau jenjang pendidikannya untuk mengakses fitur. Informasi mata pelajaran atau jenjang dapat digunakan pada judul dan deskripsi materi, bukan sebagai syarat hak akses.

#### 2.1.3 Peran dan Hak Akses

| Peran | Hak akses utama |
| --- | --- |
| Pengguna terdaftar | Membuat pertemuan, bergabung sebagai peserta, menjadwalkan, mengakses Studio dan mengelola hasil miliknya. |
| Host pertemuan | Buat, mulai, ubah atau batalkan jadwal miliknya, kelola akses pertemuan dan giliran, tanggapi Minta Ulang, dan akhiri sesi. Perekaman mengikuti persetujuan dan prioritas fitur. |
| Peserta pertemuan | Bergabung lewat undangan, mengikuti penjelasan, berbicara sesuai giliran, menggunakan chat atau Minta Ulang, dan mengatur tampilan pribadi. Tidak dapat mengakhiri sesi untuk semua orang. |
| Pemilik materi Studio | Mengunggah, meninjau, memutar, menghapus, dan jika tersedia mengekspor atau memberikan akses berbagi atas hasil miliknya. |
| Admin operasional | Menangani status layanan, akun, dan kegagalan melalui mekanisme operasional yang aman. Panel admin mandiri merupakan P1. Tidak otomatis berhak membuka materi privat. |
| Pengunjung | Melihat informasi produk dan halaman masuk atau daftar, tidak dapat membuka pertemuan atau materi privat tanpa izin. |

Peran host diberikan kepada pembuat pertemuan tersebut, bukan kepada kategori akun pengajar. Pengguna yang menjadi host dalam satu pertemuan dapat menjadi peserta dalam pertemuan lainnya. Pemilik materi Studio tidak harus menjadi host atau pengajar. Hak akses harus diperiksa berdasarkan pertemuan dan materi yang diminta, termasuk ketika tautan dibuka langsung.

### 2.2 Beranda dan Navigasi Utama

#### 2.2.1 Beranda Pengguna

Beranda menonjolkan dua tindakan utama, yaitu memulai atau mengikuti pertemuan melalui RuangSetara Live dan mengolah video atau audio melalui RuangSetara Studio. Pengguna dapat menempelkan kode pertemuan atau membuat pertemuan dari beranda. Jadwal mendatang, riwayat pertemuan terakhir, dan status proses Studio ditampilkan sesuai kebutuhan. Informasi kuota pribadi hanya ditampilkan jika pengelolaan kuota P1 tersedia.

Beranda tidak memuat daftar kelas, pengumuman akademik, penilaian, atau statistik yang tidak membantu kedua alur utama. Navigasi memungkinkan pengguna berpindah ke Live, jadwal dan riwayat, Studio, serta akun dan pengaturan aksesibilitas.

#### 2.2.2 Informasi Produk dan Bantuan

Halaman publik menjelaskan fungsi Live dan Studio, cara menggunakan layanan, cakupan penerjemahan, serta pilihan aksesibilitas. Pengguna memperoleh jalur yang jelas untuk mendaftar, masuk, memulai pertemuan, atau mengolah file setelah masuk. Informasi batas penggunaan dapat dilihat sebelum mengambil tindakan yang menyebabkan proses gagal.

Bantuan singkat disediakan di dekat alur yang memerlukan penjelasan, seperti izin perangkat, cara mengaktifkan avatar, persyaratan unggahan, dan status isyarat yang tidak tersedia. Website tidak menampilkan menu tambahan yang belum dapat digunakan.

### 2.3 RuangSetara Live

#### 2.3.1 Pembuatan dan Penjadwalan Pertemuan

Pengguna dapat membuat pertemuan langsung atau menjadwalkannya untuk waktu mendatang. Judul pertemuan wajib diisi untuk membantu peserta mengenali tujuan kegiatan, misalnya Pembahasan IPA: Perubahan Wujud Benda. Pertemuan terjadwal memuat tanggal dan waktu mulai, dengan estimasi durasi dan deskripsi singkat sebagai informasi tambahan. Host dapat mengubah atau membatalkan jadwal yang belum dimulai.

Setiap pertemuan menghasilkan kode dan tautan unik yang dapat dibagikan melalui aplikasi komunikasi lain. Tautan mengarah kepada satu sesi tertentu dan bukan undangan untuk menjadi anggota suatu kelas. Host dapat memulai pertemuan secara manual pada waktu yang diinginkan. Peserta dapat melihat judul dan status kegiatan sebelum bergabung. Tidak diperlukan pengelompokan mata pelajaran, keanggotaan tetap, ataupun pembuatan materi sebelumnya.

Pada pembuatan pertemuan, host dapat memilih konteks materi dari empat pilihan pada 2.5.2a. Default Umum. Konteks dikunci ketika sesi aktif; judul bebas tidak otomatis menebak topik.

#### 2.3.2 Bergabung dan Persiapan Pertemuan

Peserta membuka tautan atau memasukkan kode melalui halaman Live, masuk ke akun jika diperlukan, lalu melihat halaman persiapan. Halaman tersebut menampilkan nama pertemuan, kondisi kamera dan mikrofon, serta pilihan untuk mengaktifkan atau menonaktifkan perangkat sebelum masuk. Peserta yang tidak memberikan izin kamera dapat menggunakan chat dan mengikuti tayangan, sedangkan akses mikrofon diperlukan apabila ingin berbicara.

Sebelum host memulai sesi, peserta memperoleh informasi bahwa pertemuan belum aktif dan dapat menunggu atau kembali ke beranda. Pertemuan dibatasi pada 10 peserta secara bersamaan termasuk host. Apabila ruang penuh, sistem menolak peserta tambahan dengan informasi yang jelas. Peserta yang terputus dapat mencoba masuk kembali selama pertemuan masih aktif, kodenya valid, dan tersisa kapasitas.

#### 2.3.3 Tampilan dan Kendali Ruang Pertemuan

Area utama menampilkan video pembicara atau layar yang dibagikan. Area visual BISINDO diletakkan di samping materi agar tangan, wajah, dan gerak tubuh avatar tetap terlihat. Subtitle menampilkan ucapan yang sedang diproses. Identitas pembicara, daftar peserta, serta status pertemuan diperlihatkan dengan jelas. Peserta tidak perlu berpindah ke halaman atau aplikasi lain untuk melihat gerakan isyarat.

| Kendali | Perilaku yang diharapkan |
| --- | --- |
| Kamera dan mikrofon | Pengguna memilih mengaktifkan atau menonaktifkan perangkat miliknya. Perubahan izin atau kegagalan perangkat diberi informasi yang relevan. |
| Berbagi layar | Pengguna yang diizinkan dapat menampilkan slide atau layar. Satu materi utama ditampilkan pada satu waktu agar visual tidak membingungkan. |
| Daftar peserta | Pengguna melihat peserta yang bergabung dan pembicara aktif. Host dapat mengeluarkan peserta yang mengganggu sesuai kebutuhan. |
| Keluar dan akhiri | Peserta keluar dari ruang tanpa mengakhiri sesi. Host dapat mengakhiri pertemuan untuk seluruh peserta dengan konfirmasi. |
| Tampilan aksesibilitas | Avatar, subtitle, suara, dan ukuran visual diatur secara pribadi. Perubahan tidak menonaktifkan akses peserta lain. |

Pada layar seluler, materi, avatar, dan subtitle dapat disusun secara vertikal atau melalui pilihan tampilan yang mempertahankan keterbacaan. Tombol komunikasi tetap dapat dijangkau. Perubahan orientasi atau keadaan jaringan tidak boleh menyebabkan avatar menutupi isi penjelasan tanpa pilihan penyesuaian.

#### 2.3.4 Penerjemahan BISINDO secara Langsung

Ketika pengajar atau peserta yang menjadi pembicara aktif menyampaikan ucapan bahasa Indonesia, sistem mengenali ucapan, menampilkan subtitle, memilih padanan BISINDO yang didukung berdasarkan konteks, dan menyusun gerakan avatar secara otomatis. Pengajar tidak diwajibkan memilih gerakan satu per satu atau menguasai bahasa isyarat untuk menjalankan penerjemahan.

Versi pertama mengutamakan satu pembicara aktif pada satu waktu. Host dapat mengarahkan giliran berbicara. Saat pembicara berganti, informasi pembicara dan bagian penjelasannya harus mengikuti pergantian tersebut agar hasil tidak bercampur. Apabila suara bertumpang tindih atau ucapan terlalu tidak jelas, sistem mengutamakan isi yang dapat dikenali dan memberi status bila penerjemahan tidak dapat dilanjutkan secara andal.

Real-time pada produk berarti penerjemahan diproses selama sesi dengan jeda yang terukur, bukan tanpa jeda. Indikator pada panel avatar menjelaskan kondisi yang sebenarnya agar pengguna tidak salah mengira tampilan sedang macet. Ketika pembicara berhenti, avatar menyelesaikan gerak yang masih relevan lalu kembali pada posisi netral. Bila terjemahan tertunda secara berlebihan, sistem mendahulukan informasi terbaru dan memberi status, tanpa memutar rangkaian gerak lama seolah-olah mengikuti ucapan baru. Jika layanan terjemahan terganggu, pertemuan masih dapat dilanjutkan melalui suara, video, dan chat sejauh layanan pertemuan tersedia.

| Indikator penerjemahan Live | Arti bagi pengguna |
| --- | --- |
| Mendengarkan... | Sistem menerima ucapan pembicara aktif dan menunggu potongan ucapan yang dapat dipahami. |
| Menyusun isyarat... | Ucapan dikenali dan padanan gerak sedang disiapkan. |
| Menampilkan isyarat | Avatar sedang menyampaikan bagian yang memiliki padanan. |
| Teks ditampilkan | Padanan isyarat tidak tersedia atau tidak andal. Subtitle tetap ditampilkan jika ucapan dikenali. |
| Menunggu ucapan | Tidak ada ucapan baru yang sedang diproses. Avatar berada pada posisi netral. |
| Terjemahan terganggu | Ucapan atau gerak tidak dapat diproses. Pengguna dapat mengikuti komunikasi lain dan melihat tindakan berikutnya. |

#### 2.3.5 Subtitle dan Kendali Avatar

Subtitle menggambarkan ucapan pembicara dalam bahasa Indonesia, sedangkan visual avatar menyampaikan padanan BISINDO yang tersedia. Kedua keluaran saling melengkapi, tetapi tidak diasumsikan memiliki susunan kata yang identik. Subtitle menampilkan hasil yang dapat dikenali dan tidak boleh diisi dengan ucapan palsu ketika audio tidak tersedia.

Pengguna dapat memilih karakter pria atau wanita, mengatur ukuran avatar, memperbesar area tangan dan wajah, menyesuaikan ukuran subtitle, serta mengaktifkan atau menonaktifkan tampilan visual. Pilihan karakter tidak mengubah makna atau sumber terjemahan. Pengguna yang memilih tidak melihat avatar tetap berada dalam pertemuan yang sama.

#### 2.3.6 Komunikasi dan Partisipasi

Peserta dapat berkomunikasi melalui mikrofon, chat teks, dan fitur angkat tangan. Host melihat permintaan giliran dan dapat memberi kesempatan berbicara. Pertanyaan tertulis dapat dibaca oleh pengajar dan dijawab dalam sesi yang sama sehingga peserta yang tidak menggunakan suara tetap dapat berpartisipasi.

Chat pada versi pertama digunakan untuk diskusi dalam pertemuan, bukan sistem pesan permanen atau pengumuman sekolah. Percakapan tidak otomatis menjadi materi Studio ataupun bagian dari rekaman. Penerjemahan BISINDO-to-Text dari kamera menjadi pengembangan P1 terbatas pada Live. Penerjemahan kalimat BISINDO kompleks dan keluaran suara menjadi P2, bukan target wajib kompetisi. Alur penggunaan dijelaskan pada 2.3.10.

#### 2.3.7 Smart Repeat Request (Minta Ulang)

Smart Repeat Request merupakan kendali aksesibilitas P0 di dalam Live. Peserta yang kesulitan mengikuti penjelasan dapat menekan tombol Minta Ulang tanpa perlu menyalakan mikrofon, menghentikan pertemuan, atau menuliskan ulang kalimat yang tidak dipahaminya. Fitur dapat digunakan semua peserta, tanpa menunjukkan status disabilitas.

1. Peserta menekan Minta Ulang ketika bagian penjelasan perlu diulang. Jika tersedia, permintaan menyertakan potongan subtitle terakhir yang telah selesai dan waktu serta nama pembicara. Jika belum tersedia teks, permintaan umum tetap dapat dikirim.
2. Host menerima pemberitahuan visual di ruang pertemuan dengan konteks ucapan dan nama peminta. Peserta memperoleh status Permintaan dikirim. Permintaan berulang dari peserta yang sama pada bagian yang sama tidak membuat tumpukan pemberitahuan.
3. Host memilih Tanggapi, menyampaikan ulang atau menyederhanakan penjelasan, kemudian menandai permintaan selesai. Peserta memperoleh status Ditanggapi. Ucapan baru diproses melalui jalur penerjemahan yang sama seperti ucapan lainnya.
4. Host dapat menutup permintaan setelah menanganinya. Permintaan yang masih tertunda tidak menghalangi peserta mengikuti sesi. Konteks permintaan hanya digunakan dalam sesi aktif dan tidak otomatis menjadi riwayat atau rekaman permanen.

Fitur ini berbeda dari Angkat Tangan karena menyertakan konteks bagian yang perlu dijelaskan kembali. Fitur tidak otomatis menjeda pertemuan, memaksa guru mengulang, atau menghasilkan penjelasan baru menggunakan AI. Pemutaran ulang visual secara pribadi dari buffer ucapan, pengelompokan otomatis banyak permintaan, dan analisis pemahaman menjadi pengembangan lanjutan.

#### 2.3.8 Perekaman Pertemuan (Fitur Pendukung)

Perekaman merupakan target setelah Live dan Studio dapat digunakan. Jika tersedia, host dapat memulai atau menghentikan rekaman secara manual, dengan pemberitahuan yang jelas dan persetujuan yang sesuai sebelum bagian yang direkam. Indikator rekaman terlihat oleh seluruh peserta. Pertemuan berlangsung tanpa perekaman secara bawaan. Peserta yang tidak bersedia direkam dapat mematikan kamera atau mikrofon dan berinteraksi melalui chat, atau memilih tidak mengikuti bagian yang direkam.

Jika P1 tersedia, rekaman dibuat secara lokal melalui browser host, dengan tayangan pembicara atau layar yang dibagikan dan audio yang telah diizinkan. Rekaman bukan gabungan semua kamera peserta dan tidak mewajibkan perekaman atau rendering avatar pada server. Host dapat melihat hasil rekaman, lalu mengirimnya secara otomatis ke Studio miliknya setelah berhenti dan bila ukuran serta durasinya memenuhi batas unggah. Jika pengiriman terputus, sumber lokal dapat diunggah kembali sejauh hasil tersedia. Host meninjau hasil di Studio sebelum membagikan atau mengunduh. Kegagalan perekaman tidak mengakhiri pertemuan. Pilihan teknologi komunikasi dan cara menangkap sumber yang diizinkan dibahas dalam TDD.

#### 2.3.9 Jadwal dan Riwayat Pertemuan

Pengguna dapat melihat pertemuan yang dibuat, dijadwalkan, atau pernah diikuti dari akunnya. Informasi minimal memuat judul, tanggal, peran, dan status kegiatan. Pertemuan yang berakhir tidak dapat dimasuki kembali menggunakan tautan lama. Host dapat membuat pertemuan baru apabila ingin mengulangi sesi.

Riwayat tidak berarti bahwa isi percakapan, kamera, atau rekaman tersimpan secara otomatis. Jika perekaman dilakukan secara sah dan berhasil, host melihat hasil pada Studio. Peserta lain hanya dapat mengakses materi yang secara eksplisit dibagikan dan diizinkan. Data riwayat dapat dihapus dari tampilan sendiri tanpa menghapus data milik pengguna lain.

#### 2.3.10 BISINDO-to-Text dan Komunikasi Dua Arah (P1/P2)

BISINDO-to-Text melengkapi Live agar peserta Tuli atau peserta dengan hambatan bicara yang menguasai BISINDO dapat menyampaikan tanggapan tanpa suara. Peserta lain juga dapat memakai fitur ini sesuai preferensi. P1 menargetkan pengenalan isyarat tunggal atau ungkapan pendek yang sudah didukung, bukan penerjemahan percakapan bebas. Target awal yang diusulkan adalah 10 entri pengenalan yang diverifikasi berdasarkan ketersediaan data dan uji pengguna. Target ini terpisah dari 100 entri koleksi animasi arah ucapan ke BISINDO.

Jika fitur tersedia, peserta secara sukarela memilih Isyarat ke Teks dan mengizinkan akses kamera. Peserta memulai dan menghentikan satu pengambilan isyarat, kemudian memperoleh pratinjau teks yang bisa diperbaiki atau dibatalkan. Setelah peserta mengonfirmasi Kirim, teks muncul sebagai pesan dari peserta tersebut pada chat Live dan dapat dibaca oleh host serta peserta lain. Host dapat menjawab memakai suara atau chat, dan ucapan yang didukung tetap diproses menjadi subtitle serta avatar BISINDO sesuai alur P0.

Jika gerak tidak dikenali, kamera tidak tersedia, atau hasil meragukan, sistem menjelaskan kondisi tersebut dan menawarkan chat biasa. Sistem tidak mengirim tebakan tanpa persetujuan. Tangkapan kamera hanya digunakan pada saat pengguna mengaktifkan fitur dan tidak otomatis menjadi rekaman, materi Studio, atau data pelatihan. P1 hanya dirilis jika data berizin, makna telah ditinjau bersama pengguna BISINDO, hasil dapat diuji pada lebih dari satu pengguna, dan Live serta Studio P0 stabil.

P2 mengembangkan pengenalan rangkaian isyarat dan kalimat yang lebih kompleks, termasuk unsur nonmanual serta konteks, kemudian BISINDO-to-Speech dengan teks terkonfirmasi sebelum dibacakan. P2 merupakan arah pengembangan setelah kompetisi, bukan janji penerjemahan bebas secara real-time.

### 2.4 RuangSetara Studio

#### 2.4.1 Unggah Video dan Audio

Studio dapat digunakan oleh siapa saja yang memiliki akun, baik pengajar, siswa, mahasiswa, maupun pembelajar mandiri. Pengguna tidak perlu membuat pertemuan terlebih dahulu. Pada halaman pengolahan, pengguna memilih file dari perangkat, mengisi judul materi, serta dapat menambahkan topik dan deskripsi untuk memudahkan pencarian di koleksi pribadi.

Format awal adalah MP4 untuk video serta MP3 dan WAV untuk audio yang memiliki ucapan berbahasa Indonesia. P0 menampilkan batas ukuran dan durasi sebelum unggah, tanpa mensyaratkan panel kuota pribadi. File tanpa ucapan yang dapat dikenali, file rusak, format yang tidak didukung, atau file yang melewati batas diberi informasi penyebab. Pengguna dapat memilih file pengganti tanpa membuat entri yang tidak diperlukan.

Pengguna bertanggung jawab mengunggah materi yang dimiliki atau memiliki izin pemrosesan. Materi hasil unggahan disimpan pribadi secara bawaan. Tidak ada kelas tujuan yang harus dipilih. Pengolahan video melalui tautan pihak ketiga, PDF, teks dokumen, dan presentasi yang tidak memiliki audio bukan bagian versi kompetisi.

Saat mengunggah, pengguna dapat memilih konteks materi yang sama dengan Live. Keterangan bebas tetap opsional. Hasil memuat label konteks dan versi library. Tidak ada kewajiban mengunggah PDF atau PPT.

#### 2.4.2 Pembentukan Visual BISINDO Otomatis

Sistem mengolah suara dari file, menghasilkan subtitle berbahasa Indonesia, memilih padanan BISINDO yang didukung, lalu membentuk rangkaian gerakan avatar yang sesuai dengan waktu penjelasan. Pengguna tidak melakukan pemilihan gerakan manual. File video mempertahankan tayangan asli, sedangkan untuk file audio pemutar menyediakan area avatar, subtitle, dan kontrol suara sebagai tampilan utama.

Studio menggunakan kemampuan penerjemahan yang sama dengan Live. Perbedaan utamanya adalah Studio dapat menyelesaikan satu materi terlebih dahulu dan memungkinkan pengguna meninjau hasil sebelum penggunaan lebih lanjut. Pengolahan Studio tidak diklaim berlangsung seketika. Waktu yang diperlukan dipengaruhi durasi file, isi ucapan, kondisi layanan, dan kapasitas pengolahan saat itu.

#### 2.4.3 Status dan Penanganan Proses

| Status | Informasi dan tindakan pengguna |
| --- | --- |
| Menunggu | File diterima dan menunggu giliran. Pengguna dapat kembali ke beranda atau melihat daftar materi. |
| Sedang diproses | Sistem sedang membentuk hasil terjemahan. Informasi kemajuan diberikan jika dapat dihitung secara andal. |
| Siap diputar | Materi dapat dibuka dan diperiksa. Bagian yang hanya memiliki teks ditandai secara wajar. |
| Gagal | Pengguna melihat penyebab yang dapat dipahami dan dapat mencoba ulang atau mengganti file. |

Pengguna boleh meninggalkan halaman setelah unggahan diterima. Status terbaru tersedia pada koleksi Studio. Apabila pengguna mengulangi proses, sistem menggunakan sumber yang telah tersimpan jika memungkinkan dan mencegah terciptanya banyak pekerjaan dari tindakan yang sama. Materi gagal tidak dianggap berhasil diterjemahkan. Penghapusan tugas atau sumber melepaskan data yang tidak lagi diperlukan. Pengelolaan kuota lengkap dan pembersihan otomatis berkala merupakan P1, tetapi penghapusan dasar dan perlindungan kapasitas layanan diperlukan sejak P0.

#### 2.4.4 Pratinjau dan Koreksi Hasil

Pengguna yang telah memperoleh hasil dapat membuka pratinjau untuk melihat kecocokan suara, teks, dan visual. Bagian yang tidak memiliki padanan isyarat ditampilkan sebagai subtitle apabila ucapan dikenali. Pratinjau bukan sertifikasi bahwa hasil terjemahan tepat secara keseluruhan.

Koreksi teks merupakan fitur P1. Pemilik materi dapat memperbaiki teks pada segmen yang salah dikenali dan meminta Proses ulang koreksi. Pemrosesan ulang menggunakan teks hasil koreksi untuk membentuk ulang padanan dan gerakan BISINDO pada segmen tersebut, tanpa mengenali suara ulang dan tanpa mengulang seluruh video. Jika perubahan memerlukan konteks, bagian yang berdekatan dapat disesuaikan hanya sejauh diperlukan untuk makna dan sinkronisasi. Segmen lain dipertahankan. Selama proses berlangsung, tampilkan status pembaruan dan jangan menyatakan hasil lama telah diperbaiki. Koreksi subtitle tidak otomatis menjamin tata bahasa BISINDO yang benar.

#### 2.4.5 Pemutar Materi Aksesibel

Pemutar menampilkan video asli, avatar BISINDO, subtitle, dan kontrol pemutaran. Pengguna dapat memutar, menjeda, mengatur volume, memilih posisi waktu, mengulang bagian tertentu, serta mengelola tampilan visual berdasarkan kebutuhan. Ketika waktu pemutaran berubah, subtitle dan gerakan avatar mengikuti bagian yang sesuai, bukan melanjutkan gerakan dari bagian sebelumnya.

Untuk file audio, tampilan utama berisi avatar dan subtitle tanpa menyediakan gambar video yang seolah-olah berasal dari sumber. Pilihan avatar dapat diganti tanpa mengolah ulang ucapan atau membuat video baru, sejauh kedua karakter sudah didukung. Hasil terjemahan tidak langsung ditempel permanen ke sumber pada tahap awal, sehingga pilihan tampilan tetap fleksibel.

#### 2.4.6 Koleksi Video, Berbagi, dan Pengunduhan

Semua hasil milik pengguna berada pada menu Studio, termasuk sumber unggahan dan rekaman miliknya apabila perekaman tersedia. Koleksi pribadi menampilkan judul, jenis sumber, durasi, tanggal, serta status pengolahan. Pengguna dapat mencari, membuka, memperbarui judul dan deskripsi, mencoba ulang proses gagal, serta menghapus hasil miliknya. Informasi kuota lengkap ditambahkan jika P1 tersedia.

Berbagi materi melalui tautan merupakan fitur pendukung. Jika diimplementasikan, pemilik mengaktifkan berbagi dan menentukan pengguna terdaftar yang diberi izin melihat. Tautan saja tidak memberikan hak membuka materi privat. Pemilik dapat mencabut izin. Pemirsa tidak dapat mengubah atau menghapus materi milik orang lain. Tidak ada mekanisme publikasi ke kelas atau perpustakaan institusi.

Pengunduhan MP4 dengan visual BISINDO serta subtitle yang menyatu ke dalam video merupakan fitur P1. Jika tersedia, pengguna memilih karakter dan menyiapkan hasil pada perangkat pengguna sejauh browser mendukung, dengan informasi kemajuan serta kegagalan yang jelas. Hasil MP4 dapat diputar di luar RuangSetara. File audio dapat diekspor dengan tampilan avatar dan subtitle. Pemilik menentukan izin unduh pada materi bersama. Tidak diperlukan penyimpanan permanen file gabungan pada server. Bila ekspor lokal tidak stabil atau perangkat tidak sanggup, pengguna masih dapat menonton hasil di Studio dan fitur ekspor tidak ditampilkan. Cara penggabungan gambar, suara, gerak dan format keluaran ditetapkan pada TDD setelah uji kelayakan.

### 2.5 Kualitas Visual BISINDO dan Aksesibilitas

#### 2.5.1 Karakter 3D

Produk menargetkan dua karakter manusia 3D semi-realistis atau stylized, satu pria dan satu wanita, dengan proporsi manusia dewasa yang wajar, bukan tampilan photorealistic. Karakter mengenakan pakaian polos dengan kontras jelas terhadap warna kulit tangan dan menggunakan rambut serta aksesori yang tidak menghalangi tangan, wajah, atau tubuh. Tangan dan setiap jari, arah telapak, posisi tubuh, gerak kepala, dan ekspresi nonmanual harus dapat dibedakan. Desain dibuat ringan agar dapat ditampilkan pada komputer dan ponsel, bukan mengejar detail fotorealistik.

Pengembangan dimulai dari satu avatar, kemudian avatar kedua menggunakan kerangka gerak bersama dengan susunan dan penamaan bagian tubuh serta sendi yang sama. Kedua karakter menggunakan satu koleksi gerak, bukan dibuatkan animasi terpisah. Perbedaan penampilan tidak boleh mengubah makna isyarat, keterbacaan, atau sinkronisasi. Bila karakter kedua belum lulus uji, stabilkan satu karakter terlebih dahulu dan jangan tampilkan pilihan yang belum berfungsi. Aset dan data gerak harus berizin, sedangkan rincian skeleton, rig, retargeting, format model, serta alat bantu animasi diputuskan melalui TDD.

#### 2.5.2 Cakupan dan Pendekatan Terjemahan

RuangSetara menggunakan BISINDO, bukan SIBI atau bahasa isyarat negara lain yang diperlakukan seolah-olah setara. BISINDO memiliki variasi regional, susunan bahasa, konteks, dan unsur nonmanual. Penerjemahan tidak cukup dilakukan dengan menggerakkan avatar sesuai urutan setiap kata dari subtitle.

Tim menetapkan satu ragam rujukan BISINDO yang relevan dengan data dan pengguna yang terlibat. Target pengembangan 100 entri unik, bukan syarat mengklaim seluruhnya tersedia. Rilis hanya entri yang memiliki sumber sah, padanan bahasa yang ditinjau, gerakan avatar yang diperiksa, dan manifest approved. Alias dan variasi avatar tidak dihitung ganda. Jika data terbatas, pertahankan ketiga paket dan laporkan kekurangan per paket; jangan mengisi celah dengan gerakan rekaan.

| Paket kosakata | Target unik | Daftar kebutuhan awal (belum menjadi isyarat approved) |
| --- | ---: | --- |
| Umum kelas | 70 | Sapaan, instruksi, pertanyaan, tanggapan, aktivitas, waktu, komunikasi dan Minta Ulang. |
| IPA: Perubahan Wujud Benda | 10 | padat, cair, gas, panas, dingin, mencair, membeku, menguap, mengembun, menyublim. |
| Matematika: Bangun Datar | 10 | persegi, persegi panjang, segitiga, lingkaran, sisi, sudut, luas, keliling, panjang, lebar. |
| Informatika: Dasar Basis Data | 10 | basis data, tabel, baris, kolom, data, tipe data, kunci utama, kunci asing, relasi, kueri. |
| Total | 100 | 70 umum + 10 + 10 + 10. Abjad A-Z (26) dan angka 0-10 (11) dilaporkan terpisah. |

Daftar di atas menjadi backlog kebutuhan, bukan daftar gerakan siap digunakan. PM dan reviewer dapat menyesuaikan 10 istilah di dalam masing-masing materi apabila tidak tersedia sumber yang sah atau istilah tidak cocok. Target tetap 100 unik; jumlah rilis boleh lebih kecil. Catat istilah, alias Indonesia, definisi singkat, contoh ujaran, konteks, sumber isyarat dan status review. Untuk satu istilah bermakna sama, gunakan satu ID dan satu hitungan. P0 tidak menambah materi keempat.

#### 2.5.2a Konteks pendidikan dan cara kerja NLP (P0)

Tidak perlu menyediakan buku, video pembelajaran, atau silabus terlebih dahulu. Tim menyiapkan **glosarium kecil per materi** (target di atas), bukan konten pembelajaran yang wajib diikuti guru. Guru/dosen tetap mengajar dengan materi mereka sendiri. Pada pembuatan Live atau unggahan Studio, pilih konteks Umum, IPA, Matematika, atau Basis Data (opsional, default Umum). Pilihan konteks tidak menciptakan kelas permanen. Host/pemilik memilih konteks sebelum proses mulai; peserta melihat label materi. Studio menyimpan konteks pada hasil dan tidak diam-diam mengubah interpretasi hasil lama.

NLP berfungsi untuk memahami potongan teks hasil STT dalam lingkup yang terbatas: mempertahankan makna dan negasi, mengenali alias/frasa, memilih konteks yang sesuai, lalu hanya memilih clip yang telah disetujui. Tidak melatih LLM atau menghasilkan animasi baru saat guru berbicara. Teks asli tetap tampil. Contoh: “Ini tabel mahasiswa” pada Basis Data dapat memetakan frasa ke padanan yang ditinjau. “Tabel” pada konteks lain tidak otomatis berarti tabel database. Jika hanya clip TABEL ditemukan tetapi keseluruhan ucapan tidak punya aturan valid, gunakan teks-only. Jangan menampilkan gerak sebagian seolah seluruh makna tersampaikan.

| Situasi pembelajaran | Hasil yang diinginkan |
| --- | --- |
| Guru IPA: “Es mencair.” | Teks persis ucapan; avatar hanya jika frasa/padanan dan urutan review-approved. |
| Guru matematika: “Luas persegi adalah sisi kali sisi.” | Subtitle mempertahankan relasi matematika; unsur “kali” dan rumus tidak boleh hilang. Jika tidak ada padanan yang sah, teks dan slide tetap terlihat. |
| Dosen Basis Data: “Primary key membedakan setiap baris.” | Alias primary key → konsep kunci utama pada konteks database; bukan otomatis gerak “kunci” fisik. Jika clip konsep/aturan tidak tersedia, tampil teks-only. |
| Guru IPA: “H dua O.” | Subtitle apa yang dikenali dari audio, dengan normalisasi H₂O hanya jika aturan notasi benar dan diuji. Bukan penerjemahan rumus kimia atau pengenalan gambar. Rumus dari slide tetap terlihat melalui screen share. |

#### 2.5.2b Hybrid untuk kualitas library avatar (P0)

Hybrid adalah proses offline membuat animasi yang dapat digunakan berulang, bukan fitur kamera mahasiswa. Video menyimpan lintasan, waktu, orientasi, dua tangan dan ekspresi; foto/frame membantu mengecek bentuk dan arah jari pada keyframe yang jelas. Landmark sequence memberi koordinat per frame. Gabungkan video/landmark baseline dan refinement gambar yang berpasangan atau referensi tangan yang benar-benar sepadan; jangan menyambung foto acak menjadi bahasa isyarat. Hasil di-retarget ke rig avatar, periksa visual dan makna dengan pengguna/reviewer BISINDO, baru publish ke library. Jika image refinement lebih buruk atau tidak layak haknya, pertahankan baseline yang lolos review. Isyarat dinamis tidak dapat digantikan satu foto tujuan akhir; bahkan bentuk statis perlu lokasi, orientasi dan unsur nonmanual yang relevan.

Kualitas avatar merupakan P0, termasuk uji bentuk tangan, pergerakan, ekspresi, kontinuitas, mesh crossing dan keterbacaan. Uji hybrid tidak membuktikan bahasa benar hanya karena error geometri turun. Kamera peserta untuk isyarat-ke-teks adalah jalur P1 terpisah, dengan foto/single-frame untuk kelas statis dan landmark sequence untuk kelas dinamis jika kelak diaktifkan.

#### 2.5.3 Ketika Isyarat atau Ucapan Tidak Tersedia

Jika ucapan berhasil dikenali tetapi tidak tersedia padanan BISINDO yang andal, sistem tidak menebak gerakan. Pengejaan huruf (fingerspelling) digunakan hanya untuk nama, singkatan, atau istilah pendek maksimal lima huruf, apabila bentuk huruf yang diperlukan telah diperiksa dan pengejaan sesuai konteks. Dalam Live, paling banyak satu istilah pendek per potongan ucapan, dan pengejaan dilewati apabila akan membuat isyarat tertinggal secara berlebihan. Angka 0-10 dapat disampaikan melalui bentuk angka yang tersedia. Aturan durasi gerak dan pengujian pengejaan ditentukan dalam TDD.

Jika syarat pengejaan tidak terpenuhi atau istilah terlalu panjang, avatar kembali ke posisi netral pada bagian tersebut dan subtitle tetap tampil. Status Teks ditampilkan menjelaskan bahwa padanan tidak tersedia. Apabila ucapan tidak dapat dikenali, tampilkan status yang sesuai tanpa mengarang isi. Tidak boleh ada gerakan acak atau rangkaian pengejaan seluruh kalimat yang ditampilkan seolah-olah merupakan BISINDO yang sah.

Materi dengan cakupan isyarat sebagian tetap dapat diputar, tetapi pengguna harus dapat membedakan bagian yang memiliki visual dan bagian yang hanya memiliki teks. Pengguna dapat meminta pembicara menyampaikan ulang atau mencari penjelasan lain. Produk tidak menjamin akses penuh untuk setiap topik, ragam daerah, kecepatan bicara, dan kondisi suara, serta tidak menggantikan peran juru bahasa isyarat untuk situasi yang memerlukan interpretasi profesional.

#### 2.5.4 Aksesibilitas Antarmuka

Tampilan menggunakan kontras teks yang jelas, label tombol yang mudah dipahami, pemberitahuan visual, navigasi konsisten, dan kontrol yang dapat diakses dengan keyboard sejauh relevan. Status tidak hanya dibedakan menggunakan warna atau suara. Avatar tidak menutupi isi slide dan peserta dapat memperbesar visual isyarat. Tata letak tetap terbaca pada komputer dan perangkat seluler, termasuk ketika ukuran subtitle diperbesar.

Preferensi aksesibilitas bersifat pribadi. Pengguna dengan kebutuhan yang berbeda tidak dipisahkan dalam pertemuan atau akun khusus. Desain tidak menganggap bahwa semua peserta Tuli menggunakan bahasa isyarat yang sama atau semua peserta memerlukan avatar. Umpan balik pengguna menjadi dasar pengaturan posisi, keterbacaan, dan cara sistem menyampaikan batas penerjemahan.

### 2.6 Notifikasi, Privasi, dan Pengelolaan Layanan

#### 2.6.1 Notifikasi dan Informasi Aktivitas

Informasi penting mencakup jadwal yang berubah atau dibatalkan, pertemuan belum mulai atau penuh, pemrosesan selesai atau gagal, serta status izin berbagi. Notifikasi dasar dapat ditampilkan langsung pada halaman dan daftar aktivitas. Pemberitahuan tambahan di dalam aplikasi dikerjakan setelah alur inti berjalan. Integrasi email pengingat, pesan eksternal, atau sistem notifikasi kompleks tidak diperlukan untuk versi pertama.

#### 2.6.2 Privasi dan Hak Penggunaan

RuangSetara hanya menyimpan informasi yang diperlukan untuk menjalankan akun, pertemuan, dan pengolahan materi. Suara untuk penerjemahan langsung tidak otomatis disimpan sebagai rekaman permanen. Materi Studio bersifat pribadi secara bawaan dan aksesnya diperiksa setiap kali diminta. Ketika pengguna menghapus sumber, hasil subtitle, data gerak, dan hasil terkait yang bukan lagi diperlukan ikut dibersihkan sesuai aturan penyimpanan. Pencabutan izin berbagi berlaku untuk akses berikutnya, tetapi tidak dapat menarik file yang sebelumnya telah diunduh secara sah.

Sebelum merekam, host harus memastikan pemberitahuan dan persetujuan yang diperlukan, khususnya apabila kegiatan melibatkan anak. Video yang diunggah tidak boleh digunakan untuk pelatihan sistem, publikasi, atau pengembangan koleksi isyarat tanpa persetujuan yang sesuai. Akun juri menggunakan data ilustratif dan materi contoh yang memiliki izin, bukan data anak atau rekaman privat peserta.

#### 2.6.3 Admin dan Penanganan Kendala

P0 memerlukan kemampuan tim memantau dan menangani kegagalan aplikasi melalui mekanisme operasional yang aman, termasuk saat penyimpanan mendekati batas. Panel admin khusus untuk akun, statistik, pekerjaan gagal, kuota, dan laporan menjadi P1. Akses operasional dibatasi pada informasi yang benar-benar diperlukan dan tidak memberi hak membuka materi privat tanpa alasan dan izin yang sesuai.

Website harus memberi respons yang dapat dipahami ketika internet terputus, kode tidak valid, perangkat tidak diizinkan, kapasitas penuh, file tidak sesuai, atau proses terjemahan gagal. Pengguna memperoleh tindakan lanjutan yang relevan, bukan halaman kosong, tombol tanpa fungsi, atau keberhasilan palsu. Detail pengamanan dan pengelolaan teknis menjadi bagian TDD.

## 3. Alur Penggunaan Produk

### 3.1 Alur RuangSetara Live

| Tahap | Aktivitas host | Aktivitas peserta dan hasil |
| --- | --- | --- |
| 1. Persiapan | Masuk, buat pertemuan langsung atau jadwal, bagikan kode atau tautan. | Masuk ke akun, buka undangan, lihat informasi sesi, siapkan kamera/mikrofon. |
| 2. Pelaksanaan | Mulai sesi, nyalakan mikrofon, bagikan layar bila diperlukan. | Masuk ke ruang yang sama dan mengikuti suara, video, subtitle, serta avatar BISINDO. |
| 3. Diskusi | Atur giliran, jawab pertanyaan, dan tanggapi Minta Ulang dengan menjelaskan kembali bagian yang diminta. | Gunakan suara, chat, angkat tangan atau Minta Ulang. Terima status tanggapan tanpa keluar dari pertemuan. |
| 4. Penutupan | Akhiri sesi. Jika P1 rekam tersedia dan disetujui, hasil lokal dikirim ke Studio. | Keluar dan melihat riwayat pertemuan. Tidak ada keanggotaan kelas yang terbentuk. |

Host tidak perlu membuat kelas permanen atau menyiapkan materi sebelum sesi berlangsung. Ucapan baru menjadi masukan utama penerjemahan saat Live berjalan. Peserta dapat mengikuti pembelajaran meskipun tidak memiliki akun dengan peran siswa atau status disabilitas yang ditentukan.

### 3.2 Alur RuangSetara Studio

1. Pengguna masuk ke akun dan membuka Studio.
2. Pengguna memilih video atau audio yang berhak diproses, mengisi judul, lalu mengunggah file.
3. Sistem memeriksa format, durasi, dan ukuran file serta ketersediaan layanan. File sesuai masuk ke antrean pengolahan. Pemeriksaan kuota pribadi lengkap hanya jika P1 tersedia.
4. Sistem mengenali ucapan dan menghasilkan subtitle serta rangkaian gerak BISINDO sesuai bagian waktu materi.
5. Pengguna membuka hasil dari koleksi pribadi, memilih karakter yang tersedia dan menonton ulang bagian yang diperlukan. Bagian tanpa padanan disampaikan melalui teks apabila memungkinkan.
6. Jika fitur pendukung telah selesai, pengguna dapat mengoreksi teks, berbagi dengan akun yang diizinkan, atau meminta file MP4 untuk diputar di luar website.

### 3.3 Contoh Skenario Penggunaan

Skenario pertama adalah pembelajaran langsung. Guru SMP membuat pertemuan berjudul Perubahan Wujud Benda dan membagikan tautan. Saat guru menjelaskan sambil berbagi slide, sistem menampilkan BISINDO yang didukung dan indikator status. Siswa yang melewatkan penjelasan tentang perubahan wujud menekan Minta Ulang, lalu host menerima konteks ucapan terakhir dan menandai permintaan selesai setelah menjelaskan kembali. Ucapan baru diterjemahkan dalam sesi yang sama. Siswa dengar dapat menggunakan suara, sedangkan siswa lain menggunakan avatar, subtitle, atau chat sesuai kebutuhannya. Tidak ada pengelolaan kelas sebelumnya.

Skenario kedua adalah pembelajaran mandiri. Seorang mahasiswa Tuli memperoleh video penjelasan dari dosen melalui kanal yang diizinkan. Mahasiswa mengunggah video tersebut ke Studio tanpa meminta dosen membuat pertemuan. Setelah pengolahan selesai, mahasiswa membuka hasil, menyesuaikan tampilan avatar dan subtitle, lalu mengulang bagian yang sulit dipahami. Materi tetap berada di akun mahasiswa. Jika terdapat istilah yang belum memiliki isyarat, sistem menyampaikan subtitle dan tidak menampilkan gerakan yang tidak sesuai.

Skenario ketiga adalah alur P1 apabila stabil. Host memilih merekam tayangan dan audio yang telah disetujui secara lokal dari browser. Hasil yang memenuhi batas file dikirim ke Studio dengan alur unggah yang sama. Host meninjau hasil, lalu dapat memberi akses atau menyiapkan MP4 lokal apabila fungsi tersebut tersedia.

## 4. Batasan dan Ketentuan Penggunaan

### 4.1 Kapasitas dan Penyimpanan Versi Pertama

Batas berikut merupakan target versi kompetisi untuk empat anggota tim, bukan hasil pengujian kapasitas atau jaminan performa produksi. Angka prioritas diuji sebelum rilis. TDD menetapkan batas operasional layanan dan teknik pengendalian kapasitas, termasuk kondisi ketika perangkat atau server tidak mampu menerima tugas tambahan.

| Komponen | Batas awal yang diusulkan | Pertimbangan |
| --- | --- | --- |
| Peserta per ruang Live | 10 orang termasuk host. | Membatasi beban kamera, suara, koneksi, dan pengujian. |
| Durasi unggahan atau rekaman per bagian | 10 menit. | Menghindari proses panjang yang memblokir antrean. |
| Ukuran unggahan | 150 MB per file. | Menjaga waktu unggahan dan penyimpanan terkendali. |
| Penyimpanan pribadi (P1) | Usulan 500 MB per akun apabila tersedia. | Kuota dan dashboard penggunaan lengkap ditunda. P0 tetap memiliki perlindungan kapasitas layanan. |
| Pekerjaan Studio | Satu proses aktif per akun, lainnya menunggu. | Membatasi beban proses berulang secara bersamaan. |
| File ekspor (P1) | Diunduh dari perangkat pengguna jika ekspor lokal didukung. | Tidak menyimpan salinan gabungan MP4 secara permanen pada server. |

P0 mewajibkan validasi format, ukuran maksimal 150 MB dan durasi maksimal 10 menit per file, batas satu pekerjaan aktif per akun, penghapusan materi oleh pemilik, serta penolakan unggahan ketika kapasitas layanan tidak mencukupi. Tim perlu memantau penyimpanan dan membersihkan file gagal atau sementara yang sudah tidak diperlukan, termasuk secara manual pada tahap awal. P1 mencakup perhitungan kuota pribadi usulan 500 MB, informasi penggunaan, pembersihan terjadwal, dan pengelolaan kuota. Tidak ada janji penyimpanan tanpa batas. Data yang dibagikan tidak perlu disalin untuk setiap pemirsa.

Batas 10 menit berlaku pada file atau satu bagian rekaman, bukan lama pertemuan. Bila fitur rekam lokal tersedia dan mencapai batas durasi, rekaman dihentikan dengan informasi yang jelas dan pertemuan tetap berlangsung. Rekaman di atas 150 MB tidak otomatis dikirim ke Studio. Materi panjang dapat dibagi menjadi beberapa bagian.

### 4.2 Efisiensi Pengolahan dan Pengelolaan Data

Kedua layanan berbagi sumber kemampuan penerjemahan. Dalam Live, satu ucapan pembicara aktif diproses satu kali untuk menghasilkan data yang dapat diterima oleh peserta dalam ruang tersebut, bukan menerjemahkan ulang untuk setiap peserta. Pengaturan karakter dilakukan pada tampilan pengguna sejauh memungkinkan agar tidak membebani pengolahan secara tidak perlu.

Dalam Studio, sumber video atau audio dipertahankan bersama informasi waktu, subtitle, dan rangkaian visual isyarat. Pemutaran ulang serta perubahan karakter tidak membutuhkan penerjemahan ulang seluruh materi. Rekaman sumber dan ekspor gabungan P1 diutamakan terjadi pada perangkat pengguna, bukan menjadi pekerjaan render server. Pekerjaan Studio perlu dibatasi agar Live tetap dapat berlangsung saat kedua jenis aktivitas berjalan bersamaan.

Tim memperkirakan kebutuhan berdasarkan jumlah pertemuan bersamaan, peserta, ukuran sumber, durasi proses, dan biaya layanan. P0 harus menjaga kapasitas minimum dan menghapus data yang tidak lagi diperlukan. Pembersihan berkala otomatis serta kuota lengkap dapat dikerjakan setelah alur inti stabil. Pilihan layanan pertemuan yang siap pakai dan layanan penyimpanan akan diputuskan dalam TDD berdasarkan uji kapasitas, biaya, izin dan reliabilitas. PRD tidak menetapkan vendor atau mengasumsikan aplikasi telah berfungsi dengan teknologi tertentu.

### 4.3 Batasan Versi Kompetisi

Kedua layanan harus dapat menyelesaikan alur utamanya pada materi yang sesuai dengan cakupan bahasa awal. RuangSetara tidak menjanjikan terjemahan sempurna untuk setiap topik, dialek, suara ramai, atau banyak pembicara sekaligus. Pengguna tetap dapat menggunakan subtitle, chat, dan pilihan tampilan ketika isyarat tidak tersedia. Produk mendukung aksesibilitas sebagai alat bantu, bukan menggantikan juru bahasa isyarat secara menyeluruh.

Di luar ruang lingkup versi kompetisi adalah LMS, kelas permanen, tugas, penilaian, kuis, ujian, absensi sekolah, pengumuman kelas, rapor, pembayaran, penyimpanan materi institusi, integrasi platform pertemuan lain, pengenalan kalimat BISINDO kompleks dari kamera dan BISINDO-to-Speech, serta pengolahan dokumen tanpa audio (analisis PDF/PPT, OCR dan ekstraksi istilah otomatis adalah P2). Fitur ini kelak hanya membantu menyarankan konteks dan istilah untuk ditinjau, bukan prasyarat NLP atau sumber isyarat otomatis. BISINDO-to-Text terbatas adalah P1 bersyarat, tidak termasuk cakupan minimum P0. Dukungan untuk seluruh varian BISINDO, seluruh mata pelajaran, kapasitas peserta besar, dan video berdurasi panjang menjadi arah potensial setelah kualitas dasar terbukti.

## 5. Prioritas Pengembangan dan Kriteria Penerimaan

### 5.1 Pembagian Prioritas Fitur

| Prioritas | Ruang lingkup | Ketentuan |
| --- | --- | --- |
| P0 - Live | Akun dasar, ruang pertemuan, kode/tautan, jadwal, kamera/mikrofon, berbagi layar, chat, angkat tangan, Minta Ulang sederhana, penerjemahan ucapan baru, subtitle, avatar, indikator status dan riwayat. | Jalur implementasi pertama. Pertemuan, penerjemahan, dan permintaan ulang harus menyelesaikan alur utuh. |
| P0 - Studio | Unggah MP4, MP3, WAV, validasi 150 MB dan 10 menit, status proses, terjemahan otomatis, koleksi pribadi, pemutar sinkron, karakter, fallback, dan penghapusan dasar. | Jalur inti kedua. Mulai dengan satu karakter stabil dan satu mesin penerjemahan bersama. |
| P0 - Konteks dan library avatar | Selector konteks Live/Studio, glosarium 70+10+10+10, resolver terkontrol, hybrid offline image + landmark sequence, retarget, review dan fallback. | Satu library dan rig stabil; rilis hanya approved, tidak mengejar target angka dengan data palsu. |
| P1 - Pendukung | Perekaman lokal dan pengiriman ke Studio, koreksi per segmen, ekspor MP4 lokal, berbagi berizin, notifikasi tambahan, lupa kata sandi, panel admin, dashboard kuota 500 MB, pembersihan otomatis, dan BISINDO-to-Text terbatas di Live. | Dikerjakan hanya setelah P0 stabil. Tidak boleh mengalihkan sumber daya dari dua alur utama. |
| P2 - Lanjutan | Pengulangan visual pribadi dari buffer, pengelompokan otomatis permintaan ulang, pembacaan chat dengan suara, BISINDO-to-Text kalimat kompleks, BISINDO-to-Speech, perluasan kosakata dan ragam BISINDO, kapasitas, serta fitur aksesibilitas lanjutan. | Tidak dijanjikan sebagai hasil kompetisi. |

P0 Live dan P0 Studio merupakan dua fungsi pokok, dengan Smart Repeat Request sederhana dan indikator status sebagai bagian wajib Live. Pengembangan memprioritaskan Live untuk membuktikan penerjemahan real-time, dan Full-Stack serta Frontend menyiapkan Studio secara paralel. Kedua avatar ditargetkan memakai satu kerangka gerak bersama, tetapi satu karakter yang lulus uji didahulukan. P1, termasuk BISINDO-to-Text terbatas, tidak boleh menggantikan pembuktian dua jalur tersebut. Jika waktu tidak cukup, PM dan tim membekukan P1 sebelum finalisasi proposal.

### 5.2 Kriteria Penerimaan Produk

| Area pengujian | Kriteria yang harus dibuktikan |
| --- | --- |
| Akun dan hak akses | Akun baru dapat masuk, membuat sesi atau unggah file, dan tidak dapat membuka materi pribadi orang lain tanpa izin. |
| Akses Live | Host membuat tautan/kode, peserta masuk setelah autentikasi, sesi dapat dimulai dan diakhiri. Kode tidak valid, sesi belum aktif, penuh, atau selesai menghasilkan respons yang sesuai. |
| Pertemuan | Uji dengan 10 peserta termasuk host. Kamera/mikrofon, berbagi layar, chat, angkat tangan, pergantian pembicara, keluar dan masuk kembali diuji. |
| Terjemahan Live | Ucapan baru yang didukung menghasilkan subtitle dan avatar tanpa pemilihan gerak manual. Indikator Mendengarkan, Menyusun isyarat, Menampilkan isyarat, dan Teks ditampilkan mencerminkan keadaan. Catat jeda, keterpahaman serta bagian tidak didukung. |
| Smart Repeat Request | Peserta menekan Minta Ulang tanpa mikrofon. Host menerima konteks ucapan atau permintaan umum jika teks belum ada. Uji permintaan duplikat, status dikirim dan ditanggapi, serta ucapan ulang menghasilkan terjemahan baru tanpa menghentikan sesi. |
| Cakupan dan fallback | Target 100 entri unik, A-Z dan angka 0-10 ditinjau bersama pengguna BISINDO. Uji istilah pendek yang layak dieja, istilah panjang tanpa padanan, serta ucapan gagal dikenali. Catat jumlah aktual yang lulus. |
| Studio | File baru dengan ucapan dikenali dapat diunggah dan diproses. Hasil dapat dibuka kembali dari akun pribadi. File invalid, tanpa ucapan, atau proses gagal ditangani dengan jelas. |
| Sinkronisasi pemutar | Subtitle dan avatar mengikuti waktu ucapan. Jeda, putar ulang, dan perpindahan waktu tidak menampilkan gerakan dari bagian sebelumnya. |
| Karakter dan aksesibilitas | Satu karakter semi-realistis harus stabil terlebih dahulu. Target karakter pria dan wanita menggunakan satu koleksi gerak pada kerangka bersama. Uji bentuk tangan, wajah, kontras baju, tampilan HP dan komputer, serta preferensi pribadi. |
| Data dan kestabilan | Validasi 150 MB dan 10 menit, status pekerjaan, penghapusan dasar, akses privat, penanganan kapasitas layanan, dan kegagalan jaringan diuji. Tidak ada tombol aktif tanpa fungsi. |
| P1 jika dirilis | Rekaman lokal dengan persetujuan masuk Studio, koreksi mengulang isyarat segmen tanpa STT ulang, tautan memeriksa izin, MP4 lokal bisa diputar, pemulihan akun aman, kuota dan cleanup diuji sesuai fitur yang benar-benar dirilis. Untuk BISINDO-to-Text P1, uji isyarat yang didukung dari beberapa pengguna, hasil meragukan, izin kamera, koreksi, konfirmasi sebelum dikirim, dan keadaan fitur dimatikan. |

Target hasil awal dinilai dengan masukan baru, bukan hanya video yang sudah disiapkan. Uji sekurang-kurangnya sepuluh ucapan pendek pada percakapan kelas dan ketiga topik (minimal dua ucapan baru per topik), percakapan umum, dan bagian di luar cakupan dengan lebih dari satu pembicara, beberapa file MP4 serta audio, satu permintaan Minta Ulang dengan konteks dan satu tanpa konteks, dan contoh istilah di luar cakupan. Catat jumlah entri yang tersedia, jumlah yang diuji, keberhasilan proses, keterpahaman, dan kasus gagal. Jumlah ini merupakan target internal, bukan hasil atau klaim akurasi.

**Gate tambahan konteks dan hybrid.** Uji keempat pilihan konteks, alias, istilah ambigu, negasi, rumus dan fallback. Buktikan satu clip approved berjalan dari input baru pada Live dan Studio, bukan hanya preview GLB. Bandingkan baseline video/landmark dengan image-refined pada frame yang sama, metrik geometris dan review manusia; dokumentasikan actual approved per paket dan kasus gagal. Target 100 tidak boleh menjadi klaim jumlah rilis.

### 5.3 Pengukuran Kualitas dan Validasi Pengguna

| Aspek | Bukti yang dikumpulkan |
| --- | --- |
| Makna dan cakupan | Pengguna BISINDO menilai keterpahaman isyarat pada contoh yang diuji. Catat bagian sesuai, tidak sesuai, dan tidak didukung. Keberadaan gerakan saja bukan bukti makna yang benar. |
| Jeda penerjemahan | Catat waktu dari potongan ucapan yang selesai dikenali hingga visual mulai tampil dan laporkan hasil beberapa percobaan. Target awal beberapa detik harus dikonfirmasi, bukan dijanjikan tanpa pengujian. |
| Sinkronisasi Studio | Periksa kecocokan bagian ucapan, subtitle, dan visual pada waktu awal, tengah, akhir, serta setelah perpindahan posisi pemutar. |
| Kegunaan dan kenyamanan | Amati apakah calon pengguna dapat bergabung, memilih visual, memahami status, meminta ulang, mengetahui tanggapan host, dan mengolah file tanpa pendampingan berlebihan. |
| Kestabilan dan sumber daya | Uji 10 peserta, kondisi jaringan, unggahan yang valid dan gagal, serta catat penggunaan penyimpanan dan lama pemrosesan. |

Guidebook ITC 9.0 mewajibkan validasi sederhana dengan minimal tiga calon pengguna melalui wawancara, survei, atau uji coba, dengan identitas kategori pengguna, pertanyaan, dan temuan. Tim disarankan melibatkan dua pengguna BISINDO dan satu pengajar sebagai komposisi minimum internal, serta peserta dengar bila memungkinkan. Pengujian oleh tim tidak menggantikan penilaian keterpahaman pengguna BISINDO. Belum ada hasil validasi yang diasumsikan dalam dokumen ini dan temuan asli akan dicantumkan pada proposal.

Pertanyaan validasi diarahkan pada hambatan sebelum penggunaan produk, apakah avatar dan indikator membantu memahami isi, apakah jeda mengganggu, apakah peserta dapat mengirim Minta Ulang dengan konteks yang tepat, apakah tanggapan host membantu, dan apakah Studio membantu belajar mandiri. Tim mencatat persetujuan, temuan, perbaikan, dan batas pengujian tanpa membuat data fiktif atau mengekspos informasi pribadi.

### 5.4 Kesesuaian dan Kesiapan ITC

ITC 9.0 kategori mahasiswa mewajibkan aplikasi web full-stack yang fungsional, interaktif, dinamis, lengkap dengan backend dan database. Sektor Pendidikan Digital mencakup perluasan akses belajar, manajemen sekolah, atau pengalaman pendidikan interaktif. RuangSetara berfokus pada perluasan akses belajar sehingga tidak diwajibkan menjadi LMS. Guidebook tidak mewajibkan jumlah fitur tertentu dan video demonstrasi harus memperlihatkan satu alur utama sampai tuntas.

| Aspek penilaian resmi | Implikasi untuk RuangSetara |
| --- | --- |
| Proposal: fungsionalitas 30%, inovasi 20%, analisis masalah dan target 15%. | Jelaskan alasan dua layanan, cakupan nyata BISINDO, bukti kebutuhan pengguna, dan perbedaan yang dapat ditunjukkan. |
| Video demo: demonstrasi fitur 35%, pengalaman pengguna 25%. | Perlihatkan ucapan baru saat Live menghasilkan avatar, kemudian input video baru di Studio. Utamakan alur utuh, bukan tur halaman. |
| Final: kualitas teknis dan pemahaman implementasi 40%, UI/UX dan fungsionalitas 25%, dampak 20%. | Uji stabilitas, makna, keamanan, dan performa sesuai kemampuan. Setiap anggota memahami pekerjaannya. |

Sumber: Guidebook ITC 9.0, hal. 2, 7-13 (nomor tercetak). Website harus orisinal, responsif, dapat diakses publik, dan bebas error atau fitur yang tidak berfungsi. Framework dan library diizinkan. Penggunaan AI sebagai bantuan pengembangan wajib dideklarasikan, dipahami, dan dimodifikasi oleh tim sesuai ketentuan guidebook. Untuk komponen AI produk, dataset, karakter, serta library pihak ketiga, tim mendokumentasikan fungsi, sumber, izin penggunaan, dan kontribusi asli. Jika ada ketentuan yang belum jelas, konfirmasi kepada panitia.

## 6. Pembagian Ruang Lingkup Tim

Pembagian pekerjaan tetap menggunakan empat peran tanpa nama anggota. Setiap peran memiliki penanggung jawab utama pada hasil tertentu. TDD dan WBS akan menjabarkan pilihan teknologi, ketergantungan, tugas rinci, dan anggota yang bertanggung jawab. Pengembangan dilakukan secara paralel dengan sasaran integrasi dini.

### 6.1 Project Manager, Backend, AI & 3D Engineer

Peran ini mengendalikan arah produk dan bertanggung jawab atas keseluruhan mesin penerjemahan serta animasi BISINDO. Bagian backend yang dimiliki adalah layanan penerjemahan, keluaran gerak, dan proses yang berkaitan langsung dengan kemampuan tersebut, bukan sistem akun, jadwal, pertemuan atau penyimpanan aplikasi.

- Mengunci daftar target 100 entri unik dan ragam rujukan, abjad, angka, aturan pengejaan, legalitas bahan, dan standar kualitas terjemahan bersama desainer serta calon pengguna.
- Menyiapkan pengenalan ucapan, pemilihan padanan isyarat, koleksi gerakan, transisi, dan sinkronisasi untuk Live dan Studio.
- Menyiapkan satu avatar semi-realistis terlebih dahulu dan avatar kedua dengan kerangka bersama, satu koleksi gerak, serta pemeriksaan jari, ekspresi, kontras pakaian, dan keterbacaan di perangkat.
- Menyediakan hasil yang bisa digunakan Frontend dan Full-Stack, termasuk konteks potongan ucapan, identitas pembicara, urutan waktu, subtitle, gerakan, indikator proses, serta kondisi fallback. Jika koreksi P1 tersedia, menyediakan pengolahan ulang segmen teks menjadi isyarat. Jika BISINDO-to-Text P1 dipilih, mengaudit data berizin, menguji pengenalan isyarat terbatas dengan pengguna berbeda, dan menyediakan hasil teks serta status ketidakpastian.
- Mengawasi prioritas, risiko, tenggat, keputusan ruang lingkup dan kesiapan seluruh integrasi dan memastikan setiap anggota memahami implementasinya.

Luaran utama: mesin penerjemahan kedua layanan, koleksi gerakan yang sah dan ditinjau, aset karakter, contoh hasil integrasi, serta catatan cakupan, jeda, dan keterpahaman yang terukur.

### 6.2 Full-Stack Engineer

Peran ini bertanggung jawab atas aplikasi inti, backend umum, database, komunikasi pertemuan, penyimpanan, dan deployment. Full-Stack memastikan kedua layanan berfungsi sebagai aplikasi yang dapat digunakan oleh pengguna nyata, tanpa mengambil kepemilikan mesin penerjemahan.

- Membangun akun, profil, autentikasi, hak akses, preferensi, beranda, jadwal, kode/tautan pertemuan, dan riwayat.
- Menangani ruang pertemuan, komunikasi audio/video, berbagi layar, chat, giliran, status peserta dan kapasitas, termasuk peristiwa Smart Repeat Request, deduplikasi, dan tanggapan host.
- Menangani penerimaan file, validasi 150 MB dan 10 menit, koleksi, status pekerjaan, penghapusan dasar, hak akses, perlindungan kapasitas, dan operasional minimum. Panel admin, lupa kata sandi, kuota penuh, serta cleanup otomatis hanya jika P1 siap.
- Mengintegrasikan mesin penerjemahan ke Live dan Studio dan mengelola peristiwa pergantian pembicara, hasil berdasarkan waktu, kekeliruan layanan, dan antrean.
- Jika P1 dipilih, mendukung pengiriman rekaman lokal ke Studio, koreksi per segmen, berbagi berizin, ekspor lokal, serta fungsi akun dan pengelolaan data lanjutan bersama peran terkait. Untuk BISINDO-to-Text P1, mengintegrasikan hasil terkonfirmasi ke chat Live tanpa menyimpan tangkapan kamera secara otomatis.
- Menyiapkan hosting, database, keamanan dasar, pengujian beban, operasional, dan akun juri yang dapat digunakan.

Luaran utama: web full-stack, pertemuan dan pemrosesan materi yang terintegrasi, pengelolaan data yang aman, serta lingkungan deployment yang bisa diakses. Peran ini bukan sekadar cadangan untuk mengerjakan seluruh fitur peran lain.

### 6.3 Frontend Engineer

Peran ini bertanggung jawab atas implementasi antarmuka dan integrasi visual yang langsung dirasakan pengguna. Frontend bekerja berdasarkan desain yang disepakati, menerima data dari Full-Stack, serta menampilkan hasil mesin AI dan 3D tanpa melakukan penerjemahan sendiri di sisi tampilan.

- Membangun halaman publik, registrasi/masuk, beranda, Live, jadwal dan riwayat, Studio, profil, serta pengaturan aksesibilitas.
- Membangun ruang persiapan dan pertemuan, tayangan pembicara atau layar, daftar peserta, chat, pengaturan perangkat, subtitle, panel avatar dengan status, tombol Minta Ulang dan pemberitahuan host.
- Mengintegrasikan aset karakter dan hasil gerak berdasarkan waktu, termasuk kondisi pembicara berganti, isyarat tidak tersedia, dan koneksi terganggu.
- Membangun halaman unggah, status pemrosesan, koleksi, pratinjau dan pemutar yang sinkron dan menghubungkan kontrol pemutaran dengan subtitle dan gerak avatar.
- Mengimplementasikan kontrol P1 yang siap, seperti koreksi, berbagi, perekaman dan ekspor lokal bersama Full-Stack. Jika BISINDO-to-Text P1 tersedia, menyediakan izin kamera, kendali mulai/berhenti, pratinjau teks, koreksi, konfirmasi, dan fallback chat. Menu yang belum siap tidak diaktifkan.
- Memastikan tampilan responsif, keterbacaan, kontras, penggunaan keyboard, status yang jelas, serta melakukan pengujian integrasi bersama Full-Stack.

Luaran utama: tampilan siap digunakan pada Live dan Studio, integrasi avatar 3D yang berfungsi sesuai keluaran mesin, dan pengalaman aksesibel pada komputer serta seluler.

### 6.4 UI/UX Designer & Documentation

Peran ini bertanggung jawab atas desain sesuai kebutuhan pengguna, riset, validasi, QA pengalaman pengguna, proposal, dokumentasi, dan rancangan presentasi. Fokus desain adalah cara peserta menerima penjelasan, berinteraksi, serta menggunakan Studio secara mandiri, bukan menambah halaman yang tidak diperlukan.

- Memetakan kebutuhan guru, dosen, siswa Tuli, peserta dengar, dan pengguna dengan hambatan bicara tanpa mengasumsikan kebutuhan semua pengguna sama.
- Menyiapkan rancangan alur, prototipe, komponen, avatar semi-realistis, subtitle, indikator proses, Minta Ulang, pemberitahuan host dan keadaan gagal bagi Frontend Engineer. Untuk BISINDO-to-Text P1, merancang serta menguji alur konfirmasi, hak memilih, dan kondisi pengenalan gagal bersama pengguna BISINDO.
- Menghubungi minimal tiga calon pengguna, menyusun pertanyaan, melakukan validasi dan mencatat temuan asli serta keputusan perbaikan.
- Mengelola skenario pengujian dan memeriksa keterbacaan, konsistensi, aksesibilitas, serta kelengkapan fungsi berdasarkan kriteria penerimaan. QA dilakukan bersama semua anggota.
- Menyusun proposal sesuai guidebook, deklarasi AI dan sumber aset, dokumentasi penggunaan, video demo 3-5 menit, serta alur pitching dan tanya jawab.

Luaran utama: desain yang siap dibangun, bukti validasi, hasil QA, proposal, video, dan bahan presentasi yang menggambarkan hasil nyata. Desainer tidak bertanggung jawab sendiri atas perbaikan bug implementasi.

### 6.5 Batas Kepemilikan dan Integrasi Antarperan

| Bagian | Pemilik utama | Koordinasi |
| --- | --- | --- |
| Terjemahan dan gerakan BISINDO, aset avatar | PM, Backend, AI & 3D | Full-Stack menerima hasil, Frontend menampilkan, dan UI/UX mengoordinasikan uji keterpahaman. |
| Akun, sesi, jadwal, database, file, deployment | Full-Stack | Frontend menggunakan layanan. PM menetapkan prioritas dan kebutuhan hasil. |
| Tampilan Live, Studio, pemutar dan integrasi visual | Frontend | Full-Stack menyediakan data, PM menyediakan gerak, dan UI/UX menyediakan desain. |
| Smart Repeat Request | Full-Stack | Frontend membangun aksi dan status. PM menyediakan konteks ucapan. UI/UX menguji manfaat dan keterbacaan. |
| Rekaman lokal, berbagi, koreksi, ekspor dan akun/kuota P1 | Full-Stack | PM menangani terjemahan per segmen dan mesin BISINDO-to-Text jika P1 dipilih. Full-Stack mengintegrasikan hasil, Frontend menangani kontrol, dan UI/UX memeriksa alur. |
| Desain, validasi, QA dan proposal | UI/UX & Documentation | Seluruh anggota memberi bukti hasil kerja dan melakukan uji sesuai kepemilikan. |

Risiko utama adalah penggabungan PM, backend terjemahan, AI, dan 3D pada satu peran. Pemilik mesin harus memberikan contoh hasil yang dapat diintegrasikan sejak awal, tidak menunggu seluruh kosakata atau dua avatar selesai. Full-Stack membangun pertemuan dan Studio secara paralel, Frontend menggunakan contoh hasil untuk menyiapkan tampilan dan sinkronisasi, sedangkan UI/UX memulai validasi tanpa menunggu produk lengkap.

Pertemuan singkat internal digunakan untuk mengatasi hambatan integrasi dan memastikan kemajuan terhadap P0. Keputusan lintas peran, perubahan scope, dan kebutuhan bantuan dicatat bersama. Rincian kontrak antarbagian, definisi data, perangkat, stack, dan penjadwalan per orang ditetapkan pada TDD serta WBS, bukan diperluas dalam PRD ini.

## 7. Rencana Pengembangan hingga Pengumpulan

### 7.1 Tahapan dan Target Pekerjaan

Keputusan pengguna 27 Desember: MVP dan video demo ditargetkan 8 Januari 2027, batas internal mutlak 9 Januari. Rencana pengumpulan 10 Januari; guidebook hal. 5 menyebut 6 Januari, hal. 6 menyebut 10 Januari pukul 23.59 WIB. Konfirmasi pengumuman resmi segera. Jika tanggal resmi 6 Januari, rilis kandidat 5 Januari menjadi batas aman tanpa P1.

| Periode | Fokus pekerjaan | Luaran dan gate |
| --- | --- | --- |
| 25-27 Des | Pekerjaan awal yang sudah tercatat WBS: audit sumber, PoC rig, UI, repo, kontrak awal. | Pertahankan status dan bukti pekerjaan sebelumnya; keputusan tiga paket dan 100 target dikunci. |
| 28-30 Des | Audit D1-D8, glosarium dan alias per konteks, pilih evidence video+image, baseline landmark/HaMeR, review klip pertama; integrasikan Live dan Studio paralel. | Gate G2: room lintas akun, repeat, file baru diproses minimal fallback; fixture kontrak bukan bukti bahasa. |
| 31 Des-2 Jan | Integrasi resolver dan minimal satu clip approved, Minta Ulang, Studio seek; validasi konteks dan review hybrid avatar. | G3: Live, Studio, Minta Ulang dengan input baru, fallback jelas. Jika gagal, bekukan P1. |
| 3-5 Jan | Uji 10 peserta, data privat, batas file, sync, input baru ≥10, pengguna ≥3, QA hybrid; RC, mulai rekam demo. | G4: release candidate; daftar approved per paket, bukti uji, proposal/video draft; siap jika deadline resmi 6 Jan. |
| 6-7 Jan | Perbaikan blocking P0, ulang regression, cek deploy, link dan akses juri. | P1 tetap frozen; maksimal satu hanya dengan persetujuan PM dan seluruh P0 lulus lebih awal, tanpa mengganggu demo. |
| 8 Jan | Target MVP stabil + video demo final, proposal, repo, akun juri, hosting. | Paket pengumpulan lengkap. Scope freeze. |
| 9 Jan | Batas maksimal demo dan MVP, final smoke dari perangkat eksternal, koreksi blocking saja. | Demo siap; tidak menambah fitur. |
| 10 Jan | Pengumpulan bila tanggal resmi terkonfirmasi. | Kirim sebelum batas resmi, pertahankan hosting. |

### 7.2 Risiko dan Ketentuan Jika Target Tidak Tercapai

| Risiko | Respons pengembangan |
| --- | --- |
| Kualitas dan kelengkapan koleksi BISINDO | Batasi ragam dan tiga paket materi, periksa izin aset, uji makna serta gerakan bersama pengguna, gunakan fallback teks yang jujur. |
| Jeda Live atau komunikasi 10 peserta tidak stabil | Uji integrasi awal, utamakan pembicara aktif tunggal, batasi beban pengolahan, ukur kapasitas nyata. Tunda P1 sebelum mengurangi kemampuan inti. |
| Studio gagal memproses file atau kurang sinkron | Mulai pengolahan file sejak awal dan prioritaskan format yang ditargetkan, status, pemutar dan sinkronisasi. Jangan mendahulukan MP4 ekspor. |
| Beban PM sekaligus AI dan 3D | Berikan satu hasil integrasi dini, audit target 100 entri, prioritaskan satu avatar semi-realistis dengan kerangka bersama. Full-Stack dan Frontend bekerja paralel. |
| Waktu atau kuota layanan tidak cukup | Konfirmasi tenggat resmi; siapkan kandidat 5 Januari sebagai antisipasi tanggal 6, ukur kapasitas, tolak unggahan saat kapasitas tidak memadai, kurangi P1 dan jangan menjanjikan kapasitas yang belum terbukti. |
| Ekspor atau rekam lokal tidak stabil | P1 tidak dirilis. Live dan pemutar Studio wajib tetap berfungsi. Tidak memindahkan beban ke render server secara terburu-buru. |
| Validasi dan akses pengguna terlambat | UI/UX mulai menghubungi calon pengguna pada fase awal. Gunakan wawancara atau uji coba terbatas yang nyata dan jangan merekayasa bukti. |

Jika setelah audit belum ada ucapan baru dengan gerakan bermakna atau target 100 entri belum layak, PM menetapkan daftar yang realistis berdasarkan data siap pakai, melaporkan target aktual, dan menyelesaikan satu karakter lebih dahulu. Jika pada 2 Januari kedua alur belum berjalan, seluruh P1 dibekukan dan tim memusatkan waktu pada Live, Studio, Minta Ulang dasar, indikator penerjemahan, serta fallback. Tidak boleh menggunakan animasi prarekaman yang seolah-olah menerjemahkan ucapan baru. Penambahan scope yang tidak mendukung bukti fungsi inti ditolak.

Apabila target P0 tetap tidak dapat dicapai, PM dan tim menentukan ruang lingkup rilis yang benar-benar berfungsi, menjelaskan keterbatasan secara jujur pada proposal dan presentasi, serta menghapus tombol yang tidak aktif. Pengurangan scope tersebut bukan alasan mengklaim dua alur sudah selesai. Keputusan dicatat sebelum berkas kompetisi difinalisasi.

### 7.3 Luaran Kompetisi dan Keberlanjutan

Luaran ITC meliputi website yang berfungsi dan dapat diakses publik, akun juri dengan data contoh yang aman jika login diperlukan, repositori GitHub yang dapat diakses panitia atau juri disertai riwayat commit dan README, proposal PDF, surat keaslian karya, serta video demo 3-5 menit yang dapat diakses. Proposal memuat judul, latar belakang, tujuan, solusi, teknologi dan alasan, analisis masalah, target pengguna, validasi minimal tiga calon pengguna, fitur unik, batasan, rancangan antarmuka, rencana pengembangan dan keberlanjutan, serta deklarasi AI. PRD internal ini bukan pengganti proposal resmi dan format proposal mengikuti guidebook.

Alur video demo memprioritaskan pertemuan yang dijalankan sampai selesai menggunakan ucapan baru, pembuatan tautan, peserta bergabung, penerjemahan, indikator panel avatar, dan satu permintaan Minta Ulang yang ditanggapi. Studio diperlihatkan melalui unggahan contoh baru dan hasil yang dapat diputar. Proses Studio yang memerlukan waktu dapat ditampilkan melalui pemotongan yang dijelaskan dengan jujur. P1 hanya diperlihatkan jika telah berjalan.

**Dasar riset dan peluang penggunaan.** Pedoman kelas daring Dikti untuk mahasiswa Tuli/HOH menekankan kebutuhan yang beragam (caption, juru tik, dan JBI), bukan satu solusi untuk semua. Studi Leton (2022) dengan 45 siswa Tuli SMP di Indonesia mengidentifikasi faktor visual, pemahaman dan pengalaman belajar matematika. Studi Choiriyan dkk. tentang bangun datar membahas tantangan komunikasi verbal dan tutor sebaya. Penelitian ilmu sains oleh peneliti ASL (2020) menunjukkan keterbatasan istilah sains, bukan bukti kosakata BISINDO tersedia. Panduan American Chemical Society menyarankan istilah teknis tertulis dan definisi, serta materi lebih awal jika memungkinkan. Studi Aprilia dan Nisa (2022) di tiga universitas Jawa Tengah mendeskripsikan variasi pola komunikasi mahasiswa Tuli dengan dosen. Karena itu, RuangSetara menggunakan visual materi + subtitle + isyarat yang disahkan, bukan avatar saja, dan menambahkan Minta Ulang serta chat. Sumber terinci TDD Lampiran B [E1-E6].

| Pengguna / pembeli potensial | Kebutuhan yang perlu divalidasi | Strategi pilot sesudah ITC |
| --- | --- | --- |
| Sekolah inklusif/SLB dan guru | Satu materi sederhana yang dapat diulang; pengajar dan peserta tidak dipisahkan. | Pilot kelompok kecil dengan izin sekolah dan orang tua bila anak; uji keterpahaman dan tugas belajar. |
| Perguruan tinggi, ULD dan dosen | Akses perkuliahan, istilah teknis, rekaman, permintaan klarifikasi. | Pilot satu topik dasar basis data, libatkan komunitas Tuli, pengajar dan JBI; ukur tugas, pemahaman, preferensi dan waktu koreksi. |
| Komunitas/tutor/pembelajar mandiri | Materi audiovisual privat, putar ulang, pengaturan pribadi. | Uji Studio; ukur penyelesaian unggah, pemahaman, waktu dan biaya pemrosesan. |

Ini hipotesis pasar, bukan bukti permintaan/penjualan. Pilot dan wawancara pembeli (sekolah, kampus/ULD) sebelum menentukan skema lisensi institusi, biaya dan SLA. Audit hak komersial setiap sumber (khususnya CC BY-NC) dan aset/model turunan. Jangan mengklaim pertama, menggantikan JBI atau mampu menerjemahkan seluruh kurikulum. Peserta dengan hambatan bicara tidak otomatis pengguna BISINDO; chat dan Minta Ulang dapat digunakan tanpa kamera/mikrofon.

Setelah kompetisi, tim dapat memelihara produk dengan memperluas ragam dan cakupan BISINDO secara bertahap melalui kerja sama pengguna dan pihak yang memahami bahasa isyarat. Penggunaan ulang pada sekolah, komunitas belajar, perguruan tinggi, dan tutorial mandiri menjadi jalur implementasi. Kapasitas, kontrol berbagi, penyimpanan, serta biaya layanan ditinjau berdasarkan penggunaan aktual. Keberlanjutan tidak bergantung pada pembangunan LMS karena kedua mode dapat digunakan secara independen pada kebutuhan pembelajaran yang sudah ada.

## 8. Visualisasi Alur dan Rancangan Antarmuka

### 8.1 Alur Penerjemahan BISINDO

Gambar 8.1 memperlihatkan bagaimana Live dan Studio menggunakan kemampuan penerjemahan yang sama. Masukan berasal dari ucapan pembicara aktif atau file audio/video, lalu STT, konteks yang dipilih, resolver glosarium dan library approved menghasilkan teks dan gerak sesuai waktu penjelasan. Library dibuat offline dengan hybrid video, landmark dan image refinement.

![Gambar 8.1. Alur penerjemahan ucapan menjadi visual BISINDO](assets/flow_engine.png)

*Gambar 8.1. Alur penerjemahan ucapan menjadi visual BISINDO*

Sistem memilih padanan yang didukung, atau melakukan fingerspelling terbatas untuk istilah pendek yang memenuhi aturan. Jika keduanya tidak tersedia, avatar netral dan teks tetap tampil sejauh ucapan dikenali. Hasil Live disampaikan bersama indikator status, sedangkan hasil Studio disimpan untuk pemutaran ulang.

### 8.2 Alur RuangSetara Live

Gambar 8.2 menampilkan pertemuan yang langsung dibuat atau dijadwalkan tanpa sistem kelas. Host membagikan kode atau tautan, peserta masuk menggunakan akun, kemudian mengikuti sesi dengan aksesibilitas pribadi.

![Gambar 8.2. Alur pertemuan inklusif mandiri dan perekaman opsional](assets/flow_live.png)

*Gambar 8.2. Alur pertemuan inklusif mandiri dan perekaman opsional*

Peserta dapat menekan Minta Ulang dengan konteks ucapan terakhir dan host menanggapi dalam sesi yang sama. Perekaman lokal adalah jalur P1 terpisah. Jika tersedia, disetujui dan memenuhi batas file, hasil dikirim ke Studio milik host. Pertemuan tetap dapat selesai tanpa perekaman.

#### 8.2.1 Alur Smart Repeat Request

Alur Minta Ulang pada Gambar 8.3 memperlihatkan permintaan peserta yang menyertakan konteks subtitle terakhir bila tersedia. Host menerima pesan, membahas kembali bagian yang diminta dengan ucapan baru dan menutup permintaan.

![Gambar 8.3. Alur Smart Repeat Request dan tanggapan host](assets/flow_repeat.png)

*Gambar 8.3. Alur Smart Repeat Request dan tanggapan host*

Tanpa teks yang dikenali, peserta masih dapat meminta pengulangan. Sistem tidak menghentikan pertemuan atau membuat penjelasan otomatis.

### 8.3 Alur RuangSetara Studio

Gambar 8.4 memperlihatkan pengolahan video atau audio secara mandiri. Pengguna memeriksa syarat file, mengunggah, menunggu proses, dan membuka hasil dalam koleksi pribadi.

![Gambar 8.4. Alur pengolahan materi audiovisual melalui Studio](assets/flow_studio.png)

*Gambar 8.4. Alur pengolahan materi audiovisual melalui Studio*

Pemrosesan menghasilkan subtitle dan visual yang selaras dengan sumber. P0 memeriksa format, ukuran, durasi, serta ketersediaan layanan. Koreksi per segmen, berbagi berizin dan ekspor MP4 lokal merupakan P1. Materi tidak otomatis dipublikasikan.

### 8.4 Rancangan Antarmuka RuangSetara

Mockup berikut adalah rancangan awal v2.2 yang dipertahankan sebagai referensi visual. Desain Figma/implementasi perlu menambahkan selector konteks dan label hasil sesuai 2.5.2a; mockup belum menyatakan perubahan itu sudah diimplementasikan.

Rancangan konsep menggunakan avatar semi-realistis dan pakaian kontras. Pose bukan contoh isyarat terverifikasi dan visual bukan bukti animasi telah berfungsi. Kontrol P1 hanya dirilis jika lulus uji. Mockup menampilkan alur P0 dan beberapa kontrol opsional, bukan rancangan lengkap BISINDO-to-Text P1.

#### 8.4.1 Beranda dan RuangSetara Live

![Gambar 8.5. Contoh beranda dengan akses langsung ke Live dan Studio](assets/mock_dashboard.png)

*Gambar 8.5. Contoh beranda dengan akses langsung ke Live dan Studio*

Beranda menempatkan Live dan Studio sebagai dua tindakan utama, tanpa kelas permanen.

![Gambar 8.6. Contoh ruang pertemuan inklusif RuangSetara Live](assets/mock_live.png)

*Gambar 8.6. Contoh ruang pertemuan inklusif RuangSetara Live*

Live menampilkan indikator status dan Minta Ulang. Host dapat menanggapi permintaan berisi konteks ucapan. Mulai Rekam adalah kontrol P1.

#### 8.4.2 Pengolahan dan Pemutar RuangSetara Studio

![Gambar 8.7. Contoh halaman unggah video atau audio di Studio](assets/mock_upload.png)

*Gambar 8.7. Contoh halaman unggah video atau audio di Studio*

Pengguna memilih materi dari perangkat, melengkapi informasi, melihat batas 150 MB dan 10 menit, lalu memproses. Hasil disimpan pribadi. Tampilan kuota lengkap tidak diperlukan dalam P0.

![Gambar 8.8. Contoh pemutar materi dengan visual BISINDO dan subtitle](assets/mock_review.png)

*Gambar 8.8. Contoh pemutar materi dengan visual BISINDO dan subtitle*

Pengguna memutar video dengan pilihan karakter serta subtitle yang mengikuti waktu. Koreksi per segmen, berbagi, dan menyiapkan MP4 secara lokal menunjukkan pengembangan P1 yang tidak wajib ditampilkan sebelum diuji.
