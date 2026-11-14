---
trigger: always_on
description: Core architectural invariants, Memoir naming conventions, and Git safety rules.
---

# Memoir Core Architectural Invariants

1. **Project Identity:** The project is **Memoir** (`memoir`). Use `E:\Memoir_SSD` for the external SSD root, `.memoir_mounted.lock` for the sentinel file, `memoir.db` for the server SQLite WAL database, `memoir_client_ledger.db` for the mobile local database, `_memoir._tcp.local.` for mDNS discovery, and `com.sahil.memoir` for the Android package name. The signing keystore is `memoir-release.keystore`.
2. **One-Way Immutable Archive:** Calling `MediaLibrary.deleteAssetsAsync` on a phone MUST ONLY transition the phone's local ledger row from `SYNCED_BOTH` to `ARCHIVED_SERVER_ONLY`. It MUST NEVER delete, trash, or modify the file at `E:\Memoir_SSD\storage\`. The column `server_protection_lock = 1` is immutable.
3. **100% Air-Gapped Local Execution:** Never add Firebase, Sentry, Google Analytics, Mapbox, external CDN font links, or any external cloud SDK. Expo is always started with `--lan --offline`.
4. **Dynamic Drive Letter:** Never hardcode `E:\` in Python or PowerShell. Always discover the drive containing `:\Memoir_SSD\.memoir_mounted.lock` via `Get-PSDrive -PSProvider FileSystem` and inject it as `$env:MEMOIR_SSD_ROOT`.
5. **Clarification Gate:** If any requirement, drive path, port, remote URL, or configuration value is ambiguous, STOP immediately and ask the user before writing any code.
6. **Strict Contract Reference:**

@[API_AND_SCHEMA_CONTRACTS](../../API_AND_SCHEMA_CONTRACTS.md)
