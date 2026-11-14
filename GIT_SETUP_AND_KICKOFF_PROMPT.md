# GIT_SETUP_AND_KICKOFF_PROMPT.md — Git Safety Config & Master Prompt

## 1. Required `.gitignore` File (Place in Root Folder)

Save this as `.gitignore` in your project root (or let Antigravity generate it in **Step 0.1**). It ensures $100\%$ of your code, scripts, and blueprints are tracked in Git while preventing temporary caches or personal media from bloating the repository:

```gitignore
# Python virtual environment & bytecode
.venv/
venv/
__pycache__/
*.py[cod]
*$py.class
.pytest_cache/
.mypy_cache/
.ruff_cache/

# Node / React Native / Expo caches
node_modules/
mobile/node_modules/
mobile/.expo/
mobile/dist/
mobile/web-build/
*.tsbuildinfo

# Android local build intermediates (Source code & gradle configs ARE tracked)
mobile/android/.gradle/
mobile/android/app/build/
mobile/android/build/
mobile/android/local.properties

# Local test SSD sandbox & runtime secrets
.test_ssd/
*.db
*.db-wal
*.db-shm
*.keystore
*.jks
*.pem
*.key
.env
.env.local

# OS temporary files
.DS_Store
Thumbs.db
```

---

## 2. How to Recover Any Deleted File or Roll Back to Any Version

Because `AGENTS.md` and `TASK_CHECKLIST.md` force Antigravity to commit and tag every single atomic step (`step-0.1`, `step-0.2`, ..., `v1.0.0`) and take a `backup-pre-edit-*` snapshot before any refactor, you can undo any mistake or recover any deleted file in **1 command** in PowerShell:

### Scenario A: A file was accidentally deleted or broken and you want it back immediately
```powershell
# Restore a specific file from the last working commit:
git checkout HEAD -- path/to/deleted_or_broken_file.py

# Or restore a specific file from an earlier step (e.g., step-2.5):
git checkout step-2.5 -- backend/app/workers/media_processor.py
```

### Scenario B: See a list of every saved checkpoint tag
```powershell
git tag -n
```

### Scenario C: Roll the entire project back to a specific verified checkpoint (without losing history)
```powershell
# Creates a safe recovery branch at any previous checkpoint (e.g., step-2.8):
git checkout -b recover-from-step-2.8 step-2.8
```

### Scenario D: Clone or restore your entire codebase from your External SSD Backup
Even if your laptop drive fails or the folder is deleted from your laptop, your external SSD holds a complete bare Git mirror at `[Drive]:\Memoir_SSD\config\git_backup\memoir.git`:
```powershell
git clone E:\Memoir_SSD\config\git_backup\memoir.git memoir-restored
```

---

## 3. Master Kickoff Prompt to Copy-Paste into Antigravity

Once you place `blueprint.md`, `AGENTS.md`, `API_AND_SCHEMA_CONTRACTS.md`, `TASK_CHECKLIST.md`, and `GIT_SETUP_AND_KICKOFF_PROMPT.md` inside your `memoir/` workspace folder, paste this exact prompt into Antigravity:

```text
Read `AGENTS.md`, `blueprint.md`, `API_AND_SCHEMA_CONTRACTS.md`, `TASK_CHECKLIST.md`, and `.agents/rules/01-memoir-core-invariants.md` in full before taking any action.

We are building **Memoir** (`memoir`) — a 100% air-gapped, multi-network family photo & video backup system running natively on Windows 11 (Python 3.12 + FastAPI + SQLite WAL on an external 500 MB/s SSD at `E:\Memoir_SSD`) with a React Native (Expo) mobile client for iOS (Expo Go) and Android (Standalone APK with 1-Tap LAN Auto-Updater).

Your strict operating rules:
1. Follow the Clarification Gate Protocol (`AGENTS.md` Section 1): Before writing any code for Phase 0 and Phase 1, inspect my workspace and ask me any clarifying questions needed (such as confirming the exact drive letter for my external SSD, my Python 3.12 path, and my remote Git repository URL). Do NOT guess or assume environment values.
2. Follow the Mandatory 2-Pass Verification Protocol (`AGENTS.md` Section 2) and execute the `/verify-and-checkpoint` skill on every single file you create.
3. Follow the Mandatory Git Checkpoint Protocol (`AGENTS.md` Section 3): Activate `.githooks` (`git config core.hooksPath .githooks`), and after every verified step in `TASK_CHECKLIST.md`, update the checklist, create an atomic Git commit, create the step tag (`step-X.Y`), and push to the configured remote(s).
4. Pause at the end of each Phase and wait for my explicit confirmation before proceeding.

Begin now by reading the 4 specification documents, summarizing your understanding of Phase 0 and Phase 1 for **Memoir**, and asking your initial environment clarification questions.
```