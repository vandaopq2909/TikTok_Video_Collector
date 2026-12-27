import { CURRENT_SCHEMA_VERSION, TIKTOK_ORIGIN } from './constants';
import type { CollectedVideo, ExportFormat } from './types';
import {
  escapeHtml,
  formatTimestamp,
  isValidHttpUrl,
  normalizeUsername,
  sanitizeFilenamePart,
} from './utils';

export interface ExportOptions {
  username: string;
  profileUrl?: string;
  videos: CollectedVideo[];
  exportedAt?: string;
}

export interface GeneratedExportFile {
  filename: string;
  mimeType: string;
  content: string;
  byteSize: number;
}

const CSV_HEADERS = [
  'videoId',
  'username',
  'videoUrl',
  'thumbnailUrl',
  'caption',
  'collectedAt',
  'updatedAt',
  'source',
  'status',
] as const;

const UTF8_BOM = '\uFEFF';
const CSV_LINE_ENDING = '\r\n';
const CSV_FORMULA_PREFIX_REGEX = /^[=+\-@\t\r]/;
const TEXT_ENCODER = new TextEncoder();

interface ResolvedTimestamp {
  iso: string;
  compact: string;
}

function computeByteSize(content: string): number {
  return TEXT_ENCODER.encode(content).byteLength;
}

function pad2(value: number): string {
  return String(value).padStart(2, '0');
}

function resolveExportTimestamp(exportedAt?: string): ResolvedTimestamp {
  let date = new Date();
  if (typeof exportedAt === 'string' && exportedAt.trim()) {
    const parsed = new Date(exportedAt.trim());
    if (!Number.isNaN(parsed.getTime())) {
      date = parsed;
    }
  }

  const compact = [
    date.getUTCFullYear(),
    pad2(date.getUTCMonth() + 1),
    pad2(date.getUTCDate()),
    '_',
    pad2(date.getUTCHours()),
    pad2(date.getUTCMinutes()),
    pad2(date.getUTCSeconds()),
  ].join('');

  return {
    iso: date.toISOString(),
    compact,
  };
}

function resolveDisplayUsername(rawUsername: string): string {
  const normalized = normalizeUsername(rawUsername);
  if (normalized) return normalized;
  if (typeof rawUsername !== 'string') return 'unknown';
  const cleaned = rawUsername.trim().replace(/^@+/, '');
  return cleaned || 'unknown';
}

function resolveProfileUrl(username: string, rawProfileUrl?: string): string {
  if (rawProfileUrl && isValidHttpUrl(rawProfileUrl)) {
    return rawProfileUrl.trim();
  }
  const normalized = normalizeUsername(username);
  if (normalized) {
    return `${TIKTOK_ORIGIN}/@${normalized}`;
  }
  return '';
}

function formatIsoOrEmpty(ts: number | undefined): string {
  if (typeof ts !== 'number' || !Number.isFinite(ts) || ts <= 0) {
    return '';
  }
  const date = new Date(ts);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toISOString();
}

function escapeCsvCell(value: string | number | null | undefined): string {
  let str = value === null || value === undefined ? '' : String(value);

  // Neutralize spreadsheet formula injection (Excel / Google Sheets / LibreOffice)
  if (CSV_FORMULA_PREFIX_REGEX.test(str)) {
    str = `'${str}`;
  }

  // RFC 4180 quoting when cell contains special delimiters or line breaks
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }

  return str;
}

function safeJsonForHtmlScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function toSafeHttpUrl(rawUrl: string | null | undefined): string {
  if (!isValidHttpUrl(rawUrl)) return '';
  return rawUrl!.trim();
}

/**
 * Builds a deterministic, filesystem-safe export filename with sortable UTC timestamp.
 */
export function buildExportFilename(
  username: string,
  format: ExportFormat,
  exportedAt?: string
): string {
  const safeUser = sanitizeFilenamePart(
    normalizeUsername(username) || username || 'videos'
  );
  const { compact } = resolveExportTimestamp(exportedAt);

  if (format === 'html') {
    return `tiktok_${safeUser}_${compact}_gallery.html`;
  }

  return `tiktok_${safeUser}_${compact}.${format}`;
}

