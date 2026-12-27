import { TIMING } from '../shared/constants';
import type { ParsedProfileUrl } from '../shared/types';
import { parseTikTokProfileUrl } from '../shared/utils';

export type ProfileTabContext =
  | 'profile_grid'
  | 'profile_repost'
  | 'profile_liked'
  | 'profile_favorite';

export interface DetectedProfile extends ParsedProfileUrl {
  tabContext: ProfileTabContext;
  rawUrl: string;
}

export interface ProfileDetectorCallbacks {
  onEnter?: (profile: DetectedProfile) => void;
  onSwitch?: (nextProfile: DetectedProfile, prevProfile: DetectedProfile) => void;
  onLeave?: (prevProfile: DetectedProfile) => void;
  onTabChange?: (profile: DetectedProfile, prevTab: ProfileTabContext) => void;
}

const TAB_CONTAINER_SELECTORS: ReadonlyArray<{
  tab: ProfileTabContext;
  selector: string;
}> = [
  { tab: 'profile_repost', selector: '[data-e2e="user-repost-item-list"]' },
  { tab: 'profile_liked', selector: '[data-e2e="user-liked-item-list"]' },
  { tab: 'profile_favorite', selector: '[data-e2e="favorites-item-list"]' },
  { tab: 'profile_grid', selector: '[data-e2e="user-post-item-list"]' },
];

const ACTIVE_TAB_DATA_E2E: ReadonlyArray<{
  tab: ProfileTabContext;
  pattern: RegExp;
}> = [
  { tab: 'profile_repost', pattern: /repost/i },
  { tab: 'profile_liked', pattern: /liked|like/i },
  { tab: 'profile_favorite', pattern: /favorite|bookmark|collect/i },
  { tab: 'profile_grid', pattern: /video|post/i },
];

function isElementVisible(el: Element): boolean {
  if (el.hasAttribute('hidden')) return false;
  if (el.getAttribute('aria-hidden') === 'true') return false;
  if (el instanceof HTMLElement) {
    if (el.style.display === 'none' || el.style.visibility === 'hidden') {
      return false;
    }
    try {
      const style = window.getComputedStyle(el);
      if (style.display === 'none' || style.visibility === 'hidden') {
        return false;
      }
    } catch {
      // Ignore computed style errors in non-standard DOM environments.
    }
  }
  return true;
}

function detectTabFromUrl(rawUrl: string): ProfileTabContext | null {
  try {
    const parsed = new URL(rawUrl);
    const tabParam = (parsed.searchParams.get('tab') ?? '').toLowerCase();
    const hash = parsed.hash.toLowerCase();
    const hint = `${tabParam} ${hash}`;

    if (/\brepost(s|ed)?\b/.test(hint)) return 'profile_repost';
    if (/\blike(s|d)?\b/.test(hint)) return 'profile_liked';
    if (/\b(favorite(s|d)?|bookmark(s|ed)?|collections?)\b/.test(hint)) {
      return 'profile_favorite';
    }
    if (/\b(video(s)?|posts?|grid)\b/.test(hint)) return 'profile_grid';
  } catch {
    return null;
  }
  return null;
}

function detectTabFromDom(doc: Document): ProfileTabContext | null {
  // 1. Check explicitly selected tab elements.
  const selectedTabs = doc.querySelectorAll(
    '[role="tab"][aria-selected="true"], [data-e2e$="-tab"][aria-selected="true"], [data-e2e$="-tab"][data-active="true"]'
  );
  for (const tabEl of selectedTabs) {
    const dataE2e = tabEl.getAttribute('data-e2e') ?? '';
    for (const candidate of ACTIVE_TAB_DATA_E2E) {
      if (candidate.pattern.test(dataE2e)) {
        return candidate.tab;
      }
    }

    const label = (
      tabEl.getAttribute('aria-label') ??
      tabEl.textContent ??
      ''
    )
      .trim()
      .toLowerCase();
    if (/\brepost/.test(label)) return 'profile_repost';
    if (/\bliked?\b/.test(label)) return 'profile_liked';
    if (/\b(favorite|favourite|bookmark|saved)/.test(label)) {
      return 'profile_favorite';
    }
    if (/\bvideos?\b/.test(label)) return 'profile_grid';
  }

  // 2. Check which tab-specific list container is currently mounted and visible.
  for (const { tab, selector } of TAB_CONTAINER_SELECTORS) {
    const container = doc.querySelector(selector);
    if (container && isElementVisible(container)) {
      return tab;
    }
  }

  return null;
}

/**
 * Determines the active profile tab context from URL indicators first,
 * then rendered DOM tab/container indicators. Defaults to `profile_grid`.
 */
export function detectProfileTabContext(
  rawUrl: string,
  doc: Document = document
): ProfileTabContext {
  return detectTabFromDom(doc) ?? detectTabFromUrl(rawUrl) ?? 'profile_grid';
}

function buildDetectedProfile(
  rawUrl: string,
  doc: Document
): DetectedProfile | null {
  const parsed = parseTikTokProfileUrl(rawUrl);
  if (!parsed) return null;

  return {
    ...parsed,
    tabContext: detectProfileTabContext(rawUrl, doc),
    rawUrl,
  };
}

/**
 * Monitors TikTok SPA navigation and emits lifecycle callbacks when entering,
 * switching, leaving, or changing tabs on a user profile page.
 */
