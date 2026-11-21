<#
.SYNOPSIS
    Memoir Family Account Management Utility (CLI & Interactive)
.DESCRIPTION
    Provides full administration of family member accounts on the Memoir SSD:
    listing active users, adding accounts, removing accounts, and securely updating passwords.
.PARAMETER Action
    Operation to perform: 'List', 'Add', 'Remove', or 'SetPassword'.
    If omitted, launches an interactive numbered menu.
.PARAMETER Username
    Unique lowercase alphanumeric username (e.g. 'sahil', 'neha').
.PARAMETER Password
    Plaintext password for local LAN authentication.
.PARAMETER DisplayName
    Friendly display name (e.g. 'Sahil', 'Neha').
.PARAMETER StorageQuotaGB
    Optional storage quota limit in GB (0 = unlimited).
.PARAMETER DeleteStorage
    Switch to permanently delete the user's storage folder on SSD when removing.
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $false, Position = 0)]
    [ValidateSet("List", "Add", "Remove", "SetPassword")]
    [string]$Action,

    [Parameter(Mandatory = $false)]
    [string]$Username,

    [Parameter(Mandatory = $false)]
    [string]$Password,

    [Parameter(Mandatory = $false)]
    [string]$DisplayName,

    [Parameter(Mandatory = $false)]
    [int]$StorageQuotaGB = 0,

    [Parameter(Mandatory = $false)]
    [switch]$DeleteStorage
)

$ErrorActionPreference = "Stop"

function Get-MemoirSsdRoot {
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
    return $ssdRoot
}

function Get-PythonExe {
    $repoRoot = Split-Path -Parent $PSScriptRoot
    $venvPython = Join-Path $repoRoot "backend\.venv\Scripts\python.exe"
    if (Test-Path $venvPython) {
        return $venvPython
    }
    $pythonCmd = Get-Command python -ErrorAction SilentlyContinue
    if (-not $pythonCmd) {
        Write-Error "[ERROR] Python was not found in backend\.venv or on system PATH."
        exit 1
    }
    return $pythonCmd.Source
}

$ssdRoot = Get-MemoirSsdRoot
$pythonExe = Get-PythonExe
$repoBackend = Join-Path (Split-Path -Parent $PSScriptRoot) "backend"
$env:MEMOIR_SSD_ROOT = $ssdRoot
$env:PYTHONPATH = $repoBackend

function Invoke-ListUsers {
    Write-Host "`n--- Registered Family Members on Memoir Vault ---" -ForegroundColor Cyan
    $output = & $pythonExe -m app.user_manager list
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Failed to retrieve user list."
        return
    }
    $users = $output | ConvertFrom-Json
    if ($users.Count -eq 0) {
        Write-Host "  (No family members registered yet)" -ForegroundColor Yellow
        Write-Host "  Use -Action Add or option [2] to register an account.`n" -ForegroundColor DarkGray
        return
    }
    $users | Select-Object @{N="Username";E={$_.username}}, @{N="Display Name";E={$_.display_name}}, @{N="Folder";E={$_.folder}}, @{N="Media Items";E={$_.media_items}}, @{N="Storage (MB)";E={$_.used_mb}}, @{N="Devices";E={$_.devices}}, @{N="Created";E={$_.created_at}} | Format-Table -AutoSize
}

function Invoke-AddUser {
    param([string]$User, [string]$Pass, [string]$Name, [int64]$QuotaGB = 0)
    if (-not $User) { $User = Read-Host "Enter Username (lowercase alphanumeric, e.g. 'sahil')" }
    if (-not $Pass) { $Pass = Read-Host "Enter Password for LAN access" }
    if (-not $Name) { $Name = Read-Host "Enter Display Name (e.g. 'Sahil')" }

    $cleanUser = $User.Trim().ToLower()
    Write-Host "Provisioning family account for '$cleanUser'..." -ForegroundColor Cyan

    $argsList = @("-m", "app.user_manager", "add", "--username", $cleanUser, "--password", $Pass, "--display-name", $Name, "--quota-gb", $QuotaGB.ToString())
    $res = & $pythonExe @argsList
    if ($LASTEXITCODE -ne 0 -or -not ($res -match "SUCCESS:(.+)")) {
        Write-Error "Failed to add user: $res"
        return
    }
    Write-Host "  [+] Family account '$cleanUser' ($Name) created successfully!" -ForegroundColor Green
    Write-Host "  [+] Storage directory: $ssdRoot\storage\$cleanUser" -ForegroundColor Green
}

