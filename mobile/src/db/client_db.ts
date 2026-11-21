/**
 * Client SQLite Database Engine & Migration Runner for Memoir Mobile.
 *
 * Stores local ledger, album rules, resumable upload queue, and trusted networks.
 * Persists completely offline even when the external SSD server is unplugged.
 */

import * as SQLite from 'expo-sqlite';

export const CLIENT_DB_NAME = 'memoir_client_ledger.db';
const CURRENT_SCHEMA_VERSION = 3;

let dbInstance: SQLite.SQLiteDatabase | null = null;

/**
 * Returns the cached client SQLite database instance, executing schema migrations
 * on first access.
 */
export async function getClientDatabase(): Promise<SQLite.SQLiteDatabase> {
  if (dbInstance) {
    return dbInstance;
  }

  const db = await SQLite.openDatabaseAsync(CLIENT_DB_NAME);

  // Enable foreign key constraints
  await db.execAsync('PRAGMA foreign_keys = ON;');

  // Run migrations using PRAGMA user_version
  await runClientMigrations(db);

  dbInstance = db;
  return dbInstance;
}

/**
 * Executes incremental schema migrations.
 */
async function runClientMigrations(db: SQLite.SQLiteDatabase): Promise<void> {
  const versionRow = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version;');
  const currentVersion = versionRow?.user_version ?? 0;

  if (currentVersion < 1) {
    // Migration 1: Initial schema matching Section 5C of blueprint.md
    await db.execAsync(`
      CREATE TABLE IF NOT EXISTS local_asset_ledger (
        device_asset_id TEXT PRIMARY KEY,
        sha256_hash TEXT,
        quick_signature TEXT NOT NULL,
        album_id TEXT NOT NULL,
        media_type TEXT NOT NULL CHECK(media_type IN ('PHOTO', 'VIDEO')),
        filename TEXT NOT NULL,
        file_size_bytes INTEGER NOT NULL,
        captured_at INTEGER NOT NULL,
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
        server_asset_id TEXT,
        thumbhash TEXT,
        local_uri TEXT,
        updated_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ledger_state ON local_asset_ledger(sync_state);
      CREATE INDEX IF NOT EXISTS idx_ledger_captured ON local_asset_ledger(captured_at DESC);
      CREATE INDEX IF NOT EXISTS idx_ledger_sha256 ON local_asset_ledger(sha256_hash);

      CREATE TABLE IF NOT EXISTS album_sync_rules (
        album_id TEXT PRIMARY KEY,
        album_title TEXT NOT NULL,
        asset_count INTEGER DEFAULT 0,
        is_included INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS upload_chunk_queue (
        upload_session_id TEXT PRIMARY KEY,
        device_asset_id TEXT NOT NULL REFERENCES local_asset_ledger(device_asset_id),
        sha256_hash TEXT NOT NULL,
        total_size_bytes INTEGER NOT NULL,
        chunk_size_bytes INTEGER NOT NULL DEFAULT 8388608,
        total_chunks INTEGER NOT NULL,
        last_completed_chunk INTEGER NOT NULL DEFAULT -1,
        updated_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS trusted_networks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        network_ssid TEXT NOT NULL,
        subnet_cidr TEXT NOT NULL,
        last_known_server_ip TEXT NOT NULL,
        auto_sync_enabled INTEGER DEFAULT 1
      );

      PRAGMA user_version = 1;
    `);
  }

  if (currentVersion < 2) {
    // Migration 2: Private Folders & Shared Albums
    await db.execAsync(`
      ALTER TABLE local_asset_ledger ADD COLUMN is_shared INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE local_asset_ledger ADD COLUMN shared_album_item_id TEXT;
      CREATE INDEX IF NOT EXISTS idx_ledger_shared ON local_asset_ledger(is_shared);
      PRAGMA user_version = 2;
    `);
  }

  if (currentVersion < 3) {
    // Migration 3: Selective Album Transfer
    await db.execAsync(`
      ALTER TABLE album_sync_rules ADD COLUMN transfer_queued INTEGER NOT NULL DEFAULT 0;
      PRAGMA user_version = 3;
    `);
  }
}

/**
 * Resets database instance for testing purposes.
 */
export function resetDbInstanceForTesting(): void {
  dbInstance = null;
}
