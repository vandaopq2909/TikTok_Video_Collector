import { TIMING } from '../shared/constants';
import type {
  CollectedVideo,
  CollectorStats,
  VideoSource,
} from '../shared/types';
import { debounce, mergeVideoRecord } from '../shared/utils';
import type { DebouncedFunction } from '../shared/utils';
import {
  DiagnosticThrottle,
  extractVideoFromCard,
  findProfileRoot,
  findVideoCards,
  findVideoListContainer,
  runSelectorDiagnostics,
} from './extractor';
import type { DiagnosticEmitter } from './extractor';
import { DomMonitor } from './observer';
import type { MutationBatchPayload } from './observer';
import type { DetectedProfile, ProfileTabContext } from './profile-detector';
import { VisibilityTracker } from './visibility';

export interface ProfileVideoScannerOptions {
  profile: DetectedProfile;
  onVideosDiscovered: (videos: CollectedVideo[]) => void;
  onVideosUpdated: (videos: CollectedVideo[]) => void;
  onStatsChanged: (stats: CollectorStats, lastScanAt: number) => void;
  onDiagnostic: DiagnosticEmitter;
  onTabContextMaybeChanged?: () => void;
}

const DIAGNOSTIC_DELAY_MS = 3000;
const MAX_THUMBNAIL_RETRIES_PER_CARD = 3;

function scheduleFrame(fn: () => void): { cancel: () => void } {
  if (typeof requestAnimationFrame === 'function') {
    const id = requestAnimationFrame(fn);
    return { cancel: () => cancelAnimationFrame(id) };
  }
  const id = setTimeout(fn, 0);
  return { cancel: () => clearTimeout(id) };
}

/**
 * Orchestrates video discovery, deduplication, lazy thumbnail recovery,
 * visibility gating, batched DOM processing, and event emission for a single
 * active TikTok profile session.
 */
export class ProfileVideoScanner {
  private profile: DetectedProfile;
  private readonly onVideosDiscovered: (videos: CollectedVideo[]) => void;
  private readonly onVideosUpdated: (videos: CollectedVideo[]) => void;
  private readonly onStatsChanged: (
    stats: CollectorStats,
    lastScanAt: number
  ) => void;
  private readonly onTabContextMaybeChanged?: () => void;
  private readonly diagnostics: DiagnosticThrottle;

  private readonly visibility: VisibilityTracker;
  private readonly monitor: DomMonitor;

  private readonly videoMap = new Map<string, CollectedVideo>();
  private duplicateCountedCards = new WeakSet<Element>();
  private readonly pendingCardByVideoId = new Map<string, Element>();
  private pendingImageToCard = new WeakMap<HTMLImageElement, Element>();
  private readonly thumbnailRetryCounts = new Map<string, number>();

  private readonly pendingDiscovered = new Map<string, CollectedVideo>();
  private readonly pendingUpdated = new Map<string, CollectedVideo>();
  private readonly debouncedFlushBatches: DebouncedFunction<() => void>;

  private newlyCollected = 0;
  private duplicateSkipped = 0;
  private lastScanAt: number | null = null;
  private lastMatchedCardsCount = 0;

  private isStarted = false;
  private isPaused = false;
  private isDestroyed = false;
  private batchToken = 0;
  private activeFrameHandle: { cancel: () => void } | null = null;
  private diagnosticTimer: ReturnType<typeof setTimeout> | null = null;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private hasLoadListener = false;

  private readonly handleImageLoadCapture = (event: Event): void => {
    if (this.isDestroyed || this.isPaused) return;
    const target = event.target;
    if (!(target instanceof HTMLImageElement)) return;

    const trackedCard = this.pendingImageToCard.get(target);
    if (trackedCard && trackedCard.isConnected) {
      this.recheckCardElement(trackedCard, 'dom_mutation');
      return;
    }

    // Also recover if a new img inside any pending missing-thumbnail card finishes loading.
    for (const [, card] of this.pendingCardByVideoId) {
      if (card.isConnected && card.contains(target)) {
        this.recheckCardElement(card, 'dom_mutation');
        return;
      }
    }
  };

