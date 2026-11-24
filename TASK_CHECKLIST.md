# TASK_CHECKLIST.md — Atomic Execution & Verification Tracker

> **INSTRUCTIONS FOR ANTIGRAVITY:** Execute these steps strictly in sequential order (`0.1` $\rightarrow$ `4.5`). For every step:
> 1. Check if any clarification is needed from the user (per `AGENTS.md`).
> 2. Generate or update the specified files.
> 3. Run **Pass 1 (Syntax/Type Check)** and **Pass 2 (Step Verification Gate)**.
> 4. Create the atomic **Git Commit & Tag** and mark the checkbox `[x]` in this file.

---

## PHASE 0: Repository, Environment & Git Safety Setup

- [x] **Step 0.1: Initialize Git, `.gitignore`, and Pre-Flight Environment Audit**
  * **Files:** `.gitignore`, `README.md`, `blueprint.md`, `API_AND_SCHEMA_CONTRACTS.md`, `TASK_CHECKLIST.md`, `AGENTS.md`
  * **Action:** Initialize Git (`git init -b main`), create `.gitignore`, verify Windows 11 environment (`python --version`, `node --version`, `git --version`, `ffmpeg -version`), and configure master project specifications and remote repositories (`origin` and `ssd-backup`).
  * **Verification Gate:** `git status` shows clean tracking rules; environment audit script outputs versions cleanly.
  * **Git Checkpoint:** `git commit -m "chore(step-0.1): initialize repository and gitignore"` + `git tag step-0.1`

- [x] **Step 0.2: Create `scripts/git-checkpoint.ps1` Recovery Utility**
  * **Files:** `scripts/git-checkpoint.ps1`
  * **Action:** Create a helper PowerShell script that allows 1-command snapshotting (`.\scripts\git-checkpoint.ps1 -Action save -Label "..."`), listing checkpoints (`-Action list`), and safe file/version rollback (`-Action restore -Tag "step-X.Y"`).
  * **Verification Gate:** Parse AST of `scripts/git-checkpoint.ps1` and test `-Action list`.
  * **Git Checkpoint:** `git commit -m "feat(step-0.2): add git-checkpoint recovery utility"` + `git tag step-0.2`

---

## PHASE 1: Windows 11 PowerShell SSD Lifecycle & Mount-Guard Scripts

- [x] **Step 1.1: Create `scripts/init-ssd.ps1` (One-Time SSD Vault Provisioner)**
  * **Files:** `scripts/init-ssd.ps1`
  * **Action:** Prompts user for target SSD drive letter (or test path), creates `\Memoir_SSD\` hierarchy (`config\certs`, `config\keystore`, `config\git_backup`, `database\ledger_backups`, `releases`, `cache\thumbs_webp`, `cache\preview_720p`, `staging\chunks`, `.trash`, `storage`), writes `.memoir_mounted.lock`, generates `server_identity.json` (UUIDv4 + JWT secret), initializes the bare Git mirror on the SSD (`\config\git_backup\memoir.git`), and generates `memoir-release.keystore` if `keytool` is available.
  * **Verification Gate:** Run `init-ssd.ps1` against a local test directory (`.\.test_ssd\Memoir_SSD`) and verify all directories, `.memoir_mounted.lock`, and `server_identity.json` exist.
  * **Git Checkpoint:** `git commit -m "feat(step-1.1): add init-ssd provisioning script"` + `git tag step-1.1`

- [x] **Step 1.2: Create `scripts/start-vault.ps1` (Dynamic Mount-Guard + Firewall Lock + Launcher)**
  * **Files:** `scripts/start-vault.ps1`
  * **Action:** Scans Windows filesystem drives (`Get-PSDrive -PSProvider FileSystem`) for `:\Memoir_SSD\.memoir_mounted.lock`, aborts safely if unplugged, sets `$env:MEMOIR_SSD_ROOT`, configures the Windows Defender Firewall outbound WAN block rule for `python.exe` (allowing RFC 1918 LAN + mDNS `224.0.0.251`), starts FastAPI (`uvicorn`), starts Expo (`--lan --offline`), and renders a terminal QR code with all active LAN IPs.
  * **Verification Gate:** AST parse check + dry-run test verifying `.memoir_mounted.lock` detection and clear error message when drive is absent.
  * **Git Checkpoint:** `git commit -m "feat(step-1.2): add start-vault mount-guard and firewall script"` + `git tag step-1.2`

- [x] **Step 1.3: Create `scripts/stop-vault.ps1` (Graceful WAL Checkpoint & NTFS Buffer Flush)**
  * **Files:** `scripts/stop-vault.ps1`
  * **Action:** Calls `POST /api/v1/system/shutdown` to run `PRAGMA wal_checkpoint(TRUNCATE);`, stops the FastAPI and Expo processes, removes the temporary firewall rule, runs `Write-VolumeCache`, and confirms the SSD is safe to unplug.
  * **Verification Gate:** AST parse check + dry-run verification.
  * **Git Checkpoint:** `git commit -m "feat(step-1.3): add stop-vault safe shutdown script"` + `git tag step-1.3`

---

## PHASE 2: Windows 11 Native Python FastAPI + SQLite WAL Backend

- [x] **Step 2.1: Backend Project Scaffold & `pyproject.toml` / Virtual Environment**
  * **Files:** `backend/pyproject.toml`, `backend/requirements.txt`, `backend/app/config.py`
  * **Action:** Create `backend/pyproject.toml`, `backend/requirements.txt`, and `backend/app/config.py` (which resolves `MEMOIR_SSD_ROOT` and validates `.memoir_mounted.lock`).
  * **Verification Gate:** Install dependencies into `backend/.venv` and verify `python -c "import fastapi, uvicorn, aiofiles, PIL, pillow_heif, zeroconf, argon2; print('DEPS OK')"`.
  * **Git Checkpoint:** `git commit -m "feat(step-2.1): scaffold backend and config loader"` + `git tag step-2.1`

- [x] **Step 2.2: SQLite WAL Database Engine & Auto-Migration Runner (`backend/app/database.py`)**
  * **Files:** `backend/app/database.py`
  * **Action:** Implement SQLite connection manager enforcing `PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;`, automatic `PRAGMA user_version` schema migrations, and all server tables (`users`, `devices`, `trusted_networks`, `media_assets`, `upload_sessions`).
  * **Verification Gate:** Run automated test that initializes `memoir.db` in test SSD path, verifies `PRAGMA journal_mode` == `wal`, and confirms all tables and indexes exist.
  * **Git Checkpoint:** `git commit -m "feat(step-2.2): implement sqlite wal engine and migrations"` + `git tag step-2.2`

- [x] **Step 2.3: Argon2id Authentication & JWT Middleware (`backend/app/auth.py` & `routers/auth_routes.py`)**
  * **Files:** `backend/app/auth.py`, `backend/app/routers/auth_routes.py`, `backend/app/schemas.py`
  * **Action:** Implement Argon2id password hashing, JWT token creation/verification, initial admin/family user seeding CLI, and `POST /api/v1/auth/login`.
  * **Verification Gate:** Run `pytest` unit test verifying user creation, login response matching `API_AND_SCHEMA_CONTRACTS.md` Section 3.3, and invalid token rejection.
  * **Git Checkpoint:** `git commit -m "feat(step-2.3): implement argon2id auth and login router"` + `git tag step-2.3`

- [x] **Step 2.4: Multi-LAN mDNS Broadcaster & System/APK Update Router (`mdns_service.py` & `routers/system.py`)**
  * **Files:** `backend/app/mdns_service.py`, `backend/app/routers/system.py`
  * **Action:** Implement `_memoir._tcp.local.` Zeroconf broadcaster across active LAN interfaces, plus `/api/v1/system/ping`, `/api/v1/system/version`, `/api/v1/system/apk/download`, and `/api/v1/system/shutdown`.
  * **Verification Gate:** Test `/ping` and `/version` responses against `API_AND_SCHEMA_CONTRACTS.md` Sections 3.1 & 3.2.
  * **Git Checkpoint:** `git commit -m "feat(step-2.4): add mdns broadcaster and system update endpoints"` + `git tag step-2.4`

- [x] **Step 2.5: Offline GeoNames Resolver & ProcessPool Media/Video Workers (`backend/app/workers/`)**
  * **Files:** `backend/app/workers/media_processor.py`, `backend/app/workers/video_processor.py`, `backend/app/workers/geo_resolver.py`
  * **Action:** Implement `media_processor.py` (decodes JPEG/PNG/HEIC via `pillow-heif`, extracts EXIF `DateTimeOriginal` and GPS, generates $400\text{px}$ `.webp` thumbnail and $28$-byte Base64 `thumbhash`), `video_processor.py` (extracts video duration and poster frame via `ffmpeg`), and `geo_resolver.py` (offline GPS $\rightarrow$ City lookup).
  * **Verification Gate:** Run worker test on sample image to verify `.webp` creation, non-empty `thumbhash`, and EXIF extraction.
  * **Git Checkpoint:** `git commit -m "feat(step-2.5): implement heic/video thumbnail workers and offline geocoder"` + `git tag step-2.5`

- [x] **Step 2.6: Delta Handshake & Ledger Backup Router (`backend/app/routers/sync.py`)**
  * **Files:** `backend/app/routers/sync.py`
  * **Action:** Implement `POST /api/v1/sync/delta-check` (fast indexed lookup of `sha256_hash` in `memoir.db`) and `GET`/`PUT /api/v1/sync/ledger-backup` (stores/restores phone inclusion/exclusion ledger JSON on SSD).
  * **Verification Gate:** Run `pytest` verifying millisecond classification of `already_on_ssd` vs `need_upload` and round-trip ledger backup/restore.
  * **Git Checkpoint:** `git commit -m "feat(step-2.6): implement delta-check and ssd ledger backup endpoints"` + `git tag step-2.6`

- [x] **Step 2.7: Resumable $8\text{ MB}$ Chunked Upload Engine (`backend/app/routers/upload.py`)**
  * **Files:** `backend/app/routers/upload.py`
  * **Action:** Implement `/api/v1/upload/init`, `PUT /api/v1/upload/chunk/{session_id}` (verifies `X-Chunk-SHA256`, writes via `aiofiles` to `\staging\chunks\`), and `POST /api/v1/upload/complete/{session_id}` (assembles chunks, verifies full file SHA-256, moves atomically to `\storage\user_<id>\YYYY\MM\`, invokes thumbnail worker, and inserts into `media_assets` with `server_protection_lock = 1`).
  * **Verification Gate:** Run multi-chunk upload integration test (including simulated interrupted upload resumption) and verify file integrity on disk.
  * **Git Checkpoint:** `git commit -m "feat(step-2.7): implement resumable 8mb chunked upload engine"` + `git tag step-2.7`

- [x] **Step 2.8: Unified Timeline, Byte-Range Streaming & One-Way Archive Lock (`backend/app/routers/media.py` & `main.py`)**
  * **Files:** `backend/app/routers/media.py`, `backend/app/main.py`
  * **Action:** Implement `/api/v1/media/timeline`, `/api/v1/media/thumb/{id}`, `/api/v1/media/original/{id}` (with HTTP `206 Partial Content` byte-range streaming for $4\text{K}$ video scrubbing), `PATCH /api/v1/media/device-status` (marks `is_deleted_on_device = 1` while keeping SSD file locked), and `POST /api/v1/media/{id}/trash` (moves to `\.trash\` only when `confirm_permanent_intent == True`). Wire all routers into `main.py`.
  * **Verification Gate:** Run full backend test suite verifying that `PATCH /api/v1/media/device-status` never deletes or alters the SSD file.
  * **Git Checkpoint:** `git commit -m "feat(step-2.8): complete media streaming and one-way archive protection"` + `git tag step-2.8`

---

## PHASE 3: React Native (Expo) Local SQLite Ledger & Core Services

- [x] **Step 3.1: Initialize Expo TypeScript Project & Offline Dependencies (`/mobile`)**
  * **Files:** `mobile/package.json`, `mobile/app.json`, `mobile/tsconfig.json`, `mobile/src/types/contracts.ts`
  * **Action:** Scaffold `mobile/` with Expo SDK, configure `app.json` permissions (`READ_MEDIA_IMAGES`, `READ_MEDIA_VIDEO`, `ACCESS_MEDIA_LOCATION`, `REQUEST_INSTALL_PACKAGES`, iOS `NSPhotoLibraryUsageDescription`, `NSLocalNetworkUsageDescription`, `_memoir._tcp`), and create `src/types/contracts.ts` matching `API_AND_SCHEMA_CONTRACTS.md`.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with $0$ errors.
  * **Git Checkpoint:** `git commit -m "feat(step-3.1): initialize expo mobile project and shared contracts"` + `git tag step-3.1`

- [x] **Step 3.2: Client SQLite Database & 5-State Ledger Queries (`src/db/client_db.ts` & `ledger_queries.ts`)**
  * **Files:** `mobile/src/db/client_db.ts`, `mobile/src/db/ledger_queries.ts`
  * **Action:** Implement `expo-sqlite` database initialization, `PRAGMA user_version` migration runner, and typed CRUD helpers for `local_asset_ledger`, `album_sync_rules`, `upload_chunk_queue`, and `trusted_networks`.
  * **Verification Gate:** `npx tsc --noEmit` passes and all SQL queries match Section 5C of `blueprint.md`.
  * **Git Checkpoint:** `git commit -m "feat(step-3.2): implement client sqlite ledger and 5-state queries"` + `git tag step-3.2`

- [x] **Step 3.3: Multi-Network Discovery Service (`src/services/discovery.ts`)**
  * **Files:** `mobile/src/services/discovery.ts`, `mobile/src/services/qr_parser.ts`
  * **Action:** Implement automatic server discovery combining saved `trusted_networks` IPs, mDNS (`_memoir._tcp.local.`), parallel `/24` LAN subnet sweep on port `8443`, and QR code pairing parser.
  * **Verification Gate:** `npx tsc --noEmit` passes with zero errors.
  * **Git Checkpoint:** `git commit -m "feat(step-3.3): implement multi-lan discovery and qr pairing service"` + `git tag step-3.3`

- [x] **Step 3.4: Incremental Media Scanner & Include/Exclude Rule Engine (`src/services/scanner.ts`)**
  * **Files:** `mobile/src/services/scanner.ts`
  * **Action:** Implement `expo-media-library` scanner (strictly `photo` and `video` media types, plus iOS Live Photo paired video detection). Evaluates `album_sync_rules` and per-asset `manual_override` (`FORCE_INCLUDE` / `FORCE_EXCLUDE`) to assign `PENDING_SYNC` vs `EXCLUDED_LOCAL` without ever modifying already `SYNCED_BOTH` or `ARCHIVED_SERVER_ONLY` records.
  * **Verification Gate:** `npx tsc --noEmit` passes and state transition rules match Section 3A of `blueprint.md`.
  * **Git Checkpoint:** `git commit -m "feat(step-3.4): implement photo/video scanner and include/exclude rule engine"` + `git tag step-3.4`

- [x] **Step 3.5: Resumable $8\text{ MB}$ Chunked Sync Engine (`src/services/sync_engine.ts`)**
  * **Files:** `mobile/src/services/sync_engine.ts`
  * **Action:** Implement lazy SHA-256 hashing for `PENDING_SYNC` assets, batch `/api/v1/sync/delta-check` handshake, resumable $8\text{ MB}$ chunk streaming with `X-Chunk-SHA256`, real-time $\text{MB/s}$ progress emitter, and automatic post-sync `PUT /api/v1/sync/ledger-backup`.
  * **Verification Gate:** `npx tsc --noEmit` passes with zero errors.
  * **Git Checkpoint:** `git commit -m "feat(step-3.5): implement delta handshake and 8mb chunked sync engine"` + `git tag step-3.5`

- [x] **Step 3.6: Verified "Free Up Phone Space" & Android LAN APK Auto-Updater (`space_freer.ts` & `apk_updater.ts`)**
  * **Files:** `mobile/src/services/space_freer.ts`, `mobile/src/services/apk_updater.ts`
  * **Action:**
    1. `space_freer.ts`: Selects only SSD-verified `SYNCED_BOTH` assets, calls `MediaLibrary.deleteAssetsAsync`, transitions local state to `ARCHIVED_SERVER_ONLY` (`local_uri = null`), and calls `PATCH /api/v1/media/device-status`.
    2. `apk_updater.ts`: On Android, checks `GET /api/v1/system/version`, downloads `/api/v1/system/apk/download` to cache, verifies `apk_sha256`, and launches Android's native Package Installer via `expo-intent-launcher`.
  * **Verification Gate:** `npx tsc --noEmit` passes with zero errors.
  * **Git Checkpoint:** `git commit -m "feat(step-3.6): add verified space-freer and android lan apk auto-updater"` + `git tag step-3.6`

---

## PHASE 4: Google Photos-Style UI, Android APK Builder & End-to-End Verification

- [x] **Step 4.1: Unified Timeline Grid & Asset Tile Components (`AssetGridTile.tsx`, `UpdateBanner.tsx`, `TimelineScreen.tsx`)**
  * **Files:** `mobile/src/components/AssetGridTile.tsx`, `mobile/src/components/UpdateBanner.tsx`, `mobile/src/screens/TimelineScreen.tsx`
  * **Action:** Build $60\text{fps}$ `@shopify/flash-list` photo/video grid grouped by date headers. Renders instant $28$-byte `thumbhash` placeholders transitioning into local URIs (if on phone) or SSD WebP thumbnails (if `ARCHIVED_SERVER_ONLY`), overlaid with status badges (`Synced`, `Archived on SSD Only`, `Excluded`, `Pending`) and multi-select action bar (`Include in Backup` / `Exclude from Backup`).
  * **Verification Gate:** `npx tsc --noEmit` passes with zero errors.
  * **Git Checkpoint:** `git commit -m "feat(step-4.1): build google-photos style timeline grid and status badges"` + `git tag step-4.1`

- [x] **Step 4.2: Album Inclusion Rules & Sync Console Screens (`AlbumsRuleScreen.tsx` & `SyncConsoleScreen.tsx`)**
  * **Files:** `mobile/src/screens/AlbumsRuleScreen.tsx`, `mobile/src/screens/SyncConsoleScreen.tsx`
  * **Action:** Build the Album Include/Exclude toggle screen and the OLED-dark Catch-Up Sync Console (activates `expo-keep-awake`, displays live transfer speed in $\text{MB/s}$, progress bar, and the **"Free Up Phone Space"** button).
  * **Verification Gate:** `npx tsc --noEmit` passes with zero errors.
  * **Git Checkpoint:** `git commit -m "feat(step-4.2): build album rules screen and keep-awake sync console"` + `git tag step-4.2`

- [x] **Step 4.3: Full-Screen Media Viewer & Multi-Network Setup Screen (`MediaViewerModal.tsx`, `NetworkSetupScreen.tsx`, `App.tsx`)**
  * **Files:** `mobile/src/screens/MediaViewerModal.tsx`, `mobile/src/screens/NetworkSetupScreen.tsx`, `mobile/App.tsx`
  * **Action:** Build full-screen photo/video player (streams original $4\text{K}$ video from SSD via HTTP Range requests even after local phone deletion, shows EXIF metadata & SSD Vault protection status, allows downloading original back to phone), Network Setup / QR scanner screen, and bottom tab navigation in `App.tsx`.
  * **Verification Gate:** `npx tsc --noEmit` passes with zero errors.
  * **Git Checkpoint:** `git commit -m "feat(step-4.3): add full-screen media viewer, network setup, and navigation"` + `git tag step-4.3`

- [x] **Step 4.4: Create `scripts/build-android-update.ps1` (Signed Android APK Publisher)**
  * **Files:** `scripts/build-android-update.ps1`
  * **Action:** Automates incrementing `app.json` version, building the release `.apk` signed with `\Memoir_SSD\config\keystore\memoir-release.keystore`, computing its SHA-256 hash, copying it to `\Memoir_SSD\releases\memoir-latest.apk`, and updating `\Memoir_SSD\releases\version.json`.
  * **Verification Gate:** AST syntax check on `scripts/build-android-update.ps1`.
  * **Git Checkpoint:** `git commit -m "feat(step-4.4): add signed android apk build and ssd release publisher"` + `git tag step-4.4`

- [x] **Step 4.5: Full-System End-to-End Integration Verification & Final Release Tag**
  * **Files:** `backend/`, `mobile/`, `scripts/`, `README.md`, `API_AND_SCHEMA_CONTRACTS.md`
  * **Action:** Run complete backend `pytest` suite, mobile `tsc --noEmit` check, and PowerShell AST checks across all scripts. Ensure working tree is $100\%$ clean and push all branches and tags to `origin` and `ssd-backup`.
  * **Verification Gate:** Zero errors across all backend tests, TypeScript checks, and PowerShell scripts.
  * **Git Checkpoint:** `git commit -m "chore(release): complete memoir v1.0.0 verification"` + `git tag v1.0.0`

---

## PHASE 5: Bug-Fix Sweep (v1.0.0 → v1.1.0)

> Fixes 12 identified runtime, memory, performance, and UX flaws discovered after the v1.0.0 release audit. No new features — only correctness and reliability improvements.

---

- [x] **Step 5.1: Critical Runtime Fixes — Cleartext HTTP, APK URI, File-Size Ledger Bug**
  * **Files:** `mobile/app.json`, `mobile/src/services/apk_updater.ts`, `mobile/src/db/ledger_queries.ts`, `mobile/src/services/sync_engine.ts`
  * **Action:**
    1. `app.json`: Add `"usesCleartextTraffic": true` under `android` and `"NSAppTransportSecurity": {"NSAllowsArbitraryLoads": true}` under `ios.infoPlist` so the app can reach the FastAPI server during LAN discovery.
    2. `apk_updater.ts`: Import `getContentUriAsync` from `expo-file-system/legacy`; convert the downloaded `.apk` `file://` URI to a `content://` URI before passing to `IntentLauncher` (fixes `FileUriExposedException` on Android 7+).
    3. `ledger_queries.ts`: Update `updateAssetSha256()` signature to also accept and persist `fileSizeBytes: number`.
    4. `sync_engine.ts`: Update all call sites of `updateAssetSha256()` to pass the measured byte count after hashing.
  * **Verification Gate:** `npx tsc --noEmit` passes with $0$ errors; APK installer logic trace confirms `content://` URI path.
  * **Git Checkpoint:** `git commit -m "fix(step-5.1): cleartext http, apk content-uri, file_size_bytes ledger bug"` + `git tag step-5.1`

