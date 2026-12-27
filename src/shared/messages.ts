import type {
  CollectedVideo,
  CollectorSessionState,
  CollectorStats,
  CollectorStatus,
  DiagnosticLogEntry,
  ExportFormat,
  ExtensionSettings,
  ProfileData,
  ProfileSummary,
  SortOrder,
  ThumbnailFilter,
} from './types';

// --- Content / Collector -> Background / Popup Messages ---

export interface ProfileDetectedMessage {
  type: 'PROFILE_DETECTED';
  payload: {
    username: string;
    profileUrl: string;
    tabId?: number;
    detectedAt: number;
  };
}

export interface CollectorStartedMessage {
  type: 'COLLECTOR_STARTED';
  payload: {
    username: string;
    profileUrl: string;
    tabId?: number;
    autoCollect?: boolean;
    startedAt?: number;
  };
}

export interface CollectorPausedMessage {
  type: 'COLLECTOR_PAUSED';
  payload: {
    username?: string | null;
    tabId?: number;
    reason?: string;
    pausedAt?: number;
  };
}

export interface CollectorResumedMessage {
  type: 'COLLECTOR_RESUMED';
  payload: {
    username?: string | null;
    tabId?: number;
    resumedAt?: number;
  };
}

export interface VideoDiscoveredMessage {
  type: 'VIDEO_DISCOVERED';
  payload: {
    username: string;
    profileUrl: string;
    videos: CollectedVideo[];
    tabId?: number;
  };
}

export interface VideoUpdatedMessage {
  type: 'VIDEO_UPDATED';
  payload: {
    username: string;
    profileUrl: string;
    videos: CollectedVideo[];
    tabId?: number;
  };
}

export interface CollectorStatsMessage {
  type: 'COLLECTOR_STATS';
  payload: {
    username: string | null;
    profileUrl?: string | null;
    status: CollectorStatus;
    stats: CollectorStats;
    lastScanAt?: number | null;
    tabId?: number;
  };
}

// --- Popup / Background Query & Command Messages ---

export interface GetCurrentProfileMessage {
  type: 'GET_CURRENT_PROFILE';
  payload?: {
    tabId?: number;
  };
}

export interface GetProfileVideosMessage {
  type: 'GET_PROFILE_VIDEOS';
  payload: {
    username: string;
    search?: string;
    filter?: ThumbnailFilter;
    sort?: SortOrder;
  };
}

export interface GetAllProfilesMessage {
  type: 'GET_ALL_PROFILES';
}

export interface ExportRequestMessage {
  type: 'EXPORT_REQUEST';
  payload: {
    username: string;
    format: ExportFormat;
    search?: string;
    filter?: ThumbnailFilter;
    sort?: SortOrder;
  };
}

export interface ClearProfileMessage {
  type: 'CLEAR_PROFILE';
  payload: {
    username: string;
  };
}

export interface ClearAllDataMessage {
  type: 'CLEAR_ALL_DATA';
}

export interface GetSettingsMessage {
  type: 'GET_SETTINGS';
}

export interface UpdateSettingsMessage {
  type: 'UPDATE_SETTINGS';
  payload: Partial<ExtensionSettings>;
}

export interface DiagnosticLogMessage {
  type: 'DIAGNOSTIC_LOG';
  payload: Omit<DiagnosticLogEntry, 'id' | 'timestamp'> & {
    id?: string;
    timestamp?: number;
  };
}

export interface StateChangedMessage {
  type: 'STATE_CHANGED';
  payload: {
    session: CollectorSessionState | null;
    profilesUpdated?: boolean;
    settingsUpdated?: boolean;
    username?: string | null;
  };
}

export type ExtensionMessage =
  | ProfileDetectedMessage
  | CollectorStartedMessage
  | CollectorPausedMessage
  | CollectorResumedMessage
  | VideoDiscoveredMessage
  | VideoUpdatedMessage
  | CollectorStatsMessage
  | GetCurrentProfileMessage
  | GetProfileVideosMessage
  | GetAllProfilesMessage
  | ExportRequestMessage
  | ClearProfileMessage
  | ClearAllDataMessage
  | GetSettingsMessage
  | UpdateSettingsMessage
  | DiagnosticLogMessage
  | StateChangedMessage;

export type MessageType = ExtensionMessage['type'];

export type MessageResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string };

// --- Convenience Response Payload Types ---

