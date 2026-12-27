import { DEFAULT_STATS, TIKTOK_ORIGIN } from '../shared/constants';
import { generateExportFile } from '../shared/export';
import type {
  AllProfilesResponse,
  ClearAllDataMessage,
  ClearDataResponse,
  ClearProfileMessage,
  CollectorPausedMessage,
  CollectorResumedMessage,
  CollectorStartedMessage,
  CollectorStatsMessage,
  CurrentProfileResponse,
  DiagnosticLogMessage,
  ExportRequestMessage,
  ExportRequestResponse,
  ExtensionMessage,
  GetCurrentProfileMessage,
  GetProfileVideosMessage,
  MessageResponse,
  ProfileDetectedMessage,
  ProfileVideosResponse,
  SettingsResponse,
  StateChangedMessage,
  UpdateSettingsMessage,
  VideoDiscoveredMessage,
  VideoUpdatedMessage,
} from '../shared/messages';
import { sendTabMessage } from '../shared/messages';
import {
  appendDiagnostic,
  clearAllData,
  clearProfile,
  getAllTabSessionStates,
  getProfile,
  getProfileSummaries,
  getSettings,
  getStorageSchema,
  getTabSessionState,
  removeTabSessionState,
  saveSettings,
  setTabSessionState,
  upsertVideosBatch,
} from '../shared/storage';
import type {
  CollectedVideo,
  CollectorSessionState,
  CollectorStats,
  CollectorStatus,
  ExtensionSettings,
  ProfileData,
  ProfileSummary,
  SortOrder,
  ThumbnailFilter,
  UpsertVideosBatchResult,
} from '../shared/types';
import { normalizeUsername, parseTikTokProfileUrl } from '../shared/utils';

const BADGE_COLORS = Object.freeze({
  collecting: '#0d9488', // teal-600
  idle: '#10b981', // emerald-500
  paused: '#d97706', // amber-600
  error: '#dc2626', // red-600
  unsupported: '#64748b', // slate-500
});

const TIKTOK_TAB_QUERY_PATTERNS = [
  'https://www.tiktok.com/*',
  'https://tiktok.com/*',
  'https://m.tiktok.com/*',
];

export type CurrentProfileSnapshot = CurrentProfileResponse & {
  isConnected: boolean;
};

export interface ProfileDetectedResponse {
  session: CollectorSessionState | null;
  profile: ProfileData | null;
  existingVideos: CollectedVideo[];
  settings: ExtensionSettings;
}

export interface VideoBatchResponse extends UpsertVideosBatchResult {
  session: CollectorSessionState | null;
}

export interface DiagnosticLogResponse {
  logged: boolean;
  count: number;
}

function countMissingThumbnails(videos: CollectedVideo[]): number {
  let missing = 0;
  for (const video of videos) {
    if (video.status === 'missing_thumbnail' || !video.thumbnailUrl) {
      missing += 1;
    }
  }
  return missing;
}

function createEmptyStats(): CollectorStats {
  return { ...DEFAULT_STATS };
}

function createSessionState(
  tabId: number | null,
  overrides: Partial<CollectorSessionState> = {}
): CollectorSessionState {
  return {
    tabId,
    username: null,
    profileUrl: null,
    status: 'unsupported',
    stats: createEmptyStats(),
    autoCollect: true,
    lastScanAt: null,
    lastError: null,
    updatedAt: Date.now(),
    ...overrides,
  };
}

function isValidTabId(tabId: unknown): tabId is number {
  return typeof tabId === 'number' && Number.isInteger(tabId) && tabId >= 0;
}

function hasActionApi(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.action !== 'undefined' &&
    typeof chrome.action.setBadgeText === 'function'
  );
}

function hasTabsApi(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.tabs !== 'undefined' &&
    typeof chrome.tabs.query === 'function'
  );
}

function hasRuntimeSendMessage(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.runtime !== 'undefined' &&
    typeof chrome.runtime.sendMessage === 'function'
  );
}

/**
 * Formats a collected video count into compact extension badge text.
 */
export function formatBadgeCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) {
    return '';
  }
  if (count < 1000) {
    return String(Math.floor(count));
  }
  if (count < 1_000_000) {
    const thousands = count / 1000;
    const formatted = thousands >= 10 ? thousands.toFixed(0) : thousands.toFixed(1);
    return `${formatted.replace(/\.0$/, '')}k`;
  }
  const millions = count / 1_000_000;
  return `${millions.toFixed(1).replace(/\.0$/, '')}M`;
}

/**
 * Clears badge text for a specific tab (or globally when tabId is omitted).
 */
export async function clearBadge(tabId?: number): Promise<void> {
  if (!hasActionApi()) return;

  try {
    if (isValidTabId(tabId)) {
      await chrome.action.setBadgeText({ tabId, text: '' });
    } else {
      await chrome.action.setBadgeText({ text: '' });
    }
  } catch {
    // Tab may have been closed before badge update completed.
  }
}

/**
 * Updates the toolbar badge text and color for a tab based on its session state.
 */
