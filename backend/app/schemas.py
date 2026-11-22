"""Locked Pydantic V2 Schemas for Memoir API (Backend <-> Mobile)."""

from enum import StrEnum

from pydantic import BaseModel, ConfigDict, Field


class DeviceOS(StrEnum):
    IOS = "IOS"
    ANDROID = "ANDROID"


class MediaType(StrEnum):
    PHOTO = "PHOTO"
    VIDEO = "VIDEO"


class SyncState(StrEnum):
    PENDING_SYNC = "PENDING_SYNC"
    EXCLUDED_LOCAL = "EXCLUDED_LOCAL"
    SYNCED_BOTH = "SYNCED_BOTH"
    ARCHIVED_SERVER_ONLY = "ARCHIVED_SERVER_ONLY"
    SERVER_TRASHED = "SERVER_TRASHED"


class ManualOverride(StrEnum):
    NONE = "NONE"
    FORCE_INCLUDE = "FORCE_INCLUDE"
    FORCE_EXCLUDE = "FORCE_EXCLUDE"


class ErrorResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    error_code: str
    message: str
    recoverable: bool = True


# Auth Schemas
class RegisterRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    username: str = Field(..., min_length=3, max_length=20, pattern=r"^[a-zA-Z0-9_]+$")
    password: str = Field(..., min_length=4)
    display_name: str = Field(..., min_length=1, max_length=50)
    device_id: str
    device_name: str
    os_type: DeviceOS
    app_version: str


class LoginRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    username: str
    password: str
    device_id: str
    device_name: str
    os_type: DeviceOS
    app_version: str


class LoginResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    access_token: str
    token_type: str = "bearer"
    user_id: str
    display_name: str
    device_id: str
    has_ledger_backup: bool


class TokenPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    sub: str  # user_id
    username: str
    device_id: str
    exp: int


# System Schemas
class SystemPingResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    status: str = "ONLINE"
    server_uuid: str
    server_name: str
    ssd_drive_root: str
    ssd_free_bytes: int
    ssd_total_bytes: int
    api_port: int
    expo_lan_url: str


class SystemConfigSchema(BaseModel):
    model_config = ConfigDict(extra="ignore")
    chunk_size_bytes: int = 8388608
    max_parallel_uploads: int = 3
    default_included_albums: list[str] = ["Camera", "Recents", "DCIM"]


class SystemVersionResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    latest_apk_version: str
    min_required_version: str
    force_update: bool = False
    apk_available: bool = False
    apk_sha256: str = ""
    apk_size_bytes: int = 0
    changelog: str = "Initial Memoir release"
    config: SystemConfigSchema = Field(default_factory=SystemConfigSchema)


# Sync & Delta Check Schemas
class CandidateAsset(BaseModel):
    model_config = ConfigDict(extra="ignore")
    device_asset_id: str
    sha256_hash: str
    file_size_bytes: int


class DeltaCheckRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    candidates: list[CandidateAsset]


class ExistingAssetInfo(BaseModel):
    model_config = ConfigDict(extra="ignore")
    device_asset_id: str
    server_asset_id: str
    sha256_hash: str
    thumbhash: str


class DeltaCheckResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    already_on_ssd: list[ExistingAssetInfo] = []
    need_upload: list[str] = []


# Upload Schemas
class UploadInitRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    device_asset_id: str
    sha256_hash: str
    original_filename: str
    mime_type: str
    media_type: MediaType
    file_size_bytes: int
    width: int | None = None
    height: int | None = None
    duration_seconds: float = 0.0
    captured_at: str
    latitude: float | None = None
    longitude: float | None = None
    live_photo_group_id: str | None = None
    exif_json: str | None = None


class UploadInitResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    upload_session_id: str
    chunk_size_bytes: int = 8388608
    total_chunks: int
    completed_chunks: list[int] = []


class ChunkUploadResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    upload_session_id: str
    chunk_index: int
    status: str = "WRITTEN"


class UploadCompleteResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    server_asset_id: str
    sha256_hash: str
    thumbhash: str
    captured_at: str
    location_city: str | None = None
    server_protection_lock: bool = True


# Device Status & Space Freer Schemas
class DeviceStatusUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    server_asset_ids: list[str]
    is_deleted_on_device: bool = True


class DeviceStatusUpdateResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    updated_count: int
    ssd_copy_protected: bool = True


# Ledger Backup Schemas
class AlbumRule(BaseModel):
    model_config = ConfigDict(extra="ignore")
    album_id: str
    album_title: str
    is_included: int


class ManualOverrideEntry(BaseModel):
    model_config = ConfigDict(extra="ignore")
    device_asset_id: str
    sha256_hash: str
    sync_state: SyncState
    manual_override: ManualOverride


class LedgerBackupPayload(BaseModel):
    model_config = ConfigDict(extra="ignore")
    device_id: str
    updated_at: str
    album_rules: list[AlbumRule]
    manual_overrides: list[ManualOverrideEntry]


# Timeline Item
class TimelineItem(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str
    media_type: MediaType
    captured_at: str
    duration_seconds: float = 0.0
    thumbhash: str
    location_city: str | None = None
    is_deleted_on_device: int = 0


class TimelineResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    items: list[TimelineItem]
    next_cursor: str | None = None


# Profile & User Schemas
class UserProfileResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    user_id: str
    username: str
    display_name: str
    folder_name: str
    created_at: str


class UpdateProfileRequest(BaseModel):
    model_config = ConfigDict(extra="ignore")
    display_name: str = Field(min_length=1, max_length=50)


# Shared Album Schemas
class SharedAlbumItem(BaseModel):
    model_config = ConfigDict(extra="ignore")
    shared_item_id: str
    asset_id: str
    media_type: MediaType
    thumbhash: str
    captured_at: str
    duration_seconds: float = 0.0
    location_city: str | None = None
    shared_by_user_id: str
    shared_by_display_name: str
    shared_by_folder_name: str
    shared_at: str
    is_removed: int = 0


class SharedAlbumResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    items: list[SharedAlbumItem]
    next_cursor: str | None = None


class ShareAssetResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    shared_item_id: str
    asset_id: str
    shared_at: str


class TrashSharedItemResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    status: str
    shared_item_id: str
    asset_id: str
    recoverable_until: str


class RestoreMediaResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    status: str
    asset_id: str


# Trashed Media Schemas
class TrashedMediaItem(BaseModel):
    model_config = ConfigDict(extra="ignore")
    id: str
    media_type: MediaType
    captured_at: str
    duration_seconds: float = 0.0
    thumbhash: str
    trashed_at: str
    trash_expires_at: str
    days_remaining: int


class TrashedMediaResponse(BaseModel):
    model_config = ConfigDict(extra="ignore")
    items: list[TrashedMediaItem]
