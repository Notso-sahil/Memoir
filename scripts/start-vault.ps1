<#
.SYNOPSIS
    Memoir Server Launcher & Dynamic Mount-Guard
.DESCRIPTION
    Scans for the Memoir SSD sentinel lockfile, sets $env:MEMOIR_SSD_ROOT, applies
    Windows Defender Firewall outbound WAN block rules, and starts FastAPI and Expo.
.PARAMETER DryRun
    Tests drive detection, environment resolution, and firewall rules without launching servers.
.PARAMETER Port
    FastAPI port (default 8443).
.PARAMETER ExpoPort
    Expo Metro port (default 8082).
.PARAMETER SkipFirewall
    Bypasses firewall rule creation (useful if running in non-elevated terminal).
.PARAMETER SkipExpo
    Launches FastAPI backend only without Expo bundler.
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [switch]$DryRun,

    [Parameter(Mandatory = $false)]
    [int]$Port = 8443,

    [Parameter(Mandatory = $false)]
    [int]$ExpoPort = 8082,

    [Parameter(Mandatory = $false)]
    [switch]$SkipFirewall,

    [Parameter(Mandatory = $false)]
    [switch]$SkipExpo
)

$ErrorActionPreference = "Stop"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "       MEMOIR: Air-Gapped Family Photo & Video Vault       " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Dynamic Drive Scanning & Mount-Guard Check
Write-Host "`n[1/4] Scanning for Memoir SSD Mount-Guard Sentinel..." -ForegroundColor Cyan

$ssdRoot = $null
$drives = Get-PSDrive -PSProvider FileSystem

foreach ($drive in $drives) {
    $candidatePath = Join-Path $drive.Root "Memoir_SSD\.memoir_mounted.lock"
    if (Test-Path $candidatePath) {
        $ssdRoot = Join-Path $drive.Root "Memoir_SSD"
        break
    }
}

if (-not $ssdRoot) {
    Write-Error "[ERROR] Memoir SSD not detected on any mounted drive. Please plug in your Memoir SSD with .memoir_mounted.lock."
    exit 1
}

$env:MEMOIR_SSD_ROOT = $ssdRoot
Write-Host "  [OK] Memoir SSD detected and verified at: $ssdRoot" -ForegroundColor Green

# 2. Resolve Python & Environment Binaries
Write-Host "`n[2/4] Verifying Host Binaries & Environment..." -ForegroundColor Cyan

$repoRoot = Split-Path -Parent $PSScriptRoot
$venvPython = Join-Path $repoRoot "backend\.venv\Scripts\python.exe"

if (Test-Path $venvPython) {
    $pythonExe = $venvPython
    Write-Host "  [OK] Using Memoir virtual environment Python: $pythonExe" -ForegroundColor Green
} else {
    $pythonCmd = Get-Command python -ErrorAction SilentlyContinue
    if (-not $pythonCmd) {
        Write-Error "[ERROR] Python 3.12+ was not found on your system PATH or in backend\.venv."
        exit 1
    }
    $pythonExe = $pythonCmd.Source
    Write-Host "  [WARN] Memoir venv not found; falling back to system Python: $pythonExe" -ForegroundColor Yellow
}

# 3. Configure Windows Defender Firewall Outbound WAN Block
Write-Host "`n[3/4] Configuring Outbound Firewall Isolation..." -ForegroundColor Cyan