export async function updateBadgeForSession(
  tabId: number | null,
  session: CollectorSessionState | null
): Promise<void> {
  if (!hasActionApi()) return;

  const target = isValidTabId(tabId) ? { tabId } : {};

  let text = '';
  let backgroundColor: string = BADGE_COLORS.unsupported;

  if (session) {
    switch (session.status) {
      case 'error':
        text = '!';
        backgroundColor = BADGE_COLORS.error;
        break;
      case 'paused':
        text = 'II';
        backgroundColor = BADGE_COLORS.paused;
        break;
      case 'collecting':
        text =
          session.stats.totalCollected > 0
            ? formatBadgeCount(session.stats.totalCollected)
            : '•';
        backgroundColor = BADGE_COLORS.collecting;
        break;
      case 'idle':
        if (session.username) {
          text =
            session.stats.totalCollected > 0
              ? formatBadgeCount(session.stats.totalCollected)
              : '•';
          backgroundColor = BADGE_COLORS.idle;
        } else {
          text = '';
        }
        break;
      case 'unsupported':
      default:
        text = '';
        backgroundColor = BADGE_COLORS.unsupported;
        break;
    }
  }

  try {
    await chrome.action.setBadgeText({ ...target, text });
    if (text) {
      await chrome.action.setBadgeBackgroundColor({ ...target, color: backgroundColor });
      if (typeof chrome.action.setBadgeTextColor === 'function') {
        await chrome.action.setBadgeTextColor({ ...target, color: '#ffffff' });
      }
    }
  } catch {
    // Tab may have been closed or chrome.action unavailable in this context.
  }
}

/**
 * Reads a tab's persisted session state and updates the badge accordingly.
 */
export async function syncBadgeForTab(tabId: number): Promise<void> {
  if (!isValidTabId(tabId)) return;
  const sessionResult = await getTabSessionState(tabId);
  if (!sessionResult.ok) {
    await clearBadge(tabId);
    return;
  }
  await updateBadgeForSession(tabId, sessionResult.data);
}

/**
 * Broadcasts a message to any open extension views (e.g., popup),
 * silently ignoring "Receiving end does not exist" when popup is closed.
 */
export async function broadcastRuntimeMessage(message: ExtensionMessage): Promise<void> {
  if (!hasRuntimeSendMessage()) return;

  try {
    await chrome.runtime.sendMessage(message);
  } catch {
    // Expected when popup or other extension views are not open.
  }
}

async function broadcastStateChanged(
  payload: StateChangedMessage['payload']
): Promise<void> {
  await broadcastRuntimeMessage({
    type: 'STATE_CHANGED',
    payload,
  });
}

async function queryActiveTab(): Promise<chrome.tabs.Tab | null> {
  if (!hasTabsApi()) return null;

  try {
    const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
    return tabs[0] ?? null;
  } catch {
    return null;
  }
}

async function getTabById(tabId: number): Promise<chrome.tabs.Tab | null> {
  if (!hasTabsApi() || typeof chrome.tabs.get !== 'function') return null;

  try {
    const tab = await chrome.tabs.get(tabId);
    return tab ?? null;
  } catch {
    return null;
  }
}

async function queryTikTokTabs(): Promise<chrome.tabs.Tab[]> {
  if (!hasTabsApi()) return [];

  try {
    const tabs = await chrome.tabs.query({ url: TIKTOK_TAB_QUERY_PATTERNS });
    return tabs;
  } catch {
    return [];
  }
}

async function broadcastToTikTokTabs(message: ExtensionMessage): Promise<void> {
  const tabs = await queryTikTokTabs();
  for (const tab of tabs) {
    if (isValidTabId(tab.id)) {
      await sendTabMessage(tab.id, message);
    }
  }
}

async function resolveTargetTabId(
  payloadTabId: number | undefined,
  sender: chrome.runtime.MessageSender
): Promise<number | null> {
  if (isValidTabId(sender.tab?.id)) {
    return sender.tab.id;
  }
  if (isValidTabId(payloadTabId)) {
    return payloadTabId;
  }
  const activeTab = await queryActiveTab();
  return isValidTabId(activeTab?.id) ? activeTab.id : null;
}

async function safeAppendDiagnostic(
  level: 'info' | 'warn' | 'error',
  message: string,
  options: { username?: string; details?: string } = {}
): Promise<void> {
  await appendDiagnostic({
    level,
    source: 'background',
    message,
    ...(options.username ? { username: options.username } : {}),
    ...(options.details ? { details: options.details } : {}),
  });
}

function filterAndSortVideos(
  videos: CollectedVideo[],
  options: {
    search?: string;
    filter?: ThumbnailFilter;
    sort?: SortOrder;
  }
): CollectedVideo[] {
  const normalizedSearch =
    typeof options.search === 'string' ? options.search.trim().toLowerCase() : '';
  const filter: ThumbnailFilter = options.filter ?? 'all';
  const sort: SortOrder = options.sort ?? 'newest';

  const filtered = videos.filter((video) => {
    const hasThumbnail = Boolean(video.thumbnailUrl) && video.status === 'complete';
    if (filter === 'with_thumbnail' && !hasThumbnail) return false;
    if (filter === 'missing_thumbnail' && hasThumbnail) return false;

    if (normalizedSearch) {
      const idMatch = video.videoId.toLowerCase().includes(normalizedSearch);
      const userMatch = video.username.toLowerCase().includes(normalizedSearch);
      const captionMatch = video.caption.toLowerCase().includes(normalizedSearch);
      if (!idMatch && !userMatch && !captionMatch) return false;
    }

    return true;
  });

  filtered.sort((a, b) =>
    sort === 'oldest' ? a.collectedAt - b.collectedAt : b.collectedAt - a.collectedAt
  );

  return filtered;
}

