/**
 * 1-Tap LAN APK Auto-Updater for Memoir Android Client.
 *
 * Checks latest release on Memoir SSD server via GET /api/v1/system/version,
 * downloads APK from GET /api/v1/system/apk/download, verifies SHA-256 hash,
 * and launches Android's native package installer via expo-intent-launcher.
 */

import * as Crypto from 'expo-crypto';
import { File, Paths } from 'expo-file-system';
import { getContentUriAsync } from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { Platform } from 'react-native';
import { SystemVersionResponse } from '../types/contracts';

export const CURRENT_APP_VERSION = '1.0.0';

export interface UpdateCheckResult {
  hasUpdate: boolean;
  currentVersion: string;
  latestVersion: string;
  changelog: string;
  apkSize: number;
  apkSha256: string;
}

function bufferToHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Checks the Memoir SSD server for newer Android APK versions.
 */
export async function checkForApkUpdate(serverBaseUrl: string): Promise<UpdateCheckResult | null> {
  if (Platform.OS !== 'android') {
    return null;
  }

  try {
    const response = await fetch(`${serverBaseUrl}/api/v1/system/version`, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-App-Version': CURRENT_APP_VERSION,
        'X-Device-OS': 'ANDROID',
      },
    });

    if (!response.ok) {
      return null;
    }

    const data: SystemVersionResponse = await response.json();
    const hasUpdate = Boolean(data.apk_available && isVersionGreater(data.latest_apk_version, CURRENT_APP_VERSION));

    return {
      hasUpdate,
      currentVersion: CURRENT_APP_VERSION,
      latestVersion: data.latest_apk_version,
      changelog: data.changelog,
      apkSize: data.apk_size_bytes,
      apkSha256: data.apk_sha256,
    };
  } catch {
    return null;
  }
}

/**
 * Downloads the signed Android APK over LAN, validates SHA-256, and opens installer.
 */
export async function downloadAndInstallApk(
  serverBaseUrl: string,
  expectedSha256: string,
  onProgress?: (progressPercent: number) => void
): Promise<void> {
  if (Platform.OS !== 'android') {
    throw new Error('LAN APK updates are only supported on Android');
  }

  if (onProgress) onProgress(10);

  const downloadUrl = `${serverBaseUrl}/api/v1/system/apk/download`;
  const targetFile = new File(Paths.cache, 'memoir-update.apk');

  // 1. Download APK from server
  const downloadedFile = await File.downloadFileAsync(downloadUrl, targetFile, { idempotent: true });

  if (onProgress) onProgress(70);

  // 2. Cryptographic SHA-256 validation
  if (expectedSha256) {
    const buffer = await downloadedFile.arrayBuffer();
    const digestBuffer = await Crypto.digest(Crypto.CryptoDigestAlgorithm.SHA256, buffer);
    const computedSha256 = bufferToHex(digestBuffer);

    if (computedSha256.toLowerCase() !== expectedSha256.toLowerCase()) {
      throw new Error(
        `APK integrity check failed: expected ${expectedSha256.slice(0, 8)}..., got ${computedSha256.slice(0, 8)}...`
      );
    }
  }

  if (onProgress) onProgress(100);

  // 3. Launch Android native Package Installer
  const contentUri = await getContentUriAsync(downloadedFile.uri);
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', {
    data: contentUri,
    flags: 1, // FLAG_GRANT_READ_URI_PERMISSION
    type: 'application/vnd.android.package-archive',
  });
}

function isVersionGreater(v1: string, v2: string): boolean {
  const p1 = v1.split('.').map(Number);
  const p2 = v2.split('.').map(Number);
  for (let i = 0; i < Math.max(p1.length, p2.length); i++) {
    const num1 = p1[i] || 0;
    const num2 = p2[i] || 0;
    if (num1 > num2) return true;
    if (num1 < num2) return false;
  }
  return false;
}