$firewallRuleName = "Block-MemoirServerWAN"
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if ($SkipFirewall) {
    Write-Host "  [SKIP] Firewall configuration skipped (-SkipFirewall flag active)." -ForegroundColor Yellow
} elseif (-not $isAdmin) {
    Write-Warning "  [WARN] Terminal is not running as Administrator. Outbound WAN firewall rule cannot be modified without elevation. Run as Admin for 100% hardware firewall isolation."
} else {
    try {
        # Remove any stale previous rule
        Remove-NetFirewallRule -DisplayName $firewallRuleName -ErrorAction SilentlyContinue | Out-Null

        # Block all outbound internet traffic from python.exe
        New-NetFirewallRule -DisplayName $firewallRuleName `
            -Direction Outbound `
            -Program $pythonExe `
            -Action Block `
            -Description "Memoir zero-cloud enforcement: blocks Python from contacting external WAN." `
            -ErrorAction Stop | Out-Null

        Write-Host "  [OK] Windows Defender Firewall rule active: $firewallRuleName (Outbound WAN blocked for Python)" -ForegroundColor Green
    } catch {
        Write-Warning "  [WARN] Failed to configure firewall rule: $_"
    }
}

# 4. Discover Active Private LAN IPv4 Addresses
Write-Host "`n[4/4] Discovering Local Network Interfaces..." -ForegroundColor Cyan

$lanIPs = Get-NetIPAddress -AddressFamily IPv4 | Where-Object {
    $_.IPAddress -notmatch '^(127\.|169\.254\.)' -and $_.InterfaceAlias -notmatch 'Loopback'
} | Select-Object -ExpandProperty IPAddress

if ($lanIPs) {
    Write-Host "  Available Local LAN Addresses:" -ForegroundColor Green
    foreach ($ip in $lanIPs) {
        Write-Host "    - API Endpoint:    http://${ip}:${Port}/api/v1/system/ping" -ForegroundColor White
        Write-Host "    - Expo Metro URL:  exp://${ip}:${ExpoPort}" -ForegroundColor White
    }
} else {
    Write-Warning "  No active LAN adapter detected. Hotspot or Wi-Fi connection recommended."
}

# 5. Handle Dry-Run Mode
if ($DryRun) {
    Write-Host "`n[DRY RUN COMPLETE] Mount-guard and environment validation passed with zero errors." -ForegroundColor Green
    exit 0
}

# 6. Start Services
$pidFile = Join-Path $ssdRoot "staging\server_pids.json"
$pids = @{}

# Start FastAPI Backend
Write-Host "`nStarting FastAPI backend on port $Port..." -ForegroundColor Cyan
$backendDir = Join-Path (Split-Path -Parent $PSScriptRoot) "backend"

if (Test-Path (Join-Path $backendDir "app\main.py")) {
    $fastapiProcess = Start-Process -FilePath $pythonExe `
        -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "$Port" `
        -WorkingDirectory $backendDir `
        -PassThru

    $pids["fastapi_pid"] = $fastapiProcess.Id
    Write-Host "  [OK] FastAPI running (PID: $($fastapiProcess.Id))" -ForegroundColor Green

    # Automated Health-Check Handshake
    Write-Host "  Verifying FastAPI backend health..." -ForegroundColor DarkGray
    $healthy = $false
    for ($i = 1; $i -le 5; $i++) {
        Start-Sleep -Seconds 1
        try {
            $pingRes = Invoke-RestMethod -Uri "http://127.0.0.1:${Port}/api/v1/system/ping" -TimeoutSec 2 -ErrorAction Stop
            if ($pingRes.status -eq "ONLINE") {
                $healthy = $true
                break
            }
        } catch {
            # Waiting for uvicorn to bind
        }
    }
    if ($healthy) {
        Write-Host "  [OK] FastAPI health check verified (status: ONLINE)" -ForegroundColor Green
    } else {
        Write-Warning "  [WARN] FastAPI did not respond to ping within 5 seconds. Check console logs if server fails to accept connections."
    }
} else {
    Write-Warning "  Backend scaffold not yet present at backend/app/main.py (Phase 2)."
}

# Start Expo Mobile Server (if requested and present)
if (-not $SkipExpo) {
    $mobileDir = Join-Path (Split-Path -Parent $PSScriptRoot) "mobile"
    if (Test-Path (Join-Path $mobileDir "package.json")) {
        Write-Host "`nStarting Expo Metro server on port $ExpoPort (--lan --offline)..." -ForegroundColor Cyan
        $expoProcess = Start-Process -FilePath "npx" `
            -ArgumentList "expo", "start", "--lan", "--offline", "--port", "$ExpoPort" `
            -WorkingDirectory $mobileDir `
            -PassThru

        $pids["expo_pid"] = $expoProcess.Id
        Write-Host "  [OK] Expo Metro running (PID: $($expoProcess.Id))" -ForegroundColor Green
    } else {
        Write-Warning "  Mobile scaffold not yet present at mobile/ (Phase 3)."
    }
}

# Save PIDs for stop-vault.ps1
$pids | ConvertTo-Json | Set-Content -Path $pidFile -Encoding UTF8
Write-Host "`n[ONLINE] Memoir server running. Plugged in at: $ssdRoot" -ForegroundColor Green
Write-Host "To safely shutdown and unplug, run: .\scripts\stop-vault.ps1" -ForegroundColor Yellow
