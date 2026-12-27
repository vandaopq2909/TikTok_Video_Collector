import { AlertCircle, RotateCcw, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SortOrder, ThumbnailFilter } from '../shared/types';
import { CollectorControls } from './components/CollectorControls';
import { ConfirmDialog } from './components/ConfirmDialog';
import { EmptyState } from './components/EmptyState';
import { Header } from './components/Header';
import { LoadingSkeleton } from './components/LoadingSkeleton';
import { ProfileInfo } from './components/ProfileInfo';
import { SearchFilterBar } from './components/SearchFilterBar';
import { Settings } from './components/Settings';
import { Statistics } from './components/Statistics';
import { Toast } from './components/Toast';
import { VideoList } from './components/VideoList';
import { useExtensionData } from './hooks/useExtensionData';
import type {
  ActiveView,
  BadgeState,
  ConfirmAction,
  ConnectionState,
  ToastMessage,
  ToastTone,
} from './types';

export function App() {
  const data = useExtensionData();

  const [activeView, setActiveView] = useState<ActiveView>('dashboard');
  const [searchQuery, setSearchQuery] = useState('');
  const [thumbnailFilter, setThumbnailFilter] = useState<ThumbnailFilter>('all');
  const [sortOrder, setSortOrder] = useState<SortOrder>('newest');
  const [confirmAction, setConfirmAction] = useState<ConfirmAction | null>(null);
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback(
    (text: string, tone: ToastTone = 'success') => {
      if (!data.settings.showNotifications && tone === 'success') {
        return;
      }
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      setToast({ id: Date.now(), text, tone });
      toastTimerRef.current = window.setTimeout(() => {
        setToast(null);
        toastTimerRef.current = null;
      }, 2200);
    },
    [data.settings.showNotifications]
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const allVideos = useMemo(
    () => data.selectedProfile?.videos ?? [],
    [data.selectedProfile?.videos]
  );

  const filteredVideos = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();

    const filtered = allVideos.filter((video) => {
      const hasThumb =
        Boolean(video.thumbnailUrl) && video.status !== 'missing_thumbnail';

      if (thumbnailFilter === 'with_thumbnail' && !hasThumb) {
        return false;
      }
      if (thumbnailFilter === 'missing_thumbnail' && hasThumb) {
        return false;
      }
      if (query) {
        const matchesId = video.videoId.toLowerCase().includes(query);
        const matchesCaption = video.caption.toLowerCase().includes(query);
        const matchesUser = video.username.toLowerCase().includes(query);
        if (!matchesId && !matchesCaption && !matchesUser) {
          return false;
        }
      }
      return true;
    });

    const sorted = [...filtered];
    sorted.sort((a, b) =>
      sortOrder === 'newest'
        ? b.collectedAt - a.collectedAt
        : a.collectedAt - b.collectedAt
    );
    return sorted;
  }, [allVideos, searchQuery, thumbnailFilter, sortOrder]);

  const isFiltered =
    searchQuery.trim().length > 0 || thumbnailFilter !== 'all';

  const totalVideosAllProfiles = useMemo(
    () => data.profiles.reduce((sum, p) => sum + p.totalVideos, 0),
    [data.profiles]
  );

  const errorLogCount = useMemo(
    () => data.diagnostics.filter((entry) => entry.level === 'error').length,
    [data.diagnostics]
  );

  const badgeState = useMemo<BadgeState>(() => {
    if (data.error || data.session?.status === 'error') return 'error';
    if (!data.isTikTokProfileTab) return 'unsupported';
    if (data.session?.status === 'collecting') return 'active';
    if (data.session?.status === 'paused') return 'paused';
    return 'idle';
  }, [data.error, data.isTikTokProfileTab, data.session?.status]);

  const connectionState = useMemo<ConnectionState>(() => {
    if (
      data.isTikTokProfileTab &&
      data.selectedUsername &&
      data.selectedUsername === data.session?.username
    ) {
      return 'live';
    }
    if (data.selectedUsername) {
      return 'saved';
    }
    if (data.isTikTokProfileTab) {
      return 'disconnected';
    }
    return 'none';
  }, [data.isTikTokProfileTab, data.selectedUsername, data.session?.username]);

  const isPaused = data.session?.status === 'paused';
  const canControlTab = data.isTikTokProfileTab && Boolean(data.session?.username);

  const handleResetFilters = useCallback(() => {
    setSearchQuery('');
    setThumbnailFilter('all');
    setSortOrder('newest');
  }, []);

  const handleFilterMissingToggle = useCallback(() => {
    setThumbnailFilter((prev) =>
      prev === 'missing_thumbnail' ? 'all' : 'missing_thumbnail'
    );
  }, []);

  const handleCopyFeedback = useCallback(
    (label: string, ok: boolean) => {
      showToast(label, ok ? 'success' : 'error');
    },
    [showToast]
  );

  const handleToggleTheme = useCallback(() => {
    const nextTheme = data.isDark ? 'light' : 'dark';
    void data.updateSettings({ theme: nextTheme });
  }, [data]);

  const handlePause = useCallback(() => {
    void (async () => {
      const ok = await data.pauseCollector();
      if (ok) showToast('Collector paused', 'info');
    })();
  }, [data, showToast]);

  const handleResume = useCallback(() => {
    void (async () => {
      const ok = await data.resumeCollector();
      if (ok) showToast('Collector resumed', 'success');
    })();
  }, [data, showToast]);

  const handleConfirmAction = useCallback(() => {
    if (!confirmAction) return;

    void (async () => {
      if (confirmAction.type === 'clear_profile') {
        const ok = await data.clearProfile(confirmAction.username);
        if (ok) {
          showToast(`Cleared @${confirmAction.username}`, 'success');
        }
      } else {
        const ok = await data.clearAllData();
        if (ok) {
          showToast('All collected data cleared', 'success');
        }
      }
      setConfirmAction(null);
    })();
  }, [confirmAction, data, showToast]);

  const selectedProfileUrl =
    data.selectedProfile?.profileUrl ??
    (data.selectedUsername
      ? `https://www.tiktok.com/@${data.selectedUsername}`
      : null);

  return (
    <div className="flex h-[600px] max-h-[600px] min-h-[520px] w-[420px] flex-col overflow-hidden bg-[var(--tvc-bg)] text-[var(--tvc-text)]">
      <Header
        badgeState={badgeState}
        activeView={activeView}
        isDark={data.isDark}
        errorLogCount={errorLogCount}
        onToggleTheme={handleToggleTheme}
        onToggleView={() =>
          setActiveView((prev) => (prev === 'settings' ? 'dashboard' : 'settings'))
        }
      />

      {/* Preview mode notice when opened outside extension runtime */}
      {data.isPreviewMode && (
        <div className="border-b border-amber-500/25 bg-amber-500/10 px-3 py-1.5 text-[11px] font-medium text-amber-800 dark:text-amber-200">
          Preview mode: Chrome extension runtime not detected.
        </div>
      )}

      {/* Dismissible error banner with retry */}
      {data.error && (
        <div
          role="alert"
          className="flex items-center gap-2 border-b border-rose-500/30 bg-rose-500/10 px-3 py-1.5 text-[11px] text-rose-700 dark:text-rose-200"
        >
          <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1 truncate" title={data.error}>
            {data.error}
          </p>
          <button
            type="button"
            onClick={() => {
              void data.refresh();
            }}
            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold transition hover:bg-rose-500/15 cursor-pointer"
          >
            <RotateCcw className="h-2.5 w-2.5" aria-hidden="true" />
            Retry
          </button>
          <button
            type="button"
            onClick={data.dismissError}
            aria-label="Dismiss error"
            className="shrink-0 rounded p-0.5 transition hover:bg-rose-500/15 cursor-pointer"
          >
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      )}

      {data.loading ? (
        <LoadingSkeleton />
      ) : activeView === 'settings' ? (
        <Settings
          settings={data.settings}
          diagnostics={data.diagnostics}
          profileCount={data.profiles.length}
          totalVideosAllProfiles={totalVideosAllProfiles}
          busy={data.busy}
          onUpdateSettings={(partial) => {
            void data.updateSettings(partial);
          }}
          onClearDiagnostics={() => {
            void (async () => {
              const ok = await data.clearLogs();
              if (ok) showToast('Diagnostic logs cleared', 'info');
            })();
          }}
          onRequestClearAllData={() =>
            setConfirmAction({
              type: 'clear_all',
              profileCount: data.profiles.length,
              totalVideos: totalVideosAllProfiles,
            })
          }
          onNotify={showToast}
        />
      ) : (
        <main className="flex min-h-0 flex-1 flex-col gap-2 px-3 py-2.5">
          <ProfileInfo
            selectedUsername={data.selectedUsername}
            profileUrl={selectedProfileUrl}
            totalCollected={allVideos.length}
            lastCollectedAt={data.selectedProfile?.lastCollectedAt ?? null}
            profiles={data.profiles}
            activeTabUsername={data.session?.username ?? null}
            connectionState={connectionState}
            onSelectProfile={(username) => {
              handleResetFilters();
              void data.switchProfile(username);
            }}
          />

          <Statistics
            stats={data.displayStats}
            missingFilterActive={thumbnailFilter === 'missing_thumbnail'}
            onFilterMissing={handleFilterMissingToggle}
          />

          <CollectorControls
            canControlTab={canControlTab}
            isPaused={isPaused}
            busy={data.busy}
            selectedUsername={data.selectedUsername}
            profileUrl={selectedProfileUrl}
            allVideos={allVideos}
            filteredVideos={filteredVideos}
            isFiltered={isFiltered}
            onPause={handlePause}
            onResume={handleResume}
            onRefresh={() => {
              void data.refresh();
            }}
            onRequestClearProfile={() => {
              if (!data.selectedUsername) return;
              setConfirmAction({
                type: 'clear_profile',
                username: data.selectedUsername,
                count: allVideos.length,
              });
            }}
            onExportSuccess={(msg) => showToast(msg, 'success')}
            onExportError={(msg) => showToast(msg, 'error')}
          />

          {!data.selectedUsername ? (
            <EmptyState
              variant="not-on-profile"
              hasSavedProfiles={data.profiles.length > 0}
            />
          ) : allVideos.length === 0 ? (
            <EmptyState
              variant="no-videos"
              username={data.selectedUsername}
              isPaused={isPaused && canControlTab}
              onResume={handleResume}
            />
          ) : (
            <>
              <SearchFilterBar
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                thumbnailFilter={thumbnailFilter}
                onThumbnailFilterChange={setThumbnailFilter}
                sortOrder={sortOrder}
                onSortOrderChange={setSortOrder}
                totalCount={allVideos.length}
                filteredCount={filteredVideos.length}
              />

              {filteredVideos.length === 0 ? (
                <EmptyState
                  variant="no-filter-matches"
                  onResetFilters={handleResetFilters}
                />
              ) : (
                <VideoList
                  videos={filteredVideos}
                  onCopyFeedback={handleCopyFeedback}
                />
              )}
            </>
          )}
        </main>
      )}

      <ConfirmDialog
        open={confirmAction !== null}
        title={
          confirmAction?.type === 'clear_all'
            ? 'Clear all collected data?'
            : 'Clear profile videos?'
        }
        description={
          confirmAction?.type === 'clear_all'
            ? `This will permanently remove ${confirmAction.profileCount.toLocaleString()} saved ${
                confirmAction.profileCount === 1 ? 'profile' : 'profiles'
              } (${confirmAction.totalVideos.toLocaleString()} videos) and diagnostic logs from local storage. Your settings will be preserved.`
            : confirmAction
              ? `This will permanently remove ${confirmAction.count.toLocaleString()} collected ${
                  confirmAction.count === 1 ? 'video' : 'videos'
                } for @${confirmAction.username}.`
              : ''
        }
        confirmLabel={
          confirmAction?.type === 'clear_all' ? 'Clear All Data' : 'Clear Profile'
        }
        busy={data.busy}
        onCancel={() => setConfirmAction(null)}
        onConfirm={handleConfirmAction}
      />

      <Toast toast={toast} />
    </div>
  );
}

export default App;
