# Play Store release build: the web app for Android, then a signed App Bundle (.aab, what you
# upload to Play) and a signed APK (to install on a test phone).
#
#   powershell -ExecutionPolicy Bypass -File scripts\build-release.ps1
#
# Needs JDK 21 and the Android SDK (platform 36). JAVA_HOME / ANDROID_HOME are used when set,
# otherwise the folders below. Signing comes from android\keystore.properties - see
# docs\play-store-release.md. Without it the files are built unsigned (Play refuses those).
param(
  [string]$JavaHome = $(if ($env:JAVA_HOME) { $env:JAVA_HOME } else { 'D:\Android\jdk-21.0.13.1+2' }),
  [string]$GradleHome = $(if ($env:GRADLE_USER_HOME) { $env:GRADLE_USER_HOME } else { 'D:\Android\gradle-home' })
)
$ErrorActionPreference = 'Stop'
$frontend = Split-Path -Parent $PSScriptRoot
Set-Location $frontend

if (-not (Test-Path (Join-Path $JavaHome 'bin\java.exe'))) { throw "JDK 21 not found at $JavaHome - set JAVA_HOME." }
$env:JAVA_HOME = $JavaHome
$env:GRADLE_USER_HOME = $GradleHome

$signed = Test-Path 'android\keystore.properties'
if (-not $signed) { Write-Warning 'android\keystore.properties is missing: the release will be UNSIGNED (fine for a test build, not for Play).' }

Write-Host '1/2  Web app for Android (vite build --mode android + cap sync)...'
npm run build:android
if ($LASTEXITCODE -ne 0) { throw 'Web build failed.' }

Write-Host '2/2  App Bundle + APK (gradle bundleRelease assembleRelease)...'
Set-Location android
.\gradlew.bat bundleRelease assembleRelease --console=plain
if ($LASTEXITCODE -ne 0) { throw 'Gradle release build failed.' }

$aab = Get-ChildItem 'app\build\outputs\bundle\release\*.aab' | Select-Object -First 1
$apk = Get-ChildItem 'app\build\outputs\apk\release\*.apk' | Select-Object -First 1
Write-Host ''
Write-Host "Done ($(if ($signed) { 'signed' } else { 'UNSIGNED' })):"
Write-Host "  Upload to Play:  $($aab.FullName)  ($([math]::Round($aab.Length / 1MB, 1)) MB)"
Write-Host "  Test APK:        $($apk.FullName)  ($([math]::Round($apk.Length / 1MB, 1)) MB)"
