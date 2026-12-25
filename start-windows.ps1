$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

Write-Host "============================================================" -ForegroundColor Green
Write-Host "  WANTAP - Menjalankan Server (PowerShell - npm start)" -ForegroundColor Green
Write-Host "  Buka browser: http://localhost:3000" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
Write-Host ""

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
  $openHelper = Join-Path $PSScriptRoot "scripts\open-browser.mjs"
  & node $openHelper "http://localhost:3000" "--check-only" *> $null
  if ($LASTEXITCODE -eq 0) {
    Write-Host "[INFO] Server sudah berjalan di http://localhost:3000. Membuka browser..." -ForegroundColor Cyan
    Start-Sleep -Seconds 2
    exit 0
  }

  if (-not (Test-Path (Join-Path $PSScriptRoot "node_modules"))) {
    Write-Host "[INFO] node_modules belum ditemukan. Menjalankan instalasi otomatis..." -ForegroundColor Yellow
    npm install --force --legacy-peer-deps
    npm run setup
  } elseif (-not (Test-Path (Join-Path $PSScriptRoot "server.js"))) {
    Write-Host "[INFO] server.js belum dibangun. Menjalankan npm run build..." -ForegroundColor Yellow
    npm run build
  }

  Write-Host "[INFO] Menyalakan server dan akan membuka http://localhost:3000 di browser secara otomatis..." -ForegroundColor Cyan
  Start-Process -FilePath "node" -ArgumentList @($openHelper, "http://localhost:3000") -WindowStyle Hidden
  npm start
} catch {
  Write-Host "`n[ERROR] $($_.Exception.Message)" -ForegroundColor Red
}

Read-Host "`nServer berhenti. Tekan Enter untuk menutup"
