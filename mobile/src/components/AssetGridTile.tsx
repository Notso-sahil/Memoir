/**
 * 60fps FlashList Asset Tile Component for Memoir Mobile.
 *
 * Renders instant 28-byte ThumbHash placeholder transitioning to local/SSD WebP thumbnail.
 * Overlays status badges: Synced Both, Archived on SSD Only, Excluded, Pending.
 * Displays duration badge for videos and selection checkmark in multi-select mode.
 */

import { Image } from 'expo-image';
import React from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { LocalAssetLedgerRow, SyncState } from '../types/contracts';

interface AssetGridTileProps {
  asset: LocalAssetLedgerRow;
  serverBaseUrl: string;
  token: string;
  tileSize: number;
  isSelected: boolean;
  isSelectionMode: boolean;
  onPress: (asset: LocalAssetLedgerRow) => void;
  onLongPress: (asset: LocalAssetLedgerRow) => void;
}

function formatDuration(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export const AssetGridTile: React.FC<AssetGridTileProps> = React.memo(
  ({
    asset,
    serverBaseUrl,
    token,
    tileSize,
    isSelected,
    isSelectionMode,
    onPress,
    onLongPress,
  }) => {
    // Resolve image source: prefer local URI on phone, fallback to SSD server thumbnail
    let imageSource: any = null;
    if (asset.local_uri) {
      imageSource = { uri: asset.local_uri };
    } else if (asset.server_asset_id && serverBaseUrl) {
      imageSource = {
        uri: `${serverBaseUrl}/api/v1/media/thumb/${asset.server_asset_id}`,
        headers: token ? { Authorization: `Bearer ${token}` } : undefined,
      };
    }

    // Status badge configuration
    const renderStatusBadge = (state: SyncState) => {
      switch (state) {
        case 'SYNCED_BOTH':
          return (
            <View style={[styles.statusBadge, styles.syncedBadge]}>
              <Text style={styles.badgeText}>✓</Text>
            </View>
          );
        case 'ARCHIVED_SERVER_ONLY':
          return (
            <View style={[styles.statusBadge, styles.archivedBadge]}>
              <Text style={styles.badgeText}>SSD</Text>
            </View>
          );
        case 'EXCLUDED_LOCAL':
          return (
            <View style={[styles.statusBadge, styles.excludedBadge]}>
              <Text style={styles.badgeText}>✕</Text>
            </View>
          );
        case 'PENDING_SYNC':
          return (
            <View style={[styles.statusBadge, styles.pendingBadge]}>
              <Text style={styles.badgeText}>⏱</Text>
            </View>
          );
        default:
          return null;
      }
    };

    return (
      <TouchableOpacity
        activeOpacity={0.8}
        onPress={() => onPress(asset)}
        onLongPress={() => onLongPress(asset)}
        style={[
          styles.container,
          { width: tileSize, height: tileSize },
          isSelected && styles.selectedBorder,
        ]}
      >
        <Image
          source={imageSource}
          placeholder={asset.thumbhash ? { thumbhash: asset.thumbhash } : undefined}
          style={styles.image}
          contentFit="cover"
          transition={150}
        />

        {/* Top-Right Status Badge */}
        {renderStatusBadge(asset.sync_state)}

        {/* Video Duration Badge */}
        {asset.media_type === 'VIDEO' && asset.duration_seconds > 0 && (
          <View style={styles.videoBadge}>
            <Text style={styles.videoDurationText}>
              ▶ {formatDuration(asset.duration_seconds)}
            </Text>
          </View>
        )}

        {/* Selection Checkbox */}
        {isSelectionMode && (
          <View style={[styles.checkbox, isSelected && styles.checkboxSelected]}>
            {isSelected && <Text style={styles.checkmark}>✓</Text>}
          </View>
        )}
      </TouchableOpacity>
    );
  }
);

AssetGridTile.displayName = 'AssetGridTile';

const styles = StyleSheet.create({
  container: {
    padding: 1,
    position: 'relative',
    backgroundColor: '#121212',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  selectedBorder: {
    borderWidth: 3,
    borderColor: '#4dabf7',
  },
  statusBadge: {
    position: 'absolute',
    top: 4,
    right: 4,
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  syncedBadge: {
    backgroundColor: 'rgba(46, 125, 50, 0.85)',
  },
  archivedBadge: {
    backgroundColor: 'rgba(25, 118, 210, 0.85)',
  },
  excludedBadge: {
    backgroundColor: 'rgba(100, 100, 100, 0.85)',
  },
  pendingBadge: {
    backgroundColor: 'rgba(230, 81, 0, 0.85)',
  },
  badgeText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '700',
  },
  videoBadge: {
    position: 'absolute',
    bottom: 4,
    right: 4,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    paddingHorizontal: 4,
    paddingVertical: 1,
    borderRadius: 3,
  },
  videoDurationText: {
    color: '#ffffff',
    fontSize: 10,
    fontWeight: '600',
  },
  checkbox: {
    position: 'absolute',
    top: 6,
    left: 6,
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: '#ffffff',
    backgroundColor: 'rgba(0, 0, 0, 0.4)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkboxSelected: {
    backgroundColor: '#4dabf7',
    borderColor: '#4dabf7',
  },
  checkmark: {
    color: '#ffffff',
    fontSize: 12,
    fontWeight: 'bold',
  },
});
