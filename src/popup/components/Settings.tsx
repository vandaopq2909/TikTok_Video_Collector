import {
  Bell,
  Copy,
  Monitor,
  Moon,
  Sparkles,
  Sun,
  Trash2,
} from 'lucide-react';
import type {
  DiagnosticLogEntry,
  ExtensionSettings,
  ThemeMode,
} from '../../shared/types';
import { formatRelativeTime, formatTimestamp } from '../../shared/utils';
import { copyToClipboard } from '../utils/openUrl';

interface SettingsProps {
  settings: ExtensionSettings;
  diagnostics: DiagnosticLogEntry[];
  profileCount: number;
  totalVideosAllProfiles: number;
  busy: boolean;
  onUpdateSettings: (partial: Partial<ExtensionSettings>) => void;
  onClearDiagnostics: () => void;
  onRequestClearAllData: () => void;
  onNotify: (text: string, tone: 'success' | 'error' | 'info') => void;
}

const THEME_OPTIONS: ReadonlyArray<{
  value: ThemeMode;
  label: string;
  Icon: typeof Monitor;
}> = [
  { value: 'system', label: 'System', Icon: Monitor },
  { value: 'light', label: 'Light', Icon: Sun },
  { value: 'dark', label: 'Dark', Icon: Moon },
];

const LEVEL_STYLES: Readonly<Record<DiagnosticLogEntry['level'], string>> = {
  info: 'bg-sky-500/12 text-sky-700 dark:text-sky-300',
  warn: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  error: 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
};

interface ToggleRowProps {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  Icon: typeof Sparkles;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}

