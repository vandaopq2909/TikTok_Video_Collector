import type { CollectorStats, ExtensionSettings } from './types';

export const CURRENT_SCHEMA_VERSION = 1;

export const DEFAULT_SETTINGS: Readonly<ExtensionSettings> = Object.freeze({
  autoCollect: true,
  theme: 'system',
  showNotifications: true,
});

export const DEFAULT_STATS: Readonly<CollectorStats> = Object.freeze({
  totalCollected: 0,
  newlyCollected: 0,
  duplicateSkipped: 0,
  missingThumbnail: 0,
});

export const STORAGE_KEYS = Object.freeze({
  schemaVersion: 'schemaVersion',
  profiles: 'profiles',
  settings: 'settings',
  diagnostics: 'diagnostics',
  tabSessions: 'tabSessions',
});

export const TIKTOK_ORIGIN = 'https://www.tiktok.com';

export const TIKTOK_HOSTNAMES = Object.freeze([
  'www.tiktok.com',
  'tiktok.com',
  'm.tiktok.com',
] as const);

/**
 * First path segments on TikTok that are NOT user profile pages.
 */
export const EXCLUDED_TIKTOK_ROUTES: ReadonlySet<string> = new Set([
  '',
  'foryou',
  'following',
  'friends',
  'explore',
  'search',
  'live',
  'messages',
  'upload',
  'tiktokstudio',
  'studio',
  'settings',
  'music',
  'tag',
  'discover',
  'video',
  'photo',
  'login',
  'signup',
  'about',
  'legal',
  'community-guidelines',
  'privacy',
  'terms',
  'shop',
  'business',
  'creators',
  'coin',
  'feedback',
  'safety',
  'transparency',
  'embed',
  'share',
  'i',
  't',
]);

/**
 * Documented fallback DOM selectors for rendered TikTok profile pages.
 * Ordered from most specific (data-e2e attributes) to broader structural fallbacks.
 * No private TikTok APIs are ever queried.
 */
export const TIKTOK_SELECTORS = Object.freeze({
  /** Root container for a user's profile page. */
  profileContainer: [
    '[data-e2e="user-page"]',
    'main [data-e2e="user-title"]',
    'main[id*="main-content-others_homepage"]',
    'main',
  ] as readonly string[],

  /** Video grid/list container inside a profile page. */
  videoListContainer: [
    '[data-e2e="user-post-item-list"]',
    '[data-e2e="user-liked-item-list"]',
    '[data-e2e="user-repost-item-list"]',
    '[data-e2e="favorites-item-list"]',
    '[class*="DivVideoFeedV2"]',
    '[class*="VideoFeed"]',
  ] as readonly string[],

  /** Individual video card elements inside the profile grid. */
  videoCard: [
    '[data-e2e="user-post-item"]',
    '[data-e2e="user-post-item-desc"]',
    '[data-e2e="user-liked-item"]',
    '[data-e2e="user-repost-item"]',
    '[data-e2e="favorites-item"]',
    '[class*="DivItemContainerV2"]',
    '[class*="DivItemContainer"]',
  ] as readonly string[],

  /** Anchor links pointing to individual videos (/video/{id}). */
  videoLink: [
    'a[href*="/video/"]',
  ] as readonly string[],

  /** Candidate thumbnail image elements inside a video card. */
  thumbnailImage: [
    'picture img',
    '[data-e2e="user-post-item-img"]',
    'img[src]',
    'img[srcset]',
    'img[data-src]',
    'img[data-lazy-src]',
    'picture source[srcset]',
  ] as readonly string[],

  /** Candidate caption/description elements inside a video card. */
  caption: [
    '[data-e2e="user-post-item-desc"]',
    '[data-e2e="video-desc"]',
    '[class*="SpanText"]',
    '[title]',
  ] as readonly string[],

  /** Elements that represent user avatars rather than video thumbnails. */
  avatarContainer: [
    '[data-e2e="user-avatar"]',
    '[data-e2e="browse-user-avatar"]',
    '[class*="Avatar"]',
    '[class*="avatar"]',
  ] as readonly string[],
});

export const TIMING = Object.freeze({
  mutationDebounceMs: 250,
  scrollDebounceMs: 300,
  scanThrottleMs: 500,
  storageDebounceMs: 400,
  batchSize: 25,
  spaRoutePollMs: 750,
  messageTimeoutMs: 5000,
  thumbnailRetryMs: 1200,
});

export const MAX_DIAGNOSTIC_LOGS = 200;
export const POPUP_WIDTH_PX = 420;
export const MAX_CAPTION_LENGTH = 500;
export const USERNAME_REGEX = /^[a-z0-9._]{1,32}$/;
