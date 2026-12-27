import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_SETTINGS,
  MAX_DIAGNOSTIC_LOGS,
  STORAGE_KEYS,
  TIKTOK_ORIGIN,
  TIMING,
} from './constants';
import type {
  CollectedVideo,
  CollectorSessionState,
  DiagnosticLogEntry,
  ExtensionSettings,
  ProfileData,
  ProfileSummary,
  StorageErrorCode,
  StorageResult,
  StorageSchema,
  ThemeMode,
  UpsertVideosBatchResult,
  VideoSource,
} from './types';
import {
  computeVideoStatus,
  mergeVideoRecord,
  normalizeUsername,
  normalizeVideoUrl,
  sanitizeThumbnailUrl,
  truncateCaption,
} from './utils';

const VALID_THEMES: ReadonlySet<ThemeMode> = new Set(['system', 'light', 'dark']);
const VALID_SOURCES: ReadonlySet<VideoSource> = new Set([
  'dom_initial',
  'dom_mutation',
  'dom_scroll',
  'manual_scan',
  'background_sync',
]);

// Internal async write mutex to prevent read-modify-write races across concurrent flushes.
let writeQueueTail: Promise<void> = Promise.resolve();

async function withWriteLock<T>(operation: () => Promise<T>): Promise<T> {
  const previous = writeQueueTail;
  let release!: () => void;
  writeQueueTail = new Promise<void>((resolve) => {
    release = resolve;
  });

  await previous;
  try {
    return await operation();
  } finally {
    release();
  }
}

export function isStorageAvailable(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.storage !== 'undefined' &&
    typeof chrome.storage.local !== 'undefined'
  );
}

function getSessionStorageArea(): chrome.storage.StorageArea | null {
  if (typeof chrome === 'undefined' || typeof chrome.storage === 'undefined') {
    return null;
  }
  if (chrome.storage.session) {
    return chrome.storage.session;
  }
  // Fallback for environments (e.g. unit tests) that only mock chrome.storage.local.
  if (chrome.storage.local) {
    return chrome.storage.local;
  }
  return null;
}

function isQuotaError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  const lower = message.toLowerCase();
  return (
    lower.includes('quota') ||
    lower.includes('resource::kquota') ||
    lower.includes('max_bytes') ||
    lower.includes('storage limit')
  );
}

function toStorageFailure<T>(
  error: unknown,
  fallbackCode: StorageErrorCode = 'UNKNOWN'
): StorageResult<T> {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : 'Unknown storage error';
  const code: StorageErrorCode = isQuotaError(error) ? 'QUOTA_EXCEEDED' : fallbackCode;
  return { ok: false, error: message, code };
}

function validateSettings(raw: unknown): ExtensionSettings {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const autoCollect =
    typeof input.autoCollect === 'boolean'
      ? input.autoCollect
      : DEFAULT_SETTINGS.autoCollect;
  const theme: ThemeMode =
    typeof input.theme === 'string' && VALID_THEMES.has(input.theme as ThemeMode)
      ? (input.theme as ThemeMode)
      : DEFAULT_SETTINGS.theme;
  const showNotifications =
    typeof input.showNotifications === 'boolean'
      ? input.showNotifications
      : DEFAULT_SETTINGS.showNotifications;

  return { autoCollect, theme, showNotifications };
}

