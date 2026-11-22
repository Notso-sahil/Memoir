/**
 * Resumable 8 MB Chunked Sync Engine for Memoir Mobile.
 *
 * Implements:
 * 1. Lazy SHA-256 Hashing of PENDING_SYNC assets
 * 2. Millisecond Deduplication Handshake (POST /api/v1/sync/delta-check)
 * 3. Resumable 8 MB Chunked Upload with X-Chunk-SHA256
 * 4. Real-time MB/s Throughput and Progress Tracking
 * 5. Foreground Keep-Awake WakeLock during Sync
 * 6. Post-Sync Client Ledger Backup to SSD (PUT /api/v1/sync/ledger-backup)
 */

import * as Crypto from 'expo-crypto';
import * as FileSystem from 'expo-file-system/legacy';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import {
  deduplicateLocalLedger,
  enqueueUploadSession,
  exportLedgerBackupData,
  getActiveUploadSession,
  getAssetsBySyncState,
  getPendingCandidatesWithoutHash,
  markAssetSynced,
  removeUploadSession,
  updateAssetSha256,
  updateLastCompletedChunk,
} from '../db/ledger_queries';
import {
  DeltaCheckRequest,
  DeltaCheckResponse,
  DeviceOS,
  LedgerBackupPayload,
  LocalAssetLedgerRow,
  MediaType,
  SyncProgressUpdate,
  UploadCompleteResponse,
  UploadInitRequest,
  UploadInitResponse,
} from '../types/contracts';

const APP_VERSION = '2.1.0';
const DEFAULT_CHUNK_SIZE = 8 * 1024 * 1024; // 8 MB

export type SyncProgressCallback = (progress: SyncProgressUpdate) => void;

function bufferToHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Cross-platform Base64 string to Uint8Array decoder.
 */
export function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof atob === 'function') {
    const binaryString = atob(base64);
    const len = binaryString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binaryString.charCodeAt(i);
    }
    return bytes;
  }

  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const lookup = new Uint8Array(256);
  for (let i = 0; i < chars.length; i++) {
    lookup[chars.charCodeAt(i)] = i;
  }
  let bufferLength = base64.length * 0.75;
  if (base64[base64.length - 1] === '=') {
    bufferLength--;
    if (base64[base64.length - 2] === '=') bufferLength--;
  }
  const bytes = new Uint8Array(bufferLength);
  let p = 0;
  for (let i = 0; i < base64.length; i += 4) {
    const encoded1 = lookup[base64.charCodeAt(i)];
    const encoded2 = lookup[base64.charCodeAt(i + 1)];
    const encoded3 = lookup[base64.charCodeAt(i + 2)];
    const encoded4 = lookup[base64.charCodeAt(i + 3)];
    bytes[p++] = (encoded1 << 2) | (encoded2 >> 4);
    bytes[p++] = ((encoded2 & 15) << 4) | (encoded3 >> 2);
    bytes[p++] = ((encoded3 & 3) << 6) | (encoded4 & 63);
  }
  return bytes;
}

/**
 * Ensures an asset URI is accessible as a local file:/// URI.
 * If uri is content:// (from Android Photo Picker or MediaLibrary), stages
 * a cached copy in FileSystem.cacheDirectory.
 */
export async function ensureLocalFileUri(
  uri: string,
  filename: string
): Promise<{ localUri: string; isTemp: boolean; sizeBytes: number }> {
  try {
    if (uri.startsWith('file://')) {
      const info = await FileSystem.getInfoAsync(uri);
      return {
        localUri: uri,
        isTemp: false,
        sizeBytes: info.exists && typeof info.size === 'number' ? info.size : 0,
      };
    }

    // content://, ph://, or other custom scheme: stage copy in cacheDirectory
    const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
    const tempPath = `${FileSystem.cacheDirectory}memoir_stage_${Date.now()}_${safeName}`;
    await FileSystem.copyAsync({ from: uri, to: tempPath });
    const info = await FileSystem.getInfoAsync(tempPath);
    return {
      localUri: tempPath,
      isTemp: true,
      sizeBytes: info.exists && typeof info.size === 'number' ? info.size : 0,
    };
  } catch (err: any) {
    console.warn(`[SyncEngine] ensureLocalFileUri fallback warning for ${uri}:`, err?.message);
    return { localUri: uri, isTemp: false, sizeBytes: 0 };
  }
}

/**
 * Resolves accurate MIME type from file extension for native video/image streaming.
 */
