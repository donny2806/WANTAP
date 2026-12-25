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

# Sertakan lokasi umum Node.js (lokal ~/.local/node, /usr/local/bin, nvm)
NVM_NODE_DIR=""
if [ -d "$HOME/.nvm/versions/node" ]; then
  NVM_LAST="$(ls "$HOME/.nvm/versions/node" 2>/dev/null | sort -V | tail -n 1 || true)"
  [ -n "$NVM_LAST" ] && NVM_NODE_DIR="$HOME/.nvm/versions/node/$NVM_LAST/bin"
fi
export PATH="$HOME/.local/node/bin:${NVM_NODE_DIR:+$NVM_NODE_DIR:}/usr/local/bin:$PATH"

ensure_node() {
  if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
    return 0
  fi

  local SUDO=""
  if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
    SUDO="sudo"
  fi

  echo "[INFO] Node.js / npm belum terpasang. Mengunduh dan memasang Node.js LTS secara otomatis..."

  if command -v apt-get >/dev/null 2>&1; then
    export DEBIAN_FRONTEND=noninteractive
    $SUDO apt-get update -y || true
    $SUDO apt-get install -y ca-certificates curl || true
    if command -v curl >/dev/null 2>&1; then
      if [ -n "$SUDO" ]; then
        curl -fsSL https://deb.nodesource.com/setup_20.x | $SUDO -E bash - || true
      else
        curl -fsSL https://deb.nodesource.com/setup_20.x | bash - || true
      fi
    fi
    $SUDO apt-get install -y nodejs || $SUDO apt-get install -y nodejs npm || true
  elif command -v dnf >/dev/null 2>&1; then
    $SUDO dnf install -y curl ca-certificates || true
    if command -v curl >/dev/null 2>&1; then
      curl -fsSL https://rpm.nodesource.com/setup_20.x | $SUDO bash - || true
    fi
    $SUDO dnf install -y nodejs || $SUDO dnf install -y nodejs npm || true
  elif command -v yum >/dev/null 2>&1; then
    $SUDO yum install -y curl ca-certificates || true
    if command -v curl >/dev/null 2>&1; then
      curl -fsSL https://rpm.nodesource.com/setup_20.x | $SUDO bash - || true
    fi
    $SUDO yum install -y nodejs || $SUDO yum install -y nodejs npm || true
  elif command -v pacman >/dev/null 2>&1; then
    $SUDO pacman -Sy --noconfirm nodejs npm || true
  elif command -v apk >/dev/null 2>&1; then
    $SUDO apk add --no-cache nodejs npm || true
  elif command -v zypper >/dev/null 2>&1; then
    $SUDO zypper --non-interactive install nodejs20 npm20 || $SUDO zypper --non-interactive install nodejs npm || true
  fi

  hash -r 2>/dev/null || true
  if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
    echo "[OK] Node.js $(node -v) | npm $(npm -v) siap digunakan."
    echo ""
    return 0
  fi

  echo "[INFO] Mencoba unduhan langsung Node.js LTS resmi dari nodejs.org..."
  local ARCH=""
  case "$(uname -m)" in
    x86_64|amd64) ARCH="x64" ;;
    aarch64|arm64) ARCH="arm64" ;;
    armv7l) ARCH="armv7l" ;;
    *) echo "[ERROR] Arsitektur CPU tidak didukung untuk unduhan otomatis: $(uname -m)"; return 1 ;;
  esac

  local TAR_NAME=""
  if command -v curl >/dev/null 2>&1; then
    TAR_NAME="$(curl -fsSL https://nodejs.org/dist/latest-v20.x/SHASUMS256.txt 2>/dev/null | grep -oE "node-v20\.[0-9]+\.[0-9]+-linux-${ARCH}\.tar\.gz" | head -n 1 || true)"
  elif command -v wget >/dev/null 2>&1; then
    TAR_NAME="$(wget -qO- https://nodejs.org/dist/latest-v20.x/SHASUMS256.txt 2>/dev/null | grep -oE "node-v20\.[0-9]+\.[0-9]+-linux-${ARCH}\.tar\.gz" | head -n 1 || true)"
  fi
  [ -z "$TAR_NAME" ] && TAR_NAME="node-v20.18.3-linux-${ARCH}.tar.gz"

  local TMP_TAR="/tmp/${TAR_NAME}"
  local URL="https://nodejs.org/dist/latest-v20.x/${TAR_NAME}"
  if [ "$TAR_NAME" = "node-v20.18.3-linux-${ARCH}.tar.gz" ]; then
    URL="https://nodejs.org/dist/v20.18.3/${TAR_NAME}"
  fi

  echo "[INFO] Mengunduh $URL ..."
  if command -v curl >/dev/null 2>&1; then
    curl -fsSL "$URL" -o "$TMP_TAR" || { rm -f "$TMP_TAR"; return 1; }
  elif command -v wget >/dev/null 2>&1; then
    wget -qO "$TMP_TAR" "$URL" || { rm -f "$TMP_TAR"; return 1; }
  else
    echo "[ERROR] curl atau wget tidak ditemukan untuk mengunduh Node.js."
    return 1
  fi

  mkdir -p "$HOME/.local/node"
  rm -rf "$HOME/.local/node"/*
  tar -xzf "$TMP_TAR" -C "$HOME/.local/node" --strip-components=1 || { rm -f "$TMP_TAR"; return 1; }
  rm -f "$TMP_TAR"

  export PATH="$HOME/.local/node/bin:$PATH"
  for rc in "$HOME/.bashrc" "$HOME/.profile"; do
    if [ -f "$rc" ] && ! grep -q '\.local/node/bin' "$rc" 2>/dev/null; then
      printf '\nexport PATH="$HOME/.local/node/bin:$PATH"\n' >> "$rc"
    fi
  done

  hash -r 2>/dev/null || true
  if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
    echo "[OK] Node.js $(node -v) | npm $(npm -v) terpasang di ~/.local/node."
    echo ""
    return 0
  fi
  return 1
}

if ! ensure_node; then
  echo "[ERROR] Gagal memasang Node.js / npm secara otomatis. Pasang Node.js 20 LTS dari https://nodejs.org/"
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
