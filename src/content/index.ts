import { DEFAULT_SETTINGS, DEFAULT_STATS } from '../shared/constants';
import type {
  ExtensionMessage,
  MessageResponse,
  SettingsResponse,
} from '../shared/messages';
import { sendRuntimeMessage } from '../shared/messages';
import type {
  CollectedVideo,
  CollectorStats,
  CollectorStatus,
  ExtensionSettings,
} from '../shared/types';
import { isExtensionContextValid, normalizeUsername } from '../shared/utils';
import { ProfileDetector } from './profile-detector';
import type { DetectedProfile } from './profile-detector';
import { ProfileVideoScanner } from './scanner';

const INJECTION_GUARD_KEY = '__tiktokVideoCollectorLoaded__';

type WindowWithGuard = Window & {
  [INJECTION_GUARD_KEY]?: boolean;
};

function isVideoArray(value: unknown): value is CollectedVideo[] {
  return Array.isArray(value);
}

function hasAuthoritativeVideosArray(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object') return false;
  const record = raw as Record<string, unknown>;
  if (isVideoArray(record.existingVideos) || isVideoArray(record.videos)) {
    return true;
  }
  const profile = record.profile;
  if (profile && typeof profile === 'object') {
    const profileVideos = (profile as Record<string, unknown>).videos;
    if (isVideoArray(profileVideos)) {
      return true;
    }
  }
  return false;
}

function extractSeedVideosFromResponse(raw: unknown): CollectedVideo[] {
  if (!raw || typeof raw !== 'object') return [];
  const record = raw as Record<string, unknown>;

  if (isVideoArray(record.existingVideos)) {
    return record.existingVideos;
  }

  if (isVideoArray(record.videos)) {
    return record.videos;
  }

  const profile = record.profile;
  if (profile && typeof profile === 'object') {
    const profileVideos = (profile as Record<string, unknown>).videos;
    if (isVideoArray(profileVideos)) {
      return profileVideos;
    }
  }

  return [];
}

class ContentCollectorController {
  private detector: ProfileDetector | null = null;
  private scanner: ProfileVideoScanner | null = null;
  private activeProfile: DetectedProfile | null = null;
  private settings: ExtensionSettings = { ...DEFAULT_SETTINGS };

  private isPaused = false;
  private isManuallyResumed = false;
  private isDestroyed = false;
  private contextInvalidated = false;
  private sessionToken = 0;