export function inferMimeType(filename: string, mediaType: MediaType): string {
  const ext = (filename.split('.').pop() || '').toLowerCase();
  switch (ext) {
    case 'heic':
    case 'heif':
      return 'image/heic';
    case 'png':
      return 'image/png';
    case 'webp':
      return 'image/webp';
    case 'gif':
      return 'image/gif';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'mov':
      return 'video/quicktime';
    case 'mp4':
      return 'video/mp4';
    case 'm4v':
      return 'video/x-m4v';
    case 'mkv':
      return 'video/x-matroska';
    default:
      return mediaType === 'PHOTO' ? 'image/jpeg' : 'video/mp4';
  }
}

/**
 * Computes the SHA-256 hash and exact size in bytes directly from any local file or content:// URI.
 */
export async function computeFileSha256FromUri(
  uri: string,
  filename: string
): Promise<{ hash: string; sizeBytes: number }> {
  const { localUri, isTemp, sizeBytes: knownSize } = await ensureLocalFileUri(uri, filename);

  try {
    const base64 = await FileSystem.readAsStringAsync(localUri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const bytes = base64ToUint8Array(base64);
    const hashBuffer = await Crypto.digest(
      Crypto.CryptoDigestAlgorithm.SHA256,
      bytes.buffer as ArrayBuffer
    );
    const hash = bufferToHex(hashBuffer);
    const sizeBytes = bytes.byteLength || knownSize;
    return { hash, sizeBytes };
  } finally {
    if (isTemp) {
      await FileSystem.deleteAsync(localUri, { idempotent: true }).catch(() => {});
    }
  }
}

/**
 * Computes SHA-256 hash lazily for a local media asset.
 * Supports both content:// and file:// schemes reliably.
 */
export async function computeAssetSha256(
  asset: LocalAssetLedgerRow
): Promise<{ hash: string; sizeBytes: number }> {
  if (!asset.local_uri) {
    throw new Error(`Asset ${asset.device_asset_id} has no local URI`);
  }

  try {
    const { hash, sizeBytes } = await computeFileSha256FromUri(asset.local_uri, asset.filename);
    await updateAssetSha256(asset.device_asset_id, hash, sizeBytes);
    console.log(
      `[SyncEngine] Computed SHA256 for ${asset.filename}: ${hash.substring(0, 16)}... (${sizeBytes} bytes)`
    );
    return { hash, sizeBytes };
  } catch (err: any) {
    console.error(`[SyncEngine] Failed to compute SHA256 for ${asset.filename} (${asset.local_uri}):`, err?.message);
    throw err;
  }
}

/**
 * Executes batch delta check handshake with Memoir SSD server.
 */
export async function performDeltaCheckHandshake(
  serverBaseUrl: string,
  token: string,
  deviceId: string,
  osType: DeviceOS,
  candidates: LocalAssetLedgerRow[]
): Promise<string[]> {
  const deltaPayload: DeltaCheckRequest = {
    candidates: candidates
      .filter((c) => c.sha256_hash && c.sha256_hash.length === 64)
      .map((c) => ({
        device_asset_id: c.device_asset_id,
        sha256_hash: c.sha256_hash!,
        file_size_bytes: c.file_size_bytes,
      })),
  };

  if (deltaPayload.candidates.length === 0) {
    return [];
  }

  const response = await fetch(`${serverBaseUrl}/api/v1/sync/delta-check`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-App-Version': APP_VERSION,
      'X-Device-OS': osType,
      'X-Device-ID': deviceId,
    },
    body: JSON.stringify(deltaPayload),
  });

  if (!response.ok) {
    throw new Error(`Delta check failed with HTTP ${response.status}`);
  }

  const data: DeltaCheckResponse = await response.json();

  // Instantly mark already uploaded assets as SYNCED_BOTH
  for (const existing of data.already_on_ssd) {
    await markAssetSynced(existing.device_asset_id, existing.server_asset_id, existing.thumbhash);
  }

  // Auto-deduplicate any redundant rows that now point to the same server_asset_id or hash
  if (data.already_on_ssd.length > 0) {
    await deduplicateLocalLedger();
  }

  return data.need_upload;
}

/**
 * Uploads a single chunk with up to 3 attempts and exponential backoff (1s, 2s, 4s).
 * Utilizes native FileSystem.uploadAsync for binary background upload without memory bloat.
 */
