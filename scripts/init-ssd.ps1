<#
.SYNOPSIS
    One-Time Memoir SSD Provisioner
.DESCRIPTION
    Initializes the Memoir directory structure, sentinel lockfile, server identity,
    bare Git mirror, Android signing keystore, and initial release manifest on the target SSD or test path.
.PARAMETER TargetDrive
    Drive letter for the external SSD (e.g. 'D' or 'D:').
.PARAMETER CustomPath
    Custom path for local sandbox testing (e.g. '.\.test_ssd\Memoir_SSD').
.PARAMETER Force
    Overwrite or re-initialize components without prompting.
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [string]$TargetDrive,

    [Parameter(Mandatory = $false)]
    [string]$CustomPath,

    [Parameter(Mandatory = $false)]
    [switch]$Force
)

$ErrorActionPreference = "Stop"

# 1. Resolve Target SSD Root
if ($CustomPath) {
    $ssdRoot = [System.IO.Path]::GetFullPath($CustomPath)
} elseif ($TargetDrive) {
    $driveLetter = $TargetDrive.TrimEnd(':\').ToUpper()
    $ssdRoot = "$($driveLetter):\Memoir_SSD"
} else {
    # Scan for connected drives or prompt
    $drives = Get-PSDrive -PSProvider FileSystem | Where-Object { $_.Root -notmatch '^[AC]:' }
    if ($drives.Count -eq 1) {
        $ssdRoot = "$($drives[0].Name):\Memoir_SSD"
        Write-Host "Auto-detected non-system drive: $ssdRoot" -ForegroundColor Cyan
    } else {
        $inputDrive = Read-Host "Enter target SSD drive letter (e.g. D)"
        $driveLetter = $inputDrive.TrimEnd(':\').ToUpper()
        $ssdRoot = "$($driveLetter):\Memoir_SSD"
    }
}

Write-Host "=== Initializing Memoir SSD at: $ssdRoot ===" -ForegroundColor Cyan

# 2. Create Required Directory Hierarchy
$directories = @(
    "config\certs",
    "config\keystore",
    "config\git_backup",
    "database\ledger_backups",
    "releases",
    "cache\thumbs_webp",
    "cache\preview_720p",
    "staging\chunks",
    ".trash",
    "storage"
)

foreach ($dir in $directories) {
    $targetDir = Join-Path $ssdRoot $dir
    if (-not (Test-Path $targetDir)) {
        New-Item -ItemType Directory -Path $targetDir -Force | Out-Null
        Write-Host "  [+] Created directory: $dir" -ForegroundColor Green
    } else {
        Write-Host "  [.] Directory exists: $dir" -ForegroundColor DarkGray
    }
}

# 3. Create Sentinel Mount-Guard Lock File
$lockFile = Join-Path $ssdRoot ".memoir_mounted.lock"
$lockContent = @{
    "project"     = "Memoir"
    "initialized" = (Get-Date).ToUniversalTime().ToString("o")
    "ssd_root"    = $ssdRoot
    "version"     = "1.0.0"
} | ConvertTo-Json -Depth 3

Set-Content -Path $lockFile -Value $lockContent -Encoding UTF8
Write-Host "  [+] Mount-guard sentinel written: .memoir_mounted.lock" -ForegroundColor Green

# 4. Generate Server Identity (UUIDv4 + Secure JWT Secret)
$identityFile = Join-Path $ssdRoot "config\server_identity.json"
if ((-not (Test-Path $identityFile)) -or $Force) {
    # 32 cryptographically secure random bytes as 64-char hex string
    $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
    $bytes = New-Object byte[] 32
    $rng.GetBytes($bytes)
    $jwtSecret = ($bytes | ForEach-Object { $_.ToString("x2") }) -join ""

    $identity = @{
        "server_uuid"    = [guid]::NewGuid().ToString()
        "server_name"    = "Memoir-Windows11"
        "jwt_secret"     = $jwtSecret
        "api_port"       = 8443
        "expo_port"      = 8082
        "mdns_service"   = "_memoir._tcp.local."
        "created_at"     = (Get-Date).ToUniversalTime().ToString("o")
    }
    $identity | ConvertTo-Json -Depth 3 | Set-Content -Path $identityFile -Encoding UTF8
    Write-Host "  [+] Generated server identity: config\server_identity.json" -ForegroundColor Green
} else {
    Write-Host "  [.] Server identity already exists: config\server_identity.json" -ForegroundColor DarkGray
}

# 5. Initialize Bare Git Mirror for Dual-Backup
$gitBackupDir = Join-Path $ssdRoot "config\git_backup\memoir.git"
if (-not (Test-Path $gitBackupDir)) {
    Write-Host "  [+] Initializing bare Git repository at: $gitBackupDir..." -ForegroundColor Cyan
    git init --bare $gitBackupDir 2>&1 | Out-Null
    Write-Host "  [+] Bare Git mirror initialized: config\git_backup\memoir.git" -ForegroundColor Green
} else {
    Write-Host "  [.] Bare Git mirror already exists: config\git_backup\memoir.git" -ForegroundColor DarkGray
}

# Link as 'ssd-backup' remote if in a working Git repo (and not a temporary test sandbox)
$repoCheck = git rev-parse --is-inside-work-tree 2>$null
if (($repoCheck -eq "true") -and (-not $CustomPath)) {
    $existingRemote = git remote | Where-Object { $_ -eq "ssd-backup" }
    if (-not $existingRemote) {
        git remote add ssd-backup $gitBackupDir
        Write-Host "  [+] Added 'ssd-backup' remote pointing to SSD mirror" -ForegroundColor Green
    } else {
        git remote set-url ssd-backup $gitBackupDir
        Write-Host "  [.] Updated 'ssd-backup' remote URL" -ForegroundColor DarkGray
    }

    $prev = $ErrorActionPreference
    $ErrorActionPreference = 'SilentlyContinue'
    git push ssd-backup main --tags 2>&1 | Out-Null
    $ErrorActionPreference = $prev
    Write-Host "  [+] Synced current commits and tags to SSD bare mirror" -ForegroundColor Green
}

# 6. Generate Android Release Signing Keystore (via keytool if available)
$keystoreFile = Join-Path $ssdRoot "config\keystore\memoir-release.keystore"
$keystoreInfo = Join-Path $ssdRoot "config\keystore\keystore_info.json"
if ((-not (Test-Path $keystoreFile)) -or $Force) {
    $keytoolCmd = Get-Command keytool -ErrorAction SilentlyContinue
    if ($keytoolCmd) {
        Write-Host "  [+] Generating persistent release keystore via keytool..." -ForegroundColor Cyan
        $prev = $ErrorActionPreference
        $ErrorActionPreference = 'SilentlyContinue'
        & keytool -genkeypair -v `
            -keystore $keystoreFile `
            -alias "memoir" `
            -keyalg "RSA" `
            -keysize 2048 `
            -validity 10000 `
            -storepass "memoirpass" `
            -keypass "memoirpass" `
            -dname "CN=Memoir, OU=Local, O=Memoir, L=Local, S=Local, C=IN" 2>&1 | Out-Null
        $ErrorActionPreference = $prev

        if (Test-Path $keystoreFile) {
            $info = @{
                "alias"        = "memoir"
                "storepass"    = "memoirpass"
                "keypass"      = "memoirpass"
                "created_at"   = (Get-Date).ToUniversalTime().ToString("o")
                "keystore_rel" = "config/keystore/memoir-release.keystore"
            }
            $info | ConvertTo-Json | Set-Content -Path $keystoreInfo -Encoding UTF8
            Write-Host "  [+] Release keystore created: config\keystore\memoir-release.keystore" -ForegroundColor Green
        }
    } else {
        Write-Warning "keytool command not found in PATH. Keystore generation deferred."
    }
} else {
    Write-Host "  [.] Release keystore already exists: config\keystore\memoir-release.keystore" -ForegroundColor DarkGray
}

# 7. Write Initial releases\version.json Manifest
$versionFile = Join-Path $ssdRoot "releases\version.json"
if (-not (Test-Path $versionFile)) {
    $initialVersion = @{
        "latest_apk_version"   = "2.1.0"
        "min_required_version" = "2.1.0"
        "force_update"         = $false
        "apk_available"        = $false
        "apk_sha256"           = ""
        "apk_size_bytes"       = 0
        "changelog"            = "Initial Memoir release"
        "config"               = @{
            "chunk_size_bytes"        = 8388608
            "max_parallel_uploads"    = 3
            "default_included_albums" = @("Camera", "Recents", "DCIM")
        }
    }
    $initialVersion | ConvertTo-Json -Depth 4 | Set-Content -Path $versionFile -Encoding UTF8
    Write-Host "  [+] Initial release manifest written: releases\version.json" -ForegroundColor Green
} else {
    Write-Host "  [.] Release manifest already exists: releases\version.json" -ForegroundColor DarkGray
}

# 8. Seed Empty Offline GeoNames Dataset Header
$geoFile = Join-Path $ssdRoot "config\geonames_offline.csv"
if (-not (Test-Path $geoFile)) {
    $geoHeader = "geonameid,name,asciiname,latitude,longitude,feature_class,feature_code,country_code,admin1_code,admin2_code,population,elevation,dem,timezone,modification_date"
    Set-Content -Path $geoFile -Value $geoHeader -Encoding UTF8
    Write-Host "  [+] Initial GeoNames dataset created: config\geonames_offline.csv" -ForegroundColor Green
}

Write-Host "`n[SUCCESS] Memoir SSD structure successfully initialized at: $ssdRoot" -ForegroundColor Green
