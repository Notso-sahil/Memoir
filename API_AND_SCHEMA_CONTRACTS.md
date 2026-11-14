# API_AND_SCHEMA_CONTRACTS.md — Locked Data Contracts (Backend <-> Mobile)

> **PURPOSE:** This file eliminates integration bugs between the Python FastAPI backend (`/backend`) and the React Native TypeScript app (`/mobile`). Every endpoint path, HTTP header, JSON property name, and SQLite column name must match this specification character-for-character.

---

## 1. SHARED ENUMERATION VALUES (EXACT STRINGS)

Both Python (`enum.StrEnum`) and TypeScript (`type`) must use these exact string literals:

```typescript
// Media Types (Strictly Photos & Videos)
export type MediaType = 'PHOTO' | 'VIDEO';

// Device Operating Systems
export type DeviceOS = 'IOS' | 'ANDROID';

// 5-State Asset Sync Lifecycle (Client SQLite Ledger)
export type SyncState =
  | 'PENDING_SYNC'          // On phone, queued for SSD upload
  | 'EXCLUDED_LOCAL'        // Excluded via album rule or manual override; never uploaded
  | 'SYNCED_BOTH'           // Present on phone AND verified on SSD (Protected)
  | 'ARCHIVED_SERVER_ONLY'  // Deleted from phone to free space; safely locked on SSD
  | 'SERVER_TRASHED';       // Explicitly moved to SSD .trash folder by user

// Per-Asset Manual Inclusion/Exclusion Override
export type ManualOverride =
  | 'NONE'                  // Follows parent album's is_included rule
  | 'FORCE_INCLUDE'         // Backed up even if parent album is excluded
  | 'FORCE_EXCLUDE';        // Excluded even if parent album is included
```

---

## 2. MANDATORY HTTP HEADERS

Every request from the mobile app to the FastAPI server (`https://<lan_ip>:8443/api/v1/...` or `http://<lan_ip>:8443/api/v1/...`) must include:

| Header Name | Example Value | Required On | Description |
| :--- | :--- | :--- | :--- |
| `Authorization` | `Bearer eyJhbGci...` | All endpoints except `/system/ping`, `/system/version`, `/auth/login` | JWT access token issued by `/auth/login` |
| `X-App-Version` | `1.0.0` | All endpoints | Semantic version of the mobile app |
| `X-Device-OS` | `ANDROID` or `IOS` | All endpoints | Client operating system |
| `X-Device-ID` | `550e8400-e29b-...` | All authenticated endpoints | Registered device UUID |
| `X-Chunk-Index` | `0` | `PUT /api/v1/upload/chunk/{session_id}` | $0$-based index of the $8\text{ MB}$ chunk being uploaded |
| `X-Chunk-SHA256` | `9f86d081884c7d...` | `PUT /api/v1/upload/chunk/{session_id}` | Lowercase hex SHA-256 of the raw chunk payload |

---

## 3. EXACT JSON REQUEST & RESPONSE PAYLOADS

### 3.1 `GET /api/v1/system/ping`
* **Response (`200 OK`):**
```json
{
  "status": "ONLINE",
  "server_uuid": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
  "server_name": "Memoir-Windows11",
  "ssd_drive_root": "E:\\Memoir_SSD",
  "ssd_free_bytes": 845120495616,
  "ssd_total_bytes": 1000204886016,
  "api_port": 8443,
  "expo_lan_url": "exp://192.168.1.50:8082"
}
```

### 3.2 `GET /api/v1/system/version`
* **Response (`200 OK`):**
```json
{
  "latest_apk_version": "1.0.0",
  "min_required_version": "1.0.0",
  "force_update": false,
  "apk_available": true,
  "apk_sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  "apk_size_bytes": 44040192,
  "changelog": "Initial Memoir release",
  "config": {
    "chunk_size_bytes": 8388608,
    "max_parallel_uploads": 3,
    "default_included_albums": ["Camera", "Recents", "DCIM"]
  }
}
```

### 3.3 `POST /api/v1/auth/login`
* **Request Body:**
```json
{
  "username": "sahil",
  "password": "PlaintextPasswordOverLocalLAN",
  "device_id": "550e8400-e29b-41d4-a716-446655440000",
  "device_name": "Sahil Pixel 8",
  "os_type": "ANDROID",
  "app_version": "1.0.0"
}
```
* **Response (`200 OK`):**
```json
{
  "access_token": "eyJhbGciOiJIUzI1NiIs...",
  "token_type": "bearer",
  "user_id": "u1111111-2222-3333-4444-555555555555",
  "display_name": "Sahil",
  "device_id": "550e8400-e29b-41d4-a716-446655440000",
  "has_ledger_backup": true
}
```

