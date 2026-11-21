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
import { scanAndSyncAlbumRules } from '../services/scanner';
import { AlbumSyncRuleRow } from '../types/contracts';

interface AlbumsRuleScreenProps {
  onBack?: () => void;
}

export const AlbumsRuleScreen: React.FC<AlbumsRuleScreenProps> = ({ onBack }) => {
  const [albums, setAlbums] = useState<AlbumSyncRuleRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRescanning, setIsRescanning] = useState(false);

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

  const handleTransfer = async (album: AlbumSyncRuleRow) => {
    try {
      const queuedCount = await markAlbumAssetsForTransfer(album.album_id);
      await setAlbumTransferQueued(album.album_id, true);
      setAlbums((prev) =>
        prev.map((a) => (a.album_id === album.album_id ? { ...a, transfer_queued: 1 } : a))
      );
      Alert.alert(
        'Album Queued for Transfer',
        `Queued ${queuedCount} photo(s)/video(s) from "${album.album_title}" for SSD transfer.\n\nConnect to your home vault or tap Sync to start uploading.`
      );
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
            <View style={styles.queuedBadge}>
              <Text style={styles.queuedBadgeText}>✓ Queued</Text>
            </View>
            <TouchableOpacity
              style={styles.retransferButton}
              onPress={() => handleTransfer(item)}
              activeOpacity={0.7}
            >
              <Text style={styles.retransferButtonText}>Sync New</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <TouchableOpacity
            style={styles.transferButton}
            onPress={() => handleTransfer(item)}
            activeOpacity={0.7}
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
        <Text style={styles.headerTitle}>Album Vault Transfer</Text>
        <TouchableOpacity onPress={handleRescan} style={styles.rescanButton} disabled={isRescanning}>
          {isRescanning ? (
            <ActivityIndicator size="small" color="#4dabf7" />
          ) : (
            <Text style={styles.rescanButtonText}>Rescan</Text>
          )}
        </TouchableOpacity>
      </View>

      {/* Info Callout */}
      <View style={styles.infoCallout}>
        <Text style={styles.infoTitle}>Selective Album Vault Transfer</Text>
        <Text style={styles.infoBody}>
          Memoir does not automatically upload your entire gallery. Only albums you choose to transfer
          are archived onto your home SSD vault. Tap "Transfer to SSD" to queue an album.
        </Text>
      </View>

      {/* Albums List */}
      {isLoading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#4dabf7" />
        </View>
      ) : albums.length === 0 ? (
        <View style={styles.centerContainer}>
          <Text style={styles.emptyText}>No device albums discovered yet.</Text>
          <TouchableOpacity style={styles.rescanLargeButton} onPress={handleRescan}>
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
  headerTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#ffffff',
  },
  rescanButton: {
    padding: 6,
  },
  rescanButtonText: {
    color: '#4dabf7',
    fontSize: 14,
    fontWeight: '600',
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
  transferButtonText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  queuedBadge: {
    backgroundColor: '#2b8a3e',
    paddingHorizontal: 10,
    paddingVertical: 4,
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
});
