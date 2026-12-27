// @vitest-environment-options {"url": "https://www.tiktok.com/foryou"}
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { extractVideoFromCard, findVideoListContainer } from '../src/content/extractor';
import { ProfileDetector } from '../src/content/profile-detector';
import { ProfileVideoScanner } from '../src/content/scanner';
import { VisibilityTracker } from '../src/content/visibility';
import { DomMonitor } from '../src/content/observer';
import type { CollectedVideo } from '../src/shared/types';

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = [];
  readonly callback: IntersectionObserverCallback;
  readonly observed = new Set<Element>();
  disconnected = false;

  constructor(callback: IntersectionObserverCallback) {
    this.callback = callback;
    MockIntersectionObserver.instances.push(this);
  }

  observe(el: Element): void {
    this.observed.add(el);
  }

  unobserve(el: Element): void {
    this.observed.delete(el);
  }

  disconnect(): void {
    this.disconnected = true;
    this.observed.clear();
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  triggerIntersect(elements: Element[], isIntersecting = true): void {
    const entries = elements.map(
      (target) =>
        ({
          target,
          isIntersecting,
          intersectionRatio: isIntersecting ? 0.5 : 0,
          boundingClientRect: {} as DOMRectReadOnly,
          intersectionRect: {} as DOMRectReadOnly,
          rootBounds: null,
          time: Date.now(),
        }) as IntersectionObserverEntry
    );
    this.callback(entries, this as unknown as IntersectionObserver);
  }
}

function setLocationUrl(url: string): void {
  window.history.replaceState({}, '', url);
}

