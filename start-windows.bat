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

if not exist "%~dp0node_modules" (
  echo [INFO] node_modules belum ditemukan. Menjalankan instalasi otomatis...
  call npm install --force --legacy-peer-deps
  call npm run setup
) else if not exist "%~dp0server.js" (
  echo [INFO] server.js belum dibangun. Menjalankan npm run build...
  call npm run build
)

call npm start
if errorlevel 1 (
  echo.
  echo [ERROR] Server berhenti dengan kesalahan.
)
echo.
pause
