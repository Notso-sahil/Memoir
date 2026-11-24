/**
 * Full-Screen Media Viewer & Metadata Modal for Memoir Mobile.
 *
 * Implements iOS 18 Gallery Aesthetic:
 * 1. 60fps OS-style horizontal swipeable media gallery (pagingEnabled FlatList)
 * 2. High-resolution photo & video streaming from local phone or SSD archive
 * 3. iOS 18 Top Header: Back button, centered Date & Location pill, and ••• overflow menu
 * 4. iOS 18 Bottom Toolbar: Native Share (expo-sharing), Save/Download (⬇️), Info (ℹ️), and Trash (🗑️)
 * 5. Native Share sheet supporting WhatsApp, AirDrop, Messages, etc.
 * 6. EXIF metadata sheet & immutable SSD Vault protection lock status
 */

import { Image } from 'expo-image';
import * as FileSystem from 'expo-file-system/legacy';
import * as Sharing from 'expo-sharing';
import { useVideoPlayer, VideoView } from 'expo-video';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  FlatList,
  Modal,
  Platform,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { getClientDatabase } from '../db/client_db';
import { setManualOverride, updateAssetShareStatus } from '../db/ledger_queries';
import { downloadSingleAssetToGallery } from '../services/media_downloader';
import { shareAsset, unshareItem } from '../services/shared_album_api';
import { formatBytes } from '../services/space_freer';
import { LocalAssetLedgerRow } from '../types/contracts';

interface MediaViewerModalProps {
  visible: boolean;
  assets?: LocalAssetLedgerRow[];
  initialIndex?: number;
  asset?: LocalAssetLedgerRow | null; // Backward compatibility
  serverBaseUrl: string;
  token: string;
  onClose: () => void;
  onAssetUpdated?: () => void;
}

const { width: SCREEN_WIDTH } = Dimensions.get('window');

const VideoPlayerView: React.FC<{ uri: string; token?: string; style: any }> = ({
  uri,
  token,
  style,
}) => {
  const videoSource = {
    uri,
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
  };
  const player = useVideoPlayer(videoSource, (p) => {
    p.loop = false;
    p.play();
  });

  return (
    <VideoView
      player={player}
      style={style}
      nativeControls
      contentFit="contain"
    />
  );
};

