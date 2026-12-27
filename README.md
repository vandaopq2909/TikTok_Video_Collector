# TikTok Video Collector (Chrome Extension — Manifest V3)

Extension Chrome (MV3) giúp **tự động thu thập URL video, Video ID, caption và ảnh thumbnail** từ các trang hồ sơ TikTok (`https://www.tiktok.com/@username`) khi bạn duyệt và cuộn trang. Extension **hoạt động hoàn toàn thụ động trên DOM đã render**, không tự động cuộn, không giả lập click, và không gọi bất kỳ API nội bộ/private nào của TikTok.

---

## 1. Tính năng chính

- **Phát hiện profile tự động**: Nhận diện trang `tiktok.com/@username` (hỗ trợ điều hướng SPA qua `pushState`, `replaceState`, `popstate`, `hashchange` và fallback poll). Bỏ qua `/foryou`, `/following`, `/search`, `/live`, `/explore`, trang video đơn lẻ ngoài context profile, và domain khác.
- **Thu thập theo viewport (Visibility Gating)**: Dùng `IntersectionObserver` để chỉ thu thập card video thực sự đi vào vùng nhìn thấy của người dùng.
- **Trích xuất thumbnail đa chiến lược (loại trừ avatar)**:
  1. `img.currentSrc`
  2. `img.getAttribute('src')` (bỏ qua placeholder `data:`, SVG, pixel 1x1)
  3. `data-src` / `data-lazy-src` / `data-original`
  4. `srcset` / `data-srcset` (chọn độ phân giải cao nhất)
  5. `<picture><source srcset>`
  6. CSS `background-image` (inline và computed style giới hạn)
- **Khôi phục lazy thumbnail**: Video chưa tải xong ảnh vẫn được lưu với `thumbnailUrl: null`, `status: 'missing_thumbnail'`, và tự động cập nhật sang `complete` khi ảnh tải xong hoặc DOM đổi thuộc tính.
- **Chống trùng lặp & nâng cấp bản ghi**: Dùng `Map` theo `videoId`; giữ nguyên `collectedAt` sớm nhất, nâng cấp thumbnail bị thiếu và caption đầy đủ hơn.
- **Popup 420px hiện đại + Virtual List**: Tìm kiếm, lọc (`All` / `Has thumb` / `Missing`), sắp xếp (`Newest` / `Oldest`), sao chép ID/URL, chuyển đổi profile đã lưu, Dark/Light/System theme, hiển thị 5.000+ video mượt mà.
- **Xuất dữ liệu 4 định dạng**:
  - **JSON**: Đầy đủ metadata (`schemaVersion`, `username`, `profileUrl`, `exportedAt`, `totalVideos`, `videos`).
  - **CSV**: UTF-8 BOM (hiển thị tốt tiếng Việt trong Excel), chuẩn RFC 4180, chống CSV Formula Injection (`=`, `+`, `-`, `@`, `\t`, `\r`).
  - **TXT**: Chỉ danh sách Video ID đã loại trùng, giữ nguyên thứ tự.
  - **HTML Gallery**: File độc lập không phụ thuộc CDN, hỗ trợ Dark/Light mode, tìm kiếm/lọc/sắp xếp, sao chép ID, và chống XSS nghiêm ngặt.

---

## 2. Kiến trúc hệ thống

