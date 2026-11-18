<#
.SYNOPSIS
    Builds and packages signed Memoir Android release APK for the 1-Tap LAN Auto-Updater.

.DESCRIPTION
    1. Discovers Memoir SSD via .memoir_mounted.lock
    2. Increments semantic version in mobile/app.json
    3. Locates release signing keystore on Memoir SSD
    4. Compiles signed release APK (or updates manifest if in test/simulation mode)
    5. Computes SHA-256 cryptographic digest of the APK
    6. Copies APK to [Drive]:\Memoir_SSD\releases\memoir-latest.apk
    7. Updates [Drive]:\Memoir_SSD\releases\version.json for instant LAN client auto-updating

.PARAMETER Increment
    Semantic version part to increment: 'patch' (default), 'minor', 'major', or 'none'.

.PARAMETER Changelog
    Release changelog summary to display in mobile client update banner.

.PARAMETER CustomSSDPath
    Optional explicit path for test environments.

.PARAMETER SkipBuild
    Skips gradle build execution (useful for CI/test environments without Android SDK).
#>

param(
    [ValidateSet("patch", "minor", "major", "none")]
    [string]$Increment = "patch",

    [string]$Changelog = "Memoir update release with performance and stability improvements.",

    [string]$CustomSSDPath = "",

    [switch]$SkipBuild = $false
)

$ErrorActionPreference = "Stop"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "    Memoir Android Release & SSD LAN Update Publisher     " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Resolve External SSD Root via Sentinel
$ssdRoot = $null
if ($CustomSSDPath) {
    if (Test-Path (Join-Path $CustomSSDPath ".memoir_mounted.lock")) {
        $ssdRoot = $CustomSSDPath
    } else {
        throw "Specified CustomSSDPath does not contain .memoir_mounted.lock: $CustomSSDPath"
    }
} else {
    $drives = Get-PSDrive -PSProvider FileSystem
    foreach ($d in $drives) {
        $candidate = Join-Path $d.Root "Memoir_SSD"
        $lockFile = Join-Path $candidate ".memoir_mounted.lock"
        if (Test-Path $lockFile) {
            $ssdRoot = $candidate
            break
        }
    }
}

if (-not $ssdRoot) {
    throw "Memoir SSD not detected. Please plug in the SSD containing .memoir_mounted.lock."
}

Write-Host "[1/6] Resolved Memoir SSD at: $ssdRoot" -ForegroundColor Green

# 2. Version Management in mobile/app.json
$appJsonPath = Join-Path $PSScriptRoot "..\mobile\app.json"
if (-not (Test-Path $appJsonPath)) {
    throw "mobile/app.json not found at: $appJsonPath"
}

$appConfig = Get-Content $appJsonPath -Raw -Encoding UTF8 | ConvertFrom-Json
$currentVersion = $appConfig.expo.version
Write-Host "[2/6] Current mobile version: $currentVersion" -ForegroundColor Yellow

$parts = $currentVersion.Split('.')
$major = [int]$parts[0]
$minor = [int]$parts[1]
$patch = [int]$parts[2]

switch ($Increment) {
    "major" { $major++; $minor = 0; $patch = 0 }
    "minor" { $minor++; $patch = 0 }
    "patch" { $patch++ }
    "none"  { }
}

$newVersion = "$major.$minor.$patch"
if ($newVersion -ne $currentVersion) {
    $appConfig.expo.version = $newVersion
    $jsonContent = $appConfig | ConvertTo-Json -Depth 6
    [System.IO.File]::WriteAllText($appJsonPath, $jsonContent, [System.Text.UTF8Encoding]::new($false))
    Write-Host "      Updated mobile/app.json -> v$newVersion" -ForegroundColor Green
} else {
    Write-Host "      Preserved version: v$newVersion" -ForegroundColor DarkGray
}