export const MediaViewerModal: React.FC<MediaViewerModalProps> = ({
  visible,
  assets,
  initialIndex = 0,
  asset,
  serverBaseUrl,
  token,
  onClose,
  onAssetUpdated,
}) => {
  // Normalize assets array
  const currentAssets = useMemo(() => {
    if (assets && assets.length > 0) return assets;
    if (asset) return [asset];
    return [];
  }, [assets, asset]);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [showMetadata, setShowMetadata] = useState(false);
  const [isOverflowOpen, setIsOverflowOpen] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isTrashing, setIsTrashing] = useState(false);
  const [isSharing, setIsSharing] = useState(false);
  const [isFamilySharing, setIsFamilySharing] = useState(false);

  const flatListRef = useRef<FlatList<LocalAssetLedgerRow>>(null);

  // Sync index and scroll position when opened
  useEffect(() => {
    if (visible && currentAssets.length > 0) {
      const targetIndex =
        initialIndex >= 0 && initialIndex < currentAssets.length ? initialIndex : 0;
      setCurrentIndex(targetIndex);

      setTimeout(() => {
        flatListRef.current?.scrollToIndex({
          index: targetIndex,
          animated: false,
        });
      }, 50);
    }
  }, [visible, initialIndex, currentAssets.length]);

  if (!visible || currentAssets.length === 0) {
    return null;
  }

  const activeAsset = currentAssets[currentIndex] || currentAssets[0];

  // Formatted date and time strings for header pill
  const dateObj = activeAsset.captured_at ? new Date(activeAsset.captured_at) : new Date();
  const dateStr = !isNaN(dateObj.getTime())
    ? dateObj.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
    : 'Unknown Date';
  const timeStr = !isNaN(dateObj.getTime())
    ? dateObj.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
    : '';

  // 1. Native System Share (WhatsApp, Messages, AirDrop) via expo-sharing
  const handleSystemShare = async () => {
    try {
      const isAvailable = await Sharing.isAvailableAsync();
      if (!isAvailable) {
        Alert.alert('Sharing Unavailable', 'Native sharing is not supported on this device.');
        return;
      }

      setIsSharing(true);
      let shareUri = '';

      if (activeAsset.local_uri && activeAsset.local_uri.startsWith('file://')) {
        shareUri = activeAsset.local_uri;
      } else {
        let sourceUrl = '';
        if (activeAsset.server_asset_id && serverBaseUrl) {
          sourceUrl = `${serverBaseUrl}/api/v1/media/original/${activeAsset.server_asset_id}`;
        } else if (activeAsset.local_uri) {
          sourceUrl = activeAsset.local_uri;
        }

        if (!sourceUrl) {
          Alert.alert('Share Failed', 'Media file is not accessible for sharing.');
          return;
        }

        const isVideo = activeAsset.media_type === 'VIDEO';
        const defaultExt = isVideo ? 'mp4' : 'jpg';
        let rawName = (activeAsset.filename || `memoir_${activeAsset.device_asset_id}`).trim();
        rawName = rawName.replace(/[^a-zA-Z0-9_.-]/g, '_');
        const hasValidExt = /\.(jpg|jpeg|png|heic|mp4|mov|webp|m4v)$/i.test(rawName);
        const safeName = hasValidExt ? rawName : `${rawName}.${defaultExt}`;
        const tempUri = `${FileSystem.cacheDirectory || ''}share_${Date.now()}_${safeName}`;

        const dl = await FileSystem.downloadAsync(sourceUrl, tempUri, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });

        if (dl.status !== 200) {
          throw new Error(`Server returned HTTP ${dl.status}`);
        }
        shareUri = dl.uri;
      }

      const mimeType = activeAsset.media_type === 'VIDEO' ? 'video/mp4' : 'image/jpeg';
      await Sharing.shareAsync(shareUri, {
        mimeType,
        dialogTitle: `Share ${activeAsset.filename || 'Memory'}`,
        UTI: activeAsset.media_type === 'VIDEO' ? 'public.movie' : 'public.jpeg',
      });
    } catch (err: any) {
      Alert.alert('Share Error', err.message || 'Could not open share sheet.');
    } finally {
      setIsSharing(false);
    }
  };

  // 2. Downward Arrow Download to Phone Gallery
  const handleDownloadCurrent = async () => {
    setIsDownloading(true);
    try {
      await downloadSingleAssetToGallery(serverBaseUrl, token, activeAsset);
      Alert.alert('Saved to Photos! 🎉', 'Original file has been saved to your device gallery.');
      if (onAssetUpdated) onAssetUpdated();
    } catch (err: any) {
      Alert.alert('Download Failed', err.message || 'Could not save media to device gallery.');
    } finally {
      setIsDownloading(false);
    }
  };

  // 3. Family Album Sharing Toggle
  const handleFamilyShareToggle = async () => {
    if (!activeAsset.server_asset_id || !serverBaseUrl) {
      Alert.alert('Unavailable', 'Memory must be backed up to SSD before sharing with family');
      return;
    }

    setIsFamilySharing(true);
    try {
      if (activeAsset.is_shared === 1) {
        if (activeAsset.shared_album_item_id) {
          await unshareItem(serverBaseUrl, token, activeAsset.shared_album_item_id);
        }
        await updateAssetShareStatus(activeAsset.device_asset_id, false, null);
        activeAsset.is_shared = 0;
        activeAsset.shared_album_item_id = null;
        Alert.alert('Unshared', 'Photo removed from Family Shared Album.');
      } else {
        const res = await shareAsset(serverBaseUrl, token, activeAsset.server_asset_id);
        await updateAssetShareStatus(activeAsset.device_asset_id, true, res.shared_item_id);
        activeAsset.is_shared = 1;
        activeAsset.shared_album_item_id = res.shared_item_id;
        Alert.alert('Shared', 'Photo is now visible in the Family Shared Album!');
      }
      if (onAssetUpdated) onAssetUpdated();
    } catch (err: any) {
      Alert.alert('Share Failed', err.message || 'Could not update share status');
    } finally {
      setIsFamilySharing(false);
    }
  };

  // 4. Direct Transfer to SSD Vault (from Overflow Menu)
  const handleQueueTransfer = async () => {
    try {
      await setManualOverride(activeAsset.device_asset_id, 'FORCE_INCLUDE');
      Alert.alert(
        'Queued for Transfer 📥',
        'This photo is now queued to transfer to your SSD vault during the next sync.'
      );
      if (onAssetUpdated) onAssetUpdated();
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Could not queue photo for transfer.');
    }
  };

  // 5. Delete local photo or move SSD copy to .trash folder
  const handleDeleteOrTrash = () => {
    if (!activeAsset) return;

    // Case 1: Photo is local only (picker cache or device local, not yet on SSD)
    if (!activeAsset.server_asset_id) {
      Alert.alert(
        'Delete Photo',
        'This photo has not been transferred to your SSD vault. Deleting will permanently remove it from Memoir.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Delete',
            style: 'destructive',
            onPress: async () => {
              setIsTrashing(true);
              try {
                if (activeAsset.local_uri) {
                  try {
                    await FileSystem.deleteAsync(activeAsset.local_uri, { idempotent: true });
                  } catch {}
                }
                const db = await getClientDatabase();
                await db.runAsync('DELETE FROM upload_chunk_queue WHERE device_asset_id = ?;', [activeAsset.device_asset_id]);
                await db.runAsync('DELETE FROM local_asset_ledger WHERE device_asset_id = ?;', [activeAsset.device_asset_id]);
                Alert.alert('Deleted', 'Photo removed from Memoir.');
                if (onAssetUpdated) onAssetUpdated();
                onClose();
              } catch (err: any) {
                Alert.alert('Delete Failed', err?.message || 'Could not delete photo');
              } finally {
                setIsTrashing(false);
              }
            },
          },
        ]
      );
      return;
    }

    // Case 2: Photo is stored on SSD vault (honoring Invariant #2)
    Alert.alert(
      'Manage Memory',
      'This photo is safely archived on your Memoir SSD vault. Choose an action:',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Free Up Device Space',
          onPress: async () => {
            setIsTrashing(true);
            try {
              if (activeAsset.local_uri) {
                try {
                  await FileSystem.deleteAsync(activeAsset.local_uri, { idempotent: true });
                } catch {}
              }
              const db = await getClientDatabase();
              await db.runAsync(
                `UPDATE local_asset_ledger 
                 SET sync_state = 'ARCHIVED_SERVER_ONLY', local_uri = NULL, updated_at = ? 
                 WHERE device_asset_id = ?;`,
                [Date.now(), activeAsset.device_asset_id]
              );
              Alert.alert('Device Space Freed 🎉', 'Photo removed from local device storage. Safely preserved on SSD vault.');
              if (onAssetUpdated) onAssetUpdated();
              onClose();
            } catch (err: any) {
              Alert.alert('Error', err?.message || 'Could not free device space');
            } finally {
              setIsTrashing(false);
            }
          },
        },
        {
          text: 'Move to SSD Trash (30 Days)',
          style: 'destructive',
          onPress: async () => {
            if (!serverBaseUrl) {
              Alert.alert('Vault Offline', 'Connect to your Memoir home vault on Wi-Fi to trash SSD copies.');
              return;
            }
            setIsTrashing(true);
            try {
              const res = await fetch(
                `${serverBaseUrl}/api/v1/media/${activeAsset.server_asset_id}/trash?confirm_permanent_intent=true`,
                {
                  method: 'POST',
                  headers: {
                    Authorization: `Bearer ${token}`,
                    'Content-Type': 'application/json',
                  },
                }
              );
              if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData.detail?.message || `HTTP ${res.status}`);
              }
              if (activeAsset.local_uri) {
                try {
                  await FileSystem.deleteAsync(activeAsset.local_uri, { idempotent: true });
                } catch {}
              }
              const db = await getClientDatabase();
              await db.runAsync(
                `UPDATE local_asset_ledger 
                 SET sync_state = 'SERVER_TRASHED', local_uri = NULL, updated_at = ? 
                 WHERE device_asset_id = ?;`,
                [Date.now(), activeAsset.device_asset_id]
              );
              Alert.alert('Trashed', 'Memory safely moved to 30-day SSD .trash folder.');
              if (onAssetUpdated) onAssetUpdated();
              onClose();
            } catch (err: any) {
              Alert.alert('Trash Failed', err.message || 'Could not move asset to trash');
            } finally {
              setIsTrashing(false);
            }
          },
        },
      ]
    );
  };

  const renderMediaItem = (item: LocalAssetLedgerRow, isFocused: boolean) => {
    let mediaUri = '';
    if (item.local_uri) {
      mediaUri = item.local_uri;
    } else if (item.server_asset_id && serverBaseUrl) {
      mediaUri = `${serverBaseUrl}/api/v1/media/original/${item.server_asset_id}`;
    }

    if (!mediaUri) {
      return (
        <View style={styles.placeholderContainer}>
          <Text style={styles.placeholderText}>No preview available</Text>
        </View>
      );
    }

    if (item.media_type === 'VIDEO') {
      return isFocused ? (
        <VideoPlayerView uri={mediaUri} token={token} style={styles.fullImage} />
      ) : (
        <Image
          source={{
            uri: item.server_asset_id
              ? `${serverBaseUrl}/api/v1/media/thumb/${item.server_asset_id}`
              : mediaUri,
            headers: token ? { Authorization: `Bearer ${token}` } : undefined,
          }}
          placeholder={item.thumbhash ? { thumbhash: item.thumbhash } : undefined}
          style={styles.fullImage}
          contentFit="contain"
        />
      );
    }

    return (
      <Image
        source={{
          uri: mediaUri,
          headers: token ? { Authorization: `Bearer ${token}` } : undefined,
        }}
        placeholder={item.thumbhash ? { thumbhash: item.thumbhash } : undefined}
        style={styles.fullImage}
        contentFit="contain"
        transition={150}
      />
    );
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        <StatusBar barStyle="light-content" />

        {/* iOS 18 Gallery Header */}
        <View style={styles.topBar}>
          <TouchableOpacity onPress={onClose} style={styles.backButton}>
            <Text style={styles.backButtonIcon}>‹</Text>
          </TouchableOpacity>

          {/* Centered Date & Location Pill */}
          <View style={styles.headerPill}>
            <Text style={styles.headerPillDate}>{dateStr}</Text>
            {timeStr ? <Text style={styles.headerPillSub}>{timeStr}</Text> : null}
          </View>

          {/* ••• Overflow Menu Button */}
          <TouchableOpacity
            onPress={() => setIsOverflowOpen(true)}
            style={styles.moreButton}
          >
            <Text style={styles.moreButtonText}>•••</Text>
          </TouchableOpacity>
        </View>

        {/* Swipeable Horizontal Media Carousel Pager */}
        <View style={styles.mediaContainer}>
          <FlatList
            ref={flatListRef}
            data={currentAssets}
            keyExtractor={(item, idx) => `${item.device_asset_id || idx}`}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            initialScrollIndex={
              initialIndex >= 0 && initialIndex < currentAssets.length ? initialIndex : 0
            }
            getItemLayout={(_, index) => ({
              length: SCREEN_WIDTH,
              offset: SCREEN_WIDTH * index,
              index,
            })}
            onMomentumScrollEnd={(e) => {
              const newIndex = Math.round(e.nativeEvent.contentOffset.x / SCREEN_WIDTH);
              if (newIndex >= 0 && newIndex < currentAssets.length) {
                setCurrentIndex(newIndex);
              }
            }}
            renderItem={({ item, index }) => (
              <View style={styles.pageContainer}>
                {renderMediaItem(item, index === currentIndex)}
              </View>
            )}
          />
        </View>

        {/* iOS 18 Bottom Toolbar (4 Standard Actions: Share, Save, Info, Trash) */}
        <View style={styles.bottomToolbar}>
          {/* 1. Native System Share Button */}
          <TouchableOpacity
            style={styles.toolbarItem}
            onPress={handleSystemShare}
            disabled={isSharing}
          >
            {isSharing ? (
              <ActivityIndicator size="small" color="#339af0" />
            ) : (
              <Text style={styles.toolbarIcon}>📤</Text>
            )}
            <Text style={styles.toolbarLabel}>Share</Text>
          </TouchableOpacity>

          {/* 2. Save / Download to Photos Button */}
          <TouchableOpacity
            style={styles.toolbarItem}
            onPress={handleDownloadCurrent}
            disabled={isDownloading}
          >
            {isDownloading ? (
              <ActivityIndicator size="small" color="#339af0" />
            ) : (
              <Text style={styles.toolbarIcon}>⬇️</Text>
            )}
            <Text style={styles.toolbarLabel}>Save</Text>
          </TouchableOpacity>

          {/* 3. Info (EXIF Sheet) Toggle Button */}
          <TouchableOpacity
            style={[styles.toolbarItem, showMetadata && styles.toolbarItemActive]}
            onPress={() => setShowMetadata(!showMetadata)}
          >
            <Text style={[styles.toolbarIcon, showMetadata && styles.toolbarIconActive]}>ℹ️</Text>
            <Text style={[styles.toolbarLabel, showMetadata && styles.toolbarLabelActive]}>Info</Text>
          </TouchableOpacity>

          {/* 4. Trash / Delete Button */}
          <TouchableOpacity
            style={styles.toolbarItem}
            onPress={handleDeleteOrTrash}
            disabled={isTrashing}
          >
            {isTrashing ? (
              <ActivityIndicator size="small" color="#ff6b6b" />
            ) : (
              <Text style={styles.toolbarIcon}>
                🗑️
              </Text>
            )}
            <Text style={styles.toolbarLabel}>
              {activeAsset?.server_asset_id ? 'Trash' : 'Delete'}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Metadata Sheet Modal */}
        {showMetadata && (
          <View style={styles.metadataSheet}>
            <View style={styles.sheetHandle} />
            <Text style={styles.metaFilename}>{activeAsset.filename}</Text>
            <Text style={styles.metaRow}>
              📅 Captured: <Text style={styles.metaVal}>{dateStr} {timeStr}</Text>
            </Text>
            <Text style={styles.metaRow}>
              📦 Size:{' '}
              <Text style={styles.metaVal}>
                {activeAsset.file_size_bytes > 0
                  ? formatBytes(activeAsset.file_size_bytes)
                  : 'Estimated'}
              </Text>
            </Text>
            <Text style={styles.metaRow}>
              🎞️ Type: <Text style={styles.metaVal}>{activeAsset.media_type}</Text>
              {activeAsset.duration_seconds > 0 &&
                ` (${Math.round(activeAsset.duration_seconds)}s)`}
            </Text>

            <View style={styles.protectionBox}>
              <Text style={styles.protectionTitle}>
                {activeAsset.server_asset_id
                  ? '🔒 SSD Protection Lock Active'
                  : '📱 Local Only (Not on SSD)'}
              </Text>
              <Text style={styles.protectionText}>
                {activeAsset.sync_state === 'ARCHIVED_SERVER_ONLY'
                  ? 'Safely stored in external Memoir SSD storage. Deleted from phone to free space.'
                  : activeAsset.sync_state === 'SYNCED_BOTH'
                  ? 'Verified on Memoir SSD. Safe to free phone space whenever needed.'
                  : 'Queued or excluded on device.'}
              </Text>
            </View>
          </View>
        )}

        {/* ••• Overflow Action Sheet Modal */}
        <Modal
          visible={isOverflowOpen}
          transparent={true}
          animationType="fade"
          onRequestClose={() => setIsOverflowOpen(false)}
        >
          <TouchableOpacity
            style={styles.modalBackdrop}
            activeOpacity={1}
            onPress={() => setIsOverflowOpen(false)}
          >
            <View style={styles.modalSheet}>
              <View style={styles.sheetHandle} />
              <Text style={styles.modalSheetTitle}>Photo Options</Text>

              {/* Family Album Share Option */}
              {activeAsset.server_asset_id && (
                <TouchableOpacity
                  style={styles.modalOptionRow}
                  onPress={() => {
                    setIsOverflowOpen(false);
                    handleFamilyShareToggle();
                  }}
                  disabled={isFamilySharing}
                >
                  <Text style={styles.modalOptionIcon}>👥</Text>
                  <View style={styles.modalOptionTextContainer}>
                    <Text style={styles.modalOptionTitle}>
                      {activeAsset.is_shared === 1
                        ? 'Remove from Family Album'
                        : 'Share to Family Album'}
                    </Text>
                    <Text style={styles.modalOptionSubtitle}>
                      {activeAsset.is_shared === 1
                        ? 'Hide from all family members'
                        : 'Make visible to everyone in the Shared tab'}
                    </Text>
                  </View>
                </TouchableOpacity>
              )}

              {/* Transfer to SSD Option (if not yet on SSD) */}
              {!activeAsset.server_asset_id && (
                <TouchableOpacity
                  style={styles.modalOptionRow}
                  onPress={() => {
                    setIsOverflowOpen(false);
                    handleQueueTransfer();
                  }}
                >
                  <Text style={styles.modalOptionIcon}>⬆️</Text>
                  <View style={styles.modalOptionTextContainer}>
                    <Text style={styles.modalOptionTitle}>Transfer to SSD Vault</Text>
                    <Text style={styles.modalOptionSubtitle}>
                      Queue this photo to archive to your home SSD
                    </Text>
                  </View>
                </TouchableOpacity>
              )}

              {/* Toggle Info Details */}
              <TouchableOpacity
                style={styles.modalOptionRow}
                onPress={() => {
                  setIsOverflowOpen(false);
                  setShowMetadata(!showMetadata);
                }}
              >
                <Text style={styles.modalOptionIcon}>ℹ️</Text>
                <View style={styles.modalOptionTextContainer}>
                  <Text style={styles.modalOptionTitle}>Photo Details (EXIF)</Text>
                  <Text style={styles.modalOptionSubtitle}>
                    View resolution, size, date, and SSD lock state
                  </Text>
                </View>
              </TouchableOpacity>

              {/* Delete / Move to SSD Trash */}
              <TouchableOpacity
                style={styles.modalOptionRow}
                onPress={() => {
                  setIsOverflowOpen(false);
                  handleDeleteOrTrash();
                }}
              >
                <Text style={styles.modalOptionIcon}>🗑️</Text>
                <View style={styles.modalOptionTextContainer}>
                  <Text style={[styles.modalOptionTitle, styles.dangerText]}>
                    {activeAsset?.server_asset_id ? 'Move to SSD Trash' : 'Delete Photo'}
                  </Text>
                  <Text style={styles.modalOptionSubtitle}>
                    {activeAsset?.server_asset_id
                      ? 'Move to .trash on SSD (30-day recovery)'
                      : 'Remove permanently from Memoir'}
                  </Text>
                </View>
              </TouchableOpacity>

              {/* Cancel Button */}
              <TouchableOpacity
                style={styles.modalCancelButton}
                onPress={() => setIsOverflowOpen(false)}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        </Modal>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#000000',
  },
  topBar: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    zIndex: 10,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
  },
  backButton: {
    paddingVertical: 6,
    paddingHorizontal: 8,
  },
  backButtonIcon: {
    color: '#ffffff',
    fontSize: 32,
    fontWeight: '300',
    marginTop: -4,
  },
  headerPill: {
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 4,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  headerPillDate: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
  headerPillSub: {
    color: '#ced4da',
    fontSize: 11,
    marginTop: 1,
  },
  moreButton: {
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 16,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
  },
  moreButtonText: {
    color: '#ffffff',
    fontSize: 14,
    letterSpacing: 2,
    fontWeight: '700',
  },
  mediaContainer: {
    flex: 1,
  },
  pageContainer: {
    width: SCREEN_WIDTH,
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
  },
  fullImage: {
    width: '100%',
    height: '100%',
  },
  placeholderContainer: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  placeholderText: {
    color: '#868e96',
    fontSize: 14,
  },
  bottomToolbar: {
    height: 58,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-around',
    backgroundColor: 'rgba(10, 14, 20, 0.92)',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#1e2633',
    paddingBottom: Platform.OS === 'ios' ? 4 : 0,
  },
  toolbarItem: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    paddingVertical: 6,
  },
  toolbarItemActive: {
    opacity: 1,
  },
  toolbarIcon: {
    fontSize: 20,
    marginBottom: 2,
  },
  toolbarIconActive: {
    transform: [{ scale: 1.1 }],
  },
  toolbarIconDisabled: {
    opacity: 0.3,
  },
  toolbarLabel: {
    color: '#adb5bd',
    fontSize: 11,
    fontWeight: '600',
  },
  toolbarLabelActive: {
    color: '#339af0',
  },
  toolbarLabelDisabled: {
    color: '#495057',
  },
  metadataSheet: {
    position: 'absolute',
    bottom: 58,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(16, 22, 32, 0.96)',
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 24,
    borderTopLeftRadius: 18,
    borderTopRightRadius: 18,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#2b3648',
  },
  sheetHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#495057',
    alignSelf: 'center',
    marginBottom: 12,
  },
  metaFilename: {
    color: '#ffffff',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 8,
  },
  metaRow: {
    color: '#adb5bd',
    fontSize: 13,
    marginBottom: 5,
  },
  metaVal: {
    color: '#f8f9fa',
    fontWeight: '600',
  },
  protectionBox: {
    marginTop: 10,
    backgroundColor: '#0f2416',
    padding: 10,
    borderRadius: 8,
    borderLeftWidth: 3,
    borderLeftColor: '#40c057',
  },
  protectionTitle: {
    color: '#69db7c',
    fontSize: 12,
    fontWeight: '700',
    marginBottom: 3,
  },
  protectionText: {
    color: '#d8f3dc',
    fontSize: 11,
    lineHeight: 15,
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: '#161e2b',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 36 : 24,
  },
  modalSheetTitle: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
    textAlign: 'center',
    marginBottom: 16,
  },
  modalOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#222d3d',
  },
  modalOptionIcon: {
    fontSize: 22,
    marginRight: 14,
  },
  modalOptionTextContainer: {
    flex: 1,
  },
  modalOptionTitle: {
    color: '#f8f9fa',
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
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: '#202938',
    alignItems: 'center',
  },
  modalCancelText: {
    color: '#f8f9fa',
    fontSize: 15,
    fontWeight: '600',
  },
});
