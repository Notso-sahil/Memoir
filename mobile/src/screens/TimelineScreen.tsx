/**
 * 60fps Google Photos-Style Unified Timeline Screen for Memoir Mobile.
 *
 * Implements:
 * 1. FlashList 3-column photo/video grid with date section headers
 * 2. Instant ThumbHash placeholders transitioning to local/SSD WebP thumbnails
 * 3. Status badges (Synced, Archived on SSD Only, Excluded, Pending)
 * 4. Multi-select Action Bar (Include in Backup / Exclude from Backup)
 * 5. Pull-to-refresh incremental media library scanner
 * 6. LAN APK update banner
 */

import { FlashList } from '@shopify/flash-list';
import { StatusBar } from 'expo-status-bar';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  Dimensions,
  Modal,
  Platform,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { AssetGridTile } from '../components/AssetGridTile';
import { DragSelectGrid, computeTimelineBounds } from '../components/DragSelectGrid';
import { UpdateBanner } from '../components/UpdateBanner';
import { getClientDatabase } from '../db/client_db';
import {
  deduplicateLocalLedger,
  getTimelineAssets,
  reconcileVaultStateWithServer,
  setManualOverride,
} from '../db/ledger_queries';
import { pickAndImportPhotosFromGallery } from '../services/image_picker_service';
import { downloadBatchAssetsToGallery } from '../services/media_downloader';
import {
  getMediaPermissions,
  promptFullGalleryAccess,
  pruneDeletedDeviceAssets,
  runIncrementalMediaScan,
} from '../services/scanner';
import { runFullSync } from '../services/sync_engine';
import { DeviceOS, LocalAssetLedgerRow, UserProfileResponse } from '../types/contracts';

interface TimelineScreenProps {
  serverBaseUrl: string;
  token: string;
  deviceId?: string;
  userProfile?: UserProfileResponse | null;
  onSelectAsset?: (asset: LocalAssetLedgerRow, index?: number, assetList?: LocalAssetLedgerRow[]) => void;
  onNavigateSync?: () => void;
}

type TimelineListItem =
  | { type: 'header'; id: string; title: string; count: number }
  | { type: 'asset'; id: string; asset: LocalAssetLedgerRow };

function formatDateHeader(epochMs: number): string {
  const d = new Date(epochMs);
  const now = new Date();

  const isToday =
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear();

  if (isToday) return 'Today';

  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  const isYesterday =
    d.getDate() === yesterday.getDate() &&
    d.getMonth() === yesterday.getMonth() &&
    d.getFullYear() === yesterday.getFullYear();

  if (isYesterday) return 'Yesterday';

  return d.toLocaleDateString(undefined, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
  });
}