async function handleProfileDetected(
  message: ProfileDetectedMessage,
  sender: chrome.runtime.MessageSender
): Promise<MessageResponse<ProfileDetectedResponse>> {
  const parsedFromUrl = parseTikTokProfileUrl(message.payload.profileUrl);
  const username =
    normalizeUsername(message.payload.username) || parsedFromUrl?.username || '';
  if (!username) {
    return {
      ok: false,
      error: 'Invalid TikTok profile username or URL.',
      code: 'INVALID_DATA',
    };
  }

  const profileUrl = parsedFromUrl?.profileUrl ?? `${TIKTOK_ORIGIN}/@${username}`;
  const tabId = await resolveTargetTabId(message.payload.tabId, sender);

  const [profileResult, settingsResult, existingSessionResult] = await Promise.all([
    getProfile(username),
    getSettings(),
    tabId !== null ? getTabSessionState(tabId) : Promise.resolve(null),
  ]);

  if (!profileResult.ok) {
    return { ok: false, error: profileResult.error, code: profileResult.code };
  }

  const settings: ExtensionSettings = settingsResult.ok
    ? settingsResult.data
    : { autoCollect: true, theme: 'system', showNotifications: true };

  const profile = profileResult.data;
  const existingVideos = profile?.videos ?? [];
  const existingSession = existingSessionResult?.ok ? existingSessionResult.data : null;
  const sameProfile = existingSession?.username === username;

  let nextStatus: CollectorStatus = 'idle';
  if (sameProfile && existingSession) {
    if (existingSession.status === 'paused') {
      nextStatus = 'paused';
    } else if (existingSession.status === 'collecting' && settings.autoCollect) {
      nextStatus = 'collecting';
    }
  }

  const nextStats: CollectorStats = {
    totalCollected: profile?.totalVideos ?? 0,
    newlyCollected: sameProfile ? (existingSession?.stats.newlyCollected ?? 0) : 0,
    duplicateSkipped: sameProfile ? (existingSession?.stats.duplicateSkipped ?? 0) : 0,
    missingThumbnail: countMissingThumbnails(existingVideos),
  };

  let savedSession: CollectorSessionState | null = null;
  if (tabId !== null) {
    const nextSession = createSessionState(tabId, {
      username,
      profileUrl,
      status: nextStatus,
      stats: nextStats,
      autoCollect: settings.autoCollect,
      lastScanAt: sameProfile ? (existingSession?.lastScanAt ?? null) : null,
      lastError: null,
    });
    const setResult = await setTabSessionState(tabId, nextSession);
    savedSession = setResult.ok ? setResult.data : nextSession;
    await updateBadgeForSession(tabId, savedSession);
  }

  await broadcastStateChanged({
    session: savedSession,
    username,
  });

  return {
    ok: true,
    data: {
      session: savedSession,
      profile,
      existingVideos,
      settings,
    },
  };
}

async function handleCollectorStarted(
  message: CollectorStartedMessage,
  sender: chrome.runtime.MessageSender
): Promise<MessageResponse<{ session: CollectorSessionState | null }>> {
  const parsedFromUrl = parseTikTokProfileUrl(message.payload.profileUrl);
  const username =
    normalizeUsername(message.payload.username) || parsedFromUrl?.username || '';
  if (!username) {
    return {
      ok: false,
      error: 'Invalid username for COLLECTOR_STARTED.',
      code: 'INVALID_DATA',
    };
  }

  const profileUrl = parsedFromUrl?.profileUrl ?? `${TIKTOK_ORIGIN}/@${username}`;
  const tabId = await resolveTargetTabId(message.payload.tabId, sender);

  const [profileResult, settingsResult, existingSessionResult] = await Promise.all([
    getProfile(username),
    getSettings(),
    tabId !== null ? getTabSessionState(tabId) : Promise.resolve(null),
  ]);

  const profile = profileResult.ok ? profileResult.data : null;
  const existingSession = existingSessionResult?.ok ? existingSessionResult.data : null;
  const sameProfile = existingSession?.username === username;
  const autoCollect =
    typeof message.payload.autoCollect === 'boolean'
      ? message.payload.autoCollect
      : settingsResult.ok
        ? settingsResult.data.autoCollect
        : true;

  const stats: CollectorStats = {
    totalCollected: profile?.totalVideos ?? (sameProfile ? existingSession?.stats.totalCollected ?? 0 : 0),
    newlyCollected: sameProfile ? (existingSession?.stats.newlyCollected ?? 0) : 0,
    duplicateSkipped: sameProfile ? (existingSession?.stats.duplicateSkipped ?? 0) : 0,
    missingThumbnail: profile
      ? countMissingThumbnails(profile.videos)
      : sameProfile
        ? (existingSession?.stats.missingThumbnail ?? 0)
        : 0,
  };

  let savedSession: CollectorSessionState | null = null;
  if (tabId !== null) {
    const nextSession = createSessionState(tabId, {
      username,
      profileUrl,
      status: 'collecting',
      stats,
      autoCollect,
      lastScanAt: message.payload.startedAt ?? Date.now(),
      lastError: null,
    });
    const setResult = await setTabSessionState(tabId, nextSession);
    savedSession = setResult.ok ? setResult.data : nextSession;
    await updateBadgeForSession(tabId, savedSession);
  }

  await broadcastStateChanged({
    session: savedSession,
    username,
  });

  return { ok: true, data: { session: savedSession } };
}