```mermaid
flowchart LR
    subgraph Page["TikTok Profile Page (DOM)"]
        PD["ProfileDetector<br/>(SPA URL & Tab Context)"]
        DM["DomMonitor<br/>(MutationObserver + Passive Scroll)"]
        VT["VisibilityTracker<br/>(IntersectionObserver)"]
        EX["Extractor<br/>(Multi-Fallback Selectors)"]
        SC["ProfileVideoScanner<br/>(Dedup Map + Batching)"]
    end

    subgraph SW["MV3 Service Worker"]
        HD["Message Dispatcher<br/>(src/background/handlers.ts)"]
        BD["Badge & Tab Lifecycle"]
    end

    subgraph ST["Chrome Storage"]
        SL[("chrome.storage.local<br/>profiles, settings, diagnostics")]
        SS[("chrome.storage.session<br/>tabSessions")]
    end

    subgraph UI["Popup UI (React 19 + Tailwind v4)"]
        PP["Dashboard / Virtual VideoList / Settings"]
        EXP["Export Engine<br/>(JSON / CSV / TXT / HTML)"]
    end

    PD --> SC
    DM --> SC
    VT --> SC
    EX --> SC
    SC -- "PROFILE_DETECTED / VIDEO_DISCOVERED / VIDEO_UPDATED" --> HD
    HD <--> SL
    HD <--> SS
    HD --> BD
    PP -- "GET_CURRENT_PROFILE / PAUSE / RESUME / CLEAR" --> HD
    HD -- "STATE_CHANGED" --> PP
    PP --> EXP
```

---

## 3. Rủi ro TikTok DOM & chiến lược selector đa dự phòng

TikTok thường xuyên thay đổi tên class CSS (hash động), cấu trúc wrapper, và hành vi lazy-load. Để giảm thiểu gãy selector, `src/shared/constants.ts` và `src/content/extractor.ts` áp dụng chuỗi fallback ưu tiên từ ổn định đến tổng quát:

| Thành phần | Chiến lược ưu tiên |
| --- | --- |
| **Profile root** | `[data-e2e="user-page"]` → `main [data-e2e="user-title"]` → `main[id*="main-content-others_homepage"]` → `main` |
| **Video list container** | `[data-e2e="user-post-item-list"]` / `liked` / `repost` / `favorites` → `[class*="DivVideoFeedV2"]` → `[class*="VideoFeed"]` → gom nhóm chung các link `/video/{id}` |
| **Video card** | `[data-e2e="user-post-item"]` / `liked` / `repost` / `favorites` → `[class*="DivItemContainerV2"]` / `DivItemContainer` → leo tối đa 2 wrapper quanh `a[href*="/video/"]` |
| **Ownership & Ads** | Loại bỏ `aside`, `header`, `footer`, `nav`, recommendation list, `[data-e2e="ad-badge"]`, `Sponsored`/`Ad`. Trên tab `profile_grid`, chỉ nhận link thuộc `@username` đang mở; trên Reposts/Likes/Favorites cho phép tác giả khác nếu nằm chắc chắn trong container danh sách của profile. |
| **Thumbnail** | `currentSrc` → `src` → `data-src`/`data-lazy-src`/`data-original` → `srcset`/`data-srcset` → `<picture><source srcset>` → CSS `background-image`. Loại trừ avatar container, regex URL avatar (`/avt-`, `_avatar`, `~c5_100x100`…), ảnh vuông nhỏ và pixel 1x1. |
| **Chẩn đoán** | Sau 3 giây nếu phát hiện link video nhưng selector không khớp, gửi `DIAGNOSTIC_LOG` (có throttle) để dễ phát hiện thay đổi DOM mới. |

---

## 4. Mô hình dữ liệu & Storage Schema

Lưu trong `chrome.storage.local` (schema version hiện tại: `1`):

```ts
interface StorageSchema {
  schemaVersion: number;
  profiles: Record<string, ProfileData>;
  settings: ExtensionSettings;       // { autoCollect, theme, showNotifications }
  diagnostics?: DiagnosticLogEntry[]; // Giới hạn tối đa 200 log gần nhất
}

interface ProfileData {
  username: string;
  profileUrl: string;
  totalVideos: number;
  firstCollectedAt: number;
  lastCollectedAt: number;
  videos: CollectedVideo[];
}

interface CollectedVideo {
  videoId: string;
  username: string;
  videoUrl: string;
  thumbnailUrl: string | null;
  caption: string;
  collectedAt: number;
  updatedAt?: number;
  source: 'dom_initial' | 'dom_mutation' | 'dom_scroll' | 'manual_scan' | 'background_sync';
  status: 'complete' | 'missing_thumbnail';
}
```

