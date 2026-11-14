# Reads the pending command from stdin and blocks dangerous patterns
$inputPayload = [Console]::In.ReadToEnd()

$forbiddenPatterns = @(
    "git\s+reset\s+--hard",
    "git\s+push\s+.*--force",
    "git\s+push\s+-f\b",
    "git\s+clean\s+-f",
    "Remove-Item.*Memoir_SSD.*-Recurse",
    "rm\s+-rf\s+.*Memoir_SSD"
)

foreach ($pattern in $forbiddenPatterns) {
    if ($inputPayload -match $pattern) {
        Write-Error "[SAFETY GUARD BLOCKED] Forbidden destructive command detected matching pattern: $pattern"
        exit 1
    }
}

exit 0
