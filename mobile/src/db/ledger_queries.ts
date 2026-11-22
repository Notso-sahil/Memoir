/**
 * Typed SQLite CRUD Helpers for Memoir Mobile Client Ledger.
 *
 * Implements 5-state lifecycle management for photos and videos.
 * Protects ARCHIVED_SERVER_ONLY and SYNCED_BOTH invariants.
 */

import { getClientDatabase } from './client_db';
import {
  AlbumRuleBackup,
  AlbumSyncRuleRow,
  LocalAssetLedgerRow,
  ManualOverride,
  ManualOverrideBackup,
  SyncState,
  TrustedNetworkProfile,
  UploadChunkQueueRow,
} from '../types/contracts';

// ==========================================
// 1. LOCAL ASSET LEDGER (5-STATE LIFECYCLE)
// ==========================================

/**
 * Inserts or updates a discovered asset from local media library scan.
 * CRITICAL INVARIANT: NEVER resets or downgrades an asset that is already
 * SYNCED_BOTH or ARCHIVED_SERVER_ONLY.
 */
export async function upsertDiscoveredAsset(asset: LocalAssetLedgerRow): Promise<void> {
  const db = await getClientDatabase();

  // Check if asset already exists in local ledger
  const existing = await db.getFirstAsync<LocalAssetLedgerRow>(
    'SELECT sync_state, manual_override, server_asset_id, thumbhash, local_uri, is_shared, shared_album_item_id FROM local_asset_ledger WHERE device_asset_id = ?;',
    [asset.device_asset_id]
  );

  if (!existing) {
    // New discovery: insert with initial state
    await db.runAsync(
      `INSERT INTO local_asset_ledger (
        device_asset_id, sha256_hash, quick_signature, album_id, media_type,
        filename, file_size_bytes, captured_at, duration_seconds, sync_state,
        manual_override, server_asset_id, thumbhash, local_uri, is_shared,
        shared_album_item_id, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?);`,
      [
        asset.device_asset_id,
        asset.sha256_hash ?? null,
        asset.quick_signature,
        asset.album_id,
        asset.media_type,
        asset.filename,
        asset.file_size_bytes,
        asset.captured_at,
        asset.duration_seconds ?? 0,
        asset.sync_state,
        asset.manual_override ?? 'NONE',
        asset.server_asset_id ?? null,
        asset.thumbhash ?? null,
        asset.local_uri ?? null,
        asset.is_shared ?? 0,
        asset.shared_album_item_id ?? null,
        Date.now(),
      ]
    );
    return;
  }

  // If already safely on SSD, preserve SYNCED_BOTH / ARCHIVED_SERVER_ONLY state
  if (existing.sync_state === 'SYNCED_BOTH' || existing.sync_state === 'ARCHIVED_SERVER_ONLY') {
    await db.runAsync(
      `UPDATE local_asset_ledger
       SET quick_signature = ?, album_id = ?, filename = ?, file_size_bytes = ?,
           local_uri = COALESCE(?, local_uri), updated_at = ?
       WHERE device_asset_id = ?;`,
      [
        asset.quick_signature,
        asset.album_id,
        asset.filename,
        asset.file_size_bytes,
        asset.local_uri ?? null,
        Date.now(),
        asset.device_asset_id,
      ]
    );
    return;
  }

  // If user has a manual override, respect manual override over album rules
  const targetSyncState =
    existing.manual_override === 'FORCE_INCLUDE'
      ? 'PENDING_SYNC'
      : existing.manual_override === 'FORCE_EXCLUDE'
      ? 'EXCLUDED_LOCAL'
      : asset.sync_state;

  await db.runAsync(
    `UPDATE local_asset_ledger
     SET quick_signature = ?, album_id = ?, filename = ?, file_size_bytes = ?,
         sync_state = ?, local_uri = ?, updated_at = ?
     WHERE device_asset_id = ?;`,
    [
      asset.quick_signature,
      asset.album_id,
      asset.filename,
      asset.file_size_bytes,
      targetSyncState,
      asset.local_uri ?? null,
      Date.now(),
      asset.device_asset_id,
    ]
  );
}

/**
 * Returns an asset by its local device native ID.
 */
export async function getAssetById(deviceAssetId: string): Promise<LocalAssetLedgerRow | null> {
  const db = await getClientDatabase();
  return await db.getFirstAsync<LocalAssetLedgerRow>(
    'SELECT * FROM local_asset_ledger WHERE device_asset_id = ?;',
    [deviceAssetId]
  );
}

/**
 * Returns an asset by its SHA-256 hash.
 */
