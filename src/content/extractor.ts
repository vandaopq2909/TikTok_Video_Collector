import { TIKTOK_ORIGIN, TIKTOK_SELECTORS } from '../shared/constants';
import type { CollectedVideo, DiagnosticLogLevel, VideoSource } from '../shared/types';
import {
  computeVideoStatus,
  extractCssBackgroundUrl,
  extractVideoIdFromUrl,
  isLikelyAvatarUrl,
  isValidHttpUrl,
  normalizeUsername,
  normalizeVideoUrl,
  pickBestSrcsetUrl,
  sanitizeThumbnailUrl,
  truncateCaption,
} from '../shared/utils';
import type { ProfileTabContext } from './profile-detector';

export type DiagnosticEmitter = (
  level: DiagnosticLogLevel,
  message: string,
  details?: string
) => void;

export interface ContainerLookupResult {
  container: Element | null;
  matchedSelector: string | null;
  isFallback: boolean;
}

export interface ExtractCardOptions {
  profileUsername: string;
  tabContext: ProfileTabContext;
  insideProfileList: boolean;
  source: VideoSource;
}

export interface ThumbnailExtractionResult {
  url: string | null;
  strategy: string | null;
  candidateImages: HTMLImageElement[];
}

export interface ExtractedVideoCandidate {
  video: CollectedVideo;
  cardElement: Element;
  anchorElement: HTMLAnchorElement;
  imageElements: HTMLImageElement[];
  thumbnailStrategy: string | null;
}

const EXCLUDED_CONTAINER_SELECTORS = [
  '[data-e2e="recommend-list-item-container"]',
  '[data-e2e="recommended-list"]',
  '[data-e2e="nav-sidebar"]',
  '[data-e2e="search-common-link"]',
  '[data-e2e="browse-video"]',
  '[data-e2e="ad-badge"]',
  '[data-e2e="sponsored-label"]',
  '[data-e2e="video-ad"]',
  '[data-ad="true"]',
  '[data-sponsored="true"]',
  'aside',
  'header',
  'footer',
  'nav',
].join(', ');

const AD_BADGE_SELECTORS = [
  '[data-e2e="ad-badge"]',
  '[data-e2e="sponsored-label"]',
  '[data-e2e="video-ad"]',
  '[data-ad="true"]',
  '[data-sponsored="true"]',
  '[class*="AdBadge"]',
  '[class*="Sponsored"]',
  '[class*="ad-badge"]',
  '[class*="sponsored-label"]',
].join(', ');

const TAB_LIST_SELECTOR_MAP: Readonly<Record<ProfileTabContext, string>> = {
  profile_grid: '[data-e2e="user-post-item-list"]',
  profile_repost: '[data-e2e="user-repost-item-list"]',
  profile_liked: '[data-e2e="user-liked-item-list"]',
  profile_favorite: '[data-e2e="favorites-item-list"]',
};

const AVATAR_CONTAINER_SELECTOR = TIKTOK_SELECTORS.avatarContainer.join(', ');
const VIDEO_LINK_SELECTOR = TIKTOK_SELECTORS.videoLink.join(', ');

const PRIMARY_CARD_SELECTORS: readonly string[] =
  TIKTOK_SELECTORS.videoCard.filter(
    (sel) => sel !== '[data-e2e="user-post-item-desc"]'
  );

const CAPTION_SELECTORS: readonly string[] = [
  '[data-e2e="user-post-item-desc"]',
  '[data-e2e="video-desc"]',
  '[data-e2e*="desc"]',
  '[class*="SpanText"]',
  '[title]',
];

