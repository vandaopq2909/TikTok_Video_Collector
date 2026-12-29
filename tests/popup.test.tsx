import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Statistics } from '../src/popup/components/Statistics';
import { VideoCard } from '../src/popup/components/VideoCard';
import { ConfirmDialog } from '../src/popup/components/ConfirmDialog';
import { SearchFilterBar } from '../src/popup/components/SearchFilterBar';
import { ExportMenu } from '../src/popup/components/ExportMenu';
import { EmptyState } from '../src/popup/components/EmptyState';
import { Header } from '../src/popup/components/Header';
import { VideoList } from '../src/popup/components/VideoList';
import { VideoThumbTile } from '../src/popup/components/VideoThumbTile';
import * as openUrlModule from '../src/popup/utils/openUrl';
import * as exportModule from '../src/shared/export';
import type { CollectedVideo } from '../src/shared/types';

function makeVideo(index: number, overrides: Partial<CollectedVideo> = {}): CollectedVideo {
  const id = String(7000000000000000000n + BigInt(index));
  return {
    videoId: id,
    username: 'creator_ui',
    videoUrl: `https://www.tiktok.com/@creator_ui/video/${id}`,
    thumbnailUrl: `https://p16-sign.tiktokcdn.com/obj/thumb-${index}.jpeg`,
    caption: `Caption for video #${index}`,
    collectedAt: 1700000000000 + index * 1000,
    source: 'dom_initial',
    status: 'complete',
    ...overrides,
  };
}

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Statistics', () => {
  it('renders collection stats including display-only No thumb count', () => {
    render(
      <Statistics
        stats={{
          totalCollected: 120,
          newlyCollected: 15,
          duplicateSkipped: 8,
          missingThumbnail: 3,
        }}
      />
    );

    expect(screen.getByLabelText('Collection statistics')).toBeTruthy();
    expect(screen.getByText('120')).toBeTruthy();
    expect(screen.getByText('+15')).toBeTruthy();
    expect(screen.getByText('8')).toBeTruthy();
    expect(screen.getByText('3')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /No thumb/i })).toBeNull();
  });

  it('renders zero missing thumbnails cleanly', () => {
    render(
      <Statistics
        stats={{
          totalCollected: 10,
          newlyCollected: 10,
          duplicateSkipped: 0,
          missingThumbnail: 0,
        }}
      />
    );
    expect(screen.getByText('No thumb')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /No thumb/i })).toBeNull();
  });
});

describe('openExternalUrl', () => {
  it('passes active=true by default and active=false when requested', async () => {
    const createMock = vi.fn(async () => ({}));
    vi.stubGlobal('chrome', {
      tabs: {
        create: createMock,
      },
    });

    try {
      const url = 'https://www.tiktok.com/@creator_ui/video/7000000000000000001';
      expect(await openUrlModule.openExternalUrl(url)).toBe(true);
      expect(createMock).toHaveBeenLastCalledWith({ url, active: true });

      expect(await openUrlModule.openExternalUrl(url, { active: false })).toBe(true);
      expect(createMock).toHaveBeenLastCalledWith({ url, active: false });

      expect(await openUrlModule.openExternalUrl('javascript:alert(1)')).toBe(false);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('VideoCard', () => {
  it('renders thumbnail, caption, fallback on error, copy actions, and background-tab open button', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    const openSpy = vi.spyOn(openUrlModule, 'openExternalUrl').mockResolvedValue(true);

    const onCopyFeedback = vi.fn();
    const video = makeVideo(1);

    render(<VideoCard video={video} onCopyFeedback={onCopyFeedback} />);

    expect(screen.getByText(video.videoId)).toBeTruthy();
    expect(screen.getByText(video.caption)).toBeTruthy();

    // Copy ID
    fireEvent.click(screen.getByRole('button', { name: `Copy video ID ${video.videoId}` }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(video.videoId);
      expect(onCopyFeedback).toHaveBeenCalledWith('Video ID copied', true);
    });

    // Copy URL
    fireEvent.click(screen.getByRole('button', { name: `Copy video URL for ${video.videoId}` }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith(video.videoUrl);
      expect(onCopyFeedback).toHaveBeenCalledWith('Video URL copied', true);
    });

    // Open in background tab without switching focus
    fireEvent.click(
      screen.getByRole('button', { name: `Open video ${video.videoId} in background tab` })
    );
    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(video.videoUrl, { active: false });
      expect(onCopyFeedback).toHaveBeenCalledWith('Opened in background tab', true);
    });

    // Open in active new tab via link
    fireEvent.click(screen.getByRole('link', { name: `Open video ${video.videoId} on TikTok` }));
    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(video.videoUrl, { active: true });
    });

    // Broken image falls back to placeholder badge
    const img = screen.getByRole('img');
    fireEvent.error(img);
    expect(screen.getByText('No img')).toBeTruthy();
    expect(screen.getByText('No thumb')).toBeTruthy();
  });
});

