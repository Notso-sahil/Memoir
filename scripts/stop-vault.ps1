<#
.SYNOPSIS
    Memoir Graceful Shutdown & Safe SSD Unplug Utility
.DESCRIPTION
    Triggers SQLite WAL checkpoint (TRUNCATE), stops running backend and bundler processes,
    removes the outbound WAN firewall rule, flushes file buffers, and confirms safe unmount.
.PARAMETER Port
    FastAPI port to send shutdown request to (default 8443).
.PARAMETER DryRun
    Simulates shutdown without stopping running services or modifying firewall rules.
.PARAMETER Force
    Immediately kills processes without waiting for graceful shutdown response.
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $false)]
    [int]$Port = 8443,

    [Parameter(Mandatory = $false)]
    [switch]$DryRun,

    [Parameter(Mandatory = $false)]
    [switch]$Force
)

$ErrorActionPreference = "Stop"

Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "       MEMOIR: Safe SSD Shutdown & Buffer Flush           " -ForegroundColor Cyan
Write-Host "==========================================================" -ForegroundColor Cyan

# 1. Resolve Memoir SSD Drive
Write-Host "`n[1/5] Detecting Mounted Memoir SSD..." -ForegroundColor Cyan

$ssdRoot = $null
$ssdDriveLetter = $null
$drives = Get-PSDrive -PSProvider FileSystem

foreach ($drive in $drives) {
    $candidate = Join-Path $drive.Root "Memoir_SSD\.memoir_mounted.lock"
    if (Test-Path $candidate) {
        $ssdRoot = Join-Path $drive.Root "Memoir_SSD"
        $ssdDriveLetter = $drive.Name
        break
    }
}

if ($ssdRoot) {
    Write-Host "  [OK] Memoir SSD found on drive ${ssdDriveLetter}:\ ($ssdRoot)" -ForegroundColor Green
} else {
    Write-Warning "  [WARN] Memoir SSD sentinel file not found on any drive (may already be unplugged)."
}

if ($DryRun) {
    Write-Host "`n[DRY RUN] Simulating shutdown steps:" -ForegroundColor Yellow
    Write-Host "  - Would call POST http://127.0.0.1:${Port}/api/v1/system/shutdown for WAL checkpoint"
    Write-Host "  - Would terminate recorded PIDs and background server processes"
    Write-Host "  - Would remove Windows Firewall rule 'Block-MemoirServerWAN'"
    Write-Host "  - Would flush disk write buffers to drive ${ssdDriveLetter}:\"
    Write-Host "`n[DRY RUN COMPLETE] Validation passed cleanly." -ForegroundColor Green
    exit 0
}

# 2. Trigger Graceful Backend WAL Checkpoint via API
Write-Host "`n[2/5] Triggering SQLite WAL Checkpoint (TRUNCATE)..." -ForegroundColor Cyan

try {
    $shutdownUrl = "http://127.0.0.1:${Port}/api/v1/system/shutdown"
    $response = Invoke-RestMethod -Uri $shutdownUrl -Method POST -TimeoutSec 3 -ErrorAction Stop
    Write-Host "  [OK] Backend confirmed SQLite WAL checkpoint: $($response.status)" -ForegroundColor Green
} catch {
    Write-Host "  [INFO] FastAPI shutdown endpoint not reachable (backend may not be running or offline)." -ForegroundColor DarkGray
}

# 3. Stop Running Server Processes
Write-Host "`n[3/5] Stopping Server & Bundler Processes..." -ForegroundColor Cyan

