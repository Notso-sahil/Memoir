---
name: build-memoir-apk
description: Increments the Android version, builds a signed release APK using the Memoir SSD keystore, computes SHA-256, copies to E:\Memoir_SSD\releases\, and updates version.json for the 1-Tap LAN auto-updater.
---

# /build-memoir-apk — Memoir Android APK Build & Publish Skill

## Pre-Flight Checks

1. Verify `E:\Memoir_SSD\.memoir_mounted.lock` exists. If missing → **STOP** and ask user to plug in the SSD.
2. Verify `E:\Memoir_SSD\config\keystore\memoir-release.keystore` exists. If missing → **STOP** and report the missing keystore.
3. Read current `mobile/app.json` → extract `version` (semantic) and `android.versionCode` (integer).

## Build Steps

4. Increment `android.versionCode` by 1 in `mobile/app.json`. Optionally prompt user to increment semantic `version`.
5. Run `.\scripts\build-android-update.ps1` to compile the release APK via Gradle (`assembleRelease`) signed with the SSD keystore.

## Publish Steps

6. Compute SHA-256 of the generated APK:
   ```powershell
   $hash = (Get-FileHash -Algorithm SHA256 ".\mobile\android\app\build\outputs\apk\release\app-release.apk").Hash.ToLower()
   ```
7. Copy APK to SSD:
   ```powershell
   Copy-Item ".\mobile\android\app\build\outputs\apk\release\app-release.apk" `
             "E:\Memoir_SSD\releases\memoir-latest.apk" -Force
   ```
8. Update `E:\Memoir_SSD\releases\version.json`:
   ```json
   {
     "latest_apk_version": "<new_version>",
     "apk_sha256": "<sha256_hash>",
     "apk_size_bytes": <file_size>,
     "changelog": "<user-provided or auto-generated>",
     "built_at": "<ISO-8601 timestamp>"
   }
   ```
9. Verify `GET /api/v1/system/version` returns the updated version and SHA-256 checksum.

## Completion

Report: APK version, SHA-256 hash, SSD path, and verification result.
