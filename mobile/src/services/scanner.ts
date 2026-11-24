/**
 * Incremental Media Scanner & Rule Engine for Memoir Mobile.
 *
 * Scans strictly photos and videos via expo-media-library.
 * Evaluates album_sync_rules and manual_override (FORCE_INCLUDE / FORCE_EXCLUDE).
 * NEVER modifies or downgrades SYNCED_BOTH or ARCHIVED_SERVER_ONLY assets.
 */

import * as FileSystem from 'expo-file-system/legacy';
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

export interface MediaPermissionStatus {
  granted: boolean;
  isLimited: boolean;
  accessPrivileges?: 'all' | 'limited' | 'none';
  canAskAgain: boolean;
}

export interface ScanResult {
  totalScanned: number;
  newDiscovered: number;
  pendingSync: number;
  excludedLocal: number;
  syncedBoth: number;
  archivedServerOnly: number;
}

export interface PruneResult {
  purgedCount: number;
  archivedCount: number;
}

/**
 * Inspects current media library permissions strictly for photo and video.
 * Traps native AndroidManifest permission exceptions (e.g. in Expo Go sandbox)
 * and falls back to testing MediaStore readability directly.
 */
export async function getMediaPermissions(): Promise<MediaPermissionStatus> {
  try {
    const res = await MediaLibrary.getPermissionsAsync(false, ['photo', 'video']);
    const isLimited = res.accessPrivileges === 'limited';
    const granted = res.status === 'granted' || res.granted || res.accessPrivileges === 'all' || isLimited;
    return {
      granted,
      isLimited,
      accessPrivileges: res.accessPrivileges,
      canAskAgain: res.canAskAgain,
    };
  } catch (err: any) {
    console.warn('getMediaPermissions trapped native exception (Expo Go sandbox):', err?.message);
    try {
      await MediaLibrary.getAssetsAsync({ first: 1 });
      return {
        granted: true,
        isLimited: false,
        accessPrivileges: 'all',
        canAskAgain: false,
      };
    } catch {
      return {
        granted: false,
        isLimited: false,
        accessPrivileges: 'none',
        canAskAgain: true,
      };
    }
  }
}

/**
 * Requests media library read permissions strictly for photo and video.
 * Explicitly excludes 'audio' to avoid Android 13+ manifest permission rejections.
 * Traps native host runner exceptions and probes direct MediaStore accessibility.
 */
export async function requestMediaPermissions(): Promise<boolean> {
  // 1. Try standard Expo MediaLibrary API
  try {
    let res = await MediaLibrary.getPermissionsAsync(false, ['photo', 'video']);
    if (!res.granted && res.accessPrivileges !== 'all' && res.accessPrivileges !== 'limited' && res.canAskAgain) {
      res = await MediaLibrary.requestPermissionsAsync(false, ['photo', 'video']);
    }
    if (res.status === 'granted' || res.granted || res.accessPrivileges === 'all' || res.accessPrivileges === 'limited') {
      return true;
    }
  } catch (permErr: any) {
    console.warn('requestMediaPermissions trapped native permission exception (Expo Go sandbox):', permErr?.message);
  }

  // 2. Resilient Probe Fallback: Test if MediaStore is directly queryable
  try {
    await MediaLibrary.getAssetsAsync({ first: 1 });
    return true;
  } catch (assetErr: any) {
    console.warn('Direct MediaStore probe failed:', assetErr?.message);
    return false;
  }
}

/**
 * Presents native photo picker or prompts user to grant full gallery access on Android 14+ / iOS 14+.
 */
export async function promptFullGalleryAccess(): Promise<void> {
  try {
    await MediaLibrary.presentPermissionsPickerAsync(['photo', 'video']);
  } catch (err: any) {
    console.warn('presentPermissionsPickerAsync error or unsupported on this platform:', err?.message);
  }
}

/**
 * Scans all device albums, registers them in album_sync_rules,
 * and sets default inclusion (Camera, Recents, DCIM = 1; others = 0).
 */
export async function scanAndSyncAlbumRules(): Promise<void> {
  const hasPermission = await requestMediaPermissions();
  if (!hasPermission) {
    console.warn('Skipping album scan: media permissions not available');
    return;
  }

  try {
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
  } catch (err: any) {
    console.warn('scanAndSyncAlbumRules non-fatal warning:', err?.message);
  }
}

/**
 * Incremental Media Library Scanner:
 * Discovers photos and videos, evaluates inclusion rules, and updates local ledger.
 */