export async function getAssetBySha256(sha256: string): Promise<LocalAssetLedgerRow | null> {
  const db = await getClientDatabase();
  return await db.getFirstAsync<LocalAssetLedgerRow>(
    'SELECT * FROM local_asset_ledger WHERE sha256_hash = ?;',
    [sha256]
  );
}

/**
 * Returns all assets matching a particular SyncState.
 */
export async function getAssetsBySyncState(state: SyncState, limit: number = 200): Promise<LocalAssetLedgerRow[]> {
  const db = await getClientDatabase();
  return await db.getAllAsync<LocalAssetLedgerRow>(
    'SELECT * FROM local_asset_ledger WHERE sync_state = ? ORDER BY captured_at DESC LIMIT ?;',
    [state, limit]
  );
}

/**
 * Returns candidate assets that need lazy SHA-256 computation before delta check.
 */
export async function getPendingCandidatesWithoutHash(limit: number = 50): Promise<LocalAssetLedgerRow[]> {
  const db = await getClientDatabase();
  return await db.getAllAsync<LocalAssetLedgerRow>(
    'SELECT * FROM local_asset_ledger WHERE sync_state = ? AND sha256_hash IS NULL LIMIT ?;',
    ['PENDING_SYNC', limit]
  );
}

/**
 * Updates an asset's computed SHA-256 hash and verified file size in bytes.
 */
export async function updateAssetSha256(
  deviceAssetId: string,
  sha256: string,
  fileSizeBytes: number
): Promise<void> {
  const db = await getClientDatabase();
  await db.runAsync(
    'UPDATE local_asset_ledger SET sha256_hash = ?, file_size_bytes = ?, updated_at = ? WHERE device_asset_id = ?;',
    [sha256, fileSizeBytes, Date.now(), deviceAssetId]
  );
}

/**
 * Marks an asset as safely uploaded and verified on the SSD vault (SYNCED_BOTH).
 */
export async function markAssetSynced(
  deviceAssetId: string,
  serverAssetId: string,
  thumbhash: string
): Promise<void> {
  const db = await getClientDatabase();
  await db.runAsync(
    `UPDATE local_asset_ledger
     SET sync_state = 'SYNCED_BOTH', server_asset_id = ?, thumbhash = ?, updated_at = ?
     WHERE device_asset_id = ?;`,
    [serverAssetId, thumbhash, Date.now(), deviceAssetId]
  );
}

/**
 * Marks an asset as safely deleted on phone to free up space (ARCHIVED_SERVER_ONLY).
 * Sets local_uri = null to release local file reference.
 */
export async function markAssetArchivedServerOnly(deviceAssetId: string): Promise<void> {
  const db = await getClientDatabase();
  await db.runAsync(
    `UPDATE local_asset_ledger
     SET sync_state = 'ARCHIVED_SERVER_ONLY', local_uri = NULL, updated_at = ?
     WHERE device_asset_id = ?;`,
    [Date.now(), deviceAssetId]
  );
}

/**
 * Updates an asset's local_uri when a picked or cached local copy is restored.
 */
export async function updateAssetLocalUri(deviceAssetId: string, localUri: string): Promise<void> {
  const db = await getClientDatabase();
  await db.runAsync(
    'UPDATE local_asset_ledger SET local_uri = ?, updated_at = ? WHERE device_asset_id = ?;',
    [localUri, Date.now(), deviceAssetId]
  );
}

/**
 * Automatically detects and merges duplicate rows in local_asset_ledger:
 * 1. Duplicates by non-null sha256_hash
 * 2. Duplicates by non-null server_asset_id
 * 3. Duplicates where a picker_ asset has the same filename and file_size_bytes as an existing device asset
 * Keeps the primary/best row (prioritizing SYNCED_BOTH/ARCHIVED_SERVER_ONLY, then non-picker ID, then oldest row),
 * and purges redundant rows from local_asset_ledger and upload_chunk_queue.
 */
