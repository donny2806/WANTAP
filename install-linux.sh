#!/usr/bin/env bash
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SCRIPT_PATH="$SCRIPT_DIR/$(basename "${BASH_SOURCE[0]}")"

# Jika diklik ganda dari File Manager GUI tanpa terminal interaktif, buka di terminal Linux yang tersedia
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
echo "  WANTAP - Instalasi Paksa Semua Paket (Linux Terminal)"
echo "============================================================"
echo "Folder proyek: $SCRIPT_DIR"
echo ""

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "[ERROR] Node.js / npm belum terpasang. Pasang Node.js 18+ terlebih dahulu."
  read -r -p "Tekan Enter untuk menutup..." _
  exit 1
fi

echo "[1/4] Memaksa instalasi paket proyek utama (npm install --force --legacy-peer-deps)..."
if ! npm install --force --legacy-peer-deps; then
  echo "[ERROR] Gagal menjalankan npm install di folder utama."
  read -r -p "Tekan Enter untuk menutup..." _
  exit 1
fi

echo ""
echo "[2/4] Memasang modul WhatsApp lokal (whatsapp-web.js & qrcode-terminal)..."
npm install --no-save --force --legacy-peer-deps whatsapp-web.js qrcode-terminal || true

echo ""
echo "[3/4] Menjalankan deteksi browser & build proyek (npm run setup)..."
if ! npm run setup; then
  echo "[ERROR] Proses npm run setup gagal."
  read -r -p "Tekan Enter untuk menutup..." _
  exit 1
fi

if [ -f "$SCRIPT_DIR/fixed-standalone/package.json" ]; then
  echo ""
  echo "[4/4] Memasang paket folder fixed-standalone..."
  (cd "$SCRIPT_DIR/fixed-standalone" && npm install --force --legacy-peer-deps) || true
fi

echo ""
echo "============================================================"
echo "  [SELESAI] Semua kebutuhan paket berhasil dipasang!"
echo "  Klik ganda start-linux.sh atau jalankan: npm start"
echo "============================================================"
read -r -p "Tekan Enter untuk menutup..." _
