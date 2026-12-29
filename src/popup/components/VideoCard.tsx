import { Check, Copy, ExternalLink, ImageOff, Link2, SquarePlus } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import type { CollectedVideo } from '../../shared/types';
import { formatRelativeTime, formatTimestamp, isValidHttpUrl } from '../../shared/utils';
import { copyToClipboard, openExternalUrl } from '../utils/openUrl';

interface VideoCardProps {
  video: CollectedVideo;
  onCopyFeedback: (label: string, ok: boolean) => void;
}

function VideoCardComponent({ video, onCopyFeedback }: VideoCardProps) {
  const [imgError, setImgError] = useState(false);
  const [actionFlash, setActionFlash] = useState<'id' | 'url' | 'bg' | null>(null);
  const resetTimerRef = useRef<number | null>(null);

  // Reset image error state if thumbnail URL is later upgraded by realtime VIDEO_UPDATED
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

  const isMissingThumb = !validThumbUrl;

  const triggerFlash = (field: 'id' | 'url' | 'bg') => {
    setActionFlash(field);
    if (resetTimerRef.current !== null) {
      window.clearTimeout(resetTimerRef.current);
    }
    resetTimerRef.current = window.setTimeout(() => {
      setActionFlash(null);
      resetTimerRef.current = null;
    }, 1500);
  };

  const handleOpenVideo = () => {
    if (validVideoUrl) {
      void openExternalUrl(validVideoUrl, { active: true });
    }
  };

  const handleOpenBackground = async () => {
    if (!validVideoUrl) {
      onCopyFeedback('Invalid video URL', false);
      return;
    }
    const ok = await openExternalUrl(validVideoUrl, { active: false });
    if (ok) triggerFlash('bg');
    onCopyFeedback(ok ? 'Opened in background tab' : 'Failed to open tab', ok);
  };

  const handleCopyId = async () => {
    const ok = await copyToClipboard(video.videoId);
    if (ok) triggerFlash('id');
    onCopyFeedback(ok ? 'Video ID copied' : 'Failed to copy ID', ok);
  };

  const handleCopyUrl = async () => {
    if (!validVideoUrl) {
      onCopyFeedback('Invalid video URL', false);
      return;
    }
    const ok = await copyToClipboard(validVideoUrl);
    if (ok) triggerFlash('url');
    onCopyFeedback(ok ? 'Video URL copied' : 'Failed to copy URL', ok);
  };

  return (
    <article className="group flex h-[84px] items-center gap-2.5 rounded-xl border border-[var(--tvc-border)] bg-[var(--tvc-surface)] p-1.5 transition hover:border-[var(--tvc-accent-cyan)]/60">
      {/* Thumbnail button */}
      <button
        type="button"
        onClick={handleOpenVideo}
        disabled={!validVideoUrl}
        title={validVideoUrl ? 'Open video in new tab' : 'Video URL unavailable'}
        aria-label={`Open video ${video.videoId} in new tab`}
        className="relative h-[70px] w-[52px] shrink-0 overflow-hidden rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface-muted)] cursor-pointer disabled:cursor-default"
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
          <div className="flex h-full w-full flex-col items-center justify-center gap-0.5 text-[var(--tvc-text-muted)]">
            <ImageOff className="h-4 w-4 opacity-70" aria-hidden="true" />
            <span className="text-[8px] font-medium uppercase tracking-wide opacity-75">
              No img
            </span>
          </div>
        )}
      </button>

      {/* Main metadata */}
      <div className="flex h-full min-w-0 flex-1 flex-col justify-between py-0.5">
        <div>
          <div className="flex items-center justify-between gap-1.5">
            <button
              type="button"
              onClick={handleOpenVideo}
              disabled={!validVideoUrl}
              title={`Open ${validVideoUrl ?? video.videoId}`}
              className="truncate font-mono text-[11px] font-semibold text-[var(--tvc-text)] transition hover:text-[var(--tvc-accent-cyan)] cursor-pointer disabled:cursor-default"
            >
              {video.videoId}
            </button>

            <span
              className="shrink-0 text-[10px] text-[var(--tvc-text-muted)] tabular-nums"
              title={`Collected ${formatTimestamp(video.collectedAt)}`}
            >
              {formatRelativeTime(video.collectedAt)}
            </span>
          </div>

          <p
            className={`mt-0.5 line-clamp-2 text-[11px] leading-[1.3] ${
              video.caption ? 'text-[var(--tvc-text-muted)]' : 'italic text-[var(--tvc-text-muted)]/70'
            }`}
          >
            {video.caption || 'No caption'}
          </p>
        </div>

        {/* Footer row: username + status + quick actions */}
        <div className="flex items-center justify-between gap-1">
          <div className="flex min-w-0 items-center gap-1.5">
            <span className="truncate text-[10px] font-medium text-[var(--tvc-text-muted)]">
              @{video.username}
            </span>
            {isMissingThumb && (
              <span className="shrink-0 rounded bg-amber-500/12 px-1 py-[1px] text-[9px] font-semibold text-amber-700 dark:text-amber-300">
                No thumb
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => {
                void handleCopyId();
              }}
              title="Copy Video ID"
              aria-label={`Copy video ID ${video.videoId}`}
              className={`flex h-6 w-6 items-center justify-center rounded-md transition cursor-pointer ${
                actionFlash === 'id'
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'text-[var(--tvc-text-muted)] hover:bg-[var(--tvc-surface-muted)] hover:text-[var(--tvc-text)]'
              }`}
            >
              {actionFlash === 'id' ? (
                <Check className="h-3 w-3" aria-hidden="true" />
              ) : (
                <Copy className="h-3 w-3" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                void handleCopyUrl();
              }}
              title="Copy Video URL"
              aria-label={`Copy video URL for ${video.videoId}`}
              className={`flex h-6 w-6 items-center justify-center rounded-md transition cursor-pointer ${
                actionFlash === 'url'
                  ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                  : 'text-[var(--tvc-text-muted)] hover:bg-[var(--tvc-surface-muted)] hover:text-[var(--tvc-text)]'
              }`}
            >
              {actionFlash === 'url' ? (
                <Check className="h-3 w-3" aria-hidden="true" />
              ) : (
                <Link2 className="h-3 w-3" aria-hidden="true" />
              )}
            </button>

            {validVideoUrl && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    void handleOpenBackground();
                  }}
                  title="Open in background tab (stay here)"
                  aria-label={`Open video ${video.videoId} in background tab`}
                  className={`flex h-6 w-6 items-center justify-center rounded-md transition cursor-pointer ${
                    actionFlash === 'bg'
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'text-[var(--tvc-text-muted)] hover:bg-[var(--tvc-surface-muted)] hover:text-[var(--tvc-accent-cyan)]'
                  }`}
                >
                  {actionFlash === 'bg' ? (
                    <Check className="h-3 w-3" aria-hidden="true" />
                  ) : (
                    <SquarePlus className="h-3 w-3" aria-hidden="true" />
                  )}
                </button>

                <a
                  href={validVideoUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(event) => {
                    event.preventDefault();
                    void openExternalUrl(validVideoUrl, { active: true });
                  }}
                  title="Open in new tab"
                  aria-label={`Open video ${video.videoId} on TikTok`}
                  className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--tvc-text-muted)] transition hover:bg-[var(--tvc-surface-muted)] hover:text-[var(--tvc-accent-cyan)]"
                >
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </a>
              </>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

export const VideoCard = memo(VideoCardComponent);