- Trạng thái phiên từng tab (`CollectorSessionState`) lưu trong `chrome.storage.session` (fallback về `chrome.storage.local` trong môi trường test), đảm bảo **không mất dữ liệu khi MV3 Service Worker bị tạm dừng**.
- Mọi thao tác ghi `chrome.storage.local` đi qua write-lock nội bộ để tránh race condition và xử lý lỗi `QUOTA_EXCEEDED` an toàn.

---

## 5. Giao thức Message (`src/shared/messages.ts`)

| Message `type` | Hướng | Chức năng |
| --- | --- | --- |
| `PROFILE_DETECTED` | Content → BG | Báo đã vào/chuyển profile, nhận lại video đã lưu để tránh đếm trùng |
| `COLLECTOR_STARTED` | Content → BG | Đánh dấu phiên đang thu thập (`collecting`) và cập nhật badge |
| `COLLECTOR_PAUSED` / `COLLECTOR_RESUMED` | Popup ↔ BG ↔ Content | Tạm dừng/tiếp tục thu thập và đồng bộ badge (`II` / số lượng) |
| `VIDEO_DISCOVERED` | Content → BG | Validate, dedup và ghi batch video mới xuống `chrome.storage.local` |
| `VIDEO_UPDATED` | Content → BG | Cập nhật thumbnail mới tải hoặc caption đầy đủ hơn |
| `COLLECTOR_STATS` | Content → BG | Đồng bộ thống kê (`totalCollected`, `newlyCollected`, `duplicateSkipped`, `missingThumbnail`) |
| `GET_CURRENT_PROFILE` | Popup → BG | Lấy trạng thái tab hiện tại, kết nối và dữ liệu profile đã lưu |
| `GET_PROFILE_VIDEOS` | Popup → BG | Truy vấn/lọc/sắp xếp video của một profile |
| `GET_ALL_PROFILES` | Popup → BG | Lấy danh sách tóm tắt các profile đã thu thập |
| `EXPORT_REQUEST` | Popup → BG | Tạo file xuất (`json`, `csv`, `txt`, `html`) từ dữ liệu đã lưu |
| `CLEAR_PROFILE` / `CLEAR_ALL_DATA` | Popup → BG → Content | Xóa dữ liệu 1 profile hoặc toàn bộ và reset bộ nhớ tạm |
| `GET_SETTINGS` / `UPDATE_SETTINGS` | Popup/Content → BG | Đọc/cập nhật cài đặt và đồng bộ tới các tab TikTok |
| `DIAGNOSTIC_LOG` | Content → BG | Ghi log chẩn đoán (có giới hạn 200 mục) |
| `STATE_CHANGED` | BG → Popup/Content | Thông báo thay đổi phiên/dữ liệu/cài đặt theo thời gian thực |

---

## 6. Cam kết quyền riêng tư & bảo mật

- **Chỉ đọc cục bộ**: Dữ liệu chỉ lưu trên trình duyệt của bạn (`chrome.storage.local` và `chrome.storage.session`), **không gửi về bất kỳ máy chủ bên ngoài nào**.
- **Không tự động cuộn / tương tác**: Extension chỉ quan sát phần DOM người dùng tự duyệt; không gọi `scrollTo`, `scrollBy`, `scrollIntoView` hay tự click.
- **Không gọi API nội bộ TikTok**: Không `fetch` API private, không can thiệp token/cookie.
- **Quyền tối thiểu**: Chỉ yêu cầu `storage`, `tabs`, và `host_permissions: ["https://www.tiktok.com/*"]`.
- **Chống XSS & Formula Injection**: CSP MV3 nghiêm ngặt (`script-src 'self'; object-src 'self';`), escape HTML đầy đủ và kiểm tra giao thức URL khi xuất HTML Gallery, prefix `'` cho ô CSV bắt đầu bằng `= + - @ \t \r`.

---

## 7. Cài đặt, Build, Test & Nạp vào Chrome

### Yêu cầu
- Node.js 18+ và npm

### Lệnh phát triển
```bash
npm install
npm run icons       # Tạo lại public/icons/icon-{16,48,128}.png nếu cần
npm run typecheck   # Kiểm tra TypeScript strict
npm test            # Chạy toàn bộ Vitest unit & component tests
npm run build       # Build dist/ (popup + service-worker + single-file content.js IIFE)
```