### 3.4 `POST /api/v1/sync/delta-check`
* **Request Body:**
```json
{
  "candidates": [
    {
      "device_asset_id": "1000012345",
      "sha256_hash": "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae",
      "file_size_bytes": 4194304
    }
  ]
}
```
* **Response (`200 OK`):**
```json
{
  "already_on_ssd": [
    {
      "device_asset_id": "1000012345",
      "server_asset_id": "m9999999-8888-7777-6666-555555555555",
      "sha256_hash": "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae",
      "thumbhash": "1QcSHQRnh493V4dIh4eXh1h4kJUI"
    }
  ],
  "need_upload": []
}
```

### 3.5 `POST /api/v1/upload/init`
* **Request Body:**
```json
{
  "device_asset_id": "1000012346",
  "sha256_hash": "4b227777d4dd1fc61c6f884f48641d02b4d121d3fd328cb08b5531fcacdabf8a",
  "original_filename": "IMG_20261015_142011.HEIC",
  "mime_type": "image/heic",
  "media_type": "PHOTO",
  "file_size_bytes": 20971520,
  "width": 4032,
  "height": 3024,
  "duration_seconds": 0.0,
  "captured_at": "2026-10-15T14:20:11Z",
  "latitude": 19.0760,
  "longitude": 72.8777,
  "live_photo_group_id": null,
  "exif_json": "{\"Make\":\"Apple\",\"Model\":\"iPhone 15\"}"
}
```
* **Response (`200 OK`):**
```json
{
  "upload_session_id": "s7777777-6666-5555-4444-333333333333",
  "chunk_size_bytes": 8388608,
  "total_chunks": 3,
  "completed_chunks": [0]
}
```

### 3.6 `PUT /api/v1/upload/chunk/{upload_session_id}`
* **Headers:** `X-Chunk-Index: 1`, `X-Chunk-SHA256: <hex>`, `Content-Type: application/octet-stream`
* **Request Body:** Raw binary bytes of the chunk ($\le 8,388,608\text{ bytes}$).
* **Response (`200 OK`):**
```json
{
  "upload_session_id": "s7777777-6666-5555-4444-333333333333",
  "chunk_index": 1,
  "status": "WRITTEN"
}
```

### 3.7 `POST /api/v1/upload/complete/{upload_session_id}`
* **Response (`200 OK`):**
```json
{
  "server_asset_id": "m9999999-8888-7777-6666-555555555556",
  "sha256_hash": "4b227777d4dd1fc61c6f884f48641d02b4d121d3fd328cb08b5531fcacdabf8a",
  "thumbhash": "3PcNNYSFeXh/d3d0iHZoZ2g2cA==",
  "captured_at": "2026-10-15T14:20:11Z",
  "location_city": "Mumbai, Maharashtra",
  "server_protection_lock": true
}
```

### 3.8 `PATCH /api/v1/media/device-status` (When User Frees Up Phone Space)
* **Request Body:**
```json
{
  "server_asset_ids": [
    "m9999999-8888-7777-6666-555555555555",
    "m9999999-8888-7777-6666-555555555556"
  ],
  "is_deleted_on_device": true
}
```
* **Response (`200 OK`):**
```json
{
  "updated_count": 2,
  "ssd_copy_protected": true
}
```

### 3.9 `PUT /api/v1/sync/ledger-backup` & `GET /api/v1/sync/ledger-backup`
* **Payload Schema:**
```json
{
  "device_id": "550e8400-e29b-41d4-a716-446655440000",
  "updated_at": "2026-11-10T12:00:00Z",
  "album_rules": [
    { "album_id": "alb_1", "album_title": "Camera", "is_included": 1 },
    { "album_id": "alb_2", "album_title": "WhatsApp Video", "is_included": 0 }
  ],
  "manual_overrides": [
    {
      "device_asset_id": "1000099999",
      "sha256_hash": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "sync_state": "EXCLUDED_LOCAL",
      "manual_override": "FORCE_EXCLUDE"
    }
  ]
}
```

---

## 4. STANDARD ERROR RESPONSE FORMAT

All non-200 responses from FastAPI must follow this exact structure so the mobile app can display actionable error messages:

```json
{
  "error_code": "SSD_DISCONNECTED | CHUNK_HASH_MISMATCH | AUTH_EXPIRED | PROTECTION_LOCK_ACTIVE",
  "message": "Human-readable explanation of what went wrong.",
  "recoverable": true
}
```