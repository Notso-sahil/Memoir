/**
 * Recently Deleted (SSD Trash) Screen for Memoir Mobile.
 *
 * Displays items currently stored in the SSD .trash folder with:
 * 1. Days remaining before 30-day auto-purge countdown
 * 2. Multi-select batch restoration (POST /api/v1/media/{id}/restore)
 * 3. Multi-select permanent purging (DELETE /api/v1/media/{id}/permanent?confirm_permanent_intent=true)
 * 4. Responsive iOS 18 gallery aesthetic
 */

import { FlashList } from '@shopify/flash-list';
import { Image } from 'expo-image';
import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Platform,
  RefreshControl,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import {
  fetchTrashedMedia,
  permanentlyDeleteMediaAsset,
  restoreMediaAsset,
} from '../services/shared_album_api';
import {
  markAssetPermanentlyDeleted,
  markAssetRestored,
} from '../db/ledger_queries';
import { TrashedMediaItem } from '../types/contracts';

interface TrashScreenProps {
  serverBaseUrl: string;
  token: string;
  onBack: () => void;
}

export const TrashScreen: React.FC<TrashScreenProps> = ({
  serverBaseUrl,
  token,
  onBack,
}) => {
  const [items, setItems] = useState<TrashedMediaItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [isSelectionMode, setIsSelectionMode] = useState(false);

  // Dynamic responsive grid metrics for all phones, tablets & iPads
  const { width: windowWidth } = useWindowDimensions();
  const numColumns = windowWidth >= 1024 ? 6 : windowWidth >= 768 ? 5 : windowWidth >= 600 ? 4 : 3;
  const gap = 1.5;
  const tileSize = (windowWidth - (numColumns - 1) * gap) / numColumns;

  const loadTrash = useCallback(async () => {
    if (!serverBaseUrl || !token) {
      setIsLoading(false);
      return;
    }
    try {
      const data = await fetchTrashedMedia(serverBaseUrl, token);
      setItems(data.items || []);
    } catch (err: any) {
      Alert.alert('Trash Error', err.message || 'Could not load trash items.');
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [serverBaseUrl, token]);

  useEffect(() => {
    loadTrash();
  }, [loadTrash]);

  const handleRefresh = () => {
    setIsRefreshing(true);
    loadTrash();
  };

  const handleToggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
        if (next.size === 0) setIsSelectionMode(false);
      } else {
        next.add(id);
      }
      return next;
    });
  };

  const handleSelectAll = () => {
    if (selectedIds.size === items.length) {
      setSelectedIds(new Set());
      setIsSelectionMode(false);
    } else {
      setSelectedIds(new Set(items.map((i) => i.id)));
      setIsSelectionMode(true);
    }
  };

  const handleCancelSelection = () => {
    setSelectedIds(new Set());
    setIsSelectionMode(false);
  };

  // Batch Restore
  const handleRestoreSelected = async () => {
    const targetIds = Array.from(selectedIds);
    if (targetIds.length === 0) return;

    setIsProcessing(true);
    try {
      let restoredCount = 0;
      for (const id of targetIds) {
        await restoreMediaAsset(serverBaseUrl, token, id);
        await markAssetRestored(id);
        restoredCount++;
      }
      setItems((prev) => prev.filter((i) => !selectedIds.has(i.id)));
      setSelectedIds(new Set());
      setIsSelectionMode(false);
      Alert.alert('Restored 🎉', `Successfully restored ${restoredCount} item(s) back to your SSD vault.`);
    } catch (err: any) {
      Alert.alert('Restore Failed', err.message || 'Could not restore selected items.');
    } finally {
      setIsProcessing(false);
    }
  };

  // Batch Permanent Deletion
  const handleDeleteForeverSelected = () => {
    const targetIds = Array.from(selectedIds);
    if (targetIds.length === 0) return;

    Alert.alert(
      'Delete Forever?',
      `Are you sure you want to permanently delete ${targetIds.length} item(s)?\n\nThis will physically erase them from your SSD disk. This action CANNOT be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Forever',
          style: 'destructive',
          onPress: async () => {
            setIsProcessing(true);
            try {
              let deletedCount = 0;
              for (const id of targetIds) {
                await permanentlyDeleteMediaAsset(serverBaseUrl, token, id);
                await markAssetPermanentlyDeleted(id);
                deletedCount++;
              }
              setItems((prev) => prev.filter((i) => !selectedIds.has(i.id)));
              setSelectedIds(new Set());
              setIsSelectionMode(false);
              Alert.alert('Deleted Forever', `Permanently deleted ${deletedCount} item(s) from SSD.`);
            } catch (err: any) {
              Alert.alert('Delete Failed', err.message || 'Could not delete selected items.');
            } finally {
              setIsProcessing(false);
            }
          },
        },
      ]
    );
  };

  const renderItem = ({ item }: { item: TrashedMediaItem }) => {
    const isSelected = selectedIds.has(item.id);
    const thumbUrl = `${serverBaseUrl}/api/v1/media/thumb/${item.id}`;

    return (
      <TouchableOpacity
        style={[
          styles.tile,
          { width: tileSize, height: tileSize, marginRight: gap, marginBottom: gap },
          isSelected && styles.tileSelected,
        ]}
        onPress={() => {
          if (isSelectionMode) {
            handleToggleSelect(item.id);
          } else {
            setIsSelectionMode(true);
            handleToggleSelect(item.id);
          }
        }}
        onLongPress={() => {
          setIsSelectionMode(true);
          handleToggleSelect(item.id);
        }}
        activeOpacity={0.8}
      >
        <Image
          source={{
            uri: thumbUrl,
            headers: { Authorization: `Bearer ${token}` },
          }}
          placeholder={item.thumbhash ? { thumbhash: item.thumbhash } : undefined}
          style={styles.image}
          contentFit="cover"
          transition={150}
        />

        {/* Video Duration Badge */}
        {item.media_type === 'VIDEO' && (
          <View style={styles.videoBadge}>
            <Text style={styles.videoBadgeText}>
              ▶ {Math.round(item.duration_seconds)}s
            </Text>
          </View>
        )}

        {/* Days Remaining Pill */}
        <View style={styles.daysBadge}>
          <Text style={styles.daysBadgeText}>
            {item.days_remaining > 0 ? `${item.days_remaining}d left` : 'Expired'}
          </Text>
        </View>

        {/* Selection Indicator */}
        {isSelectionMode && (
          <View style={[styles.checkCircle, isSelected && styles.checkCircleSelected]}>
            {isSelected && <Text style={styles.checkMark}>✓</Text>}
          </View>
        )}
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backButton} onPress={onBack}>
          <Text style={styles.backButtonText}>‹ Back</Text>
        </TouchableOpacity>
        <View style={styles.headerTitleContainer}>
          <Text style={styles.headerTitle}>Recently Deleted</Text>
          <Text style={styles.headerSubtitle}>
            {items.length} {items.length === 1 ? 'item' : 'items'} on SSD
          </Text>
        </View>
        {items.length > 0 ? (
          <TouchableOpacity
            style={styles.selectHeaderButton}
            onPress={() => {
              if (isSelectionMode) {
                handleCancelSelection();
              } else {
                setIsSelectionMode(true);
              }
            }}
          >
            <Text style={styles.selectHeaderText}>
              {isSelectionMode ? 'Cancel' : 'Select'}
            </Text>
          </TouchableOpacity>
        ) : (
          <View style={{ width: 60 }} />
        )}
      </View>

      {/* Info Banner */}
      <View style={styles.infoBanner}>
        <Text style={styles.infoBannerText}>
          Items show the days remaining before permanent deletion from your SSD (up to 30 days).
        </Text>
      </View>

      {/* Content Area */}
      {isLoading ? (
        <View style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#339af0" />
          <Text style={styles.loadingText}>Loading trash...</Text>
        </View>
      ) : items.length === 0 ? (
        <View style={styles.emptyContainer}>
          <Text style={styles.emptyIcon}>🗑️</Text>
          <Text style={styles.emptyTitle}>Recently Deleted is Empty</Text>
          <Text style={styles.emptySubtitle}>
            Photos and videos deleted from your vault will stay here for 30 days before being permanently removed from SSD.
          </Text>
        </View>
      ) : (
        <FlashList
          key={`trash_${numColumns}`}
          data={items}
          renderItem={renderItem}
          keyExtractor={(item) => item.id}
          numColumns={numColumns}
          contentContainerStyle={styles.listContent}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
              tintColor="#339af0"
            />
          }
        />
      )}

      {/* Multi-Select Bottom Action Toolbar */}
      {isSelectionMode && selectedIds.size > 0 && (
        <View style={styles.bottomBar}>
          <TouchableOpacity
            style={styles.bottomBarButton}
            onPress={handleSelectAll}
          >
            <Text style={styles.bottomBarSelectAllText}>
              {selectedIds.size === items.length ? 'Deselect All' : 'Select All'}
            </Text>
          </TouchableOpacity>

          <View style={styles.bottomBarActions}>
            {/* Delete Forever Button */}
            <TouchableOpacity
              style={[styles.actionBtn, styles.deleteForeverBtn]}
              onPress={handleDeleteForeverSelected}
              disabled={isProcessing}
            >
              {isProcessing ? (
                <ActivityIndicator size="small" color="#ff6b6b" />
              ) : (
                <Text style={styles.deleteForeverText}>
                  Delete Forever ({selectedIds.size})
                </Text>
              )}
            </TouchableOpacity>

            {/* Restore Button */}
            <TouchableOpacity
              style={[styles.actionBtn, styles.restoreBtn]}
              onPress={handleRestoreSelected}
              disabled={isProcessing}
            >
              {isProcessing ? (
                <ActivityIndicator size="small" color="#ffffff" />
              ) : (
                <Text style={styles.restoreText}>
                  Restore ({selectedIds.size})
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0a0e14',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'android' ? 12 : 8,
    paddingBottom: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#1a2230',
  },
  backButton: {
    paddingVertical: 6,
    paddingRight: 12,
  },
  backButtonText: {
    color: '#339af0',
    fontSize: 17,
    fontWeight: '600',
  },
  headerTitleContainer: {
    alignItems: 'center',
  },
  headerTitle: {
    color: '#f8f9fa',
    fontSize: 17,
    fontWeight: '700',
  },
  headerSubtitle: {
    color: '#868e96',
    fontSize: 12,
    marginTop: 2,
  },
  selectHeaderButton: {
    paddingVertical: 6,
    paddingLeft: 12,
  },
  selectHeaderText: {
    color: '#339af0',
    fontSize: 17,
    fontWeight: '600',
  },
  infoBanner: {
    backgroundColor: '#121822',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#1a2230',
  },
  infoBannerText: {
    color: '#868e96',
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 18,
  },
  centerContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingText: {
    color: '#868e96',
    marginTop: 12,
    fontSize: 14,
  },
  emptyContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 36,
  },
  emptyIcon: {
    fontSize: 56,
    marginBottom: 16,
  },
  emptyTitle: {
    color: '#f8f9fa',
    fontSize: 20,
    fontWeight: '700',
    marginBottom: 8,
    textAlign: 'center',
  },
  emptySubtitle: {
    color: '#868e96',
    fontSize: 14,
    textAlign: 'center',
    lineHeight: 20,
  },
  listContent: {
    paddingBottom: 80,
  },
  tile: {
    backgroundColor: '#161d27',
    position: 'relative',
  },
  tileSelected: {
    opacity: 0.8,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  videoBadge: {
    position: 'absolute',
    top: 6,
    left: 6,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  videoBadgeText: {
    color: '#ffffff',
    fontSize: 11,
    fontWeight: '600',
  },
  daysBadge: {
    position: 'absolute',
    bottom: 6,
    right: 6,
    backgroundColor: 'rgba(0, 0, 0, 0.75)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  daysBadgeText: {
    color: '#ff8787',
    fontSize: 11,
    fontWeight: '700',
  },
  checkCircle: {
    position: 'absolute',
    top: 6,
    right: 6,
    width: 24,
    height: 24,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: '#ffffff',
    backgroundColor: 'rgba(0,0,0,0.3)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  checkCircleSelected: {
    backgroundColor: '#339af0',
    borderColor: '#ffffff',
  },
  checkMark: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: 'bold',
  },
  bottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    backgroundColor: '#161d27',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: '#2b3544',
  },
  bottomBarButton: {
    paddingVertical: 8,
    paddingHorizontal: 8,
  },
  bottomBarSelectAllText: {
    color: '#339af0',
    fontSize: 14,
    fontWeight: '600',
  },
  bottomBarActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  actionBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  deleteForeverBtn: {
    backgroundColor: 'rgba(255, 107, 107, 0.15)',
    borderWidth: 1,
    borderColor: '#ff6b6b',
  },
  deleteForeverText: {
    color: '#ff6b6b',
    fontSize: 13,
    fontWeight: '700',
  },
  restoreBtn: {
    backgroundColor: '#2b8a3e',
  },
  restoreText: {
    color: '#ffffff',
    fontSize: 13,
    fontWeight: '700',
  },
});
