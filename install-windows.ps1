$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

Write-Host "============================================================" -ForegroundColor Green
Write-Host "  WANTAP - Instalasi Paksa Semua Paket (PowerShell)" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
Write-Host "Folder proyek: $((Get-Location).Path)`n"

function Refresh-NodePath {
  $machinePath = [Environment]::GetEnvironmentVariable("Path", "Machine")
  $userPath = [Environment]::GetEnvironmentVariable("Path", "User")
  $nodeDir = Join-Path $env:ProgramFiles "nodejs"
  $env:Path = "$nodeDir;$machinePath;$userPath;$env:Path"
}

function Ensure-NodeInstalled {
  $nodeDir = Join-Path $env:ProgramFiles "nodejs"
  if (Test-Path (Join-Path $nodeDir "node.exe")) {
    $env:Path = "$nodeDir;$env:Path"
  }
  if ((Get-Command node -ErrorAction SilentlyContinue) -and (Get-Command npm -ErrorAction SilentlyContinue)) {
    return $true
  }

  Write-Host "[INFO] Node.js / npm belum terpasang. Mengunduh dan memasang Node.js LTS secara otomatis..." -ForegroundColor Yellow
  if (Get-Command winget -ErrorAction SilentlyContinue) {
    Write-Host "[INFO] Mencoba instalasi Node.js LTS melalui winget..." -ForegroundColor Cyan
    & winget install -e --id OpenJS.NodeJS.LTS --accept-source-agreements --accept-package-agreements
    Refresh-NodePath
    if ((Get-Command node -ErrorAction SilentlyContinue) -and (Get-Command npm -ErrorAction SilentlyContinue)) {
      Write-Host "[OK] Node.js $(node -v) siap digunakan.`n" -ForegroundColor Green
      return $true
    }
  }

  Write-Host "[INFO] Mengunduh installer resmi Node.js LTS dari nodejs.org..." -ForegroundColor Cyan
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq "ARM64") { "arm64" } else { "x64" }
  $ver = "v20.18.3"
  try {
    $index = Invoke-RestMethod "https://nodejs.org/dist/index.json" -TimeoutSec 20
    $lts = $index | Where-Object { $_.lts -ne $false } | Select-Object -First 1
    if ($lts -and $lts.version) { $ver = $lts.version }
  } catch { }

  $msiUrl = "https://nodejs.org/dist/$ver/node-$ver-$arch.msi"
  $msiPath = Join-Path $env:TEMP "node-$ver-$arch.msi"
  try {
    Write-Host "[INFO] Mengunduh $msiUrl" -ForegroundColor Cyan
    Invoke-WebRequest -Uri $msiUrl -OutFile $msiPath -UseBasicParsing
    $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
    if ($isAdmin) {
      Start-Process -FilePath "msiexec.exe" -ArgumentList @("/i", "`"$msiPath`"", "/qn", "/norestart") -Wait
    } else {
      Start-Process -FilePath "msiexec.exe" -ArgumentList @("/i", "`"$msiPath`"", "/passive", "/norestart") -Verb RunAs -Wait
    }
  } catch {
    Write-Host "[ERROR] Gagal mengunduh atau memasang Node.js: $($_.Exception.Message)" -ForegroundColor Red
    return $false
  } finally {
    Remove-Item $msiPath -Force -ErrorAction SilentlyContinue
  }

  Refresh-NodePath
  if ((Get-Command node -ErrorAction SilentlyContinue) -and (Get-Command npm -ErrorAction SilentlyContinue)) {
    Write-Host "[OK] Node.js $(node -v) siap digunakan.`n" -ForegroundColor Green
    return $true
  }
  Write-Host "[ERROR] Node.js belum terdeteksi di PATH. Tutup lalu buka ulang PowerShell." -ForegroundColor Red
  return $false
}

if (-not (Ensure-NodeInstalled)) {
  Read-Host "Tekan Enter untuk menutup"
  exit 1
}

try {
  Write-Host "[1/4] Memaksa instalasi paket proyek utama (npm install --force --legacy-peer-deps)..." -ForegroundColor Cyan
  npm install --force --legacy-peer-deps
  if ($LASTEXITCODE -ne 0) { throw "npm install gagal dengan kode $LASTEXITCODE" }

  Write-Host "`n[2/4] Memasang modul WhatsApp lokal (whatsapp-web.js & qrcode-terminal)..." -ForegroundColor Cyan
  npm install --no-save --force --legacy-peer-deps whatsapp-web.js qrcode-terminal
  if ($LASTEXITCODE -ne 0) {
    Write-Host "[WARN] Lanjut melalui setup-local..." -ForegroundColor Yellow
  }

  Write-Host "`n[3/4] Menjalankan deteksi browser & build proyek (npm run setup)..." -ForegroundColor Cyan
  npm run setup
  if ($LASTEXITCODE -ne 0) { throw "npm run setup gagal dengan kode $LASTEXITCODE" }

  $standaloneDir = Join-Path $PSScriptRoot "fixed-standalone"
  if (Test-Path (Join-Path $standaloneDir "package.json")) {
    Write-Host "`n[4/4] Memasang paket folder fixed-standalone..." -ForegroundColor Cyan
    Push-Location $standaloneDir
    try {
      npm install --force --legacy-peer-deps
    } finally {
      Pop-Location
    }
  }

  Write-Host "`n============================================================" -ForegroundColor Green
  Write-Host "  [SELESAI] Semua kebutuhan paket berhasil dipasang!" -ForegroundColor Green
  Write-Host "  Jalankan start-windows.ps1 atau start-windows.bat." -ForegroundColor Green
  Write-Host "============================================================" -ForegroundColor Green
} catch {
  Write-Host "`n[ERROR] $($_.Exception.Message)" -ForegroundColor Red
}

Read-Host "`nTekan Enter untuk menutup"
