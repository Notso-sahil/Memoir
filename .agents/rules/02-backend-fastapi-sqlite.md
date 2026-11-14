---
trigger: glob
globs: "**/backend/**/*.py, **/scripts/**/*.ps1"
description: "Backend invariants for Memoir: native Windows 11 Python 3.12, FastAPI, Pydantic v2, and SQLite WAL mode on E:\\Memoir_SSD."
---

# Memoir Backend & Windows 11 Host Rules

1. **Native Windows 11 Execution Only:** Never introduce Docker, WSL2, or Linux-only POSIX permission assumptions (`chmod`/`chown`). All file I/O targets `E:\Memoir_SSD` via native Win32 paths (`pathlib.Path`).
2. **Mount-Guard Sentinel Verification:** Before opening SQLite or writing media files, verify `E:\Memoir_SSD\.memoir_mounted.lock` exists. Refuse startup if the SSD is unmounted so nothing is ever written to the laptop's `C:` drive.
3. **SQLite WAL Concurrency Pragmas:** Every connection to `E:\Memoir_SSD\database\memoir.db` must execute:
   - `PRAGMA journal_mode = WAL;`
   - `PRAGMA synchronous = NORMAL;`
   - `PRAGMA foreign_keys = ON;`
   - `PRAGMA busy_timeout = 5000;`
4. **One-Way Archive Protection:** Never expose or execute any endpoint that deletes rows from `media_assets` or removes files from `E:\Memoir_SSD\storage\` during normal phone sync or local gallery cleanup (`server_protection_lock = 1` must always be respected).
5. **CPU-Bound Offloading:** Offload SHA-256 hashing, `.HEIC` decoding (`pillow-heif`), WebP thumbnail generation, and `FFmpeg` frame extraction to a `ProcessPoolExecutor` so the FastAPI `asyncio` event loop never blocks.
6. **Zero External Network Calls:** Never import telemetry, crash-reporting, or external reverse-geocoding APIs. Resolve GPS EXIF coordinates offline using the local GeoNames dataset on the SSD.