export interface CurrentProfileResponse {
  tabId: number | null;
  url: string | null;
  isTikTokProfile: boolean;
  session: CollectorSessionState | null;
  profile: ProfileData | null;
}

export interface ProfileVideosResponse {
  profile: ProfileData | null;
  videos: CollectedVideo[];
  totalCount: number;
  filteredCount: number;
}

export interface AllProfilesResponse {
  profiles: ProfileSummary[];
}

export interface ExportRequestResponse {
  filename: string;
  mimeType: string;
  content: string;
  count: number;
}

export interface ClearDataResponse {
  cleared: boolean;
  username?: string;
}

export interface SettingsResponse {
  settings: ExtensionSettings;
}

// --- Safe Messaging Helpers ---

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Unknown messaging error';
}

function classifyMessagingError(errorMessage: string): string {
  const lower = errorMessage.toLowerCase();
  if (lower.includes('extension context invalidated')) {
    return 'CONTEXT_INVALIDATED';
  }
  if (
    lower.includes('receiving end does not exist') ||
    lower.includes('could not establish connection') ||
    lower.includes('no tab with id') ||
    lower.includes('tab was closed') ||
    lower.includes('frame with id')
  ) {
    return 'TAB_UNAVAILABLE';
  }
  if (lower.includes('message port closed')) {
    return 'PORT_CLOSED';
  }
  return 'MESSAGING_ERROR';
}

function hasRuntimeSendMessage(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.runtime !== 'undefined' &&
    typeof chrome.runtime.id === 'string' &&
    chrome.runtime.id.length > 0 &&
    typeof chrome.runtime.sendMessage === 'function'
  );
}

function hasTabsSendMessage(): boolean {
  return (
    typeof chrome !== 'undefined' &&
    typeof chrome.tabs !== 'undefined' &&
    typeof chrome.tabs.sendMessage === 'function'
  );
}

function normalizeIncomingResponse<T>(raw: unknown): MessageResponse<T> {
  if (
    raw &&
    typeof raw === 'object' &&
    'ok' in raw &&
    typeof (raw as { ok: unknown }).ok === 'boolean'
  ) {
    return raw as MessageResponse<T>;
  }
  return { ok: true, data: raw as T };
}

/**
 * Sends a message via chrome.runtime.sendMessage and never throws on
 * invalidated context, closed ports, or missing receivers.
 */
export async function sendRuntimeMessage<T = unknown>(
  message: ExtensionMessage
): Promise<MessageResponse<T>> {
  if (!hasRuntimeSendMessage()) {
    return {
      ok: false,
      error: 'Extension runtime is unavailable or context was invalidated.',
      code: 'CONTEXT_INVALIDATED',
    };
  }

  try {
    const response = await chrome.runtime.sendMessage(message);
    const lastError = chrome.runtime.lastError;
    if (lastError?.message) {
      return {
        ok: false,
        error: lastError.message,
        code: classifyMessagingError(lastError.message),
      };
    }
    return normalizeIncomingResponse<T>(response);
  } catch (error) {
    const errorMessage = getErrorMessage(error);
    return {
      ok: false,
      error: errorMessage,
      code: classifyMessagingError(errorMessage),
    };
  }
}

/**
 * Sends a message to a specific tab's content script and gracefully handles
 * closed tabs, missing receivers, and invalidated extension contexts.
 */
export async function sendTabMessage<T = unknown>(
  tabId: number,
  message: ExtensionMessage
): Promise<MessageResponse<T>> {
  if (!Number.isInteger(tabId) || tabId < 0) {
    return {
      ok: false,
      error: `Invalid tab ID: ${String(tabId)}`,
      code: 'TAB_UNAVAILABLE',
    };
  }

  if (!hasTabsSendMessage()) {
    return {
      ok: false,
      error: 'chrome.tabs.sendMessage API is unavailable.',
      code: 'CONTEXT_INVALIDATED',
    };
  }

  try {
    const response = await chrome.tabs.sendMessage(tabId, message);
    const lastError = chrome.runtime.lastError;
    if (lastError?.message) {
      return {
        ok: false,
        error: lastError.message,
        code: classifyMessagingError(lastError.message),
      };
    }
    return normalizeIncomingResponse<T>(response);
  } catch (error) {
    const errorMessage = getErrorMessage(error);
    return {
      ok: false,
      error: errorMessage,
      code: classifyMessagingError(errorMessage),
    };
  }
}
