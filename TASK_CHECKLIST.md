# TASK_CHECKLIST.md — Atomic Execution & Verification Tracker

> **INSTRUCTIONS FOR ANTIGRAVITY:** Execute these steps strictly in sequential order (`0.1` $\rightarrow$ `4.5`). For every step:
> 1. Check if any clarification is needed from the user (per `AGENTS.md`).
> 2. Generate or update the specified files.
> 3. Run **Pass 1 (Syntax/Type Check)** and **Pass 2 (Step Verification Gate)**.
> 4. Create the atomic **Git Commit & Tag** and mark the checkbox `[x]` in this file.

---

## PHASE 0: Repository, Environment & Git Safety Setup

- [x] **Step 0.1: Initialize Git, `.gitignore`, and Pre-Flight Environment Audit**
  * **Action:** Initialize Git (`git init -b main`), create `.gitignore`, verify Windows 11 environment (`python --version`, `node --version`, `git --version`, `ffmpeg -version`), and ask the user for any missing tool paths or their preferred remote Git repository URL (`origin`).
  * **Verification Gate:** `git status` shows clean tracking rules; environment audit script outputs versions cleanly.
  * **Git Checkpoint:** `git commit -m "chore(step-0.1): initialize repository and gitignore"` + `git tag step-0.1`

- [x] **Step 0.2: Create `scripts/git-checkpoint.ps1` Recovery Utility**
  * **Action:** Create a helper PowerShell script that allows 1-command snapshotting (`.\scripts\git-checkpoint.ps1 -Action save -Label "..."`), listing checkpoints (`-Action list`), and safe file/version rollback (`-Action restore -Tag "step-X.Y"`).
  * **Verification Gate:** Parse AST of `scripts/git-checkpoint.ps1` and test `-Action list`.
  * **Git Checkpoint:** `git commit -m "feat(step-0.2): add git-checkpoint recovery utility"` + `git tag step-0.2`

---

## PHASE 1: Windows 11 PowerShell SSD Lifecycle & Mount-Guard Scripts

