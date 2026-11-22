/**
 * API_AND_SCHEMA_CONTRACTS.md — Locked Data Contracts (Backend <-> Mobile)
 *
 * Every endpoint path, HTTP header, JSON property name, and SQLite column name
 * matches this specification character-for-character.
 */

// 1. Shared Enumeration Values
export type MediaType = 'PHOTO' | 'VIDEO';

export type DeviceOS = 'IOS' | 'ANDROID';

export type SyncState =
  | 'PENDING_SYNC'          // On phone, queued for SSD upload
  | 'EXCLUDED_LOCAL'        // Excluded via album rule or manual override; never uploaded
  | 'SYNCED_BOTH'           // Present on phone AND verified on SSD (Protected)
  | 'ARCHIVED_SERVER_ONLY'  // Deleted from phone to free space; safely locked on SSD
  | 'SERVER_TRASHED';       // Explicitly moved to SSD .trash folder by user

export type ManualOverride =
  | 'NONE'                  // Follows parent album's is_included rule
  | 'FORCE_INCLUDE'         // Backed up even if parent album is excluded
  | 'FORCE_EXCLUDE';        // Excluded even if parent album is included

// 2. Mandatory HTTP Headers
export interface MandatoryApiHeaders {
  Authorization?: string;     // Bearer <JWT>
  'X-App-Version': string;    // e.g. "1.0.0"
  'X-Device-OS': DeviceOS;    // "ANDROID" | "IOS"
  'X-Device-ID': string;      // Device UUID
  'X-Chunk-Index'?: string;   // 0-based chunk index
  'X-Chunk-SHA256'?: string;  // Hex SHA-256
}

// 3. Exact JSON Request & Response Payloads

// 3.1 GET /api/v1/system/ping
export interface SystemPingResponse {
  status: string;
  server_uuid: string;
  server_name: string;
  ssd_drive_root: string;
  ssd_free_bytes: number;
  ssd_total_bytes: number;
  api_port: number;
  expo_lan_url: string;
}

// 3.2 GET /api/v1/system/version
export interface SystemConfig {
  chunk_size_bytes: number;
  max_parallel_uploads: number;
  default_included_albums: string[];
}

export interface SystemVersionResponse {
  latest_apk_version: string;
  min_required_version: string;
  force_update: boolean;
  apk_available: boolean;
  apk_sha256: string;
  apk_size_bytes: number;
  changelog: string;
  config: SystemConfig;
}

// 3.3 POST /api/v1/auth/login & /api/v1/auth/register
export interface RegisterRequest {
  username: string;
  password: string;
  display_name: string;
  device_id: string;
  device_name: string;
  os_type: DeviceOS;
  app_version: string;
}

export interface LoginRequest {
  username: string;
  password: string;
  device_id: string;
  device_name: string;
  os_type: DeviceOS;
  app_version: string;
}

export interface LoginResponse {
  access_token: string;
  token_type: string;
  user_id: string;
  display_name: string;
  device_id: string;
  has_ledger_backup: boolean;
}

// 3.4 POST /api/v1/sync/delta-check
export interface DeltaCandidate {
  device_asset_id: string;
  sha256_hash: string;
  file_size_bytes: number;
}

export interface DeltaCheckRequest {
  candidates: DeltaCandidate[];
}

export interface AlreadyOnSSDAsset {
  device_asset_id: string;
  server_asset_id: string;
  sha256_hash: string;
  thumbhash: string;
}

export interface DeltaCheckResponse {
  already_on_ssd: AlreadyOnSSDAsset[];
  need_upload: string[];
}

// 3.5 POST /api/v1/upload/init
export interface UploadInitRequest {
  device_asset_id: string;
  sha256_hash: string;
  original_filename: string;
  mime_type: string;
  media_type: MediaType;
  file_size_bytes: number;
  width?: number | null;
  height?: number | null;
  duration_seconds?: number | null;
  captured_at: string;
  latitude?: number | null;
  longitude?: number | null;
  live_photo_group_id?: string | null;
  exif_json?: string | null;
}

export interface UploadInitResponse {
  upload_session_id: string;
  chunk_size_bytes: number;
  total_chunks: number;
  completed_chunks: number[];
}

// 3.6 PUT /api/v1/upload/chunk/{upload_session_id}
export interface UploadChunkResponse {
  upload_session_id: string;
  chunk_index: number;
  status: string;
}

// 3.7 POST /api/v1/upload/complete/{upload_session_id}
export interface UploadCompleteResponse {
  server_asset_id: string;
  sha256_hash: string;
  thumbhash: string;
  captured_at: string;
  location_city?: string | null;
  server_protection_lock: boolean;
}

