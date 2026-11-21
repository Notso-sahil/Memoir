"""Memoir SQLite WAL Database Engine & Schema Migrations."""

import logging
import sqlite3
from collections.abc import Generator
from contextlib import contextmanager
from pathlib import Path

from app.config import get_settings

logger = logging.getLogger("memoir.database")

TARGET_SCHEMA_VERSION = 3

MIGRATION_V1_SQL = """
-- Memoir Server Schema Version 1
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT UNIQUE NOT NULL,
    display_name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    storage_quota_bytes INTEGER DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS devices (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_name TEXT NOT NULL,
    os_type TEXT NOT NULL CHECK(os_type IN ('IOS', 'ANDROID')),
    app_version TEXT NOT NULL,
    last_sync_at TEXT,
    ledger_backup_updated_at TEXT
);

CREATE TABLE IF NOT EXISTS trusted_networks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    network_ssid TEXT NOT NULL,
    subnet_cidr TEXT NOT NULL,
    last_known_server_ip TEXT NOT NULL,
    auto_sync_enabled INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS media_assets (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    uploaded_by_device_id TEXT REFERENCES devices(id),
    sha256_hash TEXT NOT NULL,
    device_asset_id TEXT NOT NULL,
    live_photo_group_id TEXT,
    media_type TEXT NOT NULL CHECK(media_type IN ('PHOTO', 'VIDEO')),
    original_filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_size_bytes INTEGER NOT NULL,
    width INTEGER,
    height INTEGER,
    duration_seconds REAL DEFAULT 0,
    disk_rel_path TEXT NOT NULL,
    thumb_rel_path TEXT NOT NULL,
    thumbhash TEXT NOT NULL,
    captured_at TEXT NOT NULL,
    location_city TEXT,
    latitude REAL,
    longitude REAL,
    exif_json TEXT,
    is_deleted_on_device INTEGER DEFAULT 0,
    server_protection_lock INTEGER DEFAULT 1,
    is_trashed INTEGER DEFAULT 0,
    trashed_at TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(user_id, sha256_hash)
);

CREATE INDEX IF NOT EXISTS idx_media_user_sha256 ON media_assets(user_id, sha256_hash);
CREATE INDEX IF NOT EXISTS idx_media_user_captured ON media_assets(user_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS idx_media_user_trashed ON media_assets(user_id, is_trashed);

CREATE TABLE IF NOT EXISTS upload_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
    device_asset_id TEXT NOT NULL,
    sha256_hash TEXT NOT NULL,
    original_filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    media_type TEXT NOT NULL CHECK(media_type IN ('PHOTO', 'VIDEO')),
    file_size_bytes INTEGER NOT NULL,
    width INTEGER,
    height INTEGER,
    duration_seconds REAL DEFAULT 0,
    captured_at TEXT NOT NULL,
    latitude REAL,
    longitude REAL,
    live_photo_group_id TEXT,
    exif_json TEXT,
    chunk_size_bytes INTEGER NOT NULL DEFAULT 8388608,
    total_chunks INTEGER NOT NULL,
    completed_chunks_json TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'IN_PROGRESS' CHECK(status IN ('IN_PROGRESS', 'COMPLETED', 'ABORTED')),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_upload_sessions_user_status ON upload_sessions(user_id, status);
"""

MIGRATION_V2_SQL = """
-- Memoir Server Schema Version 2: Private Folders & Shared Albums
ALTER TABLE users ADD COLUMN folder_name TEXT NOT NULL DEFAULT '';

ALTER TABLE media_assets ADD COLUMN is_shared INTEGER NOT NULL DEFAULT 0;
ALTER TABLE media_assets ADD COLUMN shared_at TEXT;
CREATE INDEX IF NOT EXISTS idx_media_is_shared ON media_assets(is_shared);

CREATE TABLE IF NOT EXISTS shared_album_items (
    id TEXT PRIMARY KEY,
    media_asset_id TEXT NOT NULL REFERENCES media_assets(id) ON DELETE CASCADE,
    shared_by_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    shared_at TEXT NOT NULL,
    is_removed INTEGER NOT NULL DEFAULT 0,
    removed_at TEXT,
    removed_by_user_id TEXT REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_shared_album_active ON shared_album_items(is_removed, shared_at DESC);
CREATE INDEX IF NOT EXISTS idx_shared_album_asset ON shared_album_items(media_asset_id);
CREATE INDEX IF NOT EXISTS idx_shared_album_user ON shared_album_items(shared_by_user_id);

-- One-time backfill: set folder_name for existing users
UPDATE users SET folder_name = username WHERE folder_name = '' OR folder_name IS NULL;
"""