export async function deduplicateLocalLedger(): Promise<number> {
  const db = await getClientDatabase();
  let purgedCount = 0;

  // 1. Find duplicates by sha256_hash
  const duplicateHashRows = await db.getAllAsync<{ sha256_hash: string; count: number }>(
    `SELECT sha256_hash, COUNT(*) as count 
     FROM local_asset_ledger 
     WHERE sha256_hash IS NOT NULL AND sha256_hash != ''
     GROUP BY sha256_hash 
     HAVING count > 1;`
  );

  for (const group of duplicateHashRows) {
    const rows = await db.getAllAsync<LocalAssetLedgerRow>(
      `SELECT * FROM local_asset_ledger WHERE sha256_hash = ? ORDER BY 
         CASE 
           WHEN sync_state = 'SYNCED_BOTH' THEN 1
           WHEN sync_state = 'ARCHIVED_SERVER_ONLY' THEN 2
           WHEN sync_state = 'PENDING_SYNC' THEN 3
           ELSE 4
         END ASC,
         CASE WHEN device_asset_id NOT LIKE 'picker_%' THEN 1 ELSE 2 END ASC,
         captured_at ASC;`,
      [group.sha256_hash]
    );

    if (rows.length > 1) {
      const primary = rows[0];
      const redundancies = rows.slice(1);

      await db.withTransactionAsync(async () => {
        for (const red of redundancies) {
          if (!primary.local_uri && red.local_uri) {
            await db.runAsync(
              'UPDATE local_asset_ledger SET local_uri = ? WHERE device_asset_id = ?;',
              [red.local_uri, primary.device_asset_id]
            );
            primary.local_uri = red.local_uri;
          }
          if (!primary.server_asset_id && red.server_asset_id) {
            await db.runAsync(
              'UPDATE local_asset_ledger SET server_asset_id = ?, thumbhash = COALESCE(thumbhash, ?), sync_state = ? WHERE device_asset_id = ?;',
              [red.server_asset_id, red.thumbhash, red.sync_state, primary.device_asset_id]
            );
          }
          await db.runAsync('DELETE FROM upload_chunk_queue WHERE device_asset_id = ?;', [red.device_asset_id]);
          await db.runAsync('DELETE FROM local_asset_ledger WHERE device_asset_id = ?;', [red.device_asset_id]);
          purgedCount++;
        }
      });
    }
  }

  // 2. Find duplicates by server_asset_id (in case sha256 differed or was null)
  const duplicateServerIdRows = await db.getAllAsync<{ server_asset_id: string; count: number }>(
    `SELECT server_asset_id, COUNT(*) as count 
     FROM local_asset_ledger 
     WHERE server_asset_id IS NOT NULL AND server_asset_id != ''
     GROUP BY server_asset_id 
     HAVING count > 1;`
  );

  for (const group of duplicateServerIdRows) {
    const rows = await db.getAllAsync<LocalAssetLedgerRow>(
      `SELECT * FROM local_asset_ledger WHERE server_asset_id = ? ORDER BY 
         CASE 
           WHEN sync_state = 'SYNCED_BOTH' THEN 1
           WHEN sync_state = 'ARCHIVED_SERVER_ONLY' THEN 2
           ELSE 3
         END ASC,
         CASE WHEN device_asset_id NOT LIKE 'picker_%' THEN 1 ELSE 2 END ASC,
         captured_at ASC;`,
      [group.server_asset_id]
    );

    if (rows.length > 1) {
      const primary = rows[0];
      const redundancies = rows.slice(1);

      await db.withTransactionAsync(async () => {
        for (const red of redundancies) {
          if (!primary.local_uri && red.local_uri) {
            await db.runAsync(
              'UPDATE local_asset_ledger SET local_uri = ? WHERE device_asset_id = ?;',
              [red.local_uri, primary.device_asset_id]
            );
            primary.local_uri = red.local_uri;
          }
          await db.runAsync('DELETE FROM upload_chunk_queue WHERE device_asset_id = ?;', [red.device_asset_id]);
          await db.runAsync('DELETE FROM local_asset_ledger WHERE device_asset_id = ?;', [red.device_asset_id]);
          purgedCount++;
        }
      });
    }
  }

  // 3. Find duplicates where a picker_ row shares identical filename and file_size_bytes with another row
  const pickerDuplicates = await db.getAllAsync<{ filename: string; file_size_bytes: number; count: number }>(
    `SELECT filename, file_size_bytes, COUNT(*) as count
     FROM local_asset_ledger
     WHERE file_size_bytes > 0 AND filename IS NOT NULL
     GROUP BY filename, file_size_bytes
     HAVING count > 1;`
  );

  for (const group of pickerDuplicates) {
    const rows = await db.getAllAsync<LocalAssetLedgerRow>(
      `SELECT * FROM local_asset_ledger 
       WHERE filename = ? AND file_size_bytes = ? 
       ORDER BY 
         CASE 
           WHEN sync_state = 'SYNCED_BOTH' THEN 1
           WHEN sync_state = 'ARCHIVED_SERVER_ONLY' THEN 2
           WHEN sync_state = 'PENDING_SYNC' THEN 3
           ELSE 4
         END ASC,
         CASE WHEN device_asset_id NOT LIKE 'picker_%' THEN 1 ELSE 2 END ASC,
         captured_at ASC;`,
      [group.filename, group.file_size_bytes]
    );

    if (rows.length > 1) {
      const primary = rows[0];
      const redundancies = rows.slice(1);

      await db.withTransactionAsync(async () => {
        for (const red of redundancies) {
          if (!primary.local_uri && red.local_uri) {
            await db.runAsync(
              'UPDATE local_asset_ledger SET local_uri = ? WHERE device_asset_id = ?;',
              [red.local_uri, primary.device_asset_id]
            );
            primary.local_uri = red.local_uri;
          }
          if (!primary.server_asset_id && red.server_asset_id) {
            await db.runAsync(
              'UPDATE local_asset_ledger SET server_asset_id = ?, thumbhash = COALESCE(thumbhash, ?), sync_state = ? WHERE device_asset_id = ?;',
              [red.server_asset_id, red.thumbhash, red.sync_state, primary.device_asset_id]
            );
          }
          await db.runAsync('DELETE FROM upload_chunk_queue WHERE device_asset_id = ?;', [red.device_asset_id]);
          await db.runAsync('DELETE FROM local_asset_ledger WHERE device_asset_id = ?;', [red.device_asset_id]);
          purgedCount++;
        }
      });
    }
  }

  return purgedCount;
}

