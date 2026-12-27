import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  debounce,
  escapeHtml,
  extractCssBackgroundUrl,
  extractVideoIdFromUrl,
  isLikelyAvatarUrl,
  mergeVideoRecord,
  normalizeVideoUrl,
  parseTikTokProfileUrl,
  pickBestSrcsetUrl,
  sanitizeFilenamePart,
  sanitizeThumbnailUrl,
  throttle,
} from '../src/shared/utils';
import type { CollectedVideo } from '../src/shared/types';

function makeVideo(overrides: Partial<CollectedVideo> = {}): CollectedVideo {
  return {
    videoId: '7123456789012345678',
    username: 'creator_one',
    videoUrl: 'https://www.tiktok.com/@creator_one/video/7123456789012345678',
    thumbnailUrl: 'https://p16-sign.tiktokcdn.com/obj/cover-1.jpeg',
    caption: 'Hello world',
    collectedAt: 1700000000000,
    source: 'dom_initial',
    status: 'complete',
    ...overrides,
  };
}

describe('extractVideoIdFromUrl', () => {
  it('extracts ID from valid full TikTok URLs', () => {
    expect(
      extractVideoIdFromUrl('https://www.tiktok.com/@user/video/7123456789012345678')
    ).toBe('7123456789012345678');
    expect(
      extractVideoIdFromUrl('https://tiktok.com/@user.name/video/1234567890123456789')
    ).toBe('1234567890123456789');
    expect(
      extractVideoIdFromUrl('https://m.tiktok.com/@user/video/9876543210123456789')
    ).toBe('9876543210123456789');
  });

  it('extracts ID from relative video paths and URLs with query/hash params', () => {
    expect(extractVideoIdFromUrl('/@user/video/1234567890123456789')).toBe(
      '1234567890123456789'
    );
    expect(
      extractVideoIdFromUrl(
        'https://www.tiktok.com/@user/video/1234567890123456789?is_from_webapp=1&sender_device=pc#top'
      )
    ).toBe('1234567890123456789');
    expect(
      extractVideoIdFromUrl('/@user/video/1234567890123456789/?lang=en')
    ).toBe('1234567890123456789');
  });

  it('rejects invalid, non-video, photo, non-TikTok, and non-numeric paths without guessing', () => {
    expect(extractVideoIdFromUrl(null)).toBeNull();
    expect(extractVideoIdFromUrl(undefined)).toBeNull();
    expect(extractVideoIdFromUrl('')).toBeNull();
    expect(extractVideoIdFromUrl('not-a-url')).toBeNull();
    expect(extractVideoIdFromUrl('https://www.tiktok.com/@user')).toBeNull();
    expect(
      extractVideoIdFromUrl('https://www.tiktok.com/@user/photo/7123456789012345678')
    ).toBeNull();
    expect(
      extractVideoIdFromUrl('https://www.tiktok.com/@user/video/abc123456')
    ).toBeNull();
    expect(
      extractVideoIdFromUrl('https://www.tiktok.com/@user/video/')
    ).toBeNull();
    expect(
      extractVideoIdFromUrl('https://evil.example.com/@user/video/7123456789012345678')
    ).toBeNull();
    expect(
      extractVideoIdFromUrl('javascript://www.tiktok.com/@user/video/7123456789012345678')
    ).toBeNull();
    expect(
      extractVideoIdFromUrl('https://www.tiktok.com/music/song-7123456789012345678')
    ).toBeNull();
  });

  it('strictly matches /video/(\\d+) even for shorter numeric IDs (documents current contract)', () => {
    // Current extractVideoIdFromUrl uses /\/video\/(\d+)(?:[/?#]|$)/
    expect(extractVideoIdFromUrl('https://www.tiktok.com/@user/video/123')).toBe('123');
    expect(extractVideoIdFromUrl('https://www.tiktok.com/@user/video/123abc')).toBeNull();
  });
});

describe('parseTikTokProfileUrl', () => {
  it('accepts valid profile URLs with dots, underscores, trailing slash, and query strings', () => {
    expect(parseTikTokProfileUrl('https://www.tiktok.com/@user')).toEqual({
      username: 'user',
      profileUrl: 'https://www.tiktok.com/@user',
      pathname: '/@user',
    });

    expect(parseTikTokProfileUrl('https://www.tiktok.com/@User.Name_1/')).toEqual({
      username: 'user.name_1',
      profileUrl: 'https://www.tiktok.com/@user.name_1',
      pathname: '/@user.name_1',
    });

    expect(
      parseTikTokProfileUrl('https://www.tiktok.com/@creator?lang=vi-VN&tab=reposts')
    ).toEqual({
      username: 'creator',
      profileUrl: 'https://www.tiktok.com/@creator',
      pathname: '/@creator',
    });

    expect(parseTikTokProfileUrl('https://www.tiktok.com/@creator#liked')).toEqual({
      username: 'creator',
      profileUrl: 'https://www.tiktok.com/@creator',
      pathname: '/@creator',
    });
  });

  it('rejects excluded TikTok routes, video detail pages, and non-TikTok domains', () => {
    const rejected = [
      'https://www.tiktok.com/',
      'https://www.tiktok.com/foryou',
      'https://www.tiktok.com/following',
      'https://www.tiktok.com/search?q=cats',
      'https://www.tiktok.com/live',
      'https://www.tiktok.com/explore',
      'https://www.tiktok.com/@user/video/1234567890123456789',
      'https://www.tiktok.com/@user/photo/1234567890123456789',
      'https://www.youtube.com/@user',
      'https://example.com/@user',
      'ftp://www.tiktok.com/@user',
      'not a url',
      '',
    ];

    for (const url of rejected) {
      expect(parseTikTokProfileUrl(url), `expected null for ${url}`).toBeNull();
    }
  });
});