  constructor(options: ProfileVideoScannerOptions) {
    this.profile = options.profile;
    this.onVideosDiscovered = options.onVideosDiscovered;
    this.onVideosUpdated = options.onVideosUpdated;
    this.onStatsChanged = options.onStatsChanged;
    this.onTabContextMaybeChanged = options.onTabContextMaybeChanged;
    this.diagnostics = new DiagnosticThrottle(options.onDiagnostic);

    this.debouncedFlushBatches = debounce(() => {
      this.flushBatches();
    }, TIMING.storageDebounceMs);

    this.visibility = new VisibilityTracker({
      threshold: 0.1,
      rootMargin: '80px 0px',
      onVisible: (elements) => {
        if (this.isDestroyed || this.isPaused) return;
        this.processCardsInBatches(elements, 'dom_scroll');
      },
    });

    this.monitor = new DomMonitor({
      resolveTarget: () => {
        const result = findVideoListContainer(
          this.profile.tabContext,
          document,
          this.profile.username
        );
        return result.container;
      },
      onMutations: (payload) => {
        this.handleDomMutations(payload);
      },
      onScroll: () => {
        if (this.isDestroyed || this.isPaused) return;
        this.scanNow('dom_scroll');
      },
    });
  }

  getProfile(): DetectedProfile {
    return this.profile;
  }

  getLastScanAt(): number | null {
    return this.lastScanAt;
  }

  getStats(): CollectorStats {
    let missingThumbnail = 0;
    for (const video of this.videoMap.values()) {
      if (video.status === 'missing_thumbnail') {
        missingThumbnail += 1;
      }
    }
    return {
      totalCollected: this.videoMap.size,
      newlyCollected: this.newlyCollected,
      duplicateSkipped: this.duplicateSkipped,
      missingThumbnail,
    };
  }

  /**
   * Pre-seeds the in-memory deduplication map from persisted profile storage
   * so revisiting a profile or scrolling up never double-counts duplicates.
   */
  seedExistingVideos(videos: readonly CollectedVideo[]): void {
    for (const video of videos) {
      if (!video?.videoId) continue;
      const existing = this.videoMap.get(video.videoId);
      if (!existing) {
        this.videoMap.set(video.videoId, video);
      } else {
        const { merged } = mergeVideoRecord(existing, video);
        this.videoMap.set(video.videoId, merged);
      }
    }
  }

  start(): void {
    if (this.isDestroyed) return;
    if (this.isStarted) {
      this.resume();
      return;
    }

    this.isStarted = true;
    this.isPaused = false;

    this.attachLoadListener();
    this.visibility.reconnect();
    this.monitor.start();
    this.scanNow('dom_initial');
    this.scheduleDiagnosticsCheck();
  }

  pause(): void {
    if (this.isDestroyed || this.isPaused) return;
    this.isPaused = true;
    this.cancelPendingBatch();
    this.clearTimers();
    this.monitor.pause();
    this.flushBatches();
  }

  resume(): void {
    if (this.isDestroyed) return;
    if (!this.isStarted) {
      this.start();
      return;
    }
    if (!this.isPaused) return;

    this.isPaused = false;
    this.attachLoadListener();
    this.visibility.reconnect();
    this.monitor.resume();
    this.scanNow('manual_scan');
  }

  updateTabContext(tabContext: ProfileTabContext): void {
    if (this.isDestroyed) return;
    if (this.profile.tabContext === tabContext) return;

    this.profile = { ...this.profile, tabContext };
    this.cancelPendingBatch();
    this.pendingCardByVideoId.clear();
    this.pendingImageToCard = new WeakMap<HTMLImageElement, Element>();
    this.thumbnailRetryCounts.clear();
    this.visibility.reset();
    this.duplicateCountedCards = new WeakSet<Element>();
    this.monitor.rescope();

    if (this.isStarted && !this.isPaused) {
      this.scanNow('dom_mutation');
      this.scheduleDiagnosticsCheck();
    }
  }

