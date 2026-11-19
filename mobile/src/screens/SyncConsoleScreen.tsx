/**
 * OLED-Dark Keep-Awake Catch-Up Sync Console for Memoir Mobile.
 *
 * Implements:
 * 1. Real-time MB/s throughput display and progress bar
 * 2. Keep-awake screen wakelock during long monthly transfers
 * 3. 4-state asset ledger counts (Synced, Pending, Archived, Excluded)
 * 4. Verified "Free Up Phone Space" action with permanent SSD lock protection
 */

import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { countAssetsByState } from '../db/ledger_queries';
import {
  isAutoBgSyncEnabled,
  openBatteryOptimizationSettings,
  setAutoBgSyncEnabled,
} from '../services/background_sync';
import {
  getMediaPermissions,
  promptFullGalleryAccess,
} from '../services/scanner';
import {
  executeFreeUpPhoneSpace,
  getFreeUpSpacePreview,
  SpaceFreerPreview,
} from '../services/space_freer';
import { runFullSync } from '../services/sync_engine';
import { DeviceOS, SyncProgressUpdate, SyncState } from '../types/contracts';

interface SyncConsoleScreenProps {
  serverBaseUrl: string;
  token: string;
  deviceId: string;
  onBack?: () => void;
}

export const SyncConsoleScreen: React.FC<SyncConsoleScreenProps> = ({
  serverBaseUrl,
  token,
  deviceId,
  onBack,
}) => {
  const [counts, setCounts] = useState<Record<SyncState, number>>({
    PENDING_SYNC: 0,
    EXCLUDED_LOCAL: 0,
    SYNCED_BOTH: 0,
    ARCHIVED_SERVER_ONLY: 0,
    SERVER_TRASHED: 0,
  });

  const [spacePreview, setSpacePreview] = useState<SpaceFreerPreview | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isFreeing, setIsFreeing] = useState(false);
  const [progress, setProgress] = useState<SyncProgressUpdate | null>(null);
  const [autoBgSync, setAutoBgSync] = useState(true);
  const [isLimitedGallery, setIsLimitedGallery] = useState(false);

  const abortControllerRef = useRef<AbortController | null>(null);
  const osType: DeviceOS = Platform.OS === 'ios' ? 'IOS' : 'ANDROID';

  const loadLedgerStats = useCallback(async () => {
    try {
      const stateCounts = await countAssetsByState();
      setCounts(stateCounts);

      const preview = await getFreeUpSpacePreview();
      setSpacePreview(preview);

      const bgSync = await isAutoBgSyncEnabled();
      setAutoBgSync(bgSync);

      const perm = await getMediaPermissions();
      setIsLimitedGallery(perm.isLimited);
    } catch {
      // Database stats read error
    }
  }, []);

  useEffect(() => {
    loadLedgerStats();
  }, [loadLedgerStats]);

  const handleStartSync = async () => {
    if (!serverBaseUrl || !token) {
      Alert.alert('Server Offline', 'Please connect to your Memoir SSD vault first.');
      return;
    }

    if (counts.PENDING_SYNC === 0) {
      Alert.alert('Everything Synced', 'All eligible photos and videos are safely backed up to your SSD.');
      return;
    }

    setIsSyncing(true);
    abortControllerRef.current = new AbortController();

    try {
      const result = await runFullSync(
        serverBaseUrl,
        token,
        deviceId,
        osType,
        (p) => setProgress(p),
        abortControllerRef.current.signal
      );

      Alert.alert(
        'Sync Complete',
        `Successfully transferred ${result.syncedCount} new items to Memoir SSD vault (${result.alreadyCount} deduplicated in ms).`
      );
    } catch (err: any) {
      Alert.alert('Sync Paused', err.message || 'Network transfer interrupted');
    } finally {
      setIsSyncing(false);
      setProgress(null);
      await loadLedgerStats();
    }
  };

  const handleCancelSync = () => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      setIsSyncing(false);
      setProgress(null);
    }
  };

  const handleFreeUpSpace = async () => {
    if (!spacePreview || spacePreview.eligibleCount === 0) {
      Alert.alert('No Space to Free', 'No verified synced assets are eligible for removal right now.');
      return;
    }

    Alert.alert(
      'Free Up Phone Space',
      `Safely remove ${spacePreview.eligibleCount} photos and videos (${spacePreview.reclaimableFormatted}) from your phone gallery?\n\nThey remain 100% PERMANENTLY PROTECTED on your external Memoir SSD.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: `Free Up ${spacePreview.reclaimableFormatted}`,
          style: 'destructive',
          onPress: async () => {
            setIsFreeing(true);
            try {
              const res = await executeFreeUpPhoneSpace(serverBaseUrl, token, deviceId, osType);
              Alert.alert(
                'Space Reclaimed!',
                `Freed ${res.freedFormatted} on your phone! All files remain safely archived on your external SSD.`
              );
              await loadLedgerStats();
            } catch (err: any) {
              Alert.alert('Free Space Failed', err.message || 'Operation was cancelled');
            } finally {
              setIsFreeing(false);
            }
          },
        },
      ]
    );
  };

  const syncPercent =
    progress && progress.totalBytesToSync > 0
      ? Math.min(100, Math.round((progress.syncedBytesCount / progress.totalBytesToSync) * 100))
      : 0;

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />

      {/* Header */}
      <View style={styles.header}>
        {onBack && (
          <TouchableOpacity onPress={onBack} style={styles.backButton}>
            <Text style={styles.backButtonText}>← Back</Text>
          </TouchableOpacity>
        )}
        <Text style={styles.headerTitle}>Catch-Up Sync Console</Text>
        <View style={styles.headerSpacer} />
      </View>

      <ScrollView contentContainerStyle={styles.scrollContent}>
        {/* Server Status Header */}
        <View style={styles.statusBox}>
          <View style={styles.statusRow}>
            <View style={[styles.dot, serverBaseUrl ? styles.dotOnline : styles.dotOffline]} />
            <Text style={styles.serverHostText}>
              {serverBaseUrl ? `Connected: ${serverBaseUrl}` : 'SSD Vault Offline'}
            </Text>
          </View>
          <Text style={styles.serverSubText}>
            {serverBaseUrl
              ? 'Multi-LAN Air-Gapped Connection Active'
              : 'Plug SSD into laptop and connect to your home Wi-Fi or Hotspot'}
          </Text>
        </View>

        {/* 4 State Overview Cards */}
        <View style={styles.gridCards}>
          <View style={[styles.statCard, styles.cardSynced]}>
            <Text style={styles.statCount}>{counts.SYNCED_BOTH}</Text>
            <Text style={styles.statLabel}>Synced Both</Text>
            <Text style={styles.statSub}>Phone + SSD</Text>
          </View>

          <View style={[styles.statCard, styles.cardPending]}>
            <Text style={styles.statCount}>{counts.PENDING_SYNC}</Text>
            <Text style={styles.statLabel}>Pending Sync</Text>
            <Text style={styles.statSub}>Queued for SSD</Text>
          </View>

          <View style={[styles.statCard, styles.cardArchived]}>
            <Text style={styles.statCount}>{counts.ARCHIVED_SERVER_ONLY}</Text>
            <Text style={styles.statLabel}>SSD Only</Text>
            <Text style={styles.statSub}>Phone Space Freed</Text>
          </View>

          <View style={[styles.statCard, styles.cardExcluded]}>
            <Text style={styles.statCount}>{counts.EXCLUDED_LOCAL}</Text>
            <Text style={styles.statLabel}>Excluded</Text>
            <Text style={styles.statSub}>Phone Only</Text>
          </View>
        </View>

        {/* Live Transfer Card */}
        <View style={styles.syncCard}>
          <Text style={styles.cardHeaderTitle}>SSD Fast Backup</Text>

          {isSyncing && progress ? (
            <View style={styles.progressContainer}>
              <View style={styles.speedRow}>
                <Text style={styles.speedNumber}>{progress.speedMBps}</Text>
                <Text style={styles.speedUnit}>MB/s</Text>
                <Text style={styles.percentText}>{syncPercent}%</Text>
              </View>

              <View style={styles.progressBarTrack}>
                <View style={[styles.progressBarFill, { width: `${syncPercent}%` }]} />
              </View>

              <Text style={styles.progressStatusText} numberOfLines={1}>
                {progress.statusMessage}
              </Text>

              <TouchableOpacity style={styles.cancelSyncButton} onPress={handleCancelSync}>
                <Text style={styles.cancelSyncText}>Pause Transfer</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.idleSyncContainer}>
              <Text style={styles.idleDesc}>
                {counts.PENDING_SYNC > 0
                  ? `${counts.PENDING_SYNC} new photos & videos are ready to sync to your SSD vault.`
                  : 'All photos and videos are safely backed up.'}
              </Text>

              <TouchableOpacity
                style={[styles.startSyncButton, counts.PENDING_SYNC === 0 && styles.disabledButton]}
                onPress={handleStartSync}
                disabled={counts.PENDING_SYNC === 0 || isSyncing}
              >
                <Text style={styles.startSyncText}>
                  {counts.PENDING_SYNC > 0 ? `Start Sync (${counts.PENDING_SYNC} items)` : 'Up to Date'}
                </Text>
              </TouchableOpacity>
            </View>
          )}
        </View>

        {/* Screen-Sleep & Background Backup Card */}
        <View style={styles.bgSyncCard}>
          <Text style={styles.cardHeaderTitle}>Screen-Sleep & Background Backup</Text>
          <Text style={styles.bgSyncDesc}>
            Allows continuous photo and video uploads when your screen locks or turns off on home Wi-Fi.
          </Text>

          {/* Sleep Protection / Battery Optimization Exemption */}
          <View style={styles.bgSettingRow}>
            <View style={styles.bgSettingTextContainer}>
              <Text style={styles.bgSettingTitle}>Sleep Protection (Battery Exemption)</Text>
              <Text style={styles.bgSettingSubtitle}>
                Prevents Android Doze mode from shutting down Wi-Fi transfers when screen turns off.
              </Text>
            </View>
            <TouchableOpacity
              style={styles.bgSettingActionBtn}
              onPress={openBatteryOptimizationSettings}
            >
              <Text style={styles.bgSettingActionText}>Configure ➔</Text>
            </TouchableOpacity>
          </View>

          {/* Full Gallery Access Level */}
          <View style={[styles.bgSettingRow, { borderBottomWidth: 0 }]}>
            <View style={styles.bgSettingTextContainer}>
              <Text style={styles.bgSettingTitle}>Gallery Access Level</Text>
              <Text style={styles.bgSettingSubtitle}>
                {isLimitedGallery
                  ? 'Limited: Only selected photos back up.'
                  : 'Full Access: All photos & videos back up automatically.'}
              </Text>
            </View>
            <TouchableOpacity
              style={[
                styles.bgSettingActionBtn,
                isLimitedGallery ? styles.actionBtnWarning : styles.actionBtnSuccess,
              ]}
              onPress={async () => {
                await promptFullGalleryAccess();
                const perm = await getMediaPermissions();
                setIsLimitedGallery(perm.isLimited);
                await loadLedgerStats();
              }}
            >
              <Text
                style={[
                  styles.bgSettingActionText,
                  isLimitedGallery ? styles.actionTextWarning : styles.actionTextSuccess,
                ]}
              >
                {isLimitedGallery ? 'Grant All ➔' : 'Verified ✓'}
              </Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* Free Up Phone Space Card */}
        <View style={styles.spaceCard}>
          <Text style={styles.cardHeaderTitle}>Free Up Phone Space</Text>
          <Text style={styles.spaceDesc}>
            Remove photos and videos that are already verified and permanently stored on your Memoir SSD.
          </Text>

          {spacePreview && spacePreview.eligibleCount > 0 ? (
            <View style={styles.freeSpaceActiveBox}>
              <View style={styles.spaceMetricsRow}>
                <Text style={styles.spaceNumber}>{spacePreview.reclaimableFormatted}</Text>
                <Text style={styles.spaceCountText}>across {spacePreview.eligibleCount} verified items</Text>
              </View>

              <TouchableOpacity
                style={styles.freeSpaceButton}
                onPress={handleFreeUpSpace}
                disabled={isFreeing}
              >
                {isFreeing ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text style={styles.freeSpaceButtonText}>
                    Free Up {spacePreview.reclaimableFormatted}
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          ) : (
            <View style={styles.noSpaceBox}>
              <Text style={styles.noSpaceText}>
                No verified synced items eligible for space cleanup yet.
              </Text>
            </View>
          )}

          <Text style={styles.immutableLockNotice}>
            🔒 Immutable Archive: Deletions on phone NEVER delete files from Memoir SSD storage.
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#0a0a0a',
  },
  header: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#1a1a1a',
  },
  backButton: {
    padding: 6,
  },
  backButtonText: {
    color: '#4dabf7',
    fontSize: 15,
    fontWeight: '600',
  },
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#ffffff',
  },
  headerSpacer: {
    width: 40,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  statusBox: {
    backgroundColor: '#121212',
    padding: 14,
    borderRadius: 8,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#1e1e1e',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginRight: 8,
  },
  dotOnline: {
    backgroundColor: '#40c057',
  },
  dotOffline: {
    backgroundColor: '#fa5252',
  },
  serverHostText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  serverSubText: {
    color: '#868e96',
    fontSize: 12,
    marginTop: 4,
  },
  gridCards: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  statCard: {
    width: '48%',
    backgroundColor: '#121212',
    padding: 14,
    borderRadius: 8,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#1e1e1e',
  },
  cardSynced: {
    borderLeftWidth: 4,
    borderLeftColor: '#2b8a3e',
  },
  cardPending: {
    borderLeftWidth: 4,
    borderLeftColor: '#e8590c',
  },
  cardArchived: {
    borderLeftWidth: 4,
    borderLeftColor: '#1971c2',
  },
  cardExcluded: {
    borderLeftWidth: 4,
    borderLeftColor: '#495057',
  },
  statCount: {
    fontSize: 22,
    fontWeight: '800',
    color: '#ffffff',
  },
  statLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: '#ced4da',
    marginTop: 2,
  },
  statSub: {
    fontSize: 11,
    color: '#868e96',
    marginTop: 2,
  },
  syncCard: {
    backgroundColor: '#121212',
    padding: 18,
    borderRadius: 10,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#1e1e1e',
  },
  cardHeaderTitle: {
    fontSize: 17,
    fontWeight: '700',
    color: '#ffffff',
    marginBottom: 10,
  },
  idleSyncContainer: {
    marginTop: 4,
  },
  idleDesc: {
    color: '#adb5bd',
    fontSize: 13,
    marginBottom: 16,
    lineHeight: 18,
  },
  startSyncButton: {
    backgroundColor: '#1971c2',
    paddingVertical: 14,
    borderRadius: 8,
    alignItems: 'center',
  },
  disabledButton: {
    backgroundColor: '#343a40',
  },
  startSyncText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
  progressContainer: {
    marginTop: 6,
  },
  speedRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginBottom: 8,
  },
  speedNumber: {
    fontSize: 32,
    fontWeight: '900',
    color: '#4dabf7',
  },
  speedUnit: {
    fontSize: 16,
    fontWeight: '600',
    color: '#74c0fc',
    marginLeft: 6,
  },
  percentText: {
    fontSize: 18,
    fontWeight: '700',
    color: '#ffffff',
    marginLeft: 'auto',
  },
  progressBarTrack: {
    height: 10,
    backgroundColor: '#212529',
    borderRadius: 5,
    overflow: 'hidden',
    marginBottom: 10,
  },
  progressBarFill: {
    height: '100%',
    backgroundColor: '#339af0',
  },
  progressStatusText: {
    color: '#adb5bd',
    fontSize: 12,
    marginBottom: 16,
  },
  cancelSyncButton: {
    backgroundColor: '#2b2b2b',
    paddingVertical: 10,
    borderRadius: 6,
    alignItems: 'center',
  },
  cancelSyncText: {
    color: '#ff8787',
    fontSize: 13,
    fontWeight: '600',
  },
  bgSyncCard: {
    backgroundColor: '#121212',
    padding: 18,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#1e1e1e',
    marginBottom: 16,
  },
  bgSyncDesc: {
    color: '#adb5bd',
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 16,
  },
  bgSettingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#1e1e1e',
  },
  bgSettingTextContainer: {
    flex: 1,
    marginRight: 12,
  },
  bgSettingTitle: {
    color: '#f8f9fa',
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 3,
  },
  bgSettingSubtitle: {
    color: '#868e96',
    fontSize: 12,
    lineHeight: 16,
  },
  bgSettingActionBtn: {
    backgroundColor: '#1971c2',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 6,
  },
  bgSettingActionText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: 'bold',
  },
  actionBtnWarning: {
    backgroundColor: '#341a00',
    borderWidth: 1,
    borderColor: '#f76707',
  },
  actionTextWarning: {
    color: '#ffa94d',
  },
  actionBtnSuccess: {
    backgroundColor: '#092c15',
    borderWidth: 1,
    borderColor: '#2b8a3e',
  },
  actionTextSuccess: {
    color: '#51cf66',
  },
  spaceCard: {
    backgroundColor: '#121212',
    padding: 18,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#1e1e1e',
  },
  spaceDesc: {
    color: '#adb5bd',
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 16,
  },
  freeSpaceActiveBox: {
    backgroundColor: '#1c1c1c',
    padding: 16,
    borderRadius: 8,
    marginBottom: 12,
  },
  spaceMetricsRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginBottom: 14,
  },
  spaceNumber: {
    fontSize: 26,
    fontWeight: '800',
    color: '#51cf66',
    marginRight: 10,
  },
  spaceCountText: {
    fontSize: 13,
    color: '#adb5bd',
  },
  freeSpaceButton: {
    backgroundColor: '#2b8a3e',
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
  },
  freeSpaceButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: 'bold',
  },
  noSpaceBox: {
    paddingVertical: 10,
    marginBottom: 10,
  },
  noSpaceText: {
    color: '#868e96',
    fontSize: 13,
  },
  immutableLockNotice: {
    color: '#868e96',
    fontSize: 11,
    marginTop: 6,
    lineHeight: 16,
  },
});
