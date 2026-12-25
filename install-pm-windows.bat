@echo off
setlocal enabledelayedexpansion
title WANTAP - Install & Jalankan Background PM2 (Windows)
cd /d "%~dp0"

echo ============================================================
echo   WANTAP - Install ^& Jalankan Background PM2 (Windows)
echo ============================================================
echo Folder proyek: %CD%
echo.

call :ensure_node
if errorlevel 1 (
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
exit /b 0

:ensure_node
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
where node >nul 2>&1
if not errorlevel 1 (
  where npm >nul 2>&1
  if not errorlevel 1 exit /b 0
)

echo [INFO] Node.js / npm belum terpasang. Mengunduh dan memasang Node.js LTS secara otomatis...
where winget >nul 2>&1
if not errorlevel 1 (
  echo [INFO] Mencoba instalasi Node.js LTS melalui winget...
  winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
  call :refresh_path
  where node >nul 2>&1
  if not errorlevel 1 (
    where npm >nul 2>&1
    if not errorlevel 1 goto :node_ready
  )
)

echo [INFO] Mengunduh installer resmi Node.js LTS dari nodejs.org...
powershell -NoProfile -ExecutionPolicy Bypass -Command "[Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $q=[char]34; $arch=if($env:PROCESSOR_ARCHITECTURE -eq 'ARM64'){'arm64'}else{'x64'}; $ver='v20.18.3'; try{$idx=Invoke-RestMethod 'https://nodejs.org/dist/index.json' -TimeoutSec 20; $lts=$idx | Where-Object {$_.lts -ne $false} | Select-Object -First 1; if($lts -and $lts.version){$ver=$lts.version}}catch{}; $url='https://nodejs.org/dist/'+$ver+'/node-'+$ver+'-'+$arch+'.msi'; $out=Join-Path $env:TEMP ('node-'+$ver+'-'+$arch+'.msi'); Write-Host ('[INFO] Mengunduh ' + $url); Invoke-WebRequest -Uri $url -OutFile $out -UseBasicParsing; $isAdmin=([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator); $msiArgs='/i '+$q+$out+$q+' /passive /norestart'; if($isAdmin){$msiArgs='/i '+$q+$out+$q+' /qn /norestart'; Start-Process msiexec.exe -ArgumentList $msiArgs -Wait}else{Start-Process msiexec.exe -ArgumentList $msiArgs -Verb RunAs -Wait}; Remove-Item $out -Force -ErrorAction SilentlyContinue"
if errorlevel 1 (
  echo [ERROR] Gagal mengunduh atau memasang Node.js secara otomatis.
  echo Silakan unduh manual dari https://nodejs.org/
  exit /b 1
)

call :refresh_path
where node >nul 2>&1
if errorlevel 1 goto :node_failed
where npm >nul 2>&1
if errorlevel 1 goto :node_failed

:node_ready
for /f "delims=" %%V in ('node -v 2^>nul') do echo [OK] Node.js %%V siap digunakan.
echo.
exit /b 0

:node_failed
echo [ERROR] Node.js masih belum terdeteksi di PATH setelah instalasi.
echo Tutup dan buka kembali terminal, lalu jalankan ulang script ini.
exit /b 1

:refresh_path
if exist "%ProgramFiles%\nodejs\node.exe" set "PATH=%ProgramFiles%\nodejs;%PATH%"
if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "PATH=%ProgramFiles(x86)%\nodejs;%PATH%"
for /f "usebackq delims=" %%P in (`powershell -NoProfile -ExecutionPolicy Bypass -Command "[Environment]::GetEnvironmentVariable('Path','Machine')+';'+[Environment]::GetEnvironmentVariable('Path','User')" 2^>nul`) do set "PATH=%%P;%ProgramFiles%\nodejs;%PATH%"
exit /b 0

