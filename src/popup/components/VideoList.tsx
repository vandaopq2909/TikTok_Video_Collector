import { ArrowUp } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CollectedVideo } from '../../shared/types';
import type { VideoViewMode } from '../types';
import { VideoCard } from './VideoCard';
import { VideoThumbTile } from './VideoThumbTile';

// Single-column list virtualization constants
const LIST_ITEM_HEIGHT_PX = 84;
const LIST_ITEM_GAP_PX = 8;
const LIST_ROW_STRIDE_PX = LIST_ITEM_HEIGHT_PX + LIST_ITEM_GAP_PX; // 92px per row
const LIST_OVERSCAN_ROWS = 6;

// 3-column portrait thumbnail grid virtualization constants
const GRID_COLUMNS = 3;
const GRID_TILE_HEIGHT_PX = 166; // ~3:4 portrait inside ~392px inner width
const GRID_GAP_PX = 6;
const GRID_ROW_STRIDE_PX = GRID_TILE_HEIGHT_PX + GRID_GAP_PX; // 172px per row
const GRID_OVERSCAN_ROWS = 3;

const DEFAULT_VIEWPORT_HEIGHT = 276;

interface VideoListProps {
  videos: CollectedVideo[];
  viewMode: VideoViewMode;
  onCopyFeedback: (label: string, ok: boolean) => void;
}

/**
 * Fixed-height windowed virtual scroll container supporting both the
 * single-column VideoCard list (`all`) and the 3-column portrait thumbnail
 * grid (`thumb_grid`) for 5,000+ videos at 60fps.
 */
export function VideoList({ videos, viewMode, onCopyFeedback }: VideoListProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(DEFAULT_VIEWPORT_HEIGHT);

  const isGrid = viewMode === 'thumb_grid';
  const rowHeight = isGrid ? GRID_TILE_HEIGHT_PX : LIST_ITEM_HEIGHT_PX;
  const rowGap = isGrid ? GRID_GAP_PX : LIST_ITEM_GAP_PX;
  const rowStride = isGrid ? GRID_ROW_STRIDE_PX : LIST_ROW_STRIDE_PX;
  const overscanRows = isGrid ? GRID_OVERSCAN_ROWS : LIST_OVERSCAN_ROWS;
  const totalRows = isGrid ? Math.ceil(videos.length / GRID_COLUMNS) : videos.length;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const measure = () => {
      const nextHeight = el.clientHeight;
      if (nextHeight > 0) {
        setViewportHeight(nextHeight);
      }
    };

    measure();

    if (typeof ResizeObserver !== 'undefined') {
      const observer = new ResizeObserver(() => measure());
      observer.observe(el);
      return () => {
        observer.disconnect();
      };
    }

    window.addEventListener('resize', measure);
    return () => {
      window.removeEventListener('resize', measure);
    };
  }, []);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  // Reset scroll offset cleanly when switching between list and grid modes
  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = 0;
    }
    setScrollTop(0);
  }, [viewMode]);

  // Clamp scroll offset safely if filtered list shrinks
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScrollTop = Math.max(0, totalRows * rowStride - viewportHeight);
    if (el.scrollTop > maxScrollTop) {
      el.scrollTop = maxScrollTop;
      setScrollTop(maxScrollTop);
    }
  }, [totalRows, rowStride, viewportHeight]);

  const handleScroll = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = null;
      if (scrollRef.current) {
        setScrollTop(scrollRef.current.scrollTop);
      }
    });
  }, []);

  const scrollToTop = useCallback(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const { totalHeight, startRow, endRow } = useMemo(() => {
    const height = Math.max(0, totalRows * rowStride - rowGap);
    if (totalRows === 0) {
      return { totalHeight: 0, startRow: 0, endRow: 0 };
    }

    const rawStart = Math.floor(scrollTop / rowStride);
    const start = Math.max(0, rawStart - overscanRows);
    const visibleRowCount = Math.ceil(viewportHeight / rowStride);
    const end = Math.min(totalRows, rawStart + visibleRowCount + overscanRows);

    return { totalHeight: height, startRow: start, endRow: end };
  }, [totalRows, rowStride, rowGap, overscanRows, scrollTop, viewportHeight]);

  const renderedRows = useMemo(() => {
    if (totalRows === 0) return [];
    const rows: Array<{ rowIndex: number; items: CollectedVideo[] }> = [];

    if (isGrid) {
      for (let r = startRow; r < endRow; r += 1) {
        const startIdx = r * GRID_COLUMNS;
        rows.push({
          rowIndex: r,
          items: videos.slice(startIdx, startIdx + GRID_COLUMNS),
        });
      }
    } else {
      for (let r = startRow; r < endRow; r += 1) {
        rows.push({
          rowIndex: r,
          items: [videos[r]],
        });
      }
    }

    return rows;
  }, [isGrid, totalRows, startRow, endRow, videos]);

  const showBackToTop = scrollTop > 460;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        role="list"
        aria-label={
          isGrid
            ? `Collected video thumbnails grid (${videos.length} items)`
            : `Collected videos list (${videos.length} items)`
        }
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden pr-0.5"
      >
        <div
          className="relative w-full"
          style={{ height: `${totalHeight}px` }}
        >
          {renderedRows.map(({ rowIndex, items }) =>
            isGrid ? (
              <div
                key={`grid-row-${rowIndex}`}
                className="absolute inset-x-0 top-0 grid grid-cols-3 gap-[6px]"
                style={{
                  height: `${rowHeight}px`,
                  transform: `translateY(${rowIndex * rowStride}px)`,
                }}
              >
                {items.map((video) => (
                  <div key={video.videoId} role="listitem" className="h-full min-w-0">
                    <VideoThumbTile video={video} onCopyFeedback={onCopyFeedback} />
                  </div>
                ))}
              </div>
            ) : (
              <div
                key={items[0].videoId}
                role="listitem"
                className="absolute inset-x-0 top-0"
                style={{
                  height: `${rowHeight}px`,
                  transform: `translateY(${rowIndex * rowStride}px)`,
                }}
              >
                <VideoCard video={items[0]} onCopyFeedback={onCopyFeedback} />
              </div>
            )
          )}
        </div>
      </div>

      {showBackToTop && (
        <button
          type="button"
          onClick={scrollToTop}
          aria-label="Scroll back to top"
          className="absolute bottom-2 right-2 inline-flex h-7 items-center gap-1 rounded-full border border-[var(--tvc-border)] bg-[var(--tvc-surface)]/95 px-2.5 text-[10px] font-semibold text-[var(--tvc-text)] shadow-md backdrop-blur-sm transition hover:border-[var(--tvc-accent-cyan)] hover:text-[var(--tvc-accent-cyan)] cursor-pointer"
        >
          <ArrowUp className="h-3 w-3" aria-hidden="true" />
          Top
        </button>
      )}
    </div>
  );
}
