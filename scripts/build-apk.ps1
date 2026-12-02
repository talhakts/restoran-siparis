$ErrorActionPreference = "Stop"

$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

# Gradle 8.14.3 ile uyumlu JDK 21'i otomatik bul
$jdk21 = Get-ChildItem "C:\Program Files\Java" -Directory -ErrorAction SilentlyContinue |
  Where-Object { $_.Name -like "jdk-21*" } |
  Select-Object -First 1 -ExpandProperty FullName

if ($jdk21) {
  $env:JAVA_HOME = $jdk21
} elseif (-not $env:JAVA_HOME) {
  throw "JDK 21 bulunamadı. JAVA_HOME ortam değişkenini JDK 21 olarak ayarlayın."
}

if (-not $env:ANDROID_HOME) {
  $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
}

Write-Host "Web arayüzü derleniyor ve Android projesine aktarılıyor..."
pnpm.cmd android:sync

Write-Host "APK derleniyor (JAVA_HOME=$($env:JAVA_HOME))..."
Set-Location "apps/web/android"
.\gradlew.bat assembleDebug

$apkPath = Join-Path (Get-Location) "app\build\outputs\apk\debug\app-debug.apk"
Write-Host "`nAPK hazır: $apkPath" -ForegroundColor Green