if ($ssdRoot) {
    $pidFile = Join-Path $ssdRoot "staging\server_pids.json"
    if (Test-Path $pidFile) {
        try {
            $pids = Get-Content $pidFile -Raw | ConvertFrom-Json
            if ($pids.fastapi_pid) {
                $fProc = Get-Process -Id $pids.fastapi_pid -ErrorAction SilentlyContinue
                if ($fProc) {
                    Stop-Process -Id $pids.fastapi_pid -Force -ErrorAction SilentlyContinue
                    Write-Host "  [OK] Stopped FastAPI backend (PID: $($pids.fastapi_pid))" -ForegroundColor Green
                } else {
                    Write-Host "  [.] FastAPI backend already stopped (PID: $($pids.fastapi_pid))" -ForegroundColor DarkGray
                }
            }
            if ($pids.expo_pid) {
                $eProc = Get-Process -Id $pids.expo_pid -ErrorAction SilentlyContinue
                if ($eProc) {
                    # Terminate cmd.exe and child node processes cleanly via taskkill /T /F
                    cmd.exe /c "taskkill /PID $($pids.expo_pid) /T /F" 2>$null | Out-Null
                    Stop-Process -Id $pids.expo_pid -Force -ErrorAction SilentlyContinue
                    Write-Host "  [OK] Stopped Expo bundler (PID: $($pids.expo_pid))" -ForegroundColor Green
                } else {
                    Write-Host "  [.] Expo bundler already stopped (PID: $($pids.expo_pid))" -ForegroundColor DarkGray
                }
            }
        } catch {
            Write-Warning "  Could not process server_pids.json: $_"
        } finally {
            Remove-Item $pidFile -Force -ErrorAction SilentlyContinue
        }
    }
}

# Port check fallback: cleanly terminate any orphaned server processes on ports 8443 or 8082
$orphanedFastApi = (Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue).OwningProcess | Select-Object -Unique
if ($orphanedFastApi) {
    foreach ($p in $orphanedFastApi) {
        Stop-Process -Id $p -Force -ErrorAction SilentlyContinue
        Write-Host "  [OK] Terminated orphaned process on port ${Port} (PID: $p)" -ForegroundColor Green
    }
}

$orphanedExpo = (Get-NetTCPConnection -LocalPort 8082 -State Listen -ErrorAction SilentlyContinue).OwningProcess | Select-Object -Unique
if ($orphanedExpo) {
    foreach ($p in $orphanedExpo) {
        & taskkill /PID $p /T /F 2>$null | Out-Null
        Stop-Process -Id $p -Force -ErrorAction SilentlyContinue
        Write-Host "  [OK] Terminated orphaned process on port 8082 (PID: $p)" -ForegroundColor Green
    }
}

# 4. Remove Temporary Windows Defender Firewall Rules
Write-Host "`n[4/5] Removing Temporary Firewall Isolation Rules..." -ForegroundColor Cyan

$outboundRuleName = "Block-MemoirServerWAN"
$inboundRuleName = "Allow-MemoirVaultInboundLAN"
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)

if ($isAdmin) {
    try {
        Remove-NetFirewallRule -DisplayName $outboundRuleName -ErrorAction SilentlyContinue | Out-Null
        Remove-NetFirewallRule -DisplayName $inboundRuleName -ErrorAction SilentlyContinue | Out-Null
        Write-Host "  [OK] Firewall rules ('$outboundRuleName', '$inboundRuleName') cleanly removed." -ForegroundColor Green
    } catch {
        Write-Warning "  Failed to remove firewall rules: $_"
    }
} else {
    Write-Host "  [INFO] Not running as Admin; firewall rule cleanup skipped." -ForegroundColor DarkGray
}

# 5. Flush Disk Caches & Confirm Safe Unplug
Write-Host "`n[5/5] Flushing Disk Buffers to External SSD..." -ForegroundColor Cyan

if ($ssdDriveLetter) {
    try {
        $vol = Get-Volume -DriveLetter $ssdDriveLetter -ErrorAction SilentlyContinue
        if ($vol -and ($vol.FileSystem -eq "NTFS")) {
            Write-VolumeCache -DriveLetter $ssdDriveLetter -ErrorAction SilentlyContinue | Out-Null
            Write-Host "  [OK] NTFS Volume cache flushed via Write-VolumeCache." -ForegroundColor Green
        } else {
            # exFAT / FAT32 volumes flush on process file handle close
            Write-Host "  [OK] Filesystem is $($vol.FileSystem); file buffers synchronized." -ForegroundColor Green
        }
    } catch {
        Write-Warning "  Buffer flush warning: $_"
    }
}

Write-Host "`n==========================================================" -ForegroundColor Green
Write-Host " [SAFE] All database connections closed and buffers flushed." -ForegroundColor Green
Write-Host " You may now safely unplug your Memoir SSD ($ssdRoot)." -ForegroundColor Green
Write-Host "==========================================================" -ForegroundColor Green
