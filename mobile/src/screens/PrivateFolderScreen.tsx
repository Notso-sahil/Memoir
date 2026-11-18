/**
 * Private Folder Screen for Memoir Mobile.
 *
 * Displays the authenticated user's private memories stored in their personal
 * SSD directory (`storage/<folder_name>/`).
 *
 * Implements:
 * 1. Private photo/video gallery strictly accessible only to the owner
 * 2. Status badges distinguishing strictly private photos vs photos shared with family
 * 3. Quick action to "Share to Shared Album" or "Remove from Shared Album"
 * 4. Permanent delete option (moves to SSD .trash folder) — no "remove from private"
 */

import { FlashList } from '@shopify/flash-list';
import { Image } from 'expo-image';
import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Dimensions,
  Platform,
  RefreshControl,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  getTimelineAssets,
  updateAssetShareStatus,
} from '../db/ledger_queries';
import { shareAsset, unshareItem } from '../services/shared_album_api';
import { LocalAssetLedgerRow } from '../types/contracts';

interface PrivateFolderScreenProps {
  serverBaseUrl: string;
  token: string;
  displayName: string;
  folderName: string;
  onSelectAsset: (asset: LocalAssetLedgerRow) => void;
  onNavigateProfile?: () => void;
}

const { width } = Dimensions.get('window');
const COLUMN_COUNT = 3;
const TILE_SIZE = width / COLUMN_COUNT;

