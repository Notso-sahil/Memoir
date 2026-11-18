/**
 * Incremental Media Scanner & Rule Engine for Memoir Mobile.
 *
 * Scans strictly photos and videos via expo-media-library.
 * Evaluates album_sync_rules and manual_override (FORCE_INCLUDE / FORCE_EXCLUDE).
 * NEVER modifies or downgrades SYNCED_BOTH or ARCHIVED_SERVER_ONLY assets.
 */

import * as MediaLibrary from 'expo-media-library/legacy';
import { getClientDatabase } from '../db/client_db';
import {
  countAssetsByState,
  getAlbumRule,
  getAllAlbumRules,
  getAssetById,
  upsertAlbumRule,
  upsertDiscoveredAsset,
} from '../db/ledger_queries';
import { LocalAssetLedgerRow, MediaType, SyncState } from '../types/contracts';

export interface ScanProgressCallback {
  (current: number, total: number, currentFilename: string): void;
}

export interface ScanResult {
  totalScanned: number;
  newDiscovered: number;
  pendingSync: number;
  excludedLocal: number;
  syncedBoth: number;
  archivedServerOnly: number;
}

/**
 * Requests media library read/write permissions.
 */
export async function requestMediaPermissions(): Promise<boolean> {
  const { status } = await MediaLibrary.requestPermissionsAsync();
  return status === 'granted';
}

/**
 * Scans all device albums, registers them in album_sync_rules,
 * and sets default inclusion (Camera, Recents, DCIM = 1; others = 0).
 */
export async function scanAndSyncAlbumRules(): Promise<void> {
  const hasPermission = await requestMediaPermissions();
  if (!hasPermission) {
    throw new Error('Media library permission not granted');
  }

  const albums = await MediaLibrary.getAlbumsAsync({ includeSmartAlbums: true });

  for (const alb of albums) {
    const isDefaultIncluded = /(camera|recents|dcim)/i.test(alb.title) ? 1 : 0;
    const existing = await getAlbumRule(alb.id);

    await upsertAlbumRule(
      alb.id,
      alb.title,
      alb.assetCount,
      existing ? existing.is_included : isDefaultIncluded
    );
  }
}

/**
 * Incremental Media Library Scanner:
 * Discovers photos and videos, evaluates inclusion rules, and updates local ledger.
 */
export async function runIncrementalMediaScan(onProgress?: ScanProgressCallback): Promise<ScanResult> {
  const hasPermission = await requestMediaPermissions();
  if (!hasPermission) {
    throw new Error('Media library permission not granted');
  }

  // Ensure album rules are registered
  await scanAndSyncAlbumRules();
  const albumRules = await getAllAlbumRules();
  const albumInclusionMap = new Map<string, boolean>();
  for (const rule of albumRules) {
    albumInclusionMap.set(rule.album_id, rule.is_included === 1);
  }

  let hasNextPage = true;
  let cursor: string | undefined = undefined;
  let totalScanned = 0;
  let newDiscovered = 0;

  const pageSize = 100;
  const db = await getClientDatabase();

  while (hasNextPage) {
    const pagedAssets = await MediaLibrary.getAssetsAsync({
      first: pageSize,
      after: cursor,
      mediaType: [MediaLibrary.MediaType.photo, MediaLibrary.MediaType.video],
      sortBy: [MediaLibrary.SortBy.creationTime],
    });

    const assets = pagedAssets.assets;
    totalScanned += assets.length;

    await db.withTransactionAsync(async () => {
      for (let i = 0; i < assets.length; i++) {
        const asset = assets[i];
        if (onProgress) {
          onProgress(totalScanned - assets.length + i + 1, pagedAssets.totalCount, asset.filename);
        }

        // Check if asset already exists in local SQLite ledger
        const existing = await getAssetById(asset.id);

        // Fast check: if existing and modification time has not changed, skip re-evaluating
        const quickSig = `${asset.modificationTime}_${asset.duration || 0}_${asset.filename}`;
        if (existing && existing.quick_signature === quickSig) {
          // Unchanged asset
          continue;
        }

        if (!existing) {
          newDiscovered++;
        }

        // Determine Media Type
        const mediaType: MediaType =
          asset.mediaType === MediaLibrary.MediaType.video ? 'VIDEO' : 'PHOTO';

        // Determine initial sync state
        let syncState: SyncState = 'PENDING_SYNC';

        if (existing) {
          // CRITICAL INVARIANT: NEVER mutate or reset SYNCED_BOTH or ARCHIVED_SERVER_ONLY
          if (existing.sync_state === 'SYNCED_BOTH' || existing.sync_state === 'ARCHIVED_SERVER_ONLY') {
            syncState = existing.sync_state;
          } else if (existing.manual_override === 'FORCE_INCLUDE') {
            syncState = 'PENDING_SYNC';
          } else if (existing.manual_override === 'FORCE_EXCLUDE') {
            syncState = 'EXCLUDED_LOCAL';
          } else {
            // Check album inclusion (default unmapped camera roll to included)
            const isAlbumIncluded = asset.albumId && albumInclusionMap.has(asset.albumId)
              ? albumInclusionMap.get(asset.albumId)!
              : true;
            syncState = isAlbumIncluded ? 'PENDING_SYNC' : 'EXCLUDED_LOCAL';
          }
        } else {
          // Brand new asset: evaluate parent album rule (default unmapped camera roll to included)
          const isAlbumIncluded = asset.albumId && albumInclusionMap.has(asset.albumId)
            ? albumInclusionMap.get(asset.albumId)!
            : true;
          syncState = isAlbumIncluded ? 'PENDING_SYNC' : 'EXCLUDED_LOCAL';
        }

        const ledgerEntry: LocalAssetLedgerRow = {
          device_asset_id: asset.id,
          sha256_hash: existing?.sha256_hash ?? null,
          quick_signature: quickSig,
          album_id: asset.albumId ?? 'default',
          media_type: mediaType,
          filename: asset.filename,
          file_size_bytes: 0, // Computed lazily with file system during hash phase
          captured_at: asset.creationTime,
          duration_seconds: asset.duration || 0.0,
          sync_state: syncState,
          manual_override: existing?.manual_override ?? 'NONE',
          server_asset_id: existing?.server_asset_id ?? null,
          thumbhash: existing?.thumbhash ?? null,
          local_uri: asset.uri,
          updated_at: Date.now(),
        };

        await upsertDiscoveredAsset(ledgerEntry);
      }
    });

    hasNextPage = pagedAssets.hasNextPage;
    cursor = pagedAssets.endCursor;
  }

  const counts = await countAssetsByState();

  return {
    totalScanned,
    newDiscovered,
    pendingSync: counts.PENDING_SYNC,
    excludedLocal: counts.EXCLUDED_LOCAL,
    syncedBoth: counts.SYNCED_BOTH,
    archivedServerOnly: counts.ARCHIVED_SERVER_ONLY,
  };
}