- [x] **Step 5.2: Memory Safety & Performance — OOM Streaming, Batch Scanner, Async iter_bytes, Chunk Retry**
  * **Files:** `mobile/src/services/sync_engine.ts`, `mobile/src/services/scanner.ts`, `backend/app/routers/media.py`
  * **Action:**
    1. `sync_engine.ts` (OOM fix): Replace `file.arrayBuffer()` (loads entire video into JS heap) with a `ReadableStreamDefaultReader` loop that reads and hashes exactly one $8\text{ MB}$ slice at a time — keeping peak memory usage $\le 8\text{ MB}$ per asset regardless of video size.
    2. `scanner.ts` (batch transactions): Wrap each page of $100$ discovered assets in a single `db.withTransactionAsync()` block, reducing 3,000-photo initial scan from ~3,000 write round-trips to ~30.
    3. `media.py` (async streaming): Replace the synchronous `iter_bytes()` generator (which blocks the asyncio event loop) with an `async def iter_bytes_async()` using `aiofiles.open()`.
    4. `sync_engine.ts` (chunk retry): Add a `retryChunkUpload()` helper with 3 attempts and exponential back-off (1 s → 2 s → 4 s); only propagate the error after all 3 attempts fail.
  * **Verification Gate:** `npx tsc --noEmit` passes; `python -m py_compile backend/app/routers/media.py`; `ruff check backend/` — 0 warnings.
  * **Git Checkpoint:** `git commit -m "fix(step-5.2): oom chunk streaming, scanner batch tx, async iter_bytes, chunk retry"` + `git tag step-5.2`

- [x] **Step 5.3: UX & Feature Gaps — Login Screen, Video Playback, GeoNames Data**
  * **Files:** `mobile/src/screens/LoginScreen.tsx` (new), `mobile/src/screens/MediaViewerModal.tsx`, `mobile/App.tsx`, `backend/app/workers/geo_resolver.py`, `D:\Memoir_SSD\config\geonames_offline.csv`
  * **Action:**
    1. `LoginScreen.tsx`: New screen shown on first launch (no stored JWT). Username + password inputs, "Connect to Vault" button calls `POST /api/v1/auth/login`, stores JWT in `expo-secure-store`, navigates to main tabs on success.
    2. `App.tsx`: On startup, check `expo-secure-store` for a JWT; route to `LoginScreen` if absent, `MainTabs` if present. Removes the hardcoded `sahil` auto-login.
    3. `MediaViewerModal.tsx`: Install `expo-video`. Detect `asset.media_type === 'VIDEO'` and render `<VideoView>` with native controls and play/pause. Photos continue using `expo-image`.
    4. `geonames_offline.csv`: Populate with ~2,000 real city rows (India + major world cities) so the geo resolver returns meaningful city names instead of empty strings. No code change required — `geo_resolver.py` already loads this file at startup.
  * **Verification Gate:** `npx tsc --noEmit` passes; `pytest backend/tests/test_workers.py -v` confirms geo resolver loads city count $> 0$.
  * **Git Checkpoint:** `git commit -m "fix(step-5.3): login screen, video playback, geonames city data"` + `git tag step-5.3`

- [x] **Step 5.4: Backend Reliability — ProcessPoolExecutor Graceful Shutdown**
  * **Files:** `backend/app/workers/__init__.py`, `backend/app/main.py`
  * **Action:**
    1. `workers/__init__.py`: Export a `get_process_pool()` singleton that lazily creates and returns a shared `ProcessPoolExecutor`.
    2. `main.py`: In the FastAPI `lifespan` async context manager's `finally` block, call `get_process_pool().shutdown(wait=False, cancel_futures=True)` so thumbnail/video worker processes are properly reaped when the server stops.
  * **Verification Gate:** `python -m py_compile backend/app/main.py backend/app/workers/__init__.py`; `ruff check backend/`; `pytest backend/tests/ -v` — all $12$ tests pass.
  * **Git Checkpoint:** `git commit -m "fix(step-5.4): graceful process pool shutdown on lifespan exit"` + `git tag step-5.4`

---

## PHASE 6: Private Folders + Shared Albums Feature (v2.0.0)

> New multi-user family feature. Each user has a named private folder (storage is immutable after creation). A shared album lets any user expose their photos to all family members — storing the file exactly once in the owner's private folder. Sharing and unsharing are purely database operations; no file is ever moved or duplicated.

**Core Business Rules (Never Violate):**
1. A photo is stored exactly **once** — always in `storage/<folder_name>/YYYY/MM/<filename>`.
2. Sharing = insert a `shared_album_items` row. No file move, copy, or rename.
3. Unsharing = set `is_removed = 1`. The SSD file is completely untouched.
4. `folder_name` is **immutable** after account creation. `PATCH /users/me` changes `display_name` only.
5. Private folder view returns only `user_id = current_user.id` assets. Cross-user reads are permitted **only** for active shared items.
6. `server_protection_lock = 1` invariant is never relaxed — files only move to `.trash` via explicit `confirm_permanent_intent: true`.

---

- [x] **Step 6.1: Database Schema v2 — `folder_name`, `is_shared`, `shared_album_items`**
  * **Files:** `backend/app/database.py`, `mobile/src/db/client_db.ts`, `mobile/src/db/ledger_queries.ts`
  * **Action (server):**
    1. Bump `TARGET_SCHEMA_VERSION` from `1` → `2`.
    2. Add Migration V2 SQL using `ALTER TABLE ... ADD COLUMN` (non-destructive):
       - `users`: `folder_name TEXT NOT NULL DEFAULT ''`
       - `media_assets`: `is_shared INTEGER NOT NULL DEFAULT 0`, `shared_at TEXT`
       - New table `shared_album_items (id, media_asset_id FK, shared_by_user_id FK, shared_at, is_removed, removed_at, removed_by_user_id)` with indexes on `(is_removed, shared_at DESC)` and `(media_asset_id)`.
    3. One-time backfill: `UPDATE users SET folder_name = username WHERE folder_name = ''` so existing user `sahil` gets `folder_name = 'sahil'` matching the existing SSD storage directory.
  * **Action (client):**
    - Increment client ledger schema version.
    - `ALTER TABLE local_asset_ledger ADD COLUMN is_shared INTEGER NOT NULL DEFAULT 0`
    - `ALTER TABLE local_asset_ledger ADD COLUMN shared_album_item_id TEXT`
  * **Verification Gate:** Migration runs against existing DB without error; `PRAGMA user_version` returns `2`; all $12$ existing backend `pytest` tests still pass.
  * **Git Checkpoint:** `git commit -m "feat(step-6.1): schema v2 — folder_name, is_shared, shared_album_items table"` + `git tag step-6.1`

