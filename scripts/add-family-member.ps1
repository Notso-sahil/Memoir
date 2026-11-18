<#
.SYNOPSIS
    Memoir Family Member Provisioning Utility
.DESCRIPTION
    Adds or updates a family member account directly on the host Memoir server,
    creates their private storage directory on the SSD, and configures Argon2id auth.
.PARAMETER Username
    Unique lowercase alphanumeric username (e.g. 'sarah', 'mom', 'joseph').
.PARAMETER Password
    Plaintext password for local LAN authentication.
.PARAMETER DisplayName
    Friendly display name (e.g. 'Sarah', 'Mom').
.PARAMETER StorageQuotaGB
    Optional storage quota limit in GB (0 = unlimited).
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [string]$Username,

    [Parameter(Mandatory = $true, Position = 1)]
    [string]$Password,

    [Parameter(Mandatory = $true, Position = 2)]
    [string]$DisplayName,

    [Parameter(Mandatory = $false)]
    [int]$StorageQuotaGB = 0
)

$ErrorActionPreference = "Stop"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "        MEMOIR: Provision Family Member Account           " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Detect Memoir SSD Root
$ssdRoot = $null
$drives = Get-PSDrive -PSProvider FileSystem
foreach ($drive in $drives) {
    $candidate = Join-Path $drive.Root "Memoir_SSD\.memoir_mounted.lock"
    if (Test-Path $candidate) {
        $ssdRoot = Join-Path $drive.Root "Memoir_SSD"
        break
    }
}

if (-not $ssdRoot) {
    Write-Error "[ERROR] Memoir SSD lockfile not found. Please connect your Memoir SSD."
    exit 1
}

$env:MEMOIR_SSD_ROOT = $ssdRoot
Write-Host "  [OK] Memoir SSD detected at: $ssdRoot" -ForegroundColor Green

# 2. Resolve Python Executable
$repoRoot = Split-Path -Parent $PSScriptRoot
$venvPython = Join-Path $repoRoot "backend\.venv\Scripts\python.exe"

if (Test-Path $venvPython) {
    $pythonExe = $venvPython
} else {
    $pythonCmd = Get-Command python -ErrorAction SilentlyContinue
    if (-not $pythonCmd) {
        Write-Error "[ERROR] Python 3.12+ was not found on your system PATH or in backend\.venv."
        exit 1
    }
    $pythonExe = $pythonCmd.Source
}

# 3. Call backend seed_user via Python with safe sys.argv argument passing
$cleanUser = $Username.Trim().ToLower()
$quotaBytes = [int64]$StorageQuotaGB * 1024 * 1024 * 1024

$pyCode = @'
import sys
from pathlib import Path

repo_backend = sys.argv[1]
username = sys.argv[2]
password = sys.argv[3]
display_name = sys.argv[4]
quota_bytes = int(sys.argv[5])

sys.path.insert(0, repo_backend)
from app.auth import seed_user
from app.config import get_settings

settings = get_settings()
uid = seed_user(
    username=username,
    password=password,
    display_name=display_name,
    storage_quota_bytes=quota_bytes
)

# Ensure storage directory exists
storage_dir = settings.STORAGE_DIR / username
storage_dir.mkdir(parents=True, exist_ok=True)
print(f'SUCCESS:{uid}')
'@

$result = & $pythonExe -c $pyCode (Join-Path $repoRoot "backend") $cleanUser $Password $DisplayName $quotaBytes
if ($LASTEXITCODE -ne 0 -or -not ($result -match "SUCCESS:(.+)")) {
    Write-Error "[ERROR] Failed to provision family member account: $result"
    exit 1
}

$userId = $Matches[1]
Write-Host "`n[OK] Family member '$DisplayName' (@$cleanUser) successfully provisioned!" -ForegroundColor Green
Write-Host "  - User ID:    $userId" -ForegroundColor White
Write-Host "  - Storage:    $ssdRoot\storage\$cleanUser" -ForegroundColor White
Write-Host "  - Quota:      $(if ($StorageQuotaGB -eq 0) { 'Unlimited' } else { "$StorageQuotaGB GB" })" -ForegroundColor White
Write-Host "`nThey can now sign in from the Memoir mobile app on your local Wi-Fi." -ForegroundColor Cyan