function validateVideo(raw: unknown, fallbackUsername = ''): CollectedVideo | null {
  if (!raw || typeof raw !== 'object') return null;
  const input = raw as Record<string, unknown>;

  const rawVideoId = typeof input.videoId === 'string' ? input.videoId.trim() : '';
  if (!/^\d+$/.test(rawVideoId)) {
    return null;
  }

  const username =
    normalizeUsername(typeof input.username === 'string' ? input.username : '') ||
    normalizeUsername(fallbackUsername);
  if (!username) {
    return null;
  }

  const videoUrl = normalizeVideoUrl(
    typeof input.videoUrl === 'string' ? input.videoUrl : null,
    username,
    rawVideoId
  );
  if (!videoUrl) {
    return null;
  }

  const thumbnailUrl = sanitizeThumbnailUrl(
    typeof input.thumbnailUrl === 'string' ? input.thumbnailUrl : null
  );
  const caption = truncateCaption(
    typeof input.caption === 'string' ? input.caption : ''
  );
  const collectedAt =
    typeof input.collectedAt === 'number' &&
    Number.isFinite(input.collectedAt) &&
    input.collectedAt > 0
      ? input.collectedAt
      : Date.now();
  const updatedAt =
    typeof input.updatedAt === 'number' &&
    Number.isFinite(input.updatedAt) &&
    input.updatedAt > 0
      ? input.updatedAt
      : undefined;
  const source: VideoSource =
    typeof input.source === 'string' && VALID_SOURCES.has(input.source as VideoSource)
      ? (input.source as VideoSource)
      : 'dom_initial';

  const video: CollectedVideo = {
    videoId: rawVideoId,
    username,
    videoUrl,
    thumbnailUrl,
    caption,
    collectedAt,
    source,
    status: computeVideoStatus(thumbnailUrl),
  };

  if (updatedAt !== undefined) {
    video.updatedAt = updatedAt;
  }

  return video;
}

function dedupeVideos(rawVideos: unknown, fallbackUsername: string): CollectedVideo[] {
  if (!Array.isArray(rawVideos)) return [];
  const videoMap = new Map<string, CollectedVideo>();

  for (const item of rawVideos) {
    const validated = validateVideo(item, fallbackUsername);
    if (!validated) continue;

    const existing = videoMap.get(validated.videoId);
    if (existing) {
      const { merged } = mergeVideoRecord(existing, validated);
      videoMap.set(validated.videoId, merged);
    } else {
      videoMap.set(validated.videoId, validated);
    }
  }

  return Array.from(videoMap.values()).sort((a, b) => b.collectedAt - a.collectedAt);
}

function validateProfileData(rawKey: string, rawProfile: unknown): ProfileData | null {
  if (!rawProfile || typeof rawProfile !== 'object') return null;
  const input = rawProfile as Record<string, unknown>;

  const username =
    normalizeUsername(typeof input.username === 'string' ? input.username : '') ||
    normalizeUsername(rawKey);
  if (!username) return null;

  const videos = dedupeVideos(input.videos, username);
  const timestamps = videos.map((v) => v.collectedAt);
  const now = Date.now();

  const firstCollectedAt =
    typeof input.firstCollectedAt === 'number' && Number.isFinite(input.firstCollectedAt) && input.firstCollectedAt > 0
      ? timestamps.length > 0
        ? Math.min(input.firstCollectedAt, ...timestamps)
        : input.firstCollectedAt
      : timestamps.length > 0
        ? Math.min(...timestamps)
        : now;

  const lastCollectedAt =
    typeof input.lastCollectedAt === 'number' && Number.isFinite(input.lastCollectedAt) && input.lastCollectedAt > 0
      ? timestamps.length > 0
        ? Math.max(input.lastCollectedAt, ...timestamps)
        : input.lastCollectedAt
      : timestamps.length > 0
        ? Math.max(...timestamps)
        : now;

  const profileUrl = `${TIKTOK_ORIGIN}/@${username}`;

  return {
    username,
    profileUrl,
    totalVideos: videos.length,
    firstCollectedAt,
    lastCollectedAt,
    videos,
  };
}

function validateDiagnostics(raw: unknown): DiagnosticLogEntry[] {
  if (!Array.isArray(raw)) return [];
  const validLevels = new Set(['info', 'warn', 'error']);
  const validSources = new Set(['content', 'background', 'popup', 'storage']);

  const entries: DiagnosticLogEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const entry = item as Record<string, unknown>;
    if (typeof entry.message !== 'string' || !entry.message.trim()) continue;

    const id =
      typeof entry.id === 'string' && entry.id.trim()
        ? entry.id.trim()
        : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const timestamp =
      typeof entry.timestamp === 'number' && Number.isFinite(entry.timestamp)
        ? entry.timestamp
        : Date.now();
    const level =
      typeof entry.level === 'string' && validLevels.has(entry.level)
        ? (entry.level as DiagnosticLogEntry['level'])
        : 'info';
    const source =
      typeof entry.source === 'string' && validSources.has(entry.source)
        ? (entry.source as DiagnosticLogEntry['source'])
        : 'background';

    const validated: DiagnosticLogEntry = {
      id,
      timestamp,
      level,
      source,
      message: entry.message.trim().slice(0, 400),
    };

    if (typeof entry.username === 'string' && entry.username.trim()) {
      validated.username = normalizeUsername(entry.username) || entry.username.trim();
    }
    if (typeof entry.details === 'string' && entry.details.trim()) {
      validated.details = entry.details.trim().slice(0, 1000);
    }

    entries.push(validated);
  }

  return entries.slice(-MAX_DIAGNOSTIC_LOGS);
}