- [x] **Step 1.1: Create `scripts/init-ssd.ps1` (One-Time SSD Vault Provisioner)**
  * **Action:** Prompts user for target SSD drive letter (or test path), creates `\Memoir_SSD\` hierarchy (`config\certs`, `config\keystore`, `config\git_backup`, `database\ledger_backups`, `releases`, `cache\thumbs_webp`, `cache\preview_720p`, `staging\chunks`, `.trash`, `storage`), writes `.memoir_mounted.lock`, generates `server_identity.json` (UUIDv4 + JWT secret), initializes the bare Git mirror on the SSD (`\config\git_backup\memoir.git`), and generates `memoir-release.keystore` if `keytool` is available.
  * **Verification Gate:** Run `init-ssd.ps1` against a local test directory (`.\.test_ssd\Memoir_SSD`) and verify all directories, `.memoir_mounted.lock`, and `server_identity.json` exist.
  * **Git Checkpoint:** `git commit -m "feat(step-1.1): add init-ssd provisioning script"` + `git tag step-1.1`

- [x] **Step 1.2: Create `scripts/start-vault.ps1` (Dynamic Mount-Guard + Firewall Lock + Launcher)**
  * **Action:** Scans Windows filesystem drives (`Get-PSDrive -PSProvider FileSystem`) for `:\Memoir_SSD\.memoir_mounted.lock`, aborts safely if unplugged, sets `$env:MEMOIR_SSD_ROOT`, configures the Windows Defender Firewall outbound WAN block rule for `python.exe` (allowing RFC 1918 LAN + mDNS `224.0.0.251`), starts FastAPI (`uvicorn`), starts Expo (`--lan --offline`), and renders a terminal QR code with all active LAN IPs.
  * **Verification Gate:** AST parse check + dry-run test verifying `.memoir_mounted.lock` detection and clear error message when drive is absent.
  * **Git Checkpoint:** `git commit -m "feat(step-1.2): add start-vault mount-guard and firewall script"` + `git tag step-1.2`

- [x] **Step 1.3: Create `scripts/stop-vault.ps1` (Graceful WAL Checkpoint & NTFS Buffer Flush)**
  * **Action:** Calls `POST /api/v1/system/shutdown` to run `PRAGMA wal_checkpoint(TRUNCATE);`, stops the FastAPI and Expo processes, removes the temporary firewall rule, runs `Write-VolumeCache`, and confirms the SSD is safe to unplug.
  * **Verification Gate:** AST parse check + dry-run verification.
  * **Git Checkpoint:** `git commit -m "feat(step-1.3): add stop-vault safe shutdown script"` + `git tag step-1.3`

---

## PHASE 2: Windows 11 Native Python FastAPI + SQLite WAL Backend

- [x] **Step 2.1: Backend Project Scaffold & `pyproject.toml` / Virtual Environment**
  * **Action:** Create `backend/pyproject.toml`, `backend/requirements.txt`, and `backend/app/config.py` (which resolves `MEMOIR_SSD_ROOT` and validates `.memoir_mounted.lock`).
  * **Verification Gate:** Install dependencies into `backend/.venv` and verify `python -c "import fastapi, uvicorn, aiofiles, PIL, pillow_heif, zeroconf, argon2; print('DEPS OK')"`.
  * **Git Checkpoint:** `git commit -m "feat(step-2.1): scaffold backend and config loader"` + `git tag step-2.1`

- [x] **Step 2.2: SQLite WAL Database Engine & Auto-Migration Runner (`backend/app/database.py`)**
  * **Action:** Implement SQLite connection manager enforcing `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;`, automatic `PRAGMA user_version` schema migrations, and all server tables (`users`, `devices`, `trusted_networks`, `media_assets`, `upload_sessions`).
  * **Verification Gate:** Run automated test that initializes `memoir.db` in test SSD path, verifies `PRAGMA journal_mode` == `wal`, and confirms all tables and indexes exist.
  * **Git Checkpoint:** `git commit -m "feat(step-2.2): implement sqlite wal engine and migrations"` + `git tag step-2.2`

- [x] **Step 2.3: Argon2id Authentication & JWT Middleware (`backend/app/auth.py` & `routers/auth_routes.py`)**
  * **Action:** Implement Argon2id password hashing, JWT token creation/verification, initial admin/family user seeding CLI, and `POST /api/v1/auth/login`.
  * **Verification Gate:** Run `pytest` unit test verifying user creation, login response matching `API_AND_SCHEMA_CONTRACTS.md` Section 3.3, and invalid token rejection.
  * **Git Checkpoint:** `git commit -m "feat(step-2.3): implement argon2id auth and login router"` + `git tag step-2.3`

- [x] **Step 2.4: Multi-LAN mDNS Broadcaster & System/APK Update Router (`mdns_service.py` & `routers/system.py`)**
  * **Action:** Implement `_memoir._tcp.local.` Zeroconf broadcaster across active LAN interfaces, plus `/api/v1/system/ping`, `/api/v1/system/version`, `/api/v1/system/apk/download`, and `/api/v1/system/shutdown`.
  * **Verification Gate:** Test `/ping` and `/version` responses against `API_AND_SCHEMA_CONTRACTS.md` Sections 3.1 & 3.2.
  * **Git Checkpoint:** `git commit -m "feat(step-2.4): add mdns broadcaster and system update endpoints"` + `git tag step-2.4`

- [ ] **Step 2.5: Offline GeoNames Resolver & ProcessPool Media/Video Workers (`backend/app/workers/`)**
  * **Action:** Implement `media_processor.py` (decodes JPEG/PNG/HEIC via `pillow-heif`, extracts EXIF `DateTimeOriginal` and GPS, generates $400\text{px}$ `.webp` thumbnail and $28$-byte Base64 `thumbhash`), `video_processor.py` (extracts video duration and poster frame via `ffmpeg`), and `geo_resolver.py` (offline GPS $\rightarrow$ City lookup).
  * **Verification Gate:** Run worker test on sample image to verify `.webp` creation, non-empty `thumbhash`, and EXIF extraction.
  * **Git Checkpoint:** `git commit -m "feat(step-2.5): implement heic/video thumbnail workers and offline geocoder"` + `git tag step-2.5`

- [ ] **Step 2.6: Delta Handshake & Ledger Backup Router (`backend/app/routers/sync.py`)**
  * **Action:** Implement `POST /api/v1/sync/delta-check` (fast indexed lookup of `sha256_hash` in `memoir.db`) and `GET`/`PUT /api/v1/sync/ledger-backup` (stores/restores phone inclusion/exclusion ledger JSON on SSD).
  * **Verification Gate:** Run `pytest` verifying millisecond classification of `already_on_ssd` vs `need_upload` and round-trip ledger backup/restore.
  * **Git Checkpoint:** `git commit -m "feat(step-2.6): implement delta-check and ssd ledger backup endpoints"` + `git tag step-2.6`

- [ ] **Step 2.7: Resumable $8\text{ MB}$ Chunked Upload Engine (`backend/app/routers/upload.py`)**
  * **Action:** Implement `/api/v1/upload/init`, `PUT /api/v1/upload/chunk/{session_id}` (verifies `X-Chunk-SHA256`, writes via `aiofiles` to `\staging\chunks\`), and `POST /api/v1/upload/complete/{session_id}` (assembles chunks, verifies full file SHA-256, moves atomically to `\storage\user_<id>\YYYY\MM\`, invokes thumbnail worker, and inserts into `media_assets` with `server_protection_lock = 1`).
  * **Verification Gate:** Run multi-chunk upload integration test (including simulated interrupted upload resumption) and verify file integrity on disk.
  * **Git Checkpoint:** `git commit -m "feat(step-2.7): implement resumable 8mb chunked upload engine"` + `git tag step-2.7`

- [ ] **Step 2.8: Unified Timeline, Byte-Range Streaming & One-Way Archive Lock (`backend/app/routers/media.py` & `main.py`)**
  * **Action:** Implement `/api/v1/media/timeline`, `/api/v1/media/thumb/{id}`, `/api/v1/media/original/{id}` (with HTTP `206 Partial Content` byte-range streaming for $4\text{K}$ video scrubbing), `PATCH /api/v1/media/device-status` (marks `is_deleted_on_device = 1` while keeping SSD file locked), and `POST /api/v1/media/{id}/trash` (moves to `\.trash\` only when `confirm_permanent_intent == True`). Wire all routers into `main.py`.
  * **Verification Gate:** Run full backend test suite verifying that `PATCH /api/v1/media/device-status` never deletes or alters the SSD file.
  * **Git Checkpoint:** `git commit -m "feat(step-2.8): complete media streaming and one-way archive protection"` + `git tag step-2.8`

---

## PHASE 3: React Native (Expo) Local SQLite Ledger & Core Services

- [ ] **Step 3.1: Initialize Expo TypeScript Project & Offline Dependencies (`/mobile`)**
  * **Action:** Scaffold `mobile/` with Expo SDK, configure `app.json` permissions (`READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, `ACCESS_MEDIA_LOCATION`, `REQUEST_INSTALL_PACKAGES`, iOS `NSPhotoLibraryUsageDescription`, `NSLocalNetworkUsageDescription`, `_memoir._tcp`), and create `src/types/contracts.ts` matching `API_AND_SCHEMA_CONTRACTS.md`.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with $0$ errors.
  * **Git Checkpoint:** `git commit -m "feat(step-3.1): initialize expo mobile project and shared contracts"` + `git tag step-3.1`