### Nạp extension vào Chrome (Developer Mode)
1. Chạy `npm run build` để tạo thư mục `dist/`.
2. Mở Chrome → truy cập `chrome://extensions/`.
3. Bật **Developer mode** (góc trên bên phải).
4. Nhấn **Load unpacked** và chọn thư mục `dist/`.
5. Ghim **TikTok Video Collector** lên thanh công cụ và mở một trang `https://www.tiktok.com/@username`.

---

## 8. Tóm tắt hoàn thành (Phase 1–8)

- **Phase 1 — Foundation**: Cấu hình Vite MV3 dual build (Popup + SW + single-file IIFE `content.js`), Tailwind v4, TypeScript strict, `manifest.json`, bộ icon PNG thật (16/48/128), và các module chia sẻ (`types.ts`, `constants.ts`, `messages.ts`, `utils.ts`, `storage.ts`).
- **Phase 2–4 — Content Collector**: `profile-detector.ts` (SPA detection), `extractor.ts` (multi-strategy thumbnail + ad/avatar/owner filtering), `visibility.ts` (`IntersectionObserver`), `observer.ts` (scoped `MutationObserver` + passive scroll), `scanner.ts` (dedup Map + batching + lazy-load recovery), `index.ts` (lifecycle & injection guard).
- **Phase 5 — MV3 Background Service Worker**: `service-worker.ts` & `handlers.ts` với persistence an toàn qua restarts, đầy đủ message handlers, badge động, tab lifecycle listeners.
- **Phase 6 — Export Engine**: `src/shared/export.ts` hỗ trợ JSON, CSV (UTF-8 BOM + RFC 4180 + formula neutralization), TXT (dedup IDs), HTML Gallery độc lập chống XSS.
- **Phase 7 — Popup UI**: Giao diện 420px (React 19 + lucide-react + Tailwind v4), virtualized `VideoList`, `SearchFilterBar`, `Statistics`, `ExportMenu`, `ConfirmDialog`, `Settings` & diagnostics viewer, Dark/Light/System theme.
- **Phase 8 — Testing & Docs**: Bộ kiểm thử Vitest (`tests/*.test.{ts,tsx}`), `README.md`, và `CHROMEWEBSTORE.md`.

---

## 9. Checklist kiểm thử thủ công trên trình duyệt thật

- [ ] **Profile nhỏ (< 30 video)**: Mở `tiktok.com/@username`, badge hiển thị số lượng khớp, toàn bộ video hiển thị đúng ID/URL/thumbnail/caption.
- [ ] **Profile lớn (> 500 video)**: Cuộn dần xuống, popup phản hồi nhanh, virtual scroll mượt, không giật lag tab TikTok.
- [ ] **Cuộn liên tục (xuống & ngược lên)**: Số `Total` tăng đúng theo video mới, `Skipped` không làm phát sinh bản ghi trùng lặp.
- [ ] **Chuyển đổi profile SPA**: Từ `@userA` nhấn sang `@userB` rồi về `/foryou` — dữ liệu hai profile hoàn toàn tách biệt, rời profile badge tự xóa.
- [ ] **Tải lại trang (Reload)**: Nhấn F5 trên profile đã thu thập — dữ liệu cũ được giữ nguyên, không bị nhân đôi hoặc mất video.
- [ ] **Đóng/mở lại Popup**: Đóng popup khi đang cuộn rồi mở lại (hoặc sau > 30s khi SW ngủ) — trạng thái và tổng số video vẫn chính xác.
- [ ] **Lazy loading thumbnail**: Cuộn nhanh qua các card chưa load ảnh → ghi nhận `No thumb`, sau khi ảnh load xong tự cập nhật sang có thumbnail (`complete`).
- [ ] **Xuất dữ liệu**: Thử JSON, CSV (mở bằng Excel kiểm tra dấu tiếng Việt), TXT (mỗi dòng 1 ID), và HTML Gallery (tìm kiếm, lọc, đổi theme offline).
