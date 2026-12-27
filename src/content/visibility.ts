export interface VisibilityTrackerOptions {
  onVisible: (elements: Element[]) => void;
  threshold?: number;
  rootMargin?: string;
}

/**
 * Tracks which video card elements have genuinely entered the viewport during
 * the user's session using IntersectionObserver (with graceful fallback when
 * IntersectionObserver is unavailable).
 *
 * Uses WeakSet for visibility/processed state so detached DOM nodes never leak.
 */
export class VisibilityTracker {
  private readonly onVisible: (elements: Element[]) => void;
  private readonly threshold: number;
  private readonly rootMargin: string;

  private observer: IntersectionObserver | null = null;
  private readonly observedElements = new Set<Element>();
  private visibleElements = new WeakSet<Element>();
  private processedElements = new WeakSet<Element>();
  private isDisconnected = false;

  constructor(options: VisibilityTrackerOptions) {
    this.onVisible = options.onVisible;
    this.threshold = options.threshold ?? 0.1;
    this.rootMargin = options.rootMargin ?? '80px 0px';

    this.initObserver();
  }

  observe(element: Element): void {
    if (this.isDisconnected) return;
    if (this.observedElements.has(element)) return;

    // Already processed cards do not need ongoing intersection observation.
    if (this.processedElements.has(element)) return;

    // Graceful fallback when IntersectionObserver is unavailable.
    if (!this.observer) {
      if (!this.visibleElements.has(element)) {
        this.visibleElements.add(element);
        this.onVisible([element]);
      }
      return;
    }

    this.observedElements.add(element);
    this.observer.observe(element);
  }

  unobserve(element: Element): void {
    if (!this.observedElements.has(element)) return;
    this.observedElements.delete(element);
    this.observer?.unobserve(element);
  }

  hasBeenVisible(element: Element): boolean {
    return this.visibleElements.has(element);
  }

  isProcessed(element: Element): boolean {
    return this.processedElements.has(element);
  }

  markProcessed(element: Element): void {
    this.processedElements.add(element);
    this.unobserve(element);
  }

  /**
   * Allows a card that was previously visible (e.g. with a missing thumbnail)
   * to be re-checked on lazy image load or relevant DOM mutation.
   */
  unmarkProcessed(element: Element): void {
    this.processedElements.delete(element);
  }

  getObservedCount(): number {
    return this.observedElements.size;
  }

  /**
   * Clears currently observed elements and resets tracking sets (e.g. on
   * profile switch or tab change).
   */
  reset(): void {
    if (this.observer) {
      for (const el of this.observedElements) {
        this.observer.unobserve(el);
      }
    }
    this.observedElements.clear();
    this.visibleElements = new WeakSet<Element>();
    this.processedElements = new WeakSet<Element>();
  }

  /**
   * Fully disconnects the observer and releases all element references.
   */
  disconnect(): void {
    this.isDisconnected = true;
    this.observedElements.clear();
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }
  }

  /**
   * Re-enables observation after a pause/disconnect if needed.
   */
  reconnect(): void {
    if (!this.isDisconnected) return;
    this.isDisconnected = false;
    this.initObserver();
  }

  private initObserver(): void {
    if (
      typeof IntersectionObserver === 'undefined' ||
      this.observer !== null
    ) {
      return;
    }

    this.observer = new IntersectionObserver(
      (entries) => {
        if (this.isDisconnected) return;
        const newlyVisible: Element[] = [];

        for (const entry of entries) {
          if (!entry.isIntersecting && entry.intersectionRatio <= 0) {
            continue;
          }
          const target = entry.target;
          if (!this.visibleElements.has(target)) {
            this.visibleElements.add(target);
            newlyVisible.push(target);
          }
        }

        if (newlyVisible.length > 0) {
          this.onVisible(newlyVisible);
        }
      },
      {
        threshold: this.threshold,
        rootMargin: this.rootMargin,
      }
    );
  }
}