/**
 * Sets per-asset manual override (FORCE_INCLUDE / FORCE_EXCLUDE / NONE).
 */
export async function setManualOverride(
  deviceAssetId: string,
  override: ManualOverride
): Promise<void> {
  const db = await getClientDatabase();
  const asset = await getAssetById(deviceAssetId);
  if (!asset) return;

  // Never revert ARCHIVED_SERVER_ONLY
  if (asset.sync_state === 'ARCHIVED_SERVER_ONLY') {
    await db.runAsync(
      'UPDATE local_asset_ledger SET manual_override = ?, updated_at = ? WHERE device_asset_id = ?;',
      [override, Date.now(), deviceAssetId]
    );
    return;
  }

  let newState: SyncState = asset.sync_state;
  if (override === 'FORCE_INCLUDE' && asset.sync_state === 'EXCLUDED_LOCAL') {
    newState = 'PENDING_SYNC';
  } else if (override === 'FORCE_EXCLUDE') {
    newState = 'EXCLUDED_LOCAL';
  }

  await db.runAsync(
    'UPDATE local_asset_ledger SET manual_override = ?, sync_state = ?, updated_at = ? WHERE device_asset_id = ?;',
    [override, newState, Date.now(), deviceAssetId]
  );
}

/**
 * Returns timeline assets for the 60fps gallery grid, sorted by captured_at DESC.
 */
export async function getTimelineAssets(limit: number = 100, offset: number = 0): Promise<LocalAssetLedgerRow[]> {
  const db = await getClientDatabase();
  return await db.getAllAsync<LocalAssetLedgerRow>(
    `SELECT * FROM local_asset_ledger
     WHERE sync_state != 'SERVER_TRASHED'
     ORDER BY captured_at DESC
     LIMIT ? OFFSET ?;`,
    [limit, offset]
  );
}

/**
 * Returns strictly verified SSD private vault assets for the user's private folder.
 * Invariant: Only assets that have actually been transferred to the SSD
 * (sync_state is SYNCED_BOTH or ARCHIVED_SERVER_ONLY, and server_asset_id is not null).
 */
export async function getPrivateVaultAssets(
  limit: number = 200,
  offset: number = 0
): Promise<LocalAssetLedgerRow[]> {
  const db = await getClientDatabase();
  return await db.getAllAsync<LocalAssetLedgerRow>(
    `SELECT * FROM local_asset_ledger
     WHERE sync_state IN ('SYNCED_BOTH', 'ARCHIVED_SERVER_ONLY')
       AND server_asset_id IS NOT NULL
       AND sync_state != 'SERVER_TRASHED'
     ORDER BY captured_at DESC
     LIMIT ? OFFSET ?;`,
    [limit, offset]
  );
}

/**
 * Counts assets grouped by sync_state.
 */
export async function countAssetsByState(): Promise<Record<SyncState, number>> {
  const db = await getClientDatabase();
  const rows = await db.getAllAsync<{ sync_state: SyncState; count: number }>(
    'SELECT sync_state, COUNT(*) as count FROM local_asset_ledger GROUP BY sync_state;'
  );

  const result: Record<SyncState, number> = {
    PENDING_SYNC: 0,
    EXCLUDED_LOCAL: 0,
    SYNCED_BOTH: 0,
    ARCHIVED_SERVER_ONLY: 0,
    SERVER_TRASHED: 0,
  };

  for (const r of rows) {
    if (r.sync_state in result) {
      result[r.sync_state] = r.count;
    }
  }
  return result;
}

