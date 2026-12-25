#!/usr/bin/env bash
set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR" || exit 1

# Pastikan PATH Homebrew / nvm terbaca saat dibuka dari Finder (.command)
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" 2>/dev/null | tail -n 1)/bin:$PATH"

echo "============================================================"
echo "  WANTAP - Install & Jalankan Background PM2 (macOS)"
echo "============================================================"
echo "Folder proyek: $SCRIPT_DIR"
echo ""

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "[ERROR] Node.js / npm belum terpasang."
  echo "Unduh dari https://nodejs.org/ atau jalankan: brew install node"
  read -r -p "Tekan Enter untuk menutup..." _
  exit 1
fi

if [ ! -d "$SCRIPT_DIR/node_modules" ]; then
  echo "[1/4] Memasang paket proyek utama..."
  npm install --force --legacy-peer-deps || {
    echo "[ERROR] Gagal menjalankan npm install."
    read -r -p "Tekan Enter untuk menutup..." _
    exit 1
  }
else
  echo "[1/4] node_modules sudah tersedia."
fi

if [ ! -f "$SCRIPT_DIR/server.js" ]; then
  echo "[INFO] Membangun server produksi (npm run setup / build)..."
  npm run setup || npm run build || {
    echo "[ERROR] Gagal membangun proyek."
    read -r -p "Tekan Enter untuk menutup..." _
    exit 1
  }
fi

echo ""
echo "[2/4] Memeriksa & memasang PM2..."
if ! command -v pm2 >/dev/null 2>&1; then
  npm install -g pm2 || {
    echo "[ERROR] Gagal memasang PM2. Coba jalankan: sudo npm install -g pm2"
    read -r -p "Tekan Enter untuk menutup..." _
    exit 1
  }
fi
echo "[OK] PM2 $(pm2 -v)"

mkdir -p "$SCRIPT_DIR/logs"

echo ""
echo "[3/4] Menjalankan WANTAP di background dengan PM2..."
if pm2 describe wantap >/dev/null 2>&1; then
  pm2 restart ecosystem.config.cjs --update-env || exit 1
else
  pm2 start ecosystem.config.cjs --update-env || exit 1
fi

echo ""
echo "[4/4] Menyimpan proses & menyiapkan auto-start macOS (launchd)..."
pm2 save || true
pm2 startup launchd -u "$(whoami)" --hp "$HOME" >/dev/null 2>&1 || true

echo ""
echo "============================================================"
echo "  [SELESAI] WANTAP berjalan otomatis di background (PM2)!"
echo "  Akses browser : http://localhost:3000"
echo "  Cek status    : pm2 status"
echo "  Lihat log/QR  : pm2 logs wantap"
echo "  Stop server   : pm2 stop wantap"
echo "============================================================"
open "http://localhost:3000" >/dev/null 2>&1 || true
read -r -p "Tekan Enter untuk menutup..." _
