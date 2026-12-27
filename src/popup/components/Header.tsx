import { ArrowLeft, Moon, Settings, Sun } from 'lucide-react';
import type { ActiveView, BadgeState } from '../types';

interface HeaderProps {
  badgeState: BadgeState;
  activeView: ActiveView;
  isDark: boolean;
  errorLogCount: number;
  onToggleTheme: () => void;
  onToggleView: () => void;
}

const BADGE_CONFIG: Readonly<
  Record<BadgeState, { label: string; dotClass: string; pillClass: string; pulse?: boolean }>
> = {
  active: {
    label: 'Active',
    dotClass: 'bg-emerald-500',
    pillClass: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    pulse: true,
  },
  paused: {
    label: 'Paused',
    dotClass: 'bg-amber-500',
    pillClass: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  },
  idle: {
    label: 'Idle',
    dotClass: 'bg-sky-500',
    pillClass: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  },
  unsupported: {
    label: 'Not on profile',
    dotClass: 'bg-slate-400',
    pillClass: 'border-[var(--tvc-border)] bg-[var(--tvc-surface-muted)] text-[var(--tvc-text-muted)]',
  },
  error: {
    label: 'Error',
    dotClass: 'bg-rose-500',
    pillClass: 'border-rose-500/35 bg-rose-500/12 text-rose-700 dark:text-rose-300',
  },
};

function BrandLogo() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 32 32"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className="shrink-0"
      aria-hidden="true"
    >
      <rect width="32" height="32" rx="8" fill="#0F1320" />
      <path d="M12.1 9.6L22.1 15.6L12.1 21.6V9.6Z" fill="#25F4EE" />
      <path d="M13.9 10.6L23.9 16.6L13.9 22.6V10.6Z" fill="#FE2C55" />
      <path d="M13 10.1L23 16.1L13 22.1V10.1Z" fill="#FFFFFF" />
    </svg>
  );
}

export function Header({
  badgeState,
  activeView,
  isDark,
  errorLogCount,
  onToggleTheme,
  onToggleView,
}: HeaderProps) {
  const badge = BADGE_CONFIG[badgeState];

  return (
    <header className="sticky top-0 z-20 flex items-center justify-between gap-2 border-b border-[var(--tvc-border)] bg-[var(--tvc-surface)]/95 px-3 py-2.5 backdrop-blur-sm">
      <div className="flex min-w-0 items-center gap-2">
        {activeView === 'settings' ? (
          <button
            type="button"
            onClick={onToggleView}
            aria-label="Back to dashboard"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface-muted)] text-[var(--tvc-text)] transition hover:border-[var(--tvc-accent-cyan)] hover:text-[var(--tvc-accent-cyan)] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        ) : (
          <BrandLogo />
        )}
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <h1 className="truncate text-[13px] font-bold tracking-tight text-[var(--tvc-text)]">
              {activeView === 'settings' ? 'Settings & Logs' : 'TikTok Video Collector'}
            </h1>
          </div>
          {activeView === 'dashboard' && (
            <div className="mt-0.5 flex items-center">
              <span
                className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-[1px] text-[10px] font-semibold leading-tight ${badge.pillClass}`}
              >
                <span className="relative flex h-1.5 w-1.5">
                  {badge.pulse && (
                    <span
                      className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-75 ${badge.dotClass}`}
                    />
                  )}
                  <span className={`relative inline-flex h-1.5 w-1.5 rounded-full ${badge.dotClass}`} />
                </span>
                {badge.label}
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1">
        <button
          type="button"
          onClick={onToggleTheme}
          title={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
          aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
          className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface-muted)] text-[var(--tvc-text-muted)] transition hover:text-[var(--tvc-text)] cursor-pointer"
        >
          {isDark ? (
            <Sun className="h-3.5 w-3.5" aria-hidden="true" />
          ) : (
            <Moon className="h-3.5 w-3.5" aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          onClick={onToggleView}
          title={activeView === 'settings' ? 'Back to dashboard' : 'Settings & diagnostics'}
          aria-label={activeView === 'settings' ? 'Back to dashboard' : 'Settings & diagnostics'}
          aria-pressed={activeView === 'settings'}
          className={`relative flex h-7 w-7 items-center justify-center rounded-lg border transition cursor-pointer ${
            activeView === 'settings'
              ? 'border-[var(--tvc-accent-cyan)] bg-cyan-500/10 text-[var(--tvc-accent-cyan)]'
              : 'border-[var(--tvc-border)] bg-[var(--tvc-surface-muted)] text-[var(--tvc-text-muted)] hover:text-[var(--tvc-text)]'
          }`}
        >
          <Settings className="h-3.5 w-3.5" aria-hidden="true" />
          {errorLogCount > 0 && activeView !== 'settings' && (
            <span
              className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-rose-500 ring-2 ring-[var(--tvc-surface)]"
              aria-hidden="true"
            />
          )}
        </button>
      </div>
    </header>
  );
}
