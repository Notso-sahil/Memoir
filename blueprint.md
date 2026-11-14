# Memoir: Air-Gapped Multi-Network Family Photo & Video Backup Blueprint

**Memoir** is a local-only, multi-network family photo and video backup system with a Google Photos-style mobile UI. It is engineered around five locked-in architectural specifications:

1. **Host OS & Execution Model:** **Windows 11 Native Execution** (no Docker/WSL2 virtualization overhead), triggered on-demand every $2$ to $4$ weeks when the external SSD is plugged in.
2. **Backend Tech Stack:** **Python 3.12 + FastAPI + Pydantic v2 + SQLite3 (WAL Mode) + `pillow-heif` + Hardware-Accelerated `FFmpeg` + `zeroconf` (mDNS)**.
3. **Storage & Database Location:** $100\%$ self-contained on the external $500\text{ MB/s}$ SSD (`database/`, `storage/`, `cache/`, `releases/`, `config/keystore/`), consuming $0\text{ GB}$ on the laptop's internal drive.
4. **Mobile App Strategy & Scope:** **React Native (Expo)** strictly focused on **Photos & Videos** (Google Photos timeline UI, 5-state one-way archive engine, album-level and per-photo include/exclude rules). Deployed via **Expo Go on iOS** and a **Standalone `.apk` on Android**.
5. **App Update Mechanism:** **In-App LAN `.apk` Auto-Updater** for Android (hosted directly by FastAPI from the SSD with persistent keystore signing) + **Instant LAN Metro Bundle Reload** for iOS (via Expo Go) + **Server-Driven Dynamic Config**.

---

## 1. High-Level System Architecture & Zero-Telemetry Windows 11 Isolation

To guarantee that zero bytes of metadata, analytics, or media ever leave your local network, the entire stack operates as a **self-contained, air-gapped local system** on Windows 11 where both the database and media files reside on the external SSD.

```
+-------------------------------------------------------------------------+
|                    PRIVATE LOCAL NETWORKS (MULTI-LAN)                   |
|   [Home Wi-Fi 1]     [Home Wi-Fi 2 / Extender]     [Laptop Hotspot]     |
+---------+-----------------------+--------------------------+------------+
          |                       |                          |
   mDNS Broadcast (_memoir._tcp.local.) + Subnet Auto-Discovery
          |
          v
+-------------------------------------------------------------------------+
|              MOBILE CLIENTS (iOS Expo Go & Android APK)                 |
|  +-----------------------+  +--------------------+  +----------------+  |
|  | Local SQLite Ledger   |  | Inclusion/Exclusion|  | Photo & Video  |  |
|  | (Synced Hash History) |  | Rule Engine        |  | Timeline Grid  |  |
|  +-----------------------+  +--------------------+  +----------------+  |
|  | In-App LAN APK Updater (Android) / Live LAN Bundle Loader (iOS)   |  |
+------------------------------------+------------------------------------+
                                     |
                     HTTP/2 / Multipart Chunked Stream
                     (Strictly RFC 1918 Private LAN IPs)
                                     |
                                     v
+-------------------------------------------------------------------------+
|               WINDOWS 11 LAPTOP HOST (On-Demand Server)                 |
|  +-------------------------------------------------------------------+  |
|  | Windows Defender Firewall Rule: Blocks Outbound WAN for Python    |  |
|  | FastAPI Server (:8443) + ProcessPool Worker (pillow-heif/FFmpeg)  |  |
|  | Expo Local Metro Server (:8082 --lan --offline for iOS Expo Go)   |  |
|  +---------------------------------+---------------------------------+  |
+------------------------------------|------------------------------------+
                                     | Native Win32 USB 3.1/3.2 (500 MB/s)
                                     v
+-------------------------------------------------------------------------+
|                  EXTERNAL SSD (Single Source of Truth)                  |
|  [Drive]:\Memoir_SSD\                                              |
|   ├── .memoir_mounted.lock  (Hardware Mount-Guard Sentinel File)         |
|   ├── \config\keystore\    (Persistent Android Signing Keystore)        |
|   ├── \database\           (SQLite WAL memoir.db + Ledger Backups)       |
|   ├── \cache\              (400px WebP Previews + 28-byte ThumbHashes)  |
|   ├── \releases\           (Signed Android APK Updates + version.json)  |
|   └── \storage\                                                         |
|        ├── \user_sahil\    (2026\10\IMG_001.HEIC - Immutable Archive)   |
|        └── \user_mom\      (2026\10\VID_004.MP4  - Immutable Archive)   |
+-------------------------------------------------------------------------+
```

### How 100% Data Isolation Is Enforced on Windows 11

* **Zero Third-Party Cloud Dependencies:** Built natively on **FastAPI** and **React Native**, the codebase contains zero external analytics SDKs, crash reporters, or cloud relay dependencies. Expo runs strictly with the `--offline` flag (`npx expo start --lan --offline`), bypassing all Expo cloud servers.
* **Windows Defender Firewall Process Lock:** The startup PowerShell script (`start-vault.ps1`) dynamically applies an outbound Windows Firewall rule (`New-NetFirewallRule`) on the local Python executable that permits traffic strictly to private RFC 1918 LAN subnets (`192.168.0.0/16`, `10.0.0.0/8`, `172.16.0.0/12`) and multicast (`224.0.0.251`), while blocking all outbound internet routing (`0.0.0.0/0`).
* **Offline Reverse Geocoding (Location Tags without External APIs):** When a phone captures a photo or video with GPS coordinates in its EXIF metadata, the server resolves those coordinates into city and state names locally in $< 1\text{ ms}$ using an **offline GeoNames KD-Tree dataset** stored directly on the SSD (`\config\geonames_offline.csv`).

---

## 2. Hardware & Backend Stack Verification ($500\text{ MB/s}$ SSD + Native Windows 11)

### A. Mathematical Network vs. SSD Throughput Verification

