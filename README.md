<div align="center">

<img src="docs/banner.jpg" alt="WANTAP by Gemini, Google AI Studio X DNY" width="100%" />

# WANTAP — by Gemini, Google AI Studio X DNY

**Suite Otomasi & Web Client WhatsApp: Generator Nomor, Pemeriksa Aktif/Profil Bisnis, Kirim Pesan Berjeda, WhatsApp Web Client Real-Time, UI Customizer, dan Multi Sesi (hingga 6 Akun) dengan Auto-Failover & Server Self-Healing.**

![Node.js](https://img.shields.io/badge/Node.js-18%2B-00cc52?style=for-the-badge&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-React%2019-00a884?style=for-the-badge&logo=typescript&logoColor=white)
![Socket.IO](https://img.shields.io/badge/Socket.IO-4.8-184a27?style=for-the-badge&logo=socket.io&logoColor=white)
![Cross-Platform](https://img.shields.io/badge/OS-Windows%20%7C%20Linux%20%7C%20macOS-040c06?style=for-the-badge)

</div>

> **Gambar Repository / Social Share Card:** File `docs/banner.jpg` dan `public/og-wantap.jpg` sudah disiapkan bertuliskan **"WANTAP by Gemini, Google AI Studio X DNY"** serta tertanam di tag OpenGraph (`og:image` & `twitter:image`). Di GitHub, Anda juga dapat mengunggah `docs/banner.jpg` ke menu **Settings → General → Social preview** agar link repository GitHub tampil dengan gambar tersebut saat dibagikan.

---

## 📜 Perubahan & Pembaruan Proyek (Changelog Terbaru)

Berikut adalah ringkasan peningkatan dan perbaikan yang ditambahkan pada proyek **WANTAP**:

1. **Multi Sesi (hingga 6 Akun) & Pemulihan Pasca-Sleep / Auto-Failover**
   - Pemisahan tegas status `Terhubung` (`isReady`) dengan panel QR/kode tautan (tidak pernah tampil bersamaan).
   - Watchdog mendeteksi ketika PC bangun dari mode *Sleep* (lonjakan waktu >25 detik), langsung memeriksa ulang sesi aktif, memicu pengalihan otomatis (*auto-failover*) ke **Sesi 2** / sesi cadangan yang siap selama pemeriksaan nomor berlangsung, serta memperpanjang batas tunggu failover hingga 10 menit.
   - Tombol **Lanjutkan** (otomatis beralih ke sesi cadangan yang siap) dan **Berhenti** tetap aktif bahkan jika koneksi browser sempat terputus dan tersambung kembali.
   - Perlindungan 35 detik untuk sesi yang sudah pernah tertaut agar tidak langsung tertimpa QR prematur.
2. **Tautan QR Cepat & Pairing Kode Nomor HP Andal**
   - Pemuatan QR cepat melalui ekstraksi DOM + blokir telemetri/font via CDP pada jaringan lambat, dengan indikator progres autentikasi langsung di tiap kartu Multi Sesi.
   - Perbaikan tautan nomor HP (`setPairingType`), timer 5 menit + tombol **Segarkan Kode Nomor HP**, serta auto-repair dari watchdog.
3. **Log Terminal Backend Lebih Rapi**
   - Ketika QR tampil di frontend, terminal backend hanya mencatat `Kode QR success — sudah tampil di frontend.` (ASCII QR hanya menjadi fallback jika render gagal) dan `[SIGNAL]` hanya dicatat saat status koneksi berubah.
4. **WhatsApp Web Client Optimal (`Pesan Masuk`)**
   - Tampilan gelap menyerupai WhatsApp Web asli dengan balon chat mengambang (**Mulai Chat Baru**), **audiogram** pada pesan suara/audio, dan grid album media **2×2 (4 kotak)** dengan penanda sisa foto yang belum dibuka.
5. **Pencarian Info Profil WhatsApp & WhatsApp Business**
   - Mengambil nama akun, deskripsi kantor/bisnis, jam buka operasional, dan label bisnis. Jika nomor bukan WhatsApp Business, lencana *WhatsApp Business* otomatis ditampilkan tercoret (*strikethrough*).
6. **Kustomisasi UI Penuh & Notifikasi Mengambang**
   - Tombol **UI** di header memungkinkan pengaturan spektrum warna lengkap untuk **Warna Kotak**, **Warna Button**, **Warna Background**, dan **Warna Font / Tulisan**, plus mode Terang/Gelap.
   - Notifikasi mengambang bergaya *toast* (hilang otomatis dalam 5 detik) dan tombol log notifikasi/error di header.
7. **Manajemen Paket Server (`Kode Perbaikan`) & Script Klik Ganda Lintas-OS**
   - Tombol **`Update NPM`** memperbarui seluruh paket utama, `whatsapp-web.js@latest`, `qrcode-terminal@latest`, serta `fixed-standalone/` (jika terpasang) **tanpa ada yang dikecualikan atau terhapus**, dilengkapi auto-fallback `--legacy-peer-deps` bila ada konflik `ERESOLVE`.
   - Tersedia tombol langsung **`npm run setup && npm start`** dan **`npm install --no-save --legacy-peer-deps`** di halaman utama & **Kode Perbaikan**.
   - Disertakan script klik ganda (**Windows CMD, PowerShell, Linux Terminal, dan macOS Terminal**) untuk instalasi paksa semua kebutuhan paket dan menjalankan server sekaligus membuka browser otomatis ke `http://localhost:3000`.
8. **Pratinjau Tautan & Link Aktif WhatsApp Web (`Pesan Masuk`)**
   - Memperbaiki masalah tautan yang hilang pada pratinjau chat terakhir (*last message preview*) akibat payload thumbnail base64 dari WhatsApp Web.
   - Tautan HTTP/HTTPS di dalam pesan kini dapat diklik langsung dan menampilkan kartu **Rich Link Preview** autentik bergaya WhatsApp Web (gambar/thumbnail, nama situs, judul, deskripsi, dan URL) melalui endpoint `/api/link-preview` yang aman.
9. **Pengaturan Proxy Multi Sesi (`SOCKS5`, `SOCKS4`, `HTTP`, `HTTPS`) + Lokasi IP & Bendera**
   - Setiap slot sesi (`Sesi 1` s.d. `Sesi 6`) memiliki konfigurasi proxy mandiri lengkap dengan host, port, dan autentikasi opsional (*username/password*) serta opsi `Direct` (tanpa proxy).
   - Tiap kartu sesi dan pemilih sesi kini menampilkan **ikon bendera negara**, **alamat IP keluar**, **kota/negara & ISP**, lencana status **`PROXY`** vs **`Direct`**, tombol **Cek IP** langsung melalui koneksi sesi/proxy aktif, dan penghitung trafik internet masing-masing sesi.
10. **Monitoring Hardware & Bandwidth Internet Real-Time (`Kode Perbaikan`)**
    - Panel pemantauan langsung (update setiap 2 detik) dengan grafik garis/area SVG untuk **CPU %**, **Memory (RAM)**, **VGA / GPU** (telemetry nyata OS/driver atau informasi adaptor & VRAM yang jujur bila OS tidak mengekspos persentase), dan **Jaringan Lokal (RX/TX + IP NIC)**.
    - Pemantauan **Bandwidth Internet Seluruh Sesi** secara agregat maupun rincian per sesi (`Sesi 1`–`Sesi 6`) melalui Chrome DevTools Protocol (CDP) lengkap dengan grafik unduh/unggah dan bar penggunaan proporsional.
11. **Script Klik 2× Buka Server & Browser Otomatis (`http://localhost:3000`)**
    - Script `start-windows.bat`, `start-windows.ps1`, `start-linux.sh`, dan `start-mac.command` kini otomatis memeriksa apakah server sudah aktif dan **langsung membuka browser default ke `http://localhost:3000`** begitu server siap.

---

## ⚡ Script Klik Ganda (Windows, Linux, macOS)

Cukup **klik ganda (2× klik)** script di root folder proyek sesuai sistem operasi Anda:

### 1. Force Install Semua Kebutuhan Paket (`npm install --force`)
Menjalankan `npm install --force --legacy-peer-deps`, memasang `whatsapp-web.js` + `qrcode-terminal`, mendeteksi browser / mengunduh Chrome jika diperlukan, memasang dependensi `fixed-standalone`, dan menjalankan `npm run build`:

| OS / Terminal | File Script | Cara Pakai |
| :--- | :--- | :--- |
| **Windows (CMD)** | `install-windows.bat` | Klik ganda file di File Explorer |
| **Windows (PowerShell)** | `install-windows.ps1` | Klik kanan → *Run with PowerShell* (atau jalankan di terminal PowerShell) |
| **Linux (Terminal)** | `install-linux.sh` | Klik ganda di File Manager / jalankan `./install-linux.sh` |
| **macOS (Terminal)** | `install-mac.command` | Klik ganda file di Finder (otomatis membuka Terminal.app) |

### 2. Menjalankan Proyek & Membuka Browser Otomatis (`npm start` — Cukup Klik 2×)
Otomatis memastikan build tersedia, menyalakan server di **`http://localhost:3000`**, lalu **membuka browser secara otomatis ke alamat `http://localhost:3000`** (jika server sudah berjalan, browser langsung dibuka):

| OS / Terminal | File Script | Cara Pakai |
| :--- | :--- | :--- |
| **Windows (CMD)** | `start-windows.bat` | Klik ganda file di File Explorer |
| **Windows (PowerShell)** | `start-windows.ps1` | Klik kanan → *Run with PowerShell* |
| **Linux (Terminal)** | `start-linux.sh` | Klik ganda di File Manager / jalankan `./start-linux.sh` |
| **macOS (Terminal)** | `start-mac.command` | Klik ganda file di Finder |

> **Catatan Linux / macOS:** Jika file belum memiliki izin eksekusi setelah diunduh sebagai ZIP, jalankan sekali di terminal: `chmod +x install-linux.sh start-linux.sh install-mac.command start-mac.command`.

---

## 📸 Penampakan Aplikasi

### Semua Alat — QR / Tautan Nomor HP, Generator & Pemeriksa Nomor
<img src="docs/preview-tools.svg" alt="Penampakan WANTAP Semua Alat" width="100%" />

### Pesan Masuk (WhatsApp Web Client) & Multi Sesi (6 Akun + Auto-Failover)
<img src="docs/preview-inbox-multisession.svg" alt="Penampakan WANTAP Pesan Masuk dan Multi Sesi" width="100%" />

---

## ✨ Fitur Utama

- **Generator Nomor Lokal & Internasional**
  - Generator nomor Indonesia berdasarkan provinsi & prefix operator.
  - Generator nomor internasional berformat E.164 berbagai kode negara.
- **Pemeriksa Nomor Instan & Massal (`.txt`)**
  - Memeriksa keaktifan nomor WhatsApp secara real-time melalui Socket.IO dengan *self-healing* otomatis.
  - Hasil terbagi menjadi **Ditemukan (Dengan Foto)**, **Ditemukan (Tanpa Foto)**, dan **Tidak Ditemukan**, masing-masing bisa diunduh `.txt`.
  - Fitur **Jeda**, **Lanjutkan** (mendukung pindah otomatis ke Sesi 2 / cadangan saat sesi putus), dan **Berhenti**, serta progress bar animasi persentase.
- **Pencarian Info Profil WhatsApp & WhatsApp Business**
  - Cek nama akun, foto profil, deskripsi bisnis/kantor, jam operasional, dan label WhatsApp Business.
- **Kirim Pesan Berurutan (Maks. 10 Nomor)**
  - Pengaturan jeda waktu manual (`delaySeconds`, 0–300 detik) antar nomor dengan hitung mundur langsung dan preset cepat.
- **Pesan Masuk (WhatsApp Web Client)**
  - Tampilan bergaya WhatsApp Web asli dengan balon **Mulai Chat Baru**, log panggilan, centang abu-abu/biru, status online, pengelompokan album media 4 kotak, **audiogram** pesan suara, serta **kartu pratinjau tautan (*rich link preview*) & tautan aktif**.
  - Mendukung kirim & terima **gambar, video, audio, dokumen, dan stiker** + **drag & drop** file + pemilih emoji lengkap.
- **Multi Sesi (Maks. 6 Akun WhatsApp), Proxy & Auto-Failover**
  - Kelola hingga 6 akun WhatsApp (`session-1` s.d. `session-6`), autentikasi via **Scan QR Code**, **Kode Tautan Nomor HP**, maupun **Autentikasi Eksternal**.
  - Pengaturan **Proxy per Sesi** (`SOCKS5`, `SOCKS4`, `HTTP`, `HTTPS`, atau `Direct`), pemeriksaan **IP keluar + lokasi kota/negara + bendera**, indikator **ping ke `8.8.8.8`**, dan pemulihan otomatis pasca-sleep.
- **Kode Perbaikan & Monitoring Hardware Real-Time**
  - Grafik live **CPU, Memory, VGA/GPU, Jaringan Lokal**, **Bandwidth Internet per Sesi**, serta panel pembaruan **`Update NPM`** & setup server langsung dari antarmuka web.
- **Kustomisasi UI, Notifikasi Mengambang & Dwi Bahasa (`ID` | `EN`)** & **PWA** siap pasang.

---

## 💻 Persyaratan Sistem

| Kebutuhan | Minimum / Rekomendasi |
| :--- | :--- |
| **Sistem Operasi** | Windows 10/11, Linux (Ubuntu/Debian/dll.), atau macOS |
| **Node.js** | Versi **18.x LTS atau lebih baru** (disarankan **20.x / 22.x LTS**) |
| **npm** | Versi **9+** (ikut terpasang bersama Node.js) |
| **Browser** | Google Chrome, Microsoft Edge, Brave, atau Chromium (terdeteksi otomatis; jika tidak ada, Puppeteer akan mengunduh Chrome) |
| **RAM & Disk** | Minimal **2 GB RAM** (disarankan 4 GB+ jika menjalankan multi sesi) dan **1–2 GB** ruang kosong |
| **Koneksi Internet** | Diperlukan saat `npm install`, sinkronisasi WhatsApp Web, dan pengiriman pesan |

> **Catatan Linux (Server/VPS headless):** Jika Chromium gagal dibuka karena library sistem kurang, pasang dependensi berikut:
> ```bash
> sudo apt update && sudo apt install -y libnss3 libgbm1 libatk1.0-0 libatk-bridge2.0-0 libcups2 libdrm2 libxkbcommon0 libxcomposite1 libxdamage1 libxfixes3 libxrandr2 libpango-1.0-0 libcairo2 libasound2t64 || sudo apt install -y libasound2
> ```

---

## 🚀 Cara Instalasi, Build, dan Menjalankan via Terminal

### Opsi A — Aplikasi Utama

```bash
# 1. Clone repository
git clone https://github.com/donny2806/Whatsapp-tool.git
cd Whatsapp-tool

# 2. Setup otomatis (install paket, deteksi Chrome/Chromium, pasang whatsapp-web.js, dan build)
npm run setup

# 3. Jalankan server produksi
npm start
```

Atau jalankan versi instalasi paksa langsung:
```bash
npm install --force --legacy-peer-deps
npm install --no-save --force --legacy-peer-deps whatsapp-web.js qrcode-terminal
npm run build
npm start
```

Buka **`http://localhost:3000`** di browser Anda.

### Opsi B — Versi Standalone Ringan (`fixed-standalone/`)

```bash
cd fixed-standalone
npm install --force --legacy-peer-deps
npm start
```

---

## 📁 Struktur File Penting

```text
├── install-windows.bat         # Script klik 2x Windows CMD (force install semua paket)
├── install-windows.ps1         # Script PowerShell Windows (force install semua paket)
├── install-linux.sh            # Script klik 2x Terminal Linux (force install semua paket)
├── install-mac.command         # Script klik 2x Terminal macOS (force install semua paket)
├── start-windows.bat           # Script klik 2x Windows CMD (npm start + buka browser localhost:3000)
├── start-windows.ps1           # Script PowerShell Windows (npm start + buka browser localhost:3000)
├── start-linux.sh              # Script klik 2x Terminal Linux (npm start + buka browser localhost:3000)
├── start-mac.command           # Script klik 2x Terminal macOS (npm start + buka browser localhost:3000)
├── src/                        # Kode sumber frontend (React + TypeScript + Tailwind)
├── server.ts                   # Kode sumber backend Express + Socket.IO + Multi-Session + Proxy + Monitor
├── scripts/setup-local.mjs     # Script setup otomatis lintas-OS & deteksi browser
├── scripts/open-browser.mjs    # Helper lintas-OS tunggu server & buka http://localhost:3000 otomatis
├── fixed-standalone/           # Paket standalone siap jalan tanpa build
├── docs/banner.jpg             # Gambar repository WANTAP by Gemini, Google AI Studio X DNY
├── public/og-wantap.jpg        # Gambar OpenGraph / Social Share saat link dibagikan
└── package.json                # Skrip build & dependensi utama
```

---

## 🩺 Cek Kesehatan Server

```http
GET http://localhost:3000/api/health
```

---

## ⚠️ Catatan Penggunaan

Gunakan alat ini secara bijak dan patuhi ketentuan layanan WhatsApp. Hindari pengiriman pesan spam beruntun agar nomor tetap aman dari pembatasan.