describe('VideoThumbTile', () => {
  it('opens active tab on tile click, background tab on corner button without bubbling, and falls back on broken image', async () => {
    const openSpy = vi.spyOn(openUrlModule, 'openExternalUrl').mockResolvedValue(true);
    const onCopyFeedback = vi.fn();
    const video = makeVideo(7);

    render(<VideoThumbTile video={video} onCopyFeedback={onCopyFeedback} />);

    // Corner background-tab button should NOT trigger active tile click
    fireEvent.click(
      screen.getByRole('button', { name: `Open video ${video.videoId} in background tab` })
    );
    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledTimes(1);
      expect(openSpy).toHaveBeenCalledWith(video.videoUrl, { active: false });
      expect(onCopyFeedback).toHaveBeenCalledWith('Opened in background tab', true);
    });

    // Clicking the main thumbnail button opens active tab
    fireEvent.click(
      screen.getByRole('button', { name: `Open video ${video.videoId}: ${video.caption}` })
    );
    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledTimes(2);
      expect(openSpy).toHaveBeenLastCalledWith(video.videoUrl, { active: true });
    });

    // Broken image falls back to No img placeholder
    fireEvent.error(screen.getByRole('img'));
    expect(screen.getByText('No img')).toBeTruthy();
  });
});