Storage transfer rates are measured in **Megabytes per second ($\text{MB/s}$)**, while network links are measured in **Megabits per second ($\text{Mbps}$)**, where $1\text{ Byte} = 8\text{ bits}$:

$$\text{SSD Write Bandwidth} = 500\text{ MB/s} \times 8\text{ bits/byte} = 4,000\text{ Mbps} \text{ } (4.0\text{ Gbps})$$

Comparing this against real-world wireless and wired network links after accounting for TCP/IP, WPA2/WPA3 encryption, and half-duplex radio contention:

1. **Wi-Fi 5 ($802.11\text{ac}$, $5\text{ GHz}$, $2\times2\text{ MIMO}$ Smartphone):**
   $$\text{Effective Throughput} = \frac{866\text{ Mbps} \times 0.50}{8\text{ bits/byte}} \approx 54.1\text{ MB/s}$$

2. **Wi-Fi 6 ($802.11\text{ax}$, $5\text{ GHz}$, $2\times2\text{ MIMO}$ Smartphone on $80\text{ MHz}$ Channel):**
   $$\text{Effective Throughput} = \frac{1,201\text{ Mbps} \times 0.60}{8\text{ bits/byte}} \approx 90.1\text{ MB/s}$$

3. **Gigabit Ethernet LAN Ceiling (Laptop wired to Router via Cat6):**
   $$\text{Effective Throughput} = \frac{940\text{ Mbps}}{8\text{ bits/byte}} = 117.5\text{ MB/s}$$

4. **SSD Headroom Ratio over Wi-Fi 6:**
   $$\text{Headroom Ratio} = \frac{500\text{ MB/s}}{90.1\text{ MB/s}} \approx 5.55\times$$

### B. Why Native Windows 11 Python + SQLite WAL Beats Docker/WSL2 and Node.js

| Architectural Factor | **Selected: Native Windows Python 3.12 + FastAPI + SQLite WAL** | Rejected: Docker Desktop (WSL2) + Postgres | Rejected: Node.js + Sharp |
| :--- | :--- | :--- | :--- |
| **USB SSD Write Speed** | **Full $500\text{ MB/s}$** via native Win32 async file streams (`aiofiles`). | Degraded ($80\text{--}180\text{ MB/s}$) due to WSL2 `DrvFS` ($9\text{p}$ network filesystem) overhead. | Full $500\text{ MB/s}$ via `fs` streams. |
| **Removable NTFS Drive Safety** | **High.** SQLite WAL operates inside $3$ files on the NTFS drive with zero background OS services when unplugged. | **Fragile.** Linux Postgres containers fail with `chown` permission errors on NTFS USB mounts and risk corruption on unmount. | High with `better-sqlite3`. |
| **Laptop RAM & Boot Time** | **$\sim 110\text{ MB}$ RAM**; boots in $< 1.5\text{ seconds}$. | $2.5\text{--}4.0\text{ GB}$ RAM (`vmmemWSL`); $45\text{ s}$ boot. | $\sim 160\text{ MB}$ RAM; $2\text{ s}$ boot. |
| **iOS `.HEIC` & $4\text{K}$ Video Processing** | **Native.** `pillow-heif` decodes Apple `.HEIC` photos out-of-the-box on Windows; `FFmpeg` uses Windows GPU hardware acceleration (`-hwaccel d3d11va`). | Requires complex WSL2 GPU passthrough configuration. | Prebuilt Windows `sharp` binaries often lack `libheif` due to HEVC licensing. |

### C. SQLite High-Concurrency WAL Tuning

Every time the FastAPI server opens `memoir.db` on the SSD, it executes the following connection pragmas to allow concurrent reads while streaming writes:

```sql
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA mmap_size = 268435456; -- 256 MB memory-mapped I/O
PRAGMA cache_size = -64000;   -- 64 MB page cache
PRAGMA busy_timeout = 5000;   -- 5s lock wait tolerance
PRAGMA foreign_keys = ON;
```

---

## 3. The "Never Delete on Server" & Selective Inclusion/Exclusion Engine

Standard file synchronization mirrors deletions (if a file disappears on Device A, it is deleted on Server B). To allow family members to delete photos and videos from their phones to reclaim storage while keeping them permanently protected on the SSD—alongside granular **Include / Exclude** rules—the system implements a **One-Way Append-Only Vault with a Local Tombstone Ledger**.

### A. The 5 Asset States

Every photo or video discovered on a family member's phone is tracked in one of five states inside the app's local SQLite database:

