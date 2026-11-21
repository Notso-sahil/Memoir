/**
 * Family Shared Album Screen for Memoir Mobile.
 *
 * Displays memories contributed by all family members.
 * Supports filtering by family member folder, instant full-resolution preview,
 * and owner-initiated unshare (which preserves the photo in private folder).
 */

import { FlashList } from '@shopify/flash-list';
import { Image } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Platform,
  RefreshControl,
  SafeAreaView,
  StatusBar as RNStatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { fetchSharedAlbum, trashSharedItem, unshareItem } from '../services/shared_album_api';
import { LocalAssetLedgerRow, SharedAlbumItem } from '../types/contracts';

interface SharedAlbumScreenProps {
  serverBaseUrl: string;
  token: string;
  currentUserId: string;
  onSelectAsset: (asset: LocalAssetLedgerRow) => void;
  onNavigateProfile?: () => void;
}

const { width } = Dimensions.get('window');
const COLUMN_COUNT = 3;
const TILE_SIZE = width / COLUMN_COUNT;

export const SharedAlbumScreen: React.FC<SharedAlbumScreenProps> = ({
  serverBaseUrl,
  token,
  currentUserId,
  onSelectAsset,
  onNavigateProfile,
}) => {
  const [items, setItems] = useState<SharedAlbumItem[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<string>('ALL');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const loadSharedMemories = useCallback(async () => {
    if (!serverBaseUrl || !token) {
      setErrorMessage('Connect to Memoir vault to view shared family album.');
      setIsLoading(false);
      return;
    }

    try {
      setErrorMessage(null);
      const res = await fetchSharedAlbum(serverBaseUrl, token, null, 100);
      setItems(res.items);
    } catch (err: any) {
      setErrorMessage(err.message || 'Could not load shared album');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [serverBaseUrl, token]);

  useEffect(() => {
    loadSharedMemories();
  }, [loadSharedMemories]);

  const onRefresh = () => {
    setIsRefreshing(true);
    loadSharedMemories();
  };

  // Distinct folder tabs from all contributors
  const availableFolders = useMemo(() => {
    const folders = new Set<string>();
    for (const item of items) {
      const name = item.shared_by_folder_name || item.shared_by_display_name;
      if (name) folders.add(name);
    }
    return ['ALL', ...Array.from(folders)];
  }, [items]);

  // Filtered items based on folder selection
  const filteredItems = useMemo(() => {
    if (selectedFolder === 'ALL') return items;
    return items.filter(
      (item) =>
        (item.shared_by_folder_name || item.shared_by_display_name) === selectedFolder
    );
  }, [items, selectedFolder]);

  const handleTilePress = (item: SharedAlbumItem) => {
    // Construct local ledger equivalent row for MediaViewerModal
    const mockRow: LocalAssetLedgerRow = {
      device_asset_id: item.asset_id,
      sha256_hash: null,
      quick_signature: `shared_${item.shared_item_id}`,
      album_id: 'shared',
      media_type: item.media_type,
      filename: `Shared Memory by ${item.shared_by_display_name}`,
      file_size_bytes: 0,
      captured_at: new Date(item.captured_at).getTime(),
      duration_seconds: item.duration_seconds,
      sync_state: 'SYNCED_BOTH',
      manual_override: 'NONE',
      server_asset_id: item.asset_id,
      thumbhash: item.thumbhash,
      local_uri: null, // Stream original from SSD
      is_shared: 1,
      shared_album_item_id: item.shared_item_id,
      updated_at: Date.now(),
    };
    onSelectAsset(mockRow);
  };

  const handleTrash = (item: SharedAlbumItem) => {
    Alert.alert(
      'Move to Vault Trash?',
      'This media will be removed from the shared album and moved to the vault trash folder. It will be permanently deleted after 30 days.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Move to Trash',
          style: 'destructive',
          onPress: async () => {
            try {
              await trashSharedItem(serverBaseUrl, token, item.shared_item_id);
              setItems((prev) => prev.filter((i) => i.shared_item_id !== item.shared_item_id));
              Alert.alert('Moved to Trash', 'Photo moved to vault trash. Recoverable for 30 days.');
            } catch (err: any) {
              Alert.alert('Trash Failed', err.message || 'Could not move media to trash.');
            }
          },
        },
      ]
    );
  };

  const handleTileLongPress = (item: SharedAlbumItem) => {
    const isOwner = item.shared_by_user_id === currentUserId;

    if (isOwner) {
      Alert.alert(
        'Shared Memory Options',
        `Shared by you\nDate: ${new Date(item.captured_at).toLocaleDateString()}`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Remove from Shared (Keep Private)',
            onPress: async () => {
              try {
                await unshareItem(serverBaseUrl, token, item.shared_item_id);
                setItems((prev) => prev.filter((i) => i.shared_item_id !== item.shared_item_id));
                Alert.alert('Removed', 'Photo has been removed from the shared album.');
              } catch (err: any) {
                Alert.alert('Error', err.message || 'Failed to remove from shared album');
              }
            },
          },
          {
            text: 'Move to Trash (30 Days)',
            style: 'destructive',
            onPress: () => handleTrash(item),
          },
        ]
      );
    } else {
      Alert.alert(
        'Shared Memory Options',
        `Contributed by: ${item.shared_by_display_name}\nFolder: ${item.shared_by_folder_name}\nDate: ${new Date(
          item.captured_at
        ).toLocaleDateString()}`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Move to Trash (30 Days)',
            style: 'destructive',
            onPress: () => handleTrash(item),
          },
        ]
      );
    }
  };

  const renderItem = ({ item }: { item: SharedAlbumItem }) => {
    const thumbUrl = `${serverBaseUrl}/api/v1/media/thumb/${item.asset_id}`;
    return (
      <TouchableOpacity
        style={styles.tile}
        onPress={() => handleTilePress(item)}
        onLongPress={() => handleTileLongPress(item)}
        activeOpacity={0.8}
      >
        <Image
          source={{
            uri: thumbUrl,
            headers: { Authorization: `Bearer ${token}` },
          }}
          placeholder={item.thumbhash ? { thumbhash: item.thumbhash } : undefined}
          style={styles.tileImage}
          contentFit="cover"
          transition={150}
        />

        {/* Sharer Name Pill */}
        <View style={styles.sharerBadge}>
          <Text style={styles.sharerText} numberOfLines={1}>
            {item.shared_by_display_name || item.shared_by_folder_name}
          </Text>
        </View>

        {/* Video Duration Badge */}
        {item.media_type === 'VIDEO' && (
          <View style={styles.videoBadge}>
            <Text style={styles.videoText}>▶ {Math.round(item.duration_seconds)}s</Text>
          </View>
        )}
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      {/* Header */}
      <View style={styles.header}>
        <View style={styles.headerLeft}>
          <Text style={styles.headerTitle}>Family Shared Album</Text>
          <Text style={styles.headerSubtitle}>
            Memories visible to everyone • Stored in owner's private vault
          </Text>
        </View>
        {onNavigateProfile && (
          <TouchableOpacity style={styles.profileButton} onPress={onNavigateProfile}>
            <Text style={styles.profileButtonIcon}>👤</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Contributor Folder Filter Bar */}
      {availableFolders.length > 1 && (
        <View style={styles.filterBar}>
          {availableFolders.map((folder) => {
            const isSelected = selectedFolder === folder;
            return (
              <TouchableOpacity
                key={folder}
                style={[styles.filterChip, isSelected && styles.filterChipActive]}
                onPress={() => setSelectedFolder(folder)}
              >
                <Text style={[styles.filterChipText, isSelected && styles.filterChipTextActive]}>
                  {folder === 'ALL' ? '🌐 All Family' : `📁 ${folder}`}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {/* Content */}
      {isLoading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#3b82f6" />
          <Text style={styles.loadingText}>Loading shared family album...</Text>
        </View>
      ) : errorMessage ? (
        <View style={styles.centerContainer}>
          <Text style={styles.errorIcon}>📡</Text>
          <Text style={styles.errorText}>{errorMessage}</Text>
          <TouchableOpacity style={styles.retryButton} onPress={loadSharedMemories}>
            <Text style={styles.retryButtonText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : filteredItems.length === 0 ? (
        <View style={styles.centerContainer}>
          <Text style={styles.emptyIcon}>👥</Text>
          <Text style={styles.emptyTitle}>No Shared Memories Yet</Text>
          <Text style={styles.emptySubtitle}>
            Any family member can share photos from their private library. They will appear here for everyone!
          </Text>
        </View>
      ) : (
        <FlashList
          data={filteredItems}
          renderItem={renderItem}
          keyExtractor={(item) => item.shared_item_id}
          numColumns={COLUMN_COUNT}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} tintColor="#3b82f6" />
          }
        />
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0a0a0c',
    paddingTop: Platform.OS === 'android' ? (RNStatusBar.currentHeight || 28) : 0,
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
  },
  headerLeft: {
    flex: 1,
    marginRight: 12,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: 0.3,
  },
  headerSubtitle: {
    fontSize: 12,
    color: '#8b8b9e',
    marginTop: 2,
  },
  profileButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: '#16161e',
    borderWidth: 1,
    borderColor: '#2b2b3d',
    justifyContent: 'center',
    alignItems: 'center',
  },
  profileButtonIcon: {
    fontSize: 16,
  },
  filterBar: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 8,
    gap: 8,
  },
  filterChip: {
    backgroundColor: '#16161e',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#2b2b3d',
  },
  filterChipActive: {
    backgroundColor: '#3b82f6',
    borderColor: '#3b82f6',
  },
  filterChipText: {
    color: '#a0a0b8',
    fontSize: 12,
    fontWeight: '600',
  },
  filterChipTextActive: {
    color: '#ffffff',
  },
  listContent: {
    paddingBottom: 24,
  },
  tile: {
    width: TILE_SIZE,
    height: TILE_SIZE,
    padding: 1,
    position: 'relative',
  },
  tileImage: {
    width: '100%',
    height: '100%',
    backgroundColor: '#16161e',
  },
  sharerBadge: {
    position: 'absolute',
    bottom: 6,
    left: 6,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
    maxWidth: TILE_SIZE - 12,
  },
  sharerText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '700',
  },
  videoBadge: {
    position: 'absolute',
    top: 6,
    right: 6,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  videoText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '700',
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 32,
  },
  loadingText: {
    color: '#a0a0b8',
    marginTop: 12,
    fontSize: 14,
  },
  errorIcon: {
    fontSize: 40,
    marginBottom: 8,
  },
  errorText: {
    color: '#f87171',
    textAlign: 'center',
    fontSize: 14,
    marginBottom: 16,
  },
  retryButton: {
    backgroundColor: '#3b82f6',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
  },
  retryButtonText: {
    color: '#ffffff',
    fontWeight: '700',
  },
  emptyIcon: {
    fontSize: 48,
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: '700',
    color: '#ffffff',
    marginBottom: 8,
  },
  emptySubtitle: {
    fontSize: 13,
    color: '#8b8b9e',
    textAlign: 'center',
    lineHeight: 20,
  },
});
