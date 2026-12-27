import { ChevronDown, Clock, ExternalLink, Radio, User } from 'lucide-react';
import type { ProfileSummary } from '../../shared/types';
import { formatRelativeTime, formatTimestamp, isValidHttpUrl } from '../../shared/utils';
import type { ConnectionState } from '../types';
import { openExternalUrl } from '../utils/openUrl';

interface ProfileInfoProps {
  selectedUsername: string | null;
  profileUrl: string | null;
  totalCollected: number;
  lastCollectedAt: number | null;
  profiles: ProfileSummary[];
  activeTabUsername: string | null;
  connectionState: ConnectionState;
  onSelectProfile: (username: string) => void;
}

const CONNECTION_PILLS: Readonly<Record<ConnectionState, { label: string; className: string }>> = {
  live: {
    label: 'Live tab',
    className: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border-emerald-500/25',
  },
  saved: {
    label: 'Saved',
    className: 'bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border-cyan-500/25',
  },
  disconnected: {
    label: 'Offline',
    className: 'bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25',
  },
  none: {
    label: 'No tab',
    className: 'bg-[var(--tvc-surface-muted)] text-[var(--tvc-text-muted)] border-[var(--tvc-border)]',
  },
};

export function ProfileInfo({
  selectedUsername,
  profileUrl,
  totalCollected,
  lastCollectedAt,
  profiles,
  activeTabUsername,
  connectionState,
  onSelectProfile,
}: ProfileInfoProps) {
  const pill = CONNECTION_PILLS[connectionState];
  const validProfileUrl = profileUrl && isValidHttpUrl(profileUrl) ? profileUrl : null;

  // Ensure the active tab profile appears in the dropdown even if 0 videos saved yet
  const dropdownProfiles = (() => {
    if (!activeTabUsername) return profiles;
    const exists = profiles.some((p) => p.username === activeTabUsername);
    if (exists) return profiles;
    return [
      {
        username: activeTabUsername,
        profileUrl: `https://www.tiktok.com/@${activeTabUsername}`,
        totalVideos: 0,
        withThumbnail: 0,
        missingThumbnail: 0,
        firstCollectedAt: 0,
        lastCollectedAt: 0,
      },
      ...profiles,
    ];
  })();

  const handleOpenProfile = () => {
    if (validProfileUrl) {
      void openExternalUrl(validProfileUrl);
    }
  };

  return (
    <section
      aria-label="Active profile"
      className="rounded-xl border border-[var(--tvc-border)] bg-[var(--tvc-surface)] p-2.5 shadow-xs"
    >
      <div className="flex items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <User
            className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--tvc-text-muted)]"
            aria-hidden="true"
          />
          {dropdownProfiles.length > 0 ? (
            <>
              <select
                aria-label="Select TikTok profile"
                value={selectedUsername ?? ''}
                onChange={(event) => {
                  const next = event.target.value;
                  if (next) onSelectProfile(next);
                }}
                className="h-8 w-full appearance-none rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface-muted)] pl-8 pr-7 text-xs font-semibold text-[var(--tvc-text)] outline-none transition focus:border-[var(--tvc-accent-cyan)] cursor-pointer"
              >
                {!selectedUsername && <option value="">Select a saved profile…</option>}
                {dropdownProfiles.map((profile) => {
                  const isLive = profile.username === activeTabUsername;
                  return (
                    <option key={profile.username} value={profile.username}>
                      @{profile.username} ({profile.totalVideos.toLocaleString()})
                      {isLive ? ' • Live' : ''}
                    </option>
                  );
                })}
              </select>
              <ChevronDown
                className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--tvc-text-muted)]"
                aria-hidden="true"
              />
            </>
          ) : (
            <div className="flex h-8 items-center rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface-muted)] pl-8 pr-2.5 text-xs text-[var(--tvc-text-muted)]">
              No profile detected yet
            </div>
          )}
        </div>

        <span
          className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${pill.className}`}
        >
          {connectionState === 'live' && <Radio className="h-2.5 w-2.5" aria-hidden="true" />}
          {pill.label}
        </span>

        {validProfileUrl && (
          <button
            type="button"
            onClick={handleOpenProfile}
            title={`Open @${selectedUsername ?? 'profile'} on TikTok`}
            aria-label="Open profile on TikTok"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--tvc-border)] bg-[var(--tvc-surface-muted)] text-[var(--tvc-text-muted)] transition hover:border-[var(--tvc-accent-cyan)] hover:text-[var(--tvc-accent-cyan)] cursor-pointer"
          >
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="mt-2 flex items-center justify-between gap-2 text-[11px] text-[var(--tvc-text-muted)]">
        <span className="truncate">
          {selectedUsername ? (
            <>
              <span className="font-semibold text-[var(--tvc-text)] tabular-nums">
                {totalCollected.toLocaleString()}
              </span>{' '}
              {totalCollected === 1 ? 'video saved' : 'videos saved'}
            </>
          ) : (
            `${profiles.length} saved ${profiles.length === 1 ? 'profile' : 'profiles'}`
          )}
        </span>

        <span
          className="inline-flex shrink-0 items-center gap-1 tabular-nums"
          title={lastCollectedAt ? formatTimestamp(lastCollectedAt) : 'No collection recorded yet'}
        >
          <Clock className="h-3 w-3" aria-hidden="true" />
          {lastCollectedAt ? formatRelativeTime(lastCollectedAt) : 'Never'}
        </span>
      </div>
    </section>
  );
}