- [ ] **Step 3.2: Client SQLite Database & 5-State Ledger Queries (`src/db/client_db.ts` & `ledger_queries.ts`)**
  * **Action:** Implement `expo-sqlite` database initialization, `PRAGMA user_version` migration runner, and typed CRUD helpers for `local_asset_ledger`, `album_sync_rules`, `upload_chunk_queue`, and `trusted_networks`.
  * **Verification Gate:** `npx tsc --noEmit` passes and all SQL queries match Section 5C of `blueprint.md`.
  * **Git Checkpoint:** `git commit -m "feat(step-3.2): implement client sqlite ledger and 5-state queries"` + `git tag step-3.2`

- [ ] **Step 3.3: Multi-Network Discovery Service (`src/services/discovery.ts`)**
  * **Action:** Implement automatic server discovery combining saved `trusted_networks` IPs, mDNS (`_memoir._tcp.local.`), parallel `/24` LAN subnet sweep on port `8443`, and QR code pairing parser.
  * **Verification Gate:** `npx tsc --noEmit` passes with zero errors.
  * **Git Checkpoint:** `git commit -m "feat(step-3.3): implement multi-lan discovery and qr pairing service"` + `git tag step-3.3`

- [ ] **Step 3.4: Incremental Media Scanner & Include/Exclude Rule Engine (`src/services/scanner.ts`)**
  * **Action:** Implement `expo-media-library` scanner (strictly `photo` and `video` media types, plus iOS Live Photo paired video detection). Evaluates `album_sync_rules` and per-asset `manual_override` (`FORCE_INCLUDE` / `FORCE_EXCLUDE`) to assign `PENDING_SYNC` vs `EXCLUDED_LOCAL` without ever modifying already `SYNCED_BOTH` or `ARCHIVED_SERVER_ONLY` records.
  * **Verification Gate:** `npx tsc --noEmit` passes and state transition rules match Section 3A of `blueprint.md`.
  * **Git Checkpoint:** `git commit -m "feat(step-3.4): implement photo/video scanner and include/exclude rule engine"` + `git tag step-3.4`

- [ ] **Step 3.5: Resumable $8\text{ MB}$ Chunked Sync Engine (`src/services/sync_engine.ts`)**
  * **Action:** Implement lazy SHA-256 hashing for `PENDING_SYNC` assets, batch `/api/v1/sync/delta-check` handshake, resumable $8\text{ MB}$ chunk streaming with `X-Chunk-SHA256`, real-time $\text{MB/s}$ progress emitter, and automatic post-sync `PUT /api/v1/sync/ledger-backup`.
  * **Verification Gate:** `npx tsc --noEmit` passes with zero errors.
  * **Git Checkpoint:** `git commit -m "feat(step-3.5): implement delta handshake and 8mb chunked sync engine"` + `git tag step-3.5`