async function handlePauseOrResume(
  message: CollectorPausedMessage | CollectorResumedMessage,
  sender: chrome.runtime.MessageSender,
  targetStatus: 'paused' | 'collecting'
): Promise<MessageResponse<{ session: CollectorSessionState | null }>> {
  const fromContentScript = isValidTabId(sender.tab?.id);
  const tabId = await resolveTargetTabId(message.payload.tabId, sender);

  const existingSessionResult =
    tabId !== null ? await getTabSessionState(tabId) : null;
  const existingSession = existingSessionResult?.ok ? existingSessionResult.data : null;

  let normalizedUsername =
    (typeof message.payload.username === 'string'
      ? normalizeUsername(message.payload.username)
      : '') ||
    existingSession?.username ||
    null;

  if (!normalizedUsername && tabId !== null) {
    const tab = await getTabById(tabId);
    const parsed = typeof tab?.url === 'string' ? parseTikTokProfileUrl(tab.url) : null;
    if (parsed) {
      normalizedUsername = parsed.username;
    }
  }

  let savedSession: CollectorSessionState | null = null;
  if (tabId !== null) {
    const nextSession = createSessionState(tabId, {
      ...(existingSession ?? {}),
      tabId,
      username: normalizedUsername,
      profileUrl:
        existingSession?.profileUrl ??
        (normalizedUsername ? `${TIKTOK_ORIGIN}/@${normalizedUsername}` : null),
      status: normalizedUsername ? targetStatus : (existingSession?.status ?? 'unsupported'),
      lastError: targetStatus === 'collecting' ? null : (existingSession?.lastError ?? null),
    });

    const setResult = await setTabSessionState(tabId, nextSession);
    savedSession = setResult.ok ? setResult.data : nextSession;
    await updateBadgeForSession(tabId, savedSession);

    if (!fromContentScript) {
      await sendTabMessage(tabId, message);
    }
  }

  await broadcastStateChanged({
    session: savedSession,
    username: normalizedUsername,
  });

  return { ok: true, data: { session: savedSession } };
}

async function handleVideoBatch(
  message: VideoDiscoveredMessage | VideoUpdatedMessage,
  sender: chrome.runtime.MessageSender
): Promise<MessageResponse<VideoBatchResponse>> {
  const parsedFromUrl = parseTikTokProfileUrl(message.payload.profileUrl);
  const username =
    normalizeUsername(message.payload.username) || parsedFromUrl?.username || '';
  if (!username) {
    return {
      ok: false,
      error: `Invalid username for ${message.type}.`,
      code: 'INVALID_DATA',
    };
  }

  if (!Array.isArray(message.payload.videos)) {
    return {
      ok: false,
      error: `${message.type} payload.videos must be an array.`,
      code: 'INVALID_DATA',
    };
  }

  const profileUrl = parsedFromUrl?.profileUrl ?? `${TIKTOK_ORIGIN}/@${username}`;
  const tabId = await resolveTargetTabId(message.payload.tabId, sender);

  // Persist directly via storage.ts write lock so Service Worker termination
  // between batches never drops discovered or updated videos.
  const upsertResult = await upsertVideosBatch(
    username,
    profileUrl,
    message.payload.videos
  );

  if (!upsertResult.ok) {
    const isQuota = upsertResult.code === 'QUOTA_EXCEEDED';
    await safeAppendDiagnostic('error', `Failed to save videos (${upsertResult.code}).`, {
      username,
      details: upsertResult.error,
    });

    if (tabId !== null) {
      const existingResult = await getTabSessionState(tabId);
      const existing = existingResult.ok ? existingResult.data : null;
      const matchesTab = !existing || existing.username === username;
      if (matchesTab) {
        const errorSession = createSessionState(tabId, {
          ...(existing ?? {}),
          tabId,
          username,
          profileUrl,
          status: 'error',
          lastError: isQuota
            ? 'Storage quota exceeded. Export and clear old profiles to continue collecting.'
            : upsertResult.error,
        });
        const savedError = await setTabSessionState(tabId, errorSession);
        const finalErrorSession = savedError.ok ? savedError.data : errorSession;
        await updateBadgeForSession(tabId, finalErrorSession);
        await broadcastStateChanged({
          session: finalErrorSession,
          username,
        });
      }
    }

    return { ok: false, error: upsertResult.error, code: upsertResult.code };
  }

  const batchResult = upsertResult.data;
  let savedSession: CollectorSessionState | null = null;
  let updatedTabSession = false;

  if (tabId !== null) {
    const existingResult = await getTabSessionState(tabId);
    const existing = existingResult.ok ? existingResult.data : null;
    const matchesTab = !existing || existing.username === username;

    if (matchesTab) {
      const sameProfile = existing?.username === username;
      const preservedStatus: CollectorStatus =
        existing?.status === 'paused'
          ? 'paused'
          : existing?.status === 'idle' && !existing.autoCollect
            ? 'idle'
            : 'collecting';

      const nextStats: CollectorStats = {
        totalCollected: batchResult.profile.totalVideos,
        newlyCollected:
          (sameProfile ? (existing?.stats.newlyCollected ?? 0) : 0) +
          batchResult.newlyAdded,
        duplicateSkipped:
          (sameProfile ? (existing?.stats.duplicateSkipped ?? 0) : 0) +
          batchResult.duplicateSkipped,
        missingThumbnail: batchResult.missingThumbnail,
      };

      const nextSession = createSessionState(tabId, {
        username,
        profileUrl,
        status: preservedStatus,
        stats: nextStats,
        autoCollect: existing?.autoCollect ?? true,
        lastScanAt: Date.now(),
        lastError: null,
      });

      const setResult = await setTabSessionState(tabId, nextSession);
      savedSession = setResult.ok ? setResult.data : nextSession;
      updatedTabSession = true;
      await updateBadgeForSession(tabId, savedSession);
    } else {
      // Stale batch arrived after the tab navigated to another profile or non-profile URL.
      // Preserve the active tab's current session and badge untouched.
      savedSession = existing;
    }
  }

  await broadcastStateChanged({
    session: savedSession,
    profilesUpdated: batchResult.newlyAdded > 0 || batchResult.updated > 0,
    username: updatedTabSession ? username : (savedSession?.username ?? username),
  });

  return {
    ok: true,
    data: {
      ...batchResult,
      session: savedSession,
    },
  };
}

