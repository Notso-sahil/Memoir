# Memoir 💎
### Air-Gapped Multi-Network Family Photo & Video Vault

[![Version](https://img.shields.io/badge/version-2.6.5-blue.svg)](./API_AND_SCHEMA_CONTRACTS.md)
[![Platform](https://img.shields.io/badge/host-Windows%2011%20Native-0078D6.svg)](#)
[![Client](https://img.shields.io/badge/client-React%20Native%20%7C%20Expo%2058-000020.svg)](#)
[![Backend](https://img.shields.io/badge/backend-FastAPI%20%7C%20Python%203.12+-009688.svg)](#)
[![Privacy](https://img.shields.io/badge/privacy-100%25%20Air--Gapped%20Zero--Cloud-brightgreen.svg)](#)
[![License](https://img.shields.io/badge/license-Private%20Family%20Vault-lightgrey.svg)](#)

> **Memoir** is an on-demand, 100% private, zero-cloud family photo and video backup system with a modern Google Photos-style mobile UI. It stores $100\%$ of your photos, videos, database records, and thumbnails on an external USB 3.2 SSD—consuming **0 GB** on your laptop's internal hard drive. Zero bytes of media, metadata, or telemetry ever touch the internet.

---

## 📑 Table of Contents

1. [Architecture Overview](#1-architecture-overview)
2. [Hardware & Software Prerequisites](#2-hardware--software-prerequisites)
3. [External SSD Directory Layout](#3-external-ssd-directory-layout)
4. [Host Server Setup (Windows 11)](#4-host-server-setup-windows-11)
   - [Initial SSD Provisioning](#initial-ssd-provisioning)
   - [Starting the Vault Server](#starting-the-vault-server)
   - [Graceful Shutdown & Safe SSD Unplug](#graceful-shutdown--safe-ssd-unplug)
5. [Client Installation & Setup](#5-client-installation--setup)
   - [Android Installation (Release APK)](#android-installation-standalone-apk)
   - [iOS Installation (Expo Go)](#ios-installation-expo-go)
   - [Development Run (Metro Bundler)](#development-run-metro-bundler)
6. [Family Member Onboarding & Multi-User Accounts](#6-family-member-onboarding--multi-user-accounts)
7. [Core Features & User Guide](#7-core-features--user-guide)
   - [Unified 60fps Timeline & ThumbHash](#unified-60fps-timeline--thumbhash)
   - [Private Folders vs. Family Shared Album](#private-folders-vs-family-shared-album)
   - [Verified "Free Up Space" (Immutable 1-Way Archive)](#verified-free-up-space-immutable-1-way-archive)
   - [OLED Catch-Up Sync Console](#oled-catch-up-sync-console)
   - [1-Tap LAN APK Auto-Updater](#1-tap-lan-apk-auto-updater)
8. [Network Topologies & Air-Gap Enforcement](#8-network-topologies--air-gap-enforcement)
9. [Troubleshooting FAQ](#9-troubleshooting-faq)

---

## 1. Architecture Overview

Memoir is engineered for privacy, speed, and real-world family convenience. It operates on-demand every few weeks when you plug your external SSD into your Windows 11 laptop.

```mermaid
flowchart TD
    subgraph Private Local LAN / Wi-Fi / Laptop Hotspot
        PhoneA["📱 Sahil's Phone<br/>(Android APK)"]
        PhoneB["📱 Family Member's Phone<br/>(Android / iOS)"]
    end

    subgraph Windows 11 Host Laptop
        FW["🛡️ Windows Defender Firewall<br/>(Blocks Outbound WAN for Python)"]
        FastAPI["⚡ FastAPI Server<br/>(Port 8443 · Python 3.12+)"]
        Metro["📦 Expo Metro Bundler<br/>(Port 8082 · --lan --offline)"]
        Workers["⚙️ ProcessPool Workers<br/>(FFmpeg 4K / WebP / ThumbHash)"]
    end

    subgraph External SSD Drive: [Drive]:\Memoir_SSD\
        Lock[".memoir_mounted.lock (Mount-Guard)"]
        DB[("🗄️ memoir.db<br/>(SQLite WAL Mode)")]
        Storage["📁 storage/<br/>├── sahil/2026/11/...<br/>└── mom/2026/11/..."]
        Thumbs["🖼️ cache/thumbs_webp/"]
        Releases["📦 releases/memoir-latest.apk"]
        Keystore["🔑 config/keystore/"]
    end

    PhoneA <-->|HTTP/2 Streaming & Resumable Chunks| FastAPI
    PhoneB <-->|HTTP/2 Streaming & Resumable Chunks| FastAPI
    PhoneB -.->|Metro Live Bundle (iOS)| Metro
    FastAPI --> FW
    FastAPI --> Workers
    FastAPI <-->|Native USB 3.2 (500 MB/s)| DB
    FastAPI <-->|Chunk Assembly & WebP Stream| Storage
    Workers --> Thumbs
```

### Core Invariants
* **100% Air-Gapped:** Zero external telemetry, no Firebase, no Sentry, no Google Analytics, no CDN font calls.
* **One-Way Protection (`server_protection_lock = 1`):** Deleting photos from a phone gallery or tapping "Free Up Space" **NEVER** deletes files on the SSD.
* **Dynamic Drive Discovery:** Never hardcodes drive letters (`E:\` or `D:\`); discovers the SSD dynamically via `.memoir_mounted.lock`.
* **Zero Laptop Drive Usage:** All media, previews, database records, and Git mirrors live entirely on the external SSD.

---

## 2. Hardware & Software Prerequisites

### Host PC Requirements
* **Operating System:** Windows 11 (64-bit).
* **Python:** Python 3.12 or newer installed.
* **Node.js:** Node.js v20.x or newer with npm.
* **FFmpeg:** `ffmpeg.exe` and `ffprobe.exe` installed and available on your system `PATH`.
* **PowerShell:** Windows PowerShell 5.1 or PowerShell 7+ with script execution enabled (`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`).

### External Storage Requirements
* **External SSD:** Fast USB 3.0 / 3.1 / 3.2 external SSD (500 MB/s or NVMe recommended) formatted with **NTFS** or **exFAT**.
* Minimum capacity: 500 GB to 2 TB depending on family photo/video collection size.

---

## 3. External SSD Directory Layout

When initialized, Memoir creates the following self-contained directory tree on your SSD root:

```text
[Drive]:\Memoir_SSD\
├── .memoir_mounted.lock            # Hardware Mount-Guard Sentinel file
├── config\
│   ├── server_identity.json        # Vault UUID, mDNS service name, JWT secret
│   ├── git_backup\memoir.git\      # Bare Git mirror repository of all code
│   └── keystore\
│       └── memoir-release.keystore # Persistent Android release signing keystore
├── database\
│   ├── memoir.db                   # SQLite WAL primary database (Schema v2)
│   ├── memoir.db-wal               # Write-Ahead Log
│   └── ledger_backups\             # Mobile client ledger JSON backup copies
├── storage\                        # Private immutable photo/video master archive
│   ├── sahil\YYYY\MM\              # Sahil's personal private folder
│   └── mom\YYYY\MM\                # Mom's personal private folder
├── cache\
│   ├── thumbs_webp\                # Fast 400px WebP thumbnails for 60fps grid
│   └── preview_720p\               # Transcoded 720p H.264 video previews
├── releases\
│   ├── memoir-latest.apk           # Compiled release APK for 1-Tap LAN auto-updates
│   └── version.json                # Release manifest, SHA-256 hash, and config
├── staging\
│   ├── chunks\                     # Resumable 8 MB chunk upload session slices
│   └── server_pids.json            # Running process IDs for safe shutdown
└── .trash\                         # 30-day grace recovery folder for intentional deletions
```

---

## 4. Host Server Setup (Windows 11)

### Initial SSD Provisioning
*Run once when first setting up your external SSD:*

1. Plug your external SSD into your Windows 11 laptop. Note its drive letter (e.g., `D:`).
2. Open PowerShell as Administrator in the repository root:
   ```powershell
   Set-Location "c:\Users\elite\Desktop\Memoir"
   .\scripts\init-ssd.ps1 -TargetDrive "D"
   ```
   *This initializes the `.memoir_mounted.lock` sentinel, creates all storage directories, generates the Android release signing keystore, and mirrors the Git repository to the SSD.*

3. Set up the Python virtual environment (if not already built):
   ```powershell
   python -m venv backend\.venv
   .\backend\.venv\Scripts\pip install -r backend\requirements.txt
   ```

---

### Starting the Vault Server

Whenever you want to back up photos, plug in your SSD and run:

```powershell
.\scripts\start-vault.ps1
```

#### What `start-vault.ps1` does automatically:
1. **Scans drives** dynamically for `.memoir_mounted.lock` and sets `$env:MEMOIR_SSD_ROOT`.
2. **Resolves Python:** Automatically selects `backend\.venv\Scripts\python.exe` with all dependencies.
3. **Applies Hardware Firewall Isolation:** Creates a Windows Defender Firewall rule blocking outbound WAN internet access for `python.exe` (guaranteeing zero external telemetry).
4. **Discovers Local LAN IP:** Prints your PC's active Wi-Fi and hotspot endpoints.
5. **Starts Backend:** Launches FastAPI on port `8443` and validates health via `GET /api/v1/system/ping`.
6. **Starts Bundler:** Launches Expo Metro bundler on port `8082` with `--lan --offline`.

#### Optional Parameters:
```powershell
.\scripts\start-vault.ps1 -Port 8443 -ExpoPort 8082     # Custom ports
.\scripts\start-vault.ps1 -SkipFirewall                 # Non-admin terminal
.\scripts\start-vault.ps1 -SkipExpo                     # Backend only without Expo
.\scripts\start-vault.ps1 -DryRun                       # Test drive and path resolution
```

---

### Graceful Shutdown & Safe SSD Unplug

**CRITICAL:** Never abruptly yank the USB cable. Always shut down gracefully:

```powershell
.\scripts\stop-vault.ps1
```

#### What `stop-vault.ps1` does:
1. Calls `POST /api/v1/system/shutdown` to trigger an immediate **SQLite WAL Checkpoint (TRUNCATE)**, writing all memory buffers to `memoir.db`.
2. Gracefully stops background FastAPI and Expo processes recorded in `staging\server_pids.json`.
3. Removes the temporary Windows Defender Firewall rule.
4. Flushes Windows disk write buffers and outputs: `[SAFE TO UNPLUG]`.

---

## 5. Client Installation & Setup

### Android Installation (Standalone APK)

The standalone APK is the recommended deployment for Android family members.

#### Method 1: Building & Installing the Release APK
1. Ensure Android SDK / Java JDK is installed on your PC.
2. Build the signed release APK directly onto the SSD:
   ```powershell
   .\scripts\build-android-update.ps1 -Increment patch
   ```
   *This compiles the native Android project with Gradle, signs it using the SSD keystore, computes its SHA-256 digest, copies it to `releases\memoir-latest.apk`, and updates `version.json`.*
3. Copy `[Drive]:\Memoir_SSD\releases\memoir-latest.apk` to family phones via USB cable, or have them download it over Wi-Fi from:
   ```text
   http://<YOUR_PC_LAN_IP>:8443/api/v1/system/apk/download
   ```
4. Tap the APK on the phone to install (allow "Install from Unknown Sources").

#### Method 2: Running via Expo Go (Development)
If you prefer running directly through Expo without compiling an APK:
1. Install **Expo Go** from Google Play Store.
2. Ensure the phone is connected to the same Wi-Fi or laptop hotspot.
3. Open Expo Go and enter the Metro URL: `exp://<YOUR_PC_LAN_IP>:8082`.

---

### iOS Installation (Expo Go)

Due to Apple's app distribution model, Memoir runs seamlessly on iPhones without a Mac via **Expo Go**:

1. Install **Expo Go** from the iOS App Store.
2. Connect your iPhone to the same home Wi-Fi network or your Windows 11 laptop hotspot.
3. Open **Camera** on your iPhone and scan the QR code printed in the terminal by `start-vault.ps1` (or enter `exp://<YOUR_PC_LAN_IP>:8082` in Expo Go).
4. When prompted:
   - Allow **"Local Network"** permission (required to discover the vault).
   - Allow **"Full Access to Photos"** (required for background thumbnailing and backup).

---

### Development Run (Metro Bundler)

To run the mobile application in development mode with live TypeScript reload:
```powershell
cd mobile
npx expo start --lan --offline
```

---

## 6. Family Member Onboarding & Multi-User Accounts

Memoir supports multi-user family accounts out of the box. Each family member has their own credentials and private SSD directory (`storage/<username>/`).

### Method A: Host Administration CLI (`scripts/manage-users.ps1` — Recommended)
You can manage all family accounts directly from Windows PowerShell using the administrative manager:

#### Interactive Menu Mode
Simply run the script with no arguments to launch the interactive manager:
```powershell
.\scripts\manage-users.ps1
```
This opens an easy 5-option interactive menu:
```text
  [1] List all registered family members
  [2] Add a new family member account
  [3] Remove a family member account
  [4] Reset a family member's password
  [5] Exit
```

#### Direct CLI Commands
You can also run automated single-line commands:

* **List all users & storage usage:**
  ```powershell
  .\scripts\manage-users.ps1 -Action List
  ```
  *(Displays Username, Display Name, Folder, Media Count, Storage Used in MB, Device Count, and Creation Date).*

* **Add a new family member:**
  ```powershell
  .\scripts\manage-users.ps1 -Action Add -Username "sahil" -Password "YourPassword123" -DisplayName "Sahil"
  ```
  *(Creates the account in `memoir.db` and immediately provisions `[Drive]:\Memoir_SSD\storage\sahil`).*

* **Remove an unnecessary user:**
  ```powershell
  .\scripts\manage-users.ps1 -Action Remove -Username "sarah_test" -DeleteStorage
  ```
  *(Deletes user record, unlinks devices/media, and permanently purges their storage directory).*

* **Reset a family member's password:**
  ```powershell
  .\scripts\manage-users.ps1 -Action SetPassword -Username "sahil" -Password "NewSecurePassword456"
  ```

---

### Method B: Self-Registration from Mobile App
1. The family member connects their phone to your home Wi-Fi or laptop hotspot.
2. Open the Memoir app. The vault LAN IP will auto-populate in the server field.
3. Tap the **"Join Vault"** tab at the top of the login card.
4. Fill in:
   - **Your Name / Display Name:** e.g., `Sahil`, `Mom`, `Neha`
   - **Username:** e.g., `sahil`, `mom` (lowercase alphanumeric)
   - **Password:** A chosen family password
   - **Device Name:** e.g., `Sahil Pixel 8`
5. Tap **"Join Family Vault"**.
   - Their private SSD folder `storage/<username>/` is created instantly.
   - A unique persistent device UUID is generated and saved in `expo-secure-store`.
   - The user is logged in immediately.

---

### 🔒 Password Security & Argon2id Hashing
Memoir treats family privacy with bank-grade security:
* **Zero Plaintext Passwords:** Passwords are never stored on disk, never logged, and never returned in API payloads.
* **One-Way Argon2id Hashing:** When an account is created or updated, the password is encrypted using Argon2id with a unique cryptographic salt (`m=65536, t=3, p=4`).
* **Non-Reversible:** In the database `memoir.db`, the column `password_hash` stores strings like `$argon2id$v=19$m=65536,t=3,p=4$...`. It is mathematically impossible to reverse or decrypt this back into the original plaintext password.

---

## 7. Core Features & User Guide

### Unified 60fps Timeline, Multi-Select & Deduplication
* **Responsive Grid:** Uses `@shopify/flash-list` with dynamic column sizing (3 columns on phones up to 6 columns on iPads/tablets) grouped by date.
* **Drag-to-Select & Multi-Select Toolbar:** Long-press or tap **Select** to drag-select ranges and batch **Transfer to SSD**, **Save to Device**, or **Delete / Free Up Space**.
* **Zero Gray Boxes:** Displays instant 28-byte **ThumbHash** blur placeholders while full 400px WebP thumbnails load from cache.
* **End-to-End SHA-256 Deduplication:** Prevents duplicate uploads and duplicate SSD storage across pick-time ingestion, local SQLite ledger, and server `upload/init` (`409 Conflict` handling).
* **Resilient Pruning & Recently Deleted:** Automatically prunes deleted device assets (with direct filesystem fallback for Android Expo Go) and provides a **30-day Recently Deleted** recovery vault with instant ThumbHash + thumbnail previews.
* **Indicators:** Visual badges display the status of each photo:
  - `✓` (Green): **SYNCED_BOTH** (Verified on SSD and present on device).
  - `SSD` (Cyan): **ARCHIVED_SERVER_ONLY** (Safely stored on SSD; freed from phone).
  - `⏱` (Yellow): **PENDING_SYNC** (Queued for upload).
  - `✕` (Gray): **EXCLUDED_LOCAL** (Excluded via album rule).

### Private Folders vs. Family Shared Album
* **Private Folders:** Every photo uploaded goes strictly into the user's private SSD folder (`storage/<username>/YYYY/MM/`). Other family members cannot see these photos.
* **Family Shared Album:**
  - Long-press any photo in your private folder or timeline and tap **"Share to Shared Album"**.
  - A relational reference is created in `shared_album_items`.
  - The photo appears in the **"Shared"** tab for all family members with a badge showing who contributed it (e.g., *Joseph's Photos*).
  - **Invariant:** The physical file never moves from the owner's private folder. Unsharing removes it from the shared tab without affecting the original file.

### Verified "Free Up Space" (Immutable 1-Way Archive)
When phone storage runs low:
1. Open the **Sync** tab and view the reclaimable space preview.
2. Tap **"Free Up Space"**.
3. Memoir calls `MediaLibrary.deleteAssetsAsync()` on the phone for assets verified with `SYNCED_BOTH`.
4. Transitions the local ledger to `ARCHIVED_SERVER_ONLY`.
5. **IMMUTABLE ARCHIVE GUARANTEE:** The server database flag `server_protection_lock = 1` prevents any server-side deletion. Your photos remain 100% permanently preserved on the SSD.
6. **Restore to Phone:** At any time, tap an archived photo in the viewer and select **"Save to Phone"** to download the original back to your device gallery.

### OLED Catch-Up Sync Console
* **Resumable 8 MB Slices:** Large 4K videos upload in 8 MB chunks with SHA-256 validation per chunk. If Wi-Fi drops, uploads resume from the exact byte where they stopped.
* **Foreground Keep-Awake:** Uses `expo-keep-awake` wakelocks to prevent the screen from sleeping during multi-gigabyte transfers.
* **Live Speedometer:** Displays real-time transfer throughput (MB/s) and remaining item counts.

### 1-Tap LAN APK Auto-Updater
* When a new version is built (`build-android-update.ps1`), an update banner appears in the mobile app header.
* Tap **"Download & Install Update"**. The app downloads the APK over Wi-Fi, verifies its SHA-256 hash, and launches Android's package installer with zero manual APK copying.

---

## 8. Network Topologies & Air-Gap Enforcement

### Topology 1: Home Wi-Fi Router
* Connect your Windows 11 laptop and family phones to the same home Wi-Fi network.
* Memoir broadcasts its service via mDNS (`_memoir._tcp.local.`).
* If router **AP Client Isolation** is enabled on guest networks, Memoir's built-in **Tier 3 Subnet Sweep** automatically scans the `/24` subnet (`192.168.x.1–254`) in parallel chunks to find the vault.

### Topology 2: Windows 11 Mobile Hotspot (Zero Router Needed)
* Ideal for family vacations or remote cabins with no internet:
  1. Open Windows 11 Settings $\rightarrow$ Network & Internet $\rightarrow$ **Mobile Hotspot**.
  2. Turn Hotspot **ON**.
  3. Have family phones connect to your laptop's hotspot network.
  4. Launch `start-vault.ps1`. The vault works at maximum local Wi-Fi speeds with zero internet required.

---

## 9. Troubleshooting FAQ

### 1. "Memoir SSD lockfile not found"
* **Cause:** The external SSD is not plugged in, or the drive letter changed.
* **Fix:** Ensure the SSD is firmly plugged into a USB port. Verify that `[Drive]:\Memoir_SSD\.memoir_mounted.lock` exists. If needed, re-run `.\scripts\init-ssd.ps1 -TargetDrive <letter>`.

### 2. Mobile App Shows "Connecting to Vault..." / Blank Server URL
* **Cause:** Phone is on a different Wi-Fi network or cellular data.
* **Fix:** 
  1. Verify the phone is on the exact same Wi-Fi network or laptop hotspot as the PC.
  2. Check the IP address printed by `start-vault.ps1` (e.g., `http://192.168.1.50:8443`).
  3. You can manually type the server address into the vault address input on the login screen.

### 3. "Firewall configuration skipped"
* **Cause:** PowerShell was opened without Administrator rights.
* **Fix:** Right-click PowerShell and choose **"Run as Administrator"** before running `start-vault.ps1` to ensure hardware WAN isolation rules are applied.

### 4. Running Backend Tests
To run the full backend automated test suite:
```powershell
.\backend\.venv\Scripts\pytest backend\tests -v
```

### 5. Running TypeScript Verification
To check mobile TypeScript typings and contracts:
```powershell
cd mobile
npx tsc --noEmit
```

---

## 📄 License & Safety Notice

* **Project:** Memoir (Air-Gapped Family Vault)
* **Maintainer:** Sahil & Family
* **Security Notice:** Do not connect this server to external WAN ports or public reverse proxies. Memoir is engineered strictly for air-gapped RFC 1918 private local-LAN usage.