/**
 * Returns all verified SYNCED_BOTH assets eligible for "Free Up Space" deletion on phone.
 */
export async function getSyncedAssetsEligibleForFreeSpace(): Promise<LocalAssetLedgerRow[]> {
  const db = await getClientDatabase();
  return await db.getAllAsync<LocalAssetLedgerRow>(
    `SELECT * FROM local_asset_ledger
     WHERE sync_state = 'SYNCED_BOTH' AND local_uri IS NOT NULL AND server_asset_id IS NOT NULL;`
  );
}

/**
 * Updates an asset's shared status in the local client ledger.
 */
export async function updateAssetShareStatus(
  deviceAssetId: string,
  isShared: boolean,
  sharedAlbumItemId?: string | null
): Promise<void> {
  const db = await getClientDatabase();
  await db.runAsync(
    'UPDATE local_asset_ledger SET is_shared = ?, shared_album_item_id = ?, updated_at = ? WHERE device_asset_id = ?;',
    [isShared ? 1 : 0, sharedAlbumItemId ?? null, Date.now(), deviceAssetId]
  );
}

/**
 * Updates an asset's shared status in the local client ledger by server_asset_id.
 */
export async function updateAssetShareStatusByServerAssetId(
  serverAssetId: string,
  isShared: boolean,
  sharedAlbumItemId?: string | null
): Promise<void> {
  const db = await getClientDatabase();
  await db.runAsync(
    'UPDATE local_asset_ledger SET is_shared = ?, shared_album_item_id = ?, updated_at = ? WHERE server_asset_id = ?;',
    [isShared ? 1 : 0, sharedAlbumItemId ?? null, Date.now(), serverAssetId]
  );
}

/**
 * Marks an asset as trashed on the SSD server (sync_state = 'SERVER_TRASHED').
 * Also unlinks the is_shared flag.
 */
export async function markAssetServerTrashed(serverAssetId: string): Promise<void> {
  const db = await getClientDatabase();
  await db.runAsync(
    `UPDATE local_asset_ledger
     SET sync_state = 'SERVER_TRASHED', is_shared = 0, updated_at = ?
     WHERE server_asset_id = ?;`,
    [Date.now(), serverAssetId]
  );
}

/**
 * Marks an asset as trashed by its shared album item ID.
 */
export async function markAssetServerTrashedBySharedItemId(sharedItemId: string): Promise<void> {
  const db = await getClientDatabase();
  await db.runAsync(
    `UPDATE local_asset_ledger
     SET sync_state = 'SERVER_TRASHED', is_shared = 0, updated_at = ?
     WHERE shared_album_item_id = ?;`,
    [Date.now(), sharedItemId]
  );
}

/**
 * Permanently removes or detaches an asset that was permanently deleted from the SSD vault.
 * - If the asset has no local copy (ARCHIVED_SERVER_ONLY or local_uri is null), deletes the row from SQLite.
 * - If the asset still has a local copy on the device, detaches server_asset_id and sets sync_state to EXCLUDED_LOCAL.
 */
export async function markAssetPermanentlyDeleted(serverAssetId: string): Promise<void> {
  const db = await getClientDatabase();
  // 1. Delete rows that only existed on server
  await db.runAsync(
    `DELETE FROM local_asset_ledger
     WHERE server_asset_id = ? AND (local_uri IS NULL OR sync_state = 'ARCHIVED_SERVER_ONLY');`,
    [serverAssetId]
  );
  // 2. Revert rows that still have a local device file
  await db.runAsync(
    `UPDATE local_asset_ledger
     SET server_asset_id = NULL, sync_state = 'EXCLUDED_LOCAL', is_shared = 0, shared_album_item_id = NULL, updated_at = ?
     WHERE server_asset_id = ?;`,
    [Date.now(), serverAssetId]
  );
}

/**
 * Restores an asset from SERVER_TRASHED back to SYNCED_BOTH.
 */
export async function markAssetRestored(serverAssetId: string): Promise<void> {
  const db = await getClientDatabase();
  await db.runAsync(
    `UPDATE local_asset_ledger
     SET sync_state = 'SYNCED_BOTH', updated_at = ?
     WHERE server_asset_id = ?;`,
    [Date.now(), serverAssetId]
  );
}

/**
 * Reconciles the local SQLite client ledger with the SSD server's active media timeline and trash.
 * Ensures any assets deleted, trashed, or restored on the SSD or other clients are immediately reflected.
 */
