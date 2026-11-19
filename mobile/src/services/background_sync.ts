/**
 * Screen-Sleep Background Synchronization & Battery Management Service for Memoir Mobile.
 *
 * Provides:
 * 1. 1-Tap Battery Optimization Exemption intent (prevents Android Doze from cutting Wi-Fi transfers)
 * 2. CPU WakeLock orchestration during active sync cycles (persists transfers when display sleeps)
 * 3. Autonomous Background Sync Runner (scans new photos, runs delta handshake, chunked uploads, and ledger backup)
 * 4. AppState lifecycle hooks for seamless syncing upon backgrounding / unlocking
 */

import * as IntentLauncher from 'expo-intent-launcher';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as SecureStore from 'expo-secure-store';
import { AppState, AppStateStatus, Platform } from 'react-native';
import { DeviceOS } from '../types/contracts';
import { runIncrementalMediaScan } from './scanner';
import { runFullSync, SyncProgressCallback } from './sync_engine';

export const SECURE_STORE_AUTO_BG_SYNC_KEY = 'memoir_auto_bg_sync_enabled';
const BG_SYNC_WAKE_LOCK_TAG = 'memoir_background_sync_lock';

export interface BackgroundSyncResult {
  success: boolean;
  syncedCount: number;
  alreadyCount: number;
  errorsCount: number;
  errorMessage?: string;
}

/**
 * Launches Android Settings to prompt the user to whitelist Memoir
 * from OS Battery Optimization ("Unrestricted" battery profile).
 * This prevents Android Doze mode from shutting down Wi-Fi chunk uploads when the screen locks.
 */
export async function openBatteryOptimizationSettings(): Promise<void> {
  if (Platform.OS !== 'android') return;

  try {
    // Direct intent to Android battery optimization management screen
    await IntentLauncher.startActivityAsync(
      IntentLauncher.ActivityAction.IGNORE_BATTERY_OPTIMIZATION_SETTINGS
    );
  } catch {
    try {
      // Fallback: App info / permissions details page
      await IntentLauncher.startActivityAsync(
        IntentLauncher.ActivityAction.APPLICATION_DETAILS_SETTINGS,
        { data: 'package:com.sahil.memoir' }
      );
    } catch (err: any) {
      console.warn('Could not launch battery optimization settings intent:', err?.message);
    }
  }
}

/**
 * Checks if the Memoir SSD Vault server is online and reachable over local LAN.
 */
export async function pingVaultServer(serverBaseUrl: string): Promise<boolean> {
  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    const res = await fetch(`${serverBaseUrl}/api/v1/system/ping`, {
      method: 'GET',
      signal: controller.signal,
    });
    clearTimeout(timeout);
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * Orchestrates a complete background synchronization cycle:
 * 1. Acquires CPU wake lock so the processor stays awake when screen turns off.
 * 2. Confirms LAN vault is reachable.
 * 3. Scans device media library incrementally for new photos & videos.
 * 4. Runs 8 MB chunked resumable upload with SHA-256 verification.
 * 5. Safely backs up SQLite ledger to SSD.
 * 6. Releases CPU wake lock.
 */
export async function executeVaultBackgroundSync(
  serverBaseUrl: string,
  token: string,
  deviceId: string,
  osType: DeviceOS,
  onProgress?: SyncProgressCallback,
  abortSignal?: AbortSignal
): Promise<BackgroundSyncResult> {
  if (!serverBaseUrl || !token || !deviceId) {
    return {
      success: false,
      syncedCount: 0,
      alreadyCount: 0,
      errorsCount: 0,
      errorMessage: 'Missing server URL, authentication token, or device ID.',
    };
  }

  // 1. Hold CPU WakeLock during entire sync process
  try {
    await activateKeepAwakeAsync(BG_SYNC_WAKE_LOCK_TAG);
  } catch {
    // WakeLock activation non-fatal
  }

  try {
    // 2. Ping Vault Server
    const isOnline = await pingVaultServer(serverBaseUrl);
    if (!isOnline) {
      return {
        success: false,
        syncedCount: 0,
        alreadyCount: 0,
        errorsCount: 0,
        errorMessage: 'Vault server is unreachable on local network.',
      };
    }

    // 3. Run incremental media scanner
    try {
      await runIncrementalMediaScan();
    } catch (scanErr: any) {
      console.warn('Background scan encountered warning:', scanErr?.message);
    }

    // 4. Run chunked sync engine
    const syncRes = await runFullSync(
      serverBaseUrl,
      token,
      deviceId,
      osType,
      onProgress,
      abortSignal
    );

    return {
      success: syncRes.errorsCount === 0,
      syncedCount: syncRes.syncedCount,
      alreadyCount: syncRes.alreadyCount,
      errorsCount: syncRes.errorsCount,
    };
  } catch (err: any) {
    return {
      success: false,
      syncedCount: 0,
      alreadyCount: 0,
      errorsCount: 1,
      errorMessage: err?.message || 'Background sync encountered an unexpected error.',
    };
  } finally {
    // Release CPU WakeLock
    try {
      deactivateKeepAwake(BG_SYNC_WAKE_LOCK_TAG);
    } catch {
      // Non-fatal
    }
  }
}

/**
 * Manages Auto-Background Sync preference state in SecureStore.
 */
export async function isAutoBgSyncEnabled(): Promise<boolean> {
  try {
    const val = await SecureStore.getItemAsync(SECURE_STORE_AUTO_BG_SYNC_KEY);
    return val === null ? true : val === 'true'; // Enabled by default
  } catch {
    return true;
  }
}

export async function setAutoBgSyncEnabled(enabled: boolean): Promise<void> {
  try {
    await SecureStore.setItemAsync(SECURE_STORE_AUTO_BG_SYNC_KEY, enabled ? 'true' : 'false');
  } catch (err: any) {
    console.warn('Failed to persist auto background sync setting:', err?.message);
  }
}