describe('extractor multi-strategy thumbnail extraction', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('extracts thumbnails via currentSrc, src, data-src/data-lazy-src/data-original, srcset, picture>source, and inline CSS background-image', () => {
    const baseOpts = {
      profileUsername: 'creator',
      tabContext: 'profile_grid' as const,
      insideProfileList: true,
      source: 'dom_initial' as const,
    };

    // 1. currentSrc
    const card1 = document.createElement('div');
    card1.setAttribute('data-e2e', 'user-post-item');
    card1.innerHTML = `<a href="/@creator/video/1000000000000000001"><img alt="Cap 1" /></a>`;
    const img1 = card1.querySelector('img')!;
    Object.defineProperty(img1, 'currentSrc', {
      value: 'https://p16-sign.tiktokcdn.com/obj/current.jpeg',
      configurable: true,
    });
    const res1 = extractVideoFromCard(card1, baseOpts);
    expect(res1?.thumbnailStrategy).toBe('currentSrc');
    expect(res1?.video.thumbnailUrl).toBe('https://p16-sign.tiktokcdn.com/obj/current.jpeg');
    expect(res1?.video.status).toBe('complete');

    // 2. src
    const card2 = document.createElement('div');
    card2.setAttribute('data-e2e', 'user-post-item');
    card2.innerHTML = `<a href="/@creator/video/1000000000000000002"><img src="https://p16-sign.tiktokcdn.com/obj/src.jpeg" alt="Cap 2" /></a>`;
    const res2 = extractVideoFromCard(card2, baseOpts);
    expect(res2?.thumbnailStrategy).toBe('src');
    expect(res2?.video.thumbnailUrl).toBe('https://p16-sign.tiktokcdn.com/obj/src.jpeg');

    // 3. data-src / data-lazy-src / data-original
    for (const [idx, attr] of (['data-src', 'data-lazy-src', 'data-original'] as const).entries()) {
      const card = document.createElement('div');
      card.setAttribute('data-e2e', 'user-post-item');
      card.innerHTML = `<a href="/@creator/video/100000000000000001${idx}"><img ${attr}="https://p16-sign.tiktokcdn.com/obj/lazy-${idx}.jpeg" alt="Lazy ${idx}" /></a>`;
      const res = extractVideoFromCard(card, baseOpts);
      expect(res?.thumbnailStrategy).toBe('data-src');
      expect(res?.video.thumbnailUrl).toBe(`https://p16-sign.tiktokcdn.com/obj/lazy-${idx}.jpeg`);
    }

    // 4. srcset
    const card4 = document.createElement('div');
    card4.setAttribute('data-e2e', 'user-post-item');
    card4.innerHTML = `<a href="/@creator/video/1000000000000000004"><img srcset="https://p16.tiktokcdn.com/small.jpg 320w, https://p16.tiktokcdn.com/best.jpg 1080w" /></a>`;
    const res4 = extractVideoFromCard(card4, baseOpts);
    expect(res4?.thumbnailStrategy).toBe('srcset');
    expect(res4?.video.thumbnailUrl).toBe('https://p16.tiktokcdn.com/best.jpg');

    // 5. <picture><source srcset>
    const card5 = document.createElement('div');
    card5.setAttribute('data-e2e', 'user-post-item');
    card5.innerHTML = `<a href="/@creator/video/1000000000000000005"><picture><source srcset="https://p16.tiktokcdn.com/pic-source.webp 720w" /><img src="data:image/svg+xml;base64,PHN2Zz4=" /></picture></a>`;
    const res5 = extractVideoFromCard(card5, baseOpts);
    expect(res5?.thumbnailStrategy).toBe('picture-source');
    expect(res5?.video.thumbnailUrl).toBe('https://p16.tiktokcdn.com/pic-source.webp');

    // 6. inline CSS background-image
    const card6 = document.createElement('div');
    card6.setAttribute('data-e2e', 'user-post-item');
    card6.innerHTML = `<a href="/@creator/video/1000000000000000006"><div class="cover" style="background-image: url('https://p16.tiktokcdn.com/bg-cover.jpeg')"></div></a>`;
    const res6 = extractVideoFromCard(card6, baseOpts);
    expect(res6?.thumbnailStrategy).toBe('background-image');
    expect(res6?.video.thumbnailUrl).toBe('https://p16.tiktokcdn.com/bg-cover.jpeg');
  });

  it('rejects avatar URLs, avatar containers, small square avatars, data SVG placeholders, and 1x1 pixels', () => {
    const baseOpts = {
      profileUsername: 'creator',
      tabContext: 'profile_grid' as const,
      insideProfileList: true,
      source: 'dom_initial' as const,
    };

    const card = document.createElement('div');
    card.setAttribute('data-e2e', 'user-post-item');
    card.innerHTML = `
      <a href="/@creator/video/2000000000000000001">
        <div data-e2e="user-avatar"><img src="https://p16.tiktokcdn.com/valid-looking-but-in-avatar.jpg" /></div>
        <img src="https://p16.tiktokcdn.com/tos-alisg-avt-0068/avatar.jpeg" />
        <img class="small-square" src="https://p16.tiktokcdn.com/square.jpg" />
        <img class="pixel" src="https://p16.tiktokcdn.com/track.gif" />
        <img src="data:image/svg+xml;base64,PHN2Zz4=" />
      </a>
    `;

    const square = card.querySelector('.small-square') as HTMLImageElement;
    Object.defineProperty(square, 'naturalWidth', { value: 64, configurable: true });
    Object.defineProperty(square, 'naturalHeight', { value: 64, configurable: true });

    const pixel = card.querySelector('.pixel') as HTMLImageElement;
    Object.defineProperty(pixel, 'naturalWidth', { value: 1, configurable: true });
    Object.defineProperty(pixel, 'naturalHeight', { value: 1, configurable: true });

    const res = extractVideoFromCard(card, baseOpts);
    expect(res).not.toBeNull();
    expect(res?.video.thumbnailUrl).toBeNull();
    expect(res?.video.status).toBe('missing_thumbnail');
  });

  it('rejects ads, sponsored cards, recommendation sidebars, and enforces profile ownership per tab context', () => {
    // Ad card
    const adCard = document.createElement('div');
    adCard.setAttribute('data-e2e', 'user-post-item');
    adCard.innerHTML = `<span data-e2e="ad-badge">Sponsored</span><a href="/@creator/video/3000000000000000001"><img src="https://p16.tiktokcdn.com/ad.jpg" /></a>`;
    expect(
      extractVideoFromCard(adCard, {
        profileUsername: 'creator',
        tabContext: 'profile_grid',
        insideProfileList: true,
        source: 'dom_initial',
      })
    ).toBeNull();

    // Recommendation sidebar card
    const sidebar = document.createElement('aside');
    sidebar.innerHTML = `<div data-e2e="user-post-item"><a href="/@creator/video/3000000000000000002"><img src="https://p16.tiktokcdn.com/rec.jpg" /></a></div>`;
    document.body.appendChild(sidebar);
    const recCard = sidebar.querySelector('[data-e2e="user-post-item"]')!;
    expect(
      extractVideoFromCard(recCard, {
        profileUsername: 'creator',
        tabContext: 'profile_grid',
        insideProfileList: true,
        source: 'dom_initial',
      })
    ).toBeNull();

    // Wrong owner on profile_grid -> rejected
    const otherCard = document.createElement('div');
    otherCard.setAttribute('data-e2e', 'user-post-item');
    otherCard.innerHTML = `<a href="/@someone_else/video/3000000000000000003"><img src="https://p16.tiktokcdn.com/other.jpg" /></a>`;
    expect(
      extractVideoFromCard(otherCard, {
        profileUsername: 'creator',
        tabContext: 'profile_grid',
        insideProfileList: true,
        source: 'dom_initial',
      })
    ).toBeNull();

    // Other author on Reposts/Likes/Favorites inside profile container -> allowed!
    for (const tabContext of ['profile_repost', 'profile_liked', 'profile_favorite'] as const) {
      const allowed = extractVideoFromCard(otherCard, {
        profileUsername: 'creator',
        tabContext,
        insideProfileList: true,
        source: 'dom_initial',
      });
      expect(allowed?.video.videoId).toBe('3000000000000000003');
      expect(allowed?.video.username).toBe('creator');
      expect(allowed?.video.videoUrl).toBe('https://www.tiktok.com/@someone_else/video/3000000000000000003');

      // Outside profile list container -> rejected
      expect(
        extractVideoFromCard(otherCard, {
          profileUsername: 'creator',
          tabContext,
          insideProfileList: false,
          source: 'dom_initial',
        })
      ).toBeNull();
    }
  });
});

