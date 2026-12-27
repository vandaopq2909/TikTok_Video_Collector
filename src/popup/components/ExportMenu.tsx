import {
  ChevronDown,
  Download,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { generateExportFile, triggerBrowserDownload } from '../../shared/export';
import type { CollectedVideo, ExportFormat } from '../../shared/types';

interface ExportMenuProps {
  username: string | null;
  profileUrl?: string | null;
  allVideos: CollectedVideo[];
  filteredVideos: CollectedVideo[];
  isFiltered: boolean;
  onExportSuccess: (message: string) => void;
  onExportError: (message: string) => void;
}

const EXPORT_ITEMS: ReadonlyArray<{
  format: ExportFormat;
  label: string;
  description: string;
  Icon: typeof FileJson;
}> = [
  {
    format: 'json',
    label: 'Export JSON',
    description: 'Full metadata & video array',
    Icon: FileJson,
  },
  {
    format: 'csv',
    label: 'Export CSV',
    description: 'Spreadsheet-ready UTF-8 BOM',
    Icon: FileSpreadsheet,
  },
  {
    format: 'txt',
    label: 'Export TXT',
    description: 'Video IDs only (one per line)',
    Icon: FileText,
  },
  {
    format: 'html',
    label: 'HTML Gallery',
    description: 'Standalone interactive gallery',
    Icon: FileCode2,
  },
];

export function ExportMenu({
  username,
  profileUrl,
  allVideos,
  filteredVideos,
  isFiltered,
  onExportSuccess,
  onExportError,
}: ExportMenuProps) {
  const [open, setOpen] = useState(false);
  const [scope, setScope] = useState<'all' | 'filtered'>('all');
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const effectiveScope = isFiltered ? scope : 'all';
  const videosToExport = effectiveScope === 'filtered' ? filteredVideos : allVideos;
  const disabled = !username || allVideos.length === 0;

  const handleExport = (format: ExportFormat) => {
    if (!username) {
      onExportError('No profile selected to export.');
      return;
    }

    if (videosToExport.length === 0) {
      onExportError('No videos available to export for this selection.');
      return;
    }

    try {
      const file = generateExportFile(format, {
        username,
        profileUrl: profileUrl ?? undefined,
        videos: videosToExport,
      });

      const ok = triggerBrowserDownload(file);
      if (ok) {
        onExportSuccess(`Exported ${videosToExport.length.toLocaleString()} videos (${format.toUpperCase()})`);
      } else {
        onExportError('Browser download could not be triggered.');
      }
      setOpen(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Export failed unexpectedly.';
      onExportError(message);
    }
  };

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex h-8 items-center gap-1 rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface)] px-2.5 text-xs font-semibold text-[var(--tvc-text)] transition hover:border-[var(--tvc-accent-cyan)] hover:text-[var(--tvc-accent-cyan)] disabled:opacity-45 disabled:hover:border-[var(--tvc-border)] disabled:hover:text-[var(--tvc-text)] cursor-pointer disabled:cursor-not-allowed"
      >
        <Download className="h-3.5 w-3.5" aria-hidden="true" />
        Export
        <ChevronDown className="h-3 w-3 opacity-70" aria-hidden="true" />
      </button>

      {open && (
        <div
          role="menu"
          aria-label="Export format options"
          className="absolute right-0 top-[calc(100%+6px)] z-30 w-56 rounded-xl border border-[var(--tvc-border)] bg-[var(--tvc-surface)] p-1.5 shadow-xl"
        >
          {isFiltered && (
            <div className="mb-1.5 flex rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface-muted)] p-0.5">
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`flex-1 rounded-md py-1 text-[10px] font-semibold transition cursor-pointer ${
                  effectiveScope === 'all'
                    ? 'bg-[var(--tvc-surface)] text-[var(--tvc-text)] shadow-xs'
                    : 'text-[var(--tvc-text-muted)]'
                }`}
              >
                All ({allVideos.length.toLocaleString()})
              </button>
              <button
                type="button"
                onClick={() => setScope('filtered')}
                className={`flex-1 rounded-md py-1 text-[10px] font-semibold transition cursor-pointer ${
                  effectiveScope === 'filtered'
                    ? 'bg-[var(--tvc-surface)] text-[var(--tvc-text)] shadow-xs'
                    : 'text-[var(--tvc-text-muted)]'
                }`}
              >
                Filtered ({filteredVideos.length.toLocaleString()})
              </button>
            </div>
          )}

          {EXPORT_ITEMS.map(({ format, label, description, Icon }) => (
            <button
              key={format}
              type="button"
              role="menuitem"
              disabled={videosToExport.length === 0}
              onClick={() => handleExport(format)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition hover:bg-[var(--tvc-surface-muted)] disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
            >
              <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--tvc-surface-muted)] text-[var(--tvc-accent-cyan)]">
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-[var(--tvc-text)]">{label}</p>
                <p className="truncate text-[10px] text-[var(--tvc-text-muted)]">{description}</p>
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