describe('normalizeVideoUrl', () => {
  it('prefers valid original TikTok URL matching videoId and strips tracking query params', () => {
    expect(
      normalizeVideoUrl(
        'https://www.tiktok.com/@original_author/video/7123456789012345678?ref=share',
        'profile_owner',
        '7123456789012345678'
      )
    ).toBe('https://www.tiktok.com/@original_author/video/7123456789012345678');

    expect(
      normalizeVideoUrl(
        '/@rel_author/video/7123456789012345678?lang=en',
        'profile_owner',
        '7123456789012345678'
      )
    ).toBe('https://www.tiktok.com/@rel_author/video/7123456789012345678');
  });

  it('falls back to canonical profile video URL when raw URL is invalid, wrong domain, or mismatched ID', () => {
    expect(
      normalizeVideoUrl(
        'https://www.tiktok.com/@user/video/9999999999999999999',
        '@MyUser',
        '7123456789012345678'
      )
    ).toBe('https://www.tiktok.com/@myuser/video/7123456789012345678');

    expect(
      normalizeVideoUrl(
        'https://evil.example/@user/video/7123456789012345678',
        'myuser',
        '7123456789012345678'
      )
    ).toBe('https://www.tiktok.com/@myuser/video/7123456789012345678');

    expect(normalizeVideoUrl(null, 'myuser', '7123456789012345678')).toBe(
      'https://www.tiktok.com/@myuser/video/7123456789012345678'
    );
  });
});

describe('thumbnail helpers', () => {
  it('identifies likely avatar URLs accurately', () => {
    expect(isLikelyAvatarUrl('https://p16.tiktokcdn.com/tos-alisg-avt-0068/abc.jpeg')).toBe(true);
    expect(isLikelyAvatarUrl('https://cdn.example.com/avt-123/pic.jpg')).toBe(true);
    expect(isLikelyAvatarUrl('https://cdn.example.com/user_avatar_100.png')).toBe(true);
    expect(isLikelyAvatarUrl('https://cdn.example.com/profile_pic.webp')).toBe(true);
    expect(isLikelyAvatarUrl('https://cdn.example.com/img~c5_100x100.jpeg')).toBe(true);
    expect(isLikelyAvatarUrl('https://p16-sign.tiktokcdn.com/obj/tos-useast2a-p-0037/cover123.jpeg')).toBe(false);
    expect(isLikelyAvatarUrl('')).toBe(false);
  });

  it('sanitizes thumbnail URLs', () => {
    expect(sanitizeThumbnailUrl('https://p16-sign.tiktokcdn.com/obj/cover.jpeg')).toBe(
      'https://p16-sign.tiktokcdn.com/obj/cover.jpeg'
    );
    expect(sanitizeThumbnailUrl('https://p16.tiktokcdn.com/tos-alisg-avt-0068/abc.jpeg')).toBeNull();
    expect(sanitizeThumbnailUrl('data:image/svg+xml;base64,PHN2Zz4=')).toBeNull();
    expect(sanitizeThumbnailUrl('javascript:alert(1)')).toBeNull();
    expect(sanitizeThumbnailUrl(null)).toBeNull();
  });

  it('picks the best non-avatar URL from srcset', () => {
    const srcset = [
      'https://p16.tiktokcdn.com/tos-alisg-avt-0068/huge-avatar.jpg 4000w',
      'https://cdn.tiktokcdn.com/cover-small.jpg 320w',
      'https://cdn.tiktokcdn.com/cover-large.jpg 1080w',
      'https://cdn.tiktokcdn.com/cover-med.jpg 640w',
    ].join(', ');
    expect(pickBestSrcsetUrl(srcset)).toBe('https://cdn.tiktokcdn.com/cover-large.jpg');

    const densitySrcset =
      'https://cdn.tiktokcdn.com/cover-1x.jpg 1x, https://cdn.tiktokcdn.com/cover-2x.jpg 2x';
    expect(pickBestSrcsetUrl(densitySrcset)).toBe('https://cdn.tiktokcdn.com/cover-2x.jpg');
    expect(pickBestSrcsetUrl('data:image/png;base64,abc 1x')).toBeNull();
    expect(pickBestSrcsetUrl('')).toBeNull();
  });

  it('extracts valid non-avatar URL from CSS background-image', () => {
    expect(
      extractCssBackgroundUrl('url("https://cdn.tiktokcdn.com/cover.webp")')
    ).toBe('https://cdn.tiktokcdn.com/cover.webp');
    expect(
      extractCssBackgroundUrl("linear-gradient(#000,#111), url('https://cdn.tiktokcdn.com/bg.jpg')")
    ).toBe('https://cdn.tiktokcdn.com/bg.jpg');
    expect(
      extractCssBackgroundUrl('url(https://cdn.tiktokcdn.com/tos-alisg-avt-0068/a.jpg)')
    ).toBeNull();
    expect(extractCssBackgroundUrl('url(data:image/svg+xml;utf8,<svg/>)')).toBeNull();
    expect(extractCssBackgroundUrl('none')).toBeNull();
  });
});

