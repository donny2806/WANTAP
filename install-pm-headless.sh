#!/usr/bin/env bash
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR" || exit 1

echo "============================================================"
echo "  WANTAP - Install & Jalankan Background PM2 (Linux Headless)"
echo "============================================================"
echo "Folder proyek: $SCRIPT_DIR"
echo ""

SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
fi

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "[ERROR] Node.js / npm belum terpasang. Pasang Node.js 18+ terlebih dahulu."
  exit 1
fi

if [ ! -d "$SCRIPT_DIR/node_modules" ] || [ ! -f "$SCRIPT_DIR/server.js" ]; then
  echo "[1/4] Menyiapkan paket & build aplikasi (install-headless.sh)..."
  if [ -f "$SCRIPT_DIR/install-headless.sh" ]; then
    bash "$SCRIPT_DIR/install-headless.sh" || exit 1
  else
    npm install --legacy-peer-deps || exit 1
    npm run build || exit 1
  fi
else
  echo "[1/4] Paket & build sudah tersedia."
fi

echo ""
echo "[2/4] Memeriksa & memasang PM2..."
if ! command -v pm2 >/dev/null 2>&1; then
  if [ -n "$SUDO" ]; then
    $SUDO npm install -g pm2 || npm install -g pm2 || exit 1
  else
    npm install -g pm2 || exit 1
  fi
fi
echo "[OK] PM2 $(pm2 -v)"

mkdir -p "$SCRIPT_DIR/logs"

echo ""
echo "[3/4] Menjalankan aplikasi di background dengan PM2..."
if [ ! -f "$SCRIPT_DIR/ecosystem.config.cjs" ]; then
  echo "[ERROR] File ecosystem.config.cjs tidak ditemukan."
  exit 1
fi

if pm2 describe wantap >/dev/null 2>&1; then
  pm2 restart ecosystem.config.cjs --update-env || exit 1
else
  pm2 start ecosystem.config.cjs --update-env || exit 1
fi

echo ""
echo "[4/4] Menyimpan proses & mengaktifkan auto-start saat server reboot..."
pm2 save || true
if [ "$(id -u)" -eq 0 ]; then
  pm2 startup systemd -u root --hp /root >/dev/null 2>&1 || true
else
  pm2 startup systemd -u "$(whoami)" --hp "$HOME" >/dev/null 2>&1 || true
  echo "[INFO] Jika auto-start saat reboot belum aktif, jalankan perintah yang muncul dari: pm2 startup"
fi

PORT_SHOW="${PORT:-3000}"
SERVER_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"

echo ""
echo "============================================================"
echo "  [SELESAI] WANTAP berjalan otomatis di background (PM2)!"
echo "  Akses lokal  : http://localhost:${PORT_SHOW}"
if [ -n "$SERVER_IP" ]; then
  echo "  Akses LAN    : http://${SERVER_IP}:${PORT_SHOW}"
fi
echo "  Cek status   : pm2 status"
echo "  Lihat log/QR : pm2 logs wantap"
echo "  Stop server  : pm2 stop wantap"
echo "============================================================"