| Asset State | On Phone? | On SSD Server? | What Happens on Next Sync? | What Happens if Deleted from Phone Gallery? |
| :--- | :--- | :--- | :--- | :--- |
| **`1. PENDING_SYNC`** | Yes | No | Queued for upload if inside an **Included** album or manual selection. | Removed from local queue before upload occurs. |
| **`2. EXCLUDED_LOCAL`** | Yes | No | **Ignored permanently.** Never uploaded to the SSD. | Deleted normally from phone; server unaffected. |
| **`3. SYNCED_BOTH`** | Yes | Yes (Protected) | **Skipped in milliseconds** (already verified on SSD via SHA-256). | Transitions to `ARCHIVED_SERVER_ONLY`. **Never deleted from SSD.** |
| **`4. ARCHIVED_SERVER_ONLY`** | **No** (Deleted locally) | **Yes (Protected)** | **Skipped** (phone remembers it was already backed up). | Already off the phone; remains permanently on the SSD. |
| **`5. SERVER_TRASHED`** | Optional | Marked for Deletion | Only occurs if user explicitly selects *"Delete from SSD Vault"* with confirmation. | Moved to SSD `\.trash\` directory (recoverable for $30$ days). |

### B. Three Levels of Inclusion & Exclusion

1. **Folder / Album-Level Rules (Automatic):**
   * On first launch, the mobile app scans device media albums (`Camera` / `Recents`, `WhatsApp Images`, `WhatsApp Video`, `Screenshots`, `Instagram`, `Movies`).
   * Each family member toggles which albums are **Included** (auto-synced) vs. **Excluded** (ignored by default).
2. **Manual Selection Override (Per-Photo / Per-Video Include & Exclude):**
   * **Exclude Override (`FORCE_EXCLUDE`):** A user can multi-select specific photos or videos inside an **Included** album (such as accidental recordings inside `Camera`) and tap **"Exclude from Backup"**. Their `device_asset_id` and `sha256_hash` are recorded in `local_asset_ledger` with `manual_override = 'FORCE_EXCLUDE'` and `sync_state = 'EXCLUDED_LOCAL'`.
   * **Include Override (`FORCE_INCLUDE`):** A user can open an **Excluded** album (such as `WhatsApp Video`), select $5$ important family videos, and tap **"Include in Server Backup"** (`manual_override = 'FORCE_INCLUDE'`, `sync_state = 'PENDING_SYNC'`).
3. **Verified "Free Up Phone Space" Action:**
   * Once the server verifies that $N$ photos/videos are written to the SSD (`sha256_hash` match + disk flush confirmed), the app enables a **"Free Up Phone Space"** button showing the exact gigabytes reclaimable.
   * Tapping it triggers the native OS deletion prompt (`MediaLibrary.deleteAssetsAsync` on iOS/Android) strictly for those verified `SYNCED_BOTH` assets, transitions their local state to `ARCHIVED_SERVER_ONLY`, and frees phone storage while preserving the SSD archive.

---

## 4. Multi-Network Support (Zero-Config Roaming Across Networks)

Because the Windows 11 laptop's IP address changes depending on which Wi-Fi router it connects to (e.g., Ground Floor Wi-Fi, First Floor Extender, or the laptop's internal Wi-Fi Hotspot), hardcoding an IP address in the mobile app will fail.

### How Multi-Network Discovery & Profile Switching Works

1. **Trusted Network Profiles Table:**
   * The mobile app stores multiple authorized network profiles (e.g., `Home_5GHz`, `Home_2.4GHz`, `Upstairs_Mesh`, `Laptop_Direct_Hotspot`).
2. **mDNS / Zeroconf Broadcast (Primary Discovery):**
   * When the SSD is plugged in and `start-vault.ps1` runs, the Python server uses `zeroconf` to broadcast `_memoir._tcp.local.` on UDP port `5353` across all active private network adapters.
   * The TXT record advertises `server_uuid`, `api_port=8443`, `expo_port=8082`, and `app_version`. Any family phone on the same LAN resolves the laptop's current IP automatically in $< 1\text{ second}$.
3. **Subnet Sweep + QR Code Pairing (Fallback for Router Client Isolation):**
   * Some mesh extenders drop multicast packets. The startup script renders a **Terminal QR Code** encoding all active LAN IPv4 addresses, ports, and the server's public TLS fingerprint.
   * If mDNS times out ($> 2\text{ seconds}$), the app performs a parallel TCP probe across the phone's current `/24` subnet on port `8443`.
4. **Windows 11 Direct Mobile Hotspot Mode (Fastest $1\text{-Hop}$ Transfer):**
   * Windows 11 supports enabling the built-in **Mobile Hotspot** ($5\text{ GHz}$ WPA2/WPA3) even when disconnected from the internet.
   * Connecting phones directly to the laptop's hotspot eliminates the router relay hop (`Phone -> Laptop` in $1\text{ hop}$ instead of `Phone -> Router -> Laptop` in $2\text{ hops}$), boosting real-world wireless sync speeds to $70\text{--}95\text{ MB/s}$.

---

## 5. External SSD Directory Layout & SQLite WAL Database Schemas

All server state, databases, thumbnails, Android `.apk` releases, and original media files reside inside a single root directory on the external SSD (`\Memoir_SSD\`).

### A. External SSD File Hierarchy (Windows 11 NTFS)

```
[Drive]:\Memoir_SSD\
├── .memoir_mounted.lock                    # Sentinel file verified by start-vault.ps1
├── config\
│   ├── server_identity.json               # Server UUID, JWT secret, mDNS metadata
│   ├── certs\                             # Local self-signed TLS cert & private key
│   ├── keystore\
│   │   └── memoir-release.keystore   # Permanent Android APK signing certificate
│   └── geonames_offline.csv               # Offline GPS-to-City KD-Tree dataset
├── database\
│   ├── memoir.db                           # Primary SQLite WAL database
│   ├── memoir.db-wal                       # Write-Ahead Log (checkpointed on stop)
│   └── ledger_backups\                    # Per-device client SQLite ledger backups
│       └── device_<uuid>.json             # Restores exclusions if phone is replaced
├── releases\
│   ├── version.json                       # Latest Android APK version & SHA-256 manifest
│   └── memoir-latest.apk             # Compiled Android APK served over LAN
├── cache\
│   ├── thumbs_webp\                       # 400px WebP thumbnails (<15 KB each)
│   └── preview_720p\                      # Fast-start MP4 previews for incompatible codecs
├── staging\
│   └── chunks\                            # Temporary 8 MB upload chunks during transfer
├── .trash\                                # Soft-deleted server media (30-day retention)
└── storage\
    ├── user_<uuid_1>\                     # Isolated media vault per family member
    │   └── 2026\
    │       ├── 09\
    │       └── 10\
    └── shared_family\                     # Optional shared family event albums
```

### B. Server-Side SQLite Schema (`\database\memoir.db`)

```sql
-- Track schema migrations automatically via PRAGMA user_version
PRAGMA user_version = 1;

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,                  -- UUIDv4
    username TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,          -- Argon2id hash
    storage_quota_bytes INTEGER DEFAULT 0,-- 0 = Unlimited
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,                  -- UUIDv4
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_name TEXT NOT NULL,            -- e.g., "Mom's iPhone 15", "Sahil's Android"
    os_type TEXT NOT NULL CHECK(os_type IN ('IOS', 'ANDROID')),
    app_version TEXT NOT NULL,
    last_sync_at TEXT,
    ledger_backup_updated_at TEXT
);