  private readonly handleRuntimeMessage = (
    message: ExtensionMessage,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response: MessageResponse<unknown>) => void
  ): boolean => {
    if (this.isDestroyed || this.contextInvalidated) {
      sendResponse({
        ok: false,
        error: 'Content collector is inactive.',
        code: 'CONTEXT_INVALIDATED',
      });
      return false;
    }

    if (!message || typeof message !== 'object' || !('type' in message)) {
      sendResponse({ ok: false, error: 'Malformed message.' });
      return false;
    }

    switch (message.type) {
      case 'COLLECTOR_PAUSED': {
        this.isPaused = true;
        this.isManuallyResumed = false;
        this.scanner?.pause();
        this.emitStats(this.getCurrentStatus(), this.getCurrentStats());
        sendResponse({ ok: true, data: { paused: true } });
        return false;
      }

      case 'COLLECTOR_RESUMED': {
        this.isPaused = false;
        this.isManuallyResumed = true;
        if (this.activeProfile && this.scanner) {
          this.scanner.resume();
          this.safeSend({
            type: 'COLLECTOR_STARTED',
            payload: {
              username: this.activeProfile.username,
              profileUrl: this.activeProfile.profileUrl,
              autoCollect: this.settings.autoCollect,
              startedAt: Date.now(),
            },
          });
          this.emitStats('collecting', this.scanner.getStats());
        }
        sendResponse({ ok: true, data: { resumed: true } });
        return false;
      }

      case 'GET_CURRENT_PROFILE': {
        sendResponse({
          ok: true,
          data: {
            isTikTokProfile: Boolean(this.activeProfile),
            username: this.activeProfile?.username ?? null,
            profileUrl: this.activeProfile?.profileUrl ?? null,
            tabContext: this.activeProfile?.tabContext ?? null,
            status: this.getCurrentStatus(),
            stats: this.getCurrentStats(),
            lastScanAt: this.scanner?.getLastScanAt() ?? null,
          },
        });
        return false;
      }

      case 'CLEAR_PROFILE': {
        const targetUsername = normalizeUsername(message.payload?.username ?? '');
        if (
          this.activeProfile &&
          targetUsername &&
          targetUsername === this.activeProfile.username
        ) {
          this.scanner?.resetForClearedProfile();
        }
        sendResponse({ ok: true, data: { cleared: true } });
        return false;
      }

      case 'CLEAR_ALL_DATA': {
        this.scanner?.resetForClearedProfile();
        sendResponse({ ok: true, data: { cleared: true } });
        return false;
      }

      case 'UPDATE_SETTINGS': {
        const nextAutoCollect = message.payload?.autoCollect;
        this.settings = {
          ...this.settings,
          ...message.payload,
        };
        if (typeof nextAutoCollect === 'boolean' && this.activeProfile) {
          if (!nextAutoCollect) {
            this.isManuallyResumed = false;
            this.scanner?.pause();
            this.emitStats(this.getCurrentStatus(), this.getCurrentStats());
          } else if (!this.isPaused && this.scanner) {
            this.scanner.resume();
            this.safeSend({
              type: 'COLLECTOR_STARTED',
              payload: {
                username: this.activeProfile.username,
                profileUrl: this.activeProfile.profileUrl,
                autoCollect: true,
                startedAt: Date.now(),
              },
            });
            this.emitStats('collecting', this.scanner.getStats());
          }
        }
        sendResponse({ ok: true, data: { settings: this.settings } });
        return false;
      }

      case 'STATE_CHANGED': {
        const session = message.payload?.session;
        if (
          session &&
          this.activeProfile &&
          session.username === this.activeProfile.username
        ) {
          if (session.status === 'paused' && !this.isPaused) {
            this.isPaused = true;
            this.scanner?.pause();
          } else if (
            session.status === 'collecting' &&
            this.isPaused &&
            this.settings.autoCollect
          ) {
            this.isPaused = false;
            this.scanner?.resume();
          }
        }
        sendResponse({ ok: true, data: { acknowledged: true } });
        return false;
      }

      default: {
        return false;
      }
    }
  };

  private readonly handleBeforeUnload = (): void => {
    this.destroy();
  };

  private readonly handlePageHide = (event: PageTransitionEvent): void => {
    if (event.persisted) {
      // Page is entering bfcache: flush and pause so resume works cleanly.
      this.scanner?.flush();
      this.scanner?.pause();
    } else {
      this.destroy();
    }
  };

  private readonly handlePageShow = (event: PageTransitionEvent): void => {
    if (
      event.persisted &&
      !this.isDestroyed &&
      !this.contextInvalidated &&
      this.activeProfile &&
      this.settings.autoCollect &&
      !this.isPaused
    ) {
      this.scanner?.resume();
    }
  };

  async start(): Promise<void> {
    if (this.isDestroyed) return;
    if (!isExtensionContextValid()) {
      this.handleContextInvalidated();
      return;
    }

    this.attachListeners();
    await this.loadInitialSettings();
    if (this.isDestroyed || this.contextInvalidated) return;

    this.detector = new ProfileDetector({
      onEnter: (profile) => {
        void this.activateProfile(profile);
      },
      onSwitch: (nextProfile) => {
        void this.activateProfile(nextProfile);
      },
      onLeave: () => {
        this.deactivateProfile();
      },
      onTabChange: (profile) => {
        this.activeProfile = profile;
        this.scanner?.updateTabContext(profile.tabContext);
      },
    });
    this.detector.start();
  }

  destroy(): void {
    if (this.isDestroyed) return;
    this.isDestroyed = true;

    this.scanner?.destroy();
    this.scanner = null;
    this.detector?.destroy();
    this.detector = null;
    this.activeProfile = null;
    this.detachListeners();
  }

  private getCurrentStatus(): CollectorStatus {
    if (!this.activeProfile) return 'unsupported';
    if (this.isPaused) return 'paused';
    if (!this.settings.autoCollect && !this.isManuallyResumed) return 'idle';
    return 'collecting';
  }

  private getCurrentStats(): CollectorStats {
    return this.scanner?.getStats() ?? { ...DEFAULT_STATS };
  }

  private async loadInitialSettings(): Promise<void> {
    const response = await this.safeSend<SettingsResponse>({
      type: 'GET_SETTINGS',
    });
    if (response?.ok && response.data?.settings) {
      this.settings = {
        ...DEFAULT_SETTINGS,
        ...response.data.settings,
      };
    }
  }

  private async activateProfile(profile: DetectedProfile): Promise<void> {
    if (this.isDestroyed || this.contextInvalidated) return;

    // Cleanly tear down previous profile scanner before switching.
    if (this.scanner) {
      this.scanner.destroy();
      this.scanner = null;
    }

    const token = ++this.sessionToken;
    this.activeProfile = profile;
    // Reset per-profile pause/manual-resume state before syncing the new profile's session.
    this.isPaused = false;
    this.isManuallyResumed = false;

    const detectedResponse = await this.safeSend<unknown>({
      type: 'PROFILE_DETECTED',
      payload: {
        username: profile.username,
        profileUrl: profile.profileUrl,
        detectedAt: Date.now(),
      },
    });

    if (
      this.isDestroyed ||
      this.contextInvalidated ||
      token !== this.sessionToken
    ) {
      return;
    }

    const hasSeedArray = detectedResponse?.ok
      ? hasAuthoritativeVideosArray(detectedResponse.data)
      : false;
    let seedVideos = detectedResponse?.ok
      ? extractSeedVideosFromResponse(detectedResponse.data)
      : [];

    if (
      detectedResponse?.ok &&
      detectedResponse.data &&
      typeof detectedResponse.data === 'object'
    ) {
      const payload = detectedResponse.data as Record<string, unknown>;
      if (payload.settings && typeof payload.settings === 'object') {
        this.settings = {
          ...this.settings,
          ...(payload.settings as Partial<ExtensionSettings>),
        };
      }
      if (payload.session && typeof payload.session === 'object') {
        const sessionStatus = (payload.session as Record<string, unknown>)
          .status;
        this.isPaused = sessionStatus === 'paused';
      }
    }

    // Fallback only if PROFILE_DETECTED did not include an authoritative videos array.
    if (!hasSeedArray) {
      const profileResp = await this.safeSend<unknown>({
        type: 'GET_PROFILE_VIDEOS',
        payload: { username: profile.username },
      });
      if (
        this.isDestroyed ||
        this.contextInvalidated ||
        token !== this.sessionToken
      ) {
        return;
      }
      if (profileResp?.ok) {
        seedVideos = extractSeedVideosFromResponse(profileResp.data);
      }
    }

    const scanner = new ProfileVideoScanner({
      profile,
      onVideosDiscovered: (videos) => {
        if (this.isDestroyed || this.contextInvalidated || videos.length === 0) {
          return;
        }
        void this.safeSend({
          type: 'VIDEO_DISCOVERED',
          payload: {
            username: profile.username,
            profileUrl: profile.profileUrl,
            videos,
          },
        });
      },
      onVideosUpdated: (videos) => {
        if (this.isDestroyed || this.contextInvalidated || videos.length === 0) {
          return;
        }
        void this.safeSend({
          type: 'VIDEO_UPDATED',
          payload: {
            username: profile.username,
            profileUrl: profile.profileUrl,
            videos,
          },
        });
      },
      onStatsChanged: (stats, lastScanAt) => {
        this.emitStats(this.getCurrentStatus(), stats, lastScanAt);
      },
      onDiagnostic: (level, message, details) => {
        void this.safeSend({
          type: 'DIAGNOSTIC_LOG',
          payload: {
            level,
            source: 'content',
            message,
            username: profile.username,
            details,
          },
        });
      },
      onTabContextMaybeChanged: () => {
        this.detector?.checkTabContext();
      },
    });

    scanner.seedExistingVideos(seedVideos);
    this.scanner = scanner;

    if ((this.settings.autoCollect || this.isManuallyResumed) && !this.isPaused) {
      void this.safeSend({
        type: 'COLLECTOR_STARTED',
        payload: {
          username: profile.username,
          profileUrl: profile.profileUrl,
          autoCollect: true,
          startedAt: Date.now(),
        },
      });
      scanner.start();
      this.emitStats('collecting', scanner.getStats(), scanner.getLastScanAt());
    } else {
      this.emitStats(this.getCurrentStatus(), scanner.getStats(), null);
    }
  }

  private deactivateProfile(): void {
    this.sessionToken += 1;
    if (this.scanner) {
      this.scanner.destroy();
      this.scanner = null;
    }
    this.activeProfile = null;
    this.emitStats('unsupported', { ...DEFAULT_STATS }, null);
  }

  private emitStats(
    status: CollectorStatus,
    stats: CollectorStats,
    lastScanAt: number | null = null
  ): void {
    if (this.isDestroyed || this.contextInvalidated) return;
    void this.safeSend({
      type: 'COLLECTOR_STATS',
      payload: {
        username: this.activeProfile?.username ?? null,
        profileUrl: this.activeProfile?.profileUrl ?? null,
        status,
        stats,
        lastScanAt,
      },
    });
  }

  private async safeSend<T = unknown>(
    message: ExtensionMessage
  ): Promise<MessageResponse<T> | null> {
    if (this.isDestroyed || this.contextInvalidated) {
      return null;
    }
    if (!isExtensionContextValid()) {
      this.handleContextInvalidated();
      return null;
    }

    const response = await sendRuntimeMessage<T>(message);
    if (!response.ok && response.code === 'CONTEXT_INVALIDATED') {
      this.handleContextInvalidated();
      return null;
    }
    return response;
  }

  private handleContextInvalidated(): void {
    if (this.contextInvalidated) return;
    this.contextInvalidated = true;
    this.destroy();
  }

  private attachListeners(): void {
    if (
      typeof chrome !== 'undefined' &&
      chrome.runtime?.onMessage?.addListener
    ) {
      chrome.runtime.onMessage.addListener(this.handleRuntimeMessage);
    }
    window.addEventListener('beforeunload', this.handleBeforeUnload);
    window.addEventListener('pagehide', this.handlePageHide);
    window.addEventListener('pageshow', this.handlePageShow);
  }

  private detachListeners(): void {
    try {
      if (
        typeof chrome !== 'undefined' &&
        chrome.runtime?.onMessage?.removeListener
      ) {
        chrome.runtime.onMessage.removeListener(this.handleRuntimeMessage);
      }
    } catch {
      // Ignore removal errors when extension context is invalidated.
    }
    window.removeEventListener('beforeunload', this.handleBeforeUnload);
    window.removeEventListener('pagehide', this.handlePageHide);
    window.removeEventListener('pageshow', this.handlePageShow);
  }
}

function bootstrap(): void {
  const win = window as WindowWithGuard;
  if (win[INJECTION_GUARD_KEY]) {
    return;
  }
  win[INJECTION_GUARD_KEY] = true;

  const controller = new ContentCollectorController();
  void controller.start();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap, { once: true });
} else {
  bootstrap();
}