// 3.8 PATCH /api/v1/media/device-status
export interface DeviceStatusUpdateRequest {
  server_asset_ids: string[];
  is_deleted_on_device: boolean;
}

export interface DeviceStatusUpdateResponse {
  updated_count: number;
  ssd_copy_protected: boolean;
}

// 3.9 PUT & GET /api/v1/sync/ledger-backup
export interface AlbumRuleBackup {
  album_id: string;
  album_title: string;
  is_included: number;
}

export interface ManualOverrideBackup {
  device_asset_id: string;
  sha256_hash: string;
  sync_state: SyncState;
  manual_override: ManualOverride;
}

export interface LedgerBackupPayload {
  device_id: string;
  updated_at: string;
  album_rules: AlbumRuleBackup[];
  manual_overrides: ManualOverrideBackup[];
}

// 3.10 Media Timeline & Retrieval
export interface TimelineItem {
  id: string;
  media_type: MediaType;
  captured_at: string;
  duration_seconds: number;
  thumbhash: string;
  location_city?: string | null;
  is_deleted_on_device: number;
}

export interface TimelineResponse {
  items: TimelineItem[];
  next_cursor?: string | null;
}

// 4. Standard Error Response Format
export interface ApiErrorResponse {
  error_code: string;
  message: string;
  recoverable: boolean;
}

// 5. Client Local Database Schema Models (memoir_client_ledger.db)
export interface LocalAssetLedgerRow {
  device_asset_id: string;
  sha256_hash: string | null;
  quick_signature: string;
  album_id: string;
  media_type: MediaType;
  filename: string;
  file_size_bytes: number;
  captured_at: number; // Unix epoch ms
  duration_seconds: number;
  sync_state: SyncState;
  manual_override: ManualOverride;
  server_asset_id: string | null;
  thumbhash: string | null;
  local_uri: string | null;
  is_shared?: number; // 0 = private, 1 = shared in shared album
  shared_album_item_id?: string | null;
  updated_at: number;
}

export interface AlbumSyncRuleRow {
  album_id: string;
  album_title: string;
  asset_count: number;
  is_included: number; // 0 or 1
  transfer_queued?: number; // 0 = not queued, 1 = queued for SSD transfer
}

export interface UploadChunkQueueRow {
  upload_session_id: string;
  device_asset_id: string;
  sha256_hash: string;
  total_size_bytes: number;
  chunk_size_bytes: number;
  total_chunks: number;
  last_completed_chunk: number;
  updated_at: number;
}

export interface TrustedNetworkProfile {
  id?: number;
  network_ssid: string;
  subnet_cidr: string;
  last_known_server_ip: string;
  auto_sync_enabled: number;
}

// Sync progress tracking event
export interface SyncProgressUpdate {
  activeSessionId?: string;
  currentAssetId?: string;
  currentFilename?: string;
  totalAssetsToSync: number;
  syncedAssetsCount: number;
  totalBytesToSync: number;
  syncedBytesCount: number;
  currentChunkIndex: number;
  totalChunksInAsset: number;
  speedMBps: number;
  isPaused: boolean;
  statusMessage: string;
}

// 6. User Profile & Shared Album Contracts
export interface UserProfileResponse {
  user_id: string;
  username: string;
  display_name: string;
  folder_name: string;
  created_at: string;
}

export interface SharedAlbumItem {
  shared_item_id: string;
  asset_id: string;
  media_type: MediaType;
  thumbhash: string;
  captured_at: string;
  duration_seconds: number;
  location_city: string | null;
  shared_by_user_id: string;
  shared_by_display_name: string;
  shared_by_folder_name: string;
  shared_at: string;
  is_removed: number;
}

export interface SharedAlbumResponse {
  items: SharedAlbumItem[];
  next_cursor: string | null;
}

export interface ShareAssetResponse {
  shared_item_id: string;
  asset_id: string;
  shared_at: string;
}

export interface TrashSharedItemResponse {
  status: string;
  shared_item_id: string;
  asset_id: string;
  recoverable_until: string;
}

export interface RestoreMediaResponse {
  status: string;
  asset_id: string;
}

export interface TrashedMediaItem {
  id: string;
  media_type: MediaType;
  captured_at: string;
  duration_seconds: number;
  thumbhash: string;
  trashed_at: string;
  trash_expires_at: string;
  days_remaining: number;
}

export interface TrashedMediaResponse {
  items: TrashedMediaItem[];
}

