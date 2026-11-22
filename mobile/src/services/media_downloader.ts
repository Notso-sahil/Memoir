/**
 * Universal Media Downloader Service for Memoir Mobile.
 *
 * Downloads photos and videos from the Memoir SSD server or local cache
 * and saves them directly into the mobile device's native photo gallery.
 */

import * as FileSystem from 'expo-file-system/legacy';
import * as MediaLibrary from 'expo-media-library/legacy';
import { LocalAssetLedgerRow } from '../types/contracts';

export type DownloadProgressCallback = (
  completed: number,
  total: number,
  currentFilename: string
) => void;

/**
 * Requests media library write permissions if needed.
 */
export async function requestGallerySavePermission(): Promise<boolean> {
  try {
    const { status, canAskAgain } = await MediaLibrary.getPermissionsAsync(true);
    if (status === 'granted') return true;
    if (canAskAgain) {
      const req = await MediaLibrary.requestPermissionsAsync(true);
      return req.status === 'granted';
    }
    return false;
  } catch (err) {
    console.warn('[Downloader] Permission request warning:', err);
    // On Android 10+, saving new media to MediaStore does not require broad permissions
    return true;
  }
}

/**
 * Downloads a single media asset from the SSD vault and saves it to the device photo library.
 */
export async function downloadSingleAssetToGallery(
  serverBaseUrl: string,
  token: string,
  asset: LocalAssetLedgerRow
): Promise<boolean> {
  await requestGallerySavePermission();

  // Resolve source URL
  let sourceUrl = '';
  if (asset.server_asset_id && serverBaseUrl) {
    sourceUrl = `${serverBaseUrl}/api/v1/media/original/${asset.server_asset_id}`;
  } else if (asset.local_uri) {
    try {
      await MediaLibrary.saveToLibraryAsync(asset.local_uri);
      return true;
    } catch {
      sourceUrl = asset.local_uri;
    }
  }

  if (!sourceUrl) {
    throw new Error('Media location is unavailable for download.');
  }

  const isVideo = asset.media_type === 'VIDEO';
  const defaultExt = isVideo ? 'mp4' : 'jpg';

  let rawName = (asset.filename || `memoir_${asset.device_asset_id}`).trim();
  // Sanitize filename to alphanumeric and safe characters
  rawName = rawName.replace(/[^a-zA-Z0-9_.-]/g, '_');

  // Verify extension presence: check if name ends with a known media extension
  const hasValidExtension = /\.(jpg|jpeg|png|heic|mp4|mov|webp|m4v)$/i.test(rawName);
  const safeName = hasValidExtension ? rawName : `${rawName}.${defaultExt}`;

  const cacheDir = FileSystem.cacheDirectory || '';
  const tempFileUri = `${cacheDir}download_${Date.now()}_${safeName}`;

  try {
    const downloadResult = await FileSystem.downloadAsync(sourceUrl, tempFileUri, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });

    if (downloadResult.status !== 200) {
      throw new Error(`Server returned HTTP ${downloadResult.status}`);
    }

    await MediaLibrary.saveToLibraryAsync(downloadResult.uri);
    return true;
  } finally {
    await FileSystem.deleteAsync(tempFileUri, { idempotent: true }).catch(() => {});
  }
}

/**
 * Downloads multiple media assets sequentially with live progress updates.
 */
export async function downloadBatchAssetsToGallery(
  serverBaseUrl: string,
  token: string,
  assets: LocalAssetLedgerRow[],
  onProgress?: DownloadProgressCallback
): Promise<{ savedCount: number; errorCount: number }> {
  if (assets.length === 0) {
    return { savedCount: 0, errorCount: 0 };
  }

  await requestGallerySavePermission();

  let savedCount = 0;
  let errorCount = 0;

  for (let i = 0; i < assets.length; i++) {
    const asset = assets[i];
    if (onProgress) {
      onProgress(i + 1, assets.length, asset.filename || `Item ${i + 1}`);
    }
    try {
      await downloadSingleAssetToGallery(serverBaseUrl, token, asset);
      savedCount++;
    } catch (err: any) {
      console.error(`[Downloader] Failed to download ${asset.filename}:`, err?.message);
      errorCount++;
    }
  }

  return { savedCount, errorCount };
}