- [x] **Step 6.2: Backend v2 — Users, Shared Album Endpoints & Cross-User Auth**
  * **Files:** `backend/app/schemas.py`, `backend/app/routers/users.py` (new), `backend/app/routers/shared_album.py` (new), `backend/app/routers/upload.py`, `backend/app/routers/media.py`, `backend/app/main.py`, `backend/tests/test_shared_album.py` (new)
  * **Action (new schemas):** Add `UserProfileResponse`, `UpdateProfileRequest`, `SharedAlbumItem`, `SharedAlbumResponse`, `ShareAssetResponse`.
  * **Action (new endpoints):**
    - `GET  /api/v1/users/me` → `UserProfileResponse` (current user's profile incl. `folder_name`)
    - `PATCH /api/v1/users/me` → `UserProfileResponse` (updates `display_name` only; never `folder_name`)
    - `GET  /api/v1/shared-album?cursor=&limit=50` → `SharedAlbumResponse` (all non-removed shared items, ordered by `shared_at DESC`; any authenticated user may call)
    - `POST /api/v1/media/{asset_id}/share` → `ShareAssetResponse` (owner only; sets `is_shared=1`, inserts `shared_album_items` row; idempotent)
    - `DELETE /api/v1/shared-album/{shared_item_id}` → `{"removed": true}` (original sharer only; sets `is_removed=1`, `is_shared=0`; never touches SSD file)
  * **Action (`upload.py`):** Change storage path from `storage/user_{uuid}/...` → `storage/{folder_name}/...`.
  * **Action (`media.py`):** Allow cross-user reads for `/thumb/{id}` and `/original/{id}` when `asset.is_shared == 1` AND an active (non-removed) `shared_album_items` row exists for the asset.
  * **Action (`main.py`):** Register `users_router` and `shared_album_router`.
  * **Verification Gate:** `python -m py_compile` all changed files; `ruff check backend/`; `pytest backend/tests/ -v` — all tests pass including new shared album tests.
  * **Git Checkpoint:** `git commit -m "feat(step-6.2): users/me profile, shared album endpoints, cross-user media auth"` + `git tag step-6.2`

- [x] **Step 6.3: Mobile v2 — Shared Album Screen, Private Folder Screen & Share Actions**
  * **Files:** `mobile/src/screens/SharedAlbumScreen.tsx` (new), `mobile/src/screens/PrivateFolderScreen.tsx` (new), `mobile/src/services/shared_album_api.ts` (new), `mobile/src/screens/MediaViewerModal.tsx`, `mobile/App.tsx`
  * **Action (`shared_album_api.ts`):** Typed wrappers — `fetchSharedAlbum(cursor?)`, `shareAsset(assetId)`, `unshareItem(sharedItemId)`.
  * **Action (`SharedAlbumScreen.tsx`):**
    - `FlashList` of all shared items fetched from `GET /api/v1/shared-album`.
    - Grouped by sharer with section header e.g. "**Joseph's Photos** (12)".
    - Tap tile → `MediaViewerModal`. Owner-only long-press → "Remove from Shared Album". Non-owner long-press → "View Details" only.
  * **Action (`PrivateFolderScreen.tsx`):**
    - Shows only the authenticated user's own assets from local ledger.
    - Shared items show a "👥 Shared" pill badge overlay.
    - Long-press action sheet: **"Share to Shared Album"** (if not shared) | **"Remove from Shared Album"** (if shared) | **"Delete"** (confirm → `POST /api/v1/media/{id}/trash`).
    - No "Remove from Private Folder" option — private folder is permanent.
  * **Action (`MediaViewerModal.tsx`):** Add bottom action bar buttons for owner's own asset: **"Share"** (if `is_shared === 0`) and **"Remove from Shared"** (if `is_shared === 1`). Updates local ledger `is_shared` field on success.
  * **Action (`App.tsx`):** Add a 5th bottom tab **"Shared"** (users icon) → `SharedAlbumScreen`. New tab order: Photos · Albums · Shared · Sync · Vault.
  * **Verification Gate:** `npx tsc --noEmit` passes with $0$ errors.
  * **Git Checkpoint:** `git commit -m "feat(step-6.3): shared album screen, private folder screen, share and unshare actions"` + `git tag step-6.3`

- [x] **Step 6.4: Profile Screen — Display Name Editing & Sign Out**
  * **Files:** `mobile/src/screens/ProfileScreen.tsx` (new), `mobile/src/services/users_api.ts` (new), `mobile/App.tsx`
  * **Action (`users_api.ts`):** Typed wrappers — `getMyProfile()` → `UserProfileResponse`, `updateMyProfile(displayName: string)` → `UserProfileResponse`.
  * **Action (`ProfileScreen.tsx`):**
    - Avatar initials circle (first letter of `display_name`).
    - Editable `display_name` text field with inline "Save" button → calls `PATCH /api/v1/users/me`.
    - Read-only `folder_name` slug with info tooltip: *"Your storage folder name is permanent and cannot be changed."*
    - Account stats: total photos, total videos, total SSD size used.
    - **Sign Out** button: clears JWT from `expo-secure-store`, navigates back to `LoginScreen`.
  * **Action (`App.tsx`):** Profile icon in header → navigates to `ProfileScreen`.
  * **Verification Gate:** `npx tsc --noEmit` passes with $0$ errors.
  * **Git Checkpoint:** `git commit -m "feat(step-6.4): profile screen, display name editing, sign out"` + `git tag step-6.4`

- [x] **Step 6.5: Full-System v2.0.0 End-to-End Verification & Release Tag**
  * **Action:**
    1. `pytest backend/tests/ -v` — all tests pass (original $12$ + new shared album tests).
    2. `npx tsc --noEmit` — $0$ errors.
    3. PowerShell AST check on all `scripts/*.ps1`.
    4. `ruff check backend/` + `mypy backend/app` — $0$ warnings or errors.
    5. `git status` — working tree $100\%$ clean.
    6. Push all branches and tags to `origin` and `ssd-backup`.
  * **Verification Gate:** Zero errors across all backend tests, TypeScript checks, and PowerShell scripts.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.0.0 — private folders and shared albums"` + `git tag v2.0.0`

---

## PHASE 7: PRODUCTION HARDENING & MULTI-USER FAMILY DEPLOYMENT (v2.1.0)

- [x] **Step 7.1: Host Launcher & Python Venv Fix**
  * **Files:** `scripts/start-vault.ps1`
  * **Action:** Resolved `backend\.venv\Scripts\python.exe` directly rather than global system Python. Added automated health check polling `GET /api/v1/system/ping` after startup.
  * **Verification Gate:** `powershell -NoProfile -File .\scripts\start-vault.ps1 -DryRun` confirms venv Python; PowerShell AST check passes.
  * **Git Checkpoint:** `git commit -m "feat(step-7.1): resolve backend virtualenv python in start-vault.ps1 with health check"` + `git tag step-7.1`

- [x] **Step 7.2: Unique Device UUID & Auto-Discovery Form Sync**
  * **Files:** `mobile/App.tsx`, `mobile/src/screens/LoginScreen.tsx`
  * **Action:** Replaced static `'memoir-device-mobile-001'` with dynamic UUIDv4 stored in `expo-secure-store`. Added `useEffect` in `LoginScreen` to auto-populate vault server IP when LAN auto-discovery resolves.
  * **Verification Gate:** `npx tsc --noEmit` passes with $0$ errors.
  * **Git Checkpoint:** `git commit -m "feat(step-7.2): unique device UUID in SecureStore and auto-discovery URL sync"` + `git tag step-7.2`

- [x] **Step 7.3: Option A — Family Member Registration Flow**
  * **Files:** `backend/app/schemas.py`, `backend/app/routers/auth_routes.py`, `backend/tests/test_registration.py`, `mobile/src/screens/LoginScreen.tsx`, `mobile/src/types/contracts.ts`, `scripts/add-family-member.ps1`
  * **Action:** Implemented `POST /api/v1/auth/register` with Argon2id hashing and private folder provisioning. Added segmented "Sign In" vs "Join Vault" tabs in `LoginScreen`. Created admin provisioning CLI script `scripts/add-family-member.ps1`.
  * **Verification Gate:** `pytest backend/tests/ -v` (14/14 pass); `npx tsc --noEmit` passes with $0$ errors.
  * **Git Checkpoint:** `git commit -m "feat(step-7.3): family member registration flow (Option A) with Join Vault UI and admin CLI"` + `git tag step-7.3`

- [x] **Step 7.4: Gallery Save Fix, Default Camera Inclusion & Android Legacy Permissions**
  * **Files:** `mobile/src/screens/MediaViewerModal.tsx`, `mobile/src/services/scanner.ts`, `mobile/app.json`
  * **Action:** Fixed authenticated media gallery restoration via cache download before `MediaLibrary.saveToLibraryAsync`. Changed unmapped camera roll photos to default included (`PENDING_SYNC`). Added `android.permission.READ_EXTERNAL_STORAGE` for Android 10-12 devices.
  * **Verification Gate:** `npx tsc --noEmit` passes with $0$ errors.
  * **Git Checkpoint:** `git commit -m "feat(step-7.4): authenticated gallery download, default camera inclusion, and android 10-12 permissions"` + `git tag step-7.4`

- [x] **Step 7.5: Upload Cascade Preservation & Memory-Safe MIME Inference**
  * **Files:** `backend/app/routers/upload.py`, `mobile/src/services/sync_engine.ts`
  * **Action:** Preserved existing asset IDs and `is_shared` status in `upload.py` to prevent `ON DELETE CASCADE` dropping shared album items on re-upload. Added accurate MIME type inference from file extensions.
  * **Verification Gate:** `pytest backend/tests/ -v` (14/14 pass); `npx tsc --noEmit` passes with $0$ errors.
  * **Git Checkpoint:** `git commit -m "feat(step-7.5): upload cascade preservation and memory-safe MIME inference"` + `git tag step-7.5`

- [x] **Step 7.6: Version Synchronization to 2.1.0 & Prebuild Automation**
  * **Files:** `mobile/app.json`, `mobile/src/services/apk_updater.ts`, `mobile/src/services/sync_engine.ts`, `mobile/src/services/space_freer.ts`, `backend/app/main.py`, `backend/app/routers/system.py`, `backend/app/mdns_service.py`, `scripts/build-android-update.ps1`
  * **Action:** Synchronized client and server versions to `2.1.0` (versionCode 3). Automated `expo prebuild` check in `build-android-update.ps1`.
  * **Verification Gate:** PowerShell AST check; `pytest backend/tests/ -v`; `npx tsc --noEmit` passes with $0$ errors.
  * **Git Checkpoint:** `git commit -m "feat(step-7.6): version synchronization to 2.1.0 and automated android prebuild check"` + `git tag step-7.6`

- [x] **Step 7.7: Full-System Verification & v2.1.0 Release Tag**
  * **Action:**
    1. `pytest backend/tests/ -v` — all 14 tests pass.
    2. `npx tsc --noEmit` — 0 errors.
    3. `ruff check backend/` — all checks pass.
    4. `python -m compileall backend/app` — OK.
    5. PowerShell AST check on all `scripts/*.ps1`.
    6. `git status` — working tree 100% clean.
    7. Push all branches and tags to `ssd-backup`.
  * **Verification Gate:** Zero errors across all test suites and static analyzers.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.1.0 — production ready air-gapped family vault"` + `git tag v2.1.0`

---

## PHASE 8: Host Launcher Fixes, Process Lifecycle & UTF-8 Robustness (v2.1.1)

- [x] **Step 8.1: Host Launcher Hardening & Windows Expo Process Launch**
  * **Files:** `scripts/start-vault.ps1`
  * **Action:**
    1. Scope Windows Defender Firewall outbound block rule to `-RemoteAddress "Internet"` so loopback (`127.0.0.1`), private LANs, and mDNS multicast are not blocked.
    2. Add pre-launch port check on ports `8443` and `8082` to automatically terminate stale instances.
    3. Redirect FastAPI stdout/stderr to `D:\Memoir_SSD\staging\fastapi.log` and `fastapi_err.log`.
    4. Extend health check handshake to 15 seconds with early exit detection (`$fastapiProcess.HasExited`).
    5. Resolve `npx.cmd` and launch Expo via `cmd.exe /c npx.cmd expo start --lan --offline --port $ExpoPort`.
    6. Persist PIDs immediately into `staging/server_pids.json`.
  * **Verification Gate:** PowerShell AST check; dry-run validation confirming command structure.
  * **Git Checkpoint:** `git commit -m "feat(step-8.1): host launcher hardening, firewall internet scoping, and windows expo process launch"` + `git tag step-8.1`

- [x] **Step 8.2: Graceful Process Tree Teardown & Port Fallback**
  * **Files:** `scripts/stop-vault.ps1`
  * **Action:**
    1. Terminate Expo process tree using `taskkill /PID $pids.expo_pid /T /F` so `node.exe` is killed alongside `cmd.exe`.
    2. Add port check fallback querying `Get-NetTCPConnection` on ports `8443` and `8082` to clean up any orphaned server processes even if `server_pids.json` was missing.
  * **Verification Gate:** PowerShell AST check; simulated process cleanup check.
  * **Git Checkpoint:** `git commit -m "feat(step-8.2): process tree teardown and port fallback in stop-vault.ps1"` + `git tag step-8.2`

- [x] **Step 8.3: UTF-8-SIG Character Encoding Hardening in Backend**
  * **Files:** `backend/app/config.py`, `backend/app/routers/system.py`, `backend/app/workers/geo_resolver.py`, `backend/app/routers/sync.py`
  * **Action:** Change file readers from `encoding="utf-8"` to `encoding="utf-8-sig"` to prevent `JSONDecodeError` and corrupt column names when loading files written with a Windows PowerShell UTF-8 BOM.
  * **Verification Gate:** `python -m compileall backend/app`; `ruff check backend/`; unit test verifying JSON/CSV parsing with UTF-8 BOM.
  * **Git Checkpoint:** `git commit -m "fix(step-8.3): utf-8-sig character encoding hardening across backend readers"` + `git tag step-8.3`

- [x] **Step 8.4: CLI Parameter Escaping & Initial Version Alignment**
  * **Files:** `scripts/add-family-member.ps1`, `scripts/init-ssd.ps1`
  * **Action:**
    1. Pass arguments via `sys.argv` to `python.exe -c` in `add-family-member.ps1` to prevent code injection or syntax errors when passwords or display names contain quotes, apostrophes, or backslashes.
    2. Update initial manifest version in `init-ssd.ps1` to `"2.1.0"`.
  * **Verification Gate:** PowerShell AST check on both scripts; test execution with special character password.
  * **Git Checkpoint:** `git commit -m "fix(step-8.4): sys.argv parameter escaping in add-family-member.ps1 and version alignment in init-ssd.ps1"` + `git tag step-8.4`

- [x] **Step 8.5: Full-System Verification & v2.1.1 Release Tag**
  * **Action:**
    1. `pytest backend/tests/ -v` — all tests pass.
    2. `npx tsc --noEmit` — 0 errors.
    3. `ruff check backend/` — all checks pass.
    4. `python -m compileall backend/app` — OK.
    5. PowerShell AST check on all `scripts/*.ps1`.
    6. `git status` — working tree 100% clean.
    7. Push all branches and tags to `ssd-backup`.
  * **Verification Gate:** Zero errors across all test suites and static analyzers.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.1.1 — hardened host launcher, process safety, and utf-8 resilience"` + `git tag v2.1.1`

---

## PHASE 9: Physical Wi-Fi/LAN Enforcement & Async Zeroconf Non-Blocking Lifespan (v2.1.2)

- [x] **Step 9.1: Physical Wi-Fi/LAN Filtering in `scripts/start-vault.ps1`**
  * **Files:** `scripts/start-vault.ps1`
  * **Action:**
    1. Filter out VMware, VirtualBox, Hyper-V, vEthernet, and VPN virtual adapters from `Get-NetAdapter`.
    2. Select exclusively the active physical Wi-Fi or Ethernet adapter (`192.168.31.140`).
    3. Export `$env:MEMOIR_LAN_IP = $primaryLanIp` so the FastAPI backend and child processes inherit the physical IP.
    4. Display only physical network endpoints in the startup banner.
  * **Verification Gate:** PowerShell AST check; `start-vault.ps1 -DryRun` confirms only physical Wi-Fi IP is detected.
  * **Git Checkpoint:** `git commit -m "feat(step-9.1): physical wifi/lan adapter filtering and env var injection in start-vault.ps1"` + `git tag step-9.1`

- [x] **Step 9.2: AsyncZeroconf Non-Blocking mDNS Broadcaster & Physical IP Resolver**
  * **Files:** `backend/app/mdns_service.py`
  * **Action:**
    1. Switch from synchronous `Zeroconf` to `zeroconf.asyncio.AsyncZeroconf`.
    2. Convert `start_mdns_broadcaster` and `stop_mdns_broadcaster` to `async def` using `await async_register_service(info)`.
    3. Update `get_local_ipv4_addresses()` to prioritize `$env:MEMOIR_LAN_IP`, use routing table default gateway lookup, and filter out virtual adapter subnets (e.g. `192.168.157.x`, `192.168.244.x`).
  * **Verification Gate:** `python -m py_compile backend/app/mdns_service.py`; `ruff check backend/`; verify `get_local_ipv4_addresses()` returns only physical Wi-Fi IP.
  * **Git Checkpoint:** `git commit -m "fix(step-9.2): asynczeroconf non-blocking mdns broadcaster and physical ip resolver"` + `git tag step-9.2`

- [x] **Step 9.3: Asynchronous Lifespan Wiring in `backend/app/main.py`**
  * **Files:** `backend/app/main.py`
  * **Action:** Update FastAPI `lifespan` to `await start_mdns_broadcaster()` on startup and `await stop_mdns_broadcaster()` on shutdown.
  * **Verification Gate:** `python -m py_compile backend/app/main.py`; `ruff check backend/`.
  * **Git Checkpoint:** `git commit -m "fix(step-9.3): await async mdns broadcaster in fastapi lifespan"` + `git tag step-9.3`

- [x] **Step 9.4: Unit Tests & Endpoint Verification**
  * **Files:** `backend/tests/test_system.py`, `backend/tests/test_workers.py`
  * **Action:** Run unit tests verifying `GET /api/v1/system/ping` returns physical LAN IP and async lifespan completes without `EventLoopBlocked`.
  * **Verification Gate:** `pytest backend/tests/ -v` (15/15 tests pass).
  * **Git Checkpoint:** `git commit -m "test(step-9.4): verify physical lan ip ping and async mdns lifecycle"` + `git tag step-9.4`

- [x] **Step 9.5: Full-System Verification & v2.1.2 Release Tag**
  * **Action:**
    1. `pytest backend/tests/ -v` — all tests pass.
    2. `npx tsc --noEmit` — 0 errors.
    3. `ruff check backend/` — all checks pass.
    4. `python -m compileall backend/app` — OK.
    5. PowerShell AST check on all `scripts/*.ps1`.
    6. `git status` — working tree 100% clean.
    7. Push all branches and tags to `ssd-backup`.
  * **Verification Gate:** Zero errors across all test suites and static analyzers.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.1.2 — physical wifi/lan enforcement and non-blocking async mdns"` + `git tag v2.1.2`

---

## PHASE 10: Expo Metro Interactive Window, Argument Conflict Resolution & Process Probe (v2.1.3)

- [x] **Step 10.1: Resolve Expo CLI Mutually Exclusive Argument Conflict in `start-vault.ps1`**
  * **Files:** `scripts/start-vault.ps1`
  * **Action:**
    1. Remove the conflicting `--offline` flag from `expo start` arguments, leaving `--port $ExpoPort` (which defaults to LAN hosting).
    2. Launch via `cmd.exe /k "title Memoir Mobile - Expo Metro Bundler && \"$npxExe\" expo start --port $ExpoPort"` so a dedicated interactive console window opens on the desktop displaying the ASCII QR code and hotkeys (`a`, `r`, `j`).
  * **Verification Gate:** PowerShell AST check; test execution confirms Expo boots without `CommandError`.
  * **Git Checkpoint:** `git commit -m "fix(step-10.1): resolve expo cli argument conflict and open interactive metro window"` + `git tag step-10.1`

- [x] **Step 10.2: Metro Port Binding Health Verification in `start-vault.ps1`**
  * **Files:** `scripts/start-vault.ps1`
  * **Action:** Add a health verification loop polling `Get-NetTCPConnection` on port `8082` for up to 10 seconds to confirm Metro is actively listening before announcing the server is ready.
  * **Verification Gate:** PowerShell AST check; dry-run validation.
  * **Git Checkpoint:** `git commit -m "feat(step-10.2): add metro port binding health verification to start-vault.ps1"` + `git tag step-10.2`

- [x] **Step 10.3: Graceful Process Liveness Probe in `stop-vault.ps1`**
  * **Files:** `scripts/stop-vault.ps1`
  * **Action:** Inspect `Get-Process` before executing `taskkill` or `Stop-Process` to avoid noisy `process not found` warnings if a process already terminated.
  * **Verification Gate:** PowerShell AST check; test shutdown with pre-terminated PID.
  * **Git Checkpoint:** `git commit -m "fix(step-10.3): add process liveness probe in stop-vault.ps1"` + `git tag step-10.3`

- [x] **Step 10.4: Full-System Verification & v2.1.3 Release Tag**
  * **Action:**
    1. `pytest backend/tests/ -v` — all 15 tests pass.
    2. `npx tsc --noEmit` — 0 errors.
    3. `ruff check backend/` — all checks pass.
    4. `python -m compileall backend/app` — OK.
    5. PowerShell AST check on all `scripts/*.ps1`.
    6. `git status` — working tree 100% clean.
    7. Push all branches and tags to `ssd-backup`.
  * **Verification Gate:** Zero errors across all test suites and static analyzers.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.1.3 — interactive expo metro window and resilient process probes"` + `git tag v2.1.3`

---

## PHASE 11: Inbound Wi-Fi Firewall Rules & Mobile Connectivity (v2.1.4)

- [x] **Step 11.1: Add Inbound LAN Firewall Allow Rule in `scripts/start-vault.ps1`**
  * **Files:** `scripts/start-vault.ps1`
  * **Action:**
    1. Create `Allow-MemoirVaultInboundLAN` rule for `-Direction Inbound -Protocol TCP -LocalPort $Port, $ExpoPort -Action Allow -Profile Any`.
    2. Add clear terminal instructions advising users to scan the QR code via Expo Go rather than pressing the `a` key (which triggers `adb`).
  * **Verification Gate:** PowerShell AST check; `start-vault.ps1 -DryRun` confirms inbound rule.
  * **Git Checkpoint:** `git commit -m "feat(step-11.1): add inbound lan firewall allow rule in start-vault.ps1"` + `git tag step-11.1`

- [x] **Step 11.2: Add Inbound Firewall Rule Cleanup in `scripts/stop-vault.ps1`**
  * **Files:** `scripts/stop-vault.ps1`
  * **Action:** Cleanly remove `Allow-MemoirVaultInboundLAN` during shutdown.
  * **Verification Gate:** PowerShell AST check; `stop-vault.ps1 -DryRun` confirms cleanup.
  * **Git Checkpoint:** `git commit -m "feat(step-11.2): add inbound firewall rule cleanup in stop-vault.ps1"` + `git tag step-11.2`

- [x] **Step 11.3: Full-System Verification & v2.1.4 Release Tag**
  * **Action:**
    1. `pytest backend/tests/ -v` — all 15 tests pass.
    2. `npx tsc --noEmit` — 0 errors.
    3. `ruff check backend/` — all checks pass.
    4. `python -m compileall backend/app` — OK.
    5. PowerShell AST check on all `scripts/*.ps1`.
    6. `git status` — working tree 100% clean.
    7. Push all branches and tags to `ssd-backup`.
  * **Verification Gate:** Zero errors across all test suites and static analyzers.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.1.4 — inbound lan firewall allow rules and mobile connectivity"` + `git tag v2.1.4`

---

## PHASE 12: Full Gallery Permissions & Screen-Sleep Background Synchronization (v2.1.5)

- [x] **Step 12.1: Fix Media Permissions & AndroidManifest Plugin Configuration in `mobile/app.json`**
  * **Files:** `mobile/app.json`
  * **Action:**
    1. Scope `expo-media-library` plugin to `"granularPermissions": ["photo", "video"]`, `"isAccessMediaLocationEnabled": true`, and `"preventAutomaticLimitedAccessAlert": true`.
    2. Add background and storage permissions: `READ_MEDIA_VISUAL_USER_SELECTED`, `ACCESS_MEDIA_LOCATION`, `WAKE_LOCK`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_DATA_SYNC`, `POST_NOTIFICATIONS`, `RECEIVE_BOOT_COMPLETED`, and `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`.
  * **Verification Gate:** Validate JSON syntax and inspect plugin schema.
  * **Git Checkpoint:** `git commit -m "feat(step-12.1): configure full gallery and background sync permissions in app.json"` + `git tag step-12.1`

- [x] **Step 12.2: Harden Media Scanner & Permission Request Logic in `mobile/src/services/scanner.ts`**
  * **Files:** `mobile/src/services/scanner.ts`
  * **Action:**
    1. Update `requestMediaPermissions()` to call `MediaLibrary.getPermissionsAsync(false, ['photo', 'video'])` and `MediaLibrary.requestPermissionsAsync(false, ['photo', 'video'])`, omitting `audio` to prevent Android 13+ rejection.
    2. Distinguish `accessPrivileges` (`'all'`, `'limited'`, `'none'`) and export `promptFullGalleryAccess()`.
    3. Ensure existing caller functions adapt cleanly without regressions.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-12.2): scope scanner permissions to photo/video and add full-access helper"` + `git tag step-12.2`

- [x] **Step 12.3: Implement Background Sync Service & Battery Optimization Helper in `mobile/src/services/background_sync.ts`**
  * **Files:** `mobile/src/services/background_sync.ts`
  * **Action:**
    1. Create background sync runner handling periodic sync triggers when screen is off / locked.
    2. Add battery optimization helper using `expo-intent-launcher` to launch `Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS` / `ACTION_APPLICATION_DETAILS_SETTINGS`.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-12.3): implement background sync service and battery exemption helper"` + `git tag step-12.3`