function Invoke-RemoveUser {
    param([string]$User, [bool]$DelStorage = $false)
    if (-not $User) { $User = Read-Host "Enter Username to remove" }
    $cleanUser = $User.Trim().ToLower()

    $confirm = Read-Host "Are you sure you want to remove user '$cleanUser'? (Y/N)"
    if ($confirm -notmatch '^[Yy]') {
        Write-Host "Operation cancelled." -ForegroundColor Yellow
        return
    }

    if (-not $DelStorage) {
        $delChoice = Read-Host "Also delete their physical storage folder at storage\$cleanUser? (Y/N)"
        if ($delChoice -match '^[Yy]') { $DelStorage = $true }
    }

    $argsList = @("-m", "app.user_manager", "remove", "--username", $cleanUser)
    if ($DelStorage) {
        $argsList += "--delete-storage"
    }

    $res = & $pythonExe @argsList
    if ($LASTEXITCODE -ne 0 -or -not ($res -match "SUCCESS:(.+)")) {
        Write-Error "Failed to remove user: $res"
        return
    }
    Write-Host "  [+] $res" -ForegroundColor Green
}

function Invoke-SetPassword {
    param([string]$User, [string]$Pass)
    if (-not $User) { $User = Read-Host "Enter Username" }
    if (-not $Pass) { $Pass = Read-Host "Enter New Password" }
    $cleanUser = $User.Trim().ToLower()

    Write-Host "Updating Argon2id password hash for '$cleanUser'..." -ForegroundColor Cyan
    $argsList = @("-m", "app.user_manager", "set-password", "--username", $cleanUser, "--password", $Pass)
    $res = & $pythonExe @argsList
    if ($LASTEXITCODE -ne 0 -or -not ($res -match "SUCCESS:(.+)")) {
        Write-Error "Failed to set password: $res"
        return
    }
    Write-Host "  [+] Password updated successfully for '$cleanUser'." -ForegroundColor Green
}

# Direct CLI Execution Dispatch
if ($Action) {
    switch ($Action) {
        "List"        { Invoke-ListUsers }
        "Add"         { Invoke-AddUser -User $Username -Pass $Password -Name $DisplayName -QuotaGB $StorageQuotaGB }
        "Remove"      { Invoke-RemoveUser -User $Username -DelStorage $DeleteStorage.IsPresent }
        "SetPassword" { Invoke-SetPassword -User $Username -Pass $Password }
    }
    exit 0
}

# Interactive Menu Mode
Clear-Host
Write-Host "==========================================================" -ForegroundColor Cyan
Write-Host "            MEMOIR: Family Account Manager                " -ForegroundColor Cyan
Write-Host "        Vault SSD Root: $ssdRoot                          " -ForegroundColor DarkGray
Write-Host "==========================================================" -ForegroundColor Cyan

while ($true) {
    Write-Host "`nPlease choose an operation:"
    Write-Host "  [1] List all registered family members"
    Write-Host "  [2] Add a new family member account"
    Write-Host "  [3] Remove a family member account"
    Write-Host "  [4] Reset a family member's password"
    Write-Host "  [5] Exit"
    $choice = Read-Host "`nEnter selection (1-5)"

    switch ($choice) {
        "1" { Invoke-ListUsers }
        "2" { Invoke-AddUser }
        "3" { Invoke-RemoveUser }
        "4" { Invoke-SetPassword }
        "5" { Write-Host "Goodbye!"; exit 0 }
        default { Write-Host "Invalid choice, please select 1-5." -ForegroundColor Yellow }
    }
}
