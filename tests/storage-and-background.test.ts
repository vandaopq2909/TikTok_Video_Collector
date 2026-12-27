import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dispatchMessage,
  handleTabActivated,
  handleTabRemoved,
  handleTabUpdated,
} from '../src/background/handlers';
import {
  DebouncedBatchQueue,
  appendDiagnostic,
  clearAllData,
  clearProfile,
  getDiagnostics,
  getProfile,
  getSettings,
  getStorageSchema,
  migrateSchema,
  saveSettings,
  upsertVideosBatch,
} from '../src/shared/storage';
import { CURRENT_SCHEMA_VERSION, MAX_DIAGNOSTIC_LOGS } from '../src/shared/constants';
import type { CollectedVideo } from '../src/shared/types';

function createMemoryStorageArea(options: { throwQuota?: boolean } = {}) {
  const store = new Map<string, unknown>();

  const area = {
    store,
    get: vi.fn(async (keys?: string | string[] | Record<string, unknown> | null) => {
      const result: Record<string, unknown> = {};
      if (!keys) {
        for (const [k, v] of store.entries()) {
          result[k] = structuredClone(v);
        }
        return result;
      }
      if (typeof keys === 'string') {
        if (store.has(keys)) result[keys] = structuredClone(store.get(keys));
        return result;
      }
      if (Array.isArray(keys)) {
        for (const key of keys) {
          if (store.has(key)) result[key] = structuredClone(store.get(key));
        }
        return result;
      }
      for (const [key, fallback] of Object.entries(keys)) {
        result[key] = store.has(key) ? structuredClone(store.get(key)) : fallback;
      }
      return result;
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      if (options.throwQuota) {
        throw new Error('QUOTA_BYTES quota exceeded');
      }
      for (const [key, value] of Object.entries(items)) {
        store.set(key, structuredClone(value));
      }
    }),
    remove: vi.fn(async (keys: string | string[]) => {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const key of list) store.delete(key);
    }),
    clear: vi.fn(async () => {
      store.clear();
    }),
  };

  return area;
}

function setupChromeMock(options: { throwQuotaOnLocalSet?: boolean } = {}) {
  const local = createMemoryStorageArea({ throwQuota: options.throwQuotaOnLocalSet });
  const session = createMemoryStorageArea();

  const tabsMap = new Map<number, chrome.tabs.Tab>([
    [
      42,
      {
        id: 42,
        index: 0,
        pinned: false,
        highlighted: true,
        windowId: 1,
        active: true,
        incognito: false,
        selected: true,
        discarded: false,
        autoDiscardable: true,
        groupId: -1,
        url: 'https://www.tiktok.com/@creator_a',
      } as chrome.tabs.Tab,
    ],
  ]);

  const badgeText = vi.fn(async () => {});
  const badgeBg = vi.fn(async () => {});
  const badgeColor = vi.fn(async () => {});
  const tabsSendMessage = vi.fn(async () => ({ ok: true }));
  const runtimeSendMessage = vi.fn(async () => {
    throw new Error('Receiving end does not exist.');
  });

  const chromeMock = {
    storage: {
      local,
      session,
    },
    tabs: {
      query: vi.fn(async (queryInfo: chrome.tabs.QueryInfo) => {
        const list = Array.from(tabsMap.values());
        if (queryInfo.active) {
          return list.filter((t) => t.active);
        }
        return list;
      }),
      get: vi.fn(async (tabId: number) => {
        const tab = tabsMap.get(tabId);
        if (!tab) throw new Error(`No tab with id: ${tabId}`);
        return tab;
      }),
      sendMessage: tabsSendMessage,
    },
    action: {
      setBadgeText: badgeText,
      setBadgeBackgroundColor: badgeBg,
      setBadgeTextColor: badgeColor,
    },
    runtime: {
      id: 'mock-extension-id',
      lastError: undefined,
      sendMessage: runtimeSendMessage,
    },
  };

  vi.stubGlobal('chrome', chromeMock);

  return {
    local,
    session,
    tabsMap,
    badgeText,
    badgeBg,
    badgeColor,
    tabsSendMessage,
    runtimeSendMessage,
  };
}

function makeVideo(id: string, overrides: Partial<CollectedVideo> = {}): CollectedVideo {
  return {
    videoId: id,
    username: 'creator_a',
    videoUrl: `https://www.tiktok.com/@creator_a/video/${id}`,
    thumbnailUrl: `https://p16-sign.tiktokcdn.com/obj/${id}.jpeg`,
    caption: `Video ${id}`,
    collectedAt: 1700000000000,
    source: 'dom_initial',
    status: 'complete',
    ...overrides,
  };
}

