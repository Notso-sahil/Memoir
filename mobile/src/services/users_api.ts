/**
 * Memoir Mobile User Profile API Service.
 *
 * Interacts with:
 * - GET /api/v1/users/me
 * - PATCH /api/v1/users/me
 */

import { UserProfileResponse } from '../types/contracts';

/**
 * Retrieves the current authenticated user's profile.
 */
export async function getMyProfile(
  serverBaseUrl: string,
  token: string
): Promise<UserProfileResponse> {
  const url = `${serverBaseUrl}/api/v1/users/me`;
  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-App-Version': '2.0.0',
    },
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    const message = errorBody?.detail?.message || `Failed to fetch profile: ${response.status}`;
    throw new Error(message);
  }

  return response.json();
}

/**
 * Updates the user's display name.
 * 'folder_name' is permanent and immutable to protect storage paths.
 */
export async function updateMyProfile(
  serverBaseUrl: string,
  token: string,
  displayName: string
): Promise<UserProfileResponse> {
  const url = `${serverBaseUrl}/api/v1/users/me`;
  const response = await fetch(url, {
    method: 'PATCH',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      'X-App-Version': '2.0.0',
    },
    body: JSON.stringify({ display_name: displayName }),
  });

  if (!response.ok) {
    const errorBody = await response.json().catch(() => ({}));
    const message = errorBody?.detail?.message || `Failed to update profile: ${response.status}`;
    throw new Error(message);
  }

  return response.json();
}