export async function reconcileVaultStateWithServer(
  serverBaseUrl: string,
  token: string
): Promise<{ trashedCount: number; purgedCount: number; restoredCount: number }> {
  if (!serverBaseUrl || !token) {
    return { trashedCount: 0, purgedCount: 0, restoredCount: 0 };
  }

  let trashedCount = 0;
  let purgedCount = 0;
  let restoredCount = 0;

  try {
    // 1. Fetch active server timeline IDs (up to 500)
    const timelineRes = await fetch(`${serverBaseUrl}/api/v1/media/timeline?limit=500`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!timelineRes.ok) {
      return { trashedCount: 0, purgedCount: 0, restoredCount: 0 };
    }
    const timelineData = await timelineRes.json();
    const activeServerIds = new Set<string>((timelineData.items || []).map((i: any) => i.id));

    // 2. Fetch trashed server media IDs
    let trashedServerIds = new Set<string>();
    const trashRes = await fetch(`${serverBaseUrl}/api/v1/media/trash`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (trashRes.ok) {
      const trashData = await trashRes.json();
      trashedServerIds = new Set<string>((trashData.items || []).map((i: any) => i.id));
    }

    // 3. Query all local rows that are currently linked to the server
    const db = await getClientDatabase();
    const localSyncedRows = await db.getAllAsync<{
      device_asset_id: string;
      server_asset_id: string;
      sync_state: string;
      local_uri: string | null;
    }>(
      `SELECT device_asset_id, server_asset_id, sync_state, local_uri
       FROM local_asset_ledger
       WHERE server_asset_id IS NOT NULL;`
    );

    for (const row of localSyncedRows) {
      const sid = row.server_asset_id;

      if (trashedServerIds.has(sid)) {
        // Asset is in server .trash
        if (row.sync_state !== 'SERVER_TRASHED') {
          await db.runAsync(
            `UPDATE local_asset_ledger
             SET sync_state = 'SERVER_TRASHED', is_shared = 0, updated_at = ?
             WHERE server_asset_id = ?;`,
            [Date.now(), sid]
          );
          trashedCount++;
        }
      } else if (activeServerIds.has(sid)) {
        // Asset is active on server
        if (row.sync_state === 'SERVER_TRASHED') {
          await db.runAsync(
            `UPDATE local_asset_ledger
             SET sync_state = 'SYNCED_BOTH', updated_at = ?
             WHERE server_asset_id = ?;`,
            [Date.now(), sid]
          );
          restoredCount++;
        }
      } else {
        // Asset is neither active nor in trash — it was permanently deleted from the SSD!
        if (!row.local_uri || row.sync_state === 'ARCHIVED_SERVER_ONLY') {
          await db.runAsync(
            'DELETE FROM local_asset_ledger WHERE server_asset_id = ?;',
            [sid]
          );
        } else {
          await db.runAsync(
            `UPDATE local_asset_ledger
             SET server_asset_id = NULL, sync_state = 'EXCLUDED_LOCAL', is_shared = 0, shared_album_item_id = NULL, updated_at = ?
             WHERE server_asset_id = ?;`,
            [Date.now(), sid]
          );
        }
        purgedCount++;
      }
    }
  } catch (err: any) {
    console.warn('[reconcileVaultStateWithServer] Non-fatal sync notice:', err?.message);
  }

  return { trashedCount, purgedCount, restoredCount };
}

/**
 * Returns all assets that have been shared to the Shared Album.
 */
export async function getSharedAssets(limit: number = 200): Promise<LocalAssetLedgerRow[]> {
  const db = await getClientDatabase();
  return await db.getAllAsync<LocalAssetLedgerRow>(
    `SELECT * FROM local_asset_ledger
     WHERE is_shared = 1 AND sync_state != 'SERVER_TRASHED'
     ORDER BY captured_at DESC LIMIT ?;`,
    [limit]
  );
}

export interface UserMediaStats {
  totalPhotos: number;
  totalVideos: number;
  totalSyncedBytes: number;
  sharedCount: number;
}

export async function getUserMediaStats(): Promise<UserMediaStats> {
  const db = await getClientDatabase();
  const photoRow = await db.getFirstAsync<{ count: number }>(
    "SELECT COUNT(*) as count FROM local_asset_ledger WHERE media_type = 'PHOTO' AND sync_state IN ('SYNCED_BOTH', 'ARCHIVED_SERVER_ONLY') AND server_asset_id IS NOT NULL;"
  );
  const videoRow = await db.getFirstAsync<{ count: number }>(
    "SELECT COUNT(*) as count FROM local_asset_ledger WHERE media_type = 'VIDEO' AND sync_state IN ('SYNCED_BOTH', 'ARCHIVED_SERVER_ONLY') AND server_asset_id IS NOT NULL;"
  );
  const sizeRow = await db.getFirstAsync<{ total_size: number }>(
    "SELECT SUM(file_size_bytes) as total_size FROM local_asset_ledger WHERE sync_state IN ('SYNCED_BOTH', 'ARCHIVED_SERVER_ONLY') AND server_asset_id IS NOT NULL;"
  );
  const sharedRow = await db.getFirstAsync<{ count: number }>(
    "SELECT COUNT(*) as count FROM local_asset_ledger WHERE is_shared = 1 AND sync_state IN ('SYNCED_BOTH', 'ARCHIVED_SERVER_ONLY') AND server_asset_id IS NOT NULL;"
  );

  return {
    totalPhotos: photoRow?.count || 0,
    totalVideos: videoRow?.count || 0,
    totalSyncedBytes: sizeRow?.total_size || 0,
    sharedCount: sharedRow?.count || 0,
  };
}

// ==========================================
// 2. ALBUM SYNC RULES
// ==========================================

export async function upsertAlbumRule(
  albumId: string,
  title: string,
  count: number,
  isIncluded?: number
): Promise<void> {
  const db = await getClientDatabase();
  const existing = await db.getFirstAsync<AlbumSyncRuleRow>(
    'SELECT * FROM album_sync_rules WHERE album_id = ?;',
    [albumId]
  );

  if (!existing) {
    // Default Camera / Recents / DCIM to included = 1
    const defaultIncluded = isIncluded ?? (/(camera|recents|dcim)/i.test(title) ? 1 : 0);
    await db.runAsync(
      'INSERT INTO album_sync_rules (album_id, album_title, asset_count, is_included) VALUES (?, ?, ?, ?);',
      [albumId, title, count, defaultIncluded]
    );
  } else {
    await db.runAsync(
      'UPDATE album_sync_rules SET album_title = ?, asset_count = ?, is_included = COALESCE(?, is_included) WHERE album_id = ?;',
      [title, count, isIncluded ?? null, albumId]
    );
  }
}

export async function getAllAlbumRules(): Promise<AlbumSyncRuleRow[]> {
  const db = await getClientDatabase();
  return await db.getAllAsync<AlbumSyncRuleRow>('SELECT * FROM album_sync_rules ORDER BY album_title ASC;');
}

export async function getAlbumRule(albumId: string): Promise<AlbumSyncRuleRow | null> {
  const db = await getClientDatabase();
  return await db.getFirstAsync<AlbumSyncRuleRow>('SELECT * FROM album_sync_rules WHERE album_id = ?;', [albumId]);
}

export async function setAlbumInclusion(albumId: string, isIncluded: boolean): Promise<void> {
  const db = await getClientDatabase();
  const val = isIncluded ? 1 : 0;
  await db.runAsync('UPDATE album_sync_rules SET is_included = ? WHERE album_id = ?;', [val, albumId]);

  // Recalculate assets belonging to this album that do not have a manual override
  const targetState: SyncState = isIncluded ? 'PENDING_SYNC' : 'EXCLUDED_LOCAL';
  await db.runAsync(
    `UPDATE local_asset_ledger
     SET sync_state = ?, updated_at = ?
     WHERE album_id = ? AND manual_override = 'NONE' AND sync_state IN ('PENDING_SYNC', 'EXCLUDED_LOCAL');`,
    [targetState, Date.now(), albumId]
  );
}

/**
 * Queues all EXCLUDED_LOCAL assets in an album for SSD transfer (sets sync_state = 'PENDING_SYNC').
 * CRITICAL INVARIANT: NEVER modifies SYNCED_BOTH or ARCHIVED_SERVER_ONLY assets.
 */
export async function markAlbumAssetsForTransfer(albumId: string): Promise<number> {
  const db = await getClientDatabase();
  const res = await db.runAsync(
    `UPDATE local_asset_ledger
     SET sync_state = 'PENDING_SYNC', updated_at = ?
     WHERE album_id = ?
       AND sync_state = 'EXCLUDED_LOCAL'
       AND manual_override != 'FORCE_EXCLUDE';`,
    [Date.now(), albumId]
  );
  return res.changes;
}

/**
 * Updates the transfer_queued flag for an album rule.
 */
export async function setAlbumTransferQueued(albumId: string, queued: boolean): Promise<void> {
  const db = await getClientDatabase();
  const val = queued ? 1 : 0;
  await db.runAsync(
    'UPDATE album_sync_rules SET transfer_queued = ? WHERE album_id = ?;',
    [val, albumId]
  );
}

// ==========================================
// 3. UPLOAD CHUNK QUEUE (RESUMABLE 8 MB ENGINE)
// ==========================================

export async function enqueueUploadSession(queueItem: UploadChunkQueueRow): Promise<void> {
  const db = await getClientDatabase();
  await db.runAsync(
    `INSERT OR REPLACE INTO upload_chunk_queue (
      upload_session_id, device_asset_id, sha256_hash, total_size_bytes,
      chunk_size_bytes, total_chunks, last_completed_chunk, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?);`,
    [
      queueItem.upload_session_id,
      queueItem.device_asset_id,
      queueItem.sha256_hash,
      queueItem.total_size_bytes,
      queueItem.chunk_size_bytes,
      queueItem.total_chunks,
      queueItem.last_completed_chunk,
      Date.now(),
    ]
  );
}

export async function getActiveUploadSession(deviceAssetId: string): Promise<UploadChunkQueueRow | null> {
  const db = await getClientDatabase();
  return await db.getFirstAsync<UploadChunkQueueRow>(
    'SELECT * FROM upload_chunk_queue WHERE device_asset_id = ?;',
    [deviceAssetId]
  );
}

export async function updateLastCompletedChunk(uploadSessionId: string, chunkIndex: number): Promise<void> {
  const db = await getClientDatabase();
  await db.runAsync(
    'UPDATE upload_chunk_queue SET last_completed_chunk = ?, updated_at = ? WHERE upload_session_id = ?;',
    [chunkIndex, Date.now(), uploadSessionId]
  );
}

export async function removeUploadSession(uploadSessionId: string): Promise<void> {
  const db = await getClientDatabase();
  await db.runAsync('DELETE FROM upload_chunk_queue WHERE upload_session_id = ?;', [uploadSessionId]);
}

// ==========================================
// 4. TRUSTED NETWORK PROFILES
// ==========================================

export async function saveTrustedNetwork(profile: Omit<TrustedNetworkProfile, 'id'>): Promise<void> {
  const db = await getClientDatabase();
  const existing = await db.getFirstAsync<TrustedNetworkProfile>(
    'SELECT * FROM trusted_networks WHERE network_ssid = ?;',
    [profile.network_ssid]
  );

  if (existing) {
    await db.runAsync(
      `UPDATE trusted_networks
       SET last_known_server_ip = ?, subnet_cidr = ?, auto_sync_enabled = ?
       WHERE network_ssid = ?;`,
      [profile.last_known_server_ip, profile.subnet_cidr, profile.auto_sync_enabled, profile.network_ssid]
    );
  } else {
    await db.runAsync(
      `INSERT INTO trusted_networks (network_ssid, subnet_cidr, last_known_server_ip, auto_sync_enabled)
       VALUES (?, ?, ?, ?);`,
      [profile.network_ssid, profile.subnet_cidr, profile.last_known_server_ip, profile.auto_sync_enabled]
    );
  }
}

export async function getTrustedNetworks(): Promise<TrustedNetworkProfile[]> {
  const db = await getClientDatabase();
  return await db.getAllAsync<TrustedNetworkProfile>('SELECT * FROM trusted_networks ORDER BY id DESC;');
}

export async function updateServerIpForSSID(ssid: string, ip: string): Promise<void> {
  const db = await getClientDatabase();
  await db.runAsync('UPDATE trusted_networks SET last_known_server_ip = ? WHERE network_ssid = ?;', [ip, ssid]);
}

// ==========================================
// 5. LEDGER BACKUP EXTRACTORS (FOR SSD BACKUP)
// ==========================================

export async function exportLedgerBackupData(): Promise<{
  album_rules: AlbumRuleBackup[];
  manual_overrides: ManualOverrideBackup[];
}> {
  const db = await getClientDatabase();

  const rules = await db.getAllAsync<AlbumSyncRuleRow>('SELECT album_id, album_title, is_included FROM album_sync_rules;');
  const overrides = await db.getAllAsync<{
    device_asset_id: string;
    sha256_hash: string | null;
    sync_state: SyncState;
    manual_override: ManualOverride;
  }>(
    `SELECT device_asset_id, sha256_hash, sync_state, manual_override
     FROM local_asset_ledger
     WHERE manual_override != 'NONE';`
  );

  return {
    album_rules: rules.map((r) => ({
      album_id: r.album_id,
      album_title: r.album_title,
      is_included: r.is_included,
    })),
    manual_overrides: overrides.map((o) => ({
      device_asset_id: o.device_asset_id,
      sha256_hash: o.sha256_hash || '',
      sync_state: o.sync_state,
      manual_override: o.manual_override,
    })),
  };
}