- [x] **Step 12.4: Integrate Full-Access Banner & Background Sync Controls in UI**
  * **Files:** `mobile/src/screens/TimelineScreen.tsx`, `mobile/src/screens/SyncConsoleScreen.tsx`
  * **Action:**
    1. In `TimelineScreen.tsx`, add a banner when `isLimited` is true offering 1-tap full access resolution.
    2. In `SyncConsoleScreen.tsx`, add background sync and battery sleep protection controls.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-12.4): add full-access banner and background sync controls to UI"` + `git tag step-12.4`

- [x] **Step 12.5: Full-System Verification & v2.1.5 Release Tag**
  * **Action:**
    1. `pytest backend/tests/ -v` — all tests pass.
    2. `npx tsc --noEmit` — 0 errors.
    3. `ruff check backend/` — all checks pass.
    4. `python -m compileall backend/app` — OK.
    5. PowerShell AST check on all `scripts/*.ps1`.
    6. `git status` — working tree 100% clean.
    7. Push all branches and tags to `ssd-backup`.
  * **Verification Gate:** Zero errors across all test suites and static analyzers.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.1.5 — full gallery permissions and screen-sleep background sync"` + `git tag v2.1.5`

---

## PHASE 13: Resilient Auth Session Persistence & Sandboxed Media Permission Shield (v2.1.6)

- [x] **Step 13.1: Shield `scanner.ts` with Resilient Sandbox Fallback & Native Exception Trap**
  * **Files:** `mobile/src/services/scanner.ts`
  * **Action:**
    1. Wrap `getMediaPermissions()` and `requestMediaPermissions()` in `try/catch` shields trapping native Android `PermissionsException`.
    2. Implement silent direct MediaStore probe query (`MediaLibrary.getAssetsAsync({ first: 1 })`) as fallback so scanning succeeds even if host runner lacks declared granular permissions.
    3. Make `scanAndSyncAlbumRules()` and `runIncrementalMediaScan()` resilient to sandbox permission restrictions.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-13.1): trap native permission exceptions with sandbox fallback in scanner.ts"` + `git tag step-13.1`

- [x] **Step 13.2: Reorder & Isolate `initializeApp()` in `mobile/App.tsx` for Guaranteed Auth Persistence**
  * **Files:** `mobile/App.tsx`
  * **Action:**
    1. Read `savedToken` and `savedServer` from `SecureStore` immediately after establishing `deviceId`, before any network or permission operations.
    2. Wrap each startup phase (Auth restore, SQLite ledger, LAN discovery, and media scan) in isolated `try/catch` blocks so a permission or network warning never blocks login restoration.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-13.2): prioritize and isolate securestore auth restore in App.tsx"` + `git tag step-13.2`

- [x] **Step 13.3: Graceful UI Error Handling in `TimelineScreen.tsx`**
  * **Files:** `mobile/src/screens/TimelineScreen.tsx`
  * **Action:**
    1. Catch scan errors in `handleRefresh()` gracefully without popping alarming unhandled exception alerts.
    2. Provide non-intrusive status guidance if Android restricts media access.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-13.3): soften scan error handling and add graceful UI guidance in TimelineScreen.tsx"` + `git tag step-13.3`

- [x] **Step 13.4: Full-System Verification & v2.1.6 Release Tag**
  * **Action:**
    1. `pytest backend/tests/ -v` — all 15 tests pass.
    2. `npx tsc --noEmit` — 0 errors.
    3. `ruff check backend/` — all checks pass.
    4. `python -m compileall backend/app` — OK.
    5. PowerShell AST check on all `scripts/*.ps1`.
    6. `git status` — working tree 100% clean.
    7. Push all branches and tags to `ssd-backup`.
  * **Verification Gate:** Zero errors across all test suites and static analyzers.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.1.6 — resilient auth session persistence and sandboxed media permission shield"` + `git tag v2.1.6`