MIGRATION_V3_SQL = """
-- Memoir Server Schema Version 3: Shared Album Trash with 30-Day Auto-Purge
ALTER TABLE media_assets ADD COLUMN trash_expires_at TEXT;
CREATE INDEX IF NOT EXISTS idx_media_trash_expires ON media_assets(trash_expires_at);
"""


def _configure_connection(conn: sqlite3.Connection) -> None:
    """Enforces Memoir WAL high-concurrency connection pragmas."""
    conn.row_factory = sqlite3.Row
    cursor = conn.cursor()
    cursor.execute("PRAGMA journal_mode = WAL;")
    cursor.execute("PRAGMA synchronous = NORMAL;")
    cursor.execute("PRAGMA mmap_size = 268435456;")  # 256 MB memory-mapped I/O
    cursor.execute("PRAGMA cache_size = -64000;")    # 64 MB page cache
    cursor.execute("PRAGMA busy_timeout = 5000;")    # 5s lock wait tolerance
    cursor.execute("PRAGMA foreign_keys = ON;")
    cursor.close()


@contextmanager
def get_db_connection(db_path: Path | None = None) -> Generator[sqlite3.Connection, None, None]:
    """Yields a configured SQLite connection with WAL pragmas applied."""
    if db_path is None:
        db_path = get_settings().DATABASE_PATH

    # Ensure parent directory exists
    db_path.parent.mkdir(parents=True, exist_ok=True)

    conn = sqlite3.connect(str(db_path), timeout=10.0)
    try:
        _configure_connection(conn)
        yield conn
    finally:
        conn.close()


def run_migrations(db_path: Path | None = None) -> int:
    """Runs stepwise schema migrations and returns the active schema version."""
    if db_path is None:
        db_path = get_settings().DATABASE_PATH

    with get_db_connection(db_path) as conn:
        cursor = conn.cursor()
        cursor.execute("PRAGMA user_version;")
        current_version = cursor.fetchone()[0]

        if current_version < 1:
            logger.info("Migrating Memoir database from version %d to 1...", current_version)
            cursor.executescript(MIGRATION_V1_SQL)
            cursor.execute("PRAGMA user_version = 1;")
            conn.commit()
            current_version = 1
            logger.info("Database successfully migrated to version 1.")

        if current_version < 2:
            logger.info("Migrating Memoir database from version %d to 2...", current_version)
            cursor.executescript(MIGRATION_V2_SQL)
            cursor.execute("PRAGMA user_version = 2;")
            conn.commit()
            current_version = 2
            logger.info("Database successfully migrated to version 2.")

        if current_version < 3:
            logger.info("Migrating Memoir database from version %d to 3...", current_version)
            cursor.executescript(MIGRATION_V3_SQL)
            cursor.execute("PRAGMA user_version = 3;")
            conn.commit()
            current_version = 3
            logger.info("Database successfully migrated to version 3.")
        else:
            logger.debug("Database schema version is up to date (%d).", current_version)

        return current_version


def checkpoint_wal(db_path: Path | None = None) -> str:
    """Performs PRAGMA wal_checkpoint(TRUNCATE) to flush WAL to main database file."""
    if db_path is None:
        db_path = get_settings().DATABASE_PATH

    if not db_path.exists():
        return "DATABASE_NOT_FOUND"

    with get_db_connection(db_path) as conn:
        cursor = conn.cursor()
        cursor.execute("PRAGMA wal_checkpoint(TRUNCATE);")
        result = cursor.fetchone()
        status = f"CHECKPOINT_OK (busy={result[0]}, log={result[1]}, checkpointed={result[2]})"
        logger.info(status)
        return status