describe('ProfileDetector', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    setLocationUrl('/foryou');
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('tracks enter -> switch -> leave across pushState/replaceState/popstate and restores history on destroy', async () => {
    const onEnter = vi.fn();
    const onSwitch = vi.fn();
    const onLeave = vi.fn();

    const origPush = window.history.pushState;
    const origReplace = window.history.replaceState;

    const detector = new ProfileDetector({ onEnter, onSwitch, onLeave });
    detector.start();

    expect(window.history.pushState).not.toBe(origPush);
    expect(onEnter).not.toHaveBeenCalled();

    // Enter @userA via pushState
    window.history.pushState({}, '', '/@userA');
    await Promise.resolve();
    expect(onEnter).toHaveBeenCalledTimes(1);
    expect(onEnter).toHaveBeenCalledWith(expect.objectContaining({ username: 'usera' }));

    // Switch @userA -> @userB via replaceState
    window.history.replaceState({}, '', '/@userB');
    await Promise.resolve();
    expect(onSwitch).toHaveBeenCalledTimes(1);
    expect(onSwitch).toHaveBeenCalledWith(
      expect.objectContaining({ username: 'userb' }),
      expect.objectContaining({ username: 'usera' })
    );

    // Leave to /foryou via popstate
    origReplace.call(window.history, {}, '', '/foryou');
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(onLeave).toHaveBeenCalledTimes(1);
    expect(onLeave).toHaveBeenCalledWith(expect.objectContaining({ username: 'userb' }));

    // Destroy restores original history methods cleanly
    detector.destroy();
    expect(window.history.pushState).toBe(origPush);
    expect(window.history.replaceState).toBe(origReplace);
  });
});