---

## PHASE 14: Android Status Bar Safe-Insets, UI Responsiveness & Gallery Photo Picker (v2.1.7)

- [x] **Step 14.1: Fix Android Status Bar Collision Across All Mobile Screens**
  * **Files:** `mobile/App.tsx`, `mobile/src/screens/TimelineScreen.tsx`, `mobile/src/screens/SyncConsoleScreen.tsx`, `mobile/src/screens/LoginScreen.tsx`, `mobile/src/screens/AlbumsRuleScreen.tsx`
  * **Action:** Apply `Platform.OS === 'android' ? (StatusBar.currentHeight || 28) : 0` to root containers, eliminating status bar overlapping on Android.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-14.1): fix android status bar collision across mobile screens"` + `git tag step-14.1`

- [x] **Step 14.2: Install `expo-image-picker` & Implement Gallery Import Service**
  * **Files:** `mobile/package.json`, `mobile/src/services/image_picker_service.ts`
  * **Action:** Add `expo-image-picker` and implement `pickAndImportPhotosFromGallery()` to ingest photos and videos into `local_asset_ledger` via Android System Photo Picker.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-14.2): implement photo picker gallery ingestion service"` + `git tag step-14.2`

- [x] **Step 14.3: Enhance `TimelineScreen.tsx` with Visual Spinners & Dual Ingestion Actions**
  * **Files:** `mobile/src/screens/TimelineScreen.tsx`
  * **Action:** Add loading spinner to scan button and provide dual ingestion options ("Pick Photos from Gallery" and "Scan Device Photos").
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-14.3): add loading state and photo picker action to TimelineScreen"` + `git tag step-14.3`

- [x] **Step 14.4: Full-System Verification & v2.1.7 Release Tag**
  * **Action:**
    1. `pytest backend/tests/ -v` — all 15 tests pass.
    2. `npx tsc --noEmit` — 0 errors.
    3. `ruff check backend/` — all checks pass.
    4. `python -m compileall backend/app` — OK.
    5. PowerShell AST check on all `scripts/*.ps1`.
    6. `git status` — working tree 100% clean.
    7. Push all branches and tags to `ssd-backup`.
  * **Verification Gate:** Zero errors across all test suites and static analyzers.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.1.7 — status bar safe-insets and system photo picker integration"` + `git tag v2.1.7`

---

## PHASE 15: Shared Album Trash (30-Day Auto-Purge) & Album-Only SSD Transfer (v2.1.8)

- [x] **Step 15.1: Backend Schema Migration V3 (Add `trash_expires_at`)**
  * **Files:** `backend/app/database.py`
  * **Action:** Add `MIGRATION_V3_SQL` adding `trash_expires_at TEXT` to `media_assets`, index `idx_media_trash_expires`, bump `TARGET_SCHEMA_VERSION = 3`, and implement migration block.
  * **Verification Gate:** `python -m py_compile backend/app/database.py` and `pytest backend/tests/ -v`.
  * **Git Checkpoint:** `git commit -m "feat(step-15.1): schema migration v3 — add trash_expires_at to media_assets"` + `git tag step-15.1`

- [x] **Step 15.2: Backend 30-Day Trash Auto-Purge Background Task**
  * **Files:** `backend/app/main.py`
  * **Action:** Implement `_daily_trash_purge_loop()` in `main.py` sleeping 24h, permanently removing expired trashed media files from SSD and deleting SQLite records, started in `lifespan()`.
  * **Verification Gate:** `python -m py_compile backend/app/main.py` and `pytest backend/tests/ -v`.
  * **Git Checkpoint:** `git commit -m "feat(step-15.2): add 30-day trash auto-purge background task in main.py"` + `git tag step-15.2`

- [x] **Step 15.3: Backend Shared Album Trash Endpoint & Media Restore Route**
  * **Files:** `backend/app/schemas.py`, `backend/app/routers/shared_album.py`, `backend/app/routers/media.py`
  * **Action:** Add `DELETE /api/v1/shared-album/{shared_item_id}/trash` allowing any viewer to move shared media to `.trash/` with 30-day expiry, and `POST /api/v1/media/{asset_id}/restore` to restore items. Add tests in `backend/tests/test_shared_album.py`.
  * **Verification Gate:** `pytest backend/tests/ -v` passes with all tests including new trash & restore tests.
  * **Git Checkpoint:** `git commit -m "feat(step-15.3): add shared album trash endpoint and media restore route"` + `git tag step-15.3`

- [x] **Step 15.4: Mobile Shared Album Trash API Service Call**
  * **Files:** `mobile/src/services/shared_album_api.ts`, `mobile/src/types/contracts.ts`
  * **Action:** Add `trashSharedItem()` function calling `DELETE /api/v1/shared-album/{id}/trash` with proper auth headers and contracts.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-15.4): add trashSharedItem API call in shared_album_api.ts"` + `git tag step-15.4`

- [x] **Step 15.5: Mobile SharedAlbumScreen Long-Press Trash UI**
  * **Files:** `mobile/src/screens/SharedAlbumScreen.tsx`
  * **Action:** Extend long-press menu on shared photo tiles so any viewer can move shared photos to trash with 30-day notice, while preserving owner-unshare.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-15.5): add trash option to shared album long-press for all viewers"` + `git tag step-15.5`

- [x] **Step 15.6: Mobile Scanner Defaults New Assets to `EXCLUDED_LOCAL`**
  * **Files:** `mobile/src/services/scanner.ts`
  * **Action:** Change scanner logic so new assets default to `EXCLUDED_LOCAL` instead of automatically queuing `PENDING_SYNC`.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-15.6): scanner defaults new assets to EXCLUDED_LOCAL (album-only transfer)"` + `git tag step-15.6`

- [x] **Step 15.7: Mobile Client DB Migration & Album Transfer Ledger Queries**
  * **Files:** `mobile/src/db/client_db.ts`, `mobile/src/db/ledger_queries.ts`, `mobile/src/types/contracts.ts`
  * **Action:** Add `transfer_queued` to `album_sync_rules` in client SQLite schema; implement `markAlbumAssetsForTransfer()` and `setAlbumTransferQueued()`.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-15.7): add transfer_queued column and markAlbumAssetsForTransfer query"` + `git tag step-15.7`

- [x] **Step 15.8: Mobile AlbumsRuleScreen Redesign — Transfer to SSD Action**
  * **Files:** `mobile/src/screens/AlbumsRuleScreen.tsx`
  * **Action:** Redesign album rows to replace auto-sync switches with explicit "Transfer to SSD" buttons and "Queued ✓" badges.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-15.8): redesign AlbumsRuleScreen with explicit Transfer to SSD button"` + `git tag step-15.8`

- [x] **Step 15.9: Full-System Verification & v2.1.8 Release Tag**
  * **Action:** Full test suite execution (`pytest`, `npx tsc --noEmit`, `ruff check`, `compileall`, PowerShell AST check), clean working tree, tag `v2.1.8`, push to `ssd-backup`.
  * **Verification Gate:** Zero errors across all test suites and static analyzers.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.1.8 — shared album trash with 30-day purge and album-only SSD transfer"` + `git tag v2.1.8`

---

## PHASE 16: Resilient Mobile-to-SSD Transfer Pipeline (v2.1.9)

- [x] **Step 16.1: Implement Universal File Staging & SHA-256 Hashing in `sync_engine.ts`**
  * **Files:** `mobile/src/services/sync_engine.ts`, `mobile/src/services/image_picker_service.ts`
  * **Action:** Implement `ensureLocalFileUri()` and robust `computeAssetSha256()` with `expo-file-system/legacy` supporting both `content://` and `file://` schemes. Prevent silent candidate drop in `runFullSync()`.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-16.1): implement universal file staging and robust sha256 calculation in sync_engine.ts"` + `git tag step-16.1`

- [x] **Step 16.2: Implement Native Chunk Upload via `FileSystem.uploadAsync` in `sync_engine.ts`**
  * **Files:** `mobile/src/services/sync_engine.ts`
  * **Action:** Replace `fetch(ArrayBuffer)` with native `FileSystem.uploadAsync` using `uploadType: BINARY_CONTENT` and `httpMethod: 'PUT'`. Add detailed console logging.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-16.2): implement native chunk upload via FileSystem.uploadAsync in sync_engine.ts"` + `git tag step-16.2`

- [x] **Step 16.3: Immediate Transfer Action in `AlbumsRuleScreen.tsx`**
  * **Files:** `mobile/src/screens/AlbumsRuleScreen.tsx`, `mobile/App.tsx`
  * **Action:** Pass vault connection props (`serverBaseUrl`, `token`, `deviceId`) to `AlbumsRuleScreen` and trigger vault upload immediately when user taps "Transfer to SSD".
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-16.3): trigger immediate vault transfer on Transfer to SSD button in AlbumsRuleScreen.tsx"` + `git tag step-16.3`

- [x] **Step 16.4: Immediate Transfer Trigger on "+ Add" & Sync Button in `TimelineScreen.tsx`**
  * **Files:** `mobile/src/screens/TimelineScreen.tsx`
  * **Action:** Prompt immediate vault transfer after picking photos via gallery picker, and make Timeline header "Sync" button directly start sync.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-16.4): add immediate transfer prompt to picker and direct sync to TimelineScreen header"` + `git tag step-16.4`

- [x] **Step 16.5: Full-System Verification & v2.1.9 Release Tag**
  * **Action:** Full test suite execution (`pytest`, `npx tsc --noEmit`, `ruff check`, `compileall`, PowerShell AST check), clean working tree, tag `v2.1.9`, push to `ssd-backup`.
  * **Verification Gate:** Zero errors across all test suites and static analyzers.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.1.9 — resilient mobile-to-ssd media transfer pipeline"` + `git tag v2.1.9`

---

## PHASE 17: User Management Suite, Pytest Isolation Shield, Total Clean Slate & Operational Documentation (v2.2.0)

- [x] **Step 17.1: Pytest Test Isolation Fixture (`backend/tests/conftest.py`)**
  * **Files:** `backend/tests/conftest.py`
  * **Action:** Create autouse fixture redirecting `MEMOIR_SSD_ROOT` to temporary directory so pytest never pollutes live SSD.
  * **Verification Gate:** `pytest backend/tests/ -v` passes with 16 tests and leaves live SSD pristine.
  * **Git Checkpoint:** `git commit -m "test(step-17.1): isolate pytest test runner to ephemeral mock SSD in conftest.py"`

- [x] **Step 17.2: Auto-Create Storage Directory in `backend/app/auth.py`**
  * **Files:** `backend/app/auth.py`
  * **Action:** Ensure `seed_user` guarantees directory creation for any provisioned user.
  * **Verification Gate:** `python -m py_compile backend/app/auth.py` and `pytest backend/tests/test_auth.py -v`.
  * **Git Checkpoint:** `git commit -m "fix(step-17.2): auto-create physical storage folder in seed_user"`

- [x] **Step 17.3: User Management Backend Service & PowerShell Utility**
  * **Files:** `backend/app/user_manager.py`, `scripts/manage-users.ps1`
  * **Action:** Implement `user_manager.py` backend service and `manage-users.ps1` providing List, Add, Remove, and SetPassword operations with interactive menu.
  * **Verification Gate:** PowerShell AST check and functional CLI test.
  * **Git Checkpoint:** `git commit -m "feat(step-17.3a): add python backend user_manager service"` and `git commit -m "feat(step-17.3b): add manage-users.ps1 utility for CLI and interactive family account administration"`

- [x] **Step 17.4: Comprehensive Documentation Updates (`README.md`)**
  * **Files:** `README.md`
  * **Action:** Document user management commands, Argon2id password security, and operational workflows in `README.md`.
  * **Verification Gate:** Markdown formatting check.
  * **Git Checkpoint:** `git commit -m "docs(step-17.4): add user management CLI documentation and argon2id security guide to README.md"`

- [x] **Step 17.5: Execute Total Clean Slate on SSD Storage & Database & v2.2.0 Release Tag**
  * **Files:** `backend/tests/conftest.py`, `backend/app/auth.py`, `backend/app/user_manager.py`, `scripts/manage-users.ps1`, `README.md`
  * **Action:** Wipe all test and real users from `memoir.db` and `storage/`, empty chunks/staging/trash, full verification suite.
  * **Verification Gate:** Storage empty, database clean, all 16 tests passing.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.2.0 — user management suite, pytest isolation, and storage clean slate"` + `git tag v2.2.0`

---

## PHASE 18: Swipeable Full-Screen Media Viewer, Downward-Arrow Download & Select All Multi-Select Suite (v2.3.0)

- [x] **Step 18.1: Universal Gallery Downloader Service (`mobile/src/services/media_downloader.ts`)**
  * **Files:** `mobile/src/services/media_downloader.ts`
  * **Action:**
    1. Implement `downloadSingleAssetToGallery()` using `expo-file-system/legacy` and `expo-media-library/legacy`.
    2. Implement `downloadBatchAssetsToGallery()` with live sequential progress callbacks (`(completed, total, currentName) => void`).
    3. Traps permission warnings and handles both SSD URLs and local file caches safely.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-18.1): create universal media_downloader service for mobile"` + `git tag step-18.1`

- [x] **Step 18.2: 60fps Native-Feel Swipeable Media Viewer Carousel (`mobile/src/screens/MediaViewerModal.tsx`)**
  * **Files:** `mobile/src/screens/MediaViewerModal.tsx`
  * **Action:**
    1. Transform modal into a horizontal paging `FlatList` (`pagingEnabled={true}`) allowing users to swipe left and right between adjacent photos and videos just like in native gallery apps.
    2. Add downward-arrow download button (`⬇️`) in the top navigation bar with download spinner and gallery success alert.
    3. Add dynamic photo index counter pill (e.g. `5 / 42`) and safe dismiss actions.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-18.2): transform MediaViewerModal into 60fps horizontal paging carousel with downward download button"` + `git tag step-18.2`

- [x] **Step 18.3: Select All, Multi-Select & Downward-Arrow Download in Private Folder (`mobile/src/screens/PrivateFolderScreen.tsx`)**
  * **Files:** `mobile/src/screens/PrivateFolderScreen.tsx`
  * **Action:**
    1. Implement multi-select mode with selection checks, long-press activation, and cancel button.
    2. Add `Select All` / `Deselect All` toggle button.
    3. Add downward-arrow batch download (`⬇️ Download`) with progress banner, alongside batch share and batch trash actions.
    4. Connect swipeable viewer to tap events passing active asset index and asset list.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-18.3): add multi-select, select all, batch download and swipeable viewer to PrivateFolderScreen.tsx"` + `git tag step-18.3`

