import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_SETTINGS, DEFAULT_STATS, STORAGE_KEYS } from '../../shared/constants';
import type {
  AllProfilesResponse,
  ClearDataResponse,
  CurrentProfileResponse,
  ExtensionMessage,
  ProfileVideosResponse,
  SettingsResponse,
} from '../../shared/messages';
import { sendRuntimeMessage } from '../../shared/messages';
import {
  clearDiagnostics as clearDiagnosticsStorage,
  getDiagnostics as getDiagnosticsStorage,
  getProfile as getProfileStorage,
} from '../../shared/storage';
import type {
  CollectedVideo,
  CollectorSessionState,
  CollectorStats,
  DiagnosticLogEntry,
  ExtensionSettings,
  ProfileData,
  ProfileSummary,
} from '../../shared/types';
import {
  isExtensionContextValid,
  mergeVideoRecord,
  normalizeUsername,
} from '../../shared/utils';

export interface UseExtensionDataResult {
  loading: boolean;
  busy: boolean;
  isPreviewMode: boolean;
  error: string | null;
  dismissError: () => void;

  // Active browser tab context
  activeTabId: number | null;
  activeTabUrl: string | null;
  isTikTokProfileTab: boolean;
  session: CollectorSessionState | null;

  // Viewed/selected profile (can differ from active tab when browsing history)
  selectedUsername: string | null;
  selectedProfile: ProfileData | null;
  profiles: ProfileSummary[];

  // Preferences & logs
  settings: ExtensionSettings;
  isDark: boolean;
  diagnostics: DiagnosticLogEntry[];

  // Computed stats for currently selected profile
  displayStats: CollectorStats;

  // Actions
  refresh: () => Promise<void>;
  switchProfile: (username: string) => Promise<void>;
  pauseCollector: () => Promise<boolean>;
  resumeCollector: () => Promise<boolean>;
  clearProfile: (username: string) => Promise<boolean>;
  clearAllData: () => Promise<boolean>;
  updateSettings: (partial: Partial<ExtensionSettings>) => Promise<boolean>;
  clearLogs: () => Promise<boolean>;
}

function mergeVideosIntoList(
  existingList: CollectedVideo[],
  incoming: CollectedVideo[]
): { videos: CollectedVideo[]; addedCount: number; updatedCount: number } {
  const map = new Map<string, CollectedVideo>();
  for (const item of existingList) {
    map.set(item.videoId, item);
  }

  let addedCount = 0;
  let updatedCount = 0;

  for (const candidate of incoming) {
    const prev = map.get(candidate.videoId);
    if (!prev) {
      map.set(candidate.videoId, candidate);
      addedCount += 1;
    } else {
      const merged = mergeVideoRecord(prev, candidate);
      if (merged.updated) {
        map.set(candidate.videoId, merged.merged);
        updatedCount += 1;
      }
    }
  }

  if (addedCount === 0 && updatedCount === 0) {
    return { videos: existingList, addedCount: 0, updatedCount: 0 };
  }

  const nextVideos = Array.from(map.values()).sort(
    (a, b) => b.collectedAt - a.collectedAt
  );
  return { videos: nextVideos, addedCount, updatedCount };
}

function summarizeFromVideos(
  username: string,
  profileUrl: string,
  videos: CollectedVideo[],
  firstCollectedAt: number,
  lastCollectedAt: number
): ProfileSummary {
  let missingThumbnail = 0;
  for (const video of videos) {
    if (video.status === 'missing_thumbnail' || !video.thumbnailUrl) {
      missingThumbnail += 1;
    }
  }
  return {
    username,
    profileUrl,
    totalVideos: videos.length,
    withThumbnail: videos.length - missingThumbnail,
    missingThumbnail,
    firstCollectedAt,
    lastCollectedAt,
  };
}

