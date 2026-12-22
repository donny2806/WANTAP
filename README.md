<div align="center">

<img src="docs/banner.jpg" alt="WANTAP Banner" width="100%" />

# WANTAP

**Suite Otomasi & Web Client WhatsApp: Generator Nomor, Pemeriksa Aktif/Foto Profil, Kirim Pesan Berjeda, Inbox Real-Time, dan Multi Sesi (hingga 5 Akun) dengan Auto-Failover & Server Self-Healing.**

![Node.js](https://img.shields.io/badge/Node.js-18%2B-00cc52?style=for-the-badge&logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-React%2019-00a884?style=for-the-badge&logo=typescript&logoColor=white)
![Socket.IO](https://img.shields.io/badge/Socket.IO-4.8-184a27?style=for-the-badge&logo=socket.io&logoColor=white)
![Cross-Platform](https://img.shields.io/badge/OS-Windows%20%7C%20Linux%20%7C%20macOS-040c06?style=for-the-badge)

</div>

---

## 📸 Penampakan Aplikasi

### Semua Alat — QR / Tautan Nomor HP, Generator & Pemeriksa Nomor
<img src="docs/preview-tools.svg" alt="Penampakan WANTAP Semua Alat" width="100%" />

### Pesan Masuk (WhatsApp Web Client) & Multi Sesi (5 Akun + Auto-Failover)
<img src="docs/preview-inbox-multisession.svg" alt="Penampakan WANTAP Pesan Masuk dan Multi Sesi" width="100%" />

---

## ✨ Fitur Utama

- **Generator Nomor Lokal & Internasional**
  - Generator nomor Indonesia berdasarkan provinsi & prefix operator.
  - Generator nomor internasional berformat E.164 berbagai kode negara.
- **Pemeriksa Nomor Instan & Massal (`.txt`)**
  - Memeriksa keaktifan nomor WhatsApp secara real-time melalui Socket.IO.
  - Hasil terbagi jelas menjadi 3 kotak terpisah: **Ditemukan (Dengan Foto)**, **Ditemukan (Tanpa Foto)**, dan **Tidak Ditemukan**, masing-masing bisa diunduh `.txt`.
  - Fitur jeda, lanjut, batal, serta progress bar animasi persentase.
- **Pencarian Info Profil WhatsApp**
  - Cek status terdaftar dan foto profil satu nomor dengan indikator progres.
- **Kirim Pesan Berurutan (Maks. 10 Nomor)**
  - Pengaturan jeda waktu manual (`delaySeconds`, 0–300 detik) antar nomor dengan hitung mundur langsung dan preset cepat.
- **Pesan Masuk (WhatsApp Web Client)**
  - Tampilan gelap bergaya WhatsApp Web, responsif untuk desktop, tablet, dan ponsel (dilengkapi menu dropdown di mobile).
  - Menampilkan **log panggilan**, **centang abu-abu & centang biru** beserta waktu terkirim/terbaca, serta status **aktif / terakhir online**.
  - Mendukung kirim & terima **gambar, video (thumbnail & pratinjau 10×10 cm stabil), suara/audio, dokumen, dan stiker**.
  - **Drag & drop** file langsung dengan pratinjau lampiran, indikator loading melingkar saat unduh media, dan **pemilih emoji lengkap** beserta pencarian.
- **Multi Sesi (Maks. 6 Akun WhatsApp) & Auto-Failover**
  - Kelola hingga 6 akun WhatsApp berbeda (`session-1` s.d. `session-6`), autentikasi via **Scan QR Code**, **Kode Tautan Nomor HP**, maupun **Autentikasi Eksternal**.
  - Dropdown **Pilih Sesi WhatsApp** tersedia di halaman **Semua Alat**, **Kirim Pesan**, dan **Pesan Masuk**, lengkap dengan indikator status dan **ping koneksi ke `8.8.8.8`**.
  - Jika sesi aktif terputus mendadak, sistem otomatis berpindah ke sesi cadangan yang pernah terhubung.
- **Server Tahan Crash & Self-Healing**
  - Penanganan `uncaughtException`, `unhandledRejection`, dan error HTTP tanpa mematikan server.
  - Watchdog berkala (20 detik) mendeteksi browser Chromium yang mati diam-diam atau macet inisialisasi, membersihkan lock, dan melakukan *auto-reconnect* dengan *exponential backoff*.
  - Saat terjadi failover di tengah pemeriksaan nomor, antrean scan dijeda sementara, dipulihkan, dan nomor yang sempat gagal otomatis dicoba ulang.
  - Endpoint pemantauan kesehatan server tersedia di `GET /api/health`.
- **Dwi Bahasa (`ID` | `EN`)** & **Progressive Web App (PWA)** siap pasang di perangkat.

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

## 📦 Paket & File yang Perlu Diinstal

### 1. Paket Utama (Aplikasi Full-Stack: React + Vite + Express + Socket.IO)
Terdaftar di `package.json` root dan diinstal otomatis lewat `npm install`:

- **Runtime:** `react`, `react-dom`, `express`, `socket.io`, `socket.io-client`, `cors`, `dotenv`, `qrcode`, `lucide-react`, `@tailwindcss/vite`, `vite`, `@vitejs/plugin-react`
- **Build & TypeScript (devDependencies):** `typescript`, `esbuild`, `tsx`, `tailwindcss`, `autoprefixer`, `vite-plugin-pwa`, `@types/node`, `@types/express`, `@types/react`, `@types/react-dom`, `@types/cors`, `@types/qrcode`

### 2. Engine WhatsApp Lokal (Wajib untuk Koneksi QR / Multi Sesi)
Tidak dibundel ke browser agar build tetap ringan dan lintas-OS. Dipasang ke Node.js saat setup lokal:

- `whatsapp-web.js` — Engine otomatisasi WhatsApp Web berbasis Puppeteer.
- `qrcode-terminal` — Menampilkan QR Code langsung di terminal.

> **Penting:** Anda **tidak** perlu menginstal manual satu per satu jika menjalankan `npm run setup` (script `scripts/setup-local.mjs` otomatis mendeteksi browser sistem, memasang `whatsapp-web.js` + `qrcode-terminal`, lalu melakukan build).

### 3. Paket Versi Standalone (`fixed-standalone/`)
Jika ingin menjalankan versi ringan tanpa proses build React/Vite, `fixed-standalone/package.json` sudah memuat semua paket yang dibutuhkan:

- `express`, `socket.io`, `cors`, `qrcode`, `qrcode-terminal`, `whatsapp-web.js`

---

## 🚀 Cara Instalasi, Build, dan Menjalankan

### Opsi A — Aplikasi Utama (Direkomendasikan, Otomatis Lintas-OS)

```bash
# 1. Clone repository
git clone https://github.com/USERNAME/REPO-NAME.git
cd REPO-NAME

# 2. Setup otomatis (install paket, deteksi Chrome/Chromium, pasang whatsapp-web.js, dan build)
npm run setup

# 3. Jalankan server produksi
npm start
```

Buka **`http://localhost:3000`** di browser Anda.

#### Instalasi & Build Manual (jika tidak memakai `npm run setup`)
```bash
# Install dependensi proyek
npm install

# Install engine WhatsApp lokal (gunakan PUPPETEER_SKIP_DOWNLOAD=true jika Chrome sudah terpasang)
npm install --no-save whatsapp-web.js qrcode-terminal

# Build frontend (Vite -> dist/) dan backend (esbuild -> server.js)
npm run build

# Jalankan server hasil build
npm start
```

#### Mode Pengembangan (Development)
```bash
npm run dev
```

---

### Opsi B — Versi Standalone Ringan (Tanpa Build)

Folder `fixed-standalone/` berisi `server.js` dan `index.html` siap pakai tanpa perlu compile TypeScript/Vite:

```bash
cd fixed-standalone
npm install
npm start
```

Lalu buka **`http://localhost:3000`**.

---

## 🔧 Daftar Perintah Build & Script (`package.json`)

| Perintah | Fungsi |
| :--- | :--- |
| `npm run setup` | Menjalankan `scripts/setup-local.mjs`: install dependensi, deteksi browser sistem, install `whatsapp-web.js` & `qrcode-terminal`, lalu build otomatis. |
| `npm run build` | Mengompilasi frontend (`vite build` → `dist/`) dan backend (`esbuild server.ts` → `server.js`). |
| `npm start` | Menjalankan server produksi (`node server.js`) pada port `3000` (atau `PORT` di environment). |
| `npm run dev` | Menjalankan server pengembangan dengan `tsx server.ts`. |
| `npm run lint` | Pengecekan tipe TypeScript (`tsc --noEmit`). |
| `npm run clean` | Menghapus hasil build (`dist/` dan `server.js`). |

---

## ⚙️ Variabel Lingkungan (Opsional)

Tidak ada API key wajib untuk menjalankan fitur utama WhatsApp. Jika diperlukan, Anda dapat mengatur variabel berikut:

| Variabel | Default | Keterangan |
| :--- | :--- | :--- |
| `PORT` | `3000` | Port HTTP tempat server berjalan. |
| `ALLOWED_ORIGINS` | *(semua origin lokal/LAN)* | Daftar origin CORS dipisahkan koma. |
| `PUPPETEER_EXECUTABLE_PATH` | *(deteksi otomatis)* | Path manual ke binary Chrome/Chromium jika tidak berada di lokasi standar. |

---

## 📁 Struktur File Penting

```text
├── src/                        # Kode sumber frontend (React + TypeScript + Tailwind)
│   ├── App.tsx                 # Antarmuka utama (Semua Alat, Kirim Pesan, Pesan Masuk, Multi Sesi)
│   ├── i18n.ts                 # Kamus dwi bahasa (ID | EN)
│   ├── emojiData.ts            # Data kategori & pencarian emoji lengkap
│   └── data/                   # Data kode provinsi & negara
├── server.ts                   # Kode sumber backend Express + Socket.IO + Multi-Session + Self-Healing
├── server.js                   # Hasil build backend (dibuat otomatis oleh `npm run build`)
├── dist/                       # Hasil build frontend (dibuat otomatis oleh `npm run build`)
├── scripts/
│   └── setup-local.mjs         # Script setup otomatis lintas-OS & deteksi browser
├── fixed-standalone/           # Paket standalone siap jalan tanpa build
│   ├── index.html              # Antarmuka tunggal mandiri
│   ├── server.js               # Server Node.js lengkap dengan watchdog & auto-failover
│   └── package.json            # Dependensi standalone
├── docs/                       # Aset banner & gambar pratinjau README
├── public/                     # Ikon PWA & aset statis
├── package.json                # Skrip build & dependensi utama
└── vite.config.ts              # Konfigurasi Vite & PWA
```

> **File data lokal (jangan di-commit ke repo publik):** `.wwebjs_auth/`, `.wwebjs_cache/`, dan `.wwebjs_sessions.json` berisi data sesi login WhatsApp Anda. Pastikan folder/file tersebut diabaikan di `.gitignore` sebelum push ke GitHub.

---

## 🩺 Cek Kesehatan Server

Akses endpoint berikut untuk memantau status server, sesi aktif, dan metrik pemulihan otomatis:

```http
GET http://localhost:3000/api/health
```

Contoh respons JSON:
```json
{
  "ok": true,
  "engineAvailable": true,
  "whatsappReady": true,
  "connectionState": "ready",
  "activeSessionId": "session-1",
  "maxSessions": 5,
  "onlineClients": 1,
  "uptimeSec": 3600,
  "recoveredErrors": 0,
  "autoReconnects": 0,
  "watchdogRepairs": 0,
  "scanWaitingFailover": false
}
```

---

## 🛠️ Pemecahan Masalah Singkat

- **QR Code tidak muncul / engine belum tersedia:** Pastikan `whatsapp-web.js` sudah terpasang (`npm run setup`) atau jalankan dari folder `fixed-standalone/`.
- **Error `Could not find Chrome`:** Instal Google Chrome/Chromium di komputer Anda, atau jalankan `npx puppeteer browsers install chrome`, atau isi `PUPPETEER_EXECUTABLE_PATH`.
- **Port 3000 sudah dipakai (`EADDRINUSE`):** Tutup proses Node.js sebelumnya atau jalankan dengan port lain (`PORT=3005 npm start`).
- **Sesi macet saat login ulang:** Gunakan tombol **Bersihkan Cache** di panel koneksi atau hapus folder `.wwebjs_cache/`.
- **Jangan lupa build ulang setelah ubah `server.ts` atau `src/`:** Jalankan `npm run build` sebelum `npm start`.

---

## ⚠️ Catatan Penggunaan

Gunakan alat ini secara bijak dan patuhi ketentuan layanan WhatsApp. Hindari pengiriman pesan spam beruntun agar nomor tetap aman dari pembatasan.
