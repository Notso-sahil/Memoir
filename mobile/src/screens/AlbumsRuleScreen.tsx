/**
 * Album Include / Exclude Rule Engine Screen for Memoir Mobile.
 *
 * Allows family members to toggle which albums are automatically backed up
 * vs which are excluded from server transfers.
 */

import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  SafeAreaView,
  StyleSheet,
  Switch,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { getAllAlbumRules, setAlbumInclusion } from '../db/ledger_queries';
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

  const handleToggle = async (albumId: string, currentValue: number) => {
    const newValue = currentValue === 1 ? false : true;
    try {
      await setAlbumInclusion(albumId, newValue);
      setAlbums((prev) =>
        prev.map((a) => (a.album_id === albumId ? { ...a, is_included: newValue ? 1 : 0 } : a))
      );
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Failed to update album rule');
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
    const isIncluded = item.is_included === 1;

    return (
      <View style={styles.albumRow}>
        <View style={styles.albumInfo}>
          <Text style={styles.albumTitle}>{item.album_title}</Text>
          <Text style={styles.albumSubtitle}>
            {item.asset_count} items • {isIncluded ? 'Auto-Sync to SSD' : 'Local Only'}
          </Text>
        </View>

        <Switch
          value={isIncluded}
          onValueChange={() => handleToggle(item.album_id, item.is_included)}
          trackColor={{ false: '#343a40', true: '#2b8a3e' }}
          thumbColor={isIncluded ? '#a9e34b' : '#ced4da'}
        />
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
        <Text style={styles.headerTitle}>Album Backup Rules</Text>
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
        <Text style={styles.infoTitle}>Selective Vault Archiving</Text>
        <Text style={styles.infoBody}>
          Included albums are automatically queued for backup to the Memoir SSD. Excluded albums stay
          on your phone and are never transmitted over your home network.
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
