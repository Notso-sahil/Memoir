/**
 * Full-Screen Media Viewer & Metadata Modal for Memoir Mobile.
 *
 * Implements:
 * 1. 60fps OS-style horizontal swipeable media gallery (pagingEnabled FlatList)
 * 2. High-resolution photo & video streaming from local phone or SSD archive
 * 3. Downward-arrow instant download button saving originals directly to device gallery
 * 4. HTTP 206 Byte-Range streaming for instant 4K video scrubbing
 * 5. EXIF metadata sheet & immutable SSD Vault protection status
 * 6. Move to SSD .trash folder with explicit confirmation intent
 */

import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  FlatList,
  Modal,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { updateAssetShareStatus } from '../db/ledger_queries';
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
  // Normalize assets array (support both assets array and legacy single asset)
  const currentAssets = useMemo(() => {
    if (assets && assets.length > 0) return assets;
    if (asset) return [asset];
    return [];
  }, [assets, asset]);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [showMetadata, setShowMetadata] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isTrashing, setIsTrashing] = useState(false);
  const [isSharing, setIsSharing] = useState(false);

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

  const capturedDateStr = activeAsset.captured_at
    ? new Date(activeAsset.captured_at).toLocaleString()
    : 'Unknown Date';

  // Instant Downward-Arrow Download to Phone Gallery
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

  // Toggle sharing to/from shared album
  const handleShareToggle = async () => {
    if (!activeAsset.server_asset_id || !serverBaseUrl) {
      Alert.alert('Unavailable', 'Memory must be backed up to SSD before sharing with family');
      return;
    }

    setIsSharing(true);
    try {
      if (activeAsset.is_shared === 1) {
        if (activeAsset.shared_album_item_id) {
          await unshareItem(serverBaseUrl, token, activeAsset.shared_album_item_id);
        }
        await updateAssetShareStatus(activeAsset.device_asset_id, false, null);
        activeAsset.is_shared = 0;
        activeAsset.shared_album_item_id = null;
        Alert.alert('Unshared', 'Photo removed from Shared Album.');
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
      setIsSharing(false);
    }
  };

  // Move SSD copy to .trash folder (requires explicit confirmation)
  const handleTrashOnSSD = () => {
    if (!activeAsset.server_asset_id || !serverBaseUrl) {
      Alert.alert('Unavailable', 'Asset is not stored on SSD');
      return;
    }

    Alert.alert(
      'Move to SSD Trash',
      'Move this memory to the external SSD .trash folder?\n\nIt will be retained for 30 days before permanent deletion.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Move to Trash',
          style: 'destructive',
          onPress: async () => {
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
        {/* Top Action Bar */}
        <View style={styles.topBar}>
          <TouchableOpacity onPress={onClose} style={styles.closeButton}>
            <Text style={styles.closeButtonText}>✕</Text>
          </TouchableOpacity>

          {/* Position Counter Indicator */}
          {currentAssets.length > 1 && (
            <Text style={styles.counterText}>
              {currentIndex + 1} / {currentAssets.length}
            </Text>
          )}

          <View style={styles.topActions}>
            {/* Downward Arrow Instant Download Button */}
            <TouchableOpacity
              onPress={handleDownloadCurrent}
              style={[styles.actionPill, styles.downloadPill]}
              disabled={isDownloading}
            >
              {isDownloading ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <View style={styles.downloadRow}>
                  <Text style={styles.downloadIcon}>⬇️</Text>
                  <Text style={styles.actionPillText}>Save</Text>
                </View>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              onPress={() => setShowMetadata(!showMetadata)}
              style={styles.actionPill}
            >
              <Text style={styles.actionPillText}>{showMetadata ? 'Hide' : 'Info'}</Text>
            </TouchableOpacity>

            {activeAsset.server_asset_id && (
              <TouchableOpacity
                onPress={handleShareToggle}
                style={[
                  styles.actionPill,
                  activeAsset.is_shared === 1 ? styles.sharedActivePill : styles.sharePill,
                ]}
                disabled={isSharing}
              >
                {isSharing ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text style={styles.actionPillText}>
                    {activeAsset.is_shared === 1 ? '👥' : 'Share'}
                  </Text>
                )}
              </TouchableOpacity>
            )}

            {activeAsset.server_asset_id && (
              <TouchableOpacity
                onPress={handleTrashOnSSD}
                style={[styles.actionPill, styles.trashPill]}
                disabled={isTrashing}
              >
                <Text style={styles.trashPillText}>Trash</Text>
              </TouchableOpacity>
            )}
          </View>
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

        {/* Metadata Bottom Sheet */}
        {showMetadata && (
          <View style={styles.metadataSheet}>
            <Text style={styles.metaFilename}>{activeAsset.filename}</Text>
            <Text style={styles.metaRow}>
              📅 Captured: <Text style={styles.metaVal}>{capturedDateStr}</Text>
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
    height: 56,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    zIndex: 10,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
  },
  closeButton: {
    padding: 8,
  },
  closeButtonText: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: 'bold',
  },
  counterText: {
    color: '#ced4da',
    fontSize: 14,
    fontWeight: '700',
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionPill: {
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    marginLeft: 6,
  },
  actionPillText: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: '600',
  },
  downloadPill: {
    backgroundColor: '#1971c2',
    paddingHorizontal: 12,
  },
  downloadRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  downloadIcon: {
    fontSize: 13,
    marginRight: 4,
  },
  sharePill: {
    backgroundColor: 'rgba(59, 130, 246, 0.4)',
  },
  sharedActivePill: {
    backgroundColor: '#3b82f6',
  },
  trashPill: {
    backgroundColor: 'rgba(200, 30, 30, 0.6)',
  },
  trashPillText: {
    color: '#ffa8a8',
    fontSize: 12,
    fontWeight: '600',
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
  metadataSheet: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: 'rgba(18, 18, 18, 0.95)',
    padding: 20,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    borderTopWidth: 1,
    borderTopColor: '#333333',
  },
  metaFilename: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 10,
  },
  metaRow: {
    color: '#adb5bd',
    fontSize: 13,
    marginBottom: 6,
  },
  metaVal: {
    color: '#f8f9fa',
    fontWeight: '600',
  },
  protectionBox: {
    marginTop: 12,
    backgroundColor: '#162b1b',
    padding: 12,
    borderRadius: 8,
    borderLeftWidth: 4,
    borderLeftColor: '#40c057',
  },
  protectionTitle: {
    color: '#69db7c',
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 4,
  },
  protectionText: {
    color: '#d8f3dc',
    fontSize: 12,
    lineHeight: 16,
  },
});