function ToggleRow({
  id,
  label,
  description,
  checked,
  Icon,
  onChange,
  disabled = false,
}: ToggleRowProps) {
  return (
    <div className="flex items-center justify-between gap-3 py-2">
      <div className="flex min-w-0 items-start gap-2.5">
        <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-[var(--tvc-surface-muted)] text-[var(--tvc-accent-cyan)]">
          <Icon className="h-3.5 w-3.5" aria-hidden="true" />
        </div>
        <div className="min-w-0">
          <label
            htmlFor={id}
            className="block text-xs font-semibold text-[var(--tvc-text)] cursor-pointer"
          >
            {label}
          </label>
          <p className="text-[11px] leading-snug text-[var(--tvc-text-muted)]">
            {description}
          </p>
        </div>
      </div>

      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition cursor-pointer disabled:opacity-50 ${
          checked
            ? 'bg-[var(--tvc-accent-cyan)]'
            : 'bg-slate-300 dark:bg-slate-700'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition ${
            checked ? 'translate-x-[18px]' : 'translate-x-[3px]'
          }`}
        />
      </button>
    </div>
  );
}

export function Settings({
  settings,
  diagnostics,
  profileCount,
  totalVideosAllProfiles,
  busy,
  onUpdateSettings,
  onClearDiagnostics,
  onRequestClearAllData,
  onNotify,
}: SettingsProps) {
  const sortedLogs = [...diagnostics].sort((a, b) => b.timestamp - a.timestamp);

  const handleCopyLogs = async () => {
    if (sortedLogs.length === 0) {
      onNotify('No diagnostic logs to copy.', 'info');
      return;
    }

    const text = sortedLogs
      .map((entry) => {
        const ts = new Date(entry.timestamp).toISOString();
        const userPart = entry.username ? ` [@${entry.username}]` : '';
        const detailPart = entry.details ? ` | ${entry.details}` : '';
        return `[${ts}] [${entry.level.toUpperCase()}] [${entry.source}]${userPart} ${entry.message}${detailPart}`;
      })
      .join('\n');

    const ok = await copyToClipboard(text);
    onNotify(ok ? 'Diagnostic logs copied' : 'Failed to copy logs', ok ? 'success' : 'error');
  };

  return (
    <div className="flex flex-1 flex-col gap-2.5 overflow-y-auto px-3 py-2.5">
      {/* Preferences */}
      <section
        aria-label="Collector preferences"
        className="rounded-xl border border-[var(--tvc-border)] bg-[var(--tvc-surface)] px-3 py-1"
      >
        <ToggleRow
          id="setting-auto-collect"
          label="Auto-collect videos"
          description="Automatically capture visible videos when visiting TikTok profiles."
          checked={settings.autoCollect}
          Icon={Sparkles}
          disabled={busy}
          onChange={(next) => onUpdateSettings({ autoCollect: next })}
        />
        <div className="border-t border-[var(--tvc-border)]" />
        <ToggleRow
          id="setting-notifications"
          label="Show notifications"
          description="Show subtle feedback when videos are exported or cleared."
          checked={settings.showNotifications}
          Icon={Bell}
          disabled={busy}
          onChange={(next) => onUpdateSettings({ showNotifications: next })}
        />
      </section>

      {/* Theme selector */}
      <section
        aria-label="Appearance theme"
        className="rounded-xl border border-[var(--tvc-border)] bg-[var(--tvc-surface)] p-3"
      >
        <h2 className="text-xs font-semibold text-[var(--tvc-text)]">Appearance</h2>
        <p className="mt-0.5 text-[11px] text-[var(--tvc-text-muted)]">
          Choose how the popup dashboard looks.
        </p>

        <div
          role="radiogroup"
          aria-label="Theme mode"
          className="mt-2.5 grid grid-cols-3 gap-1.5 rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface-muted)] p-1"
        >
          {THEME_OPTIONS.map(({ value, label, Icon }) => {
            const active = settings.theme === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onUpdateSettings({ theme: value })}
                className={`flex items-center justify-center gap-1.5 rounded-md py-1.5 text-xs font-semibold transition cursor-pointer ${
                  active
                    ? 'bg-[var(--tvc-surface)] text-[var(--tvc-text)] shadow-xs'
                    : 'text-[var(--tvc-text-muted)] hover:text-[var(--tvc-text)]'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Diagnostics log viewer */}
      <section
        aria-label="Diagnostics log viewer"
        className="flex min-h-[160px] flex-1 flex-col rounded-xl border border-[var(--tvc-border)] bg-[var(--tvc-surface)] p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold text-[var(--tvc-text)]">
              Diagnostics Log{' '}
              <span className="font-normal text-[var(--tvc-text-muted)]">
                ({sortedLogs.length})
              </span>
            </h2>
            <p className="text-[10px] text-[var(--tvc-text-muted)]">
              Recent warnings, selector notices & errors
            </p>
          </div>

          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={sortedLogs.length === 0}
              onClick={() => {
                void handleCopyLogs();
              }}
              title="Copy logs"
              aria-label="Copy diagnostic logs"
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface-muted)] text-[var(--tvc-text-muted)] transition hover:text-[var(--tvc-text)] disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              <Copy className="h-3 w-3" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={sortedLogs.length === 0 || busy}
              onClick={onClearDiagnostics}
              title="Clear logs"
              aria-label="Clear diagnostic logs"
              className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface-muted)] text-[var(--tvc-text-muted)] transition hover:border-rose-500/40 hover:text-rose-500 disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
            >
              <Trash2 className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="mt-2 max-h-[150px] flex-1 overflow-y-auto rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface-muted)]/60 p-1.5">
          {sortedLogs.length === 0 ? (
            <div className="flex h-full min-h-[76px] items-center justify-center text-[11px] text-[var(--tvc-text-muted)]">
              No diagnostic events recorded.
            </div>
          ) : (
            <div className="flex flex-col gap-1.5">
              {sortedLogs.map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface)] p-2 text-[10px]"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1">
                      <span
                        className={`rounded px-1.5 py-[1px] font-bold uppercase ${LEVEL_STYLES[entry.level]}`}
                      >
                        {entry.level}
                      </span>
                      <span className="font-mono text-[var(--tvc-text-muted)]">
                        {entry.source}
                      </span>
                      {entry.username && (
                        <span className="font-medium text-[var(--tvc-text)]">
                          @{entry.username}
                        </span>
                      )}
                    </div>
                    <span
                      className="shrink-0 text-[var(--tvc-text-muted)] tabular-nums"
                      title={formatTimestamp(entry.timestamp)}
                    >
                      {formatRelativeTime(entry.timestamp)}
                    </span>
                  </div>
                  <p className="mt-1 break-words text-[11px] leading-snug text-[var(--tvc-text)]">
                    {entry.message}
                  </p>
                  {entry.details && (
                    <p className="mt-1 break-all rounded bg-[var(--tvc-surface-muted)] px-1.5 py-1 font-mono text-[10px] text-[var(--tvc-text-muted)]">
                      {entry.details}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Danger zone */}
      <section
        aria-label="Data management"
        className="rounded-xl border border-rose-500/30 bg-rose-500/5 p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="text-xs font-semibold text-rose-700 dark:text-rose-300">
              Clear All Data
            </h2>
            <p className="text-[11px] text-[var(--tvc-text-muted)]">
              Deletes {profileCount.toLocaleString()}{' '}
              {profileCount === 1 ? 'profile' : 'profiles'} ({totalVideosAllProfiles.toLocaleString()} videos) and logs.
            </p>
          </div>
          <button
            type="button"
            disabled={busy || (profileCount === 0 && diagnostics.length === 0)}
            onClick={onRequestClearAllData}
            className="shrink-0 rounded-lg bg-rose-600 px-2.5 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-500 disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
          >
            Clear All
          </button>
        </div>
      </section>
    </div>
  );
}
