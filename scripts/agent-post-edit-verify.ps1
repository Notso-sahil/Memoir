$ErrorActionPreference = "Stop"
$workspaceRoot = Split-Path -Parent $PSScriptRoot
Set-Location $workspaceRoot

# 1. Verify Python backend syntax (if backend/app exists)
if (Test-Path "./backend/app") {
    $pyFiles = Get-ChildItem -Path "./backend/app" -Filter "*.py" -Recurse
    foreach ($file in $pyFiles) {
        python -m py_compile $file.FullName
        if ($LASTEXITCODE -ne 0) {
            Write-Error "[POST-EDIT HOOK FAILED] Python syntax error in $($file.FullName)"
            exit 1
        }
    }
    Write-Host "[POST-EDIT HOOK] Python syntax: OK" -ForegroundColor Green
}

# 2. Verify TypeScript mobile types (if mobile/tsconfig.json exists)
if (Test-Path "./mobile/tsconfig.json") {
    Push-Location "./mobile"
    npx tsc --noEmit
    $tsExit = $LASTEXITCODE
    Pop-Location
    if ($tsExit -ne 0) {
        Write-Error "[POST-EDIT HOOK FAILED] TypeScript error in mobile/"
        exit 1
    }
    Write-Host "[POST-EDIT HOOK] TypeScript: OK" -ForegroundColor Green
}

Write-Output "[POST-EDIT HOOK PASSED] All checks clean."
exit 0
