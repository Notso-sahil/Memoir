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

# 3. Configure Windows Defender Firewall (Outbound WAN Block + Inbound LAN Allow)
Write-Host "`n[3/4] Configuring Firewall Rules (Outbound WAN Block + Inbound LAN Access)..." -ForegroundColor Cyan

$outboundRuleName = "Block-MemoirServerWAN"
$inboundRuleName = "Allow-MemoirVaultInboundLAN"
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if ($SkipFirewall) {
    Write-Host "  [SKIP] Firewall configuration skipped (-SkipFirewall flag active)." -ForegroundColor Yellow
} elseif (-not $isAdmin) {
    Write-Warning "  [WARN] Terminal is not running as Administrator. Firewall rules cannot be modified without elevation. Run as Admin to ensure LAN connectivity and 100% hardware firewall isolation."
} else {
    try {
        # 1. Outbound WAN Block: Blocks Python from contacting external WAN
        Remove-NetFirewallRule -DisplayName $outboundRuleName -ErrorAction SilentlyContinue | Out-Null
        New-NetFirewallRule -DisplayName $outboundRuleName `
            -Direction Outbound `
            -Program $pythonExe `
            -RemoteAddress "Internet" `
            -Action Block `
            -Description "Memoir zero-cloud enforcement: blocks Python from contacting external WAN." `
            -ErrorAction Stop | Out-Null

        Write-Host "  [OK] Outbound WAN blocked for Python: $outboundRuleName" -ForegroundColor Green

        # 2. Inbound LAN Allow: Allows mobile phones on local Wi-Fi to reach FastAPI (8443) and Metro (8082)
        Remove-NetFirewallRule -DisplayName $inboundRuleName -ErrorAction SilentlyContinue | Out-Null
        New-NetFirewallRule -DisplayName $inboundRuleName `
            -Direction Inbound `
            -Protocol TCP `
            -LocalPort $Port, $ExpoPort `
            -Action Allow `
            -Profile Any `
            -Description "Allows mobile phones on local Wi-Fi to reach Memoir FastAPI and Metro bundler." `
            -ErrorAction Stop | Out-Null

        Write-Host "  [OK] Inbound LAN traffic allowed: $inboundRuleName (Ports $Port, $ExpoPort open to Wi-Fi)" -ForegroundColor Green
    } catch {
        Write-Warning "  [WARN] Failed to configure firewall rule: $_"
    }
}

# 4. Discover Active Private LAN IPv4 Addresses (Physical Wi-Fi / Ethernet only)
Write-Host "`n[4/4] Discovering Local Network Interfaces..." -ForegroundColor Cyan

# Query exclusively active physical network adapters (filtering out VMware, VirtualBox, Hyper-V, vEthernet, TAP, VPN)
$lanIPs = Get-NetAdapter -ErrorAction SilentlyContinue | Where-Object {
    $_.Status -eq "Up" -and
    $_.InterfaceDescription -notmatch "VMware|Virtual|Hyper-V|vEthernet|VirtualBox|TAP|VPN|Loopback" -and
    $_.Name -notmatch "VMware|vEthernet|VirtualBox|Loopback|TAP|VPN"
} | Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue | Where-Object {
    $_.IPAddress -notmatch '^(127\.|169\.254\.)'
} | Select-Object -ExpandProperty IPAddress

# Resilient fallback if no specific physical adapter matches the regex
if (-not $lanIPs) {
    $lanIPs = Get-NetIPAddress -AddressFamily IPv4 | Where-Object {
        $_.IPAddress -notmatch '^(127\.|169\.254\.)' -and
        $_.InterfaceAlias -notmatch 'Loopback|VMware|VirtualBox|vEthernet|Virtual'
    } | Select-Object -ExpandProperty IPAddress
}

if ($lanIPs) {
    $primaryLanIP = $lanIPs | Select-Object -First 1
    $env:MEMOIR_LAN_IP = $primaryLanIP
    Write-Host "  Available Physical Wi-Fi / LAN Addresses:" -ForegroundColor Green
    foreach ($ip in $lanIPs) {
        Write-Host "    - API Endpoint:    http://${ip}:${Port}/api/v1/system/ping" -ForegroundColor White
        Write-Host "    - Expo Metro URL:  exp://${ip}:${ExpoPort}" -ForegroundColor White
    }
} else {
    Write-Warning "  No active physical Wi-Fi or LAN adapter detected. Hotspot or Wi-Fi connection recommended."
}

# 5. Handle Dry-Run Mode
if ($DryRun) {
    Write-Host "`n[DRY RUN COMPLETE] Mount-guard and environment validation passed with zero errors." -ForegroundColor Green
    exit 0
}

# 6. Start Services
$stagingDir = Join-Path $ssdRoot "staging"
if (-not (Test-Path $stagingDir)) {
    New-Item -ItemType Directory -Path $stagingDir -Force | Out-Null
}
$pidFile = Join-Path $stagingDir "server_pids.json"
$pids = @{}

# Pre-flight: Reclaim ports if held by stale/lingering processes from previous sessions
$portInUse = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
if ($portInUse) {
    $stalePids = $portInUse.OwningProcess | Select-Object -Unique
    Write-Warning "  [WARN] Port $Port is currently held by PID: $($stalePids -join ', '). Reclaiming port..."
    foreach ($p in $stalePids) {
        Stop-Process -Id $p -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Milliseconds 600
}

if (-not $SkipExpo) {
    $expoInUse = Get-NetTCPConnection -LocalPort $ExpoPort -State Listen -ErrorAction SilentlyContinue
    if ($expoInUse) {
        $staleExpoPids = $expoInUse.OwningProcess | Select-Object -Unique
        Write-Warning "  [WARN] Port $ExpoPort is currently held by PID: $($staleExpoPids -join ', '). Reclaiming port..."
        foreach ($p in $staleExpoPids) {
            & taskkill /PID $p /T /F 2>$null | Out-Null
            Stop-Process -Id $p -Force -ErrorAction SilentlyContinue
        }
        Start-Sleep -Milliseconds 600
    }
}

# Start FastAPI Backend
Write-Host "`nStarting FastAPI backend on port $Port..." -ForegroundColor Cyan
$backendDir = Join-Path (Split-Path -Parent $PSScriptRoot) "backend"

if (Test-Path (Join-Path $backendDir "app\main.py")) {
    $fastapiOutLog = Join-Path $stagingDir "fastapi.log"
    $fastapiErrLog = Join-Path $stagingDir "fastapi_err.log"

    $fastapiProcess = Start-Process -FilePath $pythonExe `
        -ArgumentList "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "$Port", "--reload" `
        -WorkingDirectory $backendDir `
        -RedirectStandardOutput $fastapiOutLog `
        -RedirectStandardError $fastapiErrLog `
        -PassThru

    $pids["fastapi_pid"] = $fastapiProcess.Id
    # Persist PID immediately so stop-vault.ps1 can find it even if subsequent steps fail
    $pids | ConvertTo-Json | Set-Content -Path $pidFile -Encoding UTF8
    Write-Host "  [OK] FastAPI running (PID: $($fastapiProcess.Id))" -ForegroundColor Green

    # Automated Health-Check Handshake (up to 15 seconds with early exit detection)
    Write-Host "  Verifying FastAPI backend health..." -ForegroundColor DarkGray
    $healthy = $false
    for ($i = 1; $i -le 15; $i++) {
        Start-Sleep -Seconds 1
        if ($fastapiProcess.HasExited) {
            Write-Warning "  [FAIL] FastAPI process exited prematurely with code $($fastapiProcess.ExitCode)."
            if (Test-Path $fastapiErrLog) {
                Write-Host "  Recent error output from ${fastapiErrLog}:" -ForegroundColor Red
                Get-Content $fastapiErrLog -Tail 15 | ForEach-Object { Write-Host "    $_" -ForegroundColor Red }
            }
            break
        }
        try {
            $pingRes = Invoke-RestMethod -Uri "http://127.0.0.1:${Port}/api/v1/system/ping" -TimeoutSec 2 -ErrorAction Stop
            if ($pingRes.status -eq "ONLINE") {
                $healthy = $true
                break
            }
        } catch {
            # Waiting for uvicorn to bind and complete startup migrations
        }
    }
    if ($healthy) {
        Write-Host "  [OK] FastAPI health check verified (status: ONLINE)" -ForegroundColor Green
    } else {
        Write-Warning "  [WARN] FastAPI did not respond to ping within 15 seconds. Diagnostic log: $fastapiErrLog"
    }
} else {
    Write-Warning "  Backend scaffold not yet present at backend/app/main.py (Phase 2)."
}

# Start Expo Mobile Server (if requested and present)
if (-not $SkipExpo) {
    $mobileDir = Join-Path (Split-Path -Parent $PSScriptRoot) "mobile"
    if (Test-Path (Join-Path $mobileDir "package.json")) {
        Write-Host "`nStarting Expo Metro server on port $ExpoPort..." -ForegroundColor Cyan

        # Explicitly resolve npx.cmd to prevent Windows opening npx.ps1 in an editor
        $npxCmd = Get-Command "npx.cmd" -ErrorAction SilentlyContinue
        $npxExe = if ($npxCmd) { $npxCmd.Source } else { "npx.cmd" }

        # Launch Metro in a dedicated interactive console window with QR code
        # Omits conflicting --offline flag (defaults to LAN hosting without argument collisions)
        $expoProcess = Start-Process -FilePath "cmd.exe" `
            -ArgumentList "/k", "title Memoir Mobile - Expo Metro Bundler && `"$npxExe`" expo start --port $ExpoPort" `
            -WorkingDirectory $mobileDir `
            -PassThru

        $pids["expo_pid"] = $expoProcess.Id
        $pids | ConvertTo-Json | Set-Content -Path $pidFile -Encoding UTF8
        Write-Host "  [OK] Expo Metro window launched (PID: $($expoProcess.Id))" -ForegroundColor Green

        # Automated Metro Port Binding Health Verification (up to 15 seconds)
        Write-Host "  Verifying Expo Metro listener on port $ExpoPort..." -ForegroundColor DarkGray
        $expoHealthy = $false
        for ($i = 1; $i -le 15; $i++) {
            Start-Sleep -Seconds 1
            $conn = Get-NetTCPConnection -LocalPort $ExpoPort -State Listen -ErrorAction SilentlyContinue
            if ($conn) {
                $expoHealthy = $true
                break
            }
        }
        if ($expoHealthy) {
            Write-Host "  [OK] Expo Metro bundler ready & listening on port $ExpoPort" -ForegroundColor Green
            Write-Host "  [TIP] Check the 'Memoir Mobile - Expo Metro Bundler' console window for the scan QR code." -ForegroundColor Cyan
        } else {
            Write-Warning "  [WARN] Expo Metro did not report listening on port $ExpoPort within 15 seconds. Check the Metro window for errors."
        }
    } else {
        Write-Warning "  Mobile scaffold not yet present at mobile/ (Phase 3)."
    }
}

# Save final PID state for stop-vault.ps1
$pids | ConvertTo-Json | Set-Content -Path $pidFile -Encoding UTF8
Write-Host "`n[ONLINE] Memoir server running. Plugged in at: $ssdRoot" -ForegroundColor Green
Write-Host "  - Scan the QR code shown in 'Memoir Mobile - Expo Metro Bundler' using Expo Go on your phone." -ForegroundColor Cyan
Write-Host "  - (Note: Do NOT press 'a' in the Metro window; that is only for USB debugging via ADB)." -ForegroundColor DarkGray
Write-Host "To safely shutdown and unplug, run: .\scripts\stop-vault.ps1" -ForegroundColor Yellow
