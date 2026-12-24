#!/usr/bin/env bash
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR" || exit 1

# Mode headless penuh untuk server Linux tanpa GUI (SSH / VPS / Docker)
unset DISPLAY
unset WAYLAND_DISPLAY
export HEADLESS="${HEADLESS:-true}"
export PUPPETEER_HEADLESS="${PUPPETEER_HEADLESS:-true}"
export CHROME_NO_SANDBOX="${CHROME_NO_SANDBOX:-true}"
export PORT="${PORT:-3000}"

if [ -f "$SCRIPT_DIR/.env" ]; then
  while IFS='=' read -r key val; do
    key="${key// /}"
    [[ -z "$key" || "$key" == \#* ]] && continue
    if [ -z "${!key+x}" ]; then
      export "$key=$val"
    fi
  done < "$SCRIPT_DIR/.env"
fi

echo "============================================================"
echo "  WANTAP - Menjalankan Server Linux Headless (Port $PORT)"
echo "============================================================"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "[ERROR] Node.js / npm belum terpasang. Jalankan ./install-headless.sh terlebih dahulu."
  exit 1
fi

if [ ! -d "$SCRIPT_DIR/node_modules" ]; then
  echo "[INFO] node_modules belum ditemukan. Menjalankan ./install-headless.sh..."
  bash "$SCRIPT_DIR/install-headless.sh" || exit 1
fi

if [ ! -f "$SCRIPT_DIR/server.js" ] && [ -f "$SCRIPT_DIR/package.json" ]; then
  echo "[INFO] server.js belum dibangun. Menjalankan npm run build..."
  npm run build || exit 1
fi

# Bersihkan proses lama yang masih memakai PORT jika ada
if command -v fuser >/dev/null 2>&1; then
  fuser -k "${PORT}/tcp" >/dev/null 2>&1 || true
elif command -v lsof >/dev/null 2>&1; then
  OLD_PIDS="$(lsof -tiTCP:${PORT} -sTCP:LISTEN 2>/dev/null || true)"
  if [ -n "$OLD_PIDS" ]; then
    echo "[INFO] Menghentikan proses lama di port $PORT (PID: $OLD_PIDS)..."
    kill -9 $OLD_PIDS >/dev/null 2>&1 || true
    sleep 1
  fi
fi

SERVER_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
echo "[OK] Mode Headless aktif (tanpa GUI)."
echo "[OK] Akses lokal : http://localhost:$PORT"
if [ -n "$SERVER_IP" ]; then
  echo "[OK] Akses LAN   : http://${SERVER_IP}:$PORT"
fi
echo "[INFO] QR Code WhatsApp akan muncul di terminal ini dan di browser."
echo "[INFO] Tekan Ctrl+C untuk menghentikan server."
echo ""

exec npm start
