<div align="center">

<img src="docs/banner.jpg" alt="WANTAP — WhatsApp Web Tool by Donny" width="100%" />

# WANTAP — WhatsApp Web Tool by Donny

**Suite Otomasi & Web Client WhatsApp Lengkap: Generator Nomor, Pemeriksa Nomor Aktif/Profil Bisnis, Chat Wizard (Kirim Pesan, Tambah ke Grup, Buat Grup Baru), WhatsApp Web Client Real-Time bergaya macOS, Multi Sesi (hingga 6 Akun) + Proxy, Kustomisasi UI Penuh, dan Mode Perbaikan dengan Auto-Heal & Update Versi 1-Klik.**

![Node.js](https://img.shields.io/badge/Node.js-18%2B-00d964?style=for-the-badge&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-React%2019-00a884?style=for-the-badge&logo=typescript&logoColor=white)
![Socket.IO](https://img.shields.io/badge/Socket.IO-4.8-184a27?style=for-the-badge&logo=socket.io&logoColor=white)
![PM2](https://img.shields.io/badge/PM2-Background%20Ready-2b037a?style=for-the-badge&logo=pm2&logoColor=white)
![Cross-Platform](https://img.shields.io/badge/OS-Windows%20%7C%20Linux%20%7C%20Headless%20%7C%20macOS-051214?style=for-the-badge)

</div>

> **Tip GitHub Social Preview:** File `docs/banner.jpg` dan `public/og-wantap.jpg` sudah diperbarui dengan logo header **WANTAP** terbaru. Anda juga dapat mengunggah `docs/banner.jpg` ke menu **Settings → General → Social preview** di repository GitHub agar kartu link tampil dengan logo terbaru saat dibagikan.

---

## 📜 Daftar Perubahan & Pembaruan Terbaru (Changelog)

Berikut rincian perubahan dan penyempurnaan terbaru pada **WANTAP**:

1. **Header & Logo Baru**
   - Header aplikasi (versi utama & `fixed-standalone/`) serta logo utama GitHub (`docs/banner.jpg` & `public/og-wantap.jpg`) diperbarui menggunakan desain banner **WANTAP** yang telah dipercantik dan dipertajam.
2. **Penghapusan Opsi Story di Pesan Masuk**
   - Fitur **Story / Status** pada WhatsApp Web Client di tab **Pesan Masuk** telah dihapus sepenuhnya (baik di antarmuka frontend maupun proses background server) agar tampilan lebih bersih, ringan, cepat, dan fokus pada percakapan, grup, kontak, serta panggilan.
3. **Chat Wizard (3 Mode Lengkap) & Pesan Error Grup Lebih Jelas**
   - Tab *Kirim Pesan* kini bernama **Chat Wizard** dengan 3 mode: **Kirim Pesan Berjeda**, **Tambah ke Grup yang Ada** (dengan daftar grup instan & kotak input nomor per baris), dan **Buat Grup Baru** (maks. 10 nomor per baris).
   - Deteksi otomatis anggota yang sudah ada di grup: jika nomor sudah terdaftar, status ditampilkan amber **`Sudah di Grup`** dengan keterangan **`"Nomor ini sudah ada di grup."`**.
   - Penanganan error `sendGroupInviteMessage is not a function` saat gagal menambahkan nomor tidak tersimpan ke grup kini diubah menjadi pesan yang jelas:
     > **`"Tidak bisa menambahkan ke group, dikarenakan fungsi tambah group dari kontak tidak tersimpan di nonaktifkan"`**
4. **Auto-Heal Per Sesi & Pemulihan Error `Detached Frame` / Pasca-Sleep**
   - Lock pemulihan crash kini bersifat **per sesi** dengan batas waktu aman sehingga error *detached frame* hanya memulihkan sesi yang bermasalah tanpa memutus semua sesi lain atau menghapus data login tersimpan.
   - Pemangkasan batas waktu tunggu sesi macet dan perbaikan sinkronisasi pasca-auth agar status *"Menyambungkan dan menyiapkan WA..."* tidak lagi menggantung tanpa akhir.
   - Pembersihan otomatis profile lock browser saat komputer bangun dari mode *Sleep*.
5. **WhatsApp Web Client (`Pesan Masuk`) Bergaya macOS & Deduplikasi Kontak LID**
   - Tampilan gelap dan terang menyerupai jendela **macOS** terbaru dengan tombol **Maximize (hijau)**, daftar kontak & tambah kontak dari tombol balon chat baru, buat grup baru, pencarian nama kontak responsif, audiogram pesan suara, grid album media **2×2**, serta kartu **Rich Link Preview**.
   - Perbaikan deduplikasi kontak ganda (`@lid` vs nomor telepon asli).
   - Percepatan pemuatan foto dan video dengan cache LRU per sesi.
6. **Pemeriksaan Nomor Lebih Aman & Log Terminal Sederhana**
   - Jeda pemeriksaan per nomor diatur aman di rentang **1–2 detik**.
   - Notifikasi nomor tidak ditemukan di terminal disederhanakan menjadi:
     > `Nomor Tidak ada, keterangan : nomor tidak ditemukan, foto profil tidak ada.`
7. **Mode Perbaikan, Tombol `npm run build`, Update Versi 1-Klik & Auto-Install Git**
   - Penambahan tombol **`npm run build`**, **`Update NPM`**, dan **`Update Versi`** langsung di tab **Kode Perbaikan** yang menarik pembaruan terbaru dari `https://github.com/donny2806/Whatsapp-tool`.
   - Jika Git belum tersedia di komputer (Windows, Linux, atau macOS), script otomatis mengunduh dan memasangnya.
8. **Script Linux Headless Server & PM2 Background Service**
   - Tersedia script khusus Linux server tanpa GUI (`./install-headless.sh` & `./start-headless.sh`).
   - Tersedia script **`install-pm`** untuk menjalankan aplikasi otomatis di background menggunakan **PM2** di Linux Headless, Windows, dan macOS.

---

## 📸 Tampilan Web Aplikasi (Satu per Satu)

### 1. Semua Alat — Generator Nomor & Pemeriksa Nomor WhatsApp
<img src="docs/preview-semua-alat.svg" alt="Tampilan WANTAP Semua Alat" width="100%" />

- Generator nomor lokal Indonesia (berdasarkan provinsi & prefix operator) serta nomor internasional (E.164).
- Pemeriksa nomor instan & massal (`.txt`) dengan jeda aman **1–2 detik**, progress bar real-time, tombol **Jeda / Lanjutkan (auto-failover) / Berhenti**, serta hasil terpisah (**Ditemukan Dengan Foto**, **Ditemukan Tanpa Foto**, **Tidak Ditemukan**) yang dapat diunduh `.txt`.
- Pencarian info profil **WhatsApp & WhatsApp Business**.

---

### 2. Chat Wizard — Kirim Pesan, Tambah ke Grup & Buat Grup Baru
<img src="docs/preview-chat-wizard.svg" alt="Tampilan WANTAP Chat Wizard" width="100%" />

- **Kirim Pesan Berjeda** (maks. 10 nomor, atur jeda 0–300 detik).
- **Tambah ke Grup yang Ada**: daftar grup tampil cepat dan dapat dicari, masukkan daftar nomor 1 per baris, lengkap dengan deteksi otomatis **`Sudah di Grup`** dan pesan ramah apabila fungsi tambah grup dari kontak tak tersimpan dinonaktifkan WhatsApp.
- **Buat Grup Baru**: isi nama grup dan daftar hingga 10 nomor anggota.

---

### 3. Pesan Masuk — WhatsApp Web Client (macOS Style, Tanpa Story)
<img src="docs/preview-pesan-masuk.svg" alt="Tampilan WANTAP Pesan Masuk" width="100%" />

- Antarmuka bersih bergaya **WhatsApp Web + macOS** tanpa tab Story/Status: filter **Semua**, **Belum dibaca**, **Grup**, dan **Panggilan**.
- Tombol balon chat baru (**Mulai Chat Baru**, **Daftar Kontak**, **Tambah Kontak**, **Buat Grup Baru**).
- Mendukung kirim/terima foto, video, dokumen, stiker, pesan suara dengan **audiogram**, album **2×2**, **Rich Link Preview**, dan drag & drop file.
- Tombol **Maximize (hijau)** untuk tampilan layar penuh.

---

### 4. Multi Sesi — Kelola hingga 6 Akun & Proxy Mandiri
<img src="docs/preview-multi-sesi.svg" alt="Tampilan WANTAP Multi Sesi" width="100%" />

- Kelola hingga **6 akun WhatsApp** (`Sesi 1` s.d. `Sesi 6`) dengan tautan **QR Code** atau **Kode Tautan Nomor HP**.
- Pengaturan **Proxy per Sesi** (`SOCKS5`, `SOCKS4`, `HTTP`, `HTTPS`, atau `Direct`), lengkap dengan bendera negara, IP keluar, lokasi/ISP, indikator ping ms, dan trafik masing-masing sesi.
- **Auto-Failover** otomatis ke sesi cadangan apabila sesi aktif terputus.

---

### 5. Mode Perbaikan — Monitoring Hardware, Auto-Heal & Update Versi Frontend
<img src="docs/preview-mode-perbaikan.svg" alt="Tampilan WANTAP Mode Perbaikan" width="100%" />

- Grafik langsung (real-time): **CPU %**, **Memory (RAM)**, **VGA / GPU**, **Jaringan Lokal (RX/TX)**, dan **Bandwidth Internet per Sesi**.
- Tombol cepat **`Update Versi (GitHub 1-Klik)`**, **`Update NPM`**, **`npm run build`**, dan **`Auto-Heal Server`**.
- Log diagnostik pemulihan otomatis (*detached frame*, *profile lock*, dan sinkronisasi repository).

---

### 6. Fitur UI — Mode Gelap / Terang macOS & Kustomisasi Warna Penuh
<img src="docs/preview-fitur-ui.svg" alt="Tampilan WANTAP Fitur UI" width="100%" />

- Klik tombol **`UI`** di header untuk beralih antara **Mode Gelap (macOS Dark)** dan **Mode Terang (macOS Light)**.
- Bebas memilih warna spektrum untuk **Warna Kotak**, **Warna Button**, **Warna Background**, dan **Warna Font / Tulisan**, plus tombol reset ke default.
- Notifikasi mengambang (*toast*) + log riwayat notifikasi/error di header, serta dukungan dwi bahasa (**`ID` | `EN`**).

---

## 🔄 Cara Update Versi Langsung dari Frontend (1-Klik)

Anda tidak perlu mengetik perintah `git pull` secara manual:

1. Buka aplikasi WANTAP di browser (`http://localhost:3000`).
2. Masuk ke tab **`Kode Perbaikan`**.
3. Klik tombol **`Update Versi`** (1-klik).
   - Server otomatis memeriksa apakah **Git** sudah terpasang. Jika belum ada, script otomatis mengunduh dan memasang Git untuk **Windows**, **Linux**, atau **macOS**.
   - Server menarik file terbaru dari repository **`https://github.com/donny2806/Whatsapp-tool`**.
4. Setelah selesai, klik tombol **`Update NPM`** (bila ada pembaruan paket) lalu klik tombol **`npm run build`**.
5. Muat ulang halaman browser (atau restart server jika menggunakan PM2).

---

## 💻 Persyaratan Sistem

| Kebutuhan | Minimum / Rekomendasi |
| :--- | :--- |
| **Sistem Operasi** | Windows 10/11, Linux (Desktop / Ubuntu / Debian / VPS Headless), atau macOS |
| **Node.js** | Versi **18.x LTS+** (disarankan **20.x / 22.x LTS**) |
| **npm** | Versi **9+** |
| **Browser** | Google Chrome, Edge, Brave, atau Chromium (otomatis terdeteksi / diunduh saat setup) |
| **RAM & Disk** | Min. **2 GB RAM** (disarankan **4 GB+** untuk multi sesi) dan **1–2 GB** ruang kosong |

---

## 🚀 Cara Instalasi Step by Step (Lengkap)

### Langkah 1 — Unduh / Clone Proyek
```bash
git clone https://github.com/donny2806/Whatsapp-tool.git
cd Whatsapp-tool
```
*(Jika mengunduh sebagai ZIP dari GitHub, ekstrak terlebih dahulu lalu buka folder `Whatsapp-tool`.)*

---

### Langkah 2A — Windows (Klik Ganda)
1. **Instalasi semua paket & build:** klik ganda **`install-windows.bat`** (atau jalankan **`install-windows.ps1`** via *Run with PowerShell*).
2. **Menjalankan aplikasi:** klik ganda **`start-windows.bat`** (otomatis membuka `http://localhost:3000`).
3. **Jalankan di background dengan PM2 (opsional):** klik ganda **`install-pm-windows.bat`**.

---

### Langkah 2B — Linux Desktop (GUI)
```bash
chmod +x install-linux.sh start-linux.sh
./install-linux.sh
./start-linux.sh
```
Browser otomatis terbuka ke **`http://localhost:3000`**.

---

### Langkah 2C — Linux Headless Server / VPS (Tanpa GUI)
```bash
chmod +x install-headless.sh start-headless.sh install-pm-headless.sh
./install-headless.sh
./start-headless.sh
```
*(Script `install-headless.sh` otomatis memasang dependensi library Chromium/headless server, paket npm, `whatsapp-web.js`, dan menjalankan build.)*

Untuk menjalankan otomatis di **background menggunakan PM2** (tetap hidup setelah SSH ditutup):
```bash
./install-pm-headless.sh
```

---

### Langkah 2D — macOS
```bash
chmod +x install-mac.command start-mac.command install-pm-mac.command
```
1. **Instalasi:** klik ganda **`install-mac.command`** di Finder.
2. **Menjalankan:** klik ganda **`start-mac.command`** (otomatis membuka `http://localhost:3000`).
3. **Jalankan di background dengan PM2 (opsional):** klik ganda **`install-pm-mac.command`**.

---

### Langkah 2E — Instalasi Manual via Terminal (Lintas OS)
```bash
# 1. Install semua kebutuhan paket, deteksi browser, pasang whatsapp-web.js, dan build
npm run setup

# 2. Jalankan server produksi
npm start
```
Buka **`http://localhost:3000`** di browser Anda.

Jika mengalami konflik dependensi npm, gunakan:
```bash
npm install --force --legacy-peer-deps
npm install --no-save --force --legacy-peer-deps whatsapp-web.js qrcode-terminal
npm run build
npm start
```

---

### Langkah 2F — Versi Standalone Ringan (`fixed-standalone/`)
```bash
cd fixed-standalone
npm install --force --legacy-peer-deps
npm start
```

---

## 📁 Struktur File Utama

```text
├── install-windows.bat         # Force install Windows CMD
├── install-windows.ps1         # Force install Windows PowerShell
├── install-linux.sh            # Force install Linux Desktop
├── install-headless.sh         # Install lengkap Linux Headless Server / VPS (tanpa GUI)
├── install-mac.command         # Force install macOS
├── start-windows.bat           # Jalankan server + buka browser (Windows CMD)
├── start-windows.ps1           # Jalankan server + buka browser (Windows PowerShell)
├── start-linux.sh              # Jalankan server + buka browser (Linux Desktop)
├── start-headless.sh           # Jalankan server di Linux Headless Server
├── start-mac.command           # Jalankan server + buka browser (macOS)
├── install-pm-windows.bat      # Jalankan otomatis di background via PM2 (Windows)
├── install-pm-headless.sh      # Jalankan otomatis di background via PM2 (Linux Headless)
├── install-pm-mac.command      # Jalankan otomatis di background via PM2 (macOS)
├── ecosystem.config.cjs        # Konfigurasi proses PM2
├── src/                        # Frontend React + TypeScript + Tailwind
├── server.ts                   # Backend Express + Socket.IO + Multi-Session + Auto-Heal
├── fixed-standalone/           # Versi standalone siap jalan tanpa build
├── docs/banner.jpg             # Logo banner utama WANTAP (GitHub & Social Preview)
├── docs/preview-*.svg          # Gambar pratinjau tiap fitur aplikasi untuk README
├── public/og-wantap.jpg        # Gambar header aplikasi & OpenGraph Social Share
└── scripts/                    # Helper setup, update Git lintas OS, & auto-open browser
```

---

## 🩺 Cek Kesehatan Server

```http
GET http://localhost:3000/api/health
```

---

## ⚠️ Catatan Penggunaan

Gunakan alat ini secara bijak dan patuhi ketentuan layanan WhatsApp. Jaga jeda pengiriman serta pemeriksaan nomor agar akun tetap aman.