- [x] **Step 18.4: Select All, Multi-Select & Downward-Arrow Download in Shared Album (`mobile/src/screens/SharedAlbumScreen.tsx`)**
  * **Files:** `mobile/src/screens/SharedAlbumScreen.tsx`
  * **Action:**
    1. Implement multi-select mode with checkmark overlays and long-press toggle.
    2. Add `Select All` / `Deselect All` toggle button.
    3. Add downward-arrow batch download (`⬇️ Download`) saving shared family media directly to device gallery.
    4. Add batch trash action and swipeable viewer integration.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-18.4): add multi-select, select all, and batch download to SharedAlbumScreen.tsx"` + `git tag step-18.4`

- [x] **Step 18.5: Select All, Multi-Select & Batch Download in Timeline & App Orchestration (`mobile/src/screens/TimelineScreen.tsx`, `mobile/App.tsx`)**
  * **Files:** `mobile/src/screens/TimelineScreen.tsx`, `mobile/App.tsx`
  * **Action:**
    1. Add `Select All` / `Deselect All` and `⬇️ Download` to Timeline multi-select action bar with live progress banner.
    2. Update `onSelectAsset` signatures across `TimelineScreen`, `SharedAlbumScreen`, and `PrivateFolderScreen` to pass `(asset, index, assetList)`.
    3. Update `mobile/App.tsx` viewer state (`viewerAssets`, `viewerIndex`, `isViewerOpen`) and wire `MediaViewerModal` horizontal swipe navigation.
    4. Add auto-token invalidation in `getMyProfile` error handler to clear orphaned sessions on 401/404.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-18.5a): add select all and batch download to TimelineScreen.tsx"` and `git commit -m "feat(step-18.5b): wire swipeable viewer state and auto-logout in App.tsx"`

- [x] **Step 18.6: Full-System Verification & v2.3.0 Release Tag**
  * **Files:** `mobile/src/services/media_downloader.ts`, `mobile/src/screens/MediaViewerModal.tsx`, `mobile/src/screens/PrivateFolderScreen.tsx`, `mobile/src/screens/SharedAlbumScreen.tsx`, `mobile/src/screens/TimelineScreen.tsx`, `mobile/App.tsx`
  * **Action:** Full test suite execution (`pytest`, `npx tsc --noEmit`, `ruff check`, `compileall`, PowerShell AST check), clean working tree, tag `v2.3.0`, push to `ssd-backup`.
  * **Verification Gate:** Zero errors across all test suites and static analyzers.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.3.0 — swipeable gallery pager, downward-arrow download, and select all suite"` + `git tag v2.3.0`

---

## PHASE 19: iOS UI Polish, Private Vault Invariant, Overflow Action Sheet & First-Class Account / Sign-Out Suite (v2.4.0)

- [x] **Step 19.1: Private Vault Ledger Invariant Query (`mobile/src/db/ledger_queries.ts`)**
  * **Files:** `mobile/src/db/ledger_queries.ts`
  * **Action:** Implement `getPrivateVaultAssets()` strictly filtering for `sync_state IN ('SYNCED_BOTH', 'ARCHIVED_SERVER_ONLY')` and `server_asset_id IS NOT NULL`.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-19.1): add getPrivateVaultAssets query for verified ssd media"`

- [x] **Step 19.2: PrivateFolderScreen Overhaul (`mobile/src/screens/PrivateFolderScreen.tsx`)**
  * **Files:** `mobile/src/screens/PrivateFolderScreen.tsx`
  * **Action:**
    1. Load only verified vault assets via `getPrivateVaultAssets()`, eliminating false-positive display of un-synced device photos.
    2. Simplify multi-select bar to `[✕]`, `[Select All]`, `[⬇️ Download]`, and `[•••]` (More).
    3. Add overflow action sheet modal with `👥 Share with Family`, `🗑️ Move to SSD Trash`, and `✕ Cancel`.
    4. Provide actionable empty state directing users to selective album transfer if 0 items are on SSD.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-19.2): enforce vault invariant and add overflow menu in PrivateFolderScreen.tsx"`

- [x] **Step 19.3: SharedAlbumScreen & TimelineScreen Overflow Menu**
  * **Files:** `mobile/src/screens/TimelineScreen.tsx`, `mobile/src/screens/SharedAlbumScreen.tsx`
  * **Action:**
    1. Add `•••` overflow menu in `TimelineScreen.tsx` housing `+ Include in Backup` and `- Exclude from Backup`.
    2. Add `•••` overflow menu in `SharedAlbumScreen.tsx` housing `🗑️ Move to SSD Trash`.
    3. Guarantees zero horizontal bar overflow across all mobile screen sizes.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-19.3a): add overflow menu to TimelineScreen.tsx multi-select bar"` and `git commit -m "feat(step-19.3b): add overflow menu to SharedAlbumScreen.tsx multi-select bar"`

- [x] **Step 19.4: First-Class Account Tab & Redundant Sync Cleanup**
  * **Files:** `mobile/src/screens/ProfileScreen.tsx`, `mobile/App.tsx`
  * **Action:**
    1. Replace legacy `Sync` tab in bottom navigation with first-class `Account` (👤) tab.
    2. Upgrade bottom bar to clean 5-tab layout (`Photos`, `Shared`, `Private`, `Albums`, `Account`).
    3. Support full-tab rendering in `ProfileScreen.tsx` with user details, SSD folder path, sub-settings navigation, and a prominent red `Sign Out of Memoir Vault` button with confirmation dialog.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-19.4a): add sub-settings navigation and primary-tab mode to ProfileScreen.tsx"` and `git commit -m "feat(step-19.4b): upgrade bottom navigation to 5-tab bar with dedicated Account tab"`

- [x] **Step 19.5: Header Clipping Fixes & Navigation Polish**
  * **Files:** `mobile/src/screens/AlbumsRuleScreen.tsx`
  * **Action:** Remove redundant `← Back` button when loaded from the bottom tab bar and use responsive flex layout so `🔄 Rescan` never truncates.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-19.5): fix header clipping and add styled rescan button in AlbumsRuleScreen.tsx"`

- [x] **Step 19.6: Full-System Verification & v2.4.0 Release Tag**
  * **Files:** `mobile/src/db/ledger_queries.ts`, `mobile/src/screens/PrivateFolderScreen.tsx`, `mobile/src/screens/TimelineScreen.tsx`, `mobile/src/screens/SharedAlbumScreen.tsx`, `mobile/src/screens/ProfileScreen.tsx`, `mobile/src/screens/AlbumsRuleScreen.tsx`, `mobile/App.tsx`
  * **Action:** Full test suite execution (`pytest`, `npx tsc --noEmit`, `ruff check`, `compileall`, PowerShell AST check), clean working tree, tag `v2.4.0`, push to `ssd-backup`.
  * **Verification Gate:** Zero errors across all test suites and static analyzers.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.4.0 — ios ui polish, private vault invariant, overflow action sheet, and account suite"` + `git tag v2.4.0`

---

## PHASE 20: iOS 18 Gallery UI Aesthetic, Extension-Safe Downloader, Individual Photo Transfer, Unsharing & SSD Trash Suite (v2.5.0)

- [x] **Step 20.1: Downloader File Extension Resolution & Filename Sanitization**
  * **Files:** `mobile/src/services/media_downloader.ts`, `mobile/src/screens/SharedAlbumScreen.tsx`
  * **Action:**
    1. Resolve file extensions explicitly (`.jpg` / `.mp4`) before passing to `MediaLibrary.saveToLibraryAsync()`, eliminating crashes on iOS/Android.
    2. Give synthetic shared album rows valid media filenames with extensions.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "fix(step-20.1): enforce extension resolution and filename sanitization in media_downloader.ts"` and `git commit -m "fix(step-20.1b): assign explicit image extensions to shared album items"`

- [x] **Step 20.2: Vault Statistics SSD Scoping Fix**
  * **Files:** `mobile/src/db/ledger_queries.ts`
  * **Action:** Update `getUserMediaStats()` so photo/video/size metrics strictly count verified media on SSD (`sync_state IN ('SYNCED_BOTH', 'ARCHIVED_SERVER_ONLY') AND server_asset_id IS NOT NULL`).
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "fix(step-20.2): scope vault statistics strictly to verified ssd media"`

- [x] **Step 20.3: Direct Individual Photo Transfer to SSD in Timeline**
  * **Files:** `mobile/src/screens/TimelineScreen.tsx`
  * **Action:**
    1. Implement `handleTransferSelectedPhotos()` in `TimelineScreen.tsx`.
    2. Add direct `[⬆️ Transfer]` action button in multi-select bar and in `•••` overflow menu.
    3. Allows transferring individual selected photos without requiring full album transfer.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-20.3): add direct individual photo transfer to ssd in TimelineScreen.tsx"`

- [x] **Step 20.4: Family Shared Album Unsharing & Native Share Suite**
  * **Files:** `mobile/src/screens/SharedAlbumScreen.tsx`, `mobile/app.json`, `mobile/package.json`
  * **Action:**
    1. Add `handleBatchUnshare()` in `SharedAlbumScreen.tsx` with `🚫 Remove from Shared Album` option in overflow menu.
    2. Install `expo-sharing` plugin for native OS sharing.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-20.4): add remove from shared album option in SharedAlbumScreen.tsx"` and `git commit -m "feat(step-20.4b): add expo-sharing plugin config in app.json"`

- [x] **Step 20.5: SSD Recently Deleted (Trash) Backend & Frontend Suite**
  * **Files:** `backend/app/schemas.py`, `backend/app/routers/media.py`, `mobile/src/types/contracts.ts`, `mobile/src/services/shared_album_api.ts`, `mobile/src/screens/TrashScreen.tsx`, `mobile/src/screens/AlbumsRuleScreen.tsx`, `mobile/src/screens/ProfileScreen.tsx`, `mobile/App.tsx`
  * **Action:**
    1. Implement `GET /api/v1/media/trash` and `DELETE /api/v1/media/{asset_id}/permanent` in FastAPI.
    2. Build `TrashScreen.tsx` with 30-day countdown pills, batch restore, and permanent purge.
    3. Wire navigation in `AlbumsRuleScreen.tsx`, `ProfileScreen.tsx`, and `App.tsx`.
  * **Verification Gate:** `pytest backend/tests/ -v` and `npx tsc --noEmit` pass with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-20.5c): create TrashScreen for recently deleted ssd media"` and related atomic commits.

- [x] **Step 20.6: Apple Photos (iOS 18) Gallery Aesthetic & Tile Cleanliness**
  * **Files:** `mobile/src/components/AssetGridTile.tsx`, `mobile/src/screens/MediaViewerModal.tsx`, `mobile/src/screens/TimelineScreen.tsx`, `mobile/src/screens/PrivateFolderScreen.tsx`, `mobile/src/screens/SharedAlbumScreen.tsx`
  * **Action:**
    1. Redesign `MediaViewerModal.tsx` with iOS 18 header (Back, Date/Time pill, `•••`) and 4-action bottom toolbar (Share, Save, Info, Trash).
    2. Remove ugly white `✕` exclusion badge from `AssetGridTile.tsx` for pristine borderless thumbnails.
    3. Apply uniform 1.5px edge-to-edge square grids across Timeline, Private, Shared, and Trash screens.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-20.6a): redesign MediaViewerModal with ios 18 toolbar and native sharing"` and related atomic commits.

- [x] **Step 20.7: Full-System Verification & v2.5.0 Release Tag**
  * **Files:** `mobile/src/services/media_downloader.ts`, `mobile/src/screens/SharedAlbumScreen.tsx`, `mobile/src/db/ledger_queries.ts`, `mobile/src/screens/TimelineScreen.tsx`, `mobile/app.json`, `mobile/package.json`, `backend/app/schemas.py`, `backend/app/routers/media.py`, `mobile/src/types/contracts.ts`, `mobile/src/screens/TrashScreen.tsx`, `mobile/src/screens/AlbumsRuleScreen.tsx`, `mobile/src/screens/ProfileScreen.tsx`, `mobile/App.tsx`, `mobile/src/components/AssetGridTile.tsx`, `mobile/src/screens/MediaViewerModal.tsx`, `mobile/src/screens/PrivateFolderScreen.tsx`
  * **Action:** Full test suite execution (`pytest`, `npx tsc --noEmit`, `ruff check`, `compileall`, PowerShell AST check), clean working tree, tag `v2.5.0`, push to `ssd-backup`.
  * **Verification Gate:** Zero errors across all test suites and static analyzers.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.5.0 — ios 18 gallery aesthetic, downloader extension fix, photo transfer, and trash suite"` + `git tag v2.5.0`

---

## PHASE 21: iOS 18 Multi-Select Floating Action Toolbar & Live-Reload Architecture (v2.5.1)

> Resolves mobile UI layout constraints on narrower and standard mobile screens (preventing top-bar button crowding and text truncations like "1 sel..."), establishes a native iOS 18-style bottom floating action toolbar, and configures Uvicorn live-reload with graceful process self-termination to ensure backend API route updates hot-reload instantly.

---

- [x] **Step 21.1: Multi-Select Text Cramp Fix & Floating Bottom Action Bar in `TimelineScreen.tsx`**
  * **Files:** `mobile/src/screens/TimelineScreen.tsx`
  * **Action:**
    1. Separated the multi-select interface into a dedicated top status bar and a floating bottom action toolbar.
    2. Top bar now strictly displays Cancel (`✕`), bold `N photo(s) selected` counter with `flex: 1` and `numberOfLines={1}`, and the `Select All` / `Deselect All` pill button.
    3. Created a bottom floating action bar with three primary actions: `[⬆️ Transfer to SSD]`, `[⬇️ Save to Device]`, and `[••• More]`.
    4. Moved secondary actions (`+ Include in Backup`, `- Exclude from Backup`) into the bottom action sheet modal triggered by `••• More`.
    5. Completely eliminates text truncation and horizontal button overflow across all phone screen sizes (iOS and Android).
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "fix(step-20.8a): resolve multi-select text cramp with separate top bar and bottom action bar in TimelineScreen.tsx"` (commit `1c9dddb`)

- [x] **Step 21.2: iOS 18 Multi-Select Bottom Action Bar in `PrivateFolderScreen.tsx`**
  * **Files:** `mobile/src/screens/PrivateFolderScreen.tsx`
  * **Action:**
    1. Refactored multi-select toolbar to use the clean top status bar (Cancel `✕`, `N photo(s) selected`, `Select All`) and the bottom action bar.
    2. Primary bottom action buttons: `[⬇️ Save to Device]`, `[👥 Share with Family]`, and `[••• More]`.
    3. Moved destructive actions (`🗑️ Move to SSD Trash`) into the `••• More` modal sheet with safety warnings.
    4. Added `isSharing` asynchronous state spinner and `buttonDisabled` styling to prevent duplicate concurrent share requests.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "fix(step-20.8b): apply ios 18 multi-select bottom action bar in PrivateFolderScreen.tsx"` (commit `2540539`)