describe('storage layer', () => {
  beforeEach(() => {
    setupChromeMock();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('migrates legacy schema, merges case-variant usernames, and deduplicates videos', () => {
    const migrated = migrateSchema({
      profiles: {
        '@Creator_A': {
          username: 'Creator_A',
          videos: [
            makeVideo('1111111111111111111', { thumbnailUrl: null, status: 'missing_thumbnail', caption: 'Short' }),
            { videoId: 'not-numeric', username: 'Creator_A' },
          ],
        },
        creator_a: {
          username: 'creator_a',
          videos: [
            makeVideo('1111111111111111111', {
              thumbnailUrl: 'https://p16-sign.tiktokcdn.com/obj/upgraded.jpeg',
              caption: 'Short caption upgraded!',
            }),
            makeVideo('2222222222222222222'),
          ],
        },
      },
      settings: { autoCollect: false, theme: 'invalid-theme' },
    });

    expect(migrated.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(Object.keys(migrated.profiles)).toEqual(['creator_a']);
    const profile = migrated.profiles.creator_a;
    expect(profile.totalVideos).toBe(2);
    const v1 = profile.videos.find((v) => v.videoId === '1111111111111111111');
    expect(v1?.thumbnailUrl).toBe('https://p16-sign.tiktokcdn.com/obj/upgraded.jpeg');
    expect(v1?.status).toBe('complete');
    expect(v1?.caption).toBe('Short caption upgraded!');
    expect(migrated.settings).toEqual({
      autoCollect: false,
      theme: 'system',
      showNotifications: true,
    });
  });

  it('validates, deduplicates across batches, upgrades missing thumbnail, and clears profiles', async () => {
    const first = await upsertVideosBatch(
      '@Creator_A',
      'https://www.tiktok.com/@Creator_A',
      [
        makeVideo('1000000000000000001', { thumbnailUrl: null, status: 'missing_thumbnail' }),
        makeVideo('invalid-id'),
        makeVideo('1000000000000000002', {
          thumbnailUrl: 'https://p16.tiktokcdn.com/tos-alisg-avt-0068/avatar.jpeg',
        }),
      ]
    );
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(first.data.newlyAdded).toBe(2);
    expect(first.data.missingThumbnail).toBe(2); // avatar URL rejected!

    const second = await upsertVideosBatch(
      'creator_a',
      'https://www.tiktok.com/@creator_a',
      [
        makeVideo('1000000000000000001', {
          thumbnailUrl: 'https://p16-sign.tiktokcdn.com/obj/fixed.jpeg',
          status: 'complete',
        }),
        makeVideo('1000000000000000002', {
          thumbnailUrl: null,
          status: 'missing_thumbnail',
        }),
        makeVideo('1000000000000000003'),
      ]
    );
    expect(second.ok).toBe(true);
    if (!second.ok) return;
    expect(second.data.newlyAdded).toBe(1);
    expect(second.data.updated).toBe(1);
    expect(second.data.duplicateSkipped).toBe(1);
    expect(second.data.profile.totalVideos).toBe(3);

    const cleared = await clearProfile('creator_a');
    expect(cleared).toEqual({ ok: true, data: true });

    const afterClear = await getProfile('creator_a');
    expect(afterClear).toEqual({ ok: true, data: null });
  });

  it('handles QUOTA_EXCEEDED errors gracefully without throwing', async () => {
    setupChromeMock({ throwQuotaOnLocalSet: true });

    const res = await upsertVideosBatch('creator_a', 'https://www.tiktok.com/@creator_a', [
      makeVideo('1000000000000000001'),
    ]);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.code).toBe('QUOTA_EXCEEDED');
    }
  });

  it('persists settings, caps diagnostics logs, and clears all data preserving settings', async () => {
    const saved = await saveSettings({ autoCollect: false, theme: 'dark' });
    expect(saved).toEqual({
      ok: true,
      data: { autoCollect: false, theme: 'dark', showNotifications: true },
    });

    for (let i = 0; i < MAX_DIAGNOSTIC_LOGS + 25; i++) {
      await appendDiagnostic({
        level: 'info',
        source: 'content',
        message: `Log ${i}`,
      });
    }

    const logs = await getDiagnostics();
    expect(logs.ok).toBe(true);
    if (logs.ok) {
      expect(logs.data.length).toBe(MAX_DIAGNOSTIC_LOGS);
      expect(logs.data[logs.data.length - 1].message).toBe(
        `Log ${MAX_DIAGNOSTIC_LOGS + 24}`
      );
    }

    await upsertVideosBatch('user1', 'https://www.tiktok.com/@user1', [
      makeVideo('1000000000000000001', { username: 'user1' }),
    ]);

    const cleared = await clearAllData();
    expect(cleared).toEqual({ ok: true, data: true });

    const schema = await getStorageSchema();
    expect(schema.ok).toBe(true);
    if (schema.ok) {
      expect(schema.data.profiles).toEqual({});
      expect(schema.data.diagnostics).toEqual([]);
      expect(schema.data.settings).toEqual({
        autoCollect: false,
        theme: 'dark',
        showNotifications: true,
      });
    }

    expect(await getSettings()).toEqual({
      ok: true,
      data: { autoCollect: false, theme: 'dark', showNotifications: true },
    });
  });

  it('batches and deduplicates writes in DebouncedBatchQueue', async () => {
    vi.useFakeTimers();
    const onFlushed = vi.fn();
    const queue = new DebouncedBatchQueue({
      debounceMs: 200,
      maxBatchSize: 3,
      onFlushed,
    });

    queue.enqueue('creator_a', 'https://www.tiktok.com/@creator_a', makeVideo('1000000000000000001', { thumbnailUrl: null, status: 'missing_thumbnail' }));
    queue.enqueue('creator_a', 'https://www.tiktok.com/@creator_a', makeVideo('1000000000000000001', { thumbnailUrl: 'https://cdn.tiktokcdn.com/upgraded.jpg' }));
    expect(queue.pendingCount).toBe(1);

    vi.advanceTimersByTime(250);
    await vi.waitFor(() => {
      expect(onFlushed).toHaveBeenCalledTimes(1);
    });

    const profile = await getProfile('creator_a');
    expect(profile.ok).toBe(true);
    if (profile.ok) {
      expect(profile.data?.totalVideos).toBe(1);
      expect(profile.data?.videos[0].thumbnailUrl).toBe('https://cdn.tiktokcdn.com/upgraded.jpg');
    }

    // Immediate flush when reaching maxBatchSize
    queue.enqueueMany('creator_a', 'https://www.tiktok.com/@creator_a', [
      makeVideo('1000000000000000002'),
      makeVideo('1000000000000000003'),
      makeVideo('1000000000000000004'),
    ]);
    await vi.waitFor(() => {
      expect(onFlushed).toHaveBeenCalledTimes(2);
    });
    expect(queue.pendingCount).toBe(0);
  });
});

describe('background message dispatcher & SW lifecycle', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('runs the full collector lifecycle and persists across simulated SW restart', async () => {
    const mock = setupChromeMock();
    const contentSender = {
      tab: mock.tabsMap.get(42),
    } as chrome.runtime.MessageSender;
    const popupSender = {} as chrome.runtime.MessageSender;

    // 1. PROFILE_DETECTED
    const detected = await dispatchMessage(
      {
        type: 'PROFILE_DETECTED',
        payload: {
          username: 'creator_a',
          profileUrl: 'https://www.tiktok.com/@creator_a',
          detectedAt: 1700000000000,
        },
      },
      contentSender
    );
    expect(detected.ok).toBe(true);

    // 2. COLLECTOR_STARTED
    const started = await dispatchMessage(
      {
        type: 'COLLECTOR_STARTED',
        payload: {
          username: 'creator_a',
          profileUrl: 'https://www.tiktok.com/@creator_a',
          autoCollect: true,
        },
      },
      contentSender
    );
    expect(started.ok).toBe(true);

    // 3. VIDEO_DISCOVERED
    const discovered = await dispatchMessage(
      {
        type: 'VIDEO_DISCOVERED',
        payload: {
          username: 'creator_a',
          profileUrl: 'https://www.tiktok.com/@creator_a',
          videos: [
            makeVideo('1000000000000000001', { thumbnailUrl: null, status: 'missing_thumbnail' }),
            makeVideo('1000000000000000002', { caption: 'Second clip' }),
          ],
        },
      },
      contentSender
    );
    expect(discovered.ok).toBe(true);
    expect(mock.badgeText).toHaveBeenCalledWith({ tabId: 42, text: '2' });

    // 4. VIDEO_UPDATED (thumbnail recovery)
    const updated = await dispatchMessage(
      {
        type: 'VIDEO_UPDATED',
        payload: {
          username: 'creator_a',
          profileUrl: 'https://www.tiktok.com/@creator_a',
          videos: [
            makeVideo('1000000000000000001', {
              thumbnailUrl: 'https://p16-sign.tiktokcdn.com/obj/recovered.jpeg',
              status: 'complete',
            }),
          ],
        },
      },
      contentSender
    );
    expect(updated.ok).toBe(true);
    if (updated.ok) {
      const data = updated.data as { missingThumbnail: number; updated: number };
      expect(data.updated).toBe(1);
      expect(data.missingThumbnail).toBe(0);
    }

    // 5. Pause & Resume from popup forwards to tab
    await dispatchMessage(
      { type: 'COLLECTOR_PAUSED', payload: { tabId: 42, username: 'creator_a' } },
      popupSender
    );
    expect(mock.badgeText).toHaveBeenCalledWith({ tabId: 42, text: 'II' });
    expect(mock.tabsSendMessage).toHaveBeenCalledWith(
      42,
      expect.objectContaining({ type: 'COLLECTOR_PAUSED' })
    );

    await dispatchMessage(
      { type: 'COLLECTOR_RESUMED', payload: { tabId: 42, username: 'creator_a' } },
      popupSender
    );
    expect(mock.badgeText).toHaveBeenCalledWith({ tabId: 42, text: '2' });

    // Simulate MV3 service worker restart (re-importing handlers fresh while chrome.storage persists)
    vi.resetModules();
    const restarted = await import('../src/background/handlers');

    // 6. GET_CURRENT_PROFILE after restart
    const current = await restarted.dispatchMessage(
      { type: 'GET_CURRENT_PROFILE', payload: { tabId: 42 } },
      popupSender
    );
    expect(current.ok).toBe(true);
    if (current.ok) {
      const snap = current.data as {
        isTikTokProfile: boolean;
        isConnected: boolean;
        profile: { totalVideos: number };
      };
      expect(snap.isTikTokProfile).toBe(true);
      expect(snap.isConnected).toBe(true);
      expect(snap.profile.totalVideos).toBe(2);
    }

    // 7. GET_PROFILE_VIDEOS with search filter
    const filtered = await restarted.dispatchMessage(
      {
        type: 'GET_PROFILE_VIDEOS',
        payload: { username: 'creator_a', search: 'second', filter: 'with_thumbnail', sort: 'newest' },
      },
      popupSender
    );
    expect(filtered.ok).toBe(true);
    if (filtered.ok) {
      const res = filtered.data as { filteredCount: number; totalCount: number };
      expect(res.totalCount).toBe(2);
      expect(res.filteredCount).toBe(1);
    }

    // 8. EXPORT_REQUEST
    const exported = await restarted.dispatchMessage(
      { type: 'EXPORT_REQUEST', payload: { username: 'creator_a', format: 'txt' } },
      popupSender
    );
    expect(exported.ok).toBe(true);
    if (exported.ok) {
      const res = exported.data as { count: number; content: string };
      expect(res.count).toBe(2);
      expect(res.content).toContain('1000000000000000001');
    }

    // 9. UPDATE_SETTINGS & DIAGNOSTIC_LOG
    const settingsRes = await restarted.dispatchMessage(
      { type: 'UPDATE_SETTINGS', payload: { theme: 'dark', autoCollect: false } },
      popupSender
    );
    expect(settingsRes.ok).toBe(true);
    expect(mock.tabsSendMessage).toHaveBeenCalledWith(
      42,
      expect.objectContaining({ type: 'UPDATE_SETTINGS' })
    );

    const logRes = await restarted.dispatchMessage(
      {
        type: 'DIAGNOSTIC_LOG',
        payload: { level: 'warn', source: 'content', message: 'Selector fallback used' },
      },
      contentSender
    );
    expect(logRes.ok).toBe(true);

    // 10. CLEAR_PROFILE
    const clearProfileRes = await restarted.dispatchMessage(
      { type: 'CLEAR_PROFILE', payload: { username: 'creator_a' } },
      popupSender
    );
    expect(clearProfileRes).toEqual({ ok: true, data: { cleared: true, username: 'creator_a' } });

    // Seed another profile then CLEAR_ALL_DATA
    await upsertVideosBatch('creator_b', 'https://www.tiktok.com/@creator_b', [
      makeVideo('2000000000000000001', { username: 'creator_b' }),
    ]);
    const clearAllRes = await restarted.dispatchMessage({ type: 'CLEAR_ALL_DATA' }, popupSender);
    expect(clearAllRes).toEqual({ ok: true, data: { cleared: true } });
    expect(await getProfile('creator_b')).toEqual({ ok: true, data: null });
  });

  it('updates badge and session state across tab lifecycle events', async () => {
    const mock = setupChromeMock();
    const contentSender = { tab: mock.tabsMap.get(42) } as chrome.runtime.MessageSender;

    await dispatchMessage(
      {
        type: 'COLLECTOR_STARTED',
        payload: { username: 'creator_a', profileUrl: 'https://www.tiktok.com/@creator_a' },
      },
      contentSender
    );

    await handleTabActivated({ tabId: 42, windowId: 1 });
    expect(mock.badgeText).toHaveBeenCalledWith({ tabId: 42, text: '•' });

    // Navigate away to non-profile URL -> clears badge & sets unsupported
    await handleTabUpdated(
      42,
      { url: 'https://www.tiktok.com/foryou' },
      mock.tabsMap.get(42)!
    );
    expect(mock.badgeText).toHaveBeenCalledWith({ tabId: 42, text: '' });

    // Close tab -> removes session entry
    await handleTabRemoved(42);
    expect(mock.session.store.get('tabSessions')).toEqual({});
  });
});