  /**
   * Clears in-memory deduplication state after user clears profile or all data.
   */
  resetForClearedProfile(): void {
    this.cancelPendingBatch();
    this.debouncedFlushBatches.cancel();
    this.videoMap.clear();
    this.pendingDiscovered.clear();
    this.pendingUpdated.clear();
    this.pendingCardByVideoId.clear();
    this.pendingImageToCard = new WeakMap<HTMLImageElement, Element>();
    this.thumbnailRetryCounts.clear();
    this.duplicateCountedCards = new WeakSet<Element>();
    this.visibility.reset();
    this.newlyCollected = 0;
    this.duplicateSkipped = 0;
    this.lastMatchedCardsCount = 0;
    this.emitStats();
  }

  /**
   * Discovers candidate cards in the profile DOM and registers them with
   * VisibilityTracker so only cards entering the viewport are processed.
   */
  scanNow(source: VideoSource = 'dom_initial'): void {
    if (this.isDestroyed || this.isPaused) return;

    const lookup = findVideoListContainer(
      this.profile.tabContext,
      document,
      this.profile.username
    );
    if (lookup.container && !this.monitor.isScopedToContainer()) {
      this.monitor.setTarget(lookup.container, false);
    }

    const searchRoot: Element | null =
      lookup.container ?? findProfileRoot(document);
    if (!searchRoot) {
      this.lastScanAt = Date.now();
      return;
    }

    const cards = findVideoCards(searchRoot, searchRoot);
    this.lastMatchedCardsCount = cards.length;
    this.lastScanAt = Date.now();

    const immediatelyVisibleCards: Element[] = [];
    for (const card of cards) {
      if (this.visibility.isProcessed(card)) continue;
      if (this.visibility.hasBeenVisible(card)) {
        immediatelyVisibleCards.push(card);
      } else {
        this.visibility.observe(card);
      }
    }

    if (immediatelyVisibleCards.length > 0) {
      this.processCardsInBatches(immediatelyVisibleCards, source);
    }
  }

  flush(): void {
    this.debouncedFlushBatches.flush();
  }

  destroy(): void {
    if (this.isDestroyed) return;
    this.flushBatches();
    this.isDestroyed = true;
    this.isPaused = true;
    this.isStarted = false;

    this.cancelPendingBatch();
    this.clearTimers();
    this.debouncedFlushBatches.cancel();
    this.detachLoadListener();
    this.monitor.destroy();
    this.visibility.disconnect();

    this.videoMap.clear();
    this.pendingCardByVideoId.clear();
    this.pendingImageToCard = new WeakMap<HTMLImageElement, Element>();
    this.thumbnailRetryCounts.clear();
    this.pendingDiscovered.clear();
    this.pendingUpdated.clear();
  }

  private handleDomMutations(payload: MutationBatchPayload): void {
    if (this.isDestroyed || this.isPaused) return;

    if (payload.hasStructuralMutation) {
      this.onTabContextMaybeChanged?.();
      this.scanNow('dom_mutation');
    }

    if (payload.attributeTargets.length > 0) {
      const cardsToRecheck = new Set<Element>();
      for (const target of payload.attributeTargets) {
        if (!target.isConnected) continue;
        for (const [, pendingCard] of this.pendingCardByVideoId) {
          if (
            pendingCard.isConnected &&
            (pendingCard === target || pendingCard.contains(target))
          ) {
            cardsToRecheck.add(pendingCard);
          }
        }
      }

      if (cardsToRecheck.size > 0) {
        for (const card of cardsToRecheck) {
          this.visibility.unmarkProcessed(card);
        }
        this.processCardsInBatches(Array.from(cardsToRecheck), 'dom_mutation');
      }
    }
  }