const PLACEHOLDER_URL_PATTERNS: readonly RegExp[] = [
  /^data:/i,
  /^blob:/i,
  /^javascript:/i,
  /^about:/i,
  /\/1x1(?:[._-]|$|\?)/i,
  /(?:^|\/)(?:spacer|blank|pixel|placeholder|transparent)\.(?:gif|png|webp|svg)(?:[?#]|$)/i,
  /\.svg(?:[?#]|$)/i,
];

const AD_LABEL_REGEX = /^(?:ad|ads|sponsored|promoted)$/i;
const AVATAR_HINT_REGEX = /\bavatar\b|profile[\s_-]*pic/i;
const COUNTER_TEXT_REGEX =
  /^(?:\d{1,3}(?:,\d{3})+|\d+(?:\.\d+)?)\s*[kmb]?\+?$/i;
const DURATION_TEXT_REGEX = /^\d{1,2}:\d{2}(?::\d{2})?$/;
const NOISE_LABEL_REGEX =
  /^(?:pinned|pin|ad|ads|sponsored|promoted|just watched|draft|private|friends|video|thumbnail|cover|tiktok)$/i;
const ANCHOR_OWNER_REGEX = /\/@([a-zA-Z0-9._]{1,32})\/video\/\d+/;

const MAX_COMPUTED_STYLE_CHECKS = 8;

function isInsideExcludedRegion(el: Element, stopAt?: Element | null): boolean {
  const excluded = el.closest(EXCLUDED_CONTAINER_SELECTORS);
  if (!excluded) return false;
  if (stopAt && excluded.contains(stopAt) && excluded !== stopAt) {
    return false;
  }
  return true;
}

function isAdOrSponsoredCard(card: Element): boolean {
  if (
    card.getAttribute('data-ad') === 'true' ||
    card.getAttribute('data-sponsored') === 'true'
  ) {
    return true;
  }

  if (card.matches(AD_BADGE_SELECTORS)) {
    return true;
  }

  if (card.querySelector(AD_BADGE_SELECTORS)) {
    return true;
  }

  // Check short badge/label elements for exact standalone ad keywords.
  const badges = card.querySelectorAll('span, div, label, p');
  let checked = 0;
  for (const badge of badges) {
    if (checked++ > 20) break;
    if (badge.children.length > 0) continue;
    const text = (badge.textContent ?? '').trim();
    if (text.length > 0 && text.length <= 12 && AD_LABEL_REGEX.test(text)) {
      return true;
    }
  }

  return false;
}

function isHiddenElement(el: Element): boolean {
  if (el.hasAttribute('hidden')) return true;
  if (el.getAttribute('aria-hidden') === 'true') return true;
  return false;
}

/**
 * Locates the profile root container using the documented selector fallback chain.
 */
export function findProfileRoot(doc: Document = document): Element | null {
  for (const selector of TIKTOK_SELECTORS.profileContainer) {
    const match = doc.querySelector(selector);
    if (!match) continue;
    if (selector.includes('user-title')) {
      return match.closest('main') ?? match.parentElement ?? match;
    }
    return match;
  }
  return null;
}

/**
 * Locates the active profile's video grid/list container while excluding
 * sidebars, ads, and recommendation lists.
 */
export function findVideoListContainer(
  tabContext: ProfileTabContext,
  doc: Document = document,
  profileUsername?: string
): ContainerLookupResult {
  const preferredSelector = TAB_LIST_SELECTOR_MAP[tabContext];
  const orderedSelectors: string[] = [preferredSelector];
  for (const sel of TIKTOK_SELECTORS.videoListContainer) {
    if (sel !== preferredSelector) {
      orderedSelectors.push(sel);
    }
  }

  // 1. Try explicit data-e2e and known structural selectors.
  for (let i = 0; i < orderedSelectors.length; i++) {
    const selector = orderedSelectors[i];
    const matches = doc.querySelectorAll(selector);
    for (const el of matches) {
      if (isHiddenElement(el)) continue;
      if (isInsideExcludedRegion(el)) continue;
      // Avoid picking another tab's empty/hidden list container when possible.
      if (i > 0 && selector !== preferredSelector) {
        const isOtherTabList =
          el.matches('[data-e2e="user-post-item-list"]') ||
          el.matches('[data-e2e="user-liked-item-list"]') ||
          el.matches('[data-e2e="user-repost-item-list"]') ||
          el.matches('[data-e2e="favorites-item-list"]');
        if (isOtherTabList && !el.querySelector(VIDEO_LINK_SELECTOR)) {
          continue;
        }
      }
      return {
        container: el,
        matchedSelector: selector,
        isFallback: i > 0,
      };
    }
  }

  // 2. Structural fallback: find common container of valid video links inside profile root.
  const root = findProfileRoot(doc);
  if (root) {
    const normalizedUser = profileUsername
      ? normalizeUsername(profileUsername)
      : '';
    const anchors = root.querySelectorAll<HTMLAnchorElement>(VIDEO_LINK_SELECTOR);
    const parentCounts = new Map<Element, number>();

    for (const anchor of anchors) {
      if (isInsideExcludedRegion(anchor, root)) continue;
      const href = anchor.getAttribute('href') ?? '';
      if (!extractVideoIdFromUrl(href)) continue;

      if (tabContext === 'profile_grid' && normalizedUser) {
        const owner = extractOwnerFromHref(href);
        if (owner && owner !== normalizedUser) continue;
      }

      // Walk up two levels to find the likely grid container.
      const gridCandidate =
        anchor.parentElement?.parentElement ?? anchor.parentElement;
      if (gridCandidate && root.contains(gridCandidate) && gridCandidate !== root) {
        parentCounts.set(
          gridCandidate,
          (parentCounts.get(gridCandidate) ?? 0) + 1
        );
      }
    }

    let bestContainer: Element | null = null;
    let bestCount = 0;
    for (const [el, count] of parentCounts) {
      if (count > bestCount) {
        bestCount = count;
        bestContainer = el;
      }
    }

    if (bestContainer) {
      return {
        container: bestContainer,
        matchedSelector: null,
        isFallback: true,
      };
    }
  }

  return {
    container: null,
    matchedSelector: null,
    isFallback: false,
  };
}

function deduplicateOuterElements(elements: Element[]): Element[] {
  const unique = Array.from(new Set(elements));
  if (unique.length <= 1) return unique;

  return unique.filter(
    (el) => !unique.some((other) => other !== el && other.contains(el))
  );
}

function findCardWrapperForAnchor(
  anchor: HTMLAnchorElement,
  boundary: Element | null
): Element {
  const matchedCard = anchor.closest(PRIMARY_CARD_SELECTORS.join(', '));
  if (matchedCard && (!boundary || boundary.contains(matchedCard))) {
    return matchedCard;
  }

  // Climb at most 2 lightweight wrappers if they only hold this single video link.
  let current: Element = anchor;
  for (let depth = 0; depth < 2; depth++) {
    const parent = current.parentElement;
    if (!parent || parent === boundary || parent === document.body) break;
    const linksInParent = parent.querySelectorAll(VIDEO_LINK_SELECTOR);
    if (linksInParent.length === 1) {
      current = parent;
    } else {
      break;
    }
  }
  return current;
}

/**
 * Finds candidate video card elements inside the given container or profile root.
 * Deduplicates nested matches and excludes ads/recommendations.
 */
export function findVideoCards(
  root: ParentNode,
  boundary: Element | null = root instanceof Element ? root : null
): Element[] {
  const matched: Element[] = [];

  for (const selector of PRIMARY_CARD_SELECTORS) {
    const nodes = root.querySelectorAll(selector);
    for (const node of nodes) {
      if (isHiddenElement(node)) continue;
      if (isInsideExcludedRegion(node, boundary)) continue;
      if (node.querySelector(VIDEO_LINK_SELECTOR) || node.matches(VIDEO_LINK_SELECTOR)) {
        matched.push(node);
      }
    }
    if (matched.length > 0) {
      return deduplicateOuterElements(matched);
    }
  }

  // Fallback: locate video anchor links and lift each to its card wrapper.
  const anchors = root.querySelectorAll<HTMLAnchorElement>(VIDEO_LINK_SELECTOR);
  const fallbackCards: Element[] = [];
  for (const anchor of anchors) {
    if (isInsideExcludedRegion(anchor, boundary)) continue;
    const href = anchor.getAttribute('href') ?? '';
    if (!extractVideoIdFromUrl(href)) continue;
    fallbackCards.push(findCardWrapperForAnchor(anchor, boundary));
  }

  return deduplicateOuterElements(fallbackCards);
}

function extractOwnerFromHref(rawHref: string): string | null {
  const match = ANCHOR_OWNER_REGEX.exec(rawHref);
  if (!match || !match[1]) return null;
  const normalized = normalizeUsername(match[1]);
  return normalized || null;
}

function findPrimaryVideoAnchor(
  card: Element
): { anchor: HTMLAnchorElement; href: string; videoId: string } | null {
  const candidates: HTMLAnchorElement[] = [];
  if (card instanceof HTMLAnchorElement && card.matches(VIDEO_LINK_SELECTOR)) {
    candidates.push(card);
  }
  const nested = card.querySelectorAll<HTMLAnchorElement>(VIDEO_LINK_SELECTOR);
  for (const el of nested) {
    candidates.push(el);
  }

  for (const anchor of candidates) {
    const rawHref = anchor.getAttribute('href') ?? anchor.href ?? '';
    const videoId = extractVideoIdFromUrl(rawHref);
    if (videoId) {
      return { anchor, href: rawHref, videoId };
    }
  }

  return null;
}

function isPlaceholderOrInvalidUrl(raw: string | null | undefined): boolean {
  if (typeof raw !== 'string') return true;
  const trimmed = raw.trim();
  if (!trimmed) return true;
  if (PLACEHOLDER_URL_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return true;
  }
  return !isValidHttpUrl(trimmed);
}

function normalizeCandidateThumbnail(
  raw: string | null | undefined
): string | null {
  if (isPlaceholderOrInvalidUrl(raw)) return null;
  return sanitizeThumbnailUrl(raw);
}

function isAvatarLikeImage(img: HTMLImageElement, card: Element): boolean {
  // Check if image sits inside a known avatar container within the card or document.
  const avatarAncestor = img.closest(AVATAR_CONTAINER_SELECTOR);
  if (avatarAncestor && avatarAncestor !== card) {
    return true;
  }

  const classAttr = img.getAttribute('class') ?? '';
  const idAttr = img.getAttribute('id') ?? '';
  const altAttr = img.getAttribute('alt') ?? '';
  const dataE2e = img.getAttribute('data-e2e') ?? '';
  const combinedHints = `${classAttr} ${idAttr} ${altAttr} ${dataE2e}`;
  if (AVATAR_HINT_REGEX.test(combinedHints)) {
    return true;
  }

  // Reject 1x1 tracking pixels when dimensions are known.
  const natW = img.naturalWidth;
  const natH = img.naturalHeight;
  if (natW > 0 && natH > 0) {
    if (natW <= 2 && natH <= 2) return true;
    // Small square image strongly suggests a user avatar rather than a vertical cover.
    if (natW <= 100 && natH <= 100 && Math.abs(natW - natH) <= 12) {
      return true;
    }
  }

  const renW = img.width;
  const renH = img.height;
  if (renW > 0 && renH > 0) {
    if (renW <= 2 && renH <= 2) return true;
    if (renW <= 72 && renH <= 72 && Math.abs(renW - renH) <= 10) {
      return true;
    }
  }

  return false;
}

function collectCandidateImages(
  card: Element,
  anchor: HTMLAnchorElement
): HTMLImageElement[] {
  const seen = new Set<HTMLImageElement>();
  const result: HTMLImageElement[] = [];

  const pushUnique = (img: HTMLImageElement) => {
    if (seen.has(img)) return;
    seen.add(img);
    if (isAvatarLikeImage(img, card)) return;
    result.push(img);
  };

  // Prioritize known thumbnail image selectors first.
  const prioritizedSelectors = [
    'picture img',
    '[data-e2e="user-post-item-img"]',
    'img',
  ];

  for (const selector of prioritizedSelectors) {
    const imgs = card.querySelectorAll<HTMLImageElement>(selector);
    for (const img of imgs) {
      pushUnique(img);
    }
  }

  if (anchor !== card && !card.contains(anchor)) {
    const anchorImgs = anchor.querySelectorAll<HTMLImageElement>('img');
    for (const img of anchorImgs) {
      pushUnique(img);
    }
  }

  return result;
}

function extractBackgroundThumbnail(
  card: Element,
  anchor: HTMLAnchorElement
): string | null {
  const candidates: Element[] = [card];
  if (anchor !== card && !candidates.includes(anchor)) {
    candidates.push(anchor);
  }

  const descendants = card.querySelectorAll(
    '[style*="background"], [data-e2e*="cover"], [data-e2e*="thumb"], [class*="Cover"], [class*="Poster"], [class*="Thumb"], picture'
  );
  for (const el of descendants) {
    if (candidates.length >= MAX_COMPUTED_STYLE_CHECKS) break;
    if (el.closest(AVATAR_CONTAINER_SELECTOR)) continue;
    candidates.push(el);
  }

  // Pass 1: inline style attribute (fast, zero layout thrash).
  for (const el of candidates) {
    const inlineStyle = el.getAttribute('style');
    if (!inlineStyle) continue;
    const url = extractCssBackgroundUrl(inlineStyle);
    if (url && !isPlaceholderOrInvalidUrl(url) && !isLikelyAvatarUrl(url)) {
      return url;
    }
  }

  // Pass 2: computed background-image (bounded count).
  if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
    const limit = Math.min(candidates.length, MAX_COMPUTED_STYLE_CHECKS);
    for (let i = 0; i < limit; i++) {
      try {
        const bg = window.getComputedStyle(candidates[i]).backgroundImage;
        if (!bg || bg === 'none') continue;
        const url = extractCssBackgroundUrl(bg);
        if (url && !isPlaceholderOrInvalidUrl(url) && !isLikelyAvatarUrl(url)) {
          return url;
        }
      } catch {
        // Ignore style inspection errors.
      }
    }
  }

  return null;
}

/**
 * Multi-strategy thumbnail extraction that strictly rejects avatars,
 * inline data/SVG placeholders, and 1x1 tracking pixels.
 */
export function extractThumbnailFromCard(
  card: Element,
  anchor: HTMLAnchorElement
): ThumbnailExtractionResult {
  const candidateImages = collectCandidateImages(card, anchor);

  // Strategies 1-4 run across each non-avatar candidate image in priority order.
  // 1. img.currentSrc
  for (const img of candidateImages) {
    const url = normalizeCandidateThumbnail(img.currentSrc);
    if (url) {
      return { url, strategy: 'currentSrc', candidateImages };
    }
  }

  // 2. img.getAttribute('src')
  for (const img of candidateImages) {
    const url = normalizeCandidateThumbnail(img.getAttribute('src'));
    if (url) {
      return { url, strategy: 'src', candidateImages };
    }
  }

  // 3. Lazy-loading data attributes: data-src, data-lazy-src, data-original
  for (const img of candidateImages) {
    const lazyCandidate =
      img.dataset?.src ??
      img.getAttribute('data-lazy-src') ??
      img.getAttribute('data-original');
    const url = normalizeCandidateThumbnail(lazyCandidate);
    if (url) {
      return { url, strategy: 'data-src', candidateImages };
    }
  }

  // 4. srcset / data-srcset
  for (const img of candidateImages) {
    const srcsetBest =
      pickBestSrcsetUrl(img.getAttribute('srcset')) ??
      pickBestSrcsetUrl(img.getAttribute('data-srcset'));
    const url = normalizeCandidateThumbnail(srcsetBest);
    if (url) {
      return { url, strategy: 'srcset', candidateImages };
    }
  }

  // 5. <picture><source srcset> / data-srcset
  const sources = card.querySelectorAll<HTMLSourceElement>(
    'picture source[srcset], picture source[data-srcset]'
  );
  for (const source of sources) {
    if (source.closest(AVATAR_CONTAINER_SELECTOR)) continue;
    const best =
      pickBestSrcsetUrl(source.getAttribute('srcset')) ??
      pickBestSrcsetUrl(source.getAttribute('data-srcset'));
    const url = normalizeCandidateThumbnail(best);
    if (url) {
      return { url, strategy: 'picture-source', candidateImages };
    }
  }

  // 6. CSS background-image on card or thumbnail container
  const bgUrl = extractBackgroundThumbnail(card, anchor);
  if (bgUrl) {
    return { url: bgUrl, strategy: 'background-image', candidateImages };
  }

  return { url: null, strategy: null, candidateImages };
}

function isNoisyCaption(raw: string): boolean {
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return true;
  if (cleaned.length <= 1) return true;
  if (COUNTER_TEXT_REGEX.test(cleaned)) return true;
  if (DURATION_TEXT_REGEX.test(cleaned)) return true;
  if (NOISE_LABEL_REGEX.test(cleaned)) return true;
  return false;
}

function cleanCaptionCandidate(raw: string | null | undefined): string {
  if (typeof raw !== 'string') return '';
  const collapsed = raw.replace(/\s+/g, ' ').trim();
  if (isNoisyCaption(collapsed)) return '';
  return truncateCaption(collapsed);
}

/**
 * Safely extracts a video caption while filtering counters, durations,
 * and UI badges like "Pinned" or "Ad".
 */
export function extractCaptionFromCard(
  card: Element,
  candidateImages: HTMLImageElement[],
  anchor: HTMLAnchorElement
): string {
  // 1. Explicit description elements.
  for (const selector of CAPTION_SELECTORS.slice(0, 3)) {
    const els = card.querySelectorAll(selector);
    for (const el of els) {
      const fromTitle = cleanCaptionCandidate(el.getAttribute('title'));
      if (fromTitle) return fromTitle;
      const fromText = cleanCaptionCandidate(el.textContent);
      if (fromText) return fromText;
    }
  }

  // 2. Non-avatar thumbnail image alt text.
  for (const img of candidateImages) {
    const fromAlt = cleanCaptionCandidate(img.getAttribute('alt'));
    if (fromAlt) return fromAlt;
  }

  // 3. Anchor title / aria-label.
  const fromAnchorTitle = cleanCaptionCandidate(anchor.getAttribute('title'));
  if (fromAnchorTitle) return fromAnchorTitle;
  const fromAnchorAria = cleanCaptionCandidate(
    anchor.getAttribute('aria-label')
  );
  if (fromAnchorAria) return fromAnchorAria;

  // 4. Secondary caption selectors.
  for (const selector of CAPTION_SELECTORS.slice(3)) {
    const els = card.querySelectorAll(selector);
    for (const el of els) {
      if (el.closest(AVATAR_CONTAINER_SELECTOR)) continue;
      const fromTitle = cleanCaptionCandidate(el.getAttribute('title'));
      if (fromTitle) return fromTitle;
      const fromText = cleanCaptionCandidate(el.textContent);
      if (fromText) return fromText;
    }
  }

  return '';
}

/**
 * Strictly extracts a CollectedVideo record from a single DOM card element.
 * Returns null when the card is an ad, recommendation, lacks a valid videoId,
 * or violates profile ownership rules.
 */
export function extractVideoFromCard(
  card: Element,
  options: ExtractCardOptions
): ExtractedVideoCandidate | null {
  const profileUsername = normalizeUsername(options.profileUsername);
  if (!profileUsername) return null;

  if (isHiddenElement(card)) return null;
  if (isInsideExcludedRegion(card)) return null;
  if (isAdOrSponsoredCard(card)) return null;

  const anchorMatch = findPrimaryVideoAnchor(card);
  if (!anchorMatch) return null;

  const { anchor, href, videoId } = anchorMatch;
  const ownerFromHref = extractOwnerFromHref(href);

  // Enforce ownership rules depending on active profile tab context.
  if (options.tabContext === 'profile_grid') {
    if (ownerFromHref && ownerFromHref !== profileUsername) {
      return null;
    }
    if (!ownerFromHref && !options.insideProfileList) {
      return null;
    }
  } else {
    // Reposts, Likes, Favorites can reference other creators,
    // but ONLY when clearly inside the profile's own video list container.
    if (!options.insideProfileList) {
      return null;
    }
  }

  // Prefer valid original URL from DOM for videoUrl; keep video.username scoped to the collected profile.
  const absoluteHref = href.startsWith('/')
    ? `${TIKTOK_ORIGIN}${href}`
    : href;
  const videoUrl = normalizeVideoUrl(
    absoluteHref,
    ownerFromHref ?? profileUsername,
    videoId
  );
  if (!videoUrl) return null;

  const thumbResult = extractThumbnailFromCard(card, anchor);
  const thumbnailUrl = thumbResult.url;
  const caption = extractCaptionFromCard(
    card,
    thumbResult.candidateImages,
    anchor
  );
  const status = computeVideoStatus(thumbnailUrl);

  const video: CollectedVideo = {
    videoId,
    username: profileUsername,
    videoUrl,
    thumbnailUrl,
    caption,
    collectedAt: Date.now(),
    source: options.source,
    status,
  };

  return {
    video,
    cardElement: card,
    anchorElement: anchor,
    imageElements: thumbResult.candidateImages,
    thumbnailStrategy: thumbResult.strategy,
  };
}

/**
 * Throttled diagnostic emitter so selector mismatch warnings never spam logs.
 */
export class DiagnosticThrottle {
  private readonly emitter: DiagnosticEmitter;
  private readonly minIntervalMs: number;
  private readonly maxPerSession: number;
  private readonly lastSentByKey = new Map<string, number>();
  private sentCount = 0;

  constructor(
    emitter: DiagnosticEmitter,
    minIntervalMs = 30_000,
    maxPerSession = 12
  ) {
    this.emitter = emitter;
    this.minIntervalMs = minIntervalMs;
    this.maxPerSession = maxPerSession;
  }

  emit(
    key: string,
    level: DiagnosticLogLevel,
    message: string,
    details?: string
  ): void {
    if (this.sentCount >= this.maxPerSession) return;
    const now = Date.now();
    const last = this.lastSentByKey.get(key) ?? 0;
    if (now - last < this.minIntervalMs) return;

    this.lastSentByKey.set(key, now);
    this.sentCount += 1;
    this.emitter(level, message, details);
  }

  reset(): void {
    this.lastSentByKey.clear();
    this.sentCount = 0;
  }
}

/**
 * Inspects a profile page after initial render delay and emits a throttled
 * warning if video links exist but selectors failed to match them.
 */
export function runSelectorDiagnostics(
  tabContext: ProfileTabContext,
  profileUsername: string,
  matchedCardsCount: number,
  collectedCount: number,
  diagnostics: DiagnosticThrottle,
  doc: Document = document
): void {
  const containerResult = findVideoListContainer(tabContext, doc, profileUsername);
  const allVideoLinks = doc.querySelectorAll(VIDEO_LINK_SELECTOR);
  const validLinks = Array.from(allVideoLinks).filter((el) => {
    if (isInsideExcludedRegion(el)) return false;
    return Boolean(extractVideoIdFromUrl(el.getAttribute('href') ?? ''));
  });

  if (validLinks.length > 0 && !containerResult.container) {
    diagnostics.emit(
      'missing-container',
      'warn',
      'Profile video links found, but no video list container selector matched.',
      `tab=${tabContext}, links=${validLinks.length}`
    );
    return;
  }

  if (containerResult.container && containerResult.isFallback) {
    diagnostics.emit(
      'fallback-container',
      'info',
      'Using fallback video list container selector.',
      `tab=${tabContext}, selector=${containerResult.matchedSelector ?? 'structural'}`
    );
  }

  if (validLinks.length > 0 && matchedCardsCount === 0) {
    diagnostics.emit(
      'missing-cards',
      'warn',
      'Profile page contains video links, but card selectors matched zero items.',
      `tab=${tabContext}, links=${validLinks.length}`
    );
  } else if (matchedCardsCount > 0 && collectedCount === 0) {
    diagnostics.emit(
      'zero-extracted',
      'warn',
      'Video cards matched selectors, but zero valid videos were extracted.',
      `tab=${tabContext}, matchedCards=${matchedCardsCount}`
    );
  }
}
