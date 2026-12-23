#!/usr/bin/env bash
set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR" || exit 1

echo "============================================================"
echo "  WANTAP - Instalasi Paksa Semua Paket (macOS Terminal)"
echo "============================================================"
echo "Folder proyek: $SCRIPT_DIR"
echo ""

# Pastikan PATH Homebrew / nvm terbaca saat dibuka via Finder (.command)
export PATH="/opt/homebrew/bin:/usr/local/bin:$HOME/.nvm/versions/node/$(ls "$HOME/.nvm/versions/node" 2>/dev/null | tail -n 1)/bin:$PATH"

if ! command -v node >/dev/null 2>&1 || ! command -v npm >/dev/null 2>&1; then
  echo "[ERROR] Node.js / npm belum terpasang. Unduh dari https://nodejs.org/ atau jalankan: brew install node"
  echo ""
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
echo "  Klik ganda start-mac.command atau jalankan: npm start"
echo "============================================================"
read -r -p "Tekan Enter untuk menutup..." _
