$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

Write-Host "============================================================" -ForegroundColor Green
Write-Host "  WANTAP - Instalasi Paksa Semua Paket (PowerShell)" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
Write-Host "Folder proyek: $((Get-Location).Path)`n"

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "[ERROR] Node.js belum terpasang. Unduh dari https://nodejs.org/" -ForegroundColor Red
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
