import { AlertCircle, CheckCircle2, Info } from 'lucide-react';
import type { ToastMessage } from '../types';

interface ToastProps {
  toast: ToastMessage | null;
}

export function Toast({ toast }: ToastProps) {
  if (!toast) return null;

  const toneClasses =
    toast.tone === 'success'
      ? 'border-emerald-500/30 bg-emerald-950/92 text-emerald-50 dark:bg-emerald-950/95'
      : toast.tone === 'error'
        ? 'border-rose-500/35 bg-rose-950/92 text-rose-50 dark:bg-rose-950/95'
        : 'border-[var(--tvc-border)] bg-slate-900/92 text-slate-50';

  const Icon =
    toast.tone === 'success'
      ? CheckCircle2
      : toast.tone === 'error'
        ? AlertCircle
        : Info;

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-3 z-40 flex justify-center px-3"
    >
      <div
        className={`flex max-w-full items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium shadow-lg backdrop-blur-sm ${toneClasses}`}
      >
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        <span className="truncate">{toast.text}</span>
      </div>
    </div>
  );
}