CREATE TABLE IF NOT EXISTS trusted_networks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    network_ssid TEXT NOT NULL,
    subnet_cidr TEXT NOT NULL,            -- e.g., "192.168.1.0/24"
    last_known_server_ip TEXT NOT NULL,
    auto_sync_enabled INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS media_assets (
    id TEXT PRIMARY KEY,                  -- UUIDv4
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    uploaded_by_device_id TEXT REFERENCES devices(id),
    sha256_hash TEXT NOT NULL,            -- 64-char hex digest
    device_asset_id TEXT NOT NULL,        -- iOS localIdentifier or Android MediaStore._ID
    live_photo_group_id TEXT,             -- Links paired .HEIC + .MOV for iOS Live Photos
    media_type TEXT NOT NULL CHECK(media_type IN ('PHOTO', 'VIDEO')),
    original_filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_size_bytes INTEGER NOT NULL,
    width INTEGER,
    height INTEGER,
    duration_seconds REAL DEFAULT 0,      -- > 0 for VIDEO or Live Photo clip
    disk_rel_path TEXT NOT NULL,          -- e.g., "storage/user_1/2026/10/IMG_1024.HEIC"
    thumb_rel_path TEXT NOT NULL,         -- e.g., "cache/thumbs_webp/ab/cd/abcd1234.webp"
    thumbhash TEXT NOT NULL,              -- 28-byte Base64 placeholder for instant UI grid
    captured_at TEXT NOT NULL,            -- ISO-8601 from EXIF DateTimeOriginal
    location_city TEXT,                   -- Resolved offline via GeoNames KD-Tree
    latitude REAL,
    longitude REAL,
    exif_json TEXT,                       -- JSON metadata (camera model, ISO, aperture, fps)
    is_deleted_on_device INTEGER DEFAULT 0,-- 1 once user frees up space on phone
    server_protection_lock INTEGER DEFAULT 1, -- 1 = Immutable on SSD
    is_trashed INTEGER DEFAULT 0,
    trashed_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(user_id, sha256_hash)
);

CREATE INDEX IF NOT EXISTS idx_media_user_sha256 ON media_assets(user_id, sha256_hash);
CREATE INDEX IF NOT EXISTS idx_media_user_captured ON media_assets(user_id, captured_at DESC);
```

### C. Client-Side SQLite Schema (On iOS & Android Phones)

This local database persists on the phone even during the $2\text{--}4\text{ weeks}$ when the SSD server is unplugged, enabling instant offline browsing of backed-up thumbnails and tracking `ARCHIVED_SERVER_ONLY` vs. `EXCLUDED_LOCAL` states:

```sql
PRAGMA user_version = 1;

