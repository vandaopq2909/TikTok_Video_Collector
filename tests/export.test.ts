import { describe, expect, it, vi, afterEach } from 'vitest';
import {
  buildExportFilename,
  exportToCsv,
  exportToHtmlGallery,
  exportToJson,
  exportToTxt,
  generateExportFile,
  triggerBrowserDownload,
} from '../src/shared/export';
import type { CollectedVideo } from '../src/shared/types';

const FIXED_ISO = '2026-12-27T13:35:00.000Z';

function makeVideos(): CollectedVideo[] {
  return [
    {
      videoId: '7123456789012345678',
      username: 'creator_vn',
      videoUrl: 'https://www.tiktok.com/@creator_vn/video/7123456789012345678',
      thumbnailUrl: 'https://p16-sign.tiktokcdn.com/obj/thumb1.jpeg',
      caption: 'Xin chào Việt Nam! "Món ngon" mỗi ngày\n#amthuc',
      collectedAt: Date.parse('2026-12-27T10:00:00.000Z'),
      updatedAt: Date.parse('2026-12-27T10:05:00.000Z'),
      source: 'dom_initial',
      status: 'complete',
    },
    {
      videoId: '7987654321098765432',
      username: 'creator_vn',
      videoUrl: 'https://www.tiktok.com/@creator_vn/video/7987654321098765432',
      thumbnailUrl: null,
      caption: 'Second video without thumbnail',
      collectedAt: Date.parse('2026-12-27T11:00:00.000Z'),
      source: 'dom_scroll',
      status: 'missing_thumbnail',
    },
  ];
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('buildExportFilename', () => {
  it('sanitizes username and formats sortable UTC timestamp with correct extension', () => {
    expect(buildExportFilename('@My/User Name!', 'json', FIXED_ISO)).toBe(
      'tiktok_my_user_name_20261227_133500.json'
    );
    expect(buildExportFilename('creator_vn', 'csv', FIXED_ISO)).toBe(
      'tiktok_creator_vn_20261227_133500.csv'
    );
    expect(buildExportFilename('creator_vn', 'txt', FIXED_ISO)).toBe(
      'tiktok_creator_vn_20261227_133500.txt'
    );
    expect(buildExportFilename('creator_vn', 'html', FIXED_ISO)).toBe(
      'tiktok_creator_vn_20261227_133500_gallery.html'
    );
  });
});

describe('exportToJson', () => {
  it('produces pretty JSON with metadata and all video fields', () => {
    const videos = makeVideos();
    const file = exportToJson({
      username: '@creator_vn',
      profileUrl: 'https://www.tiktok.com/@creator_vn',
      videos,
      exportedAt: FIXED_ISO,
    });

    expect(file.mimeType).toContain('application/json');
    expect(file.filename).toBe('tiktok_creator_vn_20261227_133500.json');
    expect(file.byteSize).toBe(new TextEncoder().encode(file.content).byteLength);

    const parsed = JSON.parse(file.content) as {
      schemaVersion: number;
      username: string;
      profileUrl: string;
      exportedAt: string;
      totalVideos: number;
      videos: Array<Record<string, unknown>>;
    };

    expect(parsed.schemaVersion).toBe(1);
    expect(parsed.username).toBe('creator_vn');
    expect(parsed.profileUrl).toBe('https://www.tiktok.com/@creator_vn');
    expect(parsed.exportedAt).toBe(FIXED_ISO);
    expect(parsed.totalVideos).toBe(2);
    expect(parsed.videos[0]).toEqual({
      videoId: '7123456789012345678',
      username: 'creator_vn',
      videoUrl: 'https://www.tiktok.com/@creator_vn/video/7123456789012345678',
      thumbnailUrl: 'https://p16-sign.tiktokcdn.com/obj/thumb1.jpeg',
      caption: 'Xin chào Việt Nam! "Món ngon" mỗi ngày\n#amthuc',
      collectedAt: Date.parse('2026-12-27T10:00:00.000Z'),
      updatedAt: Date.parse('2026-12-27T10:05:00.000Z'),
      source: 'dom_initial',
      status: 'complete',
    });
    expect(parsed.videos[1].thumbnailUrl).toBeNull();
    expect(parsed.videos[1].updatedAt).toBeNull();
  });
});

describe('exportToCsv', () => {
  it('prepends UTF-8 BOM, handles RFC 4180 quotes/newlines/Vietnamese Unicode, and neutralizes formula injection', () => {
    const formulaPrefixes = ['=', '+', '-', '@', '\t', '\r'];
    const videos: CollectedVideo[] = [
      ...makeVideos(),
      ...formulaPrefixes.map((prefix, idx) => ({
        videoId: `700000000000000000${idx}`,
        username: 'tester',
        videoUrl: `https://www.tiktok.com/@tester/video/700000000000000000${idx}`,
        thumbnailUrl: null,
        caption: `${prefix}CMD("calc")`,
        collectedAt: 1700000000000 + idx,
        source: 'dom_initial' as const,
        status: 'missing_thumbnail' as const,
      })),
    ];

    const file = exportToCsv({
      username: 'creator_vn',
      videos,
      exportedAt: FIXED_ISO,
    });

    expect(file.mimeType).toContain('text/csv');
    expect(file.content.startsWith('\uFEFF')).toBe(true);
    expect(file.byteSize).toBe(new TextEncoder().encode(file.content).byteLength);

    const withoutBom = file.content.slice(1);
    expect(withoutBom.startsWith('videoId,username,videoUrl,thumbnailUrl,caption,collectedAt,updatedAt,source,status\r\n')).toBe(true);

    // RFC 4180 escaped quotes & newline preserved with Vietnamese Unicode
    expect(withoutBom).toContain('"Xin chào Việt Nam! ""Món ngon"" mỗi ngày\n#amthuc"');

    // Formula injection prefixes are neutralized with leading single quote
    expect(withoutBom).toContain(`"'=CMD(""calc"")"`);
    expect(withoutBom).toContain(`"'+CMD(""calc"")"`);
    expect(withoutBom).toContain(`"'-CMD(""calc"")"`);
    expect(withoutBom).toContain(`"'@CMD(""calc"")"`);
    expect(withoutBom).toContain(`"'\tCMD(""calc"")"`);
    expect(withoutBom).toContain(`"'\rCMD(""calc"")"`);
  });
});

describe('exportToTxt', () => {
  it('outputs deduplicated video IDs only while preserving original order', () => {
    const videos: CollectedVideo[] = [
      { ...makeVideos()[0], videoId: '1111111111111111111' },
      { ...makeVideos()[1], videoId: '2222222222222222222' },
      { ...makeVideos()[0], videoId: '1111111111111111111' },
      { ...makeVideos()[1], videoId: '3333333333333333333' },
      { ...makeVideos()[0], videoId: '   ' },
    ];

    const file = exportToTxt({
      username: 'creator_vn',
      videos,
      exportedAt: FIXED_ISO,
    });

    expect(file.mimeType).toContain('text/plain');
    expect(file.content).toBe(
      ['1111111111111111111', '2222222222222222222', '3333333333333333333'].join('\n')
    );
  });
});

describe('exportToHtmlGallery', () => {
  it('includes thumbnails, IDs, usernames, TikTok links, filter/sort UI, and strictly escapes XSS payloads', () => {
    const maliciousCaption =
      `</script><script>alert("xss")</script><img src=x onerror="alert(1)"> & 'quote'`;
    const videos: CollectedVideo[] = [
      ...makeVideos(),
      {
        videoId: '7555555555555555555',
        username: 'attacker',
        videoUrl: 'javascript:alert(document.cookie)',
        thumbnailUrl: 'javascript:alert(1)',
        caption: maliciousCaption,
        collectedAt: Date.parse('2026-12-27T12:00:00.000Z'),
        source: 'dom_initial',
        status: 'complete',
      },
    ];

    const file = exportToHtmlGallery({
      username: 'creator_vn',
      videos,
      exportedAt: FIXED_ISO,
    });

    expect(file.mimeType).toContain('text/html');
    expect(file.filename).toBe('tiktok_creator_vn_20261227_133500_gallery.html');
    expect(file.content).toContain('https://p16-sign.tiktokcdn.com/obj/thumb1.jpeg');
    expect(file.content).toContain('7123456789012345678');
    expect(file.content).toContain('@creator_vn');
    expect(file.content).toContain('https://www.tiktok.com/@creator_vn/video/7123456789012345678');
    expect(file.content).toContain('id="search-input"');
    expect(file.content).toContain('id="thumb-filter"');
    expect(file.content).toContain('id="sort-order"');

    // No raw script injection or javascript: URLs in generated DOM or JSON data block
    expect(file.content).not.toContain('<script>alert("xss")</script>');
    expect(file.content).not.toContain('<img src=x onerror="alert(1)">');
    expect(file.content).not.toContain('href="javascript:');
    expect(file.content).not.toContain('src="javascript:');
    expect(file.content).toContain('\\u003c/script\\u003e');
    expect(file.content).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    expect(file.content).toContain('Invalid URL');

    // Parse embedded JSON block safely to confirm data integrity
    const match = /<script id="gallery-data" type="application\/json">(.*?)<\/script>/s.exec(
      file.content
    );
    expect(match).not.toBeNull();
    const embedded = JSON.parse(match![1]) as {
      totalVideos: number;
      videos: Array<{ videoId: string; videoUrl: string; thumbnailUrl: string | null }>;
    };
    expect(embedded.totalVideos).toBe(3);
    const attackerEntry = embedded.videos.find((v) => v.videoId === '7555555555555555555');
    expect(attackerEntry?.videoUrl).toBe('');
    expect(attackerEntry?.thumbnailUrl).toBeNull();
  });

  it('dispatches all formats through generateExportFile', () => {
    const videos = makeVideos();
    expect(generateExportFile('json', { username: 'u', videos }).filename).toMatch(/\.json$/);
    expect(generateExportFile('csv', { username: 'u', videos }).filename).toMatch(/\.csv$/);
    expect(generateExportFile('txt', { username: 'u', videos }).filename).toMatch(/\.txt$/);
    expect(generateExportFile('html', { username: 'u', videos }).filename).toMatch(/_gallery\.html$/);
  });
});

describe('triggerBrowserDownload', () => {
  it('creates a Blob object URL, clicks temporary anchor, and revokes the URL', () => {
    const createObjectURL = vi.fn(() => 'blob:mock-url');
    const revokeObjectURL = vi.fn();
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;

    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    try {
      const file = exportToTxt({
        username: 'creator_vn',
        videos: makeVideos(),
        exportedAt: FIXED_ISO,
      });

      const ok = triggerBrowserDownload(file);
      expect(ok).toBe(true);
      expect(createObjectURL).toHaveBeenCalledTimes(1);
      expect(clickSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
      expect(document.querySelector('a[download]')).toBeNull();
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });

  it('returns false gracefully when URL.createObjectURL or DOM is unavailable', () => {
    const origCreate = URL.createObjectURL;
    (URL as unknown as { createObjectURL?: unknown }).createObjectURL = undefined;

    try {
      const file = exportToTxt({
        username: 'creator_vn',
        videos: makeVideos(),
        exportedAt: FIXED_ISO,
      });
      expect(triggerBrowserDownload(file)).toBe(false);
    } finally {
      URL.createObjectURL = origCreate;
    }
  });
});
