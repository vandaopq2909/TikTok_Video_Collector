export type VideoStatus = 'complete' | 'missing_thumbnail';

export type VideoSource =
  | 'dom_initial'
  | 'dom_mutation'
  | 'dom_scroll'
  | 'manual_scan'
  | 'background_sync';

export interface CollectedVideo {
  videoId: string;
  username: string;
  videoUrl: string;
  thumbnailUrl: string | null;
  caption: string;
  collectedAt: number;
  updatedAt?: number;
  source: VideoSource;
  status: VideoStatus;
}

export interface ProfileData {
  username: string;
  profileUrl: string;
  totalVideos: number;
  firstCollectedAt: number;
  lastCollectedAt: number;
  videos: CollectedVideo[];
}

export interface ProfileSummary {
  username: string;
  profileUrl: string;
  totalVideos: number;
  withThumbnail: number;
  missingThumbnail: number;
  firstCollectedAt: number;
  lastCollectedAt: number;
}

export type ThemeMode = 'system' | 'light' | 'dark';

export interface ExtensionSettings {
  autoCollect: boolean;
  theme: ThemeMode;
  showNotifications: boolean;
}

export interface CollectorStats {
  totalCollected: number;
  newlyCollected: number;
  duplicateSkipped: number;
  missingThumbnail: number;
}

export type CollectorStatus =
  | 'idle'
  | 'collecting'
  | 'paused'
  | 'unsupported'
  | 'error';

export interface CollectorSessionState {
  tabId: number | null;
  username: string | null;
  profileUrl: string | null;
  status: CollectorStatus;
  stats: CollectorStats;
  autoCollect: boolean;
  lastScanAt: number | null;
  lastError: string | null;
  updatedAt: number;
}

export type DiagnosticLogLevel = 'info' | 'warn' | 'error';

export type DiagnosticSource = 'content' | 'background' | 'popup' | 'storage';

export interface DiagnosticLogEntry {
  id: string;
  timestamp: number;
  level: DiagnosticLogLevel;
  source: DiagnosticSource;
  message: string;
  username?: string;
  details?: string;
}

export type ExportFormat = 'json' | 'csv' | 'txt' | 'html';

export type ThumbnailFilter = 'all' | 'with_thumbnail' | 'missing_thumbnail';

export type SortOrder = 'newest' | 'oldest';

export interface StorageSchema {
  schemaVersion: number;
  profiles: Record<string, ProfileData>;
  settings: ExtensionSettings;
  diagnostics?: DiagnosticLogEntry[];
}

export interface ParsedProfileUrl {
  username: string;
  profileUrl: string;
  pathname: string;
}

export type StorageErrorCode =
  | 'QUOTA_EXCEEDED'
  | 'INVALID_DATA'
  | 'STORAGE_UNAVAILABLE'
  | 'UNKNOWN';

export type StorageResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; code: StorageErrorCode };

export interface UpsertVideosBatchResult {
  profile: ProfileData;
  newlyAdded: number;
  updated: number;
  duplicateSkipped: number;
  missingThumbnail: number;
}
