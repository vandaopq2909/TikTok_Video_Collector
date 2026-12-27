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
  it('renders counts and triggers missing-thumbnail filter callback when clicked', () => {
    const onFilterMissing = vi.fn();
    render(
      <Statistics
        stats={{
          totalCollected: 120,
          newlyCollected: 15,
          duplicateSkipped: 8,
          missingThumbnail: 3,
        }}
        onFilterMissing={onFilterMissing}
      />
    );

    expect(screen.getByLabelText('Collection statistics')).toBeTruthy();
    expect(screen.getByText('120')).toBeTruthy();
    expect(screen.getByText('+15')).toBeTruthy();
    expect(screen.getByText('8')).toBeTruthy();

    const missingBtn = screen.getByRole('button', { name: /No thumb/i });
    expect(missingBtn.hasAttribute('disabled')).toBe(false);
    fireEvent.click(missingBtn);
    expect(onFilterMissing).toHaveBeenCalledTimes(1);
  });

  it('disables missing-thumbnail button when count is zero', () => {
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
    const missingBtn = screen.getByRole('button', { name: /No thumb/i });
    expect(missingBtn.hasAttribute('disabled')).toBe(true);
  });
});

describe('VideoCard', () => {
  it('renders thumbnail, caption, fallback on error, and copy actions', async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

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

    // Broken image falls back to placeholder badge
    const img = screen.getByRole('img');
    fireEvent.error(img);
    expect(screen.getByText('No img')).toBeTruthy();
    expect(screen.getByText('No thumb')).toBeTruthy();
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
  it('debounces search input and triggers filter & sort callbacks', () => {
    vi.useFakeTimers();
    const onSearchChange = vi.fn();
    const onThumbnailFilterChange = vi.fn();
    const onSortOrderChange = vi.fn();

    render(
      <SearchFilterBar
        searchQuery=""
        onSearchChange={onSearchChange}
        thumbnailFilter="all"
        onThumbnailFilterChange={onThumbnailFilterChange}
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

    fireEvent.click(screen.getByRole('button', { name: 'Missing' }));
    expect(onThumbnailFilterChange).toHaveBeenCalledWith('missing_thumbnail');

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
  it('renders large datasets (5,000 videos) with bounded DOM nodes and zero crashes', () => {
    const largeDataset = Array.from({ length: 5000 }, (_, i) => makeVideo(i));
    render(<VideoList videos={largeDataset} onCopyFeedback={vi.fn()} />);

    const list = screen.getByRole('list');
    expect(list.getAttribute('aria-label')).toContain('5000');

    const renderedItems = screen.getAllByRole('listitem');
    // Only viewport + overscan window is rendered instead of all 5,000 cards
    expect(renderedItems.length).toBeGreaterThan(0);
    expect(renderedItems.length).toBeLessThan(30);
  });
});