export const PrivateFolderScreen: React.FC<PrivateFolderScreenProps> = ({
  serverBaseUrl,
  token,
  displayName,
  folderName,
  onSelectAsset,
  onNavigateProfile,
}) => {
  const [assets, setAssets] = useState<LocalAssetLedgerRow[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const loadPrivateAssets = useCallback(async () => {
    try {
      const rows = await getTimelineAssets(150, 0);
      setAssets(rows);
    } catch {
      // Non-fatal
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadPrivateAssets();
  }, [loadPrivateAssets]);

  const onRefresh = () => {
    setIsRefreshing(true);
    loadPrivateAssets();
  };

  const handleShareToggle = (asset: LocalAssetLedgerRow) => {
    if (!asset.server_asset_id) {
      Alert.alert('Not Synced', 'This memory must be synced to your SSD vault before it can be shared with family.');
      return;
    }

    if (asset.is_shared === 1) {
      // Already shared: confirm unsharing
      Alert.alert(
        'Remove from Shared Album',
        'Remove this memory from the shared family album?\n\nIt will still remain safe in your private folder.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Remove from Shared',
            style: 'destructive',
            onPress: async () => {
              try {
                if (asset.shared_album_item_id) {
                  await unshareItem(serverBaseUrl, token, asset.shared_album_item_id);
                }
                await updateAssetShareStatus(asset.device_asset_id, false, null);
                loadPrivateAssets();
                Alert.alert('Unshared', 'Memory has been removed from the shared album.');
              } catch (err: any) {
                Alert.alert('Error', err.message || 'Failed to unshare asset');
              }
            },
          },
        ]
      );
    } else {
      // Share to shared album
      Alert.alert(
        'Share with Family',
        `Share this photo to the Family Shared Album?\n\nAll family members will be able to view it under "${displayName}". The file remains stored in your private folder on the SSD.`,
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Share to Album',
            onPress: async () => {
              try {
                const res = await shareAsset(serverBaseUrl, token, asset.server_asset_id!);
                await updateAssetShareStatus(asset.device_asset_id, true, res.shared_item_id);
                loadPrivateAssets();
                Alert.alert('Shared', 'Photo is now visible to all family members in the Shared Album!');
              } catch (err: any) {
                Alert.alert('Error', err.message || 'Failed to share asset');
              }
            },
          },
        ]
      );
    }
  };

  const handlePermanentDelete = (asset: LocalAssetLedgerRow) => {
    if (!asset.server_asset_id) {
      Alert.alert('Notice', 'This photo is only stored locally on your device.');
      return;
    }

    Alert.alert(
      'Permanent Deletion',
      'Move this memory to the external SSD .trash folder?\n\nNote: You cannot just "remove" photos from your private folder — they can only be deleted. It will be retained in SSD .trash for 30 days.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Move to Trash',
          style: 'destructive',
          onPress: async () => {
            try {
              await fetch(
                `${serverBaseUrl}/api/v1/media/${asset.server_asset_id}/trash?confirm_permanent_intent=true`,
                {
                  method: 'POST',
                  headers: { Authorization: `Bearer ${token}` },
                }
              );
              loadPrivateAssets();
              Alert.alert('Deleted', 'Memory moved to SSD .trash folder.');
            } catch (err: any) {
              Alert.alert('Error', err.message || 'Failed to delete asset');
            }
          },
        },
      ]
    );
  };

  const handleTileLongPress = (asset: LocalAssetLedgerRow) => {
    Alert.alert(
      asset.filename,
      `Location: storage/${folderName}/\nStatus: ${asset.is_shared === 1 ? '👥 Shared in Family Album' : '🔒 Private'}`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: asset.is_shared === 1 ? 'Remove from Shared Album' : 'Share to Shared Album',
          onPress: () => handleShareToggle(asset),
        },
        {
          text: 'Delete from SSD (Trash)',
          style: 'destructive',
          onPress: () => handlePermanentDelete(asset),
        },
      ]
    );
  };

  const renderItem = ({ item }: { item: LocalAssetLedgerRow }) => {
    const mediaUri =
      item.local_uri ||
      (item.server_asset_id && serverBaseUrl
        ? `${serverBaseUrl}/api/v1/media/thumb/${item.server_asset_id}`
        : null);

    return (
      <TouchableOpacity
        style={styles.tile}
        onPress={() => onSelectAsset(item)}
        onLongPress={() => handleTileLongPress(item)}
        activeOpacity={0.8}
      >
        {mediaUri ? (
          <Image
            source={{
              uri: mediaUri,
              headers: token ? { Authorization: `Bearer ${token}` } : undefined,
            }}
            placeholder={item.thumbhash ? { thumbhash: item.thumbhash } : undefined}
            style={styles.tileImage}
            contentFit="cover"
            transition={150}
          />
        ) : (
          <View style={styles.tilePlaceholder} />
        )}

        {/* Share Status Badge */}
        {item.is_shared === 1 ? (
          <View style={[styles.statusBadge, styles.sharedBadge]}>
            <Text style={styles.statusText}>👥 Shared</Text>
          </View>
        ) : (
          <View style={[styles.statusBadge, styles.privateBadge]}>
            <Text style={styles.statusText}>🔒 Private</Text>
          </View>
        )}

        {/* Video Duration */}
        {item.media_type === 'VIDEO' && (
          <View style={styles.videoBadge}>
            <Text style={styles.videoText}>▶ {Math.round(item.duration_seconds || 0)}s</Text>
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
          <Text style={styles.headerTitle}>{displayName || 'My'} Private Vault</Text>
          <Text style={styles.headerSubtitle}>
            📁 storage/{folderName || 'private'}/ • Only you can see these memories
          </Text>
        </View>
        {onNavigateProfile && (
          <TouchableOpacity style={styles.profileButton} onPress={onNavigateProfile}>
            <Text style={styles.profileButtonIcon}>👤</Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Info Pill */}
      <View style={styles.infoBanner}>
        <Text style={styles.infoBannerText}>
          💡 Photos here are stored on your SSD. Long press any photo to share it with family or delete it.
        </Text>
      </View>

      {/* Grid */}
      {assets.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyIcon}>📁</Text>
          <Text style={styles.emptyTitle}>Private Folder is Empty</Text>
          <Text style={styles.emptySubtitle}>
            Photos and videos backed up from your phone will appear here in your personal folder.
          </Text>
        </View>
      ) : (
        <FlashList
          data={assets}
          renderItem={renderItem}
          keyExtractor={(item) => item.device_asset_id}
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
    fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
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
  infoBanner: {
    marginHorizontal: 16,
    marginBottom: 8,
    backgroundColor: '#16161e',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#2b2b3d',
  },
  infoBannerText: {
    fontSize: 11,
    color: '#8b8b9e',
    lineHeight: 16,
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
  tilePlaceholder: {
    width: '100%',
    height: '100%',
    backgroundColor: '#1c1c24',
  },
  statusBadge: {
    position: 'absolute',
    bottom: 6,
    left: 6,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  sharedBadge: {
    backgroundColor: 'rgba(59, 130, 246, 0.85)',
  },
  privateBadge: {
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
  },
  statusText: {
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
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 32,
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
