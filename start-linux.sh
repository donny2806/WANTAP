#!/usr/bin/env bash
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT_PATH="$SCRIPT_DIR/$(basename "${BASH_SOURCE[0]}")"

# Jika diklik ganda dari File Manager GUI tanpa terminal interaktif, buka di terminal Linux
if [ ! -t 0 ] && { [ -n "${DISPLAY:-}" ] || [ -n "${WAYLAND_DISPLAY:-}" ]; }; then
  for term in x-terminal-emulator gnome-terminal konsole xfce4-terminal mate-terminal lxterminal tilix alacritty kitty xterm; do
    if command -v "$term" >/dev/null 2>&1; then
      case "$term" in
        gnome-terminal|xfce4-terminal|mate-terminal|tilix)
          exec "$term" -- bash -lc "bash \"$SCRIPT_PATH\""
          ;;
        konsole|alacritty|kitty)
          exec "$term" -e bash -lc "bash \"$SCRIPT_PATH\""
          ;;
        *)
          exec "$term" -e "bash \"$SCRIPT_PATH\""
          ;;
      esac
    fi
  done
fi

cd "$SCRIPT_DIR" || exit 1

echo "============================================================"
echo "  WANTAP - Menjalankan Server (Linux - npm start)"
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
