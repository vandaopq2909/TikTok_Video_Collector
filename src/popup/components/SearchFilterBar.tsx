import { ArrowDownWideNarrow, ArrowUpNarrowWide, Search, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { SortOrder, ThumbnailFilter } from '../../shared/types';

interface SearchFilterBarProps {
  searchQuery: string;
  onSearchChange: (next: string) => void;
  thumbnailFilter: ThumbnailFilter;
  onThumbnailFilterChange: (next: ThumbnailFilter) => void;
  sortOrder: SortOrder;
  onSortOrderChange: (next: SortOrder) => void;
  totalCount: number;
  filteredCount: number;
}

const FILTER_OPTIONS: ReadonlyArray<{ value: ThumbnailFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'with_thumbnail', label: 'Has thumb' },
  { value: 'missing_thumbnail', label: 'Missing' },
];

export function SearchFilterBar({
  searchQuery,
  onSearchChange,
  thumbnailFilter,
  onThumbnailFilterChange,
  sortOrder,
  onSortOrderChange,
  totalCount,
  filteredCount,
}: SearchFilterBarProps) {
  const [inputValue, setInputValue] = useState(searchQuery);

  // Sync if parent resets filters externally
  useEffect(() => {
    setInputValue(searchQuery);
  }, [searchQuery]);

  // Debounce propagation to parent filtering logic for smooth typing on 5,000+ videos
  useEffect(() => {
    if (inputValue === searchQuery) return;
    const timer = window.setTimeout(() => {
      onSearchChange(inputValue);
    }, 150);
    return () => {
      window.clearTimeout(timer);
    };
  }, [inputValue, searchQuery, onSearchChange]);

  const isFiltered = searchQuery.trim().length > 0 || thumbnailFilter !== 'all';

  return (
    <section aria-label="Search and filter videos" className="flex flex-col gap-1.5">
      <div className="relative">
        <Search
          className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--tvc-text-muted)]"
          aria-hidden="true"
        />
        <input
          type="text"
          value={inputValue}
          onChange={(event) => setInputValue(event.target.value)}
          placeholder="Search video ID or caption…"
          aria-label="Search by video ID or caption"
          className="h-8 w-full rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface)] pl-8 pr-7 text-xs text-[var(--tvc-text)] placeholder:text-[var(--tvc-text-muted)] outline-none transition focus:border-[var(--tvc-accent-cyan)]"
        />
        {inputValue && (
          <button
            type="button"
            onClick={() => {
              setInputValue('');
              onSearchChange('');
            }}
            aria-label="Clear search"
            className="absolute right-1.5 top-1/2 flex h-5 w-5 -translate-y-1/2 items-center justify-center rounded-md text-[var(--tvc-text-muted)] transition hover:bg-[var(--tvc-surface-muted)] hover:text-[var(--tvc-text)] cursor-pointer"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="flex items-center justify-between gap-1.5">
        <div
          role="group"
          aria-label="Filter by thumbnail status"
          className="inline-flex rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface)] p-0.5"
        >
          {FILTER_OPTIONS.map((option) => {
            const active = thumbnailFilter === option.value;
            return (
              <button
                key={option.value}
                type="button"
                aria-pressed={active}
                onClick={() => onThumbnailFilterChange(option.value)}
                className={`rounded-md px-2 py-1 text-[10px] font-semibold transition cursor-pointer ${
                  active
                    ? 'bg-[var(--tvc-text)] text-[var(--tvc-surface)]'
                    : 'text-[var(--tvc-text-muted)] hover:text-[var(--tvc-text)]'
                }`}
              >
                {option.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1.5">
          {isFiltered && totalCount > 0 && (
            <span className="text-[10px] font-medium text-[var(--tvc-text-muted)] tabular-nums">
              {filteredCount.toLocaleString()}/{totalCount.toLocaleString()}
            </span>
          )}

          <button
            type="button"
            onClick={() => onSortOrderChange(sortOrder === 'newest' ? 'oldest' : 'newest')}
            title={sortOrder === 'newest' ? 'Sorted newest first' : 'Sorted oldest first'}
            aria-label={`Sort order: ${sortOrder}. Click to toggle.`}
            className="inline-flex h-7 items-center gap-1 rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface)] px-2 text-[10px] font-semibold text-[var(--tvc-text)] transition hover:border-[var(--tvc-accent-cyan)] hover:text-[var(--tvc-accent-cyan)] cursor-pointer"
          >
            {sortOrder === 'newest' ? (
              <>
                <ArrowDownWideNarrow className="h-3 w-3" aria-hidden="true" />
                Newest
              </>
            ) : (
              <>
                <ArrowUpNarrowWide className="h-3 w-3" aria-hidden="true" />
                Oldest
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  );
}
