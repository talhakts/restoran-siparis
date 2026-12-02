$ErrorActionPreference = "Stop"

# Kasa bilgisayarında tek süreçli üretim başlatıcı
$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

if (-not (Test-Path ".env")) {
  Write-Host "[UYARI] .env dosyası bulunamadı. Üretim için .env.example dosyasından kopyalayıp güçlü bir APP_SECRET tanımlayın." -ForegroundColor Yellow
}

if (-not (Test-Path "apps/web/dist/index.html")) {
  Write-Host "Web arayüzü derleniyor..."
  pnpm.cmd build:web
}

Write-Host "Veritabanı migration kontrol ediliyor..."
pnpm.cmd db:migrate

Write-Host "AdisyonPOS sunucusu başlatılıyor (port 3001)..."
pnpm.cmd start
