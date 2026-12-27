import {
  EXCLUDED_TIKTOK_ROUTES,
  MAX_CAPTION_LENGTH,
  TIKTOK_HOSTNAMES,
  TIKTOK_ORIGIN,
  USERNAME_REGEX,
} from './constants';
import type { CollectedVideo, ParsedProfileUrl, VideoStatus } from './types';

const TIKTOK_HOSTNAME_SET: ReadonlySet<string> = new Set(TIKTOK_HOSTNAMES);

const PROFILE_PATH_REGEX = /^\/@([a-zA-Z0-9._]{1,32})\/?$/;
const VIDEO_ID_PATH_REGEX = /\/video\/(\d+)(?:[/?#]|$)/;

const AVATAR_URL_PATTERNS: readonly RegExp[] = [
  /\/avt[-_]/i,
  /[/_-]avatar[/_.-]/i,
  /profile[_-]pic/i,
  /~c5_(?:72|96|100|120|150|168)x(?:72|96|100|120|150|168)/i,
  /crop[_-]avatar/i,
  /musically-maliva-obj\/\d+~c5_100x100/i,
  /tos-[^/]+-avt-/i,
];

function isTikTokHostname(hostname: string): boolean {
  return TIKTOK_HOSTNAME_SET.has(hostname.toLowerCase());
}

/**
 * Normalizes a TikTok username by trimming whitespace, stripping leading `@`,
 * lowercasing, and validating against allowed characters.
 * Returns an empty string if the input is not a valid username.
 */
export function normalizeUsername(raw: string): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.trim().replace(/^@+/, '').toLowerCase();
  if (!cleaned || !USERNAME_REGEX.test(cleaned)) {
    return '';
  }
  return cleaned;
}

/**
 * Returns true if the input is a valid http:// or https:// URL.
 */
export function isValidHttpUrl(rawUrl: string | null | undefined): boolean {
  if (typeof rawUrl !== 'string') return false;
  const trimmed = rawUrl.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Parses a TikTok profile URL (`https://www.tiktok.com/@username`).
 * Rejects non-TikTok domains, excluded routes (/foryou, /following, /search, /live, etc.),
 * video/photo detail pages, and malformed URLs.
 */
export function parseTikTokProfileUrl(rawUrl: string): ParsedProfileUrl | null {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return null;

  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  if (!isTikTokHostname(parsed.hostname)) {
    return null;
  }

  const pathname = parsed.pathname || '/';
  const firstSegment = pathname.split('/')[1]?.toLowerCase() ?? '';
  if (EXCLUDED_TIKTOK_ROUTES.has(firstSegment)) {
    return null;
  }

  const match = PROFILE_PATH_REGEX.exec(pathname);
  if (!match) {
    return null;
  }

  const username = normalizeUsername(match[1]);
  if (!username) {
    return null;
  }

  const canonicalPath = `/@${username}`;
  return {
    username,
    profileUrl: `${TIKTOK_ORIGIN}${canonicalPath}`,
    pathname: canonicalPath,
  };
}

/**
 * Strictly extracts a numeric TikTok video ID from a `/video/{digits}` URL or path.
 * Never guesses IDs from unrelated numeric segments.
 */
export function extractVideoIdFromUrl(rawUrl: string | null | undefined): string | null {
  if (typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  let targetPath: string;
  if (trimmed.startsWith('/')) {
    targetPath = trimmed;
  } else {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return null;
    }
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    if (!isTikTokHostname(parsed.hostname)) {
      return null;
    }
    targetPath = `${parsed.pathname}${parsed.search}${parsed.hash}`;
  }

  const match = VIDEO_ID_PATH_REGEX.exec(targetPath);
  if (!match || !match[1]) {
    return null;
  }

  return match[1];
}

/**
 * Normalizes a TikTok video URL.
 * Prefers a valid original TikTok URL from the DOM when it strictly matches `videoId`,
 * otherwise constructs `https://www.tiktok.com/@{username}/video/{videoId}`.
 */
export function normalizeVideoUrl(
  rawUrl: string | null | undefined,
  username: string,
  videoId: string
): string {
  const safeVideoId = /^\d+$/.test(videoId.trim()) ? videoId.trim() : '';
  const safeUsername = normalizeUsername(username);

  if (typeof rawUrl === 'string' && rawUrl.trim() && safeVideoId) {
    const trimmed = rawUrl.trim();
    try {
      const parsed = trimmed.startsWith('/')
        ? new URL(trimmed, TIKTOK_ORIGIN)
        : new URL(trimmed);

      if (
        (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
        isTikTokHostname(parsed.hostname) &&
        extractVideoIdFromUrl(parsed.href) === safeVideoId
      ) {
        return `${TIKTOK_ORIGIN}${parsed.pathname}`;
      }
    } catch {
      // Fall through to constructed canonical URL
    }
  }

  if (safeUsername && safeVideoId) {
    return `${TIKTOK_ORIGIN}/@${safeUsername}/video/${safeVideoId}`;
  }

  if (safeVideoId) {
    return `${TIKTOK_ORIGIN}/video/${safeVideoId}`;
  }

  return '';
}

/**
 * Heuristic check to avoid treating TikTok avatar/profile images as video thumbnails.
 */
export function isLikelyAvatarUrl(url: string | null | undefined): boolean {
  if (typeof url !== 'string' || !url.trim()) return false;
  const trimmed = url.trim();
  return AVATAR_URL_PATTERNS.some((pattern) => pattern.test(trimmed));
}

/**
 * Sanitizes a candidate thumbnail URL: must be a valid HTTP(S) URL and not an avatar URL.
 */
export function sanitizeThumbnailUrl(url: string | null | undefined): string | null {
  if (!isValidHttpUrl(url)) return null;
  const trimmed = url!.trim();
  if (isLikelyAvatarUrl(trimmed)) return null;
  return trimmed;
}

/**
 * Picks the highest-resolution valid non-avatar HTTP(S) URL from an HTML `srcset` attribute.
 */
export function pickBestSrcsetUrl(srcset: string | null | undefined): string | null {
  if (typeof srcset !== 'string' || !srcset.trim()) return null;

  let bestUrl: string | null = null;
  let bestScore = -1;

  // Split candidates safely (URLs rarely contain unencoded ", " with trailing whitespace)
  const parts = srcset.split(',');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) continue;

    const tokens = trimmed.split(/\s+/);
    const candidateUrl = tokens[0];
    if (!isValidHttpUrl(candidateUrl) || isLikelyAvatarUrl(candidateUrl)) {
      continue;
    }

    const descriptor = tokens[1] ?? '';
    let score = 1;
    const widthMatch = /^(\d+(?:\.\d+)?)w$/i.exec(descriptor);
    const densityMatch = /^(\d+(?:\.\d+)?)x$/i.exec(descriptor);

    if (widthMatch) {
      score = Number.parseFloat(widthMatch[1]);
    } else if (densityMatch) {
      // Multiply density so e.g. 2x ranks well against default 1x
      score = Number.parseFloat(densityMatch[1]) * 1000;
    }

    if (score > bestScore) {
      bestScore = score;
      bestUrl = candidateUrl;
    }
  }

  return bestUrl;
}

/**
 * Extracts a valid HTTP(S) URL from a CSS `background` or `background-image` value.
 */
export function extractCssBackgroundUrl(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;

  const regex = /url\(\s*(['"]?)(.*?)\1\s*\)/gi;
  let match: RegExpExecArray | null = regex.exec(value);
  while (match !== null) {
    const candidate = match[2]?.trim();
    if (isValidHttpUrl(candidate) && !isLikelyAvatarUrl(candidate)) {
      return candidate;
    }
    match = regex.exec(value);
  }

  return null;
}

export function computeVideoStatus(thumbnailUrl: string | null): VideoStatus {
  return thumbnailUrl && isValidHttpUrl(thumbnailUrl) ? 'complete' : 'missing_thumbnail';
}

export function truncateCaption(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= MAX_CAPTION_LENGTH) {
    return collapsed;
  }
  return `${collapsed.slice(0, MAX_CAPTION_LENGTH - 1).trimEnd()}…`;
}

/**
 * Merges two video records sharing the same `videoId`.
 * Preserves earliest `collectedAt` and upgrades missing thumbnails, richer captions,
 * and weaker video URLs.
 */
export function mergeVideoRecord(
  existing: CollectedVideo,
  incoming: CollectedVideo
): { merged: CollectedVideo; updated: boolean } {
  let updated = false;

  const existingThumb = sanitizeThumbnailUrl(existing.thumbnailUrl);
  const incomingThumb = sanitizeThumbnailUrl(incoming.thumbnailUrl);
  let thumbnailUrl = existingThumb;
  if (!existingThumb && incomingThumb) {
    thumbnailUrl = incomingThumb;
    updated = true;
  }

  const existingCaption = truncateCaption(existing.caption);
  const incomingCaption = truncateCaption(incoming.caption);
  let caption = existingCaption;
  if (!existingCaption && incomingCaption) {
    caption = incomingCaption;
    updated = true;
  } else if (
    incomingCaption &&
    incomingCaption !== existingCaption &&
    (incomingCaption.length > existingCaption.length + 3 ||
      (incomingCaption.length > existingCaption.length &&
        incomingCaption.toLowerCase().startsWith(existingCaption.toLowerCase())))
  ) {
    caption = incomingCaption;
    updated = true;
  }

  const normalizedUsername =
    normalizeUsername(existing.username) || normalizeUsername(incoming.username);

  let videoUrl = existing.videoUrl;
  const existingHasUserPath = /\/@[^/]+\/video\/\d+/.test(existing.videoUrl);
  const incomingHasUserPath = /\/@[^/]+\/video\/\d+/.test(incoming.videoUrl);
  if (
    (!isValidHttpUrl(existing.videoUrl) && isValidHttpUrl(incoming.videoUrl)) ||
    (!existingHasUserPath && incomingHasUserPath && isValidHttpUrl(incoming.videoUrl))
  ) {
    videoUrl = normalizeVideoUrl(incoming.videoUrl, normalizedUsername, existing.videoId);
    if (videoUrl !== existing.videoUrl) {
      updated = true;
    }
  }

  const collectedAt = Math.min(existing.collectedAt, incoming.collectedAt);
  const status = computeVideoStatus(thumbnailUrl);
  if (status !== existing.status) {
    updated = true;
  }

  const merged: CollectedVideo = {
    videoId: existing.videoId,
    username: normalizedUsername,
    videoUrl,
    thumbnailUrl,
    caption,
    collectedAt,
    source: existing.source,
    status,
  };

  if (updated) {
    merged.updatedAt = Math.max(
      existing.updatedAt ?? 0,
      incoming.updatedAt ?? Date.now()
    );
  } else if (existing.updatedAt !== undefined) {
    merged.updatedAt = existing.updatedAt;
  }

  return { merged, updated };
}

/**
 * Formats a Unix epoch timestamp (ms) into a readable local date-time string.
 */
export function formatTimestamp(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

/**
 * Formats a Unix epoch timestamp (ms) as a concise relative string (e.g. "2m ago").
 */
export function formatRelativeTime(ts: number, now: number = Date.now()): string {
  if (!Number.isFinite(ts) || ts <= 0) return '—';
  const diffMs = now - ts;
  const absSeconds = Math.floor(Math.abs(diffMs) / 1000);
  const isFuture = diffMs < 0;

  const fmt = (value: number, unit: string) =>
    isFuture ? `in ${value}${unit}` : `${value}${unit} ago`;

  if (absSeconds < 5) return 'just now';
  if (absSeconds < 60) return fmt(absSeconds, 's');

  const minutes = Math.floor(absSeconds / 60);
  if (minutes < 60) return fmt(minutes, 'm');

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return fmt(hours, 'h');

  const days = Math.floor(hours / 24);
  if (days < 30) return fmt(days, 'd');

  const months = Math.floor(days / 30);
  if (months < 12) return fmt(months, 'mo');

  const years = Math.floor(days / 365);
  return fmt(years, 'y');
}

/**
 * Sanitizes an arbitrary string for safe use inside a downloaded filename.
 */
export function sanitizeFilenamePart(input: string): string {
  if (typeof input !== 'string') return 'export';
  const sanitized = input
    .trim()
    .toLowerCase()
    .replace(/^@+/, '')
    .replace(/[^a-z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, 64);

  return sanitized || 'export';
}

export interface DebouncedFunction<T extends (...args: never[]) => void> {
  (...args: Parameters<T>): void;
  cancel: () => void;
  flush: () => void;
}

export function debounce<T extends (...args: never[]) => void>(
  fn: T,
  waitMs: number
): DebouncedFunction<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pendingArgs: Parameters<T> | null = null;

  const invoke = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (pendingArgs !== null) {
      const args = pendingArgs;
      pendingArgs = null;
      fn(...args);
    }
  };

  const debounced = ((...args: Parameters<T>) => {
    pendingArgs = args;
    if (timer !== null) {
      clearTimeout(timer);
    }
    timer = setTimeout(invoke, waitMs);
  }) as DebouncedFunction<T>;

  debounced.cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    pendingArgs = null;
  };

  debounced.flush = () => {
    invoke();
  };

  return debounced;
}

export interface ThrottledFunction<T extends (...args: never[]) => void> {
  (...args: Parameters<T>): void;
  cancel: () => void;
}

export function throttle<T extends (...args: never[]) => void>(
  fn: T,
  waitMs: number
): ThrottledFunction<T> {
  let lastRunAt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let trailingArgs: Parameters<T> | null = null;

  const throttled = ((...args: Parameters<T>) => {
    const now = Date.now();
    const remaining = waitMs - (now - lastRunAt);

    if (remaining <= 0) {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      trailingArgs = null;
      lastRunAt = now;
      fn(...args);
      return;
    }

    trailingArgs = args;
    if (timer === null) {
      timer = setTimeout(() => {
        timer = null;
        lastRunAt = Date.now();
        if (trailingArgs !== null) {
          const nextArgs = trailingArgs;
          trailingArgs = null;
          fn(...nextArgs);
        }
      }, remaining);
    }
  }) as ThrottledFunction<T>;

  throttled.cancel = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    trailingArgs = null;
  };

  return throttled;
}

const HTML_ESCAPE_MAP: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
  '`': '&#96;',
};

export function escapeHtml(value: string): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[&<>"'`]/g, (char) => HTML_ESCAPE_MAP[char] ?? char);
}

/**
 * Checks whether the Chrome extension runtime context is still active
 * (e.g. returns false after extension reload or uninstall).
 */
export function isExtensionContextValid(): boolean {
  try {
    return (
      typeof chrome !== 'undefined' &&
      typeof chrome.runtime !== 'undefined' &&
      typeof chrome.runtime.id === 'string' &&
      chrome.runtime.id.length > 0
    );
  } catch {
    return false;
  }
}
