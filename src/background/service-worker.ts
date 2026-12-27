import type { ExtensionMessage, MessageResponse } from '../shared/messages';
import {
  dispatchMessage,
  handleInstalled,
  handleStartup,
  handleTabActivated,
  handleTabRemoved,
  handleTabUpdated,
} from './handlers';

function toErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  return 'Unexpected service worker error.';
}

async function processIncomingMessage(
  message: ExtensionMessage,
  sender: chrome.runtime.MessageSender,
  sendResponse: (response: MessageResponse<unknown>) => void
): Promise<void> {
  try {
    const response = await dispatchMessage(message, sender);
    sendResponse(response);
  } catch (error) {
    sendResponse({
      ok: false,
      error: toErrorMessage(error),
      code: 'BACKGROUND_ERROR',
    });
  }
}

// Register all MV3 event listeners synchronously at top level so Chrome
// wakes the service worker reliably for every event.

chrome.runtime.onInstalled.addListener((details) => {
  void (async () => {
    try {
      await handleInstalled(details);
    } catch {
      // Avoid unhandled rejections during extension install/update.
    }
  })();
});

chrome.runtime.onStartup.addListener(() => {
  void (async () => {
    try {
      await handleStartup();
    } catch {
      // Avoid unhandled rejections during browser startup.
    }
  })();
});

chrome.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
  try {
    void processIncomingMessage(rawMessage as ExtensionMessage, sender, sendResponse);
    // Keep message channel open for async sendResponse.
    return true;
  } catch (error) {
    sendResponse({
      ok: false,
      error: toErrorMessage(error),
      code: 'BACKGROUND_ERROR',
    });
    return true;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void (async () => {
    try {
      await handleTabRemoved(tabId);
    } catch {
      // Ignore cleanup errors for already-removed tabs.
    }
  })();
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  void (async () => {
    try {
      await handleTabUpdated(tabId, changeInfo, tab);
    } catch {
      // Ignore transient tab update errors.
    }
  })();
});

chrome.tabs.onActivated.addListener((activeInfo) => {
  void (async () => {
    try {
      await handleTabActivated(activeInfo);
    } catch {
      // Ignore badge sync errors for closed/unavailable tabs.
    }
  })();
});

export {};
