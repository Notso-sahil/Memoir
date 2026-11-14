<#
.SYNOPSIS
    Memoir Git Checkpoint & Recovery Utility
.DESCRIPTION
    Provides 1-command snapshotting, listing checkpoints, and safe rollback for the Memoir project.
.PARAMETER Action
    save    - Creates an atomic commit and annotated tag checkpoint
    list    - Lists all saved checkpoints with messages and dates
    restore - Safely restores a file or creates a recovery branch from a tag
.PARAMETER Label
    Description for the checkpoint (used with -Action save)
.PARAMETER Tag
    Target tag name to restore from (used with -Action restore)
.PARAMETER FilePath
    Specific file path to restore (optional, used with -Action restore)
.EXAMPLE
    .\scripts\git-checkpoint.ps1 -Action save -Label "before refactoring auth"
    .\scripts\git-checkpoint.ps1 -Action list
    .\scripts\git-checkpoint.ps1 -Action restore -Tag "step-0.1"
    .\scripts\git-checkpoint.ps1 -Action restore -Tag "step-0.1" -FilePath "blueprint.md"
#>

[CmdletBinding()]
param(
    [Parameter(Mandatory = $true, Position = 0)]
    [ValidateSet("save", "list", "restore")]
    [string]$Action,

    [Parameter(Mandatory = $false)]
    [string]$Label,

    [Parameter(Mandatory = $false)]
    [string]$Tag,

    [Parameter(Mandatory = $false)]
    [string]$FilePath
)

$ErrorActionPreference = "Stop"

# Ensure we operate in the repository root
$repoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $repoRoot

switch ($Action) {
    "save" {
        if (-not $Label) {
            $Label = "manual-checkpoint"
        }

        $timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
        $safeLabel = ($Label -replace '[^a-zA-Z0-9_\-]', '-').Trim('-')
        $tagName = "checkpoint-$timestamp-$safeLabel"

        Write-Host "Creating Memoir Git checkpoint: $tagName..." -ForegroundColor Cyan

        # Stage all changes
        git add -A

        # Check if there are changes to commit
        $status = git status --porcelain
        if ($status) {
            git commit -m "checkpoint: $Label [$timestamp]"
        } else {
            git commit --allow-empty -m "checkpoint: $Label [$timestamp] (no working tree changes)"
        }

        # Create annotated tag
        git tag -a $tagName -m "Snapshot: $Label ($timestamp)"
        Write-Host "Checkpoint tag created: $tagName" -ForegroundColor Green

        # Dual-push to SSD mirror if configured
        $ssdBackup = git remote | Where-Object { $_ -eq "ssd-backup" }
        if ($ssdBackup) {
            try {
                git push ssd-backup main --tags 2>$null
                Write-Host "Pushed checkpoint to SSD bare mirror (ssd-backup)" -ForegroundColor Green
            } catch {
                Write-Warning "Could not push to ssd-backup remote (SSD may be unmounted): $_"
            }
        }
    }

    "list" {
        Write-Host "`n=== Memoir Saved Checkpoints & Milestones ===" -ForegroundColor Cyan
        $tags = git tag -n --sort=-creatordate
        if ($tags) {
            $tags | ForEach-Object {
                Write-Host "  $_" -ForegroundColor Yellow
            }
        } else {
            Write-Host "  No checkpoints or tags found." -ForegroundColor DarkGray
        }
        Write-Host ""
    }

    "restore" {
        if (-not $Tag) {
            Write-Error "The -Tag parameter is required when using -Action restore."
            exit 1
        }

        # Verify tag exists
        $tagExists = git tag -l $Tag
        if (-not $tagExists) {
            Write-Error "Tag '$Tag' does not exist. Use -Action list to view available tags."
            exit 1
        }

        if ($FilePath) {
            Write-Host "Restoring file '$FilePath' from tag '$Tag'..." -ForegroundColor Cyan
            git checkout $Tag -- $FilePath
            Write-Host "File '$FilePath' restored successfully from '$Tag'." -ForegroundColor Green
        } else {
            # Never run destructive reset -- create a safe recovery branch
            $recoveryBranch = "recover-from-$Tag-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
            Write-Host "Creating safe recovery branch '$recoveryBranch' at checkpoint '$Tag'..." -ForegroundColor Cyan
            git checkout -b $recoveryBranch $Tag
            Write-Host "Checked out recovery branch '$recoveryBranch' at '$Tag'." -ForegroundColor Green
            Write-Host "Your main branch history is completely intact." -ForegroundColor Green
        }
    }
}