/**
 * Migrates raw/legacy chrome.storage.local contents into a valid StorageSchema
 * at `CURRENT_SCHEMA_VERSION`. Deduplicates videos by `videoId` via Map.
 */
export function migrateSchema(raw: unknown): StorageSchema {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const rawProfiles =
    input.profiles && typeof input.profiles === 'object'
      ? (input.profiles as Record<string, unknown>)
      : {};

  const profiles: Record<string, ProfileData> = {};
  for (const [key, value] of Object.entries(rawProfiles)) {
    const profile = validateProfileData(key, value);
    if (!profile) continue;

    const existing = profiles[profile.username];
    if (!existing) {
      profiles[profile.username] = profile;
      continue;
    }

    // Merge if two differently cased keys normalized to the same username
    const mergedMap = new Map<string, CollectedVideo>();
    for (const v of existing.videos) {
      mergedMap.set(v.videoId, v);
    }
    for (const v of profile.videos) {
      const prev = mergedMap.get(v.videoId);
      mergedMap.set(v.videoId, prev ? mergeVideoRecord(prev, v).merged : v);
    }
    const mergedVideos = Array.from(mergedMap.values()).sort(
      (a, b) => b.collectedAt - a.collectedAt
    );
    profiles[profile.username] = {
      username: profile.username,
      profileUrl: `${TIKTOK_ORIGIN}/@${profile.username}`,
      totalVideos: mergedVideos.length,
      firstCollectedAt: Math.min(existing.firstCollectedAt, profile.firstCollectedAt),
      lastCollectedAt: Math.max(existing.lastCollectedAt, profile.lastCollectedAt),
      videos: mergedVideos,
    };
  }

  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    profiles,
    settings: validateSettings(input.settings),
    diagnostics: validateDiagnostics(input.diagnostics),
  };
}

async function readLocalSchemaRaw(): Promise<StorageSchema> {
  const raw = await chrome.storage.local.get([
    STORAGE_KEYS.schemaVersion,
    STORAGE_KEYS.profiles,
    STORAGE_KEYS.settings,
    STORAGE_KEYS.diagnostics,
  ]);

  const rawVersion =
    typeof raw[STORAGE_KEYS.schemaVersion] === 'number'
      ? (raw[STORAGE_KEYS.schemaVersion] as number)
      : 0;

  const migrated = migrateSchema(raw);
  if (rawVersion !== CURRENT_SCHEMA_VERSION) {
    await chrome.storage.local.set({
      [STORAGE_KEYS.schemaVersion]: CURRENT_SCHEMA_VERSION,
      [STORAGE_KEYS.profiles]: migrated.profiles,
      [STORAGE_KEYS.settings]: migrated.settings,
      [STORAGE_KEYS.diagnostics]: migrated.diagnostics ?? [],
    });
  }

  return migrated;
}

export async function getStorageSchema(): Promise<StorageResult<StorageSchema>> {
  if (!isStorageAvailable()) {
    return {
      ok: false,
      error: 'chrome.storage.local is unavailable.',
      code: 'STORAGE_UNAVAILABLE',
    };
  }

  try {
    const schema = await readLocalSchemaRaw();
    return { ok: true, data: schema };
  } catch (error) {
    return toStorageFailure(error);
  }
}

export async function getProfiles(): Promise<StorageResult<Record<string, ProfileData>>> {
  const schemaResult = await getStorageSchema();
  if (!schemaResult.ok) return schemaResult;
  return { ok: true, data: schemaResult.data.profiles };
}

