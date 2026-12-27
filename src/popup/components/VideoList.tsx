import { ArrowUp } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { CollectedVideo } from '../../shared/types';
import { VideoCard } from './VideoCard';

const ITEM_HEIGHT_PX = 84;
const ITEM_GAP_PX = 8;
const ROW_STRIDE_PX = ITEM_HEIGHT_PX + ITEM_GAP_PX; // 92px per row slot
const OVERSCAN_COUNT = 6;
const DEFAULT_VIEWPORT_HEIGHT = 276;

interface VideoListProps {
  videos: CollectedVideo[];
  onCopyFeedback: (label: string, ok: boolean) => void;
}

/**
 * Fixed-height windowed virtual scroll list capable of smoothly scrolling
 * 5,000+ videos with constant DOM node count.
 */
export function VideoList({ videos, onCopyFeedback }: VideoListProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(DEFAULT_VIEWPORT_HEIGHT);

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

  // Clamp scroll offset safely if filtered list shrinks
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScrollTop = Math.max(0, videos.length * ROW_STRIDE_PX - viewportHeight);
    if (el.scrollTop > maxScrollTop) {
      el.scrollTop = maxScrollTop;
      setScrollTop(maxScrollTop);
    }
  }, [videos.length, viewportHeight]);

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

  const { totalHeight, startIndex, visibleItems } = useMemo(() => {
    const total = videos.length;
    const height = Math.max(0, total * ROW_STRIDE_PX - ITEM_GAP_PX);
    if (total === 0) {
      return { totalHeight: 0, startIndex: 0, visibleItems: [] as CollectedVideo[] };
    }

    const rawStart = Math.floor(scrollTop / ROW_STRIDE_PX);
    const start = Math.max(0, rawStart - OVERSCAN_COUNT);
    const visibleCount = Math.ceil(viewportHeight / ROW_STRIDE_PX);
    const end = Math.min(total, rawStart + visibleCount + OVERSCAN_COUNT);

    return {
      totalHeight: height,
      startIndex: start,
      visibleItems: videos.slice(start, end),
    };
  }, [videos, scrollTop, viewportHeight]);

  const showBackToTop = scrollTop > 460;

  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        role="list"
        aria-label={`Collected videos list (${videos.length} items)`}
        className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden pr-0.5"
      >
        <div
          className="relative w-full"
          style={{ height: `${totalHeight}px` }}
        >
          {visibleItems.map((video, offset) => {
            const index = startIndex + offset;
            return (
              <div
                key={video.videoId}
                role="listitem"
                className="absolute inset-x-0 top-0"
                style={{
                  height: `${ITEM_HEIGHT_PX}px`,
                  transform: `translateY(${index * ROW_STRIDE_PX}px)`,
                }}
              >
                <VideoCard video={video} onCopyFeedback={onCopyFeedback} />
              </div>
            );
          })}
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