export async function retryChunkUpload(
  serverBaseUrl: string,
  token: string,
  deviceId: string,
  osType: DeviceOS,
  sessionId: string,
  chunkIndex: number,
  chunkFileUri: string,
  chunkSha256: string,
  maxAttempts: number = 3
): Promise<void> {
  let attempt = 0;
  let lastError: Error | null = null;

  while (attempt < maxAttempts) {
    try {
      const res = await FileSystem.uploadAsync(
        `${serverBaseUrl}/api/v1/upload/chunk/${sessionId}`,
        chunkFileUri,
        {
          httpMethod: 'PUT',
          uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
          headers: {
            Authorization: `Bearer ${token}`,
            'X-App-Version': APP_VERSION,
            'X-Device-OS': osType,
            'X-Device-ID': deviceId,
            'X-Chunk-Index': String(chunkIndex),
            'X-Chunk-SHA256': chunkSha256,
          },
        }
      );

      if (res.status >= 200 && res.status < 300) {
        return;
      }

      throw new Error(`Chunk ${chunkIndex} upload failed with HTTP ${res.status}: ${res.body}`);
    } catch (err: any) {
      lastError = err instanceof Error ? err : new Error(String(err));
      attempt++;
      console.warn(`[SyncEngine] Chunk ${chunkIndex} attempt ${attempt} failed: ${lastError.message}`);
      if (attempt < maxAttempts) {
        const backoffMs = 1000 * Math.pow(2, attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, backoffMs));
      }
    }
  }

  throw lastError ?? new Error(`Chunk ${chunkIndex} failed after ${maxAttempts} attempts`);
}

/**
 * Uploads an asset in 8 MB chunks with resumption support.
 * Reliably stages content:// URIs and uploads native binary slices to the FastAPI vault.
 */
