# Chrome Web Store Listing — TikTok Video Collector

## Store Metadata

- **Name**: TikTok Video Collector
- **Version**: 1.1.0
- **Category**: Productivity
- **Languages**: English (primary) / Vietnamese friendly captions & CSV output

---

## Short Description (≤ 132 chars)

Save video links, IDs, captions, and thumbnails from TikTok profiles you browse—100% local, passive, and exportable to 4 formats.

---

## Detailed Description

**TikTok Video Collector** makes it effortless to catalog videos from any public TikTok profile you visit. Simply open a creator's profile and browse naturally—the extension automatically captures video links, IDs, captions, and high-resolution cover thumbnails into your browser without interrupting your experience.

### What You Can Do
- **Automatic Capture While You Browse**: Open any `tiktok.com/@username` profile and scroll at your own pace. Only videos you actually view are saved, keeping your browser fast and lightweight.
- **No Duplicates, Always Organized**: Built-in deduplication prevents repeated entries when you scroll back up or revisit a creator later. If a cover image finishes loading after a video is captured, it updates automatically.
- **Fast Search & Filtering**: Instantly search saved videos by ID or caption, filter by thumbnail availability, switch between saved creators, and sort newest or oldest first.
- **One-Click Exports**:
  - **JSON** for backups, scripts, and archival workflows.
  - **CSV** formatted for Excel and Google Sheets (with full Unicode support for Vietnamese and international captions).
  - **TXT** containing a clean, deduplicated list of video IDs.
  - **HTML Gallery** — a self-contained offline gallery page with search, filters, dark/light mode, and direct TikTok links.
- **Respectful & Private by Design**: No auto-scrolling, no automated clicking, no background requests, and no external servers. Everything stays strictly on your device.
- **Comfortable Interface**: Compact popup designed for dark and light themes with quick copy buttons for video IDs and links.

### How to Use
1. Install **TikTok Video Collector**.
2. Visit any TikTok profile page (`https://www.tiktok.com/@username`).
3. Scroll down at your normal speed—videos and thumbnails are collected automatically.
4. Click the extension icon anytime to browse, filter, pause/resume, or export your saved list.

---

## Permissions Justifications

| Permission | Justification |
| --- | --- |
| `storage` | Used to save collected profile video lists, extension preferences (theme, auto-collect toggle), and a capped local diagnostic log strictly on the user's device, plus temporary per-tab session state so progress is preserved when the browser puts the background worker to sleep. |
| `tabs` | Used to identify whether the currently active tab is a TikTok profile page, display the matching creator's saved data and toolbar badge count, and clear temporary status indicators when a tab navigates away or closes. |
| `https://www.tiktok.com/*` (host permission) | Required solely to read visible video links, captions, and thumbnail images from rendered TikTok profile pages that the user chooses to visit. No requests are made to external servers or private APIs. |

---

## Privacy & Data Use Disclosures

- **Data Collection**: The extension collects video metadata (video ID, creator username, video URL, thumbnail URL, caption text, and collection timestamp) strictly from TikTok profile pages actively visited by the user.
- **Local-Only Storage**: All collected data is stored exclusively inside the user's local browser storage (`chrome.storage.local` / `chrome.storage.session`).
- **No Remote Transmission**: Zero data is transmitted, uploaded, shared, sold, or used for analytics, advertising, or profiling.
- **User Control**: Users can pause collection, delete data for an individual profile, or clear all stored data at any time from the extension popup.
- **Single Purpose Statement**: Collect, organize, and export video references and thumbnails from TikTok profile pages visited by the user.

---

## Version History

### 1.1.0
- Added a quick background-tab open button on video cards in the `All` view so users can open videos in new tabs without leaving the popup.
- Replaced the `Has thumb` / `Missing` filter tabs with a virtualized 3-column `Thumbs` grid view with one-click tab opening and hover background-tab controls.

### 1.0.0 — Initial Release
- Automatic detection of TikTok profile pages across SPA navigation.
- Passive, viewport-based video capture with multi-strategy thumbnail extraction and avatar/ad filtering.
- Persistent local storage per profile with deduplication and lazy thumbnail recovery.
- Compact popup dashboard with live statistics, search, thumbnail filter, sorting, profile switcher, pause/resume controls, and dark/light/system themes.
- Virtualized scrolling list engineered for large creator archives.
- Export support for JSON, CSV (UTF-8 BOM with spreadsheet safety), TXT (deduplicated IDs), and standalone interactive HTML Gallery.