export class ProfileDetector {
  private readonly callbacks: ProfileDetectorCallbacks;
  private readonly win: Window;
  private readonly doc: Document;

  private currentProfile: DetectedProfile | null = null;
  private isStarted = false;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private lastCheckedUrl = '';

  private originalPushState: History['pushState'] | null = null;
  private originalReplaceState: History['replaceState'] | null = null;
  private wrappedPushState: History['pushState'] | null = null;
  private wrappedReplaceState: History['replaceState'] | null = null;

  private readonly handlePopState = (): void => {
    this.checkUrl();
  };

  private readonly handleHashChange = (): void => {
    this.checkUrl();
  };

  constructor(
    callbacks: ProfileDetectorCallbacks,
    win: Window = window,
    doc: Document = document
  ) {
    this.callbacks = callbacks;
    this.win = win;
    this.doc = doc;
  }

  getCurrentProfile(): DetectedProfile | null {
    return this.currentProfile;
  }

  start(): void {
    if (this.isStarted) return;
    this.isStarted = true;

    this.patchHistory();
    this.win.addEventListener('popstate', this.handlePopState);
    this.win.addEventListener('hashchange', this.handleHashChange);
    this.pollTimer = setInterval(() => {
      this.checkUrl();
    }, TIMING.spaRoutePollMs);

    // Evaluate the current URL immediately on start.
    this.checkUrl(true);
  }

  destroy(): void {
    if (!this.isStarted) return;
    this.isStarted = false;

    this.restoreHistory();
    this.win.removeEventListener('popstate', this.handlePopState);
    this.win.removeEventListener('hashchange', this.handleHashChange);

    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }

    this.lastCheckedUrl = '';
    this.currentProfile = null;
  }

  /**
   * Re-checks `window.location.href` for enter/switch/leave/tab changes.
   */
  checkUrl(force = false): void {
    if (!this.isStarted) return;

    const href = this.win.location.href;
    if (!force && href === this.lastCheckedUrl) {
      // Even when URL is unchanged, the user may have clicked a profile tab.
      this.checkTabContext();
      return;
    }

    this.lastCheckedUrl = href;
    const nextProfile = buildDetectedProfile(href, this.doc);
    const prevProfile = this.currentProfile;

    if (!prevProfile && nextProfile) {
      this.currentProfile = nextProfile;
      this.callbacks.onEnter?.(nextProfile);
      return;
    }

    if (prevProfile && !nextProfile) {
      this.currentProfile = null;
      this.callbacks.onLeave?.(prevProfile);
      return;
    }

    if (prevProfile && nextProfile) {
      if (prevProfile.username !== nextProfile.username) {
        this.currentProfile = nextProfile;
        this.callbacks.onSwitch?.(nextProfile, prevProfile);
        return;
      }

      if (prevProfile.tabContext !== nextProfile.tabContext) {
        const prevTab = prevProfile.tabContext;
        this.currentProfile = nextProfile;
        this.callbacks.onTabChange?.(nextProfile, prevTab);
        return;
      }

      this.currentProfile = nextProfile;
    }
  }

  /**
   * Checks whether the active profile tab changed purely through DOM updates.
   */
  checkTabContext(): void {
    if (!this.isStarted || !this.currentProfile) return;

    const nextTab = detectProfileTabContext(
      this.win.location.href,
      this.doc
    );
    if (nextTab === this.currentProfile.tabContext) return;

    const prevTab = this.currentProfile.tabContext;
    const updatedProfile: DetectedProfile = {
      ...this.currentProfile,
      tabContext: nextTab,
      rawUrl: this.win.location.href,
    };
    this.currentProfile = updatedProfile;
    this.callbacks.onTabChange?.(updatedProfile, prevTab);
  }

  private scheduleAsyncUrlCheck(): void {
    queueMicrotask(() => {
      this.checkUrl();
    });
  }

  private patchHistory(): void {
    const historyObj = this.win.history;
    if (!historyObj) return;

    if (typeof historyObj.pushState === 'function' && !this.wrappedPushState) {
      const original = historyObj.pushState;
      this.originalPushState = original;
      const wrapped: History['pushState'] = (...args) => {
        const result = original.apply(historyObj, args);
        this.scheduleAsyncUrlCheck();
        return result;
      };
      this.wrappedPushState = wrapped;
      historyObj.pushState = wrapped;
    }

    if (
      typeof historyObj.replaceState === 'function' &&
      !this.wrappedReplaceState
    ) {
      const original = historyObj.replaceState;
      this.originalReplaceState = original;
      const wrapped: History['replaceState'] = (...args) => {
        const result = original.apply(historyObj, args);
        this.scheduleAsyncUrlCheck();
        return result;
      };
      this.wrappedReplaceState = wrapped;
      historyObj.replaceState = wrapped;
    }
  }

  private restoreHistory(): void {
    const historyObj = this.win.history;
    if (!historyObj) return;

    if (
      this.originalPushState &&
      this.wrappedPushState &&
      historyObj.pushState === this.wrappedPushState
    ) {
      historyObj.pushState = this.originalPushState;
    }
    this.originalPushState = null;
    this.wrappedPushState = null;

    if (
      this.originalReplaceState &&
      this.wrappedReplaceState &&
      historyObj.replaceState === this.wrappedReplaceState
    ) {
      historyObj.replaceState = this.originalReplaceState;
    }
    this.originalReplaceState = null;
    this.wrappedReplaceState = null;
  }
}
