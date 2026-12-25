@echo off
setlocal
title WANTAP - Server (http://localhost:3000)
cd /d "%~dp0"

echo ============================================================
echo   WANTAP - Menjalankan Server (npm start)
echo   Buka browser: http://localhost:3000
echo ============================================================
echo.

call :ensure_node
if errorlevel 1 (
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