describe('mergeVideoRecord', () => {
  it('returns updated=false when incoming record adds nothing new', () => {
    const existing = makeVideo({ collectedAt: 1000, caption: 'My awesome video caption' });
    const incoming = makeVideo({ collectedAt: 2000, caption: 'My awesome video caption' });

    const { merged, updated } = mergeVideoRecord(existing, incoming);
    expect(updated).toBe(false);
    expect(merged.collectedAt).toBe(1000);
    expect(merged.thumbnailUrl).toBe(existing.thumbnailUrl);
  });

  it('upgrades missing thumbnail and flips status to complete', () => {
    const existing = makeVideo({
      thumbnailUrl: null,
      status: 'missing_thumbnail',
      collectedAt: 1000,
    });
    const incoming = makeVideo({
      thumbnailUrl: 'https://p16-sign.tiktokcdn.com/obj/new-cover.jpeg',
      status: 'complete',
      collectedAt: 2000,
      updatedAt: 2000,
    });

    const { merged, updated } = mergeVideoRecord(existing, incoming);
    expect(updated).toBe(true);
    expect(merged.thumbnailUrl).toBe('https://p16-sign.tiktokcdn.com/obj/new-cover.jpeg');
    expect(merged.status).toBe('complete');
    expect(merged.collectedAt).toBe(1000);
    expect(merged.updatedAt).toBe(2000);
  });

  it('upgrades richer caption and ignores weaker/shorter caption', () => {
    const existing = makeVideo({ caption: 'Short' });
    const richer = makeVideo({ caption: 'Short caption expanded with full description!' });

    const upgraded = mergeVideoRecord(existing, richer);
    expect(upgraded.updated).toBe(true);
    expect(upgraded.merged.caption).toBe(richer.caption);

    const weaker = makeVideo({ caption: 'Tiny' });
    const ignored = mergeVideoRecord(upgraded.merged, weaker);
    expect(ignored.updated).toBe(false);
    expect(ignored.merged.caption).toBe(richer.caption);
  });
});

describe('escapeHtml and sanitizeFilenamePart', () => {
  it('escapes all dangerous HTML characters', () => {
    expect(escapeHtml(`<script>alert("x" & 'y' + \`z\`)</script>`)).toBe(
      '&lt;script&gt;alert(&quot;x&quot; &amp; &#39;y&#39; + &#96;z&#96;)&lt;/script&gt;'
    );
  });

  it('sanitizes filename parts for cross-platform safety', () => {
    expect(sanitizeFilenamePart('@My.User / Name:1?*')).toBe('my.user_name_1');
    expect(sanitizeFilenamePart('   ...   ')).toBe('export');
    expect(sanitizeFilenamePart('___test___')).toBe('test');
    expect(sanitizeFilenamePart('a'.repeat(100)).length).toBeLessThanOrEqual(64);
  });
});

describe('debounce and throttle', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('debounces rapid calls and supports flush/cancel', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const debounced = debounce(fn, 200);

    debounced('a');
    debounced('b');
    debounced('c');
    expect(fn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(199);
    expect(fn).not.toHaveBeenCalled();

    vi.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith('c');

    debounced('d');
    debounced.flush();
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith('d');

    debounced('e');
    debounced.cancel();
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('throttles bursts with leading and trailing execution and supports cancel', () => {
    vi.useFakeTimers();
    const fn = vi.fn();
    const throttled = throttle(fn, 300);

    throttled(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenLastCalledWith(1);

    throttled(2);
    throttled(3);
    expect(fn).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(300);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith(3);

    vi.advanceTimersByTime(300);
    throttled(4);
    expect(fn).toHaveBeenCalledTimes(3);
    throttled(5);
    throttled.cancel();
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(3);
  });
});
