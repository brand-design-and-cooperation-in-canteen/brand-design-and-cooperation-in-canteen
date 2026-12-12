import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

export interface UseVirtualListOptions {
  itemCount: number;
  estimateSize: number;
  overscan?: number;
  /** Below this threshold, render all items directly without virtualization overhead */
  bypassThreshold?: number;
}

export interface VirtualRange {
  startIndex: number;
  endIndex: number;
  paddingTop: number;
  paddingBottom: number;
  totalHeight: number;
  isVirtualized: boolean;
}

export interface UseVirtualListResult {
  containerRef: RefObject<HTMLDivElement | null>;
  range: VirtualRange;
  onScroll: () => void;
}

/**
 * Zero-dependency virtual window hook backed by ResizeObserver.
 * Keeps DOM size O(viewport / estimateSize + 2 * overscan) for long KDS / dish / member lists.
 */
export function useVirtualList({
  itemCount,
  estimateSize,
  overscan = 4,
  bypassThreshold = 20,
}: UseVirtualListOptions): UseVirtualListResult {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(640);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const updateHeight = () => {
      const next = el.clientHeight;
      if (next > 0) setViewportHeight((prev) => (prev === next ? prev : next));
    };
    updateHeight();
    const ro = new ResizeObserver(updateHeight);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const onScroll = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      const el = containerRef.current;
      if (!el) return;
      const nextTop = el.scrollTop;
      setScrollTop((prev) => (Math.abs(prev - nextTop) >= 8 ? nextTop : prev));
    });
  }, []);

  const safeEstimate = Math.max(24, estimateSize);
  const totalHeight = itemCount * safeEstimate;

  if (itemCount <= bypassThreshold) {
    return {
      containerRef,
      onScroll,
      range: {
        startIndex: 0,
        endIndex: itemCount,
        paddingTop: 0,
        paddingBottom: 0,
        totalHeight,
        isVirtualized: false,
      },
    };
  }

  const startIndex = Math.max(0, Math.floor(scrollTop / safeEstimate) - overscan);
  const visibleCount = Math.ceil(viewportHeight / safeEstimate) + overscan * 2;
  const endIndex = Math.min(itemCount, startIndex + visibleCount);
  const paddingTop = startIndex * safeEstimate;
  const paddingBottom = Math.max(0, (itemCount - endIndex) * safeEstimate);

  return {
    containerRef,
    onScroll,
    range: {
      startIndex,
      endIndex,
      paddingTop,
      paddingBottom,
      totalHeight,
      isVirtualized: true,
    },
  };
}
