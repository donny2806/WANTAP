#!/usr/bin/env bash
set -u

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SCRIPT_DIR" || exit 1

NVM_NODE_DIR=""
if [ -d "$HOME/.nvm/versions/node" ]; then
  NVM_LAST="$(ls "$HOME/.nvm/versions/node" 2>/dev/null | sort -V | tail -n 1 || true)"
  [ -n "$NVM_LAST" ] && NVM_NODE_DIR="$HOME/.nvm/versions/node/$NVM_LAST/bin"
fi
export PATH="$HOME/.local/node/bin:/opt/homebrew/opt/node@20/bin:/opt/homebrew/bin:/usr/local/bin:${NVM_NODE_DIR:+$NVM_NODE_DIR:}$PATH"

echo "============================================================"
echo "  WANTAP - Menjalankan Server (macOS - npm start)"
echo "  Buka browser: http://localhost:3000"
echo "============================================================"
echo ""

ensure_node() {
  if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
    return 0
  fi

  echo "[INFO] Node.js / npm belum terpasang. Mengunduh dan memasang Node.js LTS secara otomatis..."

  if command -v brew >/dev/null 2>&1; then
    echo "[INFO] Mencoba instalasi Node.js LTS melalui Homebrew..."
    (brew install node@20 && brew link --overwrite --force node@20) || brew install node || true
    export PATH="/opt/homebrew/opt/node@20/bin:/opt/homebrew/bin:/usr/local/opt/node@20/bin:/usr/local/bin:$PATH"
    hash -r 2>/dev/null || true
    if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
      echo "[OK] Node.js $(node -v) | npm $(npm -v) siap digunakan."
      echo ""
      return 0
    fi
  fi

  echo "[INFO] Mengunduh installer resmi Node.js LTS (.pkg) dari nodejs.org..."
  local PKG_NAME=""
  PKG_NAME="$(curl -fsSL https://nodejs.org/dist/latest-v20.x/SHASUMS256.txt 2>/dev/null | grep -oE "node-v20\.[0-9]+\.[0-9]+\.pkg" | head -n 1 || true)"
  [ -z "$PKG_NAME" ] && PKG_NAME="node-v20.18.3.pkg"
  local PKG_URL="https://nodejs.org/dist/latest-v20.x/${PKG_NAME}"
  if [ "$PKG_NAME" = "node-v20.18.3.pkg" ]; then
    PKG_URL="https://nodejs.org/dist/v20.18.3/${PKG_NAME}"
  fi
  local TMP_PKG="/tmp/${PKG_NAME}"

  if curl -fsSL "$PKG_URL" -o "$TMP_PKG"; then
    echo "[INFO] Memasang $PKG_NAME (mungkin meminta password macOS Anda)..."
    sudo installer -pkg "$TMP_PKG" -target / || true
    rm -f "$TMP_PKG"
    export PATH="/usr/local/bin:/opt/homebrew/bin:$PATH"
    hash -r 2>/dev/null || true
    if command -v node >/dev/null 2>&1 && command -v npm >/dev/null 2>&1; then
      echo "[OK] Node.js $(node -v) | npm $(npm -v) siap digunakan."
      echo ""
      return 0
    fi
  fi

  echo "[INFO] Mencoba unduhan langsung Node.js LTS ke ~/.local/node..."
  local ARCH="x64"
  [ "$(uname -m)" = "arm64" ] && ARCH="arm64"
  local TAR_NAME=""
  TAR_NAME="$(curl -fsSL https://nodejs.org/dist/latest-v20.x/SHASUMS256.txt 2>/dev/null | grep -oE "node-v20\.[0-9]+\.[0-9]+-darwin-${ARCH}\.tar\.gz" | head -n 1 || true)"
  [ -z "$TAR_NAME" ] && TAR_NAME="node-v20.18.3-darwin-${ARCH}.tar.gz"
  local TAR_URL="https://nodejs.org/dist/latest-v20.x/${TAR_NAME}"
  if [ "$TAR_NAME" = "node-v20.18.3-darwin-${ARCH}.tar.gz" ]; then
    TAR_URL="https://nodejs.org/dist/v20.18.3/${TAR_NAME}"
  fi
  local TMP_TAR="/tmp/${TAR_NAME}"

  curl -fsSL "$TAR_URL" -o "$TMP_TAR" || { rm -f "$TMP_TAR"; return 1; }
  mkdir -p "$HOME/.local/node"
  rm -rf "$HOME/.local/node"/*
  tar -xzf "$TMP_TAR" -C "$HOME/.local/node" --strip-components=1 || { rm -f "$TMP_TAR"; return 1; }
  rm -f "$TMP_TAR"

  export PATH="$HOME/.local/node/bin:$PATH"
  for rc in "$HOME/.zshrc" "$HOME/.bash_profile" "$HOME/.profile"; do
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