describe('ConfirmDialog', () => {
  it('handles Cancel, Confirm, and Escape key safely', () => {
    const onConfirm = vi.fn();
    const onCancel = vi.fn();

    render(
      <ConfirmDialog
        open={true}
        title="Clear profile data?"
        description="This action cannot be undone."
        confirmLabel="Clear"
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    );

    expect(screen.getByRole('alertdialog')).toBeTruthy();

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalledTimes(2);

    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('renders nothing when closed', () => {
    const { container } = render(
      <ConfirmDialog
        open={false}
        title="Hidden"
        description="Hidden"
        confirmLabel="OK"
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    );
    expect(container.firstChild).toBeNull();
  });
});

describe('SearchFilterBar', () => {
  it('debounces search input, switches All/Thumbs view modes, and toggles sort order', () => {
    vi.useFakeTimers();
    const onSearchChange = vi.fn();
    const onViewModeChange = vi.fn();
    const onSortOrderChange = vi.fn();

    render(
      <SearchFilterBar
        searchQuery=""
        onSearchChange={onSearchChange}
        viewMode="all"
        onViewModeChange={onViewModeChange}
        sortOrder="newest"
        onSortOrderChange={onSortOrderChange}
        totalCount={20}
        filteredCount={20}
      />
    );

    const input = screen.getByRole('textbox', { name: /Search by video ID or caption/i });
    fireEvent.change(input, { target: { value: 'hello' } });
    expect(onSearchChange).not.toHaveBeenCalled();

    vi.advanceTimersByTime(160);
    expect(onSearchChange).toHaveBeenCalledWith('hello');

    // Old thumbnail filter tabs are removed
    expect(screen.queryByRole('button', { name: 'Has thumb' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Missing' })).toBeNull();

    // New All / Thumbs view switcher tabs
    expect(screen.getByRole('button', { name: 'All' }).getAttribute('aria-pressed')).toBe('true');
    const thumbsBtn = screen.getByRole('button', { name: 'Thumbs' });
    expect(thumbsBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(thumbsBtn);
    expect(onViewModeChange).toHaveBeenCalledWith('thumb_grid');

    fireEvent.click(screen.getByRole('button', { name: /Sort order: newest/i }));
    expect(onSortOrderChange).toHaveBeenCalledWith('oldest');
  });
});

describe('ExportMenu', () => {
  it('opens menu and triggers download via generateExportFile + triggerBrowserDownload', () => {
    const downloadSpy = vi
      .spyOn(exportModule, 'triggerBrowserDownload')
      .mockReturnValue(true);
    const onExportSuccess = vi.fn();
    const onExportError = vi.fn();
    const videos = [makeVideo(1), makeVideo(2)];

    render(
      <ExportMenu
        username="creator_ui"
        profileUrl="https://www.tiktok.com/@creator_ui"
        allVideos={videos}
        filteredVideos={videos}
        isFiltered={false}
        onExportSuccess={onExportSuccess}
        onExportError={onExportError}
      />
    );

    fireEvent.click(screen.getByRole('button', { name: /Export/i }));
    expect(screen.getByRole('menu')).toBeTruthy();

    fireEvent.click(screen.getByRole('menuitem', { name: /Export JSON/i }));
    expect(downloadSpy).toHaveBeenCalledTimes(1);
    expect(onExportSuccess).toHaveBeenCalledWith(expect.stringContaining('JSON'));
    expect(onExportError).not.toHaveBeenCalled();
  });
});

describe('EmptyState & Header', () => {
  it('renders EmptyState variants with interactive callbacks', () => {
    const onReset = vi.fn();
    const { rerender } = render(
      <EmptyState variant="not-on-profile" hasSavedProfiles={true} />
    );
    expect(screen.getByText('Open a TikTok profile')).toBeTruthy();

    rerender(
      <EmptyState variant="no-filter-matches" onResetFilters={onReset} />
    );
    fireEvent.click(screen.getByRole('button', { name: /Reset filters/i }));
    expect(onReset).toHaveBeenCalledTimes(1);

    const onResume = vi.fn();
    rerender(
      <EmptyState
        variant="no-videos"
        username="creator_ui"
        isPaused={true}
        onResume={onResume}
      />
    );
    fireEvent.click(screen.getByRole('button', { name: /Resume collector/i }));
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it('renders Header status badge, theme toggle, and settings toggle', () => {
    const onToggleTheme = vi.fn();
    const onToggleView = vi.fn();

    render(
      <Header
        badgeState="active"
        activeView="dashboard"
        isDark={false}
        errorLogCount={2}
        onToggleTheme={onToggleTheme}
        onToggleView={onToggleView}
      />
    );

    expect(screen.getByText('TikTok Video Collector')).toBeTruthy();
    expect(screen.getByText('Active')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Switch to dark theme/i }));
    expect(onToggleTheme).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Settings & diagnostics/i }));
    expect(onToggleView).toHaveBeenCalledTimes(1);
  });
});

describe('VideoList virtualization', () => {
  it('renders large datasets (5,000 videos) in list view with bounded DOM nodes and zero crashes', () => {
    const largeDataset = Array.from({ length: 5000 }, (_, i) => makeVideo(i));
    render(<VideoList videos={largeDataset} viewMode="all" onCopyFeedback={vi.fn()} />);

    const list = screen.getByRole('list');
    expect(list.getAttribute('aria-label')).toContain('5000');

    const renderedItems = screen.getAllByRole('listitem');
    // Only viewport + overscan window is rendered instead of all 5,000 cards
    expect(renderedItems.length).toBeGreaterThan(0);
    expect(renderedItems.length).toBeLessThan(30);
  });

  it('renders large datasets (5,000 videos) in virtualized 3-column thumb_grid view with bounded DOM nodes', () => {
    const largeDataset = Array.from({ length: 5000 }, (_, i) => makeVideo(i));
    const { rerender } = render(
      <VideoList videos={largeDataset} viewMode="thumb_grid" onCopyFeedback={vi.fn()} />
    );

    const list = screen.getByRole('list');
    expect(list.getAttribute('aria-label')).toContain('5000');

    const renderedItems = screen.getAllByRole('listitem');
    // Virtualized by rows of 3: only viewport + overscan rows rendered
    expect(renderedItems.length).toBeGreaterThan(0);
    expect(renderedItems.length).toBeLessThan(30);

    // Switching back to list view works cleanly without crashes
    rerender(<VideoList videos={largeDataset} viewMode="all" onCopyFeedback={vi.fn()} />);
    expect(screen.getAllByRole('listitem').length).toBeGreaterThan(0);
  });
});
