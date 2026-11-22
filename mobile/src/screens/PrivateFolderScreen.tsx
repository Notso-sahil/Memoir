/**
 * Private Folder Screen for Memoir Mobile.
 *
 * Displays the authenticated user's private memories stored in their personal
 * SSD directory (`storage/<folder_name>/`).
 *
 * Implements:
 * 1. Private photo/video gallery strictly accessible only to the owner
 * 2. Multi-select mode with "Select All" toggle button
 * 3. Downward-arrow batch download saving selected media to device gallery
 * 4. Batch share to shared album and batch trash
 * 5. Passes full asset list and index to swipeable media viewer
 */

import { FlashList } from '@shopify/flash-list';
import { Image } from 'expo-image';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Modal,
  Platform,
  RefreshControl,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import {
  getPrivateVaultAssets,
  updateAssetShareStatus,
} from '../db/ledger_queries';
import { downloadBatchAssetsToGallery } from '../services/media_downloader';
import { shareAsset, unshareItem } from '../services/shared_album_api';
import { LocalAssetLedgerRow } from '../types/contracts';

interface PrivateFolderScreenProps {
  serverBaseUrl: string;
  token: string;
  displayName: string;
  folderName: string;
  onSelectAsset: (
    asset: LocalAssetLedgerRow,
    index?: number,
    assetList?: LocalAssetLedgerRow[]
  ) => void;
  onNavigateProfile?: () => void;
  onNavigateAlbums?: () => void;
}

const { width } = Dimensions.get('window');
const COLUMN_COUNT = 3;
const GAP = 1.5;
const TILE_SIZE = (width - (COLUMN_COUNT - 1) * GAP) / COLUMN_COUNT;

