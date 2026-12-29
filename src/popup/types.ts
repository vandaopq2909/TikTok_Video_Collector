export type ConfirmAction =
  | { type: 'clear_profile'; username: string; count: number }
  | { type: 'clear_all'; profileCount: number; totalVideos: number };

export type ToastTone = 'success' | 'error' | 'info';

export interface ToastMessage {
  id: number;
  text: string;
  tone: ToastTone;
}

export type ActiveView = 'dashboard' | 'settings';

export type VideoViewMode = 'all' | 'thumb_grid';

export type BadgeState = 'active' | 'paused' | 'idle' | 'unsupported' | 'error';

export type ConnectionState = 'live' | 'saved' | 'disconnected' | 'none';
