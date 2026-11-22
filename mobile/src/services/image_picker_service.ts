/**
 * Gallery Image & Video Ingestion Service via Android System Photo Picker.
 *
 * Utilizes expo-image-picker to bypass Google Play Store sandbox restrictions
 * on expo-media-library in Expo Go, enabling 100% reliable photo selection on Android 13+.
 */

import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import {
  getAssetBySha256,
  updateAssetLocalUri,
  upsertDiscoveredAsset,
} from '../db/ledger_queries';
import { computeFileSha256FromUri } from './sync_engine';
import { LocalAssetLedgerRow, MediaType } from '../types/contracts';

export interface PickerImportResult {
  canceled: boolean;
  importedCount: number;
  alreadyExistingCount: number;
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
      return { canceled: true, importedCount: 0, alreadyExistingCount: 0 };
    }

    let importedCount = 0;
    let alreadyExistingCount = 0;

    for (const item of result.assets) {
      try {
        const uri = item.uri;
        let filename = item.fileName;
        if (!filename) {
          const parts = uri.split('/');
          filename = parts[parts.length - 1] || `photo_${Date.now()}.jpg`;
        }

        const mediaType: MediaType = item.type === 'video' ? 'VIDEO' : 'PHOTO';
        const duration = item.duration ? Math.round(item.duration / 1000) : 0;
        const capturedAt = item.exif?.DateTimeOriginal
          ? new Date(item.exif.DateTimeOriginal.replace(/^(\d{4}):(\d{2}):(\d{2})/, '$1-$2-$3')).getTime() || Date.now()
          : Date.now();

        // 1. TIER 1 DEDUPLICATION: Compute SHA-256 immediately before ledger insertion
        let hash: string;
        let fileSize: number;
        try {
          const hashRes = await computeFileSha256FromUri(uri, filename);
          hash = hashRes.hash;
          fileSize = hashRes.sizeBytes;
        } catch (hashErr: any) {
          console.warn('Fallback hash calculation for picked item:', hashErr?.message);
          const hashBuf = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, uri);
          hash = hashBuf;
          fileSize = item.fileSize || 1024 * 1024;
        }

        // 2. Check if asset already exists in local SQLite ledger by SHA-256
        const existing = await getAssetBySha256(hash);
        if (existing) {
          console.log(`[ImagePicker] Photo ${filename} (${hash.substring(0, 16)}) already in library. Skipping duplicate.`);
          // If existing asset has no local_uri (e.g. ARCHIVED_SERVER_ONLY), restore local uri preview
          if (!existing.local_uri) {
            await updateAssetLocalUri(existing.device_asset_id, uri);
          }
          alreadyExistingCount++;
          continue;
        }

        // 3. Brand new asset: deterministic ID based on content hash (never dynamic/random)
        const deviceAssetId = `picker_${hash.substring(0, 16)}`;
        const quickSig = `${capturedAt}_${duration}_${filename}_${fileSize}`;

        const assetRow: LocalAssetLedgerRow = {
          device_asset_id: deviceAssetId,
          sha256_hash: hash,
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

    return { canceled: false, importedCount, alreadyExistingCount };
  } catch (err: any) {
    console.error('Photo picker failed:', err);
    return { canceled: false, importedCount: 0, alreadyExistingCount: 0, error: err?.message || 'Failed to open photo picker' };
  }
}
