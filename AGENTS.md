# AGENTS.md — Master Execution, Verification & Git Safety Rules for Antigravity

> **CRITICAL DIRECTIVE FOR ANTIGRAVITY:** You must read and obey every rule in this file, `blueprint.md`, `API_AND_SCHEMA_CONTRACTS.md`, and `TASK_CHECKLIST.md` before executing any terminal command or generating any file.

---

## 1. THE "STOP & ASK" CLARIFICATION PROTOCOL (ZERO ASSUMPTIONS)

You are strictly forbidden from guessing, hallucinating, or silently assuming missing parameters. 

### When You MUST Pause and Ask the User:
1. **Environment & Tooling Ambiguities:** If Python $3.12+$, Node.js, `ffmpeg.exe`, Android SDK / `keytool`, or Git is missing or not on the Windows `PATH`, stop immediately, report the exact missing binary, and ask the user how they want to install or locate it.
2. **Git Remote & Credentials:** During Phase 0, if no remote Git repository URL (`origin`) is configured, ask the user whether they want to push to a private GitHub/GitLab URL, a local bare repository on the SSD, or both.
3. **Hardware & Network Specifics:** Before hardcoding any default administrator username, initial password, or custom port (if port `8443` or `8082` is occupied on Windows 11), ask the user for confirmation.
4. **Architectural Edge Cases:** If any requirement between `blueprint.md` and `API_AND_SCHEMA_CONTRACTS.md` appears to conflict or needs a UX preference choice, stop and present a numbered list of options with pros and cons.

---

## 2. MANDATORY 2-PASS CODE VERIFICATION PROTOCOL

You must **never** mark a task in `TASK_CHECKLIST.md` as complete merely because a file was written to disk. Every single file you create or edit must pass **both** verification passes before you commit it to Git:

### Pass 1: Static Syntax, AST & Type Verification
* **For PowerShell Scripts (`*.ps1`):**
  Run the Windows PowerShell AST parser check to verify zero syntax errors:
  ```powershell
  powershell -NoProfile -Command "$errors = $null; [void][System.Management.Automation.Language.Parser]::ParseFile('path\to\script.ps1', [ref]$null, [ref]$errors); if ($errors) { Write-Error ($errors | Out-String); exit 1 } else { Write-Host 'PS1 AST OK' }"
  ```
* **For Python Backend Files (`backend/**/*.py`):**
  1. Compile bytecode to verify zero syntax errors:
     ```powershell
     python -m py_compile backend/app/main.py
     ```
  2. Run static import and type/lint verification (`ruff check backend/` and `mypy backend/app`).
* **For React Native / TypeScript Files (`mobile/**/*.ts`, `mobile/**/*.tsx`):**
  Run the TypeScript compiler in strict no-emit mode to verify zero type mismatches:
  ```powershell
  cd mobile && npx tsc --noEmit
  ```

### Pass 2: Contract & Functional Smoke Verification
* Cross-check every SQLite table name, column name, JSON key, and enum value against `API_AND_SCHEMA_CONTRACTS.md`.
* Execute the specific **Verification Gate Command** listed for that step in `TASK_CHECKLIST.md` (e.g., booting the SQLite WAL database in a temporary test directory, verifying `PRAGMA journal_mode` returns `wal`, testing API endpoints via `fastapi.testclient.TestClient`, and verifying chunk SHA-256 assembly).
* If any verification check fails, you must diagnose the root cause, fix the code, and re-run **Pass 1** and **Pass 2** until $100\%$ of checks pass with zero warnings or errors.

---

## 3. MANDATORY GIT VERSION CONTROL & ANTI-DATA-LOSS PROTOCOL

To guarantee that the user can revert to any previous state or recover any deleted file or line of code at any time, you must enforce strict Git hygiene:

### A. Initial Repository & Dual-Backup Setup (Step 0.1)
1. Initialize Git in the workspace root (`git init -b main`).
2. Create the `.gitignore` file before staging any files so temporary caches, `node_modules/`, `.venv/`, raw personal photos, or `.keystore` secrets are never accidentally committed, while $100\%$ of source code, scripts, schemas, and documentation are tracked.
3. Configure both:
   * **Remote Backup (`origin`):** The user's private GitHub/GitLab repository.
   * **Local SSD Bare Mirror (`ssd-backup`):** Once the SSD is initialized, create a bare Git mirror at `[Drive]:\Memoir_SSD\config\git_backup\memoir.git` (`git init --bare`) and add it as a second remote so every commit is backed up both on the laptop, in the cloud remote, and on the external SSD.

### B. Atomic Commits & Tags After Every Single Step
* **Never batch multiple phases into one giant commit.**
* Immediately after completing and verifying each step `X.Y` in `TASK_CHECKLIST.md`, execute:
  ```powershell
  git status
  git add -A
  git commit -m "feat(step-X.Y): <concise summary of verified implementation>"
  git tag -a "step-X.Y" -m "Verified checkpoint for Step X.Y"
  git push origin main --tags
  ```
  *(If operating offline or with the SSD mirror attached, also run `git push ssd-backup main --tags`).*

### C. Pre-Deletion & Pre-Refactor Safety Snapshot
* **Strict Rule:** Before deleting any file, renaming any directory, or rewriting more than $20$ lines of an existing file, you **MUST** first create a recovery tag:
  ```powershell
  git add -A
  git commit -m "chore(backup): pre-refactor snapshot before modifying <filename>" --allow-empty
  git tag "backup-pre-edit-$(Get-Date -Format 'yyyyMMdd-HHmmss')"
  ```
* Never run `git reset --hard`, `git clean -fd`, or `git push --force` without explicit written permission from the user.

---

## 4. IMMUTABLE ARCHITECTURAL INVARIANTS (NEVER VIOLATE)

1. **Windows 11 Native Execution Only:** Do not generate `Dockerfile`, `docker-compose.yml`, or WSL2 Linux bash scripts. All host scripts must be native Windows PowerShell (`*.ps1`).
2. **One-Way Archive Protection (`server_protection_lock = 1`):**
   * Deleting a photo or video from a phone's gallery (or via the app's "Free Up Space" button) **MUST NEVER** delete or trash the file on the SSD server.
   * It may only update `is_deleted_on_device = 1` on the server and transition the phone's local SQLite state from `SYNCED_BOTH` to `ARCHIVED_SERVER_ONLY`.
   * Server-side deletion is only permitted via `POST /api/v1/media/{id}/trash` when `confirm_permanent_intent: true` is explicitly sent by the user, which moves the file to `[Drive]:\Memoir_SSD\.trash\` for $30$-day recovery.
3. **100% Air-Gapped Runtime (Zero External Telemetry):**
   * Do not include Google Analytics, Sentry, Firebase, Mapbox, or external CDN links (`fonts.googleapis.com`, etc.).
   * All icons and fonts must be bundled locally inside the app.
   * Expo must always be started with `--lan --offline`.
4. **Dynamic Drive Letter Resolution:**
   * Never hardcode `E:\` or `D:\` inside Python or PowerShell files. Always discover the drive containing `:\Memoir_SSD\.memoir_mounted.lock` dynamically and inject it via `$env:MEMOIR_SSD_ROOT`.