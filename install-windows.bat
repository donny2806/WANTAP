@echo off
setlocal enabledelayedexpansion
title WANTAP - Force Install Semua Paket (Windows CMD)
cd /d "%~dp0"

echo ============================================================
echo   WANTAP - Instalasi Paksa Semua Paket (Windows CMD)
echo ============================================================
echo Folder proyek: %CD%
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js belum terpasang di komputer ini.
  echo Silakan unduh dan pasang Node.js LTS dari https://nodejs.org/
  echo.
  pause
  exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] npm tidak ditemukan. Pastikan Node.js terpasang dengan benar.
  echo.
  pause
  exit /b 1
)

echo [1/4] Memaksa instalasi paket proyek utama (npm install --force --legacy-peer-deps)...
call npm install --force --legacy-peer-deps
if errorlevel 1 (
  echo [ERROR] Gagal menjalankan npm install di folder utama.
  pause
  exit /b 1
)

echo.
echo [2/4] Memasang modul WhatsApp lokal (whatsapp-web.js ^& qrcode-terminal)...
call npm install --no-save --force --legacy-peer-deps whatsapp-web.js qrcode-terminal
if errorlevel 1 (
  echo [WARN] Instalasi langsung modul WhatsApp mengalami kendala, melanjutkan lewat setup-local...
)

echo.
echo [3/4] Menjalankan deteksi browser ^& build proyek (npm run setup)...
call npm run setup
if errorlevel 1 (
  echo [ERROR] Proses npm run setup gagal.
  pause
  exit /b 1
)

if exist "%~dp0fixed-standalone\package.json" (
  echo.
  echo [4/4] Memasang paket folder fixed-standalone...
  pushd "%~dp0fixed-standalone"
  call npm install --force --legacy-peer-deps
  popd
)

echo.
echo ============================================================
echo   [SELESAI] Semua kebutuhan paket berhasil dipasang!
echo   Klik 2x "start-windows.bat" atau jalankan "npm start".
echo ============================================================
pause