  private processCardsInBatches(cards: Element[], source: VideoSource): void {
    if (cards.length === 0 || this.isDestroyed || this.isPaused) return;

    const token = ++this.batchToken;
    const queue = cards.slice();
    const batchSize = TIMING.batchSize;

    const runChunk = (): void => {
      if (this.isDestroyed || this.isPaused || token !== this.batchToken) {
        return;
      }

      const chunk = queue.splice(0, batchSize);
      const lookup = findVideoListContainer(
        this.profile.tabContext,
        document,
        this.profile.username
      );
      const listContainer = lookup.container;
      let statsDirty = false;

      for (const card of chunk) {
        if (!card.isConnected) {
          this.visibility.unobserve(card);
          continue;
        }
        const insideProfileList = Boolean(
          listContainer && listContainer.contains(card)
        );
        if (this.processSingleCard(card, insideProfileList, source)) {
          statsDirty = true;
        }
      }

      this.lastScanAt = Date.now();
      if (statsDirty) {
        this.emitStats();
      }

      if (queue.length > 0) {
        this.activeFrameHandle = scheduleFrame(runChunk);
      } else {
        this.activeFrameHandle = null;
        this.scheduleThumbnailRetryIfNeeded();
      }
    };

    runChunk();
  }

  private recheckCardElement(card: Element, source: VideoSource): void {
    if (this.isDestroyed || this.isPaused || !card.isConnected) return;
    this.visibility.unmarkProcessed(card);

    const lookup = findVideoListContainer(
      this.profile.tabContext,
      document,
      this.profile.username
    );
    const insideProfileList = Boolean(
      lookup.container && lookup.container.contains(card)
    );

    if (this.processSingleCard(card, insideProfileList, source)) {
      this.lastScanAt = Date.now();
      this.emitStats();
    }
  }

  private processSingleCard(
    card: Element,
    insideProfileList: boolean,
    source: VideoSource
  ): boolean {
    const extracted = extractVideoFromCard(card, {
      profileUsername: this.profile.username,
      tabContext: this.profile.tabContext,
      insideProfileList,
      source,
    });

    if (!extracted) {
      return false;
    }

    const { video, imageElements } = extracted;
    const existing = this.videoMap.get(video.videoId);

    if (!existing) {
      this.videoMap.set(video.videoId, video);
      this.newlyCollected += 1;
      this.pendingDiscovered.set(video.videoId, video);
      this.debouncedFlushBatches();

      this.trackThumbnailCompletionState(card, video, imageElements);
      return true;
    }

    // Existing record: check for thumbnail recovery or richer caption.
    const { merged, updated } = mergeVideoRecord(existing, video);
    if (updated) {
      this.videoMap.set(merged.videoId, merged);
      if (this.pendingDiscovered.has(merged.videoId)) {
        this.pendingDiscovered.set(merged.videoId, merged);
      } else {
        this.pendingUpdated.set(merged.videoId, merged);
      }
      this.debouncedFlushBatches();
      this.trackThumbnailCompletionState(card, merged, imageElements);
      return true;
    }

    // Unchanged duplicate card: count once per DOM card element.
    let statsChanged = false;
    if (!this.duplicateCountedCards.has(card)) {
      this.duplicateCountedCards.add(card);
      this.duplicateSkipped += 1;
      statsChanged = true;
    }

    this.trackThumbnailCompletionState(card, existing, imageElements);
    return statsChanged;
  }

