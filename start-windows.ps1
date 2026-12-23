$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

Write-Host "============================================================" -ForegroundColor Green
Write-Host "  WANTAP - Menjalankan Server (PowerShell - npm start)" -ForegroundColor Green
Write-Host "  Buka browser: http://localhost:3000" -ForegroundColor Green
Write-Host "============================================================" -ForegroundColor Green
Write-Host ""

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "[ERROR] Node.js belum terpasang. Unduh dari https://nodejs.org/" -ForegroundColor Red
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
