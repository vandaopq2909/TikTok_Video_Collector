import { Compass, Film, Play, RotateCcw, SearchX } from 'lucide-react';

export type EmptyStateVariant = 'not-on-profile' | 'no-videos' | 'no-filter-matches';

interface EmptyStateProps {
  variant: EmptyStateVariant;
  username?: string | null;
  hasSavedProfiles?: boolean;
  isPaused?: boolean;
  onResume?: () => void;
  onResetFilters?: () => void;
}

export function EmptyState({
  variant,
  username,
  hasSavedProfiles = false,
  isPaused = false,
  onResume,
  onResetFilters,
}: EmptyStateProps) {
  if (variant === 'no-filter-matches') {
    return (
      <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--tvc-border)] bg-[var(--tvc-surface)] px-5 py-8 text-center">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[var(--tvc-surface-muted)] text-[var(--tvc-text-muted)]">
          <SearchX className="h-5 w-5" aria-hidden="true" />
        </div>
        <h3 className="mt-3 text-sm font-semibold text-[var(--tvc-text)]">
          No matching videos
        </h3>
        <p className="mt-1 max-w-[260px] text-xs leading-relaxed text-[var(--tvc-text-muted)]">
          No collected videos match your current search or thumbnail filter.
        </p>
        {onResetFilters && (
          <button
            type="button"
            onClick={onResetFilters}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface-muted)] px-3 py-1.5 text-xs font-medium text-[var(--tvc-text)] transition hover:border-[var(--tvc-accent-cyan)] hover:text-[var(--tvc-accent-cyan)] cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset filters
          </button>
        )}
      </div>
    );
  }

  if (variant === 'no-videos') {
    return (
      <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--tvc-border)] bg-[var(--tvc-surface)] px-5 py-8 text-center">
        <div className="flex h-10 w-10 items-center justify-center rounded-full bg-cyan-500/10 text-[var(--tvc-accent-cyan)]">
          <Film className="h-5 w-5" aria-hidden="true" />
        </div>
        <h3 className="mt-3 text-sm font-semibold text-[var(--tvc-text)]">
          No videos collected yet
        </h3>
        <p className="mt-1 max-w-[280px] text-xs leading-relaxed text-[var(--tvc-text-muted)]">
          {username ? (
            <>
              Scroll down on <span className="font-medium text-[var(--tvc-text)]">@{username}</span> to capture visible videos and thumbnails automatically.
            </>
          ) : (
            'Scroll down on the TikTok profile grid to capture visible videos automatically.'
          )}
        </p>
        {isPaused && onResume && (
          <button
            type="button"
            onClick={onResume}
            className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[var(--tvc-accent-rose)] px-3 py-1.5 text-xs font-semibold text-white transition hover:opacity-90 cursor-pointer"
          >
            <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
            Resume collector
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col items-center justify-center rounded-xl border border-dashed border-[var(--tvc-border)] bg-[var(--tvc-surface)] px-5 py-8 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-[var(--tvc-surface-muted)] text-[var(--tvc-accent-cyan)]">
        <Compass className="h-5 w-5" aria-hidden="true" />
      </div>
      <h3 className="mt-3 text-sm font-semibold text-[var(--tvc-text)]">
        Open a TikTok profile
      </h3>
      <p className="mt-1 max-w-[285px] text-xs leading-relaxed text-[var(--tvc-text-muted)]">
        Visit any profile page (<span className="font-mono text-[11px] text-[var(--tvc-text)]">tiktok.com/@username</span>) to start collecting video URLs and thumbnails as you browse.
      </p>
      {hasSavedProfiles && (
        <p className="mt-2 rounded-lg bg-[var(--tvc-surface-muted)] px-2.5 py-1 text-[11px] text-[var(--tvc-text-muted)]">
          Use the profile switcher above to browse saved history.
        </p>
      )}
    </div>
  );
}