  private trackThumbnailCompletionState(
    card: Element,
    video: CollectedVideo,
    imageElements: HTMLImageElement[]
  ): void {
    if (video.status === 'complete' && video.thumbnailUrl) {
      this.pendingCardByVideoId.delete(video.videoId);
      this.thumbnailRetryCounts.delete(video.videoId);
      for (const img of imageElements) {
        this.pendingImageToCard.delete(img);
      }
      this.visibility.markProcessed(card);
      return;
    }

    // Missing thumbnail: track card & pending <img> elements for lazy load recovery.
    this.pendingCardByVideoId.set(video.videoId, card);
    for (const img of imageElements) {
      this.pendingImageToCard.set(img, card);
    }
    this.visibility.unobserve(card);
  }

  private scheduleThumbnailRetryIfNeeded(): void {
    if (this.isDestroyed || this.isPaused) return;
    if (this.retryTimer !== null || this.pendingCardByVideoId.size === 0) {
      return;
    }

    const eligibleCards: Element[] = [];
    for (const [videoId, card] of this.pendingCardByVideoId) {
      if (!card.isConnected) {
        this.pendingCardByVideoId.delete(videoId);
        this.thumbnailRetryCounts.delete(videoId);
        continue;
      }
      const attempts = this.thumbnailRetryCounts.get(videoId) ?? 0;
      if (attempts < MAX_THUMBNAIL_RETRIES_PER_CARD) {
        eligibleCards.push(card);
      }
    }

    if (eligibleCards.length === 0) return;

    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (this.isDestroyed || this.isPaused) return;

      const batch: Element[] = [];
      for (const [videoId, card] of this.pendingCardByVideoId) {
        if (!card.isConnected) {
          this.pendingCardByVideoId.delete(videoId);
          this.thumbnailRetryCounts.delete(videoId);
          continue;
        }
        const attempts = this.thumbnailRetryCounts.get(videoId) ?? 0;
        if (attempts < MAX_THUMBNAIL_RETRIES_PER_CARD) {
          this.thumbnailRetryCounts.set(videoId, attempts + 1);
          batch.push(card);
        }
      }

      if (batch.length > 0) {
        this.processCardsInBatches(batch, 'dom_mutation');
      }
    }, TIMING.thumbnailRetryMs);
  }

  private scheduleDiagnosticsCheck(): void {
    if (this.diagnosticTimer !== null) {
      clearTimeout(this.diagnosticTimer);
    }
    this.diagnosticTimer = setTimeout(() => {
      this.diagnosticTimer = null;
      if (this.isDestroyed || this.isPaused) return;
      runSelectorDiagnostics(
        this.profile.tabContext,
        this.profile.username,
        this.lastMatchedCardsCount,
        this.videoMap.size,
        this.diagnostics,
        document
      );
    }, DIAGNOSTIC_DELAY_MS);
  }

  private flushBatches(): void {
    if (this.pendingDiscovered.size > 0) {
      const discovered = Array.from(this.pendingDiscovered.values());
      this.pendingDiscovered.clear();
      this.onVideosDiscovered(discovered);
    }

    if (this.pendingUpdated.size > 0) {
      const updated = Array.from(this.pendingUpdated.values());
      this.pendingUpdated.clear();
      this.onVideosUpdated(updated);
    }
  }

  private emitStats(): void {
    this.onStatsChanged(this.getStats(), this.lastScanAt ?? Date.now());
  }

  private attachLoadListener(): void {
    if (this.hasLoadListener) return;
    document.addEventListener('load', this.handleImageLoadCapture, true);
    this.hasLoadListener = true;
  }

  private detachLoadListener(): void {
    if (!this.hasLoadListener) return;
    document.removeEventListener('load', this.handleImageLoadCapture, true);
    this.hasLoadListener = false;
  }

  private cancelPendingBatch(): void {
    this.batchToken += 1;
    if (this.activeFrameHandle) {
      this.activeFrameHandle.cancel();
      this.activeFrameHandle = null;
    }
  }

  private clearTimers(): void {
    if (this.diagnosticTimer !== null) {
      clearTimeout(this.diagnosticTimer);
      this.diagnosticTimer = null;
    }
    if (this.retryTimer !== null) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
  }
}
