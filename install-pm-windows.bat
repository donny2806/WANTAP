@echo off
setlocal enabledelayedexpansion
title WANTAP - Install & Jalankan Background PM2 (Windows)
cd /d "%~dp0"

echo ============================================================
echo   WANTAP - Install ^& Jalankan Background PM2 (Windows)
echo ============================================================
echo Folder proyek: %CD%
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js belum terpasang di komputer ini.
  echo Silakan unduh dan pasang Node.js LTS dari https://nodejs.org/
  pause
  exit /b 1
)

where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] npm tidak ditemukan. Pastikan Node.js terpasang dengan benar.
  pause
  exit /b 1
)

if not exist "%~dp0node_modules" (
  echo [1/4] Memasang paket proyek utama...
  call npm install --force --legacy-peer-deps
  if errorlevel 1 (
    echo [ERROR] Gagal menjalankan npm install.
    pause
    exit /b 1
  )
) else (
  echo [1/4] node_modules sudah tersedia.
)

if not exist "%~dp0server.js" (
  echo [INFO] Membangun server produksi (npm run setup / build^)...
  call npm run setup
  if errorlevel 1 (
    call npm run build
    if errorlevel 1 (
      echo [ERROR] Gagal melakukan build proyek.
      pause
      exit /b 1
    )
  )
)

echo.
echo [2/4] Memeriksa ^& memasang PM2...
where pm2 >nul 2>&1
if errorlevel 1 (
  call npm install -g pm2
  if errorlevel 1 (
    echo [ERROR] Gagal memasang PM2 secara global. Coba jalankan sebagai Administrator.
    pause
    exit /b 1
  )
)
echo [OK] PM2 siap digunakan.

if not exist "%~dp0logs" mkdir "%~dp0logs"

echo.
echo [3/4] Menjalankan WANTAP di background dengan PM2...
call pm2 describe wantap >nul 2>&1
if errorlevel 1 (
  call pm2 start ecosystem.config.cjs --update-env
) else (
  call pm2 restart ecosystem.config.cjs --update-env
)
if errorlevel 1 (
  echo [ERROR] Gagal menjalankan WANTAP dengan PM2.
  pause
  exit /b 1
)

echo.
echo [4/4] Menyimpan proses PM2 ^& menyiapkan auto-start Windows...
call pm2 save
call npm install -g pm2-windows-startup >nul 2>&1
if not errorlevel 1 (
  call pm2-startup install >nul 2>&1
)

echo.
echo ============================================================
echo   [SELESAI] WANTAP berjalan otomatis di background (PM2^)!
echo   Akses browser : http://localhost:3000
echo   Cek status    : pm2 status
echo   Lihat log/QR  : pm2 logs wantap
echo   Stop server   : pm2 stop wantap
echo ============================================================
start "" http://localhost:3000
pause