async function handleCollectorStats(
  message: CollectorStatsMessage,
  sender: chrome.runtime.MessageSender
): Promise<MessageResponse<{ session: CollectorSessionState | null }>> {
  const tabId = await resolveTargetTabId(message.payload.tabId, sender);
  let savedSession: CollectorSessionState | null = null;

  const normalizedUsername =
    typeof message.payload.username === 'string'
      ? normalizeUsername(message.payload.username) || null
      : null;

  if (tabId !== null) {
    const existingResult = await getTabSessionState(tabId);
    const existing = existingResult.ok ? existingResult.data : null;
    const username = normalizedUsername ?? existing?.username ?? null;
    const parsedFromUrl =
      typeof message.payload.profileUrl === 'string'
        ? parseTikTokProfileUrl(message.payload.profileUrl)
        : null;

    // Keep handleVideoBatch authoritative for totalCollected, newlyCollected, and
    // missingThumbnail on the active profile so cumulative content stats never double-count.
    const sameProfile = Boolean(existing && username && existing.username === username);
    const mergedStats: CollectorStats =
      sameProfile && existing
        ? {
            totalCollected: existing.stats.totalCollected,
            newlyCollected: existing.stats.newlyCollected,
            duplicateSkipped: message.payload.stats.duplicateSkipped,
            missingThumbnail: existing.stats.missingThumbnail,
          }
        : {
            ...createEmptyStats(),
            ...message.payload.stats,
          };

    const nextSession = createSessionState(tabId, {
      username,
      profileUrl:
        parsedFromUrl?.profileUrl ??
        existing?.profileUrl ??
        (username ? `${TIKTOK_ORIGIN}/@${username}` : null),
      status: message.payload.status,
      stats: mergedStats,
      autoCollect: existing?.autoCollect ?? true,
      lastScanAt: message.payload.lastScanAt ?? existing?.lastScanAt ?? Date.now(),
      lastError: message.payload.status === 'error' ? (existing?.lastError ?? null) : null,
    });

    const setResult = await setTabSessionState(tabId, nextSession);
    savedSession = setResult.ok ? setResult.data : nextSession;
    await updateBadgeForSession(tabId, savedSession);
  }

  await broadcastStateChanged({
    session: savedSession,
    username: savedSession?.username ?? normalizedUsername,
  });

  return { ok: true, data: { session: savedSession } };
}

