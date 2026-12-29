import { isValidHttpUrl } from '../../shared/utils';

export interface OpenExternalUrlOptions {
  /** Whether to focus the newly opened tab. Defaults to true. */
  active?: boolean;
}

/**
 * Safely opens an external HTTP(S) URL in a new browser tab.
 * Validates protocol before invoking Chrome or window APIs.
 * Pass `{ active: false }` to open in the background without switching focus.
 */
export async function openExternalUrl(
  rawUrl: string | null | undefined,
  options?: OpenExternalUrlOptions
): Promise<boolean> {
  if (!isValidHttpUrl(rawUrl)) {
    return false;
  }
  const url = rawUrl!.trim();
  const active = options?.active ?? true;

  try {
    if (
      typeof chrome !== 'undefined' &&
      typeof chrome.tabs !== 'undefined' &&
      typeof chrome.tabs.create === 'function'
    ) {
      await chrome.tabs.create({ url, active });
      return true;
    }
  } catch {
    // Fall through to window.open fallback
  }

  try {
    window.open(url, '_blank', 'noopener,noreferrer');
    return true;
  } catch {
    return false;
  }
}

/**
 * Copies text to the system clipboard with a textarea fallback for
 * environments where navigator.clipboard is unavailable or restricted.
 */
export async function copyToClipboard(text: string): Promise<boolean> {
  if (typeof text !== 'string' || text.length === 0) {
    return false;
  }

  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to execCommand fallback
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