export async function runIncrementalMediaScan(onProgress?: ScanProgressCallback): Promise<ScanResult> {
  const hasPermission = await requestMediaPermissions();
  if (!hasPermission) {
    console.warn('runIncrementalMediaScan: permission not granted, returning empty scan');
    return {
      totalScanned: 0,
      newDiscovered: 0,
      pendingSync: 0,
      excludedLocal: 0,
      syncedBoth: 0,
      archivedServerOnly: 0,
    };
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

        // Determine initial sync state:
        // By default, Memoir uses Selective Album Transfer — new assets stay EXCLUDED_LOCAL
        // until the user explicitly taps 'Transfer to SSD' on that album in AlbumsRuleScreen,
        // or overrides via FORCE_INCLUDE.
        let syncState: SyncState = 'EXCLUDED_LOCAL';

        if (existing) {
          // CRITICAL INVARIANT: NEVER mutate or reset SYNCED_BOTH or ARCHIVED_SERVER_ONLY
          if (existing.sync_state === 'SYNCED_BOTH' || existing.sync_state === 'ARCHIVED_SERVER_ONLY') {
            syncState = existing.sync_state;
          } else if (existing.manual_override === 'FORCE_INCLUDE') {
            syncState = 'PENDING_SYNC';
          } else if (existing.manual_override === 'FORCE_EXCLUDE') {
            syncState = 'EXCLUDED_LOCAL';
          } else {
            // Keep existing state (e.g. if already queued as PENDING_SYNC by album transfer)
            syncState = existing.sync_state;
          }
        } else {
          // Brand new asset: defaults to EXCLUDED_LOCAL (album-only transfer requirement)
          syncState = 'EXCLUDED_LOCAL';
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

  // Prune any assets that were deleted natively from the device gallery
  try {
    await pruneDeletedDeviceAssets();
  } catch (pruneErr: any) {
    console.warn('Incremental scan pruning non-fatal warning:', pruneErr?.message);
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

/**
 * Prunes assets deleted from device gallery from the local ledger.
 * - If asset was never synced to SSD vault (server_asset_id IS NULL), physically purges row.
 * - If asset was synced to SSD vault (server_asset_id IS NOT NULL), transitions to ARCHIVED_SERVER_ONLY
 *   and sets local_uri = NULL to release local storage in strict adherence to Invariant #2.
 */
export async function pruneDeletedDeviceAssets(): Promise<PruneResult> {
  let purgedCount = 0;
  let archivedCount = 0;

  try {
    const db = await getClientDatabase();
    const candidateRows = await db.getAllAsync<{
      device_asset_id: string;
      server_asset_id: string | null;
      sync_state: string;
      local_uri: string | null;
    }>(
      `SELECT device_asset_id, server_asset_id, sync_state, local_uri 
       FROM local_asset_ledger 
       WHERE local_uri IS NOT NULL 
         AND sync_state != 'ARCHIVED_SERVER_ONLY' 
         AND sync_state != 'SERVER_TRASHED';`
    );

    if (candidateRows.length === 0) {
      return { purgedCount: 0, archivedCount: 0 };
    }

    const perms = await getMediaPermissions();

    // Check if MediaLibrary bulk scan is supported (iOS or standalone APK with permissions)
    let canUseMediaLibrary = perms.granted;
    const deviceAssetIds = new Set<string>();

    if (canUseMediaLibrary) {
      try {
        let hasNextPage = true;
        let cursor: string | undefined = undefined;
        const pageSize = 1000;

        while (hasNextPage) {
          const paged = await MediaLibrary.getAssetsAsync({
            first: pageSize,
            after: cursor,
            mediaType: [MediaLibrary.MediaType.photo, MediaLibrary.MediaType.video],
          });
          for (const asset of paged.assets) {
            deviceAssetIds.add(asset.id);
          }
          hasNextPage = paged.hasNextPage;
          cursor = paged.endCursor;
        }
      } catch (err: any) {
        console.warn('MediaLibrary bulk asset probe failed, falling back to direct filesystem/content probe:', err?.message);
        canUseMediaLibrary = false;
      }
    }

    for (const candidate of candidateRows) {
      let isPresentOnDevice = false;

      // Path A: If MediaLibrary was usable and deviceAssetIds contains the ID
      if (canUseMediaLibrary && deviceAssetIds.has(candidate.device_asset_id)) {
        isPresentOnDevice = true;
      } else if (candidate.local_uri) {
        // Path B: Probe the URI directly via FileSystem.getInfoAsync (works for both file:// and content:// URIs)
        try {
          const info = await FileSystem.getInfoAsync(candidate.local_uri);
          if (info.exists) {
            isPresentOnDevice = true;
          }
        } catch {
          isPresentOnDevice = false;
        }
      }

      // If still not found, double check with MediaLibrary.getAssetInfoAsync if supported
      if (!isPresentOnDevice && canUseMediaLibrary && !candidate.device_asset_id.startsWith('picker_')) {
        try {
          const info = await MediaLibrary.getAssetInfoAsync(candidate.device_asset_id);
          if (info && info.id) {
            isPresentOnDevice = true;
          }
        } catch {
          isPresentOnDevice = false;
        }
      }

      // If the asset is confirmed deleted from device:
      if (!isPresentOnDevice) {
        if (!candidate.server_asset_id) {
          // Never synced to SSD: remove completely from client ledger and chunk queue
          await db.withTransactionAsync(async () => {
            await db.runAsync(
              'DELETE FROM upload_chunk_queue WHERE device_asset_id = ?;',
              [candidate.device_asset_id]
            );
            await db.runAsync(
              'DELETE FROM local_asset_ledger WHERE device_asset_id = ?;',
              [candidate.device_asset_id]
            );
          });
          purgedCount++;
        } else {
          // Already backed up to SSD vault: Transition to ARCHIVED_SERVER_ONLY (Invariant #2)
          await db.runAsync(
            `UPDATE local_asset_ledger 
           SET sync_state = 'ARCHIVED_SERVER_ONLY', local_uri = NULL, updated_at = ? 
           WHERE device_asset_id = ?;`,
            [Date.now(), candidate.device_asset_id]
          );
          archivedCount++;
        }
      }
    }

    return { purgedCount, archivedCount };
  } catch (err: any) {
    console.warn('pruneDeletedDeviceAssets error:', err?.message);
    return { purgedCount, archivedCount };
  }
}