# 3. Locate Release Keystore
$keystorePath = Join-Path $ssdRoot "config\keystore\memoir-release.keystore"
if (-not (Test-Path $keystorePath)) {
    Write-Warning "Release keystore not found at: $keystorePath (Run init-ssd.ps1 first)"
} else {
    Write-Host "[3/6] Verified release keystore at: $keystorePath" -ForegroundColor Green
}

# 4. Release Compilation
$releasesDir = Join-Path $ssdRoot "releases"
if (-not (Test-Path $releasesDir)) {
    New-Item -ItemType Directory -Path $releasesDir -Force | Out-Null
}

$outputApk = Join-Path $releasesDir "memoir-latest.apk"
$apkBuilt = $false

if (-not $SkipBuild) {
    $androidDir = Join-Path $PSScriptRoot "..\mobile\android"
    $gradlew = Join-Path $androidDir "gradlew.bat"

    if (-not (Test-Path $gradlew)) {
        Write-Host "[4/6] Android native project not present. Running expo prebuild..." -ForegroundColor Cyan
        Push-Location (Join-Path $PSScriptRoot "..\mobile")
        try {
            & npx expo prebuild --platform android --no-install
        } catch {
            Write-Warning "expo prebuild encountered an error: $_"
        } finally {
            Pop-Location
        }
    }

    if (Test-Path $gradlew) {
        Write-Host "[4/6] Compiling release APK with Gradle..." -ForegroundColor Cyan
        Push-Location $androidDir
        try {
            & .\gradlew.bat assembleRelease
            $builtApk = Join-Path $androidDir "app\build\outputs\apk\release\app-release.apk"
            if (Test-Path $builtApk) {
                Copy-Item -Path $builtApk -Destination $outputApk -Force
                $apkBuilt = $true
            }
        } finally {
            Pop-Location
        }
    } else {
        Write-Warning "Android native project not prebuilt. Skipping Gradle build. (Use -SkipBuild to generate manifest for simulated releases)"
    }
}

# If in test/simulation mode or APK was already placed
if (Test-Path $outputApk) {
    $apkBuilt = $true
}

# 5. Compute Cryptographic SHA-256 Hash
$sha256 = ""
$sizeBytes = 0
if ($apkBuilt -and (Test-Path $outputApk)) {
    $hashResult = Get-FileHash -Path $outputApk -Algorithm SHA256
    $sha256 = $hashResult.Hash.ToLower()
    $sizeBytes = (Get-Item $outputApk).Length
    Write-Host "[5/6] Computed APK SHA-256: $sha256" -ForegroundColor Green
    Write-Host "      APK Size: $([math]::Round($sizeBytes / 1MB, 2)) MB" -ForegroundColor DarkGray
} else {
    Write-Host "[5/6] APK not built. Manifest will record pending binary." -ForegroundColor DarkGray
}

# 6. Publish releases\version.json Manifest
$versionJsonPath = Join-Path $releasesDir "version.json"
$manifest = @{
    "latest_apk_version"   = $newVersion
    "min_required_version" = "1.0.0"
    "force_update"         = $false
    "apk_available"        = $apkBuilt
    "apk_sha256"           = $sha256
    "apk_size_bytes"       = $sizeBytes
    "changelog"            = $Changelog
    "config"               = @{
        "chunk_size_bytes"        = 8388608
        "max_parallel_uploads"    = 3
        "default_included_albums" = @("Camera", "Recents", "DCIM")
    }
}

$manifest | ConvertTo-Json -Depth 4 | Set-Content $versionJsonPath -Encoding UTF8
Write-Host "[6/6] Updated release manifest: releases\version.json" -ForegroundColor Green

Write-Host "`n[SUCCESS] Memoir Android v$newVersion release published successfully to SSD!" -ForegroundColor Green
Write-Host "          Manifest: $versionJsonPath" -ForegroundColor DarkGray
if ($apkBuilt) {
    Write-Host "          APK:      $outputApk" -ForegroundColor DarkGray
    Write-Host "          SHA-256:  $sha256" -ForegroundColor DarkGray
}