export async function uploadAssetInChunks(
  serverBaseUrl: string,
  token: string,
  deviceId: string,
  osType: DeviceOS,
  asset: LocalAssetLedgerRow,
  onChunkUploaded?: (bytesUploaded: number, speedMBps: number) => void
): Promise<void> {
  if (!asset.local_uri || !asset.sha256_hash) {
    throw new Error(`Asset ${asset.device_asset_id} missing URI or SHA-256`);
  }

  const { localUri, isTemp, sizeBytes } = await ensureLocalFileUri(asset.local_uri, asset.filename);
  const totalSizeBytes = asset.file_size_bytes || sizeBytes || 0;

  // Check if an interrupted session exists for this asset
  let activeSession = await getActiveUploadSession(asset.device_asset_id);
  let sessionId = activeSession?.upload_session_id;
  let chunkSize = activeSession?.chunk_size_bytes || DEFAULT_CHUNK_SIZE;
  let totalChunks = activeSession?.total_chunks || (totalSizeBytes > 0 ? Math.ceil(totalSizeBytes / chunkSize) : 1);
  let lastCompleted = activeSession?.last_completed_chunk ?? -1;

  if (!activeSession) {
    // Initialize upload session on server
    const initPayload: UploadInitRequest = {
      device_asset_id: asset.device_asset_id,
      sha256_hash: asset.sha256_hash,
      original_filename: asset.filename,
      mime_type: inferMimeType(asset.filename, asset.media_type),
      media_type: asset.media_type,
      file_size_bytes: totalSizeBytes,
      duration_seconds: asset.duration_seconds,
      captured_at: new Date(asset.captured_at).toISOString(),
    };

    console.log(`[SyncEngine] Initializing upload for ${asset.filename} (${totalSizeBytes} bytes, ${totalChunks} chunks)...`);

    const initRes = await fetch(`${serverBaseUrl}/api/v1/upload/init`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        'X-App-Version': APP_VERSION,
        'X-Device-OS': osType,
        'X-Device-ID': deviceId,
      },
      body: JSON.stringify(initPayload),
    });

    if (!initRes.ok) {
      if (initRes.status === 409) {
        // Asset already safely exists in SSD vault: mark as SYNCED_BOTH and finish
        const errJson = await initRes.json().catch(() => null);
        const serverAssetId = errJson?.detail?.server_asset_id || errJson?.server_asset_id;
        if (serverAssetId) {
          console.log(`[SyncEngine] Asset ${asset.filename} already on SSD vault (Server ID: ${serverAssetId}). Deduplicating...`);
          await markAssetSynced(asset.device_asset_id, serverAssetId, asset.thumbhash || '');
          await deduplicateLocalLedger();
          return;
        }
      }
      const errBody = await initRes.text().catch(() => '');
      throw new Error(`Upload init failed with HTTP ${initRes.status}: ${errBody}`);
    }

    const initData: UploadInitResponse = await initRes.json();
    sessionId = initData.upload_session_id;
    chunkSize = initData.chunk_size_bytes;
    totalChunks = initData.total_chunks;
    lastCompleted = -1;

    await enqueueUploadSession({
      upload_session_id: sessionId,
      device_asset_id: asset.device_asset_id,
      sha256_hash: asset.sha256_hash,
      total_size_bytes: totalSizeBytes,
      chunk_size_bytes: chunkSize,
      total_chunks: totalChunks,
      last_completed_chunk: -1,
      updated_at: Date.now(),
    });
  }

  try {
    for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
      if (chunkIndex <= lastCompleted) {
        // Chunk already verified on server: skip (instant resumption)
        continue;
      }

      const offset = chunkIndex * chunkSize;
      const currentChunkLength = Math.min(chunkSize, totalSizeBytes - offset);
      let chunkFileToUpload = localUri;
      let tempChunkFile: string | null = null;
      let chunkSha256 = asset.sha256_hash;

      if (totalChunks > 1) {
        // Sliced chunk for large multi-chunk videos/files
        const chunkBase64 = await FileSystem.readAsStringAsync(localUri, {
          encoding: FileSystem.EncodingType.Base64,
          position: offset,
          length: currentChunkLength,
        });
        const chunkBytes = base64ToUint8Array(chunkBase64);
        const chunkHashBuffer = await Crypto.digest(
          Crypto.CryptoDigestAlgorithm.SHA256,
          chunkBytes.buffer as ArrayBuffer
        );
        chunkSha256 = bufferToHex(chunkHashBuffer);

        tempChunkFile = `${FileSystem.cacheDirectory}slice_${sessionId}_${chunkIndex}.bin`;
        await FileSystem.writeAsStringAsync(tempChunkFile, chunkBase64, {
          encoding: FileSystem.EncodingType.Base64,
        });
        chunkFileToUpload = tempChunkFile;
      }

      const chunkStartTime = Date.now();
      console.log(`[SyncEngine] Uploading chunk ${chunkIndex + 1}/${totalChunks} for ${asset.filename}...`);

      try {
        await retryChunkUpload(
          serverBaseUrl,
          token,
          deviceId,
          osType,
          sessionId!,
          chunkIndex,
          chunkFileToUpload,
          chunkSha256
        );
      } finally {
        if (tempChunkFile) {
          await FileSystem.deleteAsync(tempChunkFile, { idempotent: true }).catch(() => {});
        }
      }

      const chunkDurationSec = Math.max(0.01, (Date.now() - chunkStartTime) / 1000);
      const chunkMB = currentChunkLength / (1024 * 1024);
      const speedMBps = chunkMB / chunkDurationSec;

      await updateLastCompletedChunk(sessionId!, chunkIndex);
      if (onChunkUploaded) {
        onChunkUploaded(currentChunkLength, speedMBps);
      }
    }
  } finally {
    if (isTemp) {
      await FileSystem.deleteAsync(localUri, { idempotent: true }).catch(() => {});
    }
  }

  // Finalize upload session on server
  console.log(`[SyncEngine] Finalizing upload session ${sessionId}...`);
  const completeRes = await fetch(`${serverBaseUrl}/api/v1/upload/complete/${sessionId}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-App-Version': APP_VERSION,
      'X-Device-OS': osType,
      'X-Device-ID': deviceId,
    },
    body: JSON.stringify({ upload_session_id: sessionId }),
  });

  if (!completeRes.ok) {
    const errBody = await completeRes.text().catch(() => '');
    throw new Error(`Upload complete failed with HTTP ${completeRes.status}: ${errBody}`);
  }

  const completeData: UploadCompleteResponse = await completeRes.json();
  console.log(`[SyncEngine] Successfully uploaded ${asset.filename} -> Server asset ID: ${completeData.server_asset_id}`);

  // Mark locally as SYNCED_BOTH
  await markAssetSynced(asset.device_asset_id, completeData.server_asset_id, completeData.thumbhash);
  await removeUploadSession(sessionId!);
}

/**
 * Backs up client ledger rules and overrides to external SSD.
 */
export async function backupLedgerToSSD(
  serverBaseUrl: string,
  token: string,
  deviceId: string,
  osType: DeviceOS
): Promise<void> {
  const exportData = await exportLedgerBackupData();
  const payload: LedgerBackupPayload = {
    device_id: deviceId,
    updated_at: new Date().toISOString(),
    album_rules: exportData.album_rules,
    manual_overrides: exportData.manual_overrides,
  };

  await fetch(`${serverBaseUrl}/api/v1/sync/ledger-backup`, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      'X-App-Version': APP_VERSION,
      'X-Device-OS': osType,
      'X-Device-ID': deviceId,
    },
    body: JSON.stringify(payload),
  });
}

/**
 * Full Sync Runner: Orchestrates keep-awake, lazy hashing, delta handshake,
 * chunk uploads, and ledger backup.
 */
export async function runFullSync(
  serverBaseUrl: string,
  token: string,
  deviceId: string,
  osType: DeviceOS,
  onProgress?: SyncProgressCallback,
  abortSignal?: AbortSignal
): Promise<{ syncedCount: number; alreadyCount: number; errorsCount: number }> {
  await activateKeepAwakeAsync('memoir_full_sync');

  let syncedCount = 0;
  let alreadyCount = 0;
  let errorsCount = 0;

  try {
    // 1. Fetch unhashed PENDING_SYNC candidates and compute hashes
    let unhashed = await getPendingCandidatesWithoutHash(50);
    while (unhashed.length > 0) {
      if (abortSignal?.aborted) break;
      for (const asset of unhashed) {
        try {
          const { hash, sizeBytes } = await computeAssetSha256(asset);
          asset.sha256_hash = hash;
          asset.file_size_bytes = sizeBytes;
        } catch (hashErr: any) {
          console.error(
            `[SyncEngine] Could not compute hash for ${asset.filename} (${asset.device_asset_id}):`,
            hashErr?.message
          );
        }
      }
      unhashed = await getPendingCandidatesWithoutHash(50);
    }

    // 2. Gather all PENDING_SYNC assets with computed hashes
    const candidates = await getAssetsBySyncState('PENDING_SYNC', 500);
    const validCandidates = candidates.filter((c) => c.sha256_hash);

    if (validCandidates.length === 0) {
      return { syncedCount: 0, alreadyCount: 0, errorsCount: 0 };
    }

    // 3. Batch Delta Check Handshake
    const needUploadIds = await performDeltaCheckHandshake(serverBaseUrl, token, deviceId, osType, validCandidates);
    alreadyCount = validCandidates.length - needUploadIds.length;

    const needUploadAssets = validCandidates.filter((c) => needUploadIds.includes(c.device_asset_id));
    const totalAssets = needUploadAssets.length;
    let totalBytesToSync = needUploadAssets.reduce((sum, a) => sum + (a.file_size_bytes || 0), 0);
    let syncedBytes = 0;

    // 4. Upload each required photo/video in 8 MB chunks
    for (let i = 0; i < needUploadAssets.length; i++) {
      if (abortSignal?.aborted) break;

      const asset = needUploadAssets[i];
      try {
        if (onProgress) {
          onProgress({
            activeSessionId: asset.device_asset_id,
            currentAssetId: asset.device_asset_id,
            currentFilename: asset.filename,
            totalAssetsToSync: totalAssets,
            syncedAssetsCount: syncedCount,
            totalBytesToSync,
            syncedBytesCount: syncedBytes,
            currentChunkIndex: 0,
            totalChunksInAsset: Math.ceil(asset.file_size_bytes / DEFAULT_CHUNK_SIZE),
            speedMBps: 0,
            isPaused: false,
            statusMessage: `Syncing ${asset.filename} (${i + 1}/${totalAssets})...`,
          });
        }

        await uploadAssetInChunks(
          serverBaseUrl,
          token,
          deviceId,
          osType,
          asset,
          (chunkBytes, speed) => {
            syncedBytes += chunkBytes;
            if (onProgress) {
              onProgress({
                activeSessionId: asset.device_asset_id,
                currentAssetId: asset.device_asset_id,
                currentFilename: asset.filename,
                totalAssetsToSync: totalAssets,
                syncedAssetsCount: syncedCount,
                totalBytesToSync,
                syncedBytesCount: syncedBytes,
                currentChunkIndex: 0,
                totalChunksInAsset: Math.ceil(asset.file_size_bytes / DEFAULT_CHUNK_SIZE),
                speedMBps: Math.round(speed * 10) / 10,
                isPaused: false,
                statusMessage: `Uploading ${asset.filename} at ${Math.round(speed * 10) / 10} MB/s`,
              });
            }
          }
        );

        syncedCount++;
      } catch {
        errorsCount++;
      }
    }

    // 5. Automatic post-sync ledger backup to SSD
    try {
      await backupLedgerToSSD(serverBaseUrl, token, deviceId, osType);
    } catch {
      // Non-fatal if backup fails
    }
  } finally {
    await deactivateKeepAwake('memoir_full_sync');
  }

  return { syncedCount, alreadyCount, errorsCount };
}
