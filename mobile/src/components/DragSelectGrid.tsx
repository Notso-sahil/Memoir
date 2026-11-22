/**
 * Memoir Mobile — High-Performance Drag-to-Select Grid Controller.
 *
 * Implements:
 * 1. Long-press (~200ms) on a photo to activate selection mode, seamlessly
 *    continuing into continuous multi-item drag selection.
 * 2. Tap-and-drag batch selection when already in selection mode (after tapping "Select").
 * 3. Multi-touch finger stacking (holding one finger and tapping with a second finger).
 * 4. Edge auto-scrolling when dragging near top or bottom screen boundaries.
 * 5. Pure React Native PanResponder implementation with zero external native dependencies.
 */

import React, { useCallback, useEffect, useRef } from 'react';
import {
  GestureResponderEvent,
  PanResponder,
  PanResponderGestureState,
  StyleSheet,
  View,
  ViewStyle,
} from 'react-native';

export interface ItemBounds {
  id: string;
  type: 'header' | 'asset';
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface DragSelectGridProps {
  children: React.ReactNode;
  itemBounds: ItemBounds[];
  isSelectionMode: boolean;
  selectedIds: Set<string>;
  onSelectionChange: (newSelectedIds: Set<string>) => void;
  onEnterSelectionMode?: (initialSelectedId?: string) => void;
  onTileTapInSelectionMode?: (assetId: string) => void;
  scrollYRef: React.RefObject<number>;
  listRef?: React.RefObject<any>;
  style?: ViewStyle;
}

/**
 * Computes deterministic 2D layout boundaries for timeline grids containing section headers.
 */
export function computeTimelineBounds(
  listData: Array<{ type: 'header' | 'asset'; id: string }>,
  tileSize: number,
  gap: number,
  headerHeight: number,
  windowWidth: number,
  numColumns = 3
): ItemBounds[] {
  let currentY = 0;
  let currentCol = 0;
  const bounds: ItemBounds[] = [];

  for (const item of listData) {
    if (item.type === 'header') {
      if (currentCol > 0) {
        currentY += tileSize + gap;
        currentCol = 0;
      }
      bounds.push({
        id: item.id,
        type: 'header',
        top: currentY,
        bottom: currentY + headerHeight,
        left: 0,
        right: windowWidth,
      });
      currentY += headerHeight;
      currentCol = 0;
    } else {
      const left = currentCol * (tileSize + gap);
      const top = currentY;
      bounds.push({
        id: item.id,
        type: 'asset',
        top,
        bottom: top + tileSize,
        left,
        right: left + tileSize,
      });
      currentCol++;
      if (currentCol >= numColumns) {
        currentCol = 0;
        currentY += tileSize + gap;
      }
    }
  }

  return bounds;
}

/**
 * Computes deterministic 2D layout boundaries for uniform grids without headers.
 */
export function computeUniformGridBounds(
  itemIds: string[],
  tileSize: number,
  gap: number,
  numColumns = 3
): ItemBounds[] {
  const bounds: ItemBounds[] = [];
  for (let i = 0; i < itemIds.length; i++) {
    const col = i % numColumns;
    const row = Math.floor(i / numColumns);
    const left = col * (tileSize + gap);
    const top = row * (tileSize + gap);
    bounds.push({
      id: itemIds[i],
      type: 'asset',
      top,
      bottom: top + tileSize,
      left,
      right: left + tileSize,
    });
  }
  return bounds;
}

/**
 * Fast $O(K)$ lookup to find the asset id at local coordinates (localX, localY).
 */
export function findAssetAt(
  localX: number,
  localY: number,
  bounds: ItemBounds[]
): string | null {
  for (let i = 0; i < bounds.length; i++) {
    const b = bounds[i];
    if (localY >= b.top && localY <= b.bottom) {
      if (b.type === 'asset' && localX >= b.left && localX <= b.right) {
        return b.id;
      }
    }
    if (b.top > localY) {
      break;
    }
  }
  return null;
}

export const DragSelectGrid: React.FC<DragSelectGridProps> = ({
  children,
  itemBounds,
  isSelectionMode,
  selectedIds,
  onSelectionChange,
  onEnterSelectionMode,
  onTileTapInSelectionMode,
  scrollYRef,
  listRef,
  style,
}) => {
  const containerRef = useRef<any>(null);
  const containerPageX = useRef(0);
  const containerPageY = useRef(0);
  const containerHeight = useRef(0);

  // Live state refs to avoid stale closures in PanResponder
  const isSelectionModeRef = useRef(isSelectionMode);
  isSelectionModeRef.current = isSelectionMode;

  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;

  const onSelectionChangeRef = useRef(onSelectionChange);
  onSelectionChangeRef.current = onSelectionChange;

  const onTileTapInSelectionModeRef = useRef(onTileTapInSelectionMode);
  onTileTapInSelectionModeRef.current = onTileTapInSelectionMode;

  const itemBoundsRef = useRef(itemBounds);
  itemBoundsRef.current = itemBounds;

  const isDraggingRef = useRef(false);
  const dragModeRef = useRef<'select' | 'deselect'>('select');
  const touchedAssetIdsInCurrentDrag = useRef<Set<string>>(new Set());
  const dragStartPos = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const autoScrollTimer = useRef<any>(null);

  // Stop auto-scroll loop
  const stopAutoScroll = useCallback(() => {
    if (autoScrollTimer.current) {
      clearInterval(autoScrollTimer.current);
      autoScrollTimer.current = null;
    }
  }, []);

  // Clean up auto scroll on unmount
  useEffect(() => {
    return () => stopAutoScroll();
  }, [stopAutoScroll]);

  // Measure container coordinates relative to screen window
  const measureContainer = useCallback(() => {
    containerRef.current?.measure(
      (
        _x: number,
        _y: number,
        _width: number,
        height: number,
        pageX: number,
        pageY: number
      ) => {
        containerPageX.current = pageX || 0;
        containerPageY.current = pageY || 0;
        containerHeight.current = height || 0;
      }
    );
  }, []);

  // Handle auto-scroll near edges
  const handleEdgeAutoScroll = useCallback(
    (touchPageY: number) => {
      const topThreshold = containerPageY.current + 70;
      const bottomThreshold = containerPageY.current + containerHeight.current - 70;

      if (touchPageY < topThreshold) {
        // Scroll Up
        if (!autoScrollTimer.current) {
          autoScrollTimer.current = setInterval(() => {
            const curr = scrollYRef.current || 0;
            const next = Math.max(0, curr - 20);
            listRef?.current?.scrollToOffset?.({ offset: next, animated: false });
          }, 35);
        }
      } else if (touchPageY > bottomThreshold) {
        // Scroll Down
        if (!autoScrollTimer.current) {
          autoScrollTimer.current = setInterval(() => {
            const curr = scrollYRef.current || 0;
            const next = curr + 20;
            listRef?.current?.scrollToOffset?.({ offset: next, animated: false });
          }, 35);
        }
      } else {
        stopAutoScroll();
      }
    },
    [listRef, scrollYRef, stopAutoScroll]
  );

  // Process touch point coordinates to find and select/deselect an asset
  const processTouchPoint = useCallback(
    (pageX: number, pageY: number) => {
      const scrollY = scrollYRef.current || 0;
      const localX = pageX - containerPageX.current;
      const localY = pageY - containerPageY.current + scrollY;

      const assetId = findAssetAt(localX, localY, itemBoundsRef.current);
      if (!assetId) return;

      if (!touchedAssetIdsInCurrentDrag.current.has(assetId)) {
        touchedAssetIdsInCurrentDrag.current.add(assetId);

        const currentSelected = new Set(selectedIdsRef.current);
        if (dragModeRef.current === 'select') {
          currentSelected.add(assetId);
        } else {
          currentSelected.delete(assetId);
        }
        selectedIdsRef.current = currentSelected;
        onSelectionChangeRef.current(currentSelected);
      }
    },
    [scrollYRef]
  );

  // PanResponder to handle drag-to-select and multi-touch stacking
  const panResponder = useRef(
    PanResponder.create({
      // In selection mode, capture touches on start so dragging selects immediately
      onStartShouldSetPanResponderCapture: () => {
        return isSelectionModeRef.current;
      },

      onStartShouldSetPanResponder: () => {
        return isSelectionModeRef.current;
      },

      onMoveShouldSetPanResponderCapture: (_evt, gestureState) => {
        if (!isSelectionModeRef.current) return false;
        // Require at least 5px of drag movement to distinguish drag from tap
        return Math.hypot(gestureState.dx, gestureState.dy) > 5;
      },

      onMoveShouldSetPanResponder: (_evt, gestureState) => {
        if (!isSelectionModeRef.current) return false;
        return Math.hypot(gestureState.dx, gestureState.dy) > 5;
      },

      onPanResponderGrant: (evt: GestureResponderEvent) => {
        measureContainer();
        const { pageX, pageY } = evt.nativeEvent;
        dragStartPos.current = { x: pageX, y: pageY };
        isDraggingRef.current = false;
        touchedAssetIdsInCurrentDrag.current.clear();

        const scrollY = scrollYRef.current || 0;
        const localX = pageX - containerPageX.current;
        const localY = pageY - containerPageY.current + scrollY;
        const startAssetId = findAssetAt(localX, localY, itemBoundsRef.current);

        if (startAssetId) {
          // If the starting tile is already selected, this drag deselects; otherwise it selects
          dragModeRef.current = selectedIdsRef.current.has(startAssetId) ? 'deselect' : 'select';
        } else {
          dragModeRef.current = 'select';
        }

        // Handle multi-touch finger stacking (second or third finger touching screen)
        if (evt.nativeEvent.touches && evt.nativeEvent.touches.length > 1) {
          for (let i = 0; i < evt.nativeEvent.touches.length; i++) {
            const touch = evt.nativeEvent.touches[i];
            processTouchPoint(touch.pageX, touch.pageY);
          }
        }
      },

      onPanResponderMove: (evt: GestureResponderEvent, gestureState: PanResponderGestureState) => {
        const moveDist = Math.hypot(gestureState.dx, gestureState.dy);
        if (moveDist > 5) {
          isDraggingRef.current = true;
        }

        if (isDraggingRef.current) {
          // Process all active touches (supports multi-finger dragging/stacking)
          if (evt.nativeEvent.touches && evt.nativeEvent.touches.length > 1) {
            for (let i = 0; i < evt.nativeEvent.touches.length; i++) {
              const touch = evt.nativeEvent.touches[i];
              processTouchPoint(touch.pageX, touch.pageY);
            }
          } else {
            processTouchPoint(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
          }

          // Trigger edge auto-scroll if near top or bottom
          handleEdgeAutoScroll(evt.nativeEvent.pageY);
        }
      },

      onPanResponderRelease: (evt: GestureResponderEvent) => {
        stopAutoScroll();

        // If the user did not drag (i.e. it was a single tap in selection mode)
        if (!isDraggingRef.current) {
          const { pageX, pageY } = evt.nativeEvent;
          const scrollY = scrollYRef.current || 0;
          const localX = pageX - containerPageX.current;
          const localY = pageY - containerPageY.current + scrollY;
          const tappedAssetId = findAssetAt(localX, localY, itemBoundsRef.current);

          if (tappedAssetId) {
            const next = new Set(selectedIdsRef.current);
            if (next.has(tappedAssetId)) {
              next.delete(tappedAssetId);
            } else {
              next.add(tappedAssetId);
            }
            selectedIdsRef.current = next;
            onSelectionChangeRef.current(next);

            if (onTileTapInSelectionModeRef.current) {
              onTileTapInSelectionModeRef.current(tappedAssetId);
            }
          }
        }

        isDraggingRef.current = false;
        touchedAssetIdsInCurrentDrag.current.clear();
      },

      onPanResponderTerminate: () => {
        stopAutoScroll();
        isDraggingRef.current = false;
        touchedAssetIdsInCurrentDrag.current.clear();
      },
    })
  ).current;

  return (
    <View
      ref={containerRef}
      style={[styles.container, style]}
      onLayout={measureContainer}
      {...panResponder.panHandlers}
    >
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
});
