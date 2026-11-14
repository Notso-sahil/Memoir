---
trigger: glob
globs: "**/mobile/**/*.ts, **/mobile/**/*.tsx, **/mobile/app.json"
description: "Mobile client invariants for Memoir: React Native (Expo), Expo Router, local SQLite ledger, FlashList timeline, and 1-Tap LAN APK updater."
---

# Memoir Mobile Client Rules (iOS Expo Go & Android APK)

1. **Strict Photo & Video Scope:** Only scan and sync `MediaType.photo` and `MediaType.video` via `expo-media-library`. Do not add document pickers or non-media file syncing.
2. **5-State Local Ledger Invariant:** Track every discovered asset in `memoir_client_ledger.db` using strictly these five states: `PENDING_SYNC`, `EXCLUDED_LOCAL`, `SYNCED_BOTH`, `ARCHIVED_SERVER_ONLY`, and `SERVER_TRASHED`.
3. **Safe Local Space Cleanup:** When freeing space on the device (`MediaLibrary.deleteAssetsAsync`), only delete assets already verified as `SYNCED_BOTH` on `E:\Memoir_SSD` and transition their local ledger state to `ARCHIVED_SERVER_ONLY`—never send a delete request to the server.
4. **High-Performance Timeline UI:** Use `@shopify/flash-list` and `expo-image` (with `thumbhash` placeholders) for the Google Photos-style timeline grid so thousands of thumbnails scroll smoothly without memory spikes.
5. **Multi-Network Discovery & WakeLock:** Discover the server dynamically via mDNS (`_memoir._tcp.local.`) with fallback to saved subnet profiles/QR pairing (never hardcode a single LAN IP), and activate `expo-keep-awake` during multi-gigabyte catch-up syncs.
6. **1-Tap LAN APK Auto-Updater (Android):** On startup, check `GET /api/v1/system/version`. When a newer Android `.apk` is available on the SSD, download it over LAN, verify its SHA-256 checksum, and launch the native Android Package Installer intent for an in-place upgrade that preserves `memoir_client_ledger.db`.