- [ ] **Step 3.6: Verified "Free Up Phone Space" & Android LAN APK Auto-Updater (`space_freer.ts` & `apk_updater.ts`)**
  * **Action:**
    1. `space_freer.ts`: Selects only SSD-verified `SYNCED_BOTH` assets, calls `MediaLibrary.deleteAssetsAsync`, transitions local state to `ARCHIVED_SERVER_ONLY` (`local_uri = null`), and calls `PATCH /api/v1/media/device-status`.
    2. `apk_updater.ts`: On Android, checks `GET /api/v1/system/version`, downloads `/api/v1/system/apk/download` to cache, verifies `apk_sha256`, and launches Android's native Package Installer via `expo-intent-launcher`.
  * **Verification Gate:** `npx tsc --noEmit` passes with zero errors.
  * **Git Checkpoint:** `git commit -m "feat(step-3.6): add verified space-freer and android lan apk auto-updater"` + `git tag step-3.6`

---

## PHASE 4: Google Photos-Style UI, Android APK Builder & End-to-End Verification

- [ ] **Step 4.1: Unified Timeline Grid & Asset Tile Components (`AssetGridTile.tsx`, `UpdateBanner.tsx`, `TimelineScreen.tsx`)**
  * **Action:** Build $60\text{fps}$ `@shopify/flash-list` photo/video grid grouped by date headers. Renders instant $28$-byte `thumbhash` placeholders transitioning into local URIs (if on phone) or SSD WebP thumbnails (if `ARCHIVED_SERVER_ONLY`), overlaid with status badges (`Synced`, `Archived on SSD Only`, `Excluded`, `Pending`) and multi-select action bar (`Include in Backup` / `Exclude from Backup`).
  * **Verification Gate:** `npx tsc --noEmit` passes with zero errors.
  * **Git Checkpoint:** `git commit -m "feat(step-4.1): build google-photos style timeline grid and status badges"` + `git tag step-4.1`

- [ ] **Step 4.2: Album Inclusion Rules & Sync Console Screens (`AlbumsRuleScreen.tsx` & `SyncConsoleScreen.tsx`)**
  * **Action:** Build the Album Include/Exclude toggle screen and the OLED-dark Catch-Up Sync Console (activates `expo-keep-awake`, displays live transfer speed in $\text{MB/s}$, progress bar, and the **"Free Up Phone Space"** button).
  * **Verification Gate:** `npx tsc --noEmit` passes with zero errors.
  * **Git Checkpoint:** `git commit -m "feat(step-4.2): build album rules screen and keep-awake sync console"` + `git tag step-4.2`

- [ ] **Step 4.3: Full-Screen Media Viewer & Multi-Network Setup Screen (`MediaViewerModal.tsx`, `NetworkSetupScreen.tsx`, `App.tsx`)**
  * **Action:** Build full-screen photo/video player (streams original $4\text{K}$ video from SSD via HTTP Range requests even after local phone deletion, shows EXIF metadata & SSD Vault protection status, allows downloading original back to phone), Network Setup / QR scanner screen, and bottom tab navigation in `App.tsx`.
  * **Verification Gate:** `npx tsc --noEmit` passes with zero errors.
  * **Git Checkpoint:** `git commit -m "feat(step-4.3): add full-screen media viewer, network setup, and navigation"` + `git tag step-4.3`

- [ ] **Step 4.4: Create `scripts/build-android-update.ps1` (Signed Android APK Publisher)**
  * **Action:** Automates incrementing `app.json` version, building the release `.apk` signed with `\Memoir_SSD\config\keystore\memoir-release.keystore`, computing its SHA-256 hash, copying it to `\Memoir_SSD\releases\memoir-latest.apk`, and updating `\Memoir_SSD\releases\version.json`.
  * **Verification Gate:** AST syntax check on `scripts/build-android-update.ps1`.
  * **Git Checkpoint:** `git commit -m "feat(step-4.4): add signed android apk build and ssd release publisher"` + `git tag step-4.4`

- [ ] **Step 4.5: Full-System End-to-End Integration Verification & Final Release Tag**
  * **Action:** Run complete backend `pytest` suite, mobile `tsc --noEmit` check, and PowerShell AST checks across all scripts. Ensure working tree is $100\%$ clean and push all branches and tags to `origin` and `ssd-backup`.
  * **Verification Gate:** Zero errors across all backend tests, TypeScript checks, and PowerShell scripts.
  * **Git Checkpoint:** `git commit -m "chore(release): complete memoir v1.0.0 verification"` + `git tag v1.0.0`