/**
 * Exports collected videos as pretty-printed JSON with profile metadata.
 */
export function exportToJson(options: ExportOptions): GeneratedExportFile {
  const { iso } = resolveExportTimestamp(options.exportedAt);
  const username = resolveDisplayUsername(options.username);
  const profileUrl = resolveProfileUrl(options.username, options.profileUrl);

  const payload = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    username,
    profileUrl,
    exportedAt: iso,
    totalVideos: options.videos.length,
    videos: options.videos.map((video) => ({
      videoId: video.videoId,
      username: video.username,
      videoUrl: video.videoUrl,
      thumbnailUrl: video.thumbnailUrl ?? null,
      caption: video.caption,
      collectedAt: video.collectedAt,
      updatedAt: video.updatedAt ?? null,
      source: video.source,
      status: video.status,
    })),
  };

  const content = JSON.stringify(payload, null, 2);

  return {
    filename: buildExportFilename(options.username, 'json', iso),
    mimeType: 'application/json;charset=utf-8',
    content,
    byteSize: computeByteSize(content),
  };
}

/**
 * Exports collected videos as UTF-8 BOM CSV with RFC 4180 escaping
 * and spreadsheet formula injection protection.
 */
export function exportToCsv(options: ExportOptions): GeneratedExportFile {
  const { iso } = resolveExportTimestamp(options.exportedAt);

  const rows: string[] = [CSV_HEADERS.join(',')];
  for (const video of options.videos) {
    const row = [
      escapeCsvCell(video.videoId),
      escapeCsvCell(video.username),
      escapeCsvCell(video.videoUrl),
      escapeCsvCell(video.thumbnailUrl ?? ''),
      escapeCsvCell(video.caption),
      escapeCsvCell(formatIsoOrEmpty(video.collectedAt)),
      escapeCsvCell(formatIsoOrEmpty(video.updatedAt)),
      escapeCsvCell(video.source),
      escapeCsvCell(video.status),
    ];
    rows.push(row.join(','));
  }

  const content = `${UTF8_BOM}${rows.join(CSV_LINE_ENDING)}`;

  return {
    filename: buildExportFilename(options.username, 'csv', iso),
    mimeType: 'text/csv;charset=utf-8',
    content,
    byteSize: computeByteSize(content),
  };
}

/**
 * Exports deduplicated video IDs separated by newlines, preserving order.
 */
export function exportToTxt(options: ExportOptions): GeneratedExportFile {
  const { iso } = resolveExportTimestamp(options.exportedAt);

  const seen = new Set<string>();
  const uniqueIds: string[] = [];

  for (const video of options.videos) {
    const id = typeof video.videoId === 'string' ? video.videoId.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    uniqueIds.push(id);
  }

  const content = uniqueIds.join('\n');

  return {
    filename: buildExportFilename(options.username, 'txt', iso),
    mimeType: 'text/plain;charset=utf-8',
    content,
    byteSize: computeByteSize(content),
  };
}

