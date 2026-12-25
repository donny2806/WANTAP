#!/usr/bin/env bash
set -u

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR" || exit 1

echo "============================================================"
echo "  WANTAP - Instalasi Linux Headless Server (Tanpa GUI)"
echo "============================================================"
echo "Folder proyek: $SCRIPT_DIR"
echo ""

SUDO=""
if [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null 2>&1; then
  SUDO="sudo"
fi

echo "[1/5] Memeriksa & memasang dependensi OS untuk Chromium Headless..."
if command -v apt-get >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  $SUDO apt-get update -y || true
  $SUDO apt-get install -y --no-install-recommends \
    ca-certificates curl git wget unzip fonts-liberation \
    libasound2t64 libatk-bridge2.0-0 libatk1.0-0 libc6 libcairo2 \
    libcups2 libdbus-1-3 libexpat1 libfontconfig1 libgbm1 libgcc1 \
    libglib2.0-0 libgtk-3-0 libnspr4 libnss3 libpango-1.0-0 \
    libpangocairo-1.0-0 libstdc++6 libx11-6 libx11-xcb1 libxcb1 \
    libxcomposite1 libxcursor1 libxdamage1 libxext6 libxfixes3 \
    libxi6 libxrandr2 libxrender1 libxss1 libxtst6 lsb-release \
    xdg-utils procps 2>/dev/null || \
  $SUDO apt-get install -y --no-install-recommends \
    ca-certificates curl git wget unzip fonts-liberation \
    libasound2 libatk-bridge2.0-0 libatk1.0-0 libc6 libcairo2 \
    libcups2 libdbus-1-3 libexpat1 libfontconfig1 libgbm1 libgcc1 \
    libglib2.0-0 libgtk-3-0 libnspr4 libnss3 libpango-1.0-0 \
    libpangocairo-1.0-0 libstdc++6 libx11-6 libx11-xcb1 libxcb1 \
    libxcomposite1 libxcursor1 libxdamage1 libxext6 libxfixes3 \
    libxi6 libxrandr2 libxrender1 libxss1 libxtst6 lsb-release \
    xdg-utils procps || true
elif command -v dnf >/dev/null 2>&1; then
  $SUDO dnf install -y \
    ca-certificates curl git wget unzip atk cups-libs gtk3 \
    libXcomposite libXcursor libXdamage libXext libXi libXrandr \
    libXScrnSaver libXtst pango alsa-lib nss libdrm mesa-libgbm \
    liberation-fonts xorg-x11-fonts-Type1 procps-ng || true
elif command -v yum >/dev/null 2>&1; then
  $SUDO yum install -y \
    ca-certificates curl git wget unzip atk cups-libs gtk3 \
    libXcomposite libXcursor libXdamage libXext libXi libXrandr \
    libXScrnSaver libXtst pango alsa-lib nss libdrm mesa-libgbm \
    liberation-fonts procps-ng || true
elif command -v pacman >/dev/null 2>&1; then
  $SUDO pacman -Sy --noconfirm \
    ca-certificates curl git wget unzip nss atk at-spi2-atk cups \
    libdrm mesa pango cairo libxcomposite libxdamage libxfixes \
    libxkbcommon libxrandr alsa-lib ttf-liberation procps-ng || true
elif command -v apk >/dev/null 2>&1; then
  $SUDO apk add --no-cache \
    ca-certificates curl git wget unzip chromium nss freetype \
    harfbuzz ttf-freefont procps || true
else
  echo "[INFO] Package manager tidak dikenali — melewati instalasi lib OS."
fi

echo ""
echo "[2/5] Memeriksa & memasang Node.js LTS serta npm jika belum tersedia..."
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

echo ""
echo "[3/5] Memasang paket proyek utama (npm install --legacy-peer-deps)..."
if ! npm install --legacy-peer-deps; then
  echo "[WARN] Mencoba ulang dengan --force --legacy-peer-deps..."
  if ! npm install --force --legacy-peer-deps; then
    echo "[ERROR] Gagal menjalankan npm install di folder proyek."
    exit 1
  fi
fi

echo ""
echo "[4/5] Memasang modul WhatsApp lokal (whatsapp-web.js & qrcode-terminal)..."
npm install --save-optional --legacy-peer-deps whatsapp-web.js qrcode-terminal || true

# Pastikan Chromium headless tersedia bila belum ada Chrome/Chromium sistem
if ! command -v google-chrome >/dev/null 2>&1 && \
   ! command -v chromium >/dev/null 2>&1 && \
   ! command -v chromium-browser >/dev/null 2>&1; then
  echo "[INFO] Chrome/Chromium sistem tidak ditemukan. Mencoba mengunduh Chromium via Puppeteer..."
  npx puppeteer browsers install chrome 2>/dev/null || \
  node node_modules/puppeteer/install.mjs 2>/dev/null || \
  echo "[WARN] Unduh otomatis Chromium dilewati. Anda bisa memasang chromium atau google-chrome secara manual."
fi

echo ""
echo "[5/5] Menjalankan setup, deteksi browser, & build produksi..."
if ! npm run setup; then
  echo "[WARN] npm run setup gagal — mencoba npm run build..."
  if ! npm run build; then
    echo "[ERROR] Proses build proyek gagal."
    exit 1
  fi
fi

if [ -f "$SCRIPT_DIR/fixed-standalone/package.json" ]; then
  echo ""
  echo "[BONUS] Memasang paket folder fixed-standalone..."
  (cd "$SCRIPT_DIR/fixed-standalone" && npm install --legacy-peer-deps) || true
fi

if [ ! -f "$SCRIPT_DIR/.env" ]; then
  cat > "$SCRIPT_DIR/.env" << 'EOF'
PORT=3000
HEADLESS=true
PUPPETEER_HEADLESS=true
CHROME_NO_SANDBOX=true
EOF
  echo "[OK] File .env headless default dibuat (PORT=3000)."
fi

chmod +x "$SCRIPT_DIR/install-headless.sh" "$SCRIPT_DIR/start-headless.sh" 2>/dev/null || true

echo ""
echo "============================================================"
echo "  [SELESAI] Instalasi Linux Headless berhasil!"
echo "  Jalankan server dengan: ./start-headless.sh"
echo "  (atau di background: nohup ./start-headless.sh > wantap.log 2>&1 &)"
echo "============================================================"