describe('VisibilityTracker + DomMonitor + ProfileVideoScanner', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    MockIntersectionObserver.instances = [];
    vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('tracks visibility gating, emits missing_thumbnail then updates on lazy img load, and prevents scroll duplicates', async () => {
    document.body.innerHTML = `
      <main data-e2e="user-page">
        <div data-e2e="user-post-item-list">
          <div id="card-1" data-e2e="user-post-item">
            <a href="/@creator/video/5000000000000000001">
              <img id="img-1" alt="Lazy video caption" />
            </a>
          </div>
          <div id="card-2" data-e2e="user-post-item">
            <a href="/@creator/video/5000000000000000002">
              <img id="img-2" src="https://p16.tiktokcdn.com/thumb-2.jpeg" alt="Ready video" />
            </a>
          </div>
        </div>
      </main>
    `;

    const discovered: CollectedVideo[] = [];
    const updated: CollectedVideo[] = [];
    const onStatsChanged = vi.fn();
    const onDiagnostic = vi.fn();

    const scanner = new ProfileVideoScanner({
      profile: {
        username: 'creator',
        profileUrl: 'https://www.tiktok.com/@creator',
        pathname: '/@creator',
        tabContext: 'profile_grid',
        rawUrl: 'https://www.tiktok.com/@creator',
      },
      onVideosDiscovered: (v) => discovered.push(...v),
      onVideosUpdated: (v) => updated.push(...v),
      onStatsChanged,
      onDiagnostic,
    });

    scanner.start();

    const io = MockIntersectionObserver.instances[0];
    expect(io).toBeDefined();

    // Neither card should be collected before entering the viewport!
    vi.advanceTimersByTime(500);
    expect(discovered).toHaveLength(0);

    // Card 1 enters viewport without thumbnail yet -> emits missing_thumbnail
    const card1 = document.getElementById('card-1')!;
    const card2 = document.getElementById('card-2')!;
    io.triggerIntersect([card1, card2], true);

    vi.advanceTimersByTime(500);
    expect(discovered).toHaveLength(2);
    const v1 = discovered.find((v) => v.videoId === '5000000000000000001');
    const v2 = discovered.find((v) => v.videoId === '5000000000000000002');
    expect(v1?.thumbnailUrl).toBeNull();
    expect(v1?.status).toBe('missing_thumbnail');
    expect(v2?.status).toBe('complete');

    // Lazy image finishes loading -> updates v1 to complete
    const img1 = document.getElementById('img-1') as HTMLImageElement;
    img1.setAttribute('src', 'https://p16.tiktokcdn.com/thumb-1-loaded.jpeg');
    img1.dispatchEvent(new Event('load'));

    vi.advanceTimersByTime(500);
    expect(updated).toHaveLength(1);
    expect(updated[0].videoId).toBe('5000000000000000001');
    expect(updated[0].thumbnailUrl).toBe('https://p16.tiktokcdn.com/thumb-1-loaded.jpeg');
    expect(updated[0].status).toBe('complete');

    // Scroll up / re-scan yields zero new duplicates
    const prevDiscoveredCount = discovered.length;
    window.dispatchEvent(new Event('scroll'));
    vi.advanceTimersByTime(500);
    io.triggerIntersect([card1, card2], true);
    vi.advanceTimersByTime(500);
    expect(discovered).toHaveLength(prevDiscoveredCount);

    // Dynamic insertion via MutationObserver discovers card 3
    const list = document.querySelector('[data-e2e="user-post-item-list"]')!;
    const card3 = document.createElement('div');
    card3.id = 'card-3';
    card3.setAttribute('data-e2e', 'user-post-item');
    card3.innerHTML = `<a href="/@creator/video/5000000000000000003"><img src="https://p16.tiktokcdn.com/thumb-3.jpeg" alt="Dynamic card" /></a>`;
    list.appendChild(card3);

    // Flush MutationObserver microtask + debounce/throttle
    await Promise.resolve();
    vi.advanceTimersByTime(600);
    expect(io.observed.has(card3)).toBe(true);

    io.triggerIntersect([card3], true);
    vi.advanceTimersByTime(500);
    expect(discovered.some((v) => v.videoId === '5000000000000000003')).toBe(true);

    // Destroy disconnects observers and clears listeners cleanly
    const removeEventSpy = vi.spyOn(document, 'removeEventListener');
    const winRemoveSpy = vi.spyOn(window, 'removeEventListener');
    scanner.destroy();
    expect(io.disconnected).toBe(true);
    expect(removeEventSpy).toHaveBeenCalledWith('load', expect.any(Function), true);
    expect(winRemoveSpy).toHaveBeenCalledWith('scroll', expect.any(Function));
  });

  it('isolates state cleanly when switching profiles and releases observers in VisibilityTracker/DomMonitor', () => {
    document.body.innerHTML = `<div data-e2e="user-post-item-list"></div>`;
    expect(findVideoListContainer('profile_grid', document, 'user_a').container).not.toBeNull();

    const tracker = new VisibilityTracker({ onVisible: vi.fn() });
    const div = document.createElement('div');
    tracker.observe(div);
    expect(tracker.getObservedCount()).toBe(1);
    tracker.disconnect();
    expect(tracker.getObservedCount()).toBe(0);

    const onMutations = vi.fn();
    const onScroll = vi.fn();
    const monitor = new DomMonitor({
      resolveTarget: () => document.querySelector('[data-e2e="user-post-item-list"]'),
      onMutations,
      onScroll,
    });
    monitor.start();
    expect(monitor.isScopedToContainer()).toBe(true);
    monitor.destroy();
    expect(monitor.isScopedToContainer()).toBe(false);

    // Verify two separate scanners keep completely separate videoMaps
    const discoveredA: CollectedVideo[] = [];
    const discoveredB: CollectedVideo[] = [];
    const scannerA = new ProfileVideoScanner({
      profile: {
        username: 'user_a',
        profileUrl: 'https://www.tiktok.com/@user_a',
        pathname: '/@user_a',
        tabContext: 'profile_grid',
        rawUrl: 'https://www.tiktok.com/@user_a',
      },
      onVideosDiscovered: (v) => discoveredA.push(...v),
      onVideosUpdated: vi.fn(),
      onStatsChanged: vi.fn(),
      onDiagnostic: vi.fn(),
    });
    scannerA.seedExistingVideos([
      {
        videoId: '9000000000000000001',
        username: 'user_a',
        videoUrl: 'https://www.tiktok.com/@user_a/video/9000000000000000001',
        thumbnailUrl: null,
        caption: '',
        collectedAt: 1000,
        source: 'dom_initial',
        status: 'missing_thumbnail',
      },
    ]);
    expect(scannerA.getStats().totalCollected).toBe(1);
    scannerA.destroy();

    const scannerB = new ProfileVideoScanner({
      profile: {
        username: 'user_b',
        profileUrl: 'https://www.tiktok.com/@user_b',
        pathname: '/@user_b',
        tabContext: 'profile_grid',
        rawUrl: 'https://www.tiktok.com/@user_b',
      },
      onVideosDiscovered: (v) => discoveredB.push(...v),
      onVideosUpdated: vi.fn(),
      onStatsChanged: vi.fn(),
      onDiagnostic: vi.fn(),
    });
    expect(scannerB.getStats().totalCollected).toBe(0);
    scannerB.destroy();
  });
});
