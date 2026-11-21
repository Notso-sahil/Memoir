/**
 * Gallery Image & Video Ingestion Service via Android System Photo Picker.
 *
 * Utilizes expo-image-picker to bypass Google Play Store sandbox restrictions
 * on expo-media-library in Expo Go, enabling 100% reliable photo selection on Android 13+.
 */

import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import { upsertDiscoveredAsset } from '../db/ledger_queries';
import { LocalAssetLedgerRow, MediaType } from '../types/contracts';

export interface PickerImportResult {
  canceled: boolean;
  importedCount: number;
  error?: string;
}

export async function pickAndImportPhotosFromGallery(): Promise<PickerImportResult> {
  try {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images', 'videos'],
      allowsMultipleSelection: true,
      selectionLimit: 100,
      quality: 1,
      exif: true,
    });

    if (result.canceled || !result.assets || result.assets.length === 0) {
      return { canceled: true, importedCount: 0 };
    }

    let importedCount = 0;

    for (const item of result.assets) {
      try {
        const uri = item.uri;
        let filename = item.fileName;
        if (!filename) {
          const parts = uri.split('/');
          filename = parts[parts.length - 1] || `photo_${Date.now()}.jpg`;
        }

        const mediaType: MediaType = item.type === 'video' ? 'VIDEO' : 'PHOTO';
        let fileSize = item.fileSize || 0;

        if (fileSize === 0) {
          try {
            const info = await FileSystem.getInfoAsync(uri);
            if (info.exists && typeof info.size === 'number' && info.size > 0) {
              fileSize = info.size;
            } else {
              fileSize = 1024 * 1024;
            }
          } catch {
            fileSize = 1024 * 1024; // Fallback estimate
          }
        }

        const duration = item.duration ? Math.round(item.duration / 1000) : 0;
        const capturedAt = item.exif?.DateTimeOriginal
          ? new Date(item.exif.DateTimeOriginal.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3')).getTime() || Date.now()
          : Date.now();

        // Stable device asset id from URI or assetId
        const idSource = item.assetId || uri;
        const hashBuf = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, idSource);
        const deviceAssetId = `picker_${hashBuf.substring(0, 16)}`;

        const quickSig = `${capturedAt}_${duration}_${filename}_${fileSize}`;

        const assetRow: LocalAssetLedgerRow = {
          device_asset_id: deviceAssetId,
          sha256_hash: null,
          quick_signature: quickSig,
          album_id: 'gallery_picker',
          media_type: mediaType,
          filename: filename,
          file_size_bytes: fileSize,
          captured_at: capturedAt,
          duration_seconds: duration,
          sync_state: 'PENDING_SYNC',
          manual_override: 'FORCE_INCLUDE',
          server_asset_id: null,
          thumbhash: null,
          local_uri: uri,
          is_shared: 0,
          shared_album_item_id: null,
          updated_at: Date.now(),
        };

        await upsertDiscoveredAsset(assetRow);
        importedCount++;
      } catch (itemErr: any) {
        console.warn('Failed to ingest picked item:', itemErr?.message);
      }
    }

    return { canceled: false, importedCount };
  } catch (err: any) {
    console.error('Photo picker failed:', err);
    return { canceled: false, importedCount: 0, error: err?.message || 'Failed to open photo picker' };
  }
}