export async function getProfileSummaries(): Promise<StorageResult<ProfileSummary[]>> {
  const profilesResult = await getProfiles();
  if (!profilesResult.ok) return profilesResult;

  const summaries: ProfileSummary[] = Object.values(profilesResult.data)
    .map((profile) => {
      let missingThumbnail = 0;
      for (const video of profile.videos) {
        if (video.status === 'missing_thumbnail' || !video.thumbnailUrl) {
          missingThumbnail += 1;
        }
      }
      return {
        username: profile.username,
        profileUrl: profile.profileUrl,
        totalVideos: profile.videos.length,
        withThumbnail: profile.videos.length - missingThumbnail,
        missingThumbnail,
        firstCollectedAt: profile.firstCollectedAt,
        lastCollectedAt: profile.lastCollectedAt,
      };
    })
    .sort((a, b) => b.lastCollectedAt - a.lastCollectedAt);

  return { ok: true, data: summaries };
}

export async function getProfile(username: string): Promise<StorageResult<ProfileData | null>> {
  const normalized = normalizeUsername(username);
  if (!normalized) {
    return {
      ok: false,
      error: 'Invalid TikTok username.',
      code: 'INVALID_DATA',
    };
  }

  const profilesResult = await getProfiles();
  if (!profilesResult.ok) return profilesResult;
  return { ok: true, data: profilesResult.data[normalized] ?? null };
}

/**
 * Validates, deduplicates via Map (keyed by videoId), merges upgrades (missing thumbnail
 * or richer caption), and persists a batch of videos for a profile.
 */
export async function upsertVideosBatch(
  username: string,
  profileUrl: string,
  videos: CollectedVideo[]
): Promise<StorageResult<UpsertVideosBatchResult>> {
  if (!isStorageAvailable()) {
    return {
      ok: false,
      error: 'chrome.storage.local is unavailable.',
      code: 'STORAGE_UNAVAILABLE',
    };
  }

  const normalizedUser = normalizeUsername(username);
  if (!normalizedUser) {
    return {
      ok: false,
      error: 'Cannot upsert videos: invalid username.',
      code: 'INVALID_DATA',
    };
  }

  if (!Array.isArray(videos)) {
    return {
      ok: false,
      error: 'Cannot upsert videos: batch must be an array.',
      code: 'INVALID_DATA',
    };
  }

  return withWriteLock(async () => {
    try {
      const schema = await readLocalSchemaRaw();
      const profiles = { ...schema.profiles };
      const now = Date.now();

      const canonicalProfileUrl =
        profileUrl.trim().startsWith('https://www.tiktok.com/@')
          ? `${TIKTOK_ORIGIN}/@${normalizedUser}`
          : `${TIKTOK_ORIGIN}/@${normalizedUser}`;

      const existingProfile = profiles[normalizedUser];
      const videoMap = new Map<string, CollectedVideo>();

      if (existingProfile) {
        for (const existingVideo of existingProfile.videos) {
          const validated = validateVideo(existingVideo, normalizedUser);
          if (validated) {
            videoMap.set(validated.videoId, validated);
          }
        }
      }

      let newlyAdded = 0;
      let updated = 0;
      let duplicateSkipped = 0;

      for (const candidate of videos) {
        const validated = validateVideo(candidate, normalizedUser);
        if (!validated) continue;

        const existing = videoMap.get(validated.videoId);
        if (!existing) {
          videoMap.set(validated.videoId, validated);
          newlyAdded += 1;
        } else {
          const mergeResult = mergeVideoRecord(existing, validated);
          if (mergeResult.updated) {
            videoMap.set(validated.videoId, mergeResult.merged);
            updated += 1;
          } else {
            duplicateSkipped += 1;
          }
        }
      }

      const mergedVideos = Array.from(videoMap.values()).sort(
        (a, b) => b.collectedAt - a.collectedAt
      );

      let missingThumbnail = 0;
      for (const v of mergedVideos) {
        if (v.status === 'missing_thumbnail' || !v.thumbnailUrl) {
          missingThumbnail += 1;
        }
      }

      const updatedProfile: ProfileData = {
        username: normalizedUser,
        profileUrl: canonicalProfileUrl,
        totalVideos: mergedVideos.length,
        firstCollectedAt: existingProfile
          ? existingProfile.firstCollectedAt
          : mergedVideos.length > 0
            ? Math.min(...mergedVideos.map((v) => v.collectedAt))
            : now,
        lastCollectedAt:
          newlyAdded > 0 || updated > 0 || !existingProfile
            ? now
            : existingProfile.lastCollectedAt,
        videos: mergedVideos,
      };

      if (newlyAdded > 0 || updated > 0 || !existingProfile) {
        profiles[normalizedUser] = updatedProfile;
        await chrome.storage.local.set({
          [STORAGE_KEYS.schemaVersion]: CURRENT_SCHEMA_VERSION,
          [STORAGE_KEYS.profiles]: profiles,
        });
      }

      return {
        ok: true,
        data: {
          profile: updatedProfile,
          newlyAdded,
          updated,
          duplicateSkipped,
          missingThumbnail,
        },
      };
    } catch (error) {
      return toStorageFailure(error);
    }
  });
}