function renderGalleryCardHtml(video: CollectedVideo): string {
  const safeId = escapeHtml(video.videoId ?? '');
  const rawUser = resolveDisplayUsername(video.username);
  const safeUser = escapeHtml(rawUser);
  const safeCaption = escapeHtml(video.caption ?? '');
  const safeVideoUrl = toSafeHttpUrl(video.videoUrl);
  const safeThumbUrl = toSafeHttpUrl(video.thumbnailUrl);
  const hasThumbnail = Boolean(safeThumbUrl);
  const safeStatus = video.status === 'complete' && hasThumbnail
    ? 'complete'
    : 'missing_thumbnail';
  const statusLabel = safeStatus === 'complete' ? 'Complete' : 'Missing Thumb';
  const collectedTs = Number.isFinite(video.collectedAt) && video.collectedAt > 0
    ? Math.trunc(video.collectedAt)
    : 0;
  const formattedTime = escapeHtml(formatTimestamp(collectedTs));
  const searchIndex = escapeHtml(
    `${video.videoId ?? ''} ${rawUser} ${video.caption ?? ''}`.toLowerCase()
  );

  const placeholderSvg = `<div class="thumb-placeholder" aria-hidden="true"${
    hasThumbnail ? ' hidden' : ''
  }>
    <svg viewBox="0 0 24 24" width="32" height="32" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
      <rect x="3" y="3" width="18" height="18" rx="3" ry="3"></rect>
      <circle cx="8.5" cy="8.5" r="1.5"></circle>
      <path d="M21 15l-5-5L5 21"></path>
    </svg>
    <span>No thumbnail</span>
  </div>`;

  const imgHtml = hasThumbnail
    ? `<img class="thumb-img" src="${escapeHtml(
        safeThumbUrl
      )}" alt="Thumbnail for video ${safeId}" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
    : '';

  const openLinkHtml = safeVideoUrl
    ? `<a class="btn btn-primary" href="${escapeHtml(
        safeVideoUrl
      )}" target="_blank" rel="noopener noreferrer">Open on TikTok</a>`
    : `<span class="btn btn-disabled" aria-disabled="true">Invalid URL</span>`;

  return `<article class="card" data-video-id="${safeId}" data-has-thumbnail="${
    hasThumbnail ? 'true' : 'false'
  }" data-collected-at="${collectedTs}" data-search="${searchIndex}">
  <div class="thumb-wrap">
    ${imgHtml}
    ${placeholderSvg}
    <span class="badge badge-${safeStatus === 'complete' ? 'complete' : 'missing'}">${escapeHtml(
      statusLabel
    )}</span>
  </div>
  <div class="card-body">
    <div class="meta-row">
      <span class="video-id" title="${safeId}">${safeId || '—'}</span>
      <span class="collected-at" title="Collected time">${formattedTime}</span>
    </div>
    <div class="username">@${safeUser}</div>
    <p class="caption" title="${safeCaption}">${
      safeCaption || '<span class="caption-empty">No caption</span>'
    }</p>
    <div class="card-actions">
      <button type="button" class="btn btn-secondary copy-id-btn" data-copy-id="${safeId}"${
        safeId ? '' : ' disabled'
      }>Copy ID</button>
      ${openLinkHtml}
    </div>
  </div>
</article>`;
}

/**
 * Exports collected videos as a standalone, self-contained HTML5 gallery
 * with zero external dependencies, theme toggle, live search, filters, sorting,
 * copy-ID actions, and strict XSS protection.
 */
