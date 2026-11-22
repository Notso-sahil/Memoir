/**
 * Family Shared Album Screen for Memoir Mobile.
 *
 * Displays memories contributed by all family members.
 * Supports:
 * 1. Filtering by family member folder
 * 2. Multi-select mode with "Select All" toggle button
 * 3. Downward-arrow batch download saving selected shared media to device gallery
 * 4. 30-day trash option
 * 5. Passes full shared asset list and index to swipeable media viewer
 */

import { FlashList } from '@shopify/flash-list';
import { Image } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  useWindowDimensions,
  View,
} from 'react-native';
import { DragSelectGrid, computeUniformGridBounds } from '../components/DragSelectGrid';
import {
  markAssetServerTrashed,
  markAssetServerTrashedBySharedItemId,
  updateAssetShareStatusByServerAssetId,
} from '../db/ledger_queries';
import { downloadBatchAssetsToGallery } from '../services/media_downloader';
import { fetchSharedAlbum, trashSharedItem, unshareItem } from '../services/shared_album_api';
import { LocalAssetLedgerRow, SharedAlbumItem } from '../types/contracts';

interface SharedAlbumScreenProps {
  serverBaseUrl: string;
  token: string;
  currentUserId: string;
  onSelectAsset: (
    asset: LocalAssetLedgerRow,
    index?: number,
    assetList?: LocalAssetLedgerRow[]
  ) => void;
}

