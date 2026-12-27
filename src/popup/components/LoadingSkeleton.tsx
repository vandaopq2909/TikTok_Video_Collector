export function LoadingSkeleton() {
  return (
    <div
      className="flex flex-1 flex-col gap-2.5 px-3 py-2.5"
      aria-busy="true"
      aria-label="Loading collector data"
    >
      {/* Profile skeleton */}
      <div className="rounded-xl border border-[var(--tvc-border)] bg-[var(--tvc-surface)] p-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="h-7 flex-1 animate-pulse rounded-lg bg-[var(--tvc-surface-muted)]" />
          <div className="h-5 w-16 animate-pulse rounded-full bg-[var(--tvc-surface-muted)]" />
        </div>
        <div className="mt-2 flex items-center justify-between">
          <div className="h-3 w-28 animate-pulse rounded bg-[var(--tvc-surface-muted)]" />
          <div className="h-3 w-20 animate-pulse rounded bg-[var(--tvc-surface-muted)]" />
        </div>
      </div>

      {/* Stats skeleton */}
      <div className="grid grid-cols-4 gap-1.5">
        {[0, 1, 2, 3].map((idx) => (
          <div
            key={idx}
            className="rounded-xl border border-[var(--tvc-border)] bg-[var(--tvc-surface)] px-2 py-2"
          >
            <div className="h-2.5 w-10 animate-pulse rounded bg-[var(--tvc-surface-muted)]" />
            <div className="mt-1.5 h-4 w-8 animate-pulse rounded bg-[var(--tvc-surface-muted)]" />
          </div>
        ))}
      </div>

      {/* Controls skeleton */}
      <div className="flex items-center gap-1.5">
        <div className="h-8 flex-1 animate-pulse rounded-lg bg-[var(--tvc-surface-muted)]" />
        <div className="h-8 w-20 animate-pulse rounded-lg bg-[var(--tvc-surface-muted)]" />
        <div className="h-8 w-8 animate-pulse rounded-lg bg-[var(--tvc-surface-muted)]" />
      </div>

      {/* Search bar skeleton */}
      <div className="h-8 w-full animate-pulse rounded-lg bg-[var(--tvc-surface-muted)]" />

      {/* Video card skeletons */}
      <div className="flex flex-col gap-2">
        {[0, 1, 2].map((idx) => (
          <div
            key={idx}
            className="flex h-[84px] items-center gap-2.5 rounded-xl border border-[var(--tvc-border)] bg-[var(--tvc-surface)] p-2"
          >
            <div className="h-[68px] w-[52px] shrink-0 animate-pulse rounded-lg bg-[var(--tvc-surface-muted)]" />
            <div className="flex flex-1 flex-col gap-1.5">
              <div className="h-3 w-28 animate-pulse rounded bg-[var(--tvc-surface-muted)]" />
              <div className="h-2.5 w-full animate-pulse rounded bg-[var(--tvc-surface-muted)]" />
              <div className="h-2.5 w-2/3 animate-pulse rounded bg-[var(--tvc-surface-muted)]" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