- [x] **Step 21.3: iOS 18 Multi-Select Bottom Action Bar in `SharedAlbumScreen.tsx`**
  * **Files:** `mobile/src/screens/SharedAlbumScreen.tsx`
  * **Action:**
    1. Applied the same iOS 18 dual-bar multi-select architecture to the Shared Family Album.
    2. Top bar strictly displays Cancel (`✕`), `N item(s) selected`, and `Select All`.
    3. Bottom floating bar provides direct access to `[⬇️ Save to Device]`, `[🚫 Remove Shared]`, and `[••• More]`.
    4. Secondary/destructive actions (`🗑️ Move to SSD Trash`) are housed in the `••• More` overflow modal.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "fix(step-20.8c): apply ios 18 multi-select bottom action bar in SharedAlbumScreen.tsx"` (commit `f5004a2`)

- [x] **Step 21.4: Uvicorn Live-Reload & Graceful Self-Termination Shutdown**
  * **Files:** `scripts/start-vault.ps1`, `backend/app/routers/system.py`
  * **Action:**
    1. In `scripts/start-vault.ps1`, added `"--reload"` to the `uvicorn` launch arguments. Any future backend Python code changes (such as new routes or schema additions) now automatically hot-reload in real-time without requiring a manual server restart or process kill.
    2. In `backend/app/routers/system.py`, implemented self-terminating process exit (`os._exit(0)`) scheduled 1.0 second after receiving `POST /api/v1/system/shutdown`. This enables the backend to cleanly terminate itself even when run from non-elevated user contexts where `taskkill /F /PID` would otherwise hit Windows `Access is denied`.
  * **Verification Gate:** PowerShell AST check on `scripts/start-vault.ps1`; `python -m py_compile backend/app/routers/system.py`; `ruff check backend/` (all passed).
  * **Git Checkpoint:** `git commit -m "fix(step-20.8d): enable uvicorn --reload in start-vault.ps1 and auto-exit on shutdown in system.py"` (commit `f571a80`)

- [x] **Step 21.5: Comprehensive Project Review, Full-System Verification & v2.5.1 Release Tag**
  * **Files:** `TASK_CHECKLIST.md`
  * **Action:**
    1. Exhaustively reviewed all 22 Phases (Phases 0 through 21) across the entire project history.
    2. Added explicit `Files:` inventories and exact file-by-file changes to early phases (Phases 0 to 4) to ensure uniform, rigorous documentation across every single step.
    3. Executed full static and dynamic verification: TypeScript compile check (`npx tsc --noEmit`), backend test suite (`pytest backend/tests/ -v`), Python AST and linting (`ruff check backend/`), and PowerShell AST verification across all administrative scripts.
    4. Created Git tag `v2.5.1` and pushed all commits and tags to both local repository and `ssd-backup`.
  * **Verification Gate:** Zero errors across all test suites, static analyzers, and AST parsers.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.5.1 — ios 18 floating action bar, live-reload uvicorn, and full task checklist audit"` + `git tag v2.5.1`

---

## PHASE 22: Native Drag-to-Select Photo Interaction Suite (v2.6.0)

> Implements Apple Photos / Google Photos-style pan-gesture drag selection across Memoir's photo galleries. Supports entering selection mode via long-press and dragging across neighboring photos, tapping the top "Select" button to drag-select in batch, multi-touch finger stacking, and edge auto-scrolling.

---

- [x] **Step 22.1: Create Core DragSelectGrid Component (`mobile/src/components/DragSelectGrid.tsx`)**
  * **Files:** `mobile/src/components/DragSelectGrid.tsx`
  * **Action:**
    1. Built high-performance, pure React Native `PanResponder` drag-selection grid controller with zero external native dependencies.
    2. Implemented `computeTimelineBounds()` and `computeUniformGridBounds()` precomputing deterministic 2D layout boxes (`ItemBounds[]`).
    3. Added $O(K)$ boundary collision detection (`findAssetAt()`) matching touch coordinates to assets.
    4. Implemented dual gesture interaction: long-press dragging and tap-and-drag batch selection.
    5. Implemented multi-touch finger stacking (`touches.length > 1`) and smooth edge auto-scrolling when dragging near top/bottom boundaries.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-22.1): create DragSelectGrid component with pan-gesture multi-select and edge auto-scrolling"` + `git tag step-22.1`

- [x] **Step 22.2: Integrate Drag Selection & Top "Select" Button in `TimelineScreen.tsx`**
  * **Files:** `mobile/src/screens/TimelineScreen.tsx`
  * **Action:**
    1. Added visible iOS-style `[Select]` pill button in top navigation bar during normal mode.
    2. Added `isExplicitSelectionMode` state to support entering selection mode with 0 items selected (`Select Items`).
    3. Wrapped `FlashList` with `DragSelectGrid` feeding timeline section layout bounds.
    4. Wired tile long-press to enter selection mode and immediately drag-select.
    5. Tied selection state to the iOS 18 floating action toolbar (`[⬆️ Transfer to SSD]`, `[⬇️ Save to Device]`, `[••• More]`).
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-22.2): integrate drag-select and top select button in TimelineScreen.tsx"` + `git tag step-22.2`

- [x] **Step 22.3: Integrate Drag Selection & Top "Select" Button in `PrivateFolderScreen.tsx`**
  * **Files:** `mobile/src/screens/PrivateFolderScreen.tsx`
  * **Action:**
    1. Added `[Select]` button in top header during normal mode.
    2. Wrapped personal SSD photo grid with `DragSelectGrid` using uniform 3-column boundary computation.
    3. Enabled drag-to-select, long-press-to-drag, and multi-finger stacking across private vault media.
    4. Synchronized selection with floating bottom toolbar (`[⬇️ Save to Device]`, `[👥 Share with Family]`, `[••• More]`).
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-22.3): integrate drag-select and top select button in PrivateFolderScreen.tsx"` + `git tag step-22.3`

- [x] **Step 22.4: Integrate Drag Selection & Top "Select" Button in `SharedAlbumScreen.tsx`**
  * **Files:** `mobile/src/screens/SharedAlbumScreen.tsx`
  * **Action:**
    1. Added `[Select]` button in top header during normal mode.
    2. Wrapped family shared album grid with `DragSelectGrid`.
    3. Enabled drag-to-select across all contributor photos, multi-touch stacking, and batch save/remove.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-22.4): integrate drag-select and top select button in SharedAlbumScreen.tsx"` + `git tag step-22.4`

- [x] **Step 22.5: Full Verification, Documentation & v2.6.0 Release Checkpoint**
  * **Files:** `TASK_CHECKLIST.md`
  * **Action:** Full test suite execution (`pytest`, `npx tsc --noEmit`, `ruff check`, PowerShell AST check), clean working tree, tag `v2.6.0`, push to `ssd-backup`.
  * **Verification Gate:** Zero errors across all test suites and static analyzers.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.6.0 — native drag-to-select photos suite across timeline, private vault, and shared albums"` + `git tag v2.6.0`

---

## Phase 23: Ghost Vault Photo Cleanup, Local Ledger Trashing Hooks & Multi-Select Tap Toggle (v2.6.1)

- [x] **Step 23.1: Stale Closure Elimination & Multi-Select Tap Toggle in `DragSelectGrid.tsx`**
  * **Files:** `mobile/src/components/DragSelectGrid.tsx`, `mobile/src/screens/TimelineScreen.tsx`, `mobile/src/screens/PrivateFolderScreen.tsx`, `mobile/src/screens/SharedAlbumScreen.tsx`
  * **Action:**
    1. Replaced stale prop closure inside `PanResponder` by keeping live mutable refs for callbacks (`onSelectionChangeRef`, `onTileTapInSelectionModeRef`).
    2. Implemented direct set toggling inside `onPanResponderRelease` for single taps (`!isDraggingRef.current`), updating `selectedIdsRef.current` immediately and notifying parent via `onSelectionChangeRef.current(next)`.
    3. Replaced direct state captures with functional state updates (`setSelectedIds((prev) => ...)`) across all screens so single tapping toggles and accumulates multiple selected photos seamlessly alongside drag-to-select.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-23.1): eliminate stale closures and enable multi-select tap toggle in DragSelectGrid"`

- [x] **Step 23.2: Local SQLite Ledger Trashing, Permanent Purge & Server Reconciliation Queries**
  * **Files:** `mobile/src/db/ledger_queries.ts`
  * **Action:**
    1. Added `markAssetServerTrashed(serverAssetId)`: updates `sync_state = 'SERVER_TRASHED'` and resets `is_shared = 0`.
    2. Added `markAssetServerTrashedBySharedItemId(sharedItemId)`: updates `sync_state = 'SERVER_TRASHED'` for shared items.
    3. Added `markAssetPermanentlyDeleted(serverAssetId)`: purges local SQLite rows where `local_uri IS NULL` or `sync_state = 'ARCHIVED_SERVER_ONLY'`, and resets `server_asset_id = NULL`, `sync_state = 'EXCLUDED_LOCAL'` for items with local files.
    4. Added `markAssetRestored(serverAssetId)`: restores `sync_state = 'SYNCED_BOTH'`.
    5. Added `updateAssetShareStatusByServerAssetId(serverAssetId, isShared, sharedItemId)`.
    6. Implemented `reconcileVaultStateWithServer(serverBaseUrl, token)`: cross-references client ledger with server active media timeline (`GET /api/v1/media/timeline`) and trash (`GET /api/v1/media/trash`), purging ghost deleted items and synchronizing trash states.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-23.2): add local ledger trashing, purge, and server reconciliation queries"`

- [x] **Step 23.3: Wire Local SQLite Updates & Server Reconciliation across All Screens**
  * **Files:** `mobile/src/screens/PrivateFolderScreen.tsx`, `mobile/src/screens/TrashScreen.tsx`, `mobile/src/screens/SharedAlbumScreen.tsx`, `mobile/src/screens/TimelineScreen.tsx`
  * **Action:**
    1. `PrivateFolderScreen.tsx`: Wired `reconcileVaultStateWithServer` inside `loadPrivateAssets()` on mount and pull-to-refresh to instantly eliminate ghost deleted photos. Added `markAssetServerTrashed` in `handleBatchTrash`. Added `handleBatchUnshare` and modal option to remove shared items back to private.
    2. `TrashScreen.tsx`: Wired `markAssetRestored` in `handleRestoreSelected` and `markAssetPermanentlyDeleted` in `handleDeleteForeverSelected`.
    3. `SharedAlbumScreen.tsx`: Wired `updateAssetShareStatusByServerAssetId` in `handleBatchUnshare` and `markAssetServerTrashed` / `markAssetServerTrashedBySharedItemId` in `handleBatchTrash`.
    4. `TimelineScreen.tsx`: Wired `reconcileVaultStateWithServer` inside `handleRefresh`.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-23.3): wire local ledger trashing and server reconciliation across screens"`

- [x] **Step 23.4: Full Verification, Documentation & v2.6.1 Release Checkpoint**
  * **Files:** `TASK_CHECKLIST.md`
  * **Action:** Full 2-pass verification protocol (`cd mobile && npx tsc --noEmit`, `backend\.venv\Scripts\ruff.exe check backend/`, `backend\.venv\Scripts\python.exe -m pytest backend/tests/ -v`, PowerShell AST check across `scripts/*.ps1`), clean working tree, tag `v2.6.1`, push to `origin` and `ssd-backup`.
  * **Verification Gate:** 16/16 backend tests pass, 0 TypeScript errors, 0 linter warnings, 9/9 PowerShell scripts AST OK.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.6.1 — ghost vault cleanup, local ledger trashing, and multi-select tap toggle"` + `git tag v2.6.1`

- [x] **Step 23.5: Clean Top Bar Header in Photos Tab (Remove Sync Button)**
  * **Files:** `mobile/src/screens/TimelineScreen.tsx`
  * **Action:** Removed top `[Sync]` button from `TimelineScreen.tsx` top action bar, leaving a clean native gallery aesthetic with synchronization managed through the dedicated consoles and background sync.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-23.5): remove sync button from photos section header"` + `git tag step-23.5`

- [x] **Step 23.6: Clean Top Headers & Universal Tablet/iPad Responsive Layout Suite**
  * **Files:** `mobile/src/screens/TimelineScreen.tsx`, `mobile/src/screens/PrivateFolderScreen.tsx`, `mobile/src/screens/SharedAlbumScreen.tsx`, `mobile/src/screens/TrashScreen.tsx`, `mobile/App.tsx`
  * **Action:**
    1. Removed redundant top-right Account/Profile avatar buttons from `TimelineScreen.tsx`, `PrivateFolderScreen.tsx`, and `SharedAlbumScreen.tsx` (account management is already universally accessible in the bottom navigation bar).
    2. Replaced static file-scope dimension reads with dynamic `useWindowDimensions()` across all grid screens (`TimelineScreen`, `PrivateFolderScreen`, `SharedAlbumScreen`, `TrashScreen`), dynamically scaling columns (`numColumns = windowWidth >= 1024 ? 6 : windowWidth >= 768 ? 5 : windowWidth >= 600 ? 4 : 3`) and tile dimensions for flawless rendering on all phones, foldables, and iPad models.
    3. Added `numberOfLines={1}` to header titles and subtitles to prevent multi-line vertical stretching.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors; 16/16 backend pytest pass; PowerShell AST OK.
  * **Git Checkpoint:** `git commit -m "feat(step-23.6): remove redundant top account avatars and add responsive tablet/ipad grid layout"`

---

## Phase 24: iOS Responsive Header Zero-Clip & Reactive Gallery Deletion Pruning (v2.6.2)

- [x] **Step 24.1: Responsive Zero-Clip Top Navigation Header in `TimelineScreen.tsx`**
  * **Files:** `mobile/src/screens/TimelineScreen.tsx`, `mobile/src/screens/PrivateFolderScreen.tsx`, `mobile/src/screens/SharedAlbumScreen.tsx`
  * **Action:**
    1. In `TimelineScreen.tsx`: Updated `titleRow` with `flex: 1, flexShrink: 1, marginRight: 8` and `topRightActions` with `flexShrink: 0`.
    2. Conditionally hid the text label `"Vault Online"` on phones (`windowWidth < 420`) while showing the glowing status dot `•`, recovering 75px of width and guaranteeing > 100px margin slack on all iPhone screens.
    3. Standardized `selectNavButton` (`paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6, borderWidth: 1, borderColor: '#334155'`) and `selectNavText` (`color: '#38bdf8', fontSize: 13, fontWeight: '700'`). Standardized `addPhotosNavButton` (`paddingHorizontal: 10, paddingVertical: 5, borderRadius: 6, marginRight: 8`).
    4. Standardized `headerRight` (`flexShrink: 0`) and `selectNavButton` styling across `PrivateFolderScreen.tsx` and `SharedAlbumScreen.tsx` for unified, non-clipping action bars across all iOS and Android devices.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-24.1): make top navigation header responsive with zero-clip flexbox layout"`