function upsertSummary(
  list: ProfileSummary[],
  summary: ProfileSummary
): ProfileSummary[] {
  const next = list.filter((item) => item.username !== summary.username);
  next.push(summary);
  next.sort((a, b) => b.lastCollectedAt - a.lastCollectedAt);
  return next;
}

function resolveSystemPrefersDark(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

export function useExtensionData(): UseExtensionDataResult {
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [isPreviewMode, setIsPreviewMode] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [activeTabId, setActiveTabId] = useState<number | null>(null);
  const [activeTabUrl, setActiveTabUrl] = useState<string | null>(null);
  const [isTikTokProfileTab, setIsTikTokProfileTab] = useState(false);
  const [session, setSession] = useState<CollectorSessionState | null>(null);

  const [selectedUsername, setSelectedUsername] = useState<string | null>(null);
  const [selectedProfile, setSelectedProfile] = useState<ProfileData | null>(null);
  const [profiles, setProfiles] = useState<ProfileSummary[]>([]);

  const [settings, setSettings] = useState<ExtensionSettings>({ ...DEFAULT_SETTINGS });
  const [diagnostics, setDiagnostics] = useState<DiagnosticLogEntry[]>([]);
  const [systemDark, setSystemDark] = useState<boolean>(resolveSystemPrefersDark);

  const mountedRef = useRef(true);
  const selectedUsernameRef = useRef<string | null>(null);
  const activeSessionUsernameRef = useRef<string | null>(null);
  const userPinnedHistoricalRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    selectedUsernameRef.current = selectedUsername;
  }, [selectedUsername]);

  useEffect(() => {
    activeSessionUsernameRef.current = session?.username ?? null;
  }, [session?.username]);

  // Listen to OS color-scheme changes for System theme mode
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event: MediaQueryListEvent) => {
      setSystemDark(event.matches);
    };
    setSystemDark(media.matches);
    media.addEventListener('change', onChange);
    return () => {
      media.removeEventListener('change', onChange);
    };
  }, []);

  const isDark =
    settings.theme === 'dark' || (settings.theme === 'system' && systemDark);

  // Apply Tailwind v4 dark class on <html>
  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  const dismissError = useCallback(() => {
    setError(null);
  }, []);

  const loadProfileData = useCallback(async (username: string): Promise<ProfileData | null> => {
    const normalized = normalizeUsername(username);
    if (!normalized) return null;

    const response = await sendRuntimeMessage<ProfileVideosResponse>({
      type: 'GET_PROFILE_VIDEOS',
      payload: { username: normalized },
    });

    if (response.ok && response.data) {
      if (response.data.profile) {
        return response.data.profile;
      }
      if (Array.isArray(response.data.videos) && response.data.videos.length > 0) {
        const timestamps = response.data.videos.map((v) => v.collectedAt);
        return {
          username: normalized,
          profileUrl: `https://www.tiktok.com/@${normalized}`,
          totalVideos: response.data.videos.length,
          firstCollectedAt: Math.min(...timestamps),
          lastCollectedAt: Math.max(...timestamps),
          videos: response.data.videos,
        };
      }
      return null;
    }

    // Direct storage fallback if service worker is waking up or unavailable
    const stored = await getProfileStorage(normalized);
    if (stored.ok) {
      return stored.data;
    }
    return null;
  }, []);

  const refreshSummariesAndLogs = useCallback(async () => {
    const [profilesRes, logsRes] = await Promise.all([
      sendRuntimeMessage<AllProfilesResponse>({ type: 'GET_ALL_PROFILES' }),
      getDiagnosticsStorage(),
    ]);

    if (!mountedRef.current) return;

    if (profilesRes.ok && Array.isArray(profilesRes.data?.profiles)) {
      setProfiles(profilesRes.data.profiles);
    }
    if (logsRes.ok) {
      setDiagnostics(logsRes.data);
    }
  }, []);

  const loadAll = useCallback(
    async (isInitial: boolean) => {
      if (!isExtensionContextValid()) {
        if (!mountedRef.current) return;
        setIsPreviewMode(true);
        setLoading(false);
        return;
      }

      if (isInitial) {
        setLoading(true);
      } else {
        setBusy(true);
      }

      try {
        const [currentRes, profilesRes, settingsRes, logsRes] = await Promise.all([
          sendRuntimeMessage<CurrentProfileResponse>({ type: 'GET_CURRENT_PROFILE' }),
          sendRuntimeMessage<AllProfilesResponse>({ type: 'GET_ALL_PROFILES' }),
          sendRuntimeMessage<SettingsResponse>({ type: 'GET_SETTINGS' }),
          getDiagnosticsStorage(),
        ]);

        if (!mountedRef.current) return;

        const errorMessages: string[] = [];

        const fetchedSummaries =
          profilesRes.ok && Array.isArray(profilesRes.data?.profiles)
            ? profilesRes.data.profiles
            : [];
        if (profilesRes.ok) {
          setProfiles(fetchedSummaries);
        } else if (profilesRes.code !== 'CONTEXT_INVALIDATED') {
          errorMessages.push(profilesRes.error);
        }

        if (settingsRes.ok && settingsRes.data?.settings) {
          setSettings(settingsRes.data.settings);
        } else if (!settingsRes.ok && settingsRes.code !== 'CONTEXT_INVALIDATED') {
          errorMessages.push(settingsRes.error);
        }

        if (logsRes.ok) {
          setDiagnostics(logsRes.data);
        }

        if (currentRes.ok && currentRes.data) {
          const {
            tabId,
            url,
            isTikTokProfile,
            session: nextSession,
            profile: activeProfile,
          } = currentRes.data;

          setActiveTabId(tabId);
          setActiveTabUrl(url);
          setIsTikTokProfileTab(Boolean(isTikTokProfile));
          setSession(nextSession ?? null);

          const activeUsername =
            nextSession?.username ?? activeProfile?.username ?? null;

          // Keep user's chosen historical profile on refresh if they explicitly switched
          if (userPinnedHistoricalRef.current && selectedUsernameRef.current) {
            const pinnedProfile = await loadProfileData(selectedUsernameRef.current);
            if (!mountedRef.current) return;
            setSelectedProfile(pinnedProfile);
          } else if (activeUsername) {
            setSelectedUsername(activeUsername);
            setSelectedProfile(
              activeProfile ?? (await loadProfileData(activeUsername))
            );
          } else if (fetchedSummaries.length > 0) {
            // Away from TikTok: auto-select most recently collected profile
            const latestUsername = fetchedSummaries[0].username;
            setSelectedUsername(latestUsername);
            const fallbackProfile = await loadProfileData(latestUsername);
            if (!mountedRef.current) return;
            setSelectedProfile(fallbackProfile);
          } else {
            setSelectedUsername(null);
            setSelectedProfile(null);
          }
        } else if (!currentRes.ok) {
          errorMessages.push(currentRes.error);
        }

        if (errorMessages.length > 0) {
          setError(errorMessages[0]);
        } else {
          setError(null);
        }
      } catch (err) {
        if (!mountedRef.current) return;
        setError(
          err instanceof Error ? err.message : 'Failed to load extension data.'
        );
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setBusy(false);
        }
      }
    },
    [loadProfileData]
  );

  useEffect(() => {
    void loadAll(true);
  }, [loadAll]);

  const refresh = useCallback(async () => {
    await loadAll(false);
  }, [loadAll]);

  const switchProfile = useCallback(
    async (username: string) => {
      const normalized = normalizeUsername(username);
      if (!normalized) return;

      userPinnedHistoricalRef.current =
        normalized !== activeSessionUsernameRef.current;
      setSelectedUsername(normalized);
      setBusy(true);

      try {
        const profile = await loadProfileData(normalized);
        if (!mountedRef.current) return;
        setSelectedProfile(profile);
        setError(null);
      } catch (err) {
        if (!mountedRef.current) return;
        setError(
          err instanceof Error ? err.message : 'Failed to load profile videos.'
        );
      } finally {
        if (mountedRef.current) {
          setBusy(false);
        }
      }
    },
    [loadProfileData]
  );

  // Realtime chrome.runtime.onMessage updates
  useEffect(() => {
    if (!isExtensionContextValid() || typeof chrome.runtime.onMessage === 'undefined') {
      return;
    }

    const handleRuntimeMessage = (message: ExtensionMessage) => {
      if (!message || typeof message !== 'object' || !('type' in message)) {
        return;
      }

      switch (message.type) {
        case 'PROFILE_DETECTED': {
          const { username, profileUrl, tabId, detectedAt } = message.payload;
          const normalized = normalizeUsername(username);
          if (!normalized) break;

          setIsTikTokProfileTab(true);
          if (typeof tabId === 'number') setActiveTabId(tabId);
          setActiveTabUrl(profileUrl);
          setSession((prev) => ({
            tabId: tabId ?? prev?.tabId ?? null,
            username: normalized,
            profileUrl,
            status: prev?.username === normalized ? prev.status : 'idle',
            stats: prev?.username === normalized ? prev.stats : { ...DEFAULT_STATS },
            autoCollect: prev?.autoCollect ?? settings.autoCollect,
            lastScanAt: prev?.lastScanAt ?? null,
            lastError: null,
            updatedAt: detectedAt || Date.now(),
          }));

          if (!userPinnedHistoricalRef.current) {
            setSelectedUsername(normalized);
            void (async () => {
              const profile = await loadProfileData(normalized);
              if (mountedRef.current && selectedUsernameRef.current === normalized) {
                setSelectedProfile(profile);
              }
            })();
          }
          break;
        }

        case 'VIDEO_DISCOVERED':
        case 'VIDEO_UPDATED': {
          const { username, profileUrl, videos } = message.payload;
          const normalized = normalizeUsername(username);
          if (!normalized || !Array.isArray(videos) || videos.length === 0) break;

          const now = Date.now();

          if (selectedUsernameRef.current === normalized) {
            setSelectedProfile((prev) => {
              const baseVideos = prev?.videos ?? [];
              const merged = mergeVideosIntoList(baseVideos, videos);
              if (merged.addedCount === 0 && merged.updatedCount === 0 && prev) {
                return prev;
              }
              const nextProfile: ProfileData = {
                username: normalized,
                profileUrl: prev?.profileUrl || profileUrl,
                totalVideos: merged.videos.length,
                firstCollectedAt:
                  prev?.firstCollectedAt ??
                  Math.min(...merged.videos.map((v) => v.collectedAt)),
                lastCollectedAt: now,
                videos: merged.videos,
              };
              setProfiles((prevSummaries) =>
                upsertSummary(
                  prevSummaries,
                  summarizeFromVideos(
                    normalized,
                    nextProfile.profileUrl,
                    nextProfile.videos,
                    nextProfile.firstCollectedAt,
                    nextProfile.lastCollectedAt
                  )
                )
              );
              return nextProfile;
            });
          } else {
            // Refresh summaries list so dropdown count stays current
            void refreshSummariesAndLogs();
          }
          break;
        }

        case 'COLLECTOR_STATS': {
          const { username, profileUrl, status, stats, lastScanAt, tabId } =
            message.payload;
          setSession((prev) => ({
            tabId: tabId ?? prev?.tabId ?? null,
            username: username ?? prev?.username ?? null,
            profileUrl: profileUrl ?? prev?.profileUrl ?? null,
            status,
            stats,
            autoCollect: prev?.autoCollect ?? settings.autoCollect,
            lastScanAt: lastScanAt ?? prev?.lastScanAt ?? null,
            lastError: prev?.lastError ?? null,
            updatedAt: Date.now(),
          }));
          break;
        }

        case 'STATE_CHANGED': {
          const { session: nextSession, profilesUpdated, settingsUpdated, username } =
            message.payload;
          if (nextSession) {
            setSession(nextSession);
            if (nextSession.username && !userPinnedHistoricalRef.current) {
              setSelectedUsername(nextSession.username);
              setIsTikTokProfileTab(true);
            } else if (nextSession.status === 'unsupported') {
              setIsTikTokProfileTab(false);
            }
          }

          if (profilesUpdated) {
            void refreshSummariesAndLogs();
            const target = username ? normalizeUsername(username) : selectedUsernameRef.current;
            if (target && target === selectedUsernameRef.current) {
              void (async () => {
                const profile = await loadProfileData(target);
                if (mountedRef.current && selectedUsernameRef.current === target) {
                  setSelectedProfile(profile);
                }
              })();
            }
          }

          if (settingsUpdated) {
            void (async () => {
              const res = await sendRuntimeMessage<SettingsResponse>({
                type: 'GET_SETTINGS',
              });
              if (mountedRef.current && res.ok && res.data?.settings) {
                setSettings(res.data.settings);
              }
            })();
          }
          break;
        }

        default:
          break;
      }
    };

    chrome.runtime.onMessage.addListener(handleRuntimeMessage);
    return () => {
      chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
    };
  }, [loadProfileData, refreshSummariesAndLogs, settings.autoCollect]);

  // Keep diagnostics log viewer in sync via chrome.storage.onChanged
  useEffect(() => {
    if (
      !isExtensionContextValid() ||
      typeof chrome.storage === 'undefined' ||
      typeof chrome.storage.onChanged === 'undefined'
    ) {
      return;
    }

    const handleStorageChanged = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (areaName !== 'local') return;
      if (changes[STORAGE_KEYS.diagnostics]) {
        const nextLogs = changes[STORAGE_KEYS.diagnostics].newValue;
        if (Array.isArray(nextLogs)) {
          setDiagnostics(nextLogs as DiagnosticLogEntry[]);
        }
      }
    };

    chrome.storage.onChanged.addListener(handleStorageChanged);
    return () => {
      chrome.storage.onChanged.removeListener(handleStorageChanged);
    };
  }, []);

  const pauseCollector = useCallback(async (): Promise<boolean> => {
    setBusy(true);
    try {
      const response = await sendRuntimeMessage({
        type: 'COLLECTOR_PAUSED',
        payload: {
          tabId: activeTabId ?? undefined,
          username: session?.username ?? selectedUsername ?? null,
          reason: 'user_popup',
          pausedAt: Date.now(),
        },
      });
      if (!mountedRef.current) return false;

      if (!response.ok) {
        setError(response.error);
        return false;
      }

      setSession((prev) =>
        prev
          ? { ...prev, status: 'paused', updatedAt: Date.now() }
          : null
      );
      setError(null);
      return true;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [activeTabId, session?.username, selectedUsername]);

  const resumeCollector = useCallback(async (): Promise<boolean> => {
    setBusy(true);
    try {
      const response = await sendRuntimeMessage({
        type: 'COLLECTOR_RESUMED',
        payload: {
          tabId: activeTabId ?? undefined,
          username: session?.username ?? selectedUsername ?? null,
          resumedAt: Date.now(),
        },
      });
      if (!mountedRef.current) return false;

      if (!response.ok) {
        setError(response.error);
        return false;
      }

      setSession((prev) =>
        prev
          ? { ...prev, status: 'collecting', updatedAt: Date.now() }
          : null
      );
      setError(null);
      return true;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [activeTabId, session?.username, selectedUsername]);

  const clearProfile = useCallback(async (username: string): Promise<boolean> => {
    const normalized = normalizeUsername(username);
    if (!normalized) return false;

    setBusy(true);
    try {
      const response = await sendRuntimeMessage<ClearDataResponse>({
        type: 'CLEAR_PROFILE',
        payload: { username: normalized },
      });
      if (!mountedRef.current) return false;

      if (!response.ok) {
        setError(response.error);
        return false;
      }

      setProfiles((prev) => prev.filter((item) => item.username !== normalized));
      if (selectedUsernameRef.current === normalized) {
        setSelectedProfile(null);
      }
      if (session?.username === normalized) {
        setSession((prev) =>
          prev
            ? { ...prev, stats: { ...DEFAULT_STATS }, updatedAt: Date.now() }
            : null
        );
      }
      setError(null);
      return true;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [session?.username]);

  const clearAllData = useCallback(async (): Promise<boolean> => {
    setBusy(true);
    try {
      const response = await sendRuntimeMessage<ClearDataResponse>({
        type: 'CLEAR_ALL_DATA',
      });
      if (!mountedRef.current) return false;

      if (!response.ok) {
        setError(response.error);
        return false;
      }

      setProfiles([]);
      setSelectedProfile(null);
      setDiagnostics([]);
      userPinnedHistoricalRef.current = false;
      if (!isTikTokProfileTab) {
        setSelectedUsername(null);
      }
      setSession((prev) =>
        prev
          ? { ...prev, stats: { ...DEFAULT_STATS }, updatedAt: Date.now() }
          : null
      );
      setError(null);
      return true;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [isTikTokProfileTab]);

  const updateSettings = useCallback(
    async (partial: Partial<ExtensionSettings>): Promise<boolean> => {
      // Optimistically update theme/switches for instant UI responsiveness
      setSettings((prev) => ({ ...prev, ...partial }));

      if (isPreviewMode) {
        return true;
      }

      const response = await sendRuntimeMessage<SettingsResponse>({
        type: 'UPDATE_SETTINGS',
        payload: partial,
      });

      if (!mountedRef.current) return false;

      if (!response.ok) {
        setError(response.error);
        return false;
      }

      if (response.data?.settings) {
        setSettings(response.data.settings);
      }
      return true;
    },
    [isPreviewMode]
  );

  const clearLogs = useCallback(async (): Promise<boolean> => {
    setBusy(true);
    try {
      if (isPreviewMode) {
        setDiagnostics([]);
        return true;
      }
      const res = await clearDiagnosticsStorage();
      if (!mountedRef.current) return false;
      if (!res.ok) {
        setError(res.error);
        return false;
      }
      setDiagnostics([]);
      return true;
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  }, [isPreviewMode]);

  const displayStats = useMemo<CollectorStats>(() => {
    const videos = selectedProfile?.videos ?? [];
    let missingThumbnail = 0;
    for (const video of videos) {
      if (video.status === 'missing_thumbnail' || !video.thumbnailUrl) {
        missingThumbnail += 1;
      }
    }

    const isViewingActiveSession =
      Boolean(selectedUsername) && selectedUsername === session?.username;

    if (isViewingActiveSession && session?.stats) {
      return {
        totalCollected: Math.max(videos.length, session.stats.totalCollected),
        newlyCollected: session.stats.newlyCollected,
        duplicateSkipped: session.stats.duplicateSkipped,
        missingThumbnail:
          videos.length > 0 ? missingThumbnail : session.stats.missingThumbnail,
      };
    }

    return {
      totalCollected: videos.length,
      newlyCollected: 0,
      duplicateSkipped: 0,
      missingThumbnail,
    };
  }, [selectedProfile?.videos, selectedUsername, session]);

  return {
    loading,
    busy,
    isPreviewMode,
    error,
    dismissError,
    activeTabId,
    activeTabUrl,
    isTikTokProfileTab,
    session,
    selectedUsername,
    selectedProfile,
    profiles,
    settings,
    isDark,
    diagnostics,
    displayStats,
    refresh,
    switchProfile,
    pauseCollector,
    resumeCollector,
    clearProfile,
    clearAllData,
    updateSettings,
    clearLogs,
  };
}
