/**
 * Shared Album API Client for Memoir Mobile.
 *
 * Implements:
 * 1. Fetching non-removed family shared memories (GET /api/v1/shared-album)
 * 2. Sharing local/SSD memories into the shared album (POST /api/v1/media/{id}/share)
 * 3. Removing memories from the shared album view (DELETE /api/v1/shared-album/{id})
 * 4. Trashing shared memories to SSD .trash with 30-day retention (DELETE /api/v1/shared-album/{id}/trash)
 * 5. Restoring trashed memories (POST /api/v1/media/{id}/restore)
 */

import {
  RestoreMediaResponse,
  ShareAssetResponse,
  SharedAlbumResponse,
  TrashSharedItemResponse,
  TrashedMediaResponse,
} from '../types/contracts';

const APP_VERSION = '1.0.0';

/**
 * Fetches family memories shared across all users.
 */
export async function fetchSharedAlbum(
  serverBaseUrl: string,
  token: string,
  cursor?: string | null,
  limit: number = 50
): Promise<SharedAlbumResponse> {
  const queryParams = new URLSearchParams();
  if (cursor) queryParams.append('cursor', cursor);
  queryParams.append('limit', String(limit));

  const res = await fetch(`${serverBaseUrl}/api/v1/shared-album?${queryParams.toString()}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'X-App-Version': APP_VERSION,
    },
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    const message = errorData.detail?.message || errorData.message || `HTTP ${res.status}`;
    throw new Error(`Failed to load shared album: ${message}`);
  }

  return await res.json();
}

/**
 * Shares an asset from the owner's private library to the shared album.
 * CRITICAL INVARIANT: The photo remains stored in the owner's private folder.
 */
export async function shareAsset(
  serverBaseUrl: string,
  token: string,
  assetId: string
): Promise<ShareAssetResponse> {
  const res = await fetch(`${serverBaseUrl}/api/v1/media/${assetId}/share`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'X-App-Version': APP_VERSION,
    },
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    const message = errorData.detail?.message || errorData.message || `HTTP ${res.status}`;
    throw new Error(`Failed to share memory: ${message}`);
  }

  return await res.json();
}

/**
 * Removes an asset from the shared album view.
 * The photo remains permanently preserved in the owner's private folder on the SSD.
 */
export async function unshareItem(
  serverBaseUrl: string,
  token: string,
  sharedItemId: string
): Promise<{ removed: boolean }> {
  const res = await fetch(`${serverBaseUrl}/api/v1/shared-album/${sharedItemId}`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'X-App-Version': APP_VERSION,
    },
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    const message = errorData.detail?.message || errorData.message || `HTTP ${res.status}`;
    throw new Error(`Failed to remove from shared album: ${message}`);
  }

  return await res.json();
}

/**
 * Moves a shared memory to the SSD .trash folder (30-day retention).
 * Can be called by any family viewer.
 */
export async function trashSharedItem(
  serverBaseUrl: string,
  token: string,
  sharedItemId: string
): Promise<TrashSharedItemResponse> {
  const res = await fetch(`${serverBaseUrl}/api/v1/shared-album/${sharedItemId}/trash`, {
    method: 'DELETE',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'X-App-Version': APP_VERSION,
    },
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    const message = errorData.detail?.message || errorData.message || `HTTP ${res.status}`;
    throw new Error(`Failed to trash shared memory: ${message}`);
  }

  return await res.json();
}

/**
 * Restores a trashed media asset from .trash back to active SSD storage.
 */
export async function restoreMediaAsset(
  serverBaseUrl: string,
  token: string,
  assetId: string
): Promise<RestoreMediaResponse> {
  const res = await fetch(`${serverBaseUrl}/api/v1/media/${assetId}/restore`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'X-App-Version': APP_VERSION,
    },
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    const message = errorData.detail?.message || errorData.message || `HTTP ${res.status}`;
    throw new Error(`Failed to restore memory: ${message}`);
  }

  return await res.json();
}

/**
 * Fetches all media items in the SSD .trash folder for the current user.
 */
export async function fetchTrashedMedia(
  serverBaseUrl: string,
  token: string
): Promise<TrashedMediaResponse> {
  const res = await fetch(`${serverBaseUrl}/api/v1/media/trash`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
      'X-App-Version': APP_VERSION,
    },
  });

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    const message = errorData.detail?.message || errorData.message || `HTTP ${res.status}`;
    throw new Error(`Failed to load trashed media: ${message}`);
  }

  return await res.json();
}

/**
 * Permanently and irreversibly deletes a trashed asset from the SSD and database.
 */
export async function permanentlyDeleteMediaAsset(
  serverBaseUrl: string,
  token: string,
  assetId: string
): Promise<{ status: string; asset_id: string }> {
  const res = await fetch(
    `${serverBaseUrl}/api/v1/media/${assetId}/permanent?confirm_permanent_intent=true`,
    {
      method: 'DELETE',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/json',
        'X-App-Version': APP_VERSION,
      },
    }
  );

  if (!res.ok) {
    const errorData = await res.json().catch(() => ({}));
    const message = errorData.detail?.message || errorData.message || `HTTP ${res.status}`;
    throw new Error(`Failed to permanently delete media: ${message}`);
  }

  return await res.json();
}