CREATE TABLE IF NOT EXISTS local_asset_ledger (
    device_asset_id TEXT PRIMARY KEY,     -- OS native asset ID
    sha256_hash TEXT,                     -- Computed lazily for candidate files
    quick_signature TEXT NOT NULL,        -- "{file_size}_{modified_ms}" fast pre-filter
    album_id TEXT NOT NULL,
    media_type TEXT NOT NULL CHECK(media_type IN ('PHOTO', 'VIDEO')),
    filename TEXT NOT NULL,
    file_size_bytes INTEGER NOT NULL,
    captured_at INTEGER NOT NULL,         -- Unix epoch ms
    duration_seconds REAL DEFAULT 0,
    sync_state TEXT NOT NULL CHECK(sync_state IN (
        'PENDING_SYNC',
        'EXCLUDED_LOCAL',
        'SYNCED_BOTH',
        'ARCHIVED_SERVER_ONLY',
        'SERVER_TRASHED'
    )),
    manual_override TEXT NOT NULL DEFAULT 'NONE' CHECK(manual_override IN (
        'NONE',
        'FORCE_INCLUDE',
        'FORCE_EXCLUDE'
    )),
    server_asset_id TEXT,                 -- UUID on SSD once uploaded
    thumbhash TEXT,                       -- Cached 28-byte Base64 preview
    local_uri TEXT,                       -- Null if ARCHIVED_SERVER_ONLY (deleted on phone)
    updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ledger_state ON local_asset_ledger(sync_state);
CREATE INDEX IF NOT EXISTS idx_ledger_captured ON local_asset_ledger(captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_ledger_sha256 ON local_asset_ledger(sha256_hash);

CREATE TABLE IF NOT EXISTS album_sync_rules (
    album_id TEXT PRIMARY KEY,
    album_title TEXT NOT NULL,
    asset_count INTEGER DEFAULT 0,
    is_included INTEGER NOT NULL DEFAULT 0 -- Camera/Recents = 1 by default
);

CREATE TABLE IF NOT EXISTS upload_chunk_queue (
    upload_session_id TEXT PRIMARY KEY,
    device_asset_id TEXT NOT NULL REFERENCES local_asset_ledger(device_asset_id),
    sha256_hash TEXT NOT NULL,
    total_size_bytes INTEGER NOT NULL,
    chunk_size_bytes INTEGER NOT NULL DEFAULT 8388608, -- 8 MB chunks
    total_chunks INTEGER NOT NULL,
    last_completed_chunk INTEGER NOT NULL DEFAULT -1,  -- Resumes interrupted 4K video uploads
    updated_at INTEGER NOT NULL
);
```

---

## 6. Interactive System Blueprint & State Flow

Below is the complete **5-Stage Operational State Flow**, **Asset Lifecycle State Machine**, and **Stage Walkthrough Matrix**.

### A. End-to-End Sequence & Data Flow Diagram

```
sequenceDiagram
    autonumber
    actor Admin as Admin (Windows 11 + SSD)
    participant Server as FastAPI + Expo Server (Laptop)
    participant SSD as External SSD (\Memoir_SSD)
    participant App as Mobile App (iOS Expo Go / Android APK)
    participant OS as Phone OS Gallery (PhotoKit / MediaStore)

    rect rgb(235, 245, 255)
    Note over Admin,SSD: STAGE 1: Drive Mount, Version Check & Multi-LAN Broadcast
    Admin->>SSD: Plugs in 500 MB/s SSD & runs start-vault.ps1
    Server->>SSD: Auto-detects drive letter with .memoir_mounted.lock & opens memoir.db (WAL)
    Server->>App: Broadcasts mDNS (_memoir._tcp.local) on active LAN / Hotspot
    App->>Server: GET /api/v1/system/version (Checks for Android APK update or config flags)
    end

    rect rgb(240, 255, 240)
    Note over App,OS: STAGE 2: Local Scan & Include/Exclude Rule Engine
    App->>OS: Scans photo/video albums modified since last_sync_at
    App->>App: Evaluates album_sync_rules & manual_override (FORCE_INCLUDE / FORCE_EXCLUDE)
    App->>App: Marks excluded media as EXCLUDED_LOCAL (never transmitted to server)
    end

    rect rgb(255, 250, 230)
    Note over Server,App: STAGE 3: Fast Delta Handshake (Millisecond Deduplication)
    App->>Server: POST /api/v1/sync/delta-check (Batch of candidate SHA-256 hashes & sizes)
    Server->>SSD: Queries idx_media_user_sha256 index in memoir.db
    SSD-->>Server: Returns existing hashes
    Server-->>App: Responds with [ALREADY_ON_SSD] vs [NEED_UPLOAD] lists
    App->>App: Marks ALREADY_ON_SSD items as SYNCED_BOTH
    end

    rect rgb(250, 235, 255)
    Note over Server,App: STAGE 4: Resumable 8 MB Chunked Upload & Thumbnail Indexing
    loop For each photo/video in NEED_UPLOAD (8 MB Chunks)
        App->>Server: PUT /api/v1/upload/chunk/{session_id} (Binary stream + chunk SHA-256)
        Server->>SSD: Writes chunk via aiofiles to \staging\chunks\
    end
    App->>Server: POST /api/v1/upload/complete/{session_id}
    Server->>SSD: Verifies full SHA-256, moves file to \storage\user_x\YYYY\MM\
    Server->>SSD: ProcessPool decodes HEIC/MP4 -> 400px WebP + 28B ThumbHash (lock=1)
    Server-->>App: 200 OK (Returns server_asset_id + thumbhash)
    App->>App: Updates local_asset_ledger -> SYNCED_BOTH & backs up ledger to SSD
    end

    rect rgb(255, 235, 235)
    Note over Server,OS: STAGE 5: One-Way Archive & Safe "Free Up Phone Space"
    App->>OS: User taps "Free Up Space" -> Calls native OS delete for SYNCED_BOTH media
    OS-->>App: Confirms local photos/videos removed from phone storage
    App->>App: Transitions state: SYNCED_BOTH -> ARCHIVED_SERVER_ONLY
    App->>Server: PATCH /api/v1/media/device-status (is_deleted_on_device = 1)
    Note over Server,SSD: Original photos/videos remain permanently locked on SSD!
    end
```

### B. Asset Lifecycle State Machine

```
                   [New Photo/Video Detected on Phone]
                                    │
                                    ▼
                     ┌─────────────────────────────┐
                     │  Evaluate Inclusion Rules   │
                     └──────────────┬──────────────┘
                                    │
            ┌───────────────────────┴───────────────────────┐
   (Excluded Album or                              (Included Album or
    Manual FORCE_EXCLUDE)                           Manual FORCE_INCLUDE)
            │                                               │
            ▼                                               ▼
  ┌───────────────────┐                           ┌───────────────────┐
  │ 2. EXCLUDED_LOCAL │◄──(User Toggles Exclude)──►│  1. PENDING_SYNC  │
  │ (Ignored by Sync) │                           │ (Queued for SSD)  │
  └───────────────────┘                           └─────────┬─────────┘
                                                            │
                                             (Uploaded & SHA-256 Verified
                                              on External SSD Vault)
                                                            │
                                                            ▼
  ┌────────────────────────┐                      ┌───────────────────┐
  │ 4. ARCHIVED_SERVER_ONLY│◄─(Deleted from Phone)─│  3. SYNCED_BOTH   │
  │ (Off Phone; Safe on    │   "Free Up Space" or  │ (On Phone + Safe  │
  │  SSD with Lock = 1)    │   Native OS Gallery   │  on SSD Vault)    │
  └───────────┬────────────┘                      └─────────┬─────────┘
              │                                             │
              └──────────────────────┬──────────────────────┘
                                     │
                     (Explicit User Action Inside App:
                      "Delete from SSD Vault" + Confirm)
                                     │
                                     ▼
                           ┌───────────────────┐
                           │ 5. SERVER_TRASHED │
                           │ (SSD \.trash\ for │
                           │  30-Day Recovery) │
                           └───────────────────┘
```

### C. Stage-by-Stage Operational Walkthrough

| Stage | Stage Name | Active Components | Data Transferred | Failure Recovery & Edge-Case Behavior |
| :--- | :--- | :--- | :--- | :--- |
| **Stage 1** | **Drive Mount & Multi-LAN Broadcast** | Windows PowerShell Mount-Guard, FastAPI, `zeroconf` | UDP Multicast (`_memoir._tcp.local.`) every $5\text{ s}$ | Scans all mounted Windows volumes (`D:` through `Z:`) for `.memoir_mounted.lock`. Refuses to start if SSD is unplugged. |
| **Stage 2** | **Local Scan & Include/Exclude Filter** | Mobile App, iOS PhotoKit / Android MediaStore, Client SQLite | Local I/O only ($0\text{ bytes}$ over network) | Uses `quick_signature` (`size_timestamp`) to skip unchanged files instantly, computing SHA-256 only for new candidate media. |
| **Stage 3** | **Fast Delta Handshake** | Mobile App, FastAPI Server, SSD `memoir.db` | Compact JSON batch ($500$ hashes $\approx 45\text{ KB}$) | Evaluates $10,000+$ photos in $< 200\text{ ms}$ via indexed SQLite WAL lookups on the SSD. |
| **Stage 4** | **Chunked Upload & Thumbnail Indexing** | Mobile App, FastAPI, `ProcessPoolExecutor` (`pillow-heif`/`FFmpeg`) | $8\text{ MB}$ binary chunks over HTTP/2 ($50\text{--}95\text{ MB/s}$) | Interrupted $4\text{K}$ video uploads resume from `last_completed_chunk + 1` without re-sending completed chunks. |
| **Stage 5** | **One-Way Archive & Free Up Space** | Mobile App, OS Media Library, SSD Cache | Thumbnail WebP streams ($10\text{--}15\text{ KB}$ per photo) | Unified timeline seamlessly merges local phone photos with `ARCHIVED_SERVER_ONLY` photos stored on the SSD. |

---

## 7. Zero-Cloud App Update & Schema Migration Engine (Locked-In Primary Mechanism)

Because Memoir operates $100\%$ offline from external cloud services, app updates are delivered directly over the local Wi-Fi network from the Windows 11 laptop and external SSD.

```
================================================================================
1. iOS UPDATE PIPELINE (EXPO GO OVER LOCAL LAN)
================================================================================
• Developer saves code changes in `/mobile` on the Windows 11 laptop.
• `start-vault.ps1` launches `npx expo start --lan --offline --port 8082`.
• When iOS family members open Expo Go on Backup Day, the iPhone automatically
  fetches the updated JS/UI bundle over local Wi-Fi in < 2 seconds.

================================================================================
2. ANDROID UPDATE PIPELINE (IN-APP LAN APK AUTO-UPDATER)
================================================================================
[Android App (v1.0.0)]                           [FastAPI Server + SSD]
         │                                                   │
         ├── 1. GET /api/v1/system/version ─────────────────►│
         │◄─ 2. Returns { android_version: "1.1.0",         ─┤
         │                apk_sha256: "e3b0c44...",          │
         │                force_update: false,               │
         │                changelog: "Faster video grid" }   │
         │                                                   │
  [Displays "Update v1.1.0 Available (1s over Wi-Fi)" Card]  │
         │                                                   │
   (User taps "Update Now")                                  │
         │                                                   │
         ├── 3. GET /api/v1/system/apk/download ────────────►│
         │◄─ 4. Streams `memoir-latest.apk` (< 1 sec) ──┤
         │                                                   │
  [Verifies downloaded APK matches `apk_sha256`]             │
  [Launches Android Native Package Installer Intent]         │
  [Upgrades v1.0.0 -> v1.1.0 in-place; SQLite DB preserved!] │
```

### Four Core Safeguards Built Into the Update Engine

1. **Persistent SSD Keystore Signing (Prevents `INSTALL_FAILED_UPDATE_INCOMPATIBLE`):**
   * Android requires every `.apk` update to be signed with the exact same cryptographic certificate as the installed app, otherwise Android forces an uninstall (which wipes the app's local SQLite database).
   * The production signing key (`memoir-release.keystore`) is stored permanently on the external SSD at `\Memoir_SSD\config\keystore\memoir-release.keystore` and referenced by `android/app/build.gradle`.
   * Running `scripts\build-android-update.ps1` compiles the release `.apk`, signs it with the SSD keystore, computes its SHA-256 hash, copies it to `\Memoir_SSD\releases\memoir-latest.apk`, and updates `\Memoir_SSD\releases\version.json`.
2. **Android Native Installer Integration (`REQUEST_INSTALL_PACKAGES`):**
   * The Android app includes `<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />` in `AndroidManifest.xml`.
   * When an update is downloaded via `expo-file-system` to the local cache directory, the app verifies the SHA-256 checksum and invokes `expo-intent-launcher` (`android.intent.action.VIEW` with `application/vnd.android.package-archive` and `FLAG_GRANT_READ_URI_PERMISSION`) to trigger the native OS one-tap upgrade prompt.
3. **Automatic Stepwise SQLite Migrations (`PRAGMA user_version`):**
   * Both the FastAPI backend (`memoir.db`) and the React Native client (`local_asset_ledger`) execute an ordered migration array on startup.
   * If `PRAGMA user_version` is lower than the code's `TARGET_SCHEMA_VERSION`, non-destructive `ALTER TABLE` migrations run inside an atomic transaction before any UI or API requests execute.
4. **Automatic SSD Ledger Backup & Restore (`\database\ledger_backups\`):**
   * At the end of every sync session, the mobile app serializes its `album_sync_rules` and manual `FORCE_INCLUDE` / `FORCE_EXCLUDE` overrides into a compact JSON payload and uploads it to `PUT /api/v1/sync/ledger-backup`.
   * If a family member buys a new phone or reinstalls the app from scratch, logging in downloads their backup from `GET /api/v1/sync/ledger-backup` and restores all their inclusion/exclusion rules and `ARCHIVED_SERVER_ONLY` history automatically.

---

## 8. REST API Specification & Resumable Upload Protocol

All communication between the mobile app and the Windows 11 FastAPI server runs over local HTTP/HTTPS on port `8443` with JWT bearer authentication (`Authorization: Bearer <token>`) and version headers (`X-App-Version: 1.0.0`, `X-Device-OS: ANDROID|IOS`).

| Endpoint | Method | Purpose | Request Payload / Headers | Response Summary |
| :--- | :--- | :--- | :--- | :--- |
| `/api/v1/system/ping` | `GET` | LAN discovery & health check | `None` | `{ server_uuid, ssd_drive: "E:", free_bytes, expo_url }` |
| `/api/v1/system/version` | `GET` | Check APK updates & dynamic config | Header: `X-App-Version`, `X-Device-OS` | `{ latest_apk_version, min_required_version, apk_sha256, apk_size, changelog, config: { chunk_size, parallel_uploads } }` |
| `/api/v1/system/apk/download` | `GET` | Stream signed Android `.apk` update | `None` | Binary `application/vnd.android.package-archive` |
| `/api/v1/auth/login` | `POST` | Authenticate family member & register device | `{ username, password, device_name, os_type, app_version }` | `{ access_token, user_id, device_id, has_ledger_backup }` |
| `/api/v1/sync/delta-check` | `POST` | Batch check which hashes exist on SSD | `{ candidates: [{ device_asset_id, sha256, size }] }` | `{ already_on_ssd: [{ device_asset_id, server_asset_id, thumbhash }], need_upload: [...ids] }` |
| `/api/v1/upload/init` | `POST` | Initialize or resume multipart upload | `{ device_asset_id, filename, media_type, size, sha256, captured_at, live_photo_group_id, exif }` | `{ upload_session_id, chunk_size: 8388608, completed_chunks: [...] }` |
| `/api/v1/upload/chunk/{session_id}` | `PUT` | Stream an $8\text{ MB}$ binary slice | Headers: `X-Chunk-Index`, `X-Chunk-SHA256`; Body: Raw Binary | `{ chunk_index, status: "WRITTEN" }` |
| `/api/v1/upload/complete/{session_id}` | `POST` | Assemble chunks, verify SHA-256, generate WebP + ThumbHash | `{ upload_session_id }` | `{ server_asset_id, thumbhash, captured_at, location_city, server_protection_lock: true }` |
| `/api/v1/sync/ledger-backup` | `PUT` | Backup phone's inclusion/exclusion ledger to SSD | `{ album_rules: [...], manual_overrides: [...] }` | `{ status: "SAVED", updated_at }` |
| `/api/v1/sync/ledger-backup` | `GET` | Restore inclusion/exclusion rules on new/reinstalled phone | `None` | `{ album_rules: [...], manual_overrides: [...], synced_assets: [...] }` |
| `/api/v1/media/timeline` | `GET` | Fetch paginated photo/video timeline | Query: `?cursor=2026-10-01T00:00:00Z&limit=200` | `{ items: [{ id, media_type, captured_at, duration, thumbhash, location_city, is_deleted_on_device }] }` |
| `/api/v1/media/thumb/{id}` | `GET` | Stream $400\text{px}$ WebP thumbnail | Header: `If-None-Match` (ETag) | Binary `image/webp` |
| `/api/v1/media/original/{id}` | `GET` | Stream original photo or $4\text{K}$ video | Header: `Range: bytes=0-...` (HTTP 206 Byte-Range) | Original file stream for full-screen view or download back to phone |
| `/api/v1/media/device-status` | `PATCH` | Record that phone deleted local copy ("Free Up Space") | `{ server_asset_ids: [...], is_deleted_on_device: true }` | `{ updated_count, ssd_copy_protected: true }` |
| `/api/v1/media/{id}/trash` | `POST` | Explicitly move SSD copy to `.trash` (requires user confirm) | `{ confirm_permanent_intent: true }` | `{ status: "MOVED_TO_SSD_TRASH", recoverable_until }` |

---

## 9. Windows 11 Periodic SSD Lifecycle & Mobile OS Edge-Case Mitigations

### A. Dynamic Drive-Letter Mount-Guard (`start-vault.ps1` & `stop-vault.ps1`)

On Windows 11, plugging in a USB flash drive before plugging in the external SSD can shift the SSD's drive letter from `E:` to `F:`. Hardcoding a drive letter in configuration files will break the server.

1. **Automatic Sentinel Drive Scanning (`start-vault.ps1`):**
   * The PowerShell launcher iterates through all mounted filesystem volumes (`Get-PSDrive -PSProvider FileSystem`) looking for `:\Memoir_SSD\.memoir_mounted.lock`.
   * If no drive contains `.memoir_mounted.lock`, it aborts with a clear message: `[ERROR] Memoir SSD not detected on any USB port. Please plug in the SSD first.`
   * Once found (e.g., `E:\Memoir_SSD`), it sets `$env:MEMOIR_SSD_ROOT = "E:\Memoir_SSD"`, enables the Windows Firewall outbound WAN block rule for `python.exe`, starts FastAPI (`uvicorn`), and starts the offline Expo server (`npx expo start --lan --offline`), printing a scannable QR code in the Windows Terminal.
2. **Safe SQLite WAL Checkpoint & NTFS Buffer Flush (`stop-vault.ps1`):**
   * When family members finish syncing, running `stop-vault.ps1` calls `POST /api/v1/system/shutdown` (which executes `PRAGMA wal_checkpoint(TRUNCATE);` and cleanly closes `memoir.db`), terminates the FastAPI and Expo processes, removes the temporary firewall rule, runs PowerShell's `Write-VolumeCache -DriveLetter $DriveLetter` to flush all Windows NTFS disk buffers to the SSD, and confirms: `[SAFE] You may now unplug the Memoir SSD.`

### B. Mobile OS Specific Edge Cases (iOS & Android)

1. **iOS Live Photos & `.HEIC` Preservation:**
   * iPhones capture Live Photos as two linked resources: a `.HEIC` still image and a $3\text{-second}$ `.MOV` video clip (`pairedVideoAsset`).
   * The React Native uploader extracts both files and links them via `live_photo_group_id` on the SSD so neither the photo nor the motion clip is lost when freeing up space on an iPhone.
2. **Foreground WakeLock During Monthly Catch-Up Sync:**
   * Both iOS and Android suspend background network sockets after $30\text{--}180\text{ seconds}$ if the screen locks.
   * When a user taps **"Start Catch-Up Sync"**, the app activates `expo-keep-awake` and displays an OLED-friendly dark progress overlay showing real-time $\text{MB/s}$ throughput, current photo/video thumbnail, and remaining time until $100\%$ completion.
3. **Offline Timeline Browsing When SSD Is Unplugged:**
   * Because every photo's $28\text{-byte}$ `thumbhash` is stored in the phone's local SQLite ledger (`local_asset_ledger`) and recently viewed $400\text{px}$ `.webp` thumbnails are cached locally on the device, family members can scroll their complete timeline and see which memories are safely archived on the SSD even during the weeks the SSD is unplugged.

---

## 10. Project Repository Structure & Antigravity Build Roadmap

To build this system cleanly in **Antigravity**, the project is organized as a single monorepo containing the Windows 11 PowerShell automation scripts, the Python FastAPI backend, and the React Native (Expo) mobile app.

### A. Monorepo Directory Tree

```
memoir/
├── blueprint.md                       # Master architectural specification
├── scripts/                           # Windows 11 Host Lifecycle & Build Scripts
│   ├── init-ssd.ps1                   # One-time setup: creates SSD folders, lockfile & keystore
│   ├── start-vault.ps1                # Mount-Guard check, Firewall lock, starts FastAPI + Expo
│   ├── stop-vault.ps1                 # Checkpoints SQLite WAL, flushes NTFS cache, stops servers
│   └── build-android-update.ps1       # Builds signed APK with SSD keystore -> \releases\
├── backend/                           # Windows 11 Native Python 3.12 + FastAPI Server
│   ├── pyproject.toml                 # Dependencies: fastapi, uvicorn, aiofiles, pillow-heif, zeroconf, argon2-cffi, qrcode
│   ├── app/
│   │   ├── main.py                    # FastAPI entry point, lifespan WAL init & mDNS startup
│   │   ├── config.py                  # Dynamic SSD path resolution via MEMOIR_SSD_ROOT
│   │   ├── database.py                # SQLite WAL connection pool & PRAGMA user_version migrations
│   │   ├── auth.py                    # Argon2id password verification & JWT token issuance
│   │   ├── mdns_service.py            # Zeroconf _memoir._tcp.local. multi-LAN broadcaster
│   │   ├── workers/
│   │   │   ├── media_processor.py     # ProcessPool: HEIC/JPEG -> 400px WebP, ThumbHash, EXIF
│   │   │   ├── video_processor.py     # FFmpeg d3d11va video frame extraction & duration probe
│   │   │   └── geo_resolver.py        # Offline GeoNames KD-Tree GPS -> City resolver
│   │   └── routers/
│   │       ├── system.py              # /ping, /version, /apk/download, /shutdown
│   │       ├── auth_routes.py         # /login, user & device registration
│   │       ├── sync.py                # /delta-check, /ledger-backup (GET & PUT)
│   │       ├── upload.py              # /init, /chunk/{id}, /complete/{id} resumable engine
│   │       └── media.py               # /timeline, /thumb/{id}, /original/{id}, /device-status
└── mobile/                            # React Native (Expo) Cross-Platform App (iOS & Android)
    ├── app.json                       # Expo config, media-library & install-packages permissions
    ├── package.json                   # expo-sqlite, expo-media-library, expo-file-system, @shopify/flash-list, expo-image, expo-keep-awake, expo-intent-launcher
    └── src/
        ├── db/
        │   ├── client_db.ts           # Local SQLite ledger init & PRAGMA user_version migrations
        │   └── ledger_queries.ts      # 5-state queries (PENDING, EXCLUDED, SYNCED, ARCHIVED)
        ├── services/
        │   ├── discovery.ts           # mDNS listener + /24 subnet sweep + QR pairing
        │   ├── scanner.ts             # PhotoKit / MediaStore incremental scanner & rule filter
        │   ├── sync_engine.ts         # Delta handshake + 8 MB resumable chunk uploader
        │   ├── space_freer.ts         # Verified SYNCED_BOTH deletion -> ARCHIVED_SERVER_ONLY
        │   └── apk_updater.ts         # Android LAN APK check, download, SHA-256 verify & install
        ├── screens/
        │   ├── TimelineScreen.tsx     # Google Photos-style 60fps FlashList grid (Local + SSD)
        │   ├── AlbumsRuleScreen.tsx   # Toggle Included/Excluded albums & manual overrides
        │   ├── SyncConsoleScreen.tsx  # Keep-awake live sync dashboard + "Free Up Space" button
        │   ├── MediaViewerModal.tsx   # Full-screen photo/video viewer & EXIF/Vault status sheet
        │   └── NetworkSetupScreen.tsx # Multi-network profiles, QR scanner & APK update banner
        └── components/
            ├── AssetGridTile.tsx      # Renders ThumbHash -> WebP + Sync/Excluded state badges
            └── UpdateBanner.tsx       # 1-Tap Android LAN APK update bar
```

### B. Step-by-Step Build Sequence for Antigravity

When prompting Antigravity to generate the project from this blueprint, execute in these $4$ modular phases:

* **Phase 1: Windows 11 SSD Initialization & Lifecycle Scripts (`/scripts`)**
  * Generate `init-ssd.ps1`, `start-vault.ps1`, and `stop-vault.ps1` with dynamic drive-letter discovery (`.memoir_mounted.lock`), Windows Firewall outbound WAN blocking, and SQLite WAL safe checkpointing.
* **Phase 2: FastAPI + SQLite WAL Backend & Media Worker Pool (`/backend`)**
  * Generate `database.py`, `config.py`, `mdns_service.py`, the `ProcessPoolExecutor` thumbnail/HEIC/FFmpeg workers, and all $5$ API routers (`system`, `auth`, `sync`, `upload`, `media`).
* **Phase 3: Mobile SQLite Ledger, Scanner & Resumable Sync Engine (`/mobile/src/db` & `/mobile/src/services`)**
  * Generate the client SQLite ledger, the 5-state Inclusion/Exclusion scanner, the $8\text{ MB}$ chunked uploader, the "Free Up Space" handler, and the Android LAN `.apk` auto-updater (`apk_updater.ts`).
* **Phase 4: Google Photos-Style UI & Build Packaging (`/mobile/src/screens` & `build-android-update.ps1`)**
  * Generate the `FlashList` unified timeline grid, album inclusion toggles, per-photo manual override action bar, and the `build-android-update.ps1` release compiler.