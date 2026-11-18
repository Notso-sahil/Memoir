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
import { File } from 'expo-file-system';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import {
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
  SyncProgressUpdate,
  UploadCompleteResponse,
  UploadInitRequest,
  UploadInitResponse,
} from '../types/contracts';

const APP_VERSION = '1.0.0';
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
 * Computes SHA-256 hash lazily for a local media asset.
 */
export async function computeAssetSha256(asset: LocalAssetLedgerRow): Promise<{ hash: string; sizeBytes: number }> {
  if (!asset.local_uri) {
    throw new Error(`Asset ${asset.device_asset_id} has no local URI`);
  }

  const file = new File(asset.local_uri);
  const buffer = await file.arrayBuffer();
  const hashBuffer = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, buffer);
  const hash = bufferToHex(hashBuffer);
  const sizeBytes = buffer.byteLength;

  await updateAssetSha256(asset.device_asset_id, hash, sizeBytes);
  return { hash, sizeBytes };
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

  return data.need_upload;
}

/**
 * Uploads an asset in 8 MB chunks with resumption support.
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

  const file = new File(asset.local_uri);
  const fileBuffer = await file.arrayBuffer();
  const totalSizeBytes = fileBuffer.byteLength;

  // Check if an interrupted session exists for this asset
  let activeSession = await getActiveUploadSession(asset.device_asset_id);
  let sessionId = activeSession?.upload_session_id;
  let chunkSize = activeSession?.chunk_size_bytes || DEFAULT_CHUNK_SIZE;
  let totalChunks = activeSession?.total_chunks || Math.ceil(totalSizeBytes / chunkSize);
  let lastCompleted = activeSession?.last_completed_chunk ?? -1;

  if (!activeSession) {
    // Initialize upload session on server
    const initPayload: UploadInitRequest = {
      device_asset_id: asset.device_asset_id,
      sha256_hash: asset.sha256_hash,
      original_filename: asset.filename,
      mime_type: asset.media_type === 'PHOTO' ? 'image/jpeg' : 'video/mp4',
      media_type: asset.media_type,
      file_size_bytes: totalSizeBytes,
      duration_seconds: asset.duration_seconds,
      captured_at: new Date(asset.captured_at).toISOString(),
    };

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
      throw new Error(`Upload init failed with HTTP ${initRes.status}`);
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

  // Stream each chunk sequentially
  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    if (chunkIndex <= lastCompleted) {
      // Chunk already verified on server: skip (instant resumption)
      continue;
    }

    const start = chunkIndex * chunkSize;
    const end = Math.min(start + chunkSize, totalSizeBytes);
    const chunkSlice = fileBuffer.slice(start, end);
    const chunkHashBuffer = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, chunkSlice);
    const chunkSha256 = bufferToHex(chunkHashBuffer);

    const chunkStartTime = Date.now();

    const chunkRes = await fetch(`${serverBaseUrl}/api/v1/upload/chunk/${sessionId}`, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/octet-stream',
        'X-App-Version': APP_VERSION,
        'X-Device-OS': osType,
        'X-Device-ID': deviceId,
        'X-Chunk-Index': String(chunkIndex),
        'X-Chunk-SHA256': chunkSha256,
      },
      body: chunkSlice,
    });

    if (!chunkRes.ok) {
      throw new Error(`Chunk ${chunkIndex} upload failed with HTTP ${chunkRes.status}`);
    }

    const chunkDurationSec = Math.max(0.01, (Date.now() - chunkStartTime) / 1000);
    const chunkMB = chunkSlice.byteLength / (1024 * 1024);
    const speedMBps = chunkMB / chunkDurationSec;

    await updateLastCompletedChunk(sessionId!, chunkIndex);
    if (onChunkUploaded) {
      onChunkUploaded(chunkSlice.byteLength, speedMBps);
    }
  }

  // Finalize upload session on server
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
    throw new Error(`Upload complete failed with HTTP ${completeRes.status}`);
  }

  const completeData: UploadCompleteResponse = await completeRes.json();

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
        } catch {
          // Skip unreadable asset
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
