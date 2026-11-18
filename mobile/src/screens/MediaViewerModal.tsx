/**
 * Full-Screen Media Viewer & Metadata Modal for Memoir Mobile.
 *
 * Implements:
 * 1. High-resolution photo & video streaming from local phone or SSD archive
 * 2. HTTP 206 Byte-Range streaming for instant 4K video scrubbing
 * 3. EXIF metadata sheet & immutable SSD Vault protection status
 * 4. Download original back to phone gallery (if ARCHIVED_SERVER_ONLY)
 * 5. Move to SSD .trash folder with explicit confirmation intent
 */

import { Image } from 'expo-image';
import { File, Paths } from 'expo-file-system';
import * as MediaLibrary from 'expo-media-library/legacy';
import { useVideoPlayer, VideoView } from 'expo-video';
import React, { useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Modal,
  SafeAreaView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { formatBytes } from '../services/space_freer';
import { updateAssetShareStatus } from '../db/ledger_queries';
import { shareAsset, unshareItem } from '../services/shared_album_api';
import { LocalAssetLedgerRow } from '../types/contracts';

interface MediaViewerModalProps {
  visible: boolean;
  asset: LocalAssetLedgerRow | null;
  serverBaseUrl: string;
  token: string;
  onClose: () => void;
  onAssetUpdated?: () => void;
}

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
  asset,
  serverBaseUrl,
  token,
  onClose,
  onAssetUpdated,
}) => {
  const [showMetadata, setShowMetadata] = useState(false);
  const [isDownloading, setIsDownloading] = useState(false);
  const [isTrashing, setIsTrashing] = useState(false);
  const [isSharing, setIsSharing] = useState(false);

  if (!visible || !asset) {
    return null;
  }

  // Toggle sharing to/from shared album
  const handleShareToggle = async () => {
    if (!asset.server_asset_id || !serverBaseUrl) {
      Alert.alert('Unavailable', 'Memory must be backed up to SSD before sharing with family');
      return;
    }

    setIsSharing(true);
    try {
      if (asset.is_shared === 1) {
        if (asset.shared_album_item_id) {
          await unshareItem(serverBaseUrl, token, asset.shared_album_item_id);
        }
        await updateAssetShareStatus(asset.device_asset_id, false, null);
        asset.is_shared = 0;
        asset.shared_album_item_id = null;
        Alert.alert('Unshared', 'Photo removed from Shared Album.');
      } else {
        const res = await shareAsset(serverBaseUrl, token, asset.server_asset_id);
        await updateAssetShareStatus(asset.device_asset_id, true, res.shared_item_id);
        asset.is_shared = 1;
        asset.shared_album_item_id = res.shared_item_id;
        Alert.alert('Shared', 'Photo is now visible in the Family Shared Album!');
      }
      if (onAssetUpdated) onAssetUpdated();
    } catch (err: any) {
      Alert.alert('Share Failed', err.message || 'Could not update share status');
    } finally {
      setIsSharing(false);
    }
  };

  // Resolve best full-res media URL
  let mediaUri: string = '';
  if (asset.local_uri) {
    mediaUri = asset.local_uri;
  } else if (asset.server_asset_id && serverBaseUrl) {
    mediaUri = `${serverBaseUrl}/api/v1/media/original/${asset.server_asset_id}`;
  }

  // Download original back to device gallery
  const handleDownloadToPhone = async () => {
    if (!asset.server_asset_id || !serverBaseUrl) {
      Alert.alert('Unavailable', 'Media must be on SSD server to download');
      return;
    }

    setIsDownloading(true);
    try {
      const downloadUrl = `${serverBaseUrl}/api/v1/media/original/${asset.server_asset_id}`;
      const ext = asset.media_type === 'VIDEO' ? 'mp4' : 'jpg';
      const cleanFilename = asset.filename ? asset.filename : `memoir_${asset.server_asset_id}.${ext}`;
      const targetFile = new File(Paths.cache, cleanFilename);

      await File.downloadFileAsync(downloadUrl, targetFile, {
        headers: { Authorization: `Bearer ${token}` },
        idempotent: true,
      });

      await MediaLibrary.saveToLibraryAsync(targetFile.uri);
      Alert.alert('Saved', 'Original photo has been restored to your phone gallery!');
      if (onAssetUpdated) onAssetUpdated();
    } catch (err: any) {
      Alert.alert('Download Failed', err.message || 'Could not save to library');
    } finally {
      setIsDownloading(false);
    }
  };

  // Move SSD copy to .trash folder (requires explicit confirmation)
  const handleTrashOnSSD = () => {
    if (!asset.server_asset_id || !serverBaseUrl) {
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
                `${serverBaseUrl}/api/v1/media/${asset.server_asset_id}/trash?confirm_permanent_intent=true`,
                {
                  method: 'POST',
                  headers: {
                    Authorization: `Bearer ${token}`,
                    Accept: 'application/json',
                  },
                }
              );

              if (res.ok) {
                Alert.alert('Moved to Trash', 'Memory moved to Memoir SSD .trash folder.');
                onClose();
                if (onAssetUpdated) onAssetUpdated();
              } else {
                throw new Error(`Server returned HTTP ${res.status}`);
              }
            } catch (err: any) {
              Alert.alert('Trash Failed', err.message || 'Operation failed');
            } finally {
              setIsTrashing(false);
            }
          },
        },
      ]
    );
  };

  const capturedDateStr = new Date(asset.captured_at).toLocaleString();

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <SafeAreaView style={styles.container}>
        {/* Top Action Bar */}
        <View style={styles.topBar}>
          <TouchableOpacity onPress={onClose} style={styles.closeButton}>
            <Text style={styles.closeButtonText}>✕</Text>
          </TouchableOpacity>

          <View style={styles.topActions}>
            <TouchableOpacity
              onPress={() => setShowMetadata(!showMetadata)}
              style={styles.actionPill}
            >
              <Text style={styles.actionPillText}>{showMetadata ? 'Hide Info' : 'Info'}</Text>
            </TouchableOpacity>

            {asset.server_asset_id && (
              <TouchableOpacity
                onPress={handleShareToggle}
                style={[styles.actionPill, asset.is_shared === 1 ? styles.sharedActivePill : styles.sharePill]}
                disabled={isSharing}
              >
                {isSharing ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text style={styles.actionPillText}>
                    {asset.is_shared === 1 ? '👥 Shared' : 'Share'}
                  </Text>
                )}
              </TouchableOpacity>
            )}

            {asset.sync_state === 'ARCHIVED_SERVER_ONLY' && (
              <TouchableOpacity
                onPress={handleDownloadToPhone}
                style={[styles.actionPill, styles.downloadPill]}
                disabled={isDownloading}
              >
                {isDownloading ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text style={styles.actionPillText}>Save to Phone</Text>
                )}
              </TouchableOpacity>
            )}

            {asset.server_asset_id && (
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

        {/* Media Content */}
        <View style={styles.mediaContainer}>
          {mediaUri ? (
            asset.media_type === 'VIDEO' ? (
              <VideoPlayerView uri={mediaUri} token={token} style={styles.fullImage} />
            ) : (
              <Image
                source={{
                  uri: mediaUri,
                  headers: token ? { Authorization: `Bearer ${token}` } : undefined,
                }}
                placeholder={asset.thumbhash ? { thumbhash: asset.thumbhash } : undefined}
                style={styles.fullImage}
                contentFit="contain"
                transition={200}
              />
            )
          ) : (
            <View style={styles.placeholderContainer}>
              <Text style={styles.placeholderText}>No preview available</Text>
            </View>
          )}
        </View>

        {/* Metadata Bottom Sheet */}
        {showMetadata && (
          <View style={styles.metadataSheet}>
            <Text style={styles.metaFilename}>{asset.filename}</Text>
            <Text style={styles.metaRow}>
              📅 Captured: <Text style={styles.metaVal}>{capturedDateStr}</Text>
            </Text>
            <Text style={styles.metaRow}>
              📦 Size:{' '}
              <Text style={styles.metaVal}>
                {asset.file_size_bytes > 0 ? formatBytes(asset.file_size_bytes) : 'Estimated'}
              </Text>
            </Text>
            <Text style={styles.metaRow}>
              🎞️ Type: <Text style={styles.metaVal}>{asset.media_type}</Text>
              {asset.duration_seconds > 0 && ` (${Math.round(asset.duration_seconds)}s)`}
            </Text>

            <View style={styles.protectionBox}>
              <Text style={styles.protectionTitle}>
                {asset.server_asset_id ? '🔒 SSD Protection Lock Active' : '📱 Local Only (Not on SSD)'}
              </Text>
              <Text style={styles.protectionText}>
                {asset.sync_state === 'ARCHIVED_SERVER_ONLY'
                  ? 'Safely stored in external Memoir SSD storage. Deleted from phone to free space.'
                  : asset.sync_state === 'SYNCED_BOTH'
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
    backgroundColor: 'rgba(0, 0, 0, 0.6)',
  },
  closeButton: {
    padding: 8,
  },
  closeButtonText: {
    color: '#ffffff',
    fontSize: 20,
    fontWeight: 'bold',
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionPill: {
    backgroundColor: 'rgba(255, 255, 255, 0.2)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    marginLeft: 8,
  },
  actionPillText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '600',
  },
  downloadPill: {
    backgroundColor: '#1971c2',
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
    fontSize: 13,
    fontWeight: '600',
  },
  mediaContainer: {
    flex: 1,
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
