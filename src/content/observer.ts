import { TIMING } from '../shared/constants';
import { debounce, throttle } from '../shared/utils';
import type { DebouncedFunction, ThrottledFunction } from '../shared/utils';

export interface MutationBatchPayload {
  hasStructuralMutation: boolean;
  attributeTargets: Element[];
}

export interface DomMonitorOptions {
  onMutations: (payload: MutationBatchPayload) => void;
  onScroll: () => void;
  resolveTarget: () => Element | null;
  mutationDebounceMs?: number;
  scrollDebounceMs?: number;
  scanThrottleMs?: number;
}

const OBSERVED_ATTRIBUTES: string[] = [
  'src',
  'srcset',
  'data-src',
  'data-lazy-src',
  'data-original',
  'data-srcset',
  'style',
  'href',
];

/**
 * Monitors rendered profile DOM mutations and passive user scroll events.
 * Scopes MutationObserver strictly to the profile video container once mounted,
 * falling back to `main` / `document.body` until available.
 *
 * Strictly passive: never triggers programmatic scrolling or clicks.
 */
export class DomMonitor {
  private readonly options: DomMonitorOptions;
  private readonly mutationDebounceMs: number;
  private readonly scrollDebounceMs: number;
  private readonly scanThrottleMs: number;

  private observer: MutationObserver | null = null;
  private currentTarget: Element | null = null;
  private isUsingFallbackTarget = false;
  private isActive = false;
  private isDestroyed = false;

  private pendingStructural = false;
  private readonly pendingAttributeTargets = new Set<Element>();

  private readonly debouncedFlushMutations: DebouncedFunction<() => void>;
  private readonly throttledEmitMutations: ThrottledFunction<() => void>;
  private readonly debouncedEmitScroll: DebouncedFunction<() => void>;

  private readonly handleWindowScroll = (): void => {
    if (!this.isActive || this.isDestroyed) return;
    this.debouncedEmitScroll();
  };

  constructor(options: DomMonitorOptions) {
    this.options = options;
    this.mutationDebounceMs =
      options.mutationDebounceMs ?? TIMING.mutationDebounceMs;
    this.scrollDebounceMs = options.scrollDebounceMs ?? TIMING.scrollDebounceMs;
    this.scanThrottleMs = options.scanThrottleMs ?? TIMING.scanThrottleMs;

    this.throttledEmitMutations = throttle(() => {
      if (!this.isActive || this.isDestroyed) return;

      // Attempt to tighten observer scope if currently watching a fallback target.
      if (this.isUsingFallbackTarget) {
        this.rescope();
      }

      const hasStructuralMutation = this.pendingStructural;
      const attributeTargets = Array.from(this.pendingAttributeTargets);
      this.pendingStructural = false;
      this.pendingAttributeTargets.clear();

      if (!hasStructuralMutation && attributeTargets.length === 0) return;

      this.options.onMutations({
        hasStructuralMutation,
        attributeTargets,
      });
    }, this.scanThrottleMs);

    this.debouncedFlushMutations = debounce(() => {
      if (!this.isActive || this.isDestroyed) return;
      this.throttledEmitMutations();
    }, this.mutationDebounceMs);

    this.debouncedEmitScroll = debounce(() => {
      if (!this.isActive || this.isDestroyed) return;
      if (this.isUsingFallbackTarget) {
        this.rescope();
      }
      this.options.onScroll();
    }, this.scrollDebounceMs);
  }

  start(): void {
    if (this.isDestroyed || this.isActive) return;
    this.isActive = true;
    this.attachScrollListener();
    this.attachObserver();
  }

  pause(): void {
    if (!this.isActive) return;
    this.isActive = false;
    this.cancelTimers();
    this.detachObserver();
    this.detachScrollListener();
    this.pendingStructural = false;
    this.pendingAttributeTargets.clear();
  }

  resume(): void {
    if (this.isDestroyed || this.isActive) return;
    this.isActive = true;
    this.attachScrollListener();
    this.attachObserver();
  }

  /**
   * Manually sets or re-evaluates the MutationObserver target container.
   */
  setTarget(target: Element | null, isFallback = false): void {
    if (this.isDestroyed) return;
    if (target === this.currentTarget && isFallback === this.isUsingFallbackTarget) {
      return;
    }
    this.currentTarget = target;
    this.isUsingFallbackTarget = isFallback;

    if (this.isActive) {
      this.detachObserver();
      this.attachObserverToTarget(target);
    }
  }

  /**
   * Re-runs target resolution so the observer narrows down from fallback
   * (`main`/`body`) to the profile video container once it mounts.
   */
  rescope(): void {
    if (this.isDestroyed) return;
    const resolved = this.options.resolveTarget();
    if (resolved) {
      this.setTarget(resolved, false);
    } else if (!this.currentTarget || !this.currentTarget.isConnected) {
      const fallback = this.getFallbackTarget();
      this.setTarget(fallback, true);
    }
  }

  isScopedToContainer(): boolean {
    return this.currentTarget !== null && !this.isUsingFallbackTarget;
  }

  destroy(): void {
    if (this.isDestroyed) return;
    this.isDestroyed = true;
    this.isActive = false;

    this.cancelTimers();
    this.detachObserver();
    this.detachScrollListener();
    this.pendingStructural = false;
    this.pendingAttributeTargets.clear();
    this.currentTarget = null;
  }

  private getFallbackTarget(): Element | null {
    return document.querySelector('main') ?? document.body ?? null;
  }

  private attachObserver(): void {
    const resolved = this.options.resolveTarget();
    if (resolved) {
      this.currentTarget = resolved;
      this.isUsingFallbackTarget = false;
      this.attachObserverToTarget(resolved);
      return;
    }

    const fallback = this.getFallbackTarget();
    this.currentTarget = fallback;
    this.isUsingFallbackTarget = true;
    this.attachObserverToTarget(fallback);
  }

  private attachObserverToTarget(target: Element | null): void {
    if (!target || typeof MutationObserver === 'undefined') return;

    if (!this.observer) {
      this.observer = new MutationObserver((records) => {
        this.handleMutationRecords(records);
      });
    }

    this.observer.observe(target, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: OBSERVED_ATTRIBUTES,
    });
  }

  private detachObserver(): void {
    if (this.observer) {
      this.observer.disconnect();
    }
  }

  private attachScrollListener(): void {
    window.addEventListener('scroll', this.handleWindowScroll, {
      passive: true,
    });
  }

  private detachScrollListener(): void {
    window.removeEventListener('scroll', this.handleWindowScroll);
  }

  private cancelTimers(): void {
    this.debouncedFlushMutations.cancel();
    this.throttledEmitMutations.cancel();
    this.debouncedEmitScroll.cancel();
  }

  private handleMutationRecords(records: MutationRecord[]): void {
    if (!this.isActive || this.isDestroyed) return;

    let relevant = false;
    for (const record of records) {
      if (record.type === 'childList') {
        if (record.addedNodes.length > 0 || record.removedNodes.length > 0) {
          this.pendingStructural = true;
          relevant = true;
        }
      } else if (record.type === 'attributes') {
        if (record.target instanceof Element) {
          this.pendingAttributeTargets.add(record.target);
          relevant = true;
        }
      }
    }

    if (relevant) {
      this.debouncedFlushMutations();
    }
  }
}