export const TimelineScreen: React.FC<TimelineScreenProps> = ({
  serverBaseUrl,
  token,
  deviceId,
  userProfile,
  onSelectAsset,
  onNavigateSync,
}) => {
  const [assets, setAssets] = useState<LocalAssetLedgerRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isPicking, setIsPicking] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isExplicitSelectionMode, setIsExplicitSelectionMode] = useState(false);
  const [isLimitedAccess, setIsLimitedAccess] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadStatus, setDownloadStatus] = useState<string>('');
  const [isOverflowMenuOpen, setIsOverflowMenuOpen] = useState(false);

  const scrollYRef = useRef(0);
  const flashListRef = useRef<any>(null);

  // Dynamic responsive grid metrics for all phones, tablets & iPads
  const { width: windowWidth } = useWindowDimensions();
  const numColumns = windowWidth >= 1024 ? 6 : windowWidth >= 768 ? 5 : windowWidth >= 600 ? 4 : 3;
  const gap = 1.5;
  const tileSize = (windowWidth - (numColumns - 1) * gap) / numColumns;

  const isSelectionMode = isExplicitSelectionMode || selectedIds.size > 0;
  const isAllSelected = assets.length > 0 && selectedIds.size === assets.length;

  // Check gallery permissions (detects if user chose 'Select photos' instead of 'Allow all')
  const checkPermissions = useCallback(async () => {
    try {
      const perm = await getMediaPermissions();
      setIsLimitedAccess(perm.isLimited);
    } catch {
      // Ignore
    }
  }, []);

  // Load assets from client SQLite ledger
  const loadAssets = useCallback(async () => {
    try {
      await deduplicateLocalLedger();
      const items = await getTimelineAssets(500, 0);
      setAssets(items);
      await checkPermissions();
    } catch {
      // Handle db error
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [checkPermissions]);

  useEffect(() => {
    let isMounted = true;
    (async () => {
      try {
        await deduplicateLocalLedger();
        await pruneDeletedDeviceAssets();
      } catch (err: any) {
        console.warn('Initial gallery dedupe/prune non-fatal error:', err?.message);
      }
      if (isMounted) {
        await loadAssets();
      }
    })();

    return () => {
      isMounted = false;
    };
  }, [loadAssets]);

  // Reactive pruning: whenever app returns from background (e.g. user deleted photos in Apple Photos)
  useEffect(() => {
    const subscription = AppState.addEventListener('change', async (nextState) => {
      if (nextState === 'active') {
        try {
          const res = await pruneDeletedDeviceAssets();
          if (res.purgedCount > 0 || res.archivedCount > 0) {
            await loadAssets();
          }
        } catch (err: any) {
          console.warn('AppState change prune non-fatal error:', err?.message);
        }
      }
    });

    return () => {
      subscription.remove();
    };
  }, [loadAssets]);

  // Direct Vault Sync trigger
  const handleDirectSync = async () => {
    if (!serverBaseUrl || !token || !deviceId) {
      if (onNavigateSync) onNavigateSync();
      return;
    }
    setIsSyncing(true);
    setSyncMessage('Starting Memoir SSD Vault sync...');
    try {
      const osType: DeviceOS = Platform.OS === 'ios' ? 'IOS' : 'ANDROID';
      const summary = await runFullSync(
        serverBaseUrl,
        token,
        deviceId,
        osType,
        (progress) => {
          setSyncMessage(progress.statusMessage || `Transferring ${progress.currentFilename}...`);
        }
      );
      setSyncMessage(null);
      await loadAssets();
      Alert.alert(
        'Vault Transfer Complete',
        `Successfully transferred ${summary.syncedCount} item(s) to SSD. (${summary.alreadyCount} verified on vault)`
      );
    } catch (err: any) {
      setSyncMessage(null);
      Alert.alert('Transfer Interrupted', err?.message || 'Could not complete transfer to SSD.');
    } finally {
      setIsSyncing(false);
    }
  };

  // Gallery photo picker import handler (100% functional in Expo Go without permissions)
  const handlePickPhotos = async () => {
    setIsPicking(true);
    try {
      const res = await pickAndImportPhotosFromGallery();
      if (!res.canceled) {
        if (res.importedCount > 0) {
          await loadAssets();
          if (serverBaseUrl && token && deviceId) {
            Alert.alert(
              'Photos Imported',
              `Imported ${res.importedCount} item(s) to device ledger. Would you like to transfer them to your Memoir SSD vault now?`,
              [
                { text: 'Later', style: 'cancel' },
                {
                  text: 'Transfer to SSD Now ➔',
                  onPress: handleDirectSync,
                },
              ]
            );
          }
        } else if (res.alreadyExistingCount > 0) {
          await loadAssets();
          Alert.alert(
            'Already in Library 🎉',
            'Selected photo(s) are already in your Memoir library and safely accounted for.'
          );
        }
      }
    } catch (err: any) {
      console.warn('handlePickPhotos error:', err?.message);
    } finally {
      setIsPicking(false);
    }
  };

  // Pull-to-refresh triggers incremental scanner and vault reconciliation
  const handleRefresh = async () => {
    setIsRefreshing(true);
    try {
      await runIncrementalMediaScan();
      if (serverBaseUrl && token) {
        await reconcileVaultStateWithServer(serverBaseUrl, token);
      }
      await loadAssets();
    } catch (err: any) {
      console.warn('Media scan caught non-fatal warning:', err?.message);
      if (assets.length === 0) {
        Alert.alert(
          'Media Access Notice',
          'Could not scan device photos. If Android prompted for permissions, ensure "Allow all photos and videos" is selected.'
        );
      }
      setIsRefreshing(false);
    }
  };

  // Group assets into date sections for FlashList
  const listData: TimelineListItem[] = useMemo(() => {
    if (assets.length === 0) return [];

    const grouped: { [key: string]: LocalAssetLedgerRow[] } = {};
    for (const a of assets) {
      const headerTitle = formatDateHeader(a.captured_at);
      if (!grouped[headerTitle]) {
        grouped[headerTitle] = [];
      }
      grouped[headerTitle].push(a);
    }

    const result: TimelineListItem[] = [];
    for (const [title, groupAssets] of Object.entries(grouped)) {
      result.push({
        type: 'header',
        id: `hdr_${title}`,
        title,
        count: groupAssets.length,
      });
      for (const a of groupAssets) {
        result.push({
          type: 'asset',
          id: a.device_asset_id,
          asset: a,
        });
      }
    }
    return result;
  }, [assets]);

  // Precompute 2D layout boundaries for drag-to-select
  const itemBounds = useMemo(() => {
    return computeTimelineBounds(listData, tileSize, gap, 46, windowWidth, numColumns);
  }, [listData, tileSize, gap, windowWidth, numColumns]);

  // Selection handlers
  const handleTilePress = (asset: LocalAssetLedgerRow) => {
    if (isSelectionMode) {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (next.has(asset.device_asset_id)) {
          next.delete(asset.device_asset_id);
        } else {
          next.add(asset.device_asset_id);
        }
        return next;
      });
    } else if (onSelectAsset) {
      const idx = assets.findIndex((a) => a.device_asset_id === asset.device_asset_id);
      onSelectAsset(asset, idx >= 0 ? idx : 0, assets);
    }
  };

  const handleTileLongPress = (asset: LocalAssetLedgerRow) => {
    setIsExplicitSelectionMode(true);
    setSelectedIds((prev) => {
      const next = new Set(prev);
      next.add(asset.device_asset_id);
      return next;
    });
  };

  const handleSelectAll = () => {
    if (isAllSelected) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(assets.map((a) => a.device_asset_id)));
    }
  };

  const handleDeselectAll = () => {
    setSelectedIds(new Set());
    setIsExplicitSelectionMode(false);
  };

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

  // Direct Transfer of Selected Photos to SSD Vault
  const handleTransferSelectedPhotos = async () => {
    if (selectedIds.size === 0) return;
    if (!serverBaseUrl || !token || !deviceId) {
      if (onNavigateSync) {
        onNavigateSync();
      } else {
        Alert.alert('Vault Offline', 'Please connect to your Memoir SSD vault to transfer photos.');
      }
      return;
    }

    const targets = assets.filter((a) => selectedIds.has(a.device_asset_id));
    const needTransfer = targets.filter(
      (a) => a.sync_state !== 'SYNCED_BOTH' && a.sync_state !== 'ARCHIVED_SERVER_ONLY'
    );

    if (needTransfer.length === 0) {
      Alert.alert('Already on SSD', 'All selected photos are already backed up to your SSD vault.');
      return;
    }

    for (const item of needTransfer) {
      await setManualOverride(item.device_asset_id, 'FORCE_INCLUDE');
    }

    setIsSyncing(true);
    setSyncMessage(`Transferring ${needTransfer.length} photo(s) to SSD vault...`);

    try {
      const osType: DeviceOS = Platform.OS === 'ios' ? 'IOS' : 'ANDROID';
      const summary = await runFullSync(
        serverBaseUrl,
        token,
        deviceId,
        osType,
        (progress) => {
          setSyncMessage(progress.statusMessage || `Transferring ${progress.currentFilename}...`);
        }
      );
      setSyncMessage(null);
      setSelectedIds(new Set());
      await loadAssets();
      Alert.alert(
        'Transfer Complete! 🎉',
        `Successfully transferred ${summary.syncedCount} photo(s) to your SSD vault.`
      );
    } catch (err: any) {
      setSyncMessage(null);
      Alert.alert('Transfer Interrupted', err?.message || 'Could not transfer photos to SSD.');
    } finally {
      setIsSyncing(false);
    }
  };

  const handleIncludeSelected = async () => {
    for (const id of selectedIds) {
      await setManualOverride(id, 'FORCE_INCLUDE');
    }
    setSelectedIds(new Set());
    await loadAssets();
  };

  const handleExcludeSelected = async () => {
    for (const id of selectedIds) {
      await setManualOverride(id, 'FORCE_EXCLUDE');
    }
    setSelectedIds(new Set());
    await loadAssets();
  };

  // Delete / Remove Selected Photos
  const handleDeleteSelected = () => {
    if (selectedIds.size === 0) return;
    const targets = assets.filter((a) => selectedIds.has(a.device_asset_id));
    if (targets.length === 0) return;

    const count = targets.length;
    const backedUpTargets = targets.filter((a) => !!a.server_asset_id);
    const localOnlyTargets = targets.filter((a) => !a.server_asset_id);

    // Case 1: All selected items are local-only (not yet backed up to SSD)
    if (backedUpTargets.length === 0) {
      Alert.alert(
        `Delete ${count} Photo${count > 1 ? 's' : ''}?`,
        'These photos have not been transferred to your SSD vault. Deleting will permanently remove them from Memoir.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: async () => {
              try {
                const db = await getClientDatabase();
                for (const item of localOnlyTargets) {
                  if (item.local_uri) {
                    try {
                      await FileSystem.deleteAsync(item.local_uri, { idempotent: true });
                    } catch {}
                  }
                  await db.runAsync('DELETE FROM upload_chunk_queue WHERE device_asset_id = ?;', [item.device_asset_id]);
                  await db.runAsync('DELETE FROM local_asset_ledger WHERE device_asset_id = ?;', [item.device_asset_id]);
                }
                setSelectedIds(new Set());
                setIsExplicitSelectionMode(false);
                await loadAssets();
                Alert.alert('Deleted', `Removed ${count} photo${count > 1 ? 's' : ''} from Memoir.`);
              } catch (err: any) {
                Alert.alert('Error', err?.message || 'Could not delete photos');
              }
            },
          },
        ]
      );
      return;
    }

    // Case 2: Some or all selected items are backed up to SSD vault (Invariant #2 safe!)
    Alert.alert(
      `Manage ${count} Selected Photo${count > 1 ? 's' : ''}`,
      `${backedUpTargets.length} photo${backedUpTargets.length > 1 ? 's are' : ' is'} safely stored on your Memoir SSD vault.\n\nChoose an action:`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Free Up Device Space',
          onPress: async () => {
            try {
              const db = await getClientDatabase();
              let freedCount = 0;
              for (const item of targets) {
                if (item.server_asset_id) {
                  if (item.local_uri) {
                    try {
                      await FileSystem.deleteAsync(item.local_uri, { idempotent: true });
                    } catch {}
                  }
                  await db.runAsync(
                    `UPDATE local_asset_ledger 
                     SET sync_state = 'ARCHIVED_SERVER_ONLY', local_uri = NULL, updated_at = ? 
                     WHERE device_asset_id = ?;`,
                    [Date.now(), item.device_asset_id]
                  );
                  freedCount++;
                } else {
                  if (item.local_uri) {
                    try {
                      await FileSystem.deleteAsync(item.local_uri, { idempotent: true });
                    } catch {}
                  }
                  await db.runAsync('DELETE FROM upload_chunk_queue WHERE device_asset_id = ?;', [item.device_asset_id]);
                  await db.runAsync('DELETE FROM local_asset_ledger WHERE device_asset_id = ?;', [item.device_asset_id]);
                }
              }
              setSelectedIds(new Set());
              setIsExplicitSelectionMode(false);
              await loadAssets();
              Alert.alert('Device Space Freed 🎉', `Freed local storage for ${freedCount} photo(s). Safely preserved on SSD vault.`);
            } catch (err: any) {
              Alert.alert('Error', err?.message || 'Failed to free up device space');
            }
          },
        },
        {
          text: 'Move to SSD Trash (30 Days)',
          style: 'destructive',
          onPress: async () => {
            if (!serverBaseUrl || !token) {
              Alert.alert('Vault Offline', 'Connect to your Memoir home vault on Wi-Fi to trash SSD copies.');
              return;
            }
            try {
              const db = await getClientDatabase();
              let trashedCount = 0;
              for (const item of targets) {
                if (item.server_asset_id) {
                  try {
                    await fetch(
                      `${serverBaseUrl}/api/v1/media/${item.server_asset_id}/trash?confirm_permanent_intent=true`,
                      {
                        method: 'POST',
                        headers: {
                          Authorization: `Bearer ${token}`,
                          'Content-Type': 'application/json',
                        },
                      }
                    );
                    await db.runAsync(
                      `UPDATE local_asset_ledger 
                       SET sync_state = 'SERVER_TRASHED', local_uri = NULL, updated_at = ? 
                       WHERE device_asset_id = ?;`,
                      [Date.now(), item.device_asset_id]
                    );
                    trashedCount++;
                  } catch (err) {
                    console.warn('Failed to trash asset on SSD:', item.server_asset_id, err);
                  }
                } else {
                  if (item.local_uri) {
                    try {
                      await FileSystem.deleteAsync(item.local_uri, { idempotent: true });
                    } catch {}
                  }
                  await db.runAsync('DELETE FROM upload_chunk_queue WHERE device_asset_id = ?;', [item.device_asset_id]);
                  await db.runAsync('DELETE FROM local_asset_ledger WHERE device_asset_id = ?;', [item.device_asset_id]);
                }
              }
              setSelectedIds(new Set());
              setIsExplicitSelectionMode(false);
              await loadAssets();
              Alert.alert('Moved to SSD Trash 🗑️', `Moved ${trashedCount} photo(s) to 30-day recovery folder on SSD.`);
            } catch (err: any) {
              Alert.alert('Error', err?.message || 'Failed to move to trash');
            }
          },
        },
      ]
    );
  };

  // Render item for FlashList
  const renderItem = ({ item }: { item: TimelineListItem }) => {
    if (item.type === 'header') {
      return (
        <View style={styles.headerRow}>
          <Text style={styles.headerTitle}>{item.title}</Text>
          <Text style={styles.headerCount}>{item.count} items</Text>
        </View>
      );
    }

    const asset = item.asset;
    return (
      <AssetGridTile
        asset={asset}
        serverBaseUrl={serverBaseUrl}
        token={token}
        tileSize={tileSize}
        isSelected={selectedIds.has(asset.device_asset_id)}
        isSelectionMode={isSelectionMode}
        onPress={handleTilePress}
        onLongPress={handleTileLongPress}
      />
    );
  };

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar style="light" />

      {/* Top LAN APK Update Banner */}
      <UpdateBanner serverBaseUrl={serverBaseUrl} />

      {/* Main App Bar / Multi-Select Bar */}
      {isSelectionMode ? (
        <View style={styles.selectionBar}>
          <TouchableOpacity onPress={handleDeselectAll} style={styles.selectionCancel}>
            <Text style={styles.cancelText}>✕</Text>
          </TouchableOpacity>
          <Text style={styles.selectionCount} numberOfLines={1}>
            {selectedIds.size === 0
              ? 'Select Items'
              : `${selectedIds.size} ${selectedIds.size === 1 ? 'photo' : 'photos'} selected`}
          </Text>
          <TouchableOpacity onPress={handleSelectAll} style={styles.actionPillSelectAll}>
            <Text style={styles.actionPillSelectAllText}>
              {isAllSelected ? 'Deselect All' : 'Select All'}
            </Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={styles.appBar}>
          <View style={styles.titleRow}>
            <Text style={styles.appTitle} numberOfLines={1}>Memoir</Text>
            <View style={[styles.serverDot, serverBaseUrl ? styles.dotOnline : styles.dotOffline]} />
            {windowWidth >= 420 && (
              <Text style={styles.serverStatusText} numberOfLines={1}>
                {serverBaseUrl ? 'Vault Online' : 'Offline'}
              </Text>
            )}
          </View>
          <View style={styles.topRightActions}>
            <TouchableOpacity
              style={styles.addPhotosNavButton}
              onPress={handlePickPhotos}
              disabled={isPicking}
              activeOpacity={0.8}
            >
              <Text style={styles.addPhotosNavText}>{isPicking ? '...' : '+ Add'}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.selectNavButton}
              onPress={() => setIsExplicitSelectionMode(true)}
              activeOpacity={0.8}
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
            <Text style={styles.modalSheetTitle}>{selectedIds.size} Photo(s) Selected</Text>

            {/* Direct Transfer Selected to SSD */}
            <TouchableOpacity
              style={styles.modalOptionRow}
              onPress={() => {
                setIsOverflowMenuOpen(false);
                handleTransferSelectedPhotos();
              }}
            >
              <Text style={styles.modalOptionIcon}>⬆️</Text>
              <View style={styles.modalOptionTextContainer}>
                <Text style={styles.modalOptionTitle}>Transfer to SSD Vault</Text>
                <Text style={styles.modalOptionSubtitle}>
                  Archive selected photos to your home SSD immediately
                </Text>
              </View>
            </TouchableOpacity>

            {/* Save to Device Gallery */}
            <TouchableOpacity
              style={styles.modalOptionRow}
              onPress={() => {
                setIsOverflowMenuOpen(false);
                handleBatchDownload();
              }}
            >
              <Text style={styles.modalOptionIcon}>⬇️</Text>
              <View style={styles.modalOptionTextContainer}>
                <Text style={styles.modalOptionTitle}>Save to Device Gallery</Text>
                <Text style={styles.modalOptionSubtitle}>
                  Download originals to phone photo library
                </Text>
              </View>
            </TouchableOpacity>

            {/* Force Include in Backup */}
            <TouchableOpacity
              style={styles.modalOptionRow}
              onPress={() => {
                setIsOverflowMenuOpen(false);
                handleIncludeSelected();
              }}
            >
              <Text style={styles.modalOptionIcon}>📥</Text>
              <View style={styles.modalOptionTextContainer}>
                <Text style={styles.modalOptionTitle}>Include in Backup Queue</Text>
                <Text style={styles.modalOptionSubtitle}>
                  Force queue selected items to transfer to SSD vault
                </Text>
              </View>
            </TouchableOpacity>

            {/* Force Exclude from Backup */}
            <TouchableOpacity
              style={styles.modalOptionRow}
              onPress={() => {
                setIsOverflowMenuOpen(false);
                handleExcludeSelected();
              }}
            >
              <Text style={styles.modalOptionIcon}>🚫</Text>
              <View style={styles.modalOptionTextContainer}>
                <Text style={styles.modalOptionTitle}>Exclude from Backup</Text>
                <Text style={styles.modalOptionSubtitle}>
                  Keep selected items strictly on device only
                </Text>
              </View>
            </TouchableOpacity>

            {/* Delete / Remove Selected */}
            <TouchableOpacity
              style={styles.modalOptionRow}
              onPress={() => {
                setIsOverflowMenuOpen(false);
                handleDeleteSelected();
              }}
            >
              <Text style={styles.modalOptionIcon}>🗑️</Text>
              <View style={styles.modalOptionTextContainer}>
                <Text style={[styles.modalOptionTitle, { color: '#ff8787' }]}>Delete / Remove</Text>
                <Text style={styles.modalOptionSubtitle}>
                  Free device storage or move to SSD trash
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

      {/* Limited Gallery Access Banner */}
      {isLimitedAccess && (
        <TouchableOpacity
          style={styles.limitedBanner}
          activeOpacity={0.85}
          onPress={async () => {
            await promptFullGalleryAccess();
            await checkPermissions();
            await handleRefresh();
          }}
        >
          <View style={styles.limitedBannerContent}>
            <Text style={styles.limitedBannerTitle}>⚠️ Limited Gallery Access Active</Text>
            <Text style={styles.limitedBannerSubtitle}>
              Memoir only has access to selected photos. Tap here to grant Full Access so all photos back up automatically.
            </Text>
          </View>
          <Text style={styles.limitedBannerAction}>Grant ➔</Text>
        </TouchableOpacity>
      )}

      {/* Active Vault Sync Progress Banner */}
      {isSyncing && syncMessage && (
        <View style={styles.syncProgressBanner}>
          <ActivityIndicator size="small" color="#4dabf7" style={{ marginRight: 10 }} />
          <Text style={styles.syncProgressText} numberOfLines={1}>
            {syncMessage}
          </Text>
        </View>
      )}

      {/* Active Batch Download Progress Banner */}
      {isDownloading && downloadStatus ? (
        <View style={styles.downloadProgressBanner}>
          <ActivityIndicator size="small" color="#4dabf7" style={{ marginRight: 10 }} />
          <Text style={styles.downloadProgressText} numberOfLines={1}>
            {downloadStatus}
          </Text>
        </View>
      ) : null}

      {/* Grid Content */}
      {isLoading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#4dabf7" />
          <Text style={styles.loadingText}>Opening Memoir Ledger...</Text>
        </View>
      ) : listData.length === 0 ? (
        <View style={styles.centerContainer}>
          <Text style={styles.emptyTitle}>No Photos or Videos Yet</Text>
          <Text style={styles.emptySubText}>
            Select photos to back up to your family SSD, or run a full device scan.
          </Text>

          {/* Primary Action: Android System Photo Picker (100% works in Expo Go!) */}
          <TouchableOpacity
            style={[styles.pickerButton, isPicking && styles.buttonDisabled]}
            onPress={handlePickPhotos}
            disabled={isPicking || isRefreshing}
          >
            {isPicking ? (
              <View style={styles.buttonRow}>
                <ActivityIndicator size="small" color="#ffffff" style={{ marginRight: 8 }} />
                <Text style={styles.pickerButtonText}>Opening Gallery...</Text>
              </View>
            ) : (
              <View style={styles.buttonRow}>
                <Text style={styles.pickerButtonIcon}>🖼️</Text>
                <Text style={styles.pickerButtonText}>Pick Photos from Gallery</Text>
              </View>
            )}
          </TouchableOpacity>

          {/* Secondary Action: Batch Device Scan */}
          <TouchableOpacity
            style={[styles.scanButton, isRefreshing && styles.buttonDisabled]}
            onPress={handleRefresh}
            disabled={isRefreshing || isPicking}
          >
            {isRefreshing ? (
              <View style={styles.buttonRow}>
                <ActivityIndicator size="small" color="#ffffff" style={{ marginRight: 8 }} />
                <Text style={styles.scanButtonSubText}>Scanning Device...</Text>
              </View>
            ) : (
              <Text style={styles.scanButtonSubText}>🔍 Scan Device Photos</Text>
            )}
          </TouchableOpacity>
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
            key={`timeline_${numColumns}`}
            ref={flashListRef}
            data={listData}
            renderItem={renderItem}
            keyExtractor={(item) => item.id}
            numColumns={numColumns}
            getItemType={(item) => item.type}
            overrideItemLayout={(layout, item) => {
              if (item.type === 'header') {
                layout.span = numColumns;
              } else {
                layout.span = 1;
              }
            }}
            refreshing={isRefreshing}
            onRefresh={handleRefresh}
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
          {/* Transfer to SSD */}
          <TouchableOpacity
            style={[styles.bottomActionBtn, isSyncing && styles.buttonDisabled]}
            onPress={handleTransferSelectedPhotos}
            disabled={isSyncing}
          >
            {isSyncing ? (
              <ActivityIndicator size="small" color="#51cf66" />
            ) : (
              <Text style={styles.bottomActionIcon}>⬆️</Text>
            )}
            <Text style={styles.bottomActionLabel}>Transfer</Text>
          </TouchableOpacity>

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
            <Text style={styles.bottomActionLabel}>Save</Text>
          </TouchableOpacity>

          {/* Delete / Remove */}
          <TouchableOpacity
            style={styles.bottomActionBtn}
            onPress={handleDeleteSelected}
          >
            <Text style={[styles.bottomActionIcon, { color: '#ff6b6b' }]}>🗑️</Text>
            <Text style={[styles.bottomActionLabel, { color: '#ff8787' }]}>Delete</Text>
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
  safeArea: {
    flex: 1,
    backgroundColor: '#121212',
  },
  appBar: {
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#222222',
  },
  titleRow: {
    flex: 1,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 8,
  },
  appTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: '#ffffff',
    letterSpacing: 0.5,
  },
  serverDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    marginLeft: 10,
    marginRight: 6,
  },
  dotOnline: {
    backgroundColor: '#40c057',
  },
  dotOffline: {
    backgroundColor: '#868e96',
  },
  serverStatusText: {
    fontSize: 12,
    color: '#adb5bd',
  },
  topRightActions: {
    flexShrink: 0,
    flexDirection: 'row',
    alignItems: 'center',
  },
  syncNavButton: {
    backgroundColor: '#1e3a5f',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 6,
  },
  syncNavButtonActive: {
    backgroundColor: '#1864ab',
    minWidth: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncProgressBanner: {
    backgroundColor: '#0c2d48',
    borderBottomWidth: 1,
    borderBottomColor: '#1971c2',
    paddingHorizontal: 16,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  syncProgressText: {
    color: '#a5d8ff',
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  syncNavText: {
    color: '#74c0fc',
    fontSize: 13,
    fontWeight: '600',
  },
  profileNavButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: '#3b82f6',
    justifyContent: 'center',
    alignItems: 'center',
    marginLeft: 8,
  },
  profileNavInitial: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '700',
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
  selectionCancel: {
    paddingVertical: 6,
    paddingRight: 10,
  },
  cancelText: {
    color: '#ffffff',
    fontSize: 18,
    fontWeight: 'bold',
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
  selectionCount: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
    flex: 1,
    marginLeft: 8,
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
  moreButtonText: {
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
  downloadProgressBanner: {
    backgroundColor: '#0c2d48',
    borderBottomWidth: 1,
    borderBottomColor: '#1971c2',
    paddingHorizontal: 16,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
  },
  downloadProgressText: {
    color: '#a5d8ff',
    fontSize: 12,
    fontWeight: '600',
    flex: 1,
  },
  actionButtonInclude: {
    backgroundColor: '#2b8a3e',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    marginRight: 6,
  },
  actionButtonExclude: {
    backgroundColor: '#495057',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
  },
  actionButtonText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: 'bold',
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingTop: 16,
    paddingBottom: 8,
    backgroundColor: '#121212',
  },
  headerTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#f8f9fa',
  },
  headerCount: {
    fontSize: 12,
    color: '#868e96',
  },
  centerContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  loadingText: {
    color: '#adb5bd',
    marginTop: 12,
    fontSize: 14,
  },
  emptyTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: '#f8f9fa',
    marginBottom: 8,
  },
  emptySubText: {
    fontSize: 14,
    color: '#868e96',
    textAlign: 'center',
    marginBottom: 20,
    lineHeight: 20,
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
  addPhotosNavButton: {
    backgroundColor: '#1971c2',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 6,
    marginRight: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addPhotosNavText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
  pickerButton: {
    backgroundColor: '#1971c2',
    paddingHorizontal: 24,
    paddingVertical: 14,
    borderRadius: 10,
    marginBottom: 12,
    width: '100%',
    maxWidth: 280,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 3,
  },
  pickerButtonIcon: {
    fontSize: 18,
    marginRight: 8,
  },
  pickerButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
  },
  scanButton: {
    backgroundColor: '#1e1e24',
    borderWidth: 1,
    borderColor: '#343a40',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderRadius: 8,
    width: '100%',
    maxWidth: 280,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scanButtonSubText: {
    color: '#adb5bd',
    fontSize: 14,
    fontWeight: '600',
  },
  buttonRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  scanButtonText: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: 'bold',
  },
  limitedBanner: {
    backgroundColor: '#341a00',
    borderBottomWidth: 1,
    borderBottomColor: '#f76707',
    paddingHorizontal: 16,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  limitedBannerContent: {
    flex: 1,
    marginRight: 12,
  },
  limitedBannerTitle: {
    color: '#ffa94d',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 2,
  },
  limitedBannerSubtitle: {
    color: '#d0d7de',
    fontSize: 11,
    lineHeight: 15,
  },
  limitedBannerAction: {
    color: '#ff922b',
    fontSize: 13,
    fontWeight: 'bold',
  },
});