- [x] **Step 24.2: Implement Native Device Gallery Deletion Pruning in `scanner.ts`**
  * **Files:** `mobile/src/services/scanner.ts`
  * **Action:**
    1. Implemented `pruneDeletedDeviceAssets()`: Fetches all native device asset IDs via paginated `MediaLibrary.getAssetsAsync` (1000 items/page).
    2. Queries `local_asset_ledger` for items with local references (`local_uri IS NOT NULL AND sync_state NOT IN ('ARCHIVED_SERVER_ONLY', 'SERVER_TRASHED')`).
    3. Compares device IDs and verifies missing candidates individually via `MediaLibrary.getAssetInfoAsync`.
    4. For confirmed deleted assets:
       - If `server_asset_id IS NULL` (never backed up to SSD): Physically deletes rows from `upload_chunk_queue` and `local_asset_ledger`.
       - If `server_asset_id IS NOT NULL` (safely backed up to SSD): Transitions state to `ARCHIVED_SERVER_ONLY` and sets `local_uri = NULL` in strict compliance with Invariant #2 (One-Way Immutable Archive).
    5. Called `await pruneDeletedDeviceAssets()` automatically at the end of `runIncrementalMediaScan()`.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-24.2): implement native device gallery deletion pruning in scanner.ts"`

- [x] **Step 24.3: Wire Reactive Deletion Pruning on Mount & App Foregrounding**
  * **Files:** `mobile/src/screens/TimelineScreen.tsx`
  * **Action:**
    1. Wired `pruneDeletedDeviceAssets()` on initial mount of `TimelineScreen.tsx` so deletions performed while the app was closed are purged immediately.
    2. Wired React Native `AppState.addEventListener('change')` to run `pruneDeletedDeviceAssets()` whenever the app returns to `'active'` state (e.g. user deleted photos/screenshots in Apple Photos and switched back to Memoir). If any photos were purged, `loadAssets()` re-renders the grid instantly.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-24.3): wire reactive gallery deletion pruning on mount and app foregrounding"`

- [x] **Step 24.4: 2-Pass Verification Protocol & v2.6.2 Release Checkpoint**
  * **Files:** `TASK_CHECKLIST.md`
  * **Action:**
    1. Static syntax, AST & type verification: `cd mobile && npx tsc --noEmit` (0 errors), `backend\.venv\Scripts\ruff.exe check backend/` (0 errors), PowerShell AST parser check on all 9 `scripts/*.ps1` files (all OK).
    2. Functional verification: `backend\.venv\Scripts\python.exe -m pytest backend/tests/ -v` (16/16 passed).
    3. Update `TASK_CHECKLIST.md`.
    4. Atomic Git commit tagged `v2.6.2` and pushed to `ssd-backup main --tags`.
  * **Verification Gate:** 100% of checks pass across mobile TypeScript, backend pytest, linter, and PowerShell scripts.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.6.2 — ios responsive header zero-clip and gallery deletion pruning"` + `git tag v2.6.2`

---

## Phase 25: End-to-End Asset Deduplication & Duplicate Prevention on Mobile and SSD Vault (v2.6.3)

- [x] **Step 25.1: Instant SHA-256 Deduplication at Photo Picker Import Gate**
  * **Files:** `mobile/src/services/image_picker_service.ts`, `mobile/src/services/sync_engine.ts`, `mobile/src/screens/TimelineScreen.tsx`
  * **Action:**
    1. Exported `computeFileSha256FromUri` in `sync_engine.ts` to compute SHA-256 directly from any local file or content:// URI.
    2. In `pickAndImportPhotosFromGallery()`: Computed SHA-256 immediately upon picking. Queried `local_asset_ledger` via `getAssetBySha256(hash)`:
       - If matching row already exists: Skipped insertion, restored `local_uri` if null, incremented `alreadyExistingCount`.
       - If new: Assigned deterministic ID `picker_${hash.substring(0, 16)}`, set `sha256_hash = hash`, and inserted row.
    3. In `TimelineScreen.tsx`: Handled `alreadyExistingCount > 0` with a friendly alert informing user the photo is already in their library.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-25.1): instant sha256 deduplication at photo picker import gate"`

- [x] **Step 25.2: Client Ledger Auto-Deduplication Engine (`deduplicateLocalLedger`)**
  * **Files:** `mobile/src/db/ledger_queries.ts`, `mobile/src/screens/TimelineScreen.tsx`, `mobile/src/screens/PrivateFolderScreen.tsx`, `mobile/src/services/sync_engine.ts`
  * **Action:**
    1. Added `deduplicateLocalLedger()` to `ledger_queries.ts`: Finds and merges duplicate rows in `local_asset_ledger` sharing identical non-null `sha256_hash`, `server_asset_id`, or `filename` + `file_size_bytes`.
    2. Keeps the primary row (prioritizing `SYNCED_BOTH` / `ARCHIVED_SERVER_ONLY`, oldest `captured_at`), preserves `local_uri` / `server_asset_id`, and purges redundant rows from `local_asset_ledger` and `upload_chunk_queue`.
    3. Added `updateAssetLocalUri(deviceAssetId, localUri)` to safely restore local file pointers.
    4. Wired `deduplicateLocalLedger()` into `loadAssets()` and mount in `TimelineScreen.tsx`, `loadPrivateAssets()` in `PrivateFolderScreen.tsx`, and `performDeltaCheckHandshake()` in `sync_engine.ts`.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-25.2): implement client ledger auto-deduplication engine"`

- [x] **Step 25.3: Server-Side Hard Deduplication Gate & Physical Disk Deduplication**
  * **Files:** `backend/app/routers/upload.py`, `backend/tests/test_upload.py`, `mobile/src/services/sync_engine.ts`
  * **Action:**
    1. In `POST /api/v1/upload/init`: Checked `media_assets` for `user_id = ? AND sha256_hash = ? AND is_trashed = 0`. If found, rejected initiation with `HTTP 409 Conflict` (`ASSET_ALREADY_EXISTS`) and returned existing `server_asset_id`.
    2. In `uploadAssetInChunks` on mobile: Handled `HTTP 409 Conflict` gracefully by marking the local asset as `SYNCED_BOTH` with the server ID, calling `deduplicateLocalLedger()`, and completing without error.
    3. In `POST /api/v1/upload/complete`: If `target_storage_file.exists()`, computed SHA-256 of the file on disk. If identical to `final_sha256`, unlinked `assembled_path` and reused disk file, preventing duplicate disk files (`{hash[:8]}_{filename}`).
    4. Added automated test assertion in `test_upload.py` verifying that initializing upload for an existing hash returns 409 Conflict.
  * **Verification Gate:** `ruff check backend/` passes, `pytest backend/tests/ -v` passes (16/16).
  * **Git Checkpoint:** `git commit -m "feat(step-25.3): server-side hard deduplication gate and physical disk deduplication"`

- [x] **Step 25.4: 2-Pass Verification Protocol & v2.6.3 Release Checkpoint**
  * **Files:** `TASK_CHECKLIST.md`
  * **Action:**
    1. Static AST & type verification: `cd mobile && npx tsc --noEmit` (0 errors), `backend\.venv\Scripts\ruff.exe check backend/` (0 errors), PowerShell AST check on all 9 `scripts/*.ps1` files (all OK).
    2. Functional verification: `backend\.venv\Scripts\python.exe -m pytest backend/tests/ -v` (16/16 passed).
    3. Update `TASK_CHECKLIST.md`.
    4. Atomic Git commit tagged `v2.6.3` and pushed to `ssd-backup main --tags`.
  * **Verification Gate:** 100% of checks pass across mobile TypeScript, backend pytest, linter, and PowerShell scripts.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.6.3 — end-to-end asset deduplication on mobile and ssd vault"` + `git tag v2.6.3`

---

## Phase 26: Recently Deleted Preview & Thumbnail Access Fix (v2.6.4)

- [x] **Step 26.1: Allow Owner Access to Trashed Thumbnails & Originals in `media.py`**
  * **Files:** `backend/app/routers/media.py`
  * **Action:**
    1. In `get_thumbnail(asset_id)`: Removed `AND is_trashed = 0` filter so that owners can stream thumbnails of their trashed assets in Recently Deleted. Maintained security isolation: non-owners cannot access trashed items from another user.
    2. In `get_original(asset_id)`: Allowed owner access when `is_trashed == 1` by resolving the file from `settings.TRASH_DIR / f"{asset_id}_{Path(disk_rel).name}"`.
  * **Verification Gate:** `ruff check backend/` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-26.1): allow owner access to trashed thumbnails and originals in media.py"`

- [x] **Step 26.2: Add Instant ThumbHash Placeholder & Robust Rendering in `TrashScreen.tsx`**
  * **Files:** `mobile/src/screens/TrashScreen.tsx`
  * **Action:**
    1. Added `placeholder={item.thumbhash ? { thumbhash: item.thumbhash } : undefined}` to `Image` in `renderItem` so trashed tiles render their instant ThumbHash preview blur while the WebP thumbnail loads.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-26.2): add instant thumbhash placeholder in TrashScreen.tsx"`

- [x] **Step 26.3: Automated Regression Tests for Trashed Asset Previews**
  * **Files:** `backend/tests/test_shared_album.py`
  * **Action:**
    1. Added assertions in `test_shared_album_trash_and_restore_workflow` verifying that after an asset is moved to trash:
       - Owner receives HTTP 200 OK for both `GET /api/v1/media/thumb/{asset_id}` and `GET /api/v1/media/original/{asset_id}`.
       - Non-owner receives HTTP 404 Not Found.
  * **Verification Gate:** `pytest backend/tests/ -v` passes with 16/16 tests passing.
  * **Git Checkpoint:** `git commit -m "test(step-26.3): add automated regression tests for trashed asset previews"`

- [x] **Step 26.4: 2-Pass Verification Protocol & v2.6.4 Release Checkpoint**
  * **Files:** `TASK_CHECKLIST.md`
  * **Action:**
    1. Static AST & type verification: `cd mobile && npx tsc --noEmit` (0 errors), `backend\.venv\Scripts\ruff.exe check backend/` (0 errors), PowerShell AST check on all 9 `scripts/*.ps1` files (all OK).
    2. Functional verification: `backend\.venv\Scripts\python.exe -m pytest backend/tests/ -v` (16/16 passed).
    3. Update `TASK_CHECKLIST.md`.
    4. Atomic Git commit tagged `v2.6.4` and pushed to `ssd-backup main --tags`.
  * **Verification Gate:** 100% of checks pass across mobile TypeScript, backend pytest, linter, and PowerShell scripts.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.6.4 — recently deleted preview and thumbnail access fix"` + `git tag v2.6.4`

---

## Phase 27: Android Expo Go Resilient File Pruning, Multi-Select In-App Delete & Cache Cleanup (v2.6.5)

- [x] **Step 27.1: Resilient Device Asset Pruning in `scanner.ts`**
  * **Files:** `mobile/src/services/scanner.ts`
  * **Action:**
    1. Removed immediate return on `!perms.granted` so that pruning operates reliably even when Android MediaLibrary permissions are restricted by Google Play Store policies in Expo Go.
    2. Implemented dual-path existence check: utilizes `MediaLibrary.getAssetsAsync` bulk scan when permissions are granted, and performs direct filesystem/content probe via `FileSystem.getInfoAsync(candidate.local_uri)` as a reliable fallback.
    3. Confirmed deleted assets: completely purges local-only items from `upload_chunk_queue` and `local_asset_ledger`; transitions SSD-synced items to `ARCHIVED_SERVER_ONLY` and sets `local_uri = NULL` in strict accordance with Invariant #2.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-27.1): resilient device asset pruning fallback via direct file existence probe"`

- [x] **Step 27.2: In-App Multi-Select Delete Action in `TimelineScreen.tsx`**
  * **Files:** `mobile/src/screens/TimelineScreen.tsx`
  * **Action:**
    1. Added `🗑️ Delete` button to `styles.selectionBottomBar` and inside the `••• More Options` overflow sheet.
    2. Implemented `handleDeleteSelected`:
       - If items are local-only: prompts user and permanently removes them from Memoir and purges cache files via `FileSystem.deleteAsync`.
       - If items are backed up on SSD: provides safe options to either "Free Up Device Space" (deletes local file, preserves SSD vault copy per Invariant #2) or "Move to SSD Trash (30 Days)" (invokes backend trash endpoint).
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-27.2): in-app multi-select delete action in photos timeline"`

- [x] **Step 27.3: In-App Delete Support in `MediaViewerModal.tsx`**
  * **Files:** `mobile/src/screens/MediaViewerModal.tsx`
  * **Action:**
    1. Removed `disabled={!activeAsset.server_asset_id}` restriction on the bottom toolbar Trash button and overflow sheet.
    2. Implemented `handleDeleteOrTrash`: permits deleting local-only photos directly from full-screen view (deleting local cache file and ledger row), while offering "Free Up Device Space" and "Move to SSD Trash" for SSD-backed memories.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-27.3): in-app delete support in media viewer modal for local and ssd assets"`

- [x] **Step 27.4: Manual "Clean Missing Photos" Action in `AlbumsRuleScreen.tsx`**
  * **Files:** `mobile/src/screens/AlbumsRuleScreen.tsx`
  * **Action:**
    1. Added `handleCleanMissingPhotos` invoking `pruneDeletedDeviceAssets()` on demand.
    2. Added `🧹 Clean Missing Photos` utility row under Recently Deleted in the Albums screen.
  * **Verification Gate:** `cd mobile && npx tsc --noEmit` passes with 0 errors.
  * **Git Checkpoint:** `git commit -m "feat(step-27.4): manual clean missing photos utility in albums screen"`

- [x] **Step 27.5: 2-Pass Verification Protocol & v2.6.5 Release Checkpoint**
  * **Files:** `TASK_CHECKLIST.md`
  * **Action:**
    1. Static AST & type verification: `cd mobile && npx tsc --noEmit` (0 errors), `backend\.venv\Scripts\ruff.exe check backend/` (0 errors), PowerShell AST check on all 9 `scripts/*.ps1` files (all OK).
    2. Functional verification: `backend\.venv\Scripts\python.exe -m pytest backend/tests/ -v` (16/16 passed).
    3. Update `TASK_CHECKLIST.md`.
    4. Atomic Git commit tagged `v2.6.5` and `step-27.4` and pushed to `ssd-backup main --tags`.
  * **Verification Gate:** 100% of checks pass across mobile TypeScript, backend pytest, linter, and PowerShell scripts.
  * **Git Checkpoint:** `git commit -m "chore(release): memoir v2.6.5 — android expo go resilient file pruning and in-app delete action"` + `git tag v2.6.5`





