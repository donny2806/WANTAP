@echo off
setlocal
title WANTAP - Server (http://localhost:3000)
cd /d "%~dp0"

echo ============================================================
echo   WANTAP - Menjalankan Server (npm start)
echo   Buka browser: http://localhost:3000
echo ============================================================
echo.

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js belum terpasang. Unduh dari https://nodejs.org/
  pause
  exit /b 1
)

node "%~dp0scripts\open-browser.mjs" http://localhost:3000 --check-only >nul 2>&1
if not errorlevel 1 (
  echo [INFO] Server sudah berjalan di http://localhost:3000. Membuka browser...
  timeout /t 2 /nobreak >nul
  exit /b 0
)

if not exist "%~dp0node_modules" (
  echo [INFO] node_modules belum ditemukan. Menjalankan instalasi otomatis...
  call npm install --force --legacy-peer-deps
  call npm run setup
) else if not exist "%~dp0server.js" (
  echo [INFO] server.js belum dibangun. Menjalankan npm run build...
  call npm run build
)

echo [INFO] Menyalakan server dan akan membuka http://localhost:3000 di browser secara otomatis...
start "" /b node "%~dp0scripts\open-browser.mjs" http://localhost:3000
call npm start
if errorlevel 1 (
  echo.
  echo [ERROR] Server berhenti dengan kesalahan.
)
echo.
pause