export async function clearProfile(username: string): Promise<StorageResult<boolean>> {
  if (!isStorageAvailable()) {
    return {
      ok: false,
      error: 'chrome.storage.local is unavailable.',
      code: 'STORAGE_UNAVAILABLE',
    };
  }

  const normalizedUser = normalizeUsername(username);
  if (!normalizedUser) {
    return {
      ok: false,
      error: 'Invalid TikTok username.',
      code: 'INVALID_DATA',
    };
  }

  return withWriteLock(async () => {
    try {
      const schema = await readLocalSchemaRaw();
      if (!(normalizedUser in schema.profiles)) {
        return { ok: true, data: false };
      }

      const profiles = { ...schema.profiles };
      delete profiles[normalizedUser];

      await chrome.storage.local.set({
        [STORAGE_KEYS.schemaVersion]: CURRENT_SCHEMA_VERSION,
        [STORAGE_KEYS.profiles]: profiles,
      });

      return { ok: true, data: true };
    } catch (error) {
      return toStorageFailure(error);
    }
  });
}

export async function clearAllData(): Promise<StorageResult<boolean>> {
  if (!isStorageAvailable()) {
    return {
      ok: false,
      error: 'chrome.storage.local is unavailable.',
      code: 'STORAGE_UNAVAILABLE',
    };
  }

  return withWriteLock(async () => {
    try {
      const schema = await readLocalSchemaRaw();
      await chrome.storage.local.set({
        [STORAGE_KEYS.schemaVersion]: CURRENT_SCHEMA_VERSION,
        [STORAGE_KEYS.profiles]: {},
        [STORAGE_KEYS.settings]: schema.settings,
        [STORAGE_KEYS.diagnostics]: [],
      });
      return { ok: true, data: true };
    } catch (error) {
      return toStorageFailure(error);
    }
  });
}

export async function getSettings(): Promise<StorageResult<ExtensionSettings>> {
  const schemaResult = await getStorageSchema();
  if (!schemaResult.ok) return schemaResult;
  return { ok: true, data: schemaResult.data.settings };
}

export async function saveSettings(
  partial: Partial<ExtensionSettings>
): Promise<StorageResult<ExtensionSettings>> {
  if (!isStorageAvailable()) {
    return {
      ok: false,
      error: 'chrome.storage.local is unavailable.',
      code: 'STORAGE_UNAVAILABLE',
    };
  }

  return withWriteLock(async () => {
    try {
      const schema = await readLocalSchemaRaw();
      const nextSettings = validateSettings({
        ...schema.settings,
        ...partial,
      });

      await chrome.storage.local.set({
        [STORAGE_KEYS.schemaVersion]: CURRENT_SCHEMA_VERSION,
        [STORAGE_KEYS.settings]: nextSettings,
      });

      return { ok: true, data: nextSettings };
    } catch (error) {
      return toStorageFailure(error);
    }
  });
}

export async function getDiagnostics(): Promise<StorageResult<DiagnosticLogEntry[]>> {
  const schemaResult = await getStorageSchema();
  if (!schemaResult.ok) return schemaResult;
  return { ok: true, data: schemaResult.data.diagnostics ?? [] };
}

