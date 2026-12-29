import { Check, ImageOff, SquarePlus } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import type { CollectedVideo } from '../../shared/types';
import { isValidHttpUrl } from '../../shared/utils';
import { openExternalUrl } from '../utils/openUrl';

interface VideoThumbTileProps {
  video: CollectedVideo;
  onCopyFeedback: (label: string, ok: boolean) => void;
}

function VideoThumbTileComponent({ video, onCopyFeedback }: VideoThumbTileProps) {
  const [imgError, setImgError] = useState(false);
  const [bgOpened, setBgOpened] = useState(false);
  const resetTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setImgError(false);
  }, [video.thumbnailUrl]);

  useEffect(() => {
    return () => {
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
    };
  }, []);

  const validVideoUrl = isValidHttpUrl(video.videoUrl) ? video.videoUrl : null;
  const validThumbUrl =
    !imgError && video.thumbnailUrl && isValidHttpUrl(video.thumbnailUrl)
      ? video.thumbnailUrl
      : null;

  const handleOpenActive = () => {
    if (validVideoUrl) {
      void openExternalUrl(validVideoUrl, { active: true });
    }
  };

  const handleOpenBackground = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (!validVideoUrl) {
      onCopyFeedback('Invalid video URL', false);
      return;
    }
    const ok = await openExternalUrl(validVideoUrl, { active: false });
    if (ok) {
      setBgOpened(true);
      if (resetTimerRef.current !== null) {
        window.clearTimeout(resetTimerRef.current);
      }
      resetTimerRef.current = window.setTimeout(() => {
        setBgOpened(false);
        resetTimerRef.current = null;
      }, 1500);
    }
    onCopyFeedback(ok ? 'Opened in background tab' : 'Failed to open tab', ok);
  };

  const label = video.caption
    ? `Open video ${video.videoId}: ${video.caption}`
    : `Open video ${video.videoId}`;

  return (
    <div className="group relative h-full w-full overflow-hidden rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface-muted)] transition hover:border-[var(--tvc-accent-cyan)]">
      <button
        type="button"
        onClick={handleOpenActive}
        disabled={!validVideoUrl}
        title={label}
        aria-label={label}
        className="block h-full w-full cursor-pointer disabled:cursor-default focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--tvc-accent-cyan)]"
      >
        {validThumbUrl ? (
          <img
            src={validThumbUrl}
            alt={video.caption || `TikTok video ${video.videoId}`}
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            onError={() => setImgError(true)}
            className="h-full w-full object-cover transition duration-200 group-hover:scale-105"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-[var(--tvc-text-muted)]">
            <ImageOff className="h-5 w-5 opacity-65" aria-hidden="true" />
            <span className="text-[9px] font-medium uppercase tracking-wide opacity-75">
              No img
            </span>
          </div>
        )}

        {/* Compact video ID overlay on hover/focus */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/40 to-transparent px-1.5 pb-1 pt-4 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100">
          <p className="truncate font-mono text-[9px] font-medium text-white">
            {video.videoId}
          </p>
        </div>
      </button>

      {validVideoUrl && (
        <button
          type="button"
          onClick={(event) => {
            void handleOpenBackground(event);
          }}
          title="Open in background tab (stay here)"
          aria-label={`Open video ${video.videoId} in background tab`}
          className={`absolute right-1 top-1 flex h-6 w-6 items-center justify-center rounded-md border border-white/20 backdrop-blur-sm transition cursor-pointer ${
            bgOpened
              ? 'bg-emerald-600/90 text-white opacity-100'
              : 'bg-black/60 text-white opacity-0 hover:bg-black/80 group-hover:opacity-100 focus-visible:opacity-100'
          }`}
        >
          {bgOpened ? (
            <Check className="h-3 w-3" aria-hidden="true" />
          ) : (
            <SquarePlus className="h-3 w-3" aria-hidden="true" />
          )}
        </button>
      )}
    </div>
  );
}

export const VideoThumbTile = memo(VideoThumbTileComponent);
