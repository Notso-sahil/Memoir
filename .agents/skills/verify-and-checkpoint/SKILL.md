---
name: verify-and-checkpoint
description: Runs the Memoir 2-pass verification protocol, updates TASK_CHECKLIST.md, creates an atomic Git commit and annotated tag, and pushes to origin and E:\Memoir_SSD\git_backup\memoir.git. Invoke after completing any step in TASK_CHECKLIST.md.
---

# /verify-and-checkpoint — Memoir Verification & Git Checkpoint Skill

Execute these steps in exact sequential order:

## Pass 1 — Static Syntax, AST & Type Verification

- **PowerShell scripts:** Parse with `[System.Management.Automation.Language.Parser]::ParseFile(...)`. Zero errors required.
- **Python backend files:** `python -m compileall backend/app` → `ruff check backend/` → `mypy backend/app`. Zero errors required.
- **TypeScript mobile files:** `cd mobile && npx tsc --noEmit`. Zero type errors required.

## Pass 2 — Contract & Functional Smoke Verification

- Verify all endpoint paths, JSON keys, HTTP header names, and SQLite column names against `API_AND_SCHEMA_CONTRACTS.md` character-for-character.
- Execute the specific **Verification Gate** command from the current step in `TASK_CHECKLIST.md`.
- If any check fails: diagnose root cause, fix the code, re-run Pass 1 and Pass 2 from the beginning.

## Checklist Update

- Mark the completed step `[x]` in `TASK_CHECKLIST.md`.

## Git Atomic Commit, Annotated Tag & Dual Push

```powershell
# Safety check — no secrets or binaries staged
$forbidden = git diff --cached --name-only | Select-String -Pattern '\.(db|db-wal|db-shm|keystore|jks|apk|env)$'
if ($forbidden) { Write-Error "BLOCKED: Forbidden file type staged."; exit 1 }

git add <changed-files> TASK_CHECKLIST.md
git commit -m "<type>(step-X.Y): <concise summary> [verified]"
git tag -a "step-X.Y" -m "Verified checkpoint for Step X.Y"
git push origin main --tags

# Push to SSD bare mirror if mounted
if (Test-Path "E:\Memoir_SSD\git_backup\memoir.git") {
    git push ssd-backup main --tags
}
```

## Pause & Report

Output: verification pass/fail table, commit hash, tag name. Wait for explicit user confirmation before beginning the next step.
