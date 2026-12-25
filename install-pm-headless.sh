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
  command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1
}

if ! ensure_node; then
  echo "[ERROR] Gagal memasang Node.js / npm secara otomatis. Pasang Node.js 20 LTS dari https://nodejs.org/"
  exit 1
fi
echo "[OK] Node $(node -v) | npm $(npm -v)"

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