async function handleGetCurrentProfile(
  message: GetCurrentProfileMessage
): Promise<MessageResponse<CurrentProfileSnapshot>> {
  let tab: chrome.tabs.Tab | null = null;

  if (isValidTabId(message.payload?.tabId)) {
    tab = await getTabById(message.payload.tabId);
  } else {
    tab = await queryActiveTab();
  }

  const tabId = isValidTabId(tab?.id)
    ? tab.id
    : isValidTabId(message.payload?.tabId)
      ? message.payload.tabId
      : null;
  const url = typeof tab?.url === 'string' ? tab.url : null;
  const parsedProfile = url ? parseTikTokProfileUrl(url) : null;
  const isTikTokProfile = parsedProfile !== null;

  const sessionResult = tabId !== null ? await getTabSessionState(tabId) : null;
  const storedSession = sessionResult?.ok ? sessionResult.data : null;

  let profile: ProfileData | null = null;
  let matchedSession: CollectorSessionState | null = null;
  let isConnected = false;

  if (parsedProfile) {
    const profileResult = await getProfile(parsedProfile.username);
    if (profileResult.ok) {
      profile = profileResult.data;
    }

    if (
      storedSession &&
      storedSession.username === parsedProfile.username &&
      storedSession.status !== 'unsupported'
    ) {
      matchedSession = storedSession;
      isConnected = true;
    } else {
      matchedSession = storedSession?.username === parsedProfile.username ? storedSession : null;
      isConnected = false;
    }
  } else if (storedSession) {
    matchedSession = storedSession.status === 'unsupported' ? storedSession : null;
  }

  return {
    ok: true,
    data: {
      tabId,
      url,
      isTikTokProfile,
      isConnected,
      session: matchedSession,
      profile,
    },
  };
}

async function handleGetProfileVideos(
  message: GetProfileVideosMessage
): Promise<
  MessageResponse<ProfileVideosResponse & { profiles?: ProfileSummary[] }>
> {
  const rawUsername = message.payload?.username;
  if (typeof rawUsername !== 'string' || !rawUsername.trim()) {
    const summariesResult = await getProfileSummaries();
    if (!summariesResult.ok) {
      return { ok: false, error: summariesResult.error, code: summariesResult.code };
    }
    return {
      ok: true,
      data: {
        profile: null,
        videos: [],
        totalCount: 0,
        filteredCount: 0,
        profiles: summariesResult.data,
      },
    };
  }

  const profileResult = await getProfile(rawUsername);
  if (!profileResult.ok) {
    return { ok: false, error: profileResult.error, code: profileResult.code };
  }

  const profile = profileResult.data;
  if (!profile) {
    return {
      ok: true,
      data: {
        profile: null,
        videos: [],
        totalCount: 0,
        filteredCount: 0,
      },
    };
  }

  const filteredVideos = filterAndSortVideos(profile.videos, {
    search: message.payload.search,
    filter: message.payload.filter,
    sort: message.payload.sort,
  });

  return {
    ok: true,
    data: {
      profile,
      videos: filteredVideos,
      totalCount: profile.videos.length,
      filteredCount: filteredVideos.length,
    },
  };
}

async function handleGetAllProfiles(): Promise<MessageResponse<AllProfilesResponse>> {
  const result = await getProfileSummaries();
  if (!result.ok) {
    return { ok: false, error: result.error, code: result.code };
  }
  return { ok: true, data: { profiles: result.data } };
}

async function handleGetSettings(): Promise<MessageResponse<SettingsResponse>> {
  const result = await getSettings();
  if (!result.ok) {
    return { ok: false, error: result.error, code: result.code };
  }
  return { ok: true, data: { settings: result.data } };
}

async function handleUpdateSettings(
  message: UpdateSettingsMessage
): Promise<MessageResponse<SettingsResponse>> {
  const result = await saveSettings(message.payload);
  if (!result.ok) {
    return { ok: false, error: result.error, code: result.code };
  }

  const nextSettings = result.data;

  // Keep persisted tab sessions' autoCollect flag in sync.
  const allSessionsResult = await getAllTabSessionStates();
  if (allSessionsResult.ok) {
    for (const [tabKey, session] of Object.entries(allSessionsResult.data)) {
      const tabId = Number(tabKey);
      if (isValidTabId(tabId) && session.autoCollect !== nextSettings.autoCollect) {
        await setTabSessionState(tabId, {
          ...session,
          autoCollect: nextSettings.autoCollect,
        });
      }
    }
  }

  await broadcastToTikTokTabs({
    type: 'UPDATE_SETTINGS',
    payload: nextSettings,
  });

  const activeTab = await queryActiveTab();
  const activeSessionResult = isValidTabId(activeTab?.id)
    ? await getTabSessionState(activeTab.id)
    : null;
  const activeSession = activeSessionResult?.ok ? activeSessionResult.data : null;

  await broadcastStateChanged({
    session: activeSession,
    settingsUpdated: true,
  });

  return { ok: true, data: { settings: nextSettings } };
}

async function handleExportRequest(
  message: ExportRequestMessage
): Promise<MessageResponse<ExportRequestResponse & { byteSize: number }>> {
  const username = normalizeUsername(message.payload.username);
  if (!username) {
    return {
      ok: false,
      error: 'Invalid username for export.',
      code: 'INVALID_DATA',
    };
  }

  const profileResult = await getProfile(username);
  if (!profileResult.ok) {
    return { ok: false, error: profileResult.error, code: profileResult.code };
  }

  const profile = profileResult.data;
  if (!profile) {
    return {
      ok: false,
      error: `No collected videos found for @${username}.`,
      code: 'NOT_FOUND',
    };
  }

  const videos = filterAndSortVideos(profile.videos, {
    search: message.payload.search,
    filter: message.payload.filter,
    sort: message.payload.sort,
  });

  const exportFile = generateExportFile(message.payload.format, {
    username: profile.username,
    profileUrl: profile.profileUrl,
    videos,
  });

  return {
    ok: true,
    data: {
      filename: exportFile.filename,
      mimeType: exportFile.mimeType,
      content: exportFile.content,
      count: videos.length,
      byteSize: exportFile.byteSize,
    },
  };
}

