import { Pause, Play, RefreshCw, Trash2 } from 'lucide-react';
import type { CollectedVideo } from '../../shared/types';
import { ExportMenu } from './ExportMenu';

interface CollectorControlsProps {
  canControlTab: boolean;
  isPaused: boolean;
  busy: boolean;
  selectedUsername: string | null;
  profileUrl: string | null;
  allVideos: CollectedVideo[];
  filteredVideos: CollectedVideo[];
  isFiltered: boolean;
  onPause: () => void;
  onResume: () => void;
  onRefresh: () => void;
  onRequestClearProfile: () => void;
  onExportSuccess: (message: string) => void;
  onExportError: (message: string) => void;
}

export function CollectorControls({
  canControlTab,
  isPaused,
  busy,
  selectedUsername,
  profileUrl,
  allVideos,
  filteredVideos,
  isFiltered,
  onPause,
  onResume,
  onRefresh,
  onRequestClearProfile,
  onExportSuccess,
  onExportError,
}: CollectorControlsProps) {
  return (
    <section aria-label="Collector actions" className="flex items-center gap-1.5">
      <button
        type="button"
        disabled={!canControlTab || busy}
        onClick={isPaused ? onResume : onPause}
        className={`inline-flex h-8 flex-1 items-center justify-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition cursor-pointer disabled:cursor-not-allowed disabled:opacity-45 ${
          isPaused
            ? 'bg-[var(--tvc-accent-rose)] text-white hover:opacity-90'
            : 'border border-amber-500/35 bg-amber-500/12 text-amber-700 hover:bg-amber-500/20 dark:text-amber-300'
        }`}
      >
        {isPaused ? (
          <>
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            Resume Collector
          </>
        ) : (
          <>
            <Pause className="h-3.5 w-3.5" aria-hidden="true" />
            Pause Collector
          </>
        )}
      </button>

      <ExportMenu
        username={selectedUsername}
        profileUrl={profileUrl}
        allVideos={allVideos}
        filteredVideos={filteredVideos}
        isFiltered={isFiltered}
        onExportSuccess={onExportSuccess}
        onExportError={onExportError}
      />

      <button
        type="button"
        disabled={busy}
        onClick={onRefresh}
        title="Refresh data"
        aria-label="Refresh collector data"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface)] text-[var(--tvc-text-muted)] transition hover:border-[var(--tvc-accent-cyan)] hover:text-[var(--tvc-accent-cyan)] disabled:opacity-45 cursor-pointer"
      >
        <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" />
      </button>

      <button
        type="button"
        disabled={!selectedUsername || allVideos.length === 0 || busy}
        onClick={onRequestClearProfile}
        title="Clear current profile videos"
        aria-label="Clear current profile"
        className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface)] text-[var(--tvc-text-muted)] transition hover:border-rose-500/45 hover:bg-rose-500/10 hover:text-rose-500 disabled:opacity-40 disabled:hover:border-[var(--tvc-border)] disabled:hover:bg-[var(--tvc-surface)] disabled:hover:text-[var(--tvc-text-muted)] cursor-pointer disabled:cursor-not-allowed"
      >
        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </section>
  );
}
