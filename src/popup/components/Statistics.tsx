import type { CollectorStats } from '../../shared/types';

interface StatisticsProps {
  stats: CollectorStats;
}

export function Statistics({ stats }: StatisticsProps) {
  const hasMissing = stats.missingThumbnail > 0;

  return (
    <section aria-label="Collection statistics" className="grid grid-cols-4 gap-1.5">
      <div className="rounded-xl border border-[var(--tvc-border)] bg-[var(--tvc-surface)] px-2 py-1.5">
        <p className="truncate text-[10px] font-medium text-[var(--tvc-text-muted)]">Total</p>
        <p className="mt-0.5 text-[15px] font-bold leading-tight tracking-tight text-[var(--tvc-text)] tabular-nums">
          {stats.totalCollected.toLocaleString()}
        </p>
      </div>

      <div className="rounded-xl border border-[var(--tvc-border)] bg-[var(--tvc-surface)] px-2 py-1.5">
        <p className="truncate text-[10px] font-medium text-[var(--tvc-text-muted)]">New</p>
        <p className="mt-0.5 text-[15px] font-bold leading-tight tracking-tight text-emerald-600 dark:text-emerald-400 tabular-nums">
          +{stats.newlyCollected.toLocaleString()}
        </p>
      </div>

      <div className="rounded-xl border border-[var(--tvc-border)] bg-[var(--tvc-surface)] px-2 py-1.5">
        <p className="truncate text-[10px] font-medium text-[var(--tvc-text-muted)]">Skipped</p>
        <p className="mt-0.5 text-[15px] font-bold leading-tight tracking-tight text-[var(--tvc-text-muted)] tabular-nums">
          {stats.duplicateSkipped.toLocaleString()}
        </p>
      </div>

      <div
        title={
          hasMissing
            ? `${stats.missingThumbnail.toLocaleString()} collected videos are missing thumbnails`
            : 'All collected videos have thumbnails'
        }
        className={`rounded-xl border px-2 py-1.5 ${
          hasMissing
            ? 'border-amber-500/30 bg-amber-500/6'
            : 'border-[var(--tvc-border)] bg-[var(--tvc-surface)]'
        }`}
      >
        <p className="truncate text-[10px] font-medium text-[var(--tvc-text-muted)]">No thumb</p>
        <p
          className={`mt-0.5 text-[15px] font-bold leading-tight tracking-tight tabular-nums ${
            hasMissing
              ? 'text-amber-600 dark:text-amber-400'
              : 'text-[var(--tvc-text-muted)]'
          }`}
        >
          {stats.missingThumbnail.toLocaleString()}
        </p>
      </div>
    </section>
  );
}