export const PrivateFolderScreen: React.FC<PrivateFolderScreenProps> = ({
  serverBaseUrl,
  token,
  displayName,
  folderName,
  onSelectAsset,
  onNavigateProfile,
  onNavigateAlbums,
}) => {
  const [assets, setAssets] = useState<LocalAssetLedgerRow[]>([]);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadStatus, setDownloadStatus] = useState('');
  const [isOverflowMenuOpen, setIsOverflowMenuOpen] = useState(false);

  const isSelectionMode = selectedIds.size > 0;
  const isAllSelected = assets.length > 0 && selectedIds.size === assets.length;

  const loadPrivateAssets = useCallback(async () => {
    try {
      const rows = await getPrivateVaultAssets(500, 0);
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

  // Selection handlers
  const handleTilePress = (item: LocalAssetLedgerRow, index: number) => {
    if (isSelectionMode) {
      const next = new Set(selectedIds);
      if (next.has(item.device_asset_id)) {
        next.delete(item.device_asset_id);
      } else {
        next.add(item.device_asset_id);
      }
      setSelectedIds(next);
    } else {
      onSelectAsset(item, index, assets);
    }
  };

  const handleTileLongPress = (item: LocalAssetLedgerRow) => {
    const next = new Set(selectedIds);
    next.add(item.device_asset_id);
    setSelectedIds(next);
  };

  const handleSelectAll = () => {
    if (isAllSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(assets.map((a) => a.device_asset_id)));
    }
  };

  const handleCancelSelection = () => {
    setSelectedIds(new Set());
  };

  // Batch Downward-Arrow Download to Phone Gallery
  const handleBatchDownload = async () => {
    const targets = assets.filter((a) => selectedIds.has(a.device_asset_id));
    if (targets.length === 0) return;

    setIsDownloading(true);
    setDownloadStatus(`Downloading 0 of ${targets.length}...`);

    try {
      const res = await downloadBatchAssetsToGallery(
        serverBaseUrl,
        token,
        targets,
        (curr, tot) => {
          setDownloadStatus(`Downloading ${curr} of ${tot}...`);
        }
      );
      Alert.alert(
        'Download Complete! 🎉',
        `Successfully saved ${res.savedCount} media file(s) directly to your device gallery.`
      );
      setSelectedIds(new Set());
    } catch (err: any) {
      Alert.alert('Download Interrupted', err?.message || 'Could not download selected files.');
    } finally {
      setIsDownloading(false);
      setDownloadStatus('');
    }
  };

  // Batch Share Selected Photos to Family Shared Album
  const handleBatchShare = async () => {
    const targets = assets.filter((a) => selectedIds.has(a.device_asset_id));
    const eligible = targets.filter((a) => a.server_asset_id && a.is_shared !== 1);

    if (eligible.length === 0) {
      Alert.alert('Notice', 'Selected items are either already shared or not yet on SSD vault.');
      return;
    }

    try {
      for (const asset of eligible) {
        const res = await shareAsset(serverBaseUrl, token, asset.server_asset_id!);
        await updateAssetShareStatus(asset.device_asset_id, true, res.shared_item_id);
      }
      await loadPrivateAssets();
      setSelectedIds(new Set());
      Alert.alert('Shared! 👥', `Shared ${eligible.length} photo(s) to the Family Shared Album.`);
    } catch (err: any) {
      Alert.alert('Share Failed', err.message || 'Could not share selected photos.');
    }
  };

  // Batch Trash Selected Photos to SSD .trash
  const handleBatchTrash = () => {
    const targets = assets.filter((a) => selectedIds.has(a.device_asset_id));
    if (targets.length === 0) return;

    Alert.alert(
      'Move to SSD Trash',
      `Move ${targets.length} selected item(s) to the external SSD .trash folder?\n\nThey will be retained for 30 days before permanent deletion.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Move to Trash',
          style: 'destructive',
          onPress: async () => {
            try {
              for (const asset of targets) {
                if (asset.server_asset_id) {
                  await fetch(
                    `${serverBaseUrl}/api/v1/media/${asset.server_asset_id}/trash?confirm_permanent_intent=true`,
                    {
                      method: 'POST',
                      headers: { Authorization: `Bearer ${token}` },
                    }
                  );
                }
              }
              await loadPrivateAssets();
              setSelectedIds(new Set());
              Alert.alert('Deleted', `Moved ${targets.length} item(s) to SSD .trash.`);
            } catch (err: any) {
              Alert.alert('Trash Failed', err.message || 'Could not trash selected items.');
            }
          },
        },
      ]
    );
  };

  const renderItem = ({ item, index }: { item: LocalAssetLedgerRow; index: number }) => {
    const isSelected = selectedIds.has(item.device_asset_id);
    const mediaUri =
      item.local_uri ||
      (item.server_asset_id && serverBaseUrl
        ? `${serverBaseUrl}/api/v1/media/thumb/${item.server_asset_id}`
        : null);

    return (
      <TouchableOpacity
        style={[styles.tile, isSelected && styles.tileSelected]}
        onPress={() => handleTilePress(item, index)}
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

        {/* Selection Indicator Checkmark */}
        {isSelectionMode && (
          <View style={[styles.selectIndicator, isSelected && styles.selectIndicatorActive]}>
            {isSelected && <Text style={styles.checkmarkText}>✓</Text>}
          </View>
        )}

        {/* Share Status Badge (hidden in selection mode for clean look) */}
        {!isSelectionMode && item.is_shared === 1 && (
          <View style={[styles.statusBadge, styles.sharedBadge]}>
            <Text style={styles.statusText}>👥 Shared</Text>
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
      {/* Top Action Bar (Normal Header or Multi-Select Bar) */}
      {isSelectionMode ? (
        <View style={styles.selectionBar}>
          <TouchableOpacity onPress={handleCancelSelection} style={styles.cancelButton}>
            <Text style={styles.cancelButtonText}>✕</Text>
          </TouchableOpacity>
          <Text style={styles.selectionCount}>{selectedIds.size} selected</Text>

          <View style={styles.selectionActions}>
            {/* Select All Toggle Button */}
            <TouchableOpacity onPress={handleSelectAll} style={styles.actionPillSelectAll}>
              <Text style={styles.actionPillText}>
                {isAllSelected ? 'Deselect All' : 'Select All'}
              </Text>
            </TouchableOpacity>

            {/* Downward Arrow Batch Download */}
            <TouchableOpacity
              onPress={handleBatchDownload}
              style={[styles.actionPill, styles.downloadPill]}
              disabled={isDownloading}
            >
              {isDownloading ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <View style={styles.downloadRow}>
                  <Text style={styles.downloadIcon}>⬇️</Text>
                  <Text style={styles.actionPillText}>Download</Text>
                </View>
              )}
            </TouchableOpacity>

            {/* More Options Overflow Button (...) */}
            <TouchableOpacity
              onPress={() => setIsOverflowMenuOpen(true)}
              style={[styles.actionPill, styles.morePill]}
            >
              <Text style={styles.morePillText}>•••</Text>
            </TouchableOpacity>
          </View>
        </View>
      ) : (
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={styles.headerTitle}>{displayName || 'My'} Private Vault</Text>
            <Text style={styles.headerSubtitle}>
              📁 storage/{folderName || 'private'}/ • Verified on SSD
            </Text>
          </View>
          {onNavigateProfile && (
            <TouchableOpacity style={styles.profileButton} onPress={onNavigateProfile}>
              <Text style={styles.profileButtonIcon}>👤</Text>
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* Overflow Action Sheet Modal */}
      <Modal
        visible={isOverflowMenuOpen}
        transparent={true}
        animationType="fade"
        onRequestClose={() => setIsOverflowMenuOpen(false)}
      >
        <TouchableOpacity
          style={styles.modalBackdrop}
          activeOpacity={1}
          onPress={() => setIsOverflowMenuOpen(false)}
        >
          <View style={styles.modalSheet}>
            <View style={styles.modalSheetHandle} />
            <Text style={styles.modalSheetTitle}>{selectedIds.size} Photo(s) Selected</Text>

            {/* Share to Family Album */}
            <TouchableOpacity
              style={styles.modalOptionRow}
              onPress={() => {
                setIsOverflowMenuOpen(false);
                handleBatchShare();
              }}
            >
              <Text style={styles.modalOptionIcon}>👥</Text>
              <View style={styles.modalOptionTextContainer}>
                <Text style={styles.modalOptionTitle}>Share with Family</Text>
                <Text style={styles.modalOptionSubtitle}>
                  Make selected photos visible in the Shared Album
                </Text>
              </View>
            </TouchableOpacity>

            {/* Move to SSD Trash */}
            <TouchableOpacity
              style={styles.modalOptionRow}
              onPress={() => {
                setIsOverflowMenuOpen(false);
                handleBatchTrash();
              }}
            >
              <Text style={styles.modalOptionIcon}>🗑️</Text>
              <View style={styles.modalOptionTextContainer}>
                <Text style={[styles.modalOptionTitle, styles.dangerText]}>Move to SSD Trash</Text>
                <Text style={styles.modalOptionSubtitle}>
                  Moves files to .trash on SSD (30-day recovery)
                </Text>
              </View>
            </TouchableOpacity>

            {/* Cancel Button */}
            <TouchableOpacity
              style={styles.modalCancelButton}
              onPress={() => setIsOverflowMenuOpen(false)}
            >
              <Text style={styles.modalCancelText}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Download Progress Banner */}
      {isDownloading && downloadStatus ? (
        <View style={styles.downloadBanner}>
          <ActivityIndicator size="small" color="#4dabf7" style={{ marginRight: 8 }} />
          <Text style={styles.downloadBannerText}>{downloadStatus}</Text>
        </View>
      ) : (
        !isSelectionMode && (
          <View style={styles.infoBanner}>
            <Text style={styles.infoBannerText}>
              💡 Long-press any photo to multi-select, select all, download, or access more options (•••).
            </Text>
          </View>
        )
      )}

      {/* Grid */}
      {assets.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyIcon}>📁</Text>
          <Text style={styles.emptyTitle}>Private Vault is Empty</Text>
          <Text style={styles.emptySubtitle}>
            No photos or videos have been transferred to your SSD vault yet. Go to the Albums tab to choose which albums to transfer to your private folder (storage/{folderName || 'private'}/).
          </Text>
          {onNavigateAlbums && (
            <TouchableOpacity style={styles.goToAlbumsButton} onPress={onNavigateAlbums}>
              <Text style={styles.goToAlbumsButtonText}>Choose Albums to Transfer ➔</Text>
            </TouchableOpacity>
          )}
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
  selectionBar: {
    height: 56,
    backgroundColor: '#141d2b',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#1e3a5f',
  },
  cancelButton: {
    padding: 6,
    marginRight: 8,
  },
  cancelButtonText: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: 'bold',
  },
  selectionCount: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
    flex: 1,
  },
  selectionActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionPillSelectAll: {
    backgroundColor: '#2b3a4a',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    marginRight: 6,
  },
  actionPill: {
    backgroundColor: '#1e293b',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    marginRight: 6,
  },
  actionPillText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: 'bold',
  },
  downloadPill: {
    backgroundColor: '#1971c2',
  },
  downloadRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  downloadIcon: {
    fontSize: 12,
    marginRight: 3,
  },
  trashPill: {
    backgroundColor: '#7f1d1d',
    marginRight: 0,
  },
  trashPillText: {
    color: '#fca5a5',
    fontSize: 12,
    fontWeight: 'bold',
  },
  morePill: {
    backgroundColor: '#2b303c',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
    marginRight: 0,
  },
  morePillText: {
    color: '#90caf9',
    fontSize: 13,
    fontWeight: 'bold',
    letterSpacing: 1,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#181b24',
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 36 : 24,
    borderTopWidth: 1,
    borderTopColor: '#2b303c',
  },
  modalSheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#495057',
    alignSelf: 'center',
    marginBottom: 14,
  },
  modalSheetTitle: {
    color: '#adb5bd',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 12,
  },
  modalOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: '#252936',
  },
  modalOptionIcon: {
    fontSize: 22,
    marginRight: 14,
  },
  modalOptionTextContainer: {
    flex: 1,
  },
  modalOptionTitle: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '600',
  },
  modalOptionSubtitle: {
    color: '#868e96',
    fontSize: 12,
    marginTop: 2,
  },
  dangerText: {
    color: '#ff6b6b',
  },
  modalCancelButton: {
    marginTop: 14,
    paddingVertical: 13,
    borderRadius: 10,
    backgroundColor: '#252936',
    alignItems: 'center',
  },
  modalCancelText: {
    color: '#ced4da',
    fontSize: 15,
    fontWeight: '600',
  },
  goToAlbumsButton: {
    marginTop: 18,
    paddingVertical: 12,
    paddingHorizontal: 20,
    backgroundColor: '#1971c2',
    borderRadius: 8,
    alignItems: 'center',
  },
  goToAlbumsButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
  },
  downloadBanner: {
    backgroundColor: '#0c2d48',
    paddingVertical: 8,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: 1,
    borderBottomColor: '#1971c2',
  },
  downloadBannerText: {
    color: '#a5d8ff',
    fontSize: 12,
    fontWeight: '600',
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
    marginRight: GAP,
    marginBottom: GAP,
    position: 'relative',
    backgroundColor: '#0a0e14',
  },
  tileSelected: {
    opacity: 0.85,
    borderWidth: 2,
    borderColor: '#3b82f6',
  },
  selectIndicator: {
    position: 'absolute',
    top: 6,
    left: 6,
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: '#ffffff',
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  selectIndicatorActive: {
    backgroundColor: '#3b82f6',
    borderColor: '#3b82f6',
  },
  checkmarkText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: 'bold',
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