async function handleClearProfile(
  message: ClearProfileMessage
): Promise<MessageResponse<ClearDataResponse>> {
  const username = normalizeUsername(message.payload.username);
  if (!username) {
    return {
      ok: false,
      error: 'Invalid username for CLEAR_PROFILE.',
      code: 'INVALID_DATA',
    };
  }

  const clearResult = await clearProfile(username);
  if (!clearResult.ok) {
    return { ok: false, error: clearResult.error, code: clearResult.code };
  }

  const activeTab = await queryActiveTab();
  const activeTabId = isValidTabId(activeTab?.id) ? activeTab.id : null;
  let affectedSession: CollectorSessionState | null = null;
  const allSessionsResult = await getAllTabSessionStates();
  if (allSessionsResult.ok) {
    for (const [tabKey, session] of Object.entries(allSessionsResult.data)) {
      const tabId = Number(tabKey);
      if (!isValidTabId(tabId)) continue;

      if (session.username !== username) {
        if (tabId === activeTabId) {
          affectedSession = session;
        }
        continue;
      }

      const resetSession = createSessionState(tabId, {
        ...session,
        tabId,
        stats: createEmptyStats(),
        status: session.status === 'paused' ? 'paused' : 'idle',
        lastScanAt: null,
        lastError: null,
      });
      const saved = await setTabSessionState(tabId, resetSession);
      const finalSession = saved.ok ? saved.data : resetSession;
      if (tabId === activeTabId || affectedSession === null) {
        affectedSession = finalSession;
      }
      await updateBadgeForSession(tabId, finalSession);
      await sendTabMessage(tabId, {
        type: 'CLEAR_PROFILE',
        payload: { username },
      });
    }
  }

  await broadcastStateChanged({
    session: affectedSession,
    profilesUpdated: true,
    username,
  });

  return {
    ok: true,
    data: {
      cleared: clearResult.data,
      username,
    },
  };
}

async function handleClearAllData(
  _message: ClearAllDataMessage
): Promise<MessageResponse<ClearDataResponse>> {
  const clearResult = await clearAllData();
  if (!clearResult.ok) {
    return { ok: false, error: clearResult.error, code: clearResult.code };
  }

  const activeTab = await queryActiveTab();
  const activeTabId = isValidTabId(activeTab?.id) ? activeTab.id : null;
  let activeResetSession: CollectorSessionState | null = null;

  const allSessionsResult = await getAllTabSessionStates();
  if (allSessionsResult.ok) {
    for (const [tabKey, session] of Object.entries(allSessionsResult.data)) {
      const tabId = Number(tabKey);
      if (!isValidTabId(tabId)) continue;

      const resetSession = createSessionState(tabId, {
        ...session,
        tabId,
        stats: createEmptyStats(),
        status: session.username ? 'idle' : 'unsupported',
        lastScanAt: null,
        lastError: null,
      });
      const saved = await setTabSessionState(tabId, resetSession);
      if (tabId === activeTabId) {
        activeResetSession = saved.ok ? saved.data : resetSession;
      }
      await clearBadge(tabId);
    }
  }

  await clearBadge();
  await broadcastToTikTokTabs({ type: 'CLEAR_ALL_DATA' });
  await broadcastStateChanged({
    session: activeResetSession,
    profilesUpdated: true,
    username: null,
  });

  return {
    ok: true,
    data: { cleared: clearResult.data },
  };
}

async function handleDiagnosticLog(
  message: DiagnosticLogMessage
): Promise<MessageResponse<DiagnosticLogResponse>> {
  const result = await appendDiagnostic(message.payload);
  if (!result.ok) {
    return { ok: false, error: result.error, code: result.code };
  }
  return {
    ok: true,
    data: {
      logged: true,
      count: result.data.length,
    },
  };
}

/**
 * Central async message dispatcher for all extension message types.
 */