export async function appendDiagnostic(
  entry: Omit<DiagnosticLogEntry, 'id' | 'timestamp'> & {
    id?: string;
    timestamp?: number;
  }
): Promise<StorageResult<DiagnosticLogEntry[]>> {
  if (!isStorageAvailable()) {
    return {
      ok: false,
      error: 'chrome.storage.local is unavailable.',
      code: 'STORAGE_UNAVAILABLE',
    };
  }

  return withWriteLock(async () => {
    try {
      const schema = await readLocalSchemaRaw();
      const current = schema.diagnostics ?? [];
      const nextEntry: DiagnosticLogEntry = {
        id: entry.id ?? `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        timestamp: entry.timestamp ?? Date.now(),
        level: entry.level,
        source: entry.source,
        message: entry.message.trim().slice(0, 400),
      };

      if (entry.username) {
        nextEntry.username = normalizeUsername(entry.username) || entry.username;
      }
      if (entry.details) {
        nextEntry.details = entry.details.trim().slice(0, 1000);
      }

      const nextLogs = [...current, nextEntry].slice(-MAX_DIAGNOSTIC_LOGS);
      await chrome.storage.local.set({
        [STORAGE_KEYS.diagnostics]: nextLogs,
      });
      return { ok: true, data: nextLogs };
    } catch (error) {
      return toStorageFailure(error);
    }
  });
}

export async function clearDiagnostics(): Promise<StorageResult<boolean>> {
  if (!isStorageAvailable()) {
    return {
      ok: false,
      error: 'chrome.storage.local is unavailable.',
      code: 'STORAGE_UNAVAILABLE',
    };
  }

  return withWriteLock(async () => {
    try {
      await chrome.storage.local.set({
        [STORAGE_KEYS.diagnostics]: [],
      });
      return { ok: true, data: true };
    } catch (error) {
      return toStorageFailure(error);
    }
  });
}

// --- Tab Session State Helpers (chrome.storage.session with local fallback) ---

export async function getAllTabSessionStates(): Promise<
  StorageResult<Record<string, CollectorSessionState>>
> {
  const area = getSessionStorageArea();
  if (!area) {
    return {
      ok: false,
      error: 'chrome.storage.session/local is unavailable.',
      code: 'STORAGE_UNAVAILABLE',
    };
  }

  try {
    const raw = await area.get([STORAGE_KEYS.tabSessions]);
    const sessions =
      raw[STORAGE_KEYS.tabSessions] && typeof raw[STORAGE_KEYS.tabSessions] === 'object'
        ? (raw[STORAGE_KEYS.tabSessions] as Record<string, CollectorSessionState>)
        : {};
    return { ok: true, data: sessions };
  } catch (error) {
    return toStorageFailure(error);
  }
}

export async function getTabSessionState(
  tabId: number
): Promise<StorageResult<CollectorSessionState | null>> {
  const allResult = await getAllTabSessionStates();
  if (!allResult.ok) return allResult;
  return { ok: true, data: allResult.data[String(tabId)] ?? null };
}

export async function setTabSessionState(
  tabId: number,
  state: CollectorSessionState
): Promise<StorageResult<CollectorSessionState>> {
  const area = getSessionStorageArea();
  if (!area) {
    return {
      ok: false,
      error: 'chrome.storage.session/local is unavailable.',
      code: 'STORAGE_UNAVAILABLE',
    };
  }

  return withWriteLock(async () => {
    try {
      const raw = await area.get([STORAGE_KEYS.tabSessions]);
      const sessions =
        raw[STORAGE_KEYS.tabSessions] && typeof raw[STORAGE_KEYS.tabSessions] === 'object'
          ? { ...(raw[STORAGE_KEYS.tabSessions] as Record<string, CollectorSessionState>) }
          : {};

      const nextState: CollectorSessionState = {
        ...state,
        tabId,
        updatedAt: Date.now(),
      };
      sessions[String(tabId)] = nextState;

      await area.set({
        [STORAGE_KEYS.tabSessions]: sessions,
      });

      return { ok: true, data: nextState };
    } catch (error) {
      return toStorageFailure(error);
    }
  });
}

export async function removeTabSessionState(tabId: number): Promise<StorageResult<boolean>> {
  const area = getSessionStorageArea();
  if (!area) {
    return {
      ok: false,
      error: 'chrome.storage.session/local is unavailable.',
      code: 'STORAGE_UNAVAILABLE',
    };
  }

  return withWriteLock(async () => {
    try {
      const raw = await area.get([STORAGE_KEYS.tabSessions]);
      const sessions =
        raw[STORAGE_KEYS.tabSessions] && typeof raw[STORAGE_KEYS.tabSessions] === 'object'
          ? { ...(raw[STORAGE_KEYS.tabSessions] as Record<string, CollectorSessionState>) }
          : {};

      const key = String(tabId);
      if (!(key in sessions)) {
        return { ok: true, data: false };
      }

      delete sessions[key];
      await area.set({
        [STORAGE_KEYS.tabSessions]: sessions,
      });
      return { ok: true, data: true };
    } catch (error) {
      return toStorageFailure(error);
    }
  });
}

// --- Debounced Batch Write Queue ---

interface QueuedProfileBatch {
  username: string;
  profileUrl: string;
  videos: Map<string, CollectedVideo>;
}

export interface DebouncedBatchQueueOptions {
  debounceMs?: number;
  maxBatchSize?: number;
  onFlushed?: (username: string, result: StorageResult<UpsertVideosBatchResult>) => void;
}

export class DebouncedBatchQueue {
  private readonly debounceMs: number;
  private readonly maxBatchSize: number;
  private readonly onFlushed?: (
    username: string,
    result: StorageResult<UpsertVideosBatchResult>
  ) => void;

  private readonly pending = new Map<string, QueuedProfileBatch>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private activeFlush: Promise<StorageResult<UpsertVideosBatchResult>[]> | null = null;

  constructor(options: DebouncedBatchQueueOptions = {}) {
    this.debounceMs = options.debounceMs ?? TIMING.storageDebounceMs;
    this.maxBatchSize = options.maxBatchSize ?? TIMING.batchSize;
    this.onFlushed = options.onFlushed;
  }

  get pendingCount(): number {
    let total = 0;
    for (const batch of this.pending.values()) {
      total += batch.videos.size;
    }
    return total;
  }

  enqueue(username: string, profileUrl: string, video: CollectedVideo): void {
    this.enqueueMany(username, profileUrl, [video]);
  }

  enqueueMany(username: string, profileUrl: string, videos: CollectedVideo[]): void {
    const normalized = normalizeUsername(username);
    if (!normalized || videos.length === 0) return;

    let bucket = this.pending.get(normalized);
    if (!bucket) {
      bucket = {
        username: normalized,
        profileUrl: profileUrl || `${TIKTOK_ORIGIN}/@${normalized}`,
        videos: new Map<string, CollectedVideo>(),
      };
      this.pending.set(normalized, bucket);
    }

    for (const video of videos) {
      const validated = validateVideo(video, normalized);
      if (!validated) continue;

      const existing = bucket.videos.get(validated.videoId);
      if (existing) {
        bucket.videos.set(validated.videoId, mergeVideoRecord(existing, validated).merged);
      } else {
        bucket.videos.set(validated.videoId, validated);
      }
    }

    if (bucket.videos.size >= this.maxBatchSize) {
      this.clearTimer();
      void this.flush();
      return;
    }

    this.scheduleFlush();
  }

  private scheduleFlush(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush();
    }, this.debounceMs);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  async flush(): Promise<StorageResult<UpsertVideosBatchResult>[]> {
    this.clearTimer();

    if (this.activeFlush) {
      await this.activeFlush;
    }

    if (this.pending.size === 0) {
      return [];
    }

    const snapshot = Array.from(this.pending.values());
    this.pending.clear();

    const flushPromise = (async (): Promise<StorageResult<UpsertVideosBatchResult>[]> => {
      const results: StorageResult<UpsertVideosBatchResult>[] = [];
      for (const batch of snapshot) {
        const list = Array.from(batch.videos.values());
        if (list.length === 0) continue;
        const result = await upsertVideosBatch(batch.username, batch.profileUrl, list);
        results.push(result);
        this.onFlushed?.(batch.username, result);
      }
      return results;
    })();

    this.activeFlush = flushPromise;
    try {
      return await flushPromise;
    } finally {
      if (this.activeFlush === flushPromise) {
        this.activeFlush = null;
      }
    }
  }

  cancel(): void {
    this.clearTimer();
    this.pending.clear();
  }
}

export function createDebouncedBatchQueue(
  options: DebouncedBatchQueueOptions = {}
): DebouncedBatchQueue {
  return new DebouncedBatchQueue(options);
}