export const SharedAlbumScreen: React.FC<SharedAlbumScreenProps> = ({
  serverBaseUrl,
  token,
  currentUserId,
  onSelectAsset,
}) => {
  const [items, setItems] = useState<SharedAlbumItem[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<string>('ALL');
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isExplicitSelectionMode, setIsExplicitSelectionMode] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadStatus, setDownloadStatus] = useState('');
  const [isOverflowMenuOpen, setIsOverflowMenuOpen] = useState(false);

  const scrollYRef = useRef(0);
  const flashListRef = useRef<any>(null);

  // Dynamic responsive grid metrics for all phones, tablets & iPads
  const { width: windowWidth } = useWindowDimensions();
  const numColumns = windowWidth >= 1024 ? 6 : windowWidth >= 768 ? 5 : windowWidth >= 600 ? 4 : 3;
  const gap = 1.5;
  const tileSize = (windowWidth - (numColumns - 1) * gap) / numColumns;

  const loadSharedMemories = useCallback(async () => {
    if (!serverBaseUrl || !token) {
      setErrorMessage('Connect to Memoir vault to view shared family album.');
      setIsLoading(false);
      return;
    }

    try {
      setErrorMessage(null);
      const res = await fetchSharedAlbum(serverBaseUrl, token, null, 150);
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

  // Convert filtered items to LocalAssetLedgerRow format for MediaViewerModal
  const mockRows: LocalAssetLedgerRow[] = useMemo(() => {
    return filteredItems.map((item) => ({
      device_asset_id: item.asset_id,
      sha256_hash: null,
      quick_signature: `shared_${item.shared_item_id}`,
      album_id: 'shared',
      media_type: item.media_type,
      filename: `Shared_${(item.shared_by_display_name || item.shared_by_folder_name || 'Memory').replace(/\s+/g, '_')}_${item.asset_id.slice(0, 8)}.${item.media_type === 'VIDEO' ? 'mp4' : 'jpg'}`,
      file_size_bytes: 0,
      captured_at: new Date(item.captured_at).getTime(),
      duration_seconds: item.duration_seconds,
      sync_state: 'SYNCED_BOTH',
      manual_override: 'NONE',
      server_asset_id: item.asset_id,
      thumbhash: item.thumbhash,
      local_uri: null,
      is_shared: 1,
      shared_album_item_id: item.shared_item_id,
      updated_at: Date.now(),
    }));
  }, [filteredItems]);

  const isSelectionMode = isExplicitSelectionMode || selectedIds.size > 0;
  const isAllSelected =
    filteredItems.length > 0 && selectedIds.size === filteredItems.length;

  // Precompute uniform grid layout boundaries for drag-to-select
  const itemBounds = useMemo(() => {
    return computeUniformGridBounds(
      filteredItems.map((i) => i.shared_item_id),
      tileSize,
      gap,
      numColumns
    );
  }, [filteredItems, tileSize, gap, numColumns]);

  const handleTilePress = (item: SharedAlbumItem, index: number) => {
    if (isSelectionMode) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(item.shared_item_id)) {
          next.delete(item.shared_item_id);
        } else {
          next.add(item.shared_item_id);
        }
        return next;
      });
    } else {
      onSelectAsset(mockRows[index], index, mockRows);
    }
  };

  const handleTileLongPress = (item: SharedAlbumItem) => {
    setIsExplicitSelectionMode(true);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.add(item.shared_item_id);
      return next;
    });
  };

  const handleSelectAll = () => {
    if (isAllSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredItems.map((i) => i.shared_item_id)));
    }
  };

  const handleCancelSelection = () => {
    setSelectedIds(new Set());
    setIsExplicitSelectionMode(false);
  };

  // Batch Downward-Arrow Download to Phone Gallery
  const handleBatchDownload = async () => {
    const targetRows = mockRows.filter((row) =>
      selectedIds.has(row.shared_album_item_id || '')
    );
    if (targetRows.length === 0) return;

    setIsDownloading(true);
    setDownloadStatus(`Downloading 0 of ${targetRows.length}...`);

    try {
      const res = await downloadBatchAssetsToGallery(
        serverBaseUrl,
        token,
        targetRows,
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

  // Batch Unshare Selected Items from Shared Album
  const handleBatchUnshare = () => {
    const targetItems = items.filter((i) => selectedIds.has(i.shared_item_id));
    if (targetItems.length === 0) return;

    Alert.alert(
      'Remove from Shared Album?',
      `Remove ${targetItems.length} selected memory item(s) from the Family Shared Album?\n\nThey will remain 100% safe in the owner's private SSD vault.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove from Shared',
          style: 'destructive',
          onPress: async () => {
            try {
              for (const item of targetItems) {
                await unshareItem(serverBaseUrl, token, item.shared_item_id);
                if (item.asset_id) {
                  await updateAssetShareStatusByServerAssetId(item.asset_id, false, null);
                }
              }
              setItems((prev) =>
                prev.filter((i) => !selectedIds.has(i.shared_item_id))
              );
              setSelectedIds(new Set());
              setIsExplicitSelectionMode(false);
              Alert.alert('Removed', `Removed ${targetItems.length} item(s) from the shared album.`);
            } catch (err: any) {
              Alert.alert('Remove Failed', err.message || 'Could not remove items from shared album.');
            }
          },
        },
      ]
    );
  };

  // Batch Trash Selected Shared Items
  const handleBatchTrash = () => {
    const targetItems = items.filter((i) => selectedIds.has(i.shared_item_id));
    if (targetItems.length === 0) return;

    Alert.alert(
      'Move to Vault Trash?',
      `Move ${targetItems.length} selected shared media to the vault trash folder?\n\nThey will be permanently deleted after 30 days.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Move to Trash',
          style: 'destructive',
          onPress: async () => {
            try {
              for (const item of targetItems) {
                await trashSharedItem(serverBaseUrl, token, item.shared_item_id);
                if (item.asset_id) {
                  await markAssetServerTrashed(item.asset_id);
                }
                await markAssetServerTrashedBySharedItemId(item.shared_item_id);
              }
              setItems((prev) =>
                prev.filter((i) => !selectedIds.has(i.shared_item_id))
              );
              setSelectedIds(new Set());
              setIsExplicitSelectionMode(false);
              Alert.alert('Moved to Trash', `Moved ${targetItems.length} media item(s) to vault trash.`);
            } catch (err: any) {
              Alert.alert('Trash Failed', err.message || 'Could not trash selected media.');
            }
          },
        },
      ]
    );
  };

  const renderItem = ({ item, index }: { item: SharedAlbumItem; index: number }) => {
    const isSelected = selectedIds.has(item.shared_item_id);
    const thumbUrl = `${serverBaseUrl}/api/v1/media/thumb/${item.asset_id}`;

    return (
      <TouchableOpacity
        style={[
          styles.tile,
          { width: tileSize, height: tileSize, marginRight: gap, marginBottom: gap },
          isSelected && styles.tileSelected,
        ]}
        onPress={() => handleTilePress(item, index)}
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

        {/* Selection Indicator Checkmark */}
        {isSelectionMode && (
          <View style={[styles.selectIndicator, isSelected && styles.selectIndicatorActive]}>
            {isSelected && <Text style={styles.checkmarkText}>✓</Text>}
          </View>
        )}

        {/* Sharer Name Pill */}
        {!isSelectionMode && (
          <View style={styles.sharerBadge}>
            <Text style={styles.sharerText} numberOfLines={1}>
              {item.shared_by_display_name || item.shared_by_folder_name}
            </Text>
          </View>
        )}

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
      {/* Top Action Bar (Normal Header or Multi-Select Bar) */}
      {isSelectionMode ? (
        <View style={styles.selectionBar}>
          <TouchableOpacity onPress={handleCancelSelection} style={styles.cancelButton}>
            <Text style={styles.cancelButtonText}>✕</Text>
          </TouchableOpacity>
          <Text style={styles.selectionCount} numberOfLines={1}>
            {selectedIds.size === 0
              ? 'Select Items'
              : `${selectedIds.size} ${selectedIds.size === 1 ? 'memory' : 'memories'} selected`}
          </Text>
          <TouchableOpacity onPress={handleSelectAll} style={styles.actionPillSelectAll}>
            <Text style={styles.actionPillSelectAllText}>
              {isAllSelected ? 'Deselect All' : 'Select All'}
            </Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={styles.headerTitle} numberOfLines={1}>Family Shared Album</Text>
            <Text style={styles.headerSubtitle} numberOfLines={1}>
              Memories visible to everyone • Stored on SSD
            </Text>
          </View>
          <View style={styles.headerRight}>
            <TouchableOpacity
              style={styles.selectNavButton}
              onPress={() => setIsExplicitSelectionMode(true)}
            >
              <Text style={styles.selectNavText}>Select</Text>
            </TouchableOpacity>
          </View>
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
            <Text style={styles.modalSheetTitle}>{selectedIds.size} Shared Item(s) Selected</Text>

            {/* Remove from Shared Album (Unshare) */}
            <TouchableOpacity
              style={styles.modalOptionRow}
              onPress={() => {
                setIsOverflowMenuOpen(false);
                handleBatchUnshare();
              }}
            >
              <Text style={styles.modalOptionIcon}>🚫</Text>
              <View style={styles.modalOptionTextContainer}>
                <Text style={styles.modalOptionTitle}>Remove from Shared Album</Text>
                <Text style={styles.modalOptionSubtitle}>
                  Hide from family album • Remains safe in your private SSD vault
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
                  Moves shared items to .trash on SSD (30-day recovery)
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
      {isDownloading && downloadStatus && (
        <View style={styles.downloadBanner}>
          <ActivityIndicator size="small" color="#4dabf7" style={{ marginRight: 8 }} />
          <Text style={styles.downloadBannerText}>{downloadStatus}</Text>
        </View>
      )}

      {/* Contributor Folder Filter Bar */}
      {!isSelectionMode && availableFolders.length > 1 && (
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
        <DragSelectGrid
          itemBounds={itemBounds}
          isSelectionMode={isSelectionMode}
          selectedIds={selectedIds}
          onSelectionChange={(newIds) => setSelectedIds(newIds)}
          scrollYRef={scrollYRef}
          listRef={flashListRef}
        >
          <FlashList
            key={`shared_${numColumns}`}
            ref={flashListRef}
            data={filteredItems}
            renderItem={renderItem}
            keyExtractor={(item) => item.shared_item_id}
            numColumns={numColumns}
            contentContainerStyle={styles.listContent}
            refreshControl={
              <RefreshControl refreshing={isRefreshing} onRefresh={onRefresh} tintColor="#3b82f6" />
            }
            onScroll={(e) => {
              scrollYRef.current = e.nativeEvent.contentOffset.y;
            }}
            scrollEventThrottle={16}
          />
        </DragSelectGrid>
      )}

      {/* iOS 18 Multi-Select Bottom Action Toolbar */}
      {isSelectionMode && selectedIds.size > 0 && (
        <View style={styles.selectionBottomBar}>
          {/* Save / Download to Photos */}
          <TouchableOpacity
            style={[styles.bottomActionBtn, isDownloading && styles.buttonDisabled]}
            onPress={handleBatchDownload}
            disabled={isDownloading}
          >
            {isDownloading ? (
              <ActivityIndicator size="small" color="#339af0" />
            ) : (
              <Text style={styles.bottomActionIcon}>⬇️</Text>
            )}
            <Text style={styles.bottomActionLabel}>Save to Device</Text>
          </TouchableOpacity>

          {/* Remove from Shared Album */}
          <TouchableOpacity
            style={styles.bottomActionBtn}
            onPress={handleBatchUnshare}
          >
            <Text style={styles.bottomActionIcon}>🚫</Text>
            <Text style={styles.bottomActionLabel}>Remove Shared</Text>
          </TouchableOpacity>

          {/* More Options (...) */}
          <TouchableOpacity
            style={styles.bottomActionBtn}
            onPress={() => setIsOverflowMenuOpen(true)}
          >
            <Text style={styles.bottomActionIcon}>•••</Text>
            <Text style={styles.bottomActionLabel}>More</Text>
          </TouchableOpacity>
        </View>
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
  },
  headerRight: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  selectNavButton: {
    backgroundColor: '#1e293b',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: '#334155',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectNavText: {
    color: '#38bdf8',
    fontSize: 13,
    fontWeight: '700',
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
    height: 52,
    backgroundColor: '#121824',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#222f44',
  },
  cancelButton: {
    paddingVertical: 6,
    paddingRight: 10,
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
    marginLeft: 8,
  },
  actionPillSelectAll: {
    backgroundColor: '#23324a',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: '#324a6e',
  },
  actionPillSelectAllText: {
    color: '#74c0fc',
    fontSize: 13,
    fontWeight: '700',
  },
  selectionBottomBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: 'rgba(16, 22, 32, 0.96)',
    paddingVertical: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#253348',
  },
  bottomActionBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 4,
  },
  bottomActionIcon: {
    fontSize: 20,
    marginBottom: 2,
    color: '#ffffff',
  },
  bottomActionLabel: {
    color: '#ced4da',
    fontSize: 11,
    fontWeight: '600',
  },
  buttonDisabled: {
    opacity: 0.5,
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
  filterBar: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    paddingVertical: 8,
    gap: 8,
    flexWrap: 'wrap',
  },
  filterChip: {
    backgroundColor: '#16161e',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: '#2b2b3d',
  },
  filterChipActive: {
    backgroundColor: '#3b82f6',
    borderColor: '#3b82f6',
  },
  filterChipText: {
    color: '#8b8b9e',
    fontSize: 12,
    fontWeight: '600',
  },
  filterChipTextActive: {
    color: '#ffffff',
    fontWeight: '700',
  },
  listContent: {
    paddingBottom: 24,
  },
  tile: {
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
  sharerBadge: {
    position: 'absolute',
    bottom: 6,
    left: 6,
    right: 6,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  sharerText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '600',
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
    color: '#8b8b9e',
    fontSize: 14,
    marginTop: 12,
  },
  errorIcon: {
    fontSize: 40,
    marginBottom: 8,
  },
  errorText: {
    color: '#fa5252',
    fontSize: 14,
    textAlign: 'center',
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
    fontSize: 14,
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
