#!/usr/bin/env bash
set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR" || exit 1

export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" 2>/dev/null | tail -n 1)/bin:$PATH"

echo "============================================================"
echo "  WANTAP - Menjalankan Server (macOS - npm start)"
echo "  Buka browser: http://localhost:3000"
echo "============================================================"
echo ""

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "[ERROR] Node.js / npm belum terpasang."
  read -r -p "Tekan Enter untuk menutup..." _
  exit 1
fi

if node "$SCRIPT_DIR/scripts/open-browser.mjs" "http://localhost:3000" --check-only >/dev/null 2>&1; then
  echo "[INFO] Server sudah berjalan di http://localhost:3000. Membuka browser..."
  sleep 2
  exit 0
fi

if [ ! -d "$SCRIPT_DIR/node_modules" ]; then
  echo "[INFO] node_modules belum ditemukan. Menjalankan instalasi otomatis..."
  npm install --force --legacy-peer-deps && npm run setup
elif [ ! -f "$SCRIPT_DIR/server.js" ]; then
  echo "[INFO] server.js belum dibangun. Menjalankan npm run build..."
  npm run build
fi

echo "[INFO] Menyalakan server dan akan membuka http://localhost:3000 di browser secara otomatis..."
node "$SCRIPT_DIR/scripts/open-browser.mjs" "http://localhost:3000" >/dev/null 2>&1 &
npm start
EXIT_CODE=$?
echo ""
echo "[INFO] Server berhenti (kode keluar: $EXIT_CODE)."
read -r -p "Tekan Enter untuk menutup..." _