export async function dispatchMessage(
  message: ExtensionMessage,
  sender: chrome.runtime.MessageSender
): Promise<MessageResponse<unknown>> {
  if (!message || typeof message !== 'object' || typeof message.type !== 'string') {
    return {
      ok: false,
      error: 'Malformed extension message.',
      code: 'INVALID_DATA',
    };
  }

  switch (message.type) {
    case 'PROFILE_DETECTED':
      return handleProfileDetected(message, sender);
    case 'COLLECTOR_STARTED':
      return handleCollectorStarted(message, sender);
    case 'COLLECTOR_PAUSED':
      return handlePauseOrResume(message, sender, 'paused');
    case 'COLLECTOR_RESUMED':
      return handlePauseOrResume(message, sender, 'collecting');
    case 'VIDEO_DISCOVERED':
    case 'VIDEO_UPDATED':
      return handleVideoBatch(message, sender);
    case 'COLLECTOR_STATS':
      return handleCollectorStats(message, sender);
    case 'GET_CURRENT_PROFILE':
      return handleGetCurrentProfile(message);
    case 'GET_PROFILE_VIDEOS':
      return handleGetProfileVideos(message);
    case 'GET_ALL_PROFILES':
      return handleGetAllProfiles();
    case 'GET_SETTINGS':
      return handleGetSettings();
    case 'UPDATE_SETTINGS':
      return handleUpdateSettings(message);
    case 'EXPORT_REQUEST':
      return handleExportRequest(message);
    case 'CLEAR_PROFILE':
      return handleClearProfile(message);
    case 'CLEAR_ALL_DATA':
      return handleClearAllData(message);
    case 'DIAGNOSTIC_LOG':
      return handleDiagnosticLog(message);
    case 'STATE_CHANGED':
      return { ok: true, data: { acknowledged: true } };
    default: {
      const exhaustiveCheck: never = message;
      return {
        ok: false,
        error: `Unsupported message type: ${String((exhaustiveCheck as { type?: unknown }).type)}`,
        code: 'UNKNOWN_MESSAGE',
      };
    }
  }
}

// --- Service Worker Lifecycle Handlers ---

export async function handleInstalled(
  details: chrome.runtime.InstalledDetails
): Promise<void> {
  const result = await getStorageSchema();
  if (!result.ok) {
    return;
  }

  await safeAppendDiagnostic(
    'info',
    `Extension ${details.reason} (schema v${result.data.schemaVersion}).`
  );
}

export async function handleStartup(): Promise<void> {
  await getStorageSchema();
  const activeTab = await queryActiveTab();
  if (isValidTabId(activeTab?.id)) {
    await syncBadgeForTab(activeTab.id);
  }
}

export async function handleTabRemoved(tabId: number): Promise<void> {
  if (!isValidTabId(tabId)) return;
  await removeTabSessionState(tabId);
}

export async function handleTabUpdated(
  tabId: number,
  changeInfo: chrome.tabs.TabChangeInfo,
  tab: chrome.tabs.Tab
): Promise<void> {
  if (!isValidTabId(tabId)) return;

  if (typeof changeInfo.url === 'string') {
    const parsed = parseTikTokProfileUrl(changeInfo.url);
    if (!parsed) {
      const unsupportedSession = createSessionState(tabId, {
        username: null,
        profileUrl: null,
        status: 'unsupported',
        stats: createEmptyStats(),
        lastScanAt: null,
        lastError: null,
      });
      await setTabSessionState(tabId, unsupportedSession);
      await clearBadge(tabId);
      await broadcastStateChanged({
        session: unsupportedSession,
        username: null,
      });
      return;
    }

    const existingResult = await getTabSessionState(tabId);
    const existing = existingResult.ok ? existingResult.data : null;
    if (existing?.username !== parsed.username) {
      const [profileResult, settingsResult] = await Promise.all([
        getProfile(parsed.username),
        getSettings(),
      ]);
      const profile = profileResult.ok ? profileResult.data : null;
      const autoCollect = settingsResult.ok ? settingsResult.data.autoCollect : true;

      const switchedSession = createSessionState(tabId, {
        username: parsed.username,
        profileUrl: parsed.profileUrl,
        status: 'idle',
        stats: {
          totalCollected: profile?.totalVideos ?? 0,
          newlyCollected: 0,
          duplicateSkipped: 0,
          missingThumbnail: profile ? countMissingThumbnails(profile.videos) : 0,
        },
        autoCollect,
        lastScanAt: null,
        lastError: null,
      });

      const saved = await setTabSessionState(tabId, switchedSession);
      const finalSession = saved.ok ? saved.data : switchedSession;
      await updateBadgeForSession(tabId, finalSession);
      await broadcastStateChanged({
        session: finalSession,
        username: parsed.username,
      });
    }
    return;
  }

  // On page reload, preserve persisted profile data in chrome.storage.local
  // and reset transient active connection flag until content script re-registers.
  if (changeInfo.status === 'loading') {
    const currentUrl = typeof tab.url === 'string' ? tab.url : '';
    const existingResult = await getTabSessionState(tabId);
    const existing = existingResult.ok ? existingResult.data : null;
    if (!existing) return;

    const parsed = currentUrl ? parseTikTokProfileUrl(currentUrl) : null;
    if (existing.status === 'collecting' || (parsed && existing.username === parsed.username)) {
      const reloadedSession = createSessionState(tabId, {
        ...existing,
        tabId,
        status: existing.status === 'paused' ? 'paused' : 'idle',
        lastError: null,
      });
      await setTabSessionState(tabId, reloadedSession);
      await updateBadgeForSession(tabId, reloadedSession);
    }
  }
}

export async function handleTabActivated(
  activeInfo: chrome.tabs.TabActiveInfo
): Promise<void> {
  if (!isValidTabId(activeInfo.tabId)) return;
  await syncBadgeForTab(activeInfo.tabId);
}