export function exportToHtmlGallery(options: ExportOptions): GeneratedExportFile {
  const { iso } = resolveExportTimestamp(options.exportedAt);
  const displayUsername = resolveDisplayUsername(options.username);
  const safeUsername = escapeHtml(displayUsername);
  const safeProfileUrl = toSafeHttpUrl(
    resolveProfileUrl(options.username, options.profileUrl)
  );
  const safeExportedAt = escapeHtml(formatTimestamp(Date.parse(iso)));

  const sortedVideos = [...options.videos].sort(
    (a, b) => (b.collectedAt || 0) - (a.collectedAt || 0)
  );

  let withThumbnailCount = 0;
  for (const video of sortedVideos) {
    if (toSafeHttpUrl(video.thumbnailUrl)) {
      withThumbnailCount += 1;
    }
  }
  const missingThumbnailCount = sortedVideos.length - withThumbnailCount;

  const cardsHtml = sortedVideos.map((video) => renderGalleryCardHtml(video)).join('\n');

  const embeddedData = {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    username: displayUsername,
    profileUrl: safeProfileUrl,
    exportedAt: iso,
    totalVideos: sortedVideos.length,
    videos: sortedVideos.map((video) => ({
      videoId: video.videoId,
      username: resolveDisplayUsername(video.username),
      videoUrl: toSafeHttpUrl(video.videoUrl),
      thumbnailUrl: toSafeHttpUrl(video.thumbnailUrl) || null,
      caption: video.caption,
      collectedAt: video.collectedAt,
      updatedAt: video.updatedAt ?? null,
      source: video.source,
      status: video.status,
    })),
  };

  const profileHeadingHtml = safeProfileUrl
    ? `<a class="profile-link" href="${escapeHtml(
        safeProfileUrl
      )}" target="_blank" rel="noopener noreferrer">@${safeUsername}</a>`
    : `<span class="profile-link">@${safeUsername}</span>`;

  const content = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="referrer" content="no-referrer">
<title>TikTok Gallery — @${safeUsername}</title>
<style>
  :root {
    --bg: #f6f7fb;
    --surface: #ffffff;
    --surface-subtle: #eef0f6;
    --text: #111827;
    --text-muted: #5b6475;
    --border: #dfe3ec;
    --accent: #fe2c55;
    --accent-hover: #e11d48;
    --accent-text: #ffffff;
    --success-bg: #dcfce7;
    --success-text: #166534;
    --warn-bg: #fef3c7;
    --warn-text: #92400e;
    --shadow: 0 2px 10px rgba(15, 23, 42, 0.06);
    --radius: 12px;
  }

  @media (prefers-color-scheme: dark) {
    :root:not([data-theme="light"]) {
      --bg: #0b0f17;
      --surface: #141a26;
      --surface-subtle: #1e2636;
      --text: #f3f4f6;
      --text-muted: #9ca3af;
      --border: #283246;
      --accent: #ff3b64;
      --accent-hover: #ff5679;
      --accent-text: #ffffff;
      --success-bg: rgba(34, 197, 94, 0.18);
      --success-text: #86efac;
      --warn-bg: rgba(245, 158, 11, 0.2);
      --warn-text: #fcd34d;
      --shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
    }
  }

  :root[data-theme="dark"] {
    --bg: #0b0f17;
    --surface: #141a26;
    --surface-subtle: #1e2636;
    --text: #f3f4f6;
    --text-muted: #9ca3af;
    --border: #283246;
    --accent: #ff3b64;
    --accent-hover: #ff5679;
    --accent-text: #ffffff;
    --success-bg: rgba(34, 197, 94, 0.18);
    --success-text: #86efac;
    --warn-bg: rgba(245, 158, 11, 0.2);
    --warn-text: #fcd34d;
    --shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
  }

  * {
    box-sizing: border-box;
  }

  body {
    margin: 0;
    background: var(--bg);
    color: var(--text);
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, Helvetica, Arial, sans-serif;
    line-height: 1.45;
  }

  .container {
    max-width: 1320px;
    margin: 0 auto;
    padding: 24px 20px 48px;
  }

  .header {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
    margin-bottom: 20px;
  }

  .title-block h1 {
    margin: 0;
    font-size: 1.5rem;
    font-weight: 700;
    letter-spacing: -0.02em;
  }

  .profile-link {
    color: var(--accent);
    text-decoration: none;
  }

  .profile-link:hover {
    text-decoration: underline;
  }

  .subtitle {
    margin: 6px 0 0;
    color: var(--text-muted);
    font-size: 0.875rem;
    display: flex;
    flex-wrap: wrap;
    gap: 8px 16px;
  }

  .stats {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 10px;
  }

  .stat-pill {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 999px;
    padding: 4px 12px;
    font-size: 0.8rem;
    font-weight: 600;
  }

  .theme-toggle {
    appearance: none;
    border: 1px solid var(--border);
    background: var(--surface);
    color: var(--text);
    border-radius: 999px;
    padding: 8px 14px;
    font-size: 0.85rem;
    font-weight: 600;
    cursor: pointer;
    box-shadow: var(--shadow);
  }

  .theme-toggle:hover {
    background: var(--surface-subtle);
  }

  .toolbar {
    position: sticky;
    top: 12px;
    z-index: 10;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    padding: 12px;
    margin-bottom: 20px;
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    align-items: center;
    box-shadow: var(--shadow);
  }

  .search-input {
    flex: 1 1 240px;
    min-width: 180px;
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    border-radius: 8px;
    padding: 9px 12px;
    font-size: 0.9rem;
  }

  .select-control {
    border: 1px solid var(--border);
    background: var(--bg);
    color: var(--text);
    border-radius: 8px;
    padding: 9px 10px;
    font-size: 0.85rem;
    cursor: pointer;
  }

  .result-count {
    font-size: 0.82rem;
    color: var(--text-muted);
    margin-left: auto;
    white-space: nowrap;
  }

  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
    gap: 16px;
  }

  .card {
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: var(--radius);
    overflow: hidden;
    display: flex;
    flex-direction: column;
    box-shadow: var(--shadow);
    transition: transform 0.14s ease, box-shadow 0.14s ease;
  }

  .card:hover {
    transform: translateY(-2px);
  }

  .card[hidden] {
    display: none;
  }

  .thumb-wrap {
    position: relative;
    aspect-ratio: 3 / 4;
    background: var(--surface-subtle);
    overflow: hidden;
  }

  .thumb-img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }

  .thumb-placeholder {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 8px;
    color: var(--text-muted);
    font-size: 0.8rem;
  }

  .thumb-placeholder[hidden] {
    display: none;
  }

  .badge {
    position: absolute;
    top: 8px;
    right: 8px;
    padding: 3px 8px;
    border-radius: 999px;
    font-size: 0.7rem;
    font-weight: 700;
    backdrop-filter: blur(4px);
  }

  .badge-complete {
    background: var(--success-bg);
    color: var(--success-text);
  }

  .badge-missing {
    background: var(--warn-bg);
    color: var(--warn-text);
  }

  .card-body {
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    flex: 1;
  }

  .meta-row {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    font-size: 0.74rem;
    color: var(--text-muted);
  }

  .video-id {
    font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .collected-at {
    white-space: nowrap;
    flex-shrink: 0;
  }

  .username {
    font-size: 0.82rem;
    font-weight: 600;
    color: var(--text);
  }

  .caption {
    margin: 2px 0 8px;
    font-size: 0.84rem;
    color: var(--text-muted);
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
    flex: 1;
    word-break: break-word;
  }

  .caption-empty {
    font-style: italic;
    opacity: 0.75;
  }

  .card-actions {
    display: flex;
    gap: 8px;
    margin-top: auto;
  }

  .btn {
    flex: 1;
    border-radius: 8px;
    padding: 7px 10px;
    font-size: 0.78rem;
    font-weight: 600;
    text-align: center;
    text-decoration: none;
    cursor: pointer;
    border: 1px solid transparent;
    white-space: nowrap;
  }

  .btn-primary {
    background: var(--accent);
    color: var(--accent-text);
  }

  .btn-primary:hover {
    background: var(--accent-hover);
  }

  .btn-secondary {
    background: var(--surface-subtle);
    color: var(--text);
    border-color: var(--border);
    flex: 0 0 auto;
  }

  .btn-secondary:hover {
    filter: brightness(0.95);
  }

  .btn-disabled,
  .btn:disabled {
    opacity: 0.55;
    cursor: not-allowed;
    background: var(--surface-subtle);
    color: var(--text-muted);
    border-color: var(--border);
  }

  .empty-state {
    grid-column: 1 / -1;
    text-align: center;
    padding: 56px 20px;
    background: var(--surface);
    border: 1px dashed var(--border);
    border-radius: var(--radius);
    color: var(--text-muted);
  }

  .empty-state[hidden] {
    display: none;
  }

  @media (max-width: 600px) {
    .container {
      padding: 16px 12px 32px;
    }

    .grid {
      grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
      gap: 12px;
    }

    .result-count {
      margin-left: 0;
      width: 100%;
    }
  }
</style>
</head>
<body>
<div class="container">
  <header class="header">
    <div class="title-block">
      <h1>TikTok Video Gallery — ${profileHeadingHtml}</h1>
      <div class="subtitle">
        <span>Exported: ${safeExportedAt}</span>
      </div>
      <div class="stats">
        <span class="stat-pill">Total: ${sortedVideos.length}</span>
        <span class="stat-pill">With Thumbnail: ${withThumbnailCount}</span>
        <span class="stat-pill">Missing: ${missingThumbnailCount}</span>
      </div>
    </div>
    <button type="button" id="theme-toggle" class="theme-toggle" aria-label="Toggle color theme">Theme: Auto</button>
  </header>

  <section class="toolbar" aria-label="Gallery filters">
    <input type="search" id="search-input" class="search-input" placeholder="Search by video ID, @username, or caption..." autocomplete="off">
    <select id="thumb-filter" class="select-control" aria-label="Filter by thumbnail status">
      <option value="all">All videos</option>
      <option value="with_thumbnail">With thumbnail</option>
      <option value="missing_thumbnail">Missing thumbnail</option>
    </select>
    <select id="sort-order" class="select-control" aria-label="Sort order">
      <option value="newest">Newest first</option>
      <option value="oldest">Oldest first</option>
    </select>
    <span id="result-count" class="result-count">Showing ${sortedVideos.length} of ${sortedVideos.length}</span>
  </section>

  <main id="gallery-grid" class="grid">
    ${cardsHtml}
    <div id="empty-state" class="empty-state"${sortedVideos.length === 0 ? '' : ' hidden'}>
      No videos match the current filter.
    </div>
  </main>
</div>

<script id="gallery-data" type="application/json">${safeJsonForHtmlScript(embeddedData)}</script>
<script>
(function () {
  var root = document.documentElement;
  var themeBtn = document.getElementById('theme-toggle');
  var searchInput = document.getElementById('search-input');
  var thumbFilter = document.getElementById('thumb-filter');
  var sortOrder = document.getElementById('sort-order');
  var resultCount = document.getElementById('result-count');
  var grid = document.getElementById('gallery-grid');
  var emptyState = document.getElementById('empty-state');

  var cards = Array.prototype.slice.call(grid.querySelectorAll('.card'));
  var total = cards.length;

  function applyTheme(mode) {
    if (mode === 'light' || mode === 'dark') {
      root.setAttribute('data-theme', mode);
      themeBtn.textContent = mode === 'dark' ? 'Theme: Dark' : 'Theme: Light';
    } else {
      root.removeAttribute('data-theme');
      themeBtn.textContent = 'Theme: Auto';
    }
  }

  var savedTheme = 'auto';
  try {
    var stored = localStorage.getItem('tvc-gallery-theme');
    if (stored === 'light' || stored === 'dark' || stored === 'auto') {
      savedTheme = stored;
    }
  } catch (e) {}
  applyTheme(savedTheme);

  themeBtn.addEventListener('click', function () {
    var next = savedTheme === 'auto' ? 'dark' : savedTheme === 'dark' ? 'light' : 'auto';
    savedTheme = next;
    applyTheme(next);
    try {
      localStorage.setItem('tvc-gallery-theme', next);
    } catch (e) {}
  });

  function showThumbFallback(img) {
    var wrap = img.closest('.thumb-wrap');
    if (!wrap) return;
    img.remove();
    var placeholder = wrap.querySelector('.thumb-placeholder');
    if (placeholder) placeholder.hidden = false;
    var badge = wrap.querySelector('.badge');
    if (badge) {
      badge.className = 'badge badge-missing';
      badge.textContent = 'Missing Thumb';
    }
    var card = wrap.closest('.card');
    if (card) {
      card.setAttribute('data-has-thumbnail', 'false');
    }
  }

  var images = Array.prototype.slice.call(grid.querySelectorAll('.thumb-img'));
  images.forEach(function (img) {
    img.addEventListener('error', function () {
      showThumbFallback(img);
      updateGallery();
    });
    if (img.complete && img.naturalWidth === 0) {
      showThumbFallback(img);
    }
  });

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(function () {
        return legacyCopy(text);
      });
    }
    return legacyCopy(text);
  }

  function legacyCopy(text) {
    return new Promise(function (resolve) {
      try {
        var textarea = document.createElement('textarea');
        textarea.value = text;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        textarea.remove();
      } catch (e) {}
      resolve();
    });
  }

  grid.addEventListener('click', function (event) {
    var btn = event.target.closest('.copy-id-btn');
    if (!btn) return;
    var id = btn.getAttribute('data-copy-id') || '';
    if (!id) return;
    copyText(id).then(function () {
      var prev = btn.textContent;
      btn.textContent = 'Copied!';
      setTimeout(function () {
        btn.textContent = prev || 'Copy ID';
      }, 1400);
    });
  });

  function updateGallery() {
    var query = (searchInput.value || '').trim().toLowerCase();
    var filter = thumbFilter.value || 'all';
    var order = sortOrder.value || 'newest';

    var sorted = cards.slice().sort(function (a, b) {
      var tsA = Number(a.getAttribute('data-collected-at')) || 0;
      var tsB = Number(b.getAttribute('data-collected-at')) || 0;
      return order === 'oldest' ? tsA - tsB : tsB - tsA;
    });

    var visible = 0;
    sorted.forEach(function (card) {
      var hasThumb = card.getAttribute('data-has-thumbnail') === 'true';
      var haystack = card.getAttribute('data-search') || '';
      var matchesThumb =
        filter === 'all' ||
        (filter === 'with_thumbnail' && hasThumb) ||
        (filter === 'missing_thumbnail' && !hasThumb);
      var matchesSearch = !query || haystack.indexOf(query) !== -1;

      var show = matchesThumb && matchesSearch;
      card.hidden = !show;
      if (show) visible += 1;
      grid.appendChild(card);
    });

    if (emptyState) {
      emptyState.hidden = visible > 0;
      grid.appendChild(emptyState);
    }

    resultCount.textContent = 'Showing ' + visible + ' of ' + total;
  }

  searchInput.addEventListener('input', updateGallery);
  thumbFilter.addEventListener('change', updateGallery);
  sortOrder.addEventListener('change', updateGallery);
  updateGallery();
})();
</script>
</body>
</html>`;

  return {
    filename: buildExportFilename(options.username, 'html', iso),
    mimeType: 'text/html;charset=utf-8',
    content,
    byteSize: computeByteSize(content),
  };
}

/**
 * Generates an export file in the requested format.
 */
export function generateExportFile(
  format: ExportFormat,
  options: ExportOptions
): GeneratedExportFile {
  switch (format) {
    case 'json':
      return exportToJson(options);
    case 'csv':
      return exportToCsv(options);
    case 'txt':
      return exportToTxt(options);
    case 'html':
      return exportToHtmlGallery(options);
  }
}

/**
 * Triggers a browser file download using Blob + ObjectURL + temporary anchor.
 * Returns false safely when DOM or Blob APIs are unavailable. Never throws.
 */
export function triggerBrowserDownload(file: GeneratedExportFile): boolean {
  try {
    if (
      typeof document === 'undefined' ||
      !document.body ||
      typeof document.createElement !== 'function' ||
      typeof Blob === 'undefined' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function' ||
      typeof URL.revokeObjectURL !== 'function'
    ) {
      return false;
    }

    const blob = new Blob([file.content], { type: file.mimeType });
    const objectUrl = URL.createObjectURL(blob);
    const anchor = document.createElement('a');

    try {
      anchor.href = objectUrl;
      anchor.download = file.filename;
      anchor.rel = 'noopener';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      return true;
    } finally {
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
    }
  } catch {
    return false;
  }
}
