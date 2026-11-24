/**
 * Album Include / Exclude Rule Engine Screen for Memoir Mobile.
 *
 * Allows family members to selectively transfer specific albums to the SSD vault.
 * All newly discovered photos remain on device only until explicitly transferred.
 */

import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Platform,
  SafeAreaView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  getAllAlbumRules,
  markAlbumAssetsForTransfer,
  setAlbumTransferQueued,
} from '../db/ledger_queries';
import { pruneDeletedDeviceAssets, scanAndSyncAlbumRules } from '../services/scanner';
import { runFullSync } from '../services/sync_engine';
import { AlbumSyncRuleRow, DeviceOS } from '../types/contracts';

interface AlbumsRuleScreenProps {
  serverBaseUrl?: string;
  token?: string;
  deviceId?: string;
  onBack?: () => void;
  onNavigateSync?: () => void;
  onNavigateTrash?: () => void;
}

export const AlbumsRuleScreen: React.FC<AlbumsRuleScreenProps> = ({
  serverBaseUrl,
  token,
  deviceId,
  onBack,
  onNavigateSync,
  onNavigateTrash,
}) => {
  const [albums, setAlbums] = useState<AlbumSyncRuleRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRescanning, setIsRescanning] = useState(false);
  const [isPruning, setIsPruning] = useState(false);
  const [isTransferring, setIsTransferring] = useState(false);
  const [transferStatus, setTransferStatus] = useState<string>('');

  const loadRules = useCallback(async () => {
    try {
      const rules = await getAllAlbumRules();
      setAlbums(rules);
    } catch {
      // Database read error
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadRules();
  }, [loadRules]);

  const executeDirectAlbumTransfer = async (albumTitle: string) => {
    if (!serverBaseUrl || !token || !deviceId) {
      if (onNavigateSync) {
        onNavigateSync();
      } else {
        Alert.alert('Vault Offline', 'Connect to your Memoir home vault on Wi-Fi to start transfer.');
      }
      return;
    }

    setIsTransferring(true);
    setTransferStatus(`Connecting to vault for "${albumTitle}"...`);

    try {
      const osType: DeviceOS = Platform.OS === 'ios' ? 'IOS' : 'ANDROID';
      const result = await runFullSync(
        serverBaseUrl,
        token,
        deviceId,
        osType,
        (progress) => {
          setTransferStatus(progress.statusMessage || `Transferring ${progress.currentFilename}...`);
        }
      );

      Alert.alert(
        'Transfer Complete! 🎉',
        `Successfully transferred ${result.syncedCount} item(s) to your Memoir SSD vault (${result.alreadyCount} already verified on vault).`
      );
    } catch (err: any) {
      Alert.alert('Transfer Interrupted', err?.message || 'Could not complete transfer to SSD.');
    } finally {
      setIsTransferring(false);
      setTransferStatus('');
    }
  };

  const handleTransfer = async (album: AlbumSyncRuleRow) => {
    try {
      const queuedCount = await markAlbumAssetsForTransfer(album.album_id);
      await setAlbumTransferQueued(album.album_id, true);
      setAlbums((prev) =>
        prev.map((a) => (a.album_id === album.album_id ? { ...a, transfer_queued: 1 } : a))
      );

      if (serverBaseUrl && token && deviceId) {
        Alert.alert(
          'Transfer to Memoir SSD',
          `Queued ${queuedCount} item(s) from "${album.album_title}". Transfer them to your external SSD vault now?`,
          [
            { text: 'Queue Only', style: 'cancel' },
            {
              text: 'Transfer to SSD Now ➔',
              onPress: () => executeDirectAlbumTransfer(album.album_title),
            },
          ]
        );
      } else {
        Alert.alert(
          'Album Queued for Transfer',
          `Queued ${queuedCount} photo(s)/video(s) from "${album.album_title}". Connect to your Memoir vault on Wi-Fi to start transfer.`
        );
      }
    } catch (err: any) {
      Alert.alert('Transfer Error', err.message || 'Failed to queue album for transfer');
    }
  };

  const handleRescan = async () => {
    setIsRescanning(true);
    try {
      await scanAndSyncAlbumRules();
      await loadRules();
    } catch (err: any) {
      Alert.alert('Rescan Failed', err.message || 'Could not scan albums');
    } finally {
      setIsRescanning(false);
    }
  };

  const handleCleanMissingPhotos = async () => {
    setIsPruning(true);
    try {
      const result = await pruneDeletedDeviceAssets();
      if (result.purgedCount > 0 || result.archivedCount > 0) {
        Alert.alert(
          'Cleanup Complete 🎉',
          `Successfully pruned ${result.purgedCount} deleted local photo(s) and preserved ${result.archivedCount} archived photo(s) on your SSD vault.`
        );
      } else {
        Alert.alert('Library in Sync', 'No deleted or missing photos detected on device.');
      }
    } catch (err: any) {
      Alert.alert('Cleanup Error', err?.message || 'Could not clean missing photos');
    } finally {
      setIsPruning(false);
    }
  };

  const renderItem = ({ item }: { item: AlbumSyncRuleRow }) => {
    const isQueued = item.transfer_queued === 1;

    return (
      <View style={styles.albumRow}>
        <View style={styles.albumInfo}>
          <Text style={styles.albumTitle}>{item.album_title}</Text>
          <Text style={styles.albumSubtitle}>
            {item.asset_count} items • {isQueued ? 'Queued for Vault' : 'Device Only'}
          </Text>
        </View>

        {isQueued ? (
          <View style={styles.actionGroup}>
            <TouchableOpacity
              style={styles.queuedBadge}
              onPress={() => executeDirectAlbumTransfer(item.album_title)}
              disabled={isTransferring}
            >
              <Text style={styles.queuedBadgeText}>✓ Transfer to SSD</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.retransferButton}
              onPress={() => handleTransfer(item)}
              activeOpacity={0.7}
              disabled={isTransferring}
            >
              <Text style={styles.retransferButtonText}>Sync New</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity
            style={[styles.transferButton, isTransferring && styles.buttonDisabled]}
            onPress={() => handleTransfer(item)}
            activeOpacity={0.7}
            disabled={isTransferring}
          >
            <Text style={styles.transferButtonText}>Transfer to SSD</Text>
          </TouchableOpacity>
        )}
      </View>
    );
  };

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
        <View style={styles.headerTitleContainer}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            Albums Transfer
          </Text>
          <Text style={styles.headerSubtitle} numberOfLines={1}>
            Choose albums to back up to SSD
          </Text>
        </View>
        <TouchableOpacity
          onPress={handleRescan}
          style={styles.rescanButton}
          disabled={isRescanning || isTransferring}
        >
          {isRescanning ? (
            <ActivityIndicator size="small" color="#4dabf7" />
          ) : (
            <View style={styles.rescanRow}>
              <Text style={styles.rescanIcon}>🔄</Text>
              <Text style={styles.rescanButtonText}>Rescan</Text>
            </View>
          )}
        </TouchableOpacity>
      </View>

      {/* Active Transfer Progress Banner */}
      {isTransferring && (
        <View style={styles.transferProgressCard}>
          <ActivityIndicator size="small" color="#4dabf7" style={{ marginRight: 10 }} />
          <View style={{ flex: 1 }}>
            <Text style={styles.transferProgressTitle}>Transferring to Memoir SSD...</Text>
            <Text style={styles.transferProgressStatus} numberOfLines={1}>
              {transferStatus}
            </Text>
          </View>
        </View>
      )}

      {/* Info Callout */}
      <View style={styles.infoCallout}>
        <Text style={styles.infoTitle}>Selective Album Vault Transfer</Text>
        <Text style={styles.infoBody}>
          Memoir does not automatically upload your entire gallery. Only albums you choose to transfer
          are archived onto your home SSD vault. Tap "Transfer to SSD" to begin archiving.
        </Text>
      </View>

      {/* Utilities / Recently Deleted */}
      {onNavigateTrash && (
        <TouchableOpacity
          style={styles.trashRow}
          onPress={onNavigateTrash}
          activeOpacity={0.7}
        >
          <View style={styles.trashIconBox}>
            <Text style={styles.trashIcon}>🗑️</Text>
          </View>
          <View style={styles.trashTextContainer}>
            <Text style={styles.trashTitle}>Recently Deleted</Text>
            <Text style={styles.trashSubtitle}>
              Recover or permanently delete trashed media on SSD
            </Text>
          </View>
          <Text style={styles.trashChevron}>›</Text>
        </TouchableOpacity>
      )}

      {/* Utility: Clean Missing Photos */}
      <TouchableOpacity
        style={styles.trashRow}
        onPress={handleCleanMissingPhotos}
        disabled={isPruning}
        activeOpacity={0.7}
      >
        <View style={[styles.trashIconBox, { backgroundColor: 'rgba(81, 207, 102, 0.15)' }]}>
          {isPruning ? (
            <ActivityIndicator size="small" color="#51cf66" />
          ) : (
            <Text style={styles.trashIcon}>🧹</Text>
          )}
        </View>
        <View style={styles.trashTextContainer}>
          <Text style={styles.trashTitle}>Clean Missing Photos</Text>
          <Text style={styles.trashSubtitle}>
            Prune local records of photos deleted from device
          </Text>
        </View>
        <Text style={styles.trashChevron}>›</Text>
      </TouchableOpacity>

      {/* Albums List */}
      {isLoading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#4dabf7" />
        </View>
      ) : albums.length === 0 ? (
        <View style={styles.centerContainer}>
          <Text style={styles.emptyText}>No device albums discovered yet.</Text>
          <TouchableOpacity
            style={styles.rescanLargeButton}
            onPress={handleRescan}
            disabled={isRescanning}
          >
            <Text style={styles.rescanLargeButtonText}>Scan Device Albums</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <FlatList
          data={albums}
          renderItem={renderItem}
          keyExtractor={(item) => item.album_id}
          contentContainerStyle={styles.listContent}
        />
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: '#121212',
    paddingTop: Platform.OS === 'android' ? (RNStatusBar.currentHeight || 28) : 0,
  },
  header: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#222222',
  },
  backButton: {
    padding: 6,
  },
  backButtonText: {
    color: '#4dabf7',
    fontSize: 15,
    fontWeight: '600',
  },
  headerTitleContainer: {
    flex: 1,
    marginRight: 10,
  },
  headerTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: 0.3,
  },
  headerSubtitle: {
    fontSize: 11,
    color: '#8b8b9e',
    marginTop: 2,
  },
  rescanButton: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    backgroundColor: '#162235',
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#1971c2',
  },
  rescanRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  rescanIcon: {
    fontSize: 12,
    marginRight: 4,
  },
  rescanButtonText: {
    color: '#74c0fc',
    fontSize: 13,
    fontWeight: '700',
  },
  transferProgressCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#162235',
    borderColor: '#1971c2',
    borderWidth: 1,
    marginHorizontal: 16,
    marginTop: 12,
    padding: 12,
    borderRadius: 8,
  },
  transferProgressTitle: {
    color: '#74c0fc',
    fontSize: 13,
    fontWeight: '700',
  },
  transferProgressStatus: {
    color: '#adb5bd',
    fontSize: 11,
    marginTop: 2,
  },
  infoCallout: {
    backgroundColor: '#182433',
    margin: 16,
    padding: 14,
    borderRadius: 8,
    borderLeftWidth: 4,
    borderLeftColor: '#4dabf7',
  },
  infoTitle: {
    color: '#74c0fc',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 4,
  },
  infoBody: {
    color: '#ced4da',
    fontSize: 12,
    lineHeight: 18,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingBottom: 24,
  },
  albumRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: '#1c1c1c',
    padding: 16,
    borderRadius: 8,
    marginBottom: 10,
  },
  albumInfo: {
    flex: 1,
    marginRight: 12,
  },
  albumTitle: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
  },
  albumSubtitle: {
    color: '#868e96',
    fontSize: 12,
    marginTop: 4,
  },
  actionGroup: {
    alignItems: 'flex-end',
    gap: 4,
  },
  transferButton: {
    backgroundColor: '#1971c2',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 6,
  },
  buttonDisabled: {
    opacity: 0.5,
  },
  transferButtonText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  queuedBadge: {
    backgroundColor: '#2b8a3e',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  queuedBadgeText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '700',
  },
  retransferButton: {
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  retransferButtonText: {
    color: '#74c0fc',
    fontSize: 11,
    fontWeight: '600',
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  emptyText: {
    color: '#868e96',
    fontSize: 15,
    marginBottom: 16,
  },
  rescanLargeButton: {
    backgroundColor: '#1971c2',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 8,
  },
  rescanLargeButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: 'bold',
  },
  trashRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#181f2a',
    marginHorizontal: 16,
    marginBottom: 12,
    padding: 12,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#263345',
  },
  trashIconBox: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: 'rgba(255, 107, 107, 0.15)',
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 12,
  },
  trashIcon: {
    fontSize: 18,
  },
  trashTextContainer: {
    flex: 1,
  },
  trashTitle: {
    color: '#f8f9fa',
    fontSize: 15,
    fontWeight: '700',
  },
  trashSubtitle: {
    color: '#868e96',
    fontSize: 12,
    marginTop: 2,
  },
  trashChevron: {
    color: '#495057',
    fontSize: 22,
    fontWeight: '300',
    marginLeft: 8,
  },
});
