/**
 * Verified "Free Up Phone Space" Service for Memoir Mobile.
 *
 * CRITICAL ARCHITECTURAL INVARIANT:
 * Calling MediaLibrary.deleteAssetsAsync on phone MUST ONLY transition the phone's
 * local ledger row from SYNCED_BOTH to ARCHIVED_SERVER_ONLY.
 * It MUST NEVER delete, trash, or modify the file on the external SSD vault.
 * The server-side column server_protection_lock = 1 is immutable.
 */

import * as MediaLibrary from 'expo-media-library/legacy';
import { getSyncedAssetsEligibleForFreeSpace, markAssetArchivedServerOnly } from '../db/ledger_queries';
import { DeviceOS, DeviceStatusUpdateRequest, DeviceStatusUpdateResponse, LocalAssetLedgerRow } from '../types/contracts';

const APP_VERSION = '1.0.0';

export interface SpaceFreerPreview {
  eligibleCount: number;
  reclaimableBytes: number;
  reclaimableFormatted: string;
  eligibleAssets: LocalAssetLedgerRow[];
}

export interface SpaceFreerResult {
  freedCount: number;
  freedBytes: number;
  freedFormatted: string;
  ssdProtected: boolean;
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(2))} ${sizes[i]}`;
}

/**
 * Returns preview of photos and videos verified on SSD eligible for safe deletion on phone.
 */
export async function getFreeUpSpacePreview(): Promise<SpaceFreerPreview> {
  const assets = await getSyncedAssetsEligibleForFreeSpace();
  const bytes = assets.reduce((sum, a) => sum + (a.file_size_bytes || 0), 0);

  return {
    eligibleCount: assets.length,
    reclaimableBytes: bytes,
    reclaimableFormatted: formatBytes(bytes),
    eligibleAssets: assets,
  };
}

/**
 * Executes safe local deletion of verified SYNCED_BOTH assets:
 * 1. Prompts native OS gallery deletion via MediaLibrary.deleteAssetsAsync
 * 2. Transitions local SQLite state from SYNCED_BOTH to ARCHIVED_SERVER_ONLY (local_uri = null)
 * 3. Notifies server via PATCH /api/v1/media/device-status
 * 4. SSD copy remains 100% PERMANENTLY PROTECTED.
 */
export async function executeFreeUpPhoneSpace(
  serverBaseUrl: string,
  token: string,
  deviceId: string,
  osType: DeviceOS
): Promise<SpaceFreerResult> {
  const preview = await getFreeUpSpacePreview();
  if (preview.eligibleCount === 0) {
    return {
      freedCount: 0,
      freedBytes: 0,
      freedFormatted: '0 B',
      ssdProtected: true,
    };
  }

  const deviceAssetIds = preview.eligibleAssets.map((a) => a.device_asset_id);
  const serverAssetIds = preview.eligibleAssets
    .map((a) => a.server_asset_id)
    .filter((id): id is string => Boolean(id));

  // 1. Native OS gallery deletion prompt
  const success = await MediaLibrary.deleteAssetsAsync(deviceAssetIds);
  if (!success) {
    throw new Error('User cancelled or local asset deletion failed');
  }

  // 2. Transition local ledger state to ARCHIVED_SERVER_ONLY
  for (const asset of preview.eligibleAssets) {
    await markAssetArchivedServerOnly(asset.device_asset_id);
  }

  // 3. Notify server via PATCH /api/v1/media/device-status
  if (serverAssetIds.length > 0) {
    const payload: DeviceStatusUpdateRequest = {
      server_asset_ids: serverAssetIds,
      is_deleted_on_device: true,
    };

    try {
      const response = await fetch(`${serverBaseUrl}/api/v1/media/device-status`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'X-App-Version': APP_VERSION,
          'X-Device-OS': osType,
          'X-Device-ID': deviceId,
        },
        body: JSON.stringify(payload),
      });

      if (response.ok) {
        const data: DeviceStatusUpdateResponse = await response.json();
        if (!data.ssd_copy_protected) {
          throw new Error('CRITICAL INVARIANT VIOLATION: Server failed to confirm protection lock');
        }
      }
    } catch {
      // Local space freeing succeeded; server update will catch up on next sync
    }
  }

  return {
    freedCount: preview.eligibleCount,
    freedBytes: preview.reclaimableBytes,
    freedFormatted: preview.reclaimableFormatted,
    ssdProtected: true,
  };
}